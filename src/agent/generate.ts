// AI 生成（§11.3）。1 項目ずつ、そのスライドだけを変更できるツールを渡して作らせる。
// 決定的な部分（対象の選定・lint の再試行・3 秒テストと作り直し・保存）はここで行い、AI には言葉選びと構成だけを任せる。
import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { hasErrors, visualRules } from "../core/lint/index.js";
import { outlineIndex, parseOutline, type Chapter, type Outline, type OutlineItem } from "../core/outline/parse.js";
import { buildSkeleton, defaultType } from "../core/outline/skeleton.js";
import type { Slide } from "../core/schema/deck.js";
import { builtinComponentNames } from "../core/layout/index.js";
import { diagramOf } from "../core/symbols/index.js";
import { openRenderer } from "../render/png/index.js";
import { loadAiConfig, type AiConfig } from "./config.js";
import { runPlan, type ComponentPlan, type RecallPlan } from "./plan.js";
import { pool } from "./pool.js";
import { readResearch, runResearch } from "./research.js";
import { reviewable, threeSecondTest, type Verdict } from "./review.js";
import { saveEval } from "./run-review.js";
import { runAgent } from "./sdk.js";
import { autoTypes, DeckSession } from "./session.js";
import { sourcePrompt, type SourceAccess } from "./source.js";
import { deckTools, lintText, symbolLines } from "./tools.js";

export type GenerateOptions = {
  /** 対象の outlineRef（省略時は、未生成・アウトラインが変わった項目） */
  only?: string[];
  /** 生成済み・変更なしの項目も作り直す（locked は除く） */
  force?: boolean;
  /** 3 秒テストを行う（既定 true） */
  review?: boolean;
  /** スケルトンを作るときの meta.profile */
  profile?: string;
  evalName?: string;
  /** 題材のディレクトリ。research.md がなければ、生成の前に調べて作る */
  source?: SourceAccess;
  /** research.md があっても調べ直す */
  research?: boolean;
  log?: (s: string) => void;
};

export type ItemResult = {
  slideId: string;
  outlineRef: string;
  attempts: number;
  ok: boolean;
  lintErrors: number;
  verdict?: Verdict;
  claim: string;
  costUsd: number;
  toolCalls: string[][];
  error?: string;
};

/** 作り直しの上限: lint エラー 3 回（§11.3-6）と 3 秒テスト不合格 2 回（§11.3-8）を合わせて */
const MAX_ATTEMPTS = 3;

/** deck.yaml がなければ、talk.md からスケルトンを作る */
export async function ensureDeck(dir: string, profile?: string, log: (s: string) => void = (t) => console.error(t)) {
  const deckFile = path.join(dir, "deck.yaml");
  if (existsSync(deckFile)) return;
  const { outline } = parseOutline(await readFile(path.join(dir, "talk.md"), "utf8"));
  const skel = buildSkeleton(outline, { ...(profile ? { profile } : {}) });
  await writeFile(deckFile, `# mzslide が管理する Deck（手で編集してもよい）\n${YAML.stringify(skel, { lineWidth: 0 })}`);
  log(`スケルトンを作った: ${deckFile}`);
}

export async function generateDeck(dir: string, opts: GenerateOptions = {}) {
  const log = opts.log ?? ((s: string) => console.error(s));
  await ensureDeck(dir, opts.profile, log);
  const renderer = await openRenderer();
  try {
    const session = await DeckSession.open(dir, { renderer });
    return await runGeneration(session, { ...opts, evalName: opts.evalName ?? path.basename(path.resolve(dir)) });
  } finally {
    await renderer.close();
  }
}

/** 開いている Deck に対して生成する（GUI のサーバからも使う。renderer 付きの session を渡すこと） */
export async function runGeneration(session: DeckSession, opts: GenerateOptions = {}) {
  const log = opts.log ?? ((s: string) => console.error(s));
  const cfg = await loadAiConfig();
  const synced = syncWithOutline(session);
  if (synced.length) log(`アウトラインとの同期: ${synced.join(", ")}`);
  await session.save();

  const idx = outlineIndex(session.outline);
  const sourceOf = (ref: string) => {
    const at = idx.get(ref);
    return at?.item?.hash ?? at?.chapter?.hash;
  };
  const targets = session.deck.slides.filter((s) => {
    if (!reviewable(s) || s.locked) return false;
    if (opts.only) return opts.only.includes(s.outlineRef);
    return opts.force || s.source !== sourceOf(s.outlineRef);
  });
  log(`生成する項目: ${targets.length} 件（${targets.map((s) => s.outlineRef).join(", ")}）`);
  const skipped = session.deck.slides.filter((s) => s.locked && reviewable(s) && s.source !== sourceOf(s.outlineRef));
  for (const s of skipped) log(`warn ${s.id}: locked だがアウトラインが変わっている（${s.outlineRef}）`);

  let researchCostUsd = 0;
  if (opts.source && targets.length) {
    if (opts.research || (await readResearch(session)) === undefined) researchCostUsd = (await runResearch(session, opts.source, log)).costUsd;
    else log("research.md を使う（調べ直すなら消すか --research）");
  }

  // 記号の辞書と図の使い回しを先に決める（並行して作るスライドで、記号が食い違わないように）。1 項目だけの作り直しでは、辞書があれば省く
  let recalls: RecallPlan[] = [];
  let components: ComponentPlan[] = [];
  let planCostUsd = 0;
  if (targets.length && (!opts.only || !session.deck.symbols?.length)) {
    const plan = await runPlan(session, log);
    recalls = plan.recalls;
    components = plan.components;
    planCostUsd = plan.costUsd;
  }

  // 図を再掲するスライドは、元の図ができるのを待つ（元は必ず前にあり、先に始まっているので、待ち合って止まることはない）
  const done = new Map(
    targets.map((s) => {
      let resolve = () => {};
      const promise = new Promise<void>((r) => (resolve = r));
      return [s.outlineRef, { promise, resolve }];
    }),
  );
  const results = await pool(targets, cfg.concurrency, async (s) => {
    const mine = recalls.filter((r) => r.at === s.outlineRef);
    await Promise.all(mine.map((r) => done.get(r.from)?.promise));
    try {
      return await generateItem(session, s.id, cfg, opts.review ?? true, log, sourceOf(s.outlineRef), opts.source, { recalls: mine, components: components.filter((c) => c.at === s.outlineRef) });
    } finally {
      done.get(s.outlineRef)?.resolve();
    }
  });
  const summary = {
    items: results.length,
    ok: results.filter((r) => r.ok).length,
    lintClean: results.filter((r) => r.lintErrors === 0).length,
    reviewed: results.filter((r) => r.verdict).length,
    passed: results.filter((r) => r.verdict?.pass).length,
    costUsd: results.reduce((n, r) => n + r.costUsd, researchCostUsd + planCostUsd),
  };
  const file = await saveEval(opts.evalName ?? path.basename(session.loaded.dir), "generate", { dir: session.loaded.dir, config: cfg, summary, results });
  return { results, summary, file };
}

export async function generateItem(session: DeckSession, slideId: string, cfg: AiConfig, review: boolean, log: (s: string) => void, source?: string, access?: SourceAccess, plan: Pick<Material, "recalls" | "components" | "merged"> = {}): Promise<ItemResult> {
  const s0 = session.slide(slideId);
  const ref = s0.outlineRef;
  const res: ItemResult = { slideId, outlineRef: ref, attempts: 0, ok: false, lintErrors: 0, claim: "", costUsd: 0, toolCalls: [] };
  const tools = deckTools(session, { outlineRefs: [ref], slideId, autosave: true });
  const system = await systemPrompt();
  const material: Material = { research: await readResearch(session), source: access, ...plan };
  let nudged = false;
  let feedback = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    res.attempts = attempt;
    const r = await runAgent({ system, prompt: itemPrompt(session, slideId, feedback, material), tools, ...(access ? { source: { access, exec: false } } : {}), model: cfg.generate, maxTurns: cfg.maxTurns });
    res.costUsd += r.costUsd;
    res.toolCalls.push(r.toolCalls);
    res.claim = r.text.trim().split("\n").pop() ?? "";
    if (!r.ok) {
      res.error = r.error;
      log(`error ${slideId} (${ref}) 試行 ${attempt}: ${r.error}`);
      continue;
    }
    if (!r.toolCalls.includes("upsert_slide")) {
      feedback = "前回は upsert_slide でスライドを保存しなかった。必ず保存すること。";
      continue;
    }
    const ds = await session.check(slideId);
    res.lintErrors = ds.filter((d) => d.severity === "error").length;
    if (hasErrors(ds)) {
      feedback = `前回のスライドに lint の error が残っている。直すこと。\n${lintText(ds)}`;
      log(`lint ${slideId} (${ref}) 試行 ${attempt}: error ${res.lintErrors} 件`);
      continue;
    }
    res.ok = true;
    // 見せ方の警告は、1 回だけ作り直させる（残っても合格にはする）
    const visual = ds.filter((d) => visualRules.has(d.ruleId));
    if (visual.length && !nudged && attempt < MAX_ATTEMPTS) {
      nudged = true;
      feedback = `前回のスライドは lint の error はないが、見せ方が足りない。get_slide で今の内容を見て、直せるものを直すこと（一般的な言葉など、直す必要のないものは残してよい）。\n${lintText(visual)}`;
      log(`見せ方 ${slideId} (${ref}) 試行 ${attempt}: ${visual.map((d) => d.ruleId).join(", ")}`);
      continue;
    }
    if (!review) break;
    const s = session.slide(slideId);
    const pngs = await session.render(slideId);
    const at = outlineIndex(session.outline).get(ref);
    res.verdict = await threeSecondTest(s, at?.item, pngs[pngs.length - 1]!, { model: cfg.review, judgeModel: cfg.judge });
    res.costUsd += res.verdict.costUsd;
    s.review = { pass: res.verdict.pass, perceived: res.verdict.viewer?.claim ?? "", ...(res.verdict.reason ? { reason: res.verdict.reason } : {}), at: new Date().toISOString() };
    log(`${res.verdict.pass ? "pass" : "FAIL"} ${slideId} (${ref}) 試行 ${attempt}: ${res.verdict.viewer?.claim ?? ""}${res.verdict.pass ? "" : ` — ${res.verdict.reason}`}`);
    if (res.verdict.pass) break;
    feedback = `前回のスライドは 3 秒テストで不合格だった。理由を踏まえて作り直すこと（文言を削る・主張を前に出す・要素を減らす）。
- 聴衆が 3 秒で受け取った主張: ${res.verdict.viewer?.claim ?? "（不明）"}
- 読まないと分からない要素: ${res.verdict.viewer?.needsReading.join(" / ") || "なし"}
- 理由: ${res.verdict.reason}`;
  }
  const s = session.slide(slideId);
  if (res.ok && source) s.source = source;
  await session.save();
  return res;
}

let cachedSystem: string | undefined;
export async function systemPrompt(): Promise<string> {
  if (cachedSystem) return cachedSystem;
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "prompts");
  const [sys, patterns] = await Promise.all([readFile(path.join(dir, "system.md"), "utf8"), readFile(path.join(dir, "patterns.md"), "utf8")]);
  cachedSystem = sys.replace("{{patterns}}", patterns);
  return cachedSystem;
}

const itemLine = (i: OutlineItem) => `${i.label}: ${i.text}${i.answer ? ` → ${i.answer}` : ""}`;

/** アウトライン以外の材料 */
export type Material = { research?: string; source?: SourceAccess; recalls?: RecallPlan[]; components?: ComponentPlan[]; /** 1 枚に統合する、元のスライド */ merged?: Slide[] };

/** 1 項目分の指示（§11.3-1: 項目・子項目・前後の項目・論理ラベル） */
export function itemPrompt(session: DeckSession, slideId: string, feedback = "", material: Material = {}): string {
  const s = session.slide(slideId);
  const o = session.outline;
  const at = outlineIndex(o).get(s.outlineRef);
  const { prev, next, where } = neighbors(o, s.outlineRef);
  const lines: string[] = [`担当: スライド ${slideId}（outlineRef: ${s.outlineRef}）。このスライド以外は変更できない。`, `トーク: ${o.meta.title}`, `場所: ${where}`];
  if (at?.item) {
    const it = at.item;
    lines.push("", "# 担当の項目", `- ${itemLine(it)}`, ...it.children.map((c) => `  - ${c}`));
    lines.push("", `既定の型: ${defaultType(it.label)}（論理ラベル「${it.label}」）`);
  } else if (at?.chapter) {
    lines.push("", "# 担当: まとめ", "トーク全体のまとめ（summary）。各章の主張を 1 行ずつ。get_deck で他のスライドの lead を見て、言い直さずに要点を拾う。新しい事実を足さない。");
  }
  lines.push("", "# 前後の項目（文脈。変更しない）", `- 前: ${prev ?? "（なし）"}`, `- 次: ${next ?? "（なし）"}`);
  if (material.merged) {
    lines.push(
      "",
      `# 統合（次の ${material.merged.length} 枚を、この 1 枚にまとめる）`,
      "ユーザーが、複数のスライドを 1 枚に統合すると決めた。全体を貫く主張を 1 つに絞って作り直す。並べて詰め込まない: 重複を消し、図は 1 つにまとめ、削った説明はノートに移す。ノートには元のノートの内容を残す。できあがった文言・図のノードの id は、使えるものをそのまま使う。分割は提案しない。",
      ...material.merged.map((m) => JSON.stringify(mergeSource(m))),
    );
  } else lines.push("", "今のスライドはスケルトン（文言を切り詰めただけ）。get_slide で見てから作り直す。title は章名やトーク名の繰り返しにせず、その 1 枚の話題にする。");
  lines.push("", "# 記号の辞書（図のラベルがこの語そのものなら、自動で記号が付く。ノードには icon: \"sym:<id>\"）", symbolLines(session));
  const figures = figureLines(session, slideId);
  if (figures.length) lines.push("", "# 前のスライドで説明済みの図（recall で再掲できる）", ...figures);
  for (const r of material.recalls ?? []) {
    const from = session.deck.slides.find((x) => x.outlineRef === r.from && diagramOf(x));
    if (from) lines.push(`このスライドでは、${from.id} の図を recall で再掲する（${r.why}）。`);
  }
  lines.push("", `# 使える部品: ${componentNames(session).join(", ")}`);
  for (const c of material.components ?? []) lines.push(`このスライドは、部品で見せる（content の visual.component。合う部品がなければ write_component で書く）: ${c.show}`);
  if (material.source) lines.push("", "# 題材（事実として使える）", sourcePrompt(material.source));
  if (material.research) lines.push("", "# 調査結果（research.md。事実として使える。担当の項目に関係するものだけを選ぶ）", "<research>", material.research.trim(), "</research>");
  if (feedback) lines.push("", "# 前回の結果", feedback);
  return lines.join("\n");
}

/** 統合の材料にする本文（管理用の項目は除く） */
const mergeSource = ({ outlineRef: _o, variants: _v, proposedSplit: _p, source: _s, review: _r, lintOverride: _l, ...body }: Slide) => body;

/** このスライドより前の、図のあるスライド（スケルトンの仮の図は除く） */
function figureLines(session: DeckSession, slideId: string): string[] {
  const at = session.deck.slides.findIndex((s) => s.id === slideId);
  return session.deck.slides.slice(0, Math.max(at, 0)).flatMap((s) => {
    const d = s.source || s.locked ? diagramOf(s) : undefined;
    return d ? [`- ${s.id}「${"title" in s ? s.title : ""}」: ${d.nodes.map((n) => `${n.id}（${n.label ?? n.icon ?? n.id}）`).join("、")}`] : [];
  });
}

function componentNames(session: DeckSession): string[] {
  const dir = path.join(session.loaded.dir, "components");
  const own = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3)) : [];
  return [...new Set([...builtinComponentNames(), ...own])];
}

function neighbors(o: Outline, ref: string): { prev?: string; next?: string; where: string } {
  const flat: { id: string; text: string; where: string }[] = [];
  for (const it of o.preamble) flat.push({ id: it.id, text: itemLine(it), where: "前置き（最初の章の前）" });
  for (const c of o.chapters as Chapter[]) {
    if (!c.items.length) flat.push({ id: c.id, text: `章「${c.title}」`, where: `章「${c.title}」` });
    for (const it of c.items) flat.push({ id: it.id, text: itemLine(it), where: `章「${c.title}」` });
  }
  const i = flat.findIndex((x) => x.id === ref);
  return { prev: flat[i - 1]?.text, next: flat[i + 1]?.text, where: flat[i]?.where ?? "" };
}

/**
 * talk.md の変更を Deck に反映する（§11.6 の前段）。並びはスケルトン（アウトライン順）に揃える。
 * - 生成済みスライド（source あり）は、項目のハッシュで突き合わせて outlineRef を付け直す（項目の挿入で位置の ID がずれても追従する）
 * - 未生成のスライド（source なし・locked でない）はスケルトンの中身なので、新しいスケルトンで置き換える
 * - スライドのない項目には、スケルトンのスライドを入れる
 * - 自動のスライド（タイトル・自己紹介・目次・告知）はスケルトンから作り直す（locked は残す）
 * - アウトラインから消えた項目のスライドは消す。locked は末尾に残して L050 にする
 */
export function syncWithOutline(session: DeckSession): string[] {
  const changes: string[] = [];
  const o = session.outline;
  const idx = outlineIndex(o);
  const byHash = new Map<string, string>();
  for (const [id, at] of idx) {
    const h = at.item?.hash ?? at.chapter?.hash;
    if (h && !byHash.has(h)) byHash.set(h, id);
  }
  const deck = session.deck;
  const kept: Slide[] = [];
  for (const s of deck.slides) {
    if (autoTypes.has(s.type)) {
      kept.push(s);
      continue;
    }
    if (s.source) {
      const ref = byHash.get(s.source);
      if (ref && ref !== s.outlineRef) {
        changes.push(`${s.id}: ${s.outlineRef} → ${ref}`);
        s.outlineRef = ref;
      }
    } else if (!s.locked) continue; // スケルトンは作り直す
    kept.push(s);
  }

  const skel = buildSkeleton(o, { ...(deck.meta.profile ? { profile: deck.meta.profile } : {}) });
  const used = new Set<Slide>();
  const out: Slide[] = [];
  for (const sk of skel.slides as Slide[]) {
    if (autoTypes.has(sk.type)) {
      const old = kept.find((s) => s.id === sk.id && s.type === sk.type);
      if (old) used.add(old);
      out.push(old?.locked ? old : sk);
      if (!old) changes.push(`${sk.id} を追加`);
      continue;
    }
    const mine = kept.filter((s) => !autoTypes.has(s.type) && s.outlineRef === sk.outlineRef && !used.has(s));
    if (mine.length) {
      for (const m of mine) used.add(m);
      out.push(...mine);
    } else {
      const exists = deck.slides.some((s) => s.id === sk.id);
      out.push(sk);
      if (!exists) changes.push(`${sk.id} を追加（${sk.outlineRef}）`);
    }
  }
  for (const s of kept) {
    if (used.has(s)) continue;
    if (s.locked) {
      out.push(s);
      changes.push(`${s.id} は locked なので残した（${s.outlineRef} はアウトラインにない）`);
    } else changes.push(`${s.id} を削除（${s.outlineRef}）`);
  }
  deck.slides = out;
  deck.meta.title = o.meta.title;
  if (o.meta.event) deck.meta.event = o.meta.event;
  else delete deck.meta.event;
  deck.meta.author = o.meta.author;
  deck.meta.chapters = o.chapters.map((c) => c.title);
  deck.meta.outlineHash = o.hash;
  return changes;
}
