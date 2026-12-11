// AI に渡すツール（§11.2）。SDK に依存しない定義にして、Agent SDK（インプロセス MCP）と stdio MCP サーバ（M4）で共有する。
// 存在してはいけないツール: 並べ替え、outlineRef を持たないスライドの追加、座標の指定。
import { z } from "zod";
import { formatDiagnostic } from "../check/index.js";
import type { Diagnostic } from "../core/lint/index.js";
import { CodeBody, ConceptSymbol, ContentBody, DiagramBody, InverseBody, ScreenshotBody, SectionBody, SummaryBody } from "../core/schema/deck.js";
import { builtinComponentNames } from "../core/layout/index.js";
import { symbolColor, usesOfColor } from "../core/symbols/index.js";
import { writeComponent } from "./components.js";
import { ensureIcon, iconsInDeck, searchIcons } from "../icons/store.js";
import type { DeckSession } from "./session.js";

/** AI が書けるスライド（タイトル・自己紹介・目次・告知は自動で作るので含めない） */
export const AiSlideBody = z.discriminatedUnion("type", [InverseBody, ContentBody, DiagramBody, CodeBody, ScreenshotBody, SummaryBody, SectionBody]);

export type ToolOutput = { text: string; images?: Buffer[]; isError?: boolean };

export type ToolDef<S extends z.ZodRawShape = z.ZodRawShape> = {
  name: string;
  description: string;
  input: S;
  run(args: z.infer<z.ZodObject<S>>): Promise<ToolOutput>;
};

const def = <S extends z.ZodRawShape>(d: ToolDef<S>) => d as unknown as ToolDef;

export type ToolScope = {
  /** 変更してよい outlineRef（生成では 1 項目ずつに絞る）。省略時はすべて */
  outlineRefs?: string[];
  /** upsert_slide で置き換えるスライド（同じ outlineRef に何枚かあるとき）。省略時は最初の 1 枚 */
  slideId?: string;
  /** 変更のたびに deck.yaml を保存する */
  autosave?: boolean;
  /**
   * 保存したスライドに項目のハッシュ（source）を付ける。付けると、アウトラインの同期で「生成済み」として残る。
   * generate は合格したときだけ自分で付けるので false（MCP では true）
   */
  markSource?: boolean;
  /** Iconify への要求（テスト用に差し替える） */
  fetchImpl?: typeof fetch;
};

export function deckTools(session: DeckSession, scope: ToolScope = {}): ToolDef[] {
  const allowed = (ref: string) => {
    if (scope.outlineRefs && !scope.outlineRefs.includes(ref)) throw new Error(`outlineRef ${ref} はこの作業の対象外（対象: ${scope.outlineRefs.join(", ")}）`);
  };
  const after = async (slideId: string, head: string): Promise<ToolOutput> => {
    if (scope.autosave) await session.save();
    const ds = await session.check(slideId);
    return { text: `${head}\n${lintText(ds)}` };
  };
  // 緑は線・枠・文字に使うと見づらいので、AI にはアイコンの色にだけ使わせる（手書き・GUI では使える）。
  // 使うアイコンを素材集に取り込む（ライセンスを確かめる）。取り込めないものがあれば保存しない
  const icons = async (slide: z.infer<typeof AiSlideBody>) => {
    const green = usesOfColor(slide, "green").filter((p) => !p.endsWith(".iconColor"));
    if (green.length) throw new Error(`緑は見づらいので、線・枠・文字・塗りには使えない（${green.join("、")}）。アイコンと記号の色にだけ使い、ここは teal・purple などに変える`);
    // 紺は図の飾りの色。ノード・アイコン（＝概念）の色にはさせない
    const navy = usesOfColor(slide, "navy").filter((p) => /(nodes|icons)\[\d+\]/.test(p));
    if (navy.length) throw new Error(`紺は飾りの色なので、ノードやアイコンには使えない（${navy.join("、")}。style: dark も紺）。概念の色は purple・teal・orange・gray などにし、強調は highlight（赤）で示す`);
    for (const id of iconsInDeck({ slides: [slide] })) await ensureIcon(id, { countUse: true, ...(scope.fetchImpl ? { fetchImpl: scope.fetchImpl } : {}) });
  };
  const guard = (f: (a: any) => Promise<ToolOutput>) => async (a: any) => {
    try {
      return await f(a);
    } catch (e) {
      return { text: `失敗: ${(e as Error).message}`, isError: true };
    }
  };

  const tools = [
    def({
      name: "get_outline",
      description: "アウトライン（talk.md）の木を ID 付きで返す",
      input: {},
      run: async () => ({ text: outlineText(session) }),
    }),
    def({
      name: "get_deck",
      description: "現在の Deck（全スライドの id・型・outlineRef・本文）を YAML 風の JSON で返す",
      input: {},
      run: async () => ({ text: JSON.stringify(session.deck.slides.map(({ variants, ...s }) => ({ ...s, variants: variants?.length })), null, 1) }),
    }),
    def({
      name: "get_slide",
      description: "スライド 1 枚を返す",
      input: { slideId: z.string() },
      run: async ({ slideId }) => ({ text: JSON.stringify(session.slide(slideId), null, 1) }),
    }),
    def({
      name: "upsert_slide",
      description:
        "outlineRef のスライドを作成・更新する（あれば置き換え）。位置はアウトライン順で決まる。座標・フォントサイズは指定できない。変更後の lint 結果（はみ出し L020 を含む）を返す。error があれば直して再度呼ぶ",
      input: { outlineRef: z.string(), slide: AiSlideBody },
      run: async ({ outlineRef, slide }) => {
        allowed(outlineRef);
        await icons(slide);
        const s = session.upsert(outlineRef, slide, scope.slideId);
        if (scope.markSource) {
          const hash = [...session.outline.preamble, ...session.outline.chapters.flatMap((c) => c.items)].find((i) => i.id === outlineRef)?.hash;
          if (hash) s.source = hash;
        }
        return after(s.id, `スライド ${s.id} を保存した`);
      },
    }),
    def({
      name: "add_variant",
      description: "スライドに別案を追加する（採用案とは見せ方の違う案。例: 箇条書き中心に対して図中心）",
      input: { slideId: z.string(), slide: AiSlideBody },
      run: async ({ slideId, slide }) => {
        allowed(session.slide(slideId).outlineRef);
        await icons(slide);
        const n = session.addVariant(slideId, slide);
        if (scope.autosave) await session.save();
        return { text: `別案 ${n} を追加した` };
      },
    }),
    def({
      name: "propose_split",
      description: "1 枚に収まらないとき、分割を提案する（同じ outlineRef の下に入る。ユーザーが GUI で承認する）",
      input: { slideId: z.string(), slides: z.array(AiSlideBody).min(2).max(3) },
      run: async ({ slideId, slides }) => {
        allowed(session.slide(slideId).outlineRef);
        for (const x of slides) await icons(x);
        session.proposeSplit(slideId, slides);
        if (scope.autosave) await session.save();
        return { text: `分割案（${slides.length} 枚）を記録した` };
      },
    }),
    def({
      name: "set_notes",
      description: "スピーカーノートと、前のスライドからのつなぎ（例: では / でも / つまり）を設定する",
      input: { slideId: z.string(), notes: z.string(), transition: z.string().optional() },
      run: async ({ slideId, notes, transition }) => {
        allowed(session.slide(slideId).outlineRef);
        session.setNotes(slideId, notes, transition);
        if (scope.autosave) await session.save();
        return { text: "ノートを設定した" };
      },
    }),
    def({
      name: "define_symbols",
      description:
        "記号の辞書に足す（特殊な単語 1 つに記号 1 つ）。図のラベルが term・aliases そのものなら自動で記号が付き、ノードには icon: \"sym:<id>\" で使える。icons は search_icons で見つけた id（2 つ目は右下に小さく重なる）。shape は地の図形。決まった記号は変えられない（aliases は足せる）",
      input: { symbols: z.array(ConceptSymbol).min(1).max(40) },
      run: async ({ symbols }) => {
        const out: string[] = [];
        for (const s of symbols) {
          try {
            for (const id of s.icons) await ensureIcon(id, { countUse: true, ...(scope.fetchImpl ? { fetchImpl: scope.fetchImpl } : {}) });
            out.push(...session.addSymbols([s]));
          } catch (e) {
            out.push(`${s.id}: ${(e as Error).message}`);
          }
        }
        if (scope.autosave) await session.save();
        return { text: out.join("\n") };
      },
    }),
    def({
      name: "write_component",
      description:
        "このスライド専用の部品（Web Component）を書く。content の visual に { component: { name, props } } で置く。通信・保存・外部の読み込みはできない。書き方はシステムプロンプトの「部品」",
      input: { name: z.string(), code: z.string() },
      run: async ({ name, code }) => {
        await writeComponent(session.loaded.dir, name, code, builtinComponentNames());
        return { text: `部品 ${name} を保存した。visual: { component: { name: "${name}", props: {…} } } で使い、render_slide で確かめる` };
      },
    }),
    def({
      name: "search_icons",
      description:
        "アイコンを英語のキーワードで探す（例: [\"server\", \"database\"]）。素材集（よく使うもの）→ Iconify の順。返った id を図のノードの icon や visual.icons に書く。許可したライセンスのものだけ返る",
      input: { keywords: z.array(z.string()).min(1).max(5) },
      run: async ({ keywords }) => {
        const hits = await searchIcons(keywords, { limit: 10, ...(scope.fetchImpl ? { fetchImpl: scope.fetchImpl } : {}) });
        if (!hits.length) return { text: "見つからない。別のキーワードで探すか、アイコンなしで表す" };
        return { text: hits.map((h) => `${h.id}（${h.source === "local" ? "素材集" : "Iconify"}、${h.license}）`).join("\n") };
      },
    }),
    def({
      name: "render_slide",
      description: "スライドを描画した PNG を返す（段階表示があれば各段階）。見た目を自分の目で確かめるために使う",
      input: { slideId: z.string() },
      run: async ({ slideId }) => ({ text: `スライド ${slideId} の描画`, images: await session.render(slideId) }),
    }),
    def({
      name: "lint",
      description: "lint 結果を返す（slideId 省略時は Deck 全体）",
      input: { slideId: z.string().optional() },
      run: async ({ slideId }) => ({ text: lintText(await session.check(slideId)) }),
    }),
  ];
  return tools.map((t) => ({ ...t, run: guard(t.run) }));
}

export function lintText(ds: Diagnostic[]): string {
  return ds.length ? `lint:\n${ds.map(formatDiagnostic).join("\n")}` : "lint: 問題なし";
}

/** 記号の辞書（AI への指示に書く形） */
export function symbolLines(session: DeckSession): string {
  const list = session.deck.symbols ?? [];
  if (!list.length) return "（まだない）";
  return list.map((s) => `- sym:${s.id} — ${[s.term, ...s.aliases].join(" / ")}（${symbolColor(s)}${s.shape ? `、${s.shape}` : ""}${s.icons.length ? `、${s.icons.join(" + ")}` : ""}）`).join("\n");
}

export function outlineText(session: DeckSession): string {
  const o = session.outline;
  const item = (i: { id: string; label: string; text: string; answer?: string; children: string[] }) =>
    [`- [${i.id}] ${i.label}: ${i.text}${i.answer ? ` → ${i.answer}` : ""}`, ...i.children.map((c) => `    - ${c}`)].join("\n");
  const lines = [`タイトル: ${o.meta.title}`, ...(o.meta.event ? [`イベント: ${o.meta.event}`] : [])];
  if (o.preamble.length) lines.push("", "（前置き）", ...o.preamble.map(item));
  for (const c of o.chapters) lines.push("", `# [${c.id}] ${c.title}`, ...c.items.map(item));
  return lines.join("\n");
}
