// 記号の辞書（SPEC §18）。概念（特殊な単語）1 つに記号を 1 つ決め、Deck のどこでも同じ記号を出す。
// - 図のノード: icon に "sym:<id>"。ラベルが辞書の語そのものなら、書かなくても記号が付く
// - 文章: 辞書の語の前に、小さな記号を自動で付ける（スライドの中で最初の 1 回）
import type { Element, Run, TextEl } from "../layout/ir.js";
import { estimateWidth } from "../layout/measure.js";
import { color, symbol as T } from "../layout/tokens.js";
import type { ConceptSymbol, Deck, Diagram, Slide } from "../schema/deck.js";
import { plainText } from "../schema/inline.js";

const PREFIX = "sym:";
/** "sym:<id>" → id */
export const symbolIdOf = (icon: string | undefined): string | undefined => (icon?.startsWith(PREFIX) ? icon.slice(PREFIX.length) : undefined);
export const symbolIcon = (id: string) => `${PREFIX}${id}`;

export const termsOf = (s: ConceptSymbol) => [s.term, ...s.aliases];
const norm = (t: string) => t.trim().toLowerCase();

/** 語が辞書のどれかと（大文字小文字を除いて）同じなら、その記号 */
export function symbolFor(symbols: ConceptSymbol[], text: string): ConceptSymbol | undefined {
  const t = norm(plainText(text));
  return symbols.find((s) => termsOf(s).some((x) => norm(x) === t));
}

export type TermHit = { start: number; end: number; symbol: ConceptSymbol };

const word = /[A-Za-z0-9]/;

/** 文中の辞書の語。長い語を優先し、英数字の語は単語の途中では当てない（Go は Google に当たらない） */
export function findTerms(text: string, symbols: ConceptSymbol[]): TermHit[] {
  const terms = symbols.flatMap((s) => termsOf(s).map((t) => ({ t, s }))).sort((a, b) => b.t.length - a.t.length);
  const hits: TermHit[] = [];
  const lower = text.toLowerCase();
  for (let i = 0; i < text.length; ) {
    const m = terms.find(({ t }) => {
      if (!lower.startsWith(t.toLowerCase(), i)) return false;
      const end = i + t.length;
      return !(word.test(t[0]!) && word.test(text[i - 1] ?? "")) && !(word.test(t.at(-1)!) && word.test(text[end] ?? ""));
    });
    if (!m) {
      i++;
      continue;
    }
    hits.push({ start: i, end: i + m.t.length, symbol: m.s });
    i += m.t.length;
  }
  return hits;
}

/** スライドが持つ図 */
export function diagramOf(s: Slide): Diagram | undefined {
  if (s.type === "diagram") return s.diagram;
  if (s.type === "content" && s.visual && "diagram" in s.visual) return s.visual.diagram;
  return undefined;
}

/** 図のノードに辞書の記号と色を当てる。個別の指定（icon・borderColor・既定以外の style）は残す */
export function withSymbols(d: Diagram, symbols: ConceptSymbol[]): Diagram {
  if (!symbols.length) return d;
  const byId = new Map(symbols.map((s) => [s.id, s]));
  return {
    ...d,
    nodes: d.nodes.map((n) => {
      const id = symbolIdOf(n.icon);
      const s = id !== undefined ? byId.get(id) : n.icon || n.style === "code" ? undefined : symbolFor(symbols, n.label ?? n.id);
      if (!s) return n;
      return {
        ...n,
        icon: symbolIcon(s.id),
        // ラベルは語で補う。大きな記号だけで見せたい plain は、書かなければ付けない
        ...(n.label === undefined && n.style !== "plain" ? { label: s.term } : {}),
        ...(n.style === "box-gray" && !n.borderColor ? { borderColor: s.color } : {}),
      };
    }),
  };
}

/** 記号を付ける文章の要素（ID はレイアウトの命名。コード・ページ番号・ノードのラベル・目次などには付けない） */
const decorated = /_(ttl|lead|b\d+(_\d+)?|l\d+|d_(el|ct)\d+|d_gl_.+|chart_l\d+)$/;

export type SymbolImage = (s: ConceptSymbol, onDark: boolean) => string | undefined;

/** 文章の中の語に記号を付ける。1 枚の中では、見出しと本文でそれぞれ最初の 1 回（図の中の文字は毎回）。入りきらない行には付けない */
export function decorateText(els: Element[], symbols: ConceptSymbol[], image: SymbolImage): Element[] {
  if (!symbols.length) return els;
  const seen = new Set<string>();
  const one = (e: TextEl): TextEl => {
    let room = e.w * T.fit - e.paragraphs.reduce((m, p) => Math.max(m, p.runs.reduce((n, r) => n + estimateWidth(r.text, r.size), 0)), 0);
    const title = e.id.endsWith("_ttl");
    // 図の中の文字（線のラベル・吹き出しなど）は、離れた所にあるので毎回付ける
    const scope = title ? "ttl:" : /_d_(el|ct|gl)/.test(e.id) ? `${e.id}:` : "";
    const key = (s: ConceptSymbol) => scope + s.id;
    return {
      ...e,
      paragraphs: e.paragraphs.map((p) => ({
        ...p,
        runs: p.runs.flatMap((r): Run[] => {
          const out: Run[] = [];
          let at = 0;
          for (const h of findTerms(r.text, symbols)) {
            const need = r.size * (T.inlineLead + T.inlineSize + T.inlineGap);
            if (seen.has(key(h.symbol)) || need > room) continue;
            const src = image(h.symbol, r.color === color.white);
            if (!src) continue;
            seen.add(key(h.symbol));
            room -= need;
            if (h.start > at) out.push({ ...r, text: r.text.slice(at, h.start) });
            out.push({ ...r, text: "", icon: src });
            at = h.start;
          }
          if (!out.length) return [r];
          out.push({ ...r, text: r.text.slice(at) });
          return out;
        }),
      })),
    };
  };
  return els.map((e) => (e.kind === "text" && decorated.test(e.id) ? one(e) : e));
}

/**
 * スライドをまたいで同じ記号が動いてつながるように、画像に記号の id を残す。
 * 同じ記号が 1 枚に 2 つ以上あるときは最初の 1 つだけ（段階表示で片方だけ隠れても、対応がずれないように）
 */
export function uniqueSymbols(els: Element[]): Element[] {
  const seen = new Set<string>();
  return els.map((e) => {
    if (e.kind !== "image" || !e.symbol) return e;
    if (!seen.has(e.symbol)) {
      seen.add(e.symbol);
      return e;
    }
    const { symbol: _, ...rest } = e;
    return rest;
  });
}

// ---- 図の再掲（recall） ----

/** recall の元の図。前にあるスライドの図だけ。使えなければ理由 */
export function recallSource(deck: Pick<Deck, "slides">, s: Slide): { diagram: Diagram } | { error: string } | undefined {
  const r = "recall" in s ? s.recall : undefined;
  if (!r) return undefined;
  const at = deck.slides.findIndex((x) => x.id === s.id);
  const i = deck.slides.findIndex((x) => x.id === r.from);
  if (i < 0) return { error: `再掲の元のスライド ${r.from} がない` };
  if (i >= at) return { error: `再掲の元のスライド ${r.from} が前にない（説明済みの図だけ再掲できる）` };
  const d = diagramOf(deck.slides[i]!);
  if (!d) return { error: `スライド ${r.from} に図がない` };
  for (const id of [...(r.keep ?? []), ...(r.focus ?? [])]) if (!d.nodes.some((n) => n.id === id)) return { error: `スライド ${r.from} の図にノード ${id} がない` };
  return { diagram: recallDiagram(d, r.keep) };
}

/** 再掲用に簡略化した図: 線のラベルと吹き出しを省き、keep があればそのノードだけにする */
export function recallDiagram(d: Diagram, keep?: string[]): Diagram {
  const has = new Set((keep?.length ? d.nodes.filter((n) => keep.includes(n.id)) : d.nodes).map((n) => n.id));
  const groups = d.groups.map((g) => ({ ...g, children: g.children.filter((c) => has.has(c)) })).filter((g) => g.children.length);
  const ends = new Set([...has, ...groups.map((g) => g.id)]);
  return {
    ...d,
    nodes: d.nodes.filter((n) => has.has(n.id)),
    edges: d.edges.filter((e) => ends.has(e.from) && ends.has(e.to)).map(({ label: _, ...e }) => e),
    groups,
    callouts: [],
  };
}

/** さらに簡略化: アイコン（記号）のあるノードは、アイコンだけにする */
export function iconOnly(d: Diagram): Diagram {
  return { ...d, nodes: d.nodes.map((n) => (n.icon ? (({ label: _, ...rest }) => ({ ...rest, style: "plain" }))(n) : n)) };
}
