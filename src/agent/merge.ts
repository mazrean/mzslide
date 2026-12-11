// スライドの統合: 続いている複数のスライドを 1 枚にする。構造（アウトラインと Deck）は決定的にまとめ、中身は AI が作り直す。
import { readFile, writeFile } from "node:fs/promises";
import { mergeOutlineItems, mergeProblem, refAfterMerge } from "../core/deck/merge.js";
import { outlineIndex, parseOutline } from "../core/outline/parse.js";
import type { Slide } from "../core/schema/deck.js";
import { loadAiConfig } from "./config.js";
import { generateItem } from "./generate.js";
import { SessionError, type DeckSession } from "./session.js";
import type { SourceAccess } from "./source.js";

/**
 * 先頭のスライドに統合し、残りを消す。項目が違えば talk.md の項目もまとめる（保存まで行う）。
 * 統合したスライドの本文は、先頭のスライドのまま。元の本文を originals で返す
 */
export async function mergeStructure(session: DeckSession, slideIds: string[]): Promise<{ slideId: string; originals: Slide[] }> {
  const deck = session.deck;
  const problem = mergeProblem(deck.slides, slideIds);
  if (problem) throw new SessionError(problem);
  const picked = deck.slides.filter((s) => slideIds.includes(s.id));
  const originals = structuredClone(picked);
  const refs = [...new Set(picked.map((s) => s.outlineRef))];
  const keep = picked[0]!;

  if (refs.length > 1) {
    const src = await readFile(session.outlineFile, "utf8");
    const { outline } = parseOutline(src);
    if (outline.hash !== session.outline.hash) throw new SessionError("talk.md が外で変わっている。先に、アウトラインを保存（同期）する");
    await writeFile(session.outlineFile, mergeOutlineItems(src, outline, refs));
    await session.reloadOutline();
    deck.meta.outlineHash = session.outline.hash;
  }
  const hash = outlineIndex(session.outline).get(refs[0]!)?.item?.hash;

  const gone = new Set(picked.slice(1).map((s) => s.id));
  deck.slides = deck.slides.filter((s) => !gone.has(s.id));
  for (const s of deck.slides) {
    const changed = refs.length > 1 && refs.includes(s.outlineRef);
    if (refs.length > 1) s.outlineRef = refAfterMerge(s.outlineRef, refs);
    // 同じ項目に残るスライド（分割の片方など）も、まとめた項目のものとして残す（同期で消えないように）
    if (changed && s.source && hash) s.source = hash;
    // 消したスライドの図を再掲していたら、統合したスライドを指す
    if ("recall" in s && s.recall && gone.has(s.recall.from)) s.recall.from = keep.id;
  }
  if (hash) keep.source = hash;
  for (const k of ["variants", "proposedSplit", "review", "lintOverride"] as const) delete keep[k];
  await session.save();
  return { slideId: keep.id, originals };
}

/** 統合して、AI が 1 枚に作り直す。失敗したら例外（元に戻すのは呼び出し側） */
export async function mergeSlides(session: DeckSession, slideIds: string[], opts: { source?: SourceAccess; log?: (s: string) => void } = {}): Promise<string> {
  const { slideId, originals } = await mergeStructure(session, slideIds);
  const cfg = await loadAiConfig();
  const r = await generateItem(session, slideId, cfg, true, opts.log ?? (() => {}), session.slide(slideId).source, opts.source, { merged: originals });
  if (!r.ok) throw new Error(`統合に失敗したので、元に戻した: ${r.error ?? `lint の error が ${r.lintErrors} 件残った`}`);
  return slideId;
}
