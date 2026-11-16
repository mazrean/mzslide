// コードブロック → LayoutIR（SPEC §9）。M0 はハイライトなし（等幅・本文色）。shiki は M4。
// 注釈は「等幅フォントの文字幅 × 列位置」で矩形を計算する。
import type { Element } from "../layout/ir.js";
import { zenkakuLength } from "../layout/measure.js";
import { code as T, color } from "../layout/tokens.js";
import type { Code } from "../schema/deck.js";

type Rect = { x: number; y: number; w: number; h: number };

export type AnnotPos = { line: number; col: number; len: number };

/** match の位置を求める。見つからない／一意でない（nth なし）なら null とエラー */
export function findMatch(src: string, match: string, nth?: number): { pos?: AnnotPos; error?: string } {
  const lines = src.replace(/\n$/, "").split("\n");
  const hits: AnnotPos[] = [];
  lines.forEach((l, i) => {
    let from = 0;
    for (;;) {
      const c = l.indexOf(match, from);
      if (c < 0) break;
      hits.push({ line: i, col: zenkakuLength(l.slice(0, c)) * 2, len: zenkakuLength(match) * 2 });
      from = c + match.length;
    }
  });
  if (hits.length === 0) return { error: `"${match}" がコード中に見つからない` };
  if (nth === undefined && hits.length > 1) return { error: `"${match}" が ${hits.length} 箇所ある。nth を指定する` };
  const pos = hits[(nth ?? 1) - 1];
  if (!pos) return { error: `"${match}" の ${nth} 番目がない（${hits.length} 箇所）` };
  return { pos };
}

export function layoutCode(c: Code, area: Rect, idPrefix: string): Element[] {
  const lines = c.src.replace(/\n$/, "").split("\n");
  const cw = T.size * T.charWidthEm;
  const maxCols = Math.max(...lines.map((l) => zenkakuLength(l) * 2));
  const w = Math.min(area.w, maxCols * cw + T.padX * 2);
  const h = Math.min(area.h, lines.length * T.lineBox + T.padY * 2);
  const x0 = area.x + (area.w - w) / 2;
  const y0 = area.y;
  const els: Element[] = [
    { kind: "shape", id: `${idPrefix}_bg`, shape: "rect", x: x0, y: y0, w, h, fill: color[T.bg], stroke: { color: color[T.border], width: T.bgStroke } },
  ];
  const focus = new Set(c.focus ?? []);
  lines.forEach((l, i) => {
    const dim = focus.size > 0 && !focus.has(i + 1);
    els.push({
      kind: "text",
      id: `${idPrefix}_l${i}`,
      target: `line:${i + 1}`,
      x: x0 + T.padX,
      y: y0 + T.padY + i * T.lineBox,
      w: w - T.padX * 2,
      h: T.lineBox,
      valign: "middle",
      singleLine: true,
      paragraphs: [{ align: "left", lineHeight: T.lineBox, runs: [{ text: l || " ", font: "mono", size: T.size, color: dim ? color.gray : color.text }] }],
    });
  });
  c.annotate.forEach((a, i) => {
    const { pos } = findMatch(c.src, a.match, a.nth);
    if (!pos) return;
    const r = { x: x0 + T.padX + pos.col * cw - T.annotPad, y: y0 + T.padY + pos.line * T.lineBox, w: pos.len * cw + T.annotPad * 2, h: T.lineBox };
    els.push({ kind: "shape", id: `${idPrefix}_a${i}`, target: `annot:${i}`, shape: "rect", ...r, stroke: { color: color[a.color], width: T.annotStroke } });
    if (a.label) {
      els.push({
        kind: "text",
        id: `${idPrefix}_al${i}`,
        target: `annot:${i}`,
        x: r.x,
        y: r.y + r.h,
        w: T.annotLabelW,
        h: T.lineBox,
        valign: "top",
        singleLine: true,
        paragraphs: [{ align: "left", lineHeight: T.lineBox, runs: [{ text: a.label, font: "sans", size: T.annotLabelSize, color: color[a.color] }] }],
      });
    }
  });
  return els;
}
