// スライドの統合（AI・ファイルを使わない部分。GUI からも読むので、node のモジュールに依存しない）。
// 別々の項目のスライドを 1 枚にするときは、talk.md の項目もまとめる（アウトラインは構成の唯一の正なので、Deck だけでは統合しない）。
import type { Outline } from "../outline/parse.js";
import type { Slide } from "../schema/deck.js";

const auto = new Set(["title", "profile", "agenda", "promo"]);

/** 項目の ID（p.i0、c1.i2）→ 章と番号 */
const parseRef = (ref: string) => {
  const m = ref.match(/^(p|c\d+)\.i(\d+)$/);
  return m ? { list: m[1]!, n: Number(m[2]) } : undefined;
};

/** 統合できない理由（できるなら undefined） */
export function mergeProblem(slides: Slide[], ids: string[]): string | undefined {
  const at = [...new Set(ids)].map((id) => slides.findIndex((s) => s.id === id)).sort((a, b) => a - b);
  if (at.length < 2) return "統合するスライドを 2 枚以上選ぶ";
  if (at[0]! < 0) return "選んだスライドがない";
  if (at.some((x, i) => x !== at[0]! + i)) return "統合できるのは、続いているスライドだけ";
  const picked = at.map((i) => slides[i]!);
  if (picked.some((s) => auto.has(s.type))) return "タイトル・自己紹介・目次・告知は統合できない";
  const locked = picked.filter((s) => s.locked);
  if (locked.length) return `locked（手で編集済み）のスライドがある（${locked.map((s) => s.id).join("、")}）。先に locked を外す`;
  const refs = [...new Set(picked.map((s) => s.outlineRef))];
  if (refs.length === 1) return undefined;
  const items = refs.map(parseRef);
  if (items.some((x) => !x || x.list !== items[0]?.list)) return "統合できるのは、同じ章の中だけ";
  if (items.some((x, i) => x!.n !== items[0]!.n + i)) return "間に、スライドのない項目がある";
  return undefined;
}

/** talk.md（src。解析した結果が outline）の続いた項目 refs を、先頭の項目の子項目にまとめる。行の文言は変えない（字下げだけ） */
export function mergeOutlineItems(src: string, outline: Outline, refs: string[]): string {
  const first = parseRef(refs[0]!);
  const list = first?.list === "p" ? outline.preamble : outline.chapters.find((c) => c.id === first?.list)?.items;
  const items = refs.map((r) => list?.find((i) => i.id === r));
  if (!list || items.some((i) => !i)) throw new Error(`アウトラインに ${refs.join("・")} がない`);
  const from = items[1]!.line;
  // 終わりは、次の項目か次の章の手前
  const next = [...outline.preamble, ...outline.chapters, ...outline.chapters.flatMap((c) => c.items)].map((x) => x.line).filter((l) => l > items.at(-1)!.line);
  const to = Math.min(...next, Infinity);
  return src
    .split("\n")
    .map((l, i) => (i + 1 >= from && i + 1 < to && /^\s*[-*]\s/.test(l) ? `  ${l}` : l))
    .join("\n");
}

/** 統合した後の outlineRef（後ろの項目は番号が詰まる） */
export function refAfterMerge(ref: string, refs: string[]): string {
  if (refs.includes(ref)) return refs[0]!;
  const x = parseRef(ref);
  const last = parseRef(refs.at(-1)!);
  if (!x || !last || x.list !== last.list || x.n < last.n) return ref;
  return `${x.list}.i${x.n - (refs.length - 1)}`;
}
