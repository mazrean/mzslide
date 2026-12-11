// コードブロック → LayoutIR（SPEC §9）。構文の色は shiki（テーマはトークンで決める）。
// 注釈は「等幅フォントの文字幅 × 列位置」で矩形を計算する。ラベルはコードの左（同じ行）か枠の下。
import { createHighlighter, type Highlighter } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import type { Element, Run } from "../layout/ir.js";
import { estimateWidth, zenkakuLength } from "../layout/measure.js";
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

let hl: Promise<Highlighter> | undefined;
const loaded = new Set<string>();
const warned = new Set<string>();

/** 1 行ずつの色付きの断片。未知の言語・失敗時は本文色だけ */
async function tokenize(src: string, lang: string): Promise<{ text: string; color: string }[][]> {
  const lines = src.replace(/\n$/, "").split("\n");
  try {
    // WASM（Oniguruma）を使わない JS の正規表現エンジン。GUI のサーバ（@hono/node-server が global の Response を差し替える）でも動く
    hl ??= createHighlighter({ themes: [T.theme], langs: [], engine: createJavaScriptRegexEngine() });
    const h = await hl;
    if (!loaded.has(lang)) {
      await h.loadLanguage(lang as never);
      loaded.add(lang);
    }
    return h.codeToTokensBase(lines.join("\n"), { lang: lang as never, theme: T.theme }).map((ts) => ts.map((t) => ({ text: t.content, color: t.color ?? color.text })));
  } catch (e) {
    if (!warned.has(lang)) {
      warned.add(lang);
      console.error(`コードの色付けに失敗（${lang}）: ${(e as Error).message}`);
    }
    return lines.map((l) => [{ text: l, color: color.text }]);
  }
}

export async function layoutCode(c: Code, area: Rect, idPrefix: string): Promise<Element[]> {
  const lines = c.src.replace(/\n$/, "").split("\n");
  const toks = await tokenize(c.src, c.lang);
  const maxCols = Math.max(...lines.map((l) => zenkakuLength(l) * 2));
  // 領域に収まる範囲で、T.size〜T.maxSize の大きさにする（行送り・注釈も同じ比率）
  const left = c.annotate.filter((a) => a.label && a.labelAt === "left");
  const labelW = (k: number) => (left.length ? Math.max(...left.map((a) => estimateWidth(a.label!, T.annotLabelSize * k))) + T.annotLabelGap : 0);
  const fits = (k: number) =>
    maxCols * T.size * k * T.charWidthEm + T.padX * 2 + labelW(k) <= area.w && lines.length * T.lineBox * k + T.padY * 2 <= area.h;
  let k = 1;
  for (let t = T.maxSize / T.size; t > 1; t -= T.sizeStep) if (fits(t)) { k = t; break; }
  const size = T.size * k;
  const lineBox = T.lineBox * k;
  const labelSize = T.annotLabelSize * k;
  const cw = size * T.charWidthEm;
  // 左に置くラベルの幅だけ、コードを右にずらして、全体を中央に置く
  const leftW = labelW(k);
  const w = Math.min(area.w - leftW, maxCols * cw + T.padX * 2);
  const h = Math.min(area.h, lines.length * lineBox + T.padY * 2);
  const x0 = area.x + leftW + (area.w - leftW - w) / 2;
  const y0 = area.y;
  const els: Element[] = [
    { kind: "shape", id: `${idPrefix}_bg`, shape: "rect", x: x0, y: y0, w, h, fill: color[T.bg], stroke: { color: color[T.border], width: T.bgStroke } },
  ];
  const focus = new Set(c.focus ?? []);
  lines.forEach((l, i) => {
    const dim = focus.size > 0 && !focus.has(i + 1);
    const parts = toks[i]?.length ? toks[i]! : [{ text: l, color: color.text }];
    const runs: Run[] = parts.filter((p) => p.text).map((p) => ({ text: p.text, font: "mono", size, color: dim ? color.gray : p.color }));
    els.push({
      kind: "text",
      id: `${idPrefix}_l${i}`,
      target: `line:${i + 1}`,
      x: x0 + T.padX,
      y: y0 + T.padY + i * lineBox,
      w: w - T.padX * 2,
      h: lineBox,
      valign: "middle",
      singleLine: true,
      paragraphs: [{ align: "left", lineHeight: lineBox, runs: runs.length ? runs : [{ text: " ", font: "mono", size, color: color.text }] }],
    });
  });
  c.annotate.forEach((a, i) => {
    const { pos } = findMatch(c.src, a.match, a.nth);
    if (!pos) return;
    const r = { x: x0 + T.padX + pos.col * cw - T.annotPad, y: y0 + T.padY + pos.line * lineBox, w: pos.len * cw + T.annotPad * 2, h: lineBox };
    els.push({ kind: "shape", id: `${idPrefix}_a${i}`, target: `annot:${i}`, shape: "rect", ...r, stroke: { color: color[a.color], width: T.annotStroke } });
    if (a.label) {
      const atLeft = a.labelAt === "left";
      const lw = atLeft ? leftW - T.annotLabelGap : T.annotLabelW;
      els.push({
        kind: "text",
        id: `${idPrefix}_al${i}`,
        target: `annot:${i}`,
        x: atLeft ? x0 - leftW : r.x,
        y: atLeft ? r.y : r.y + r.h,
        w: lw,
        h: lineBox,
        valign: atLeft ? "middle" : "top",
        singleLine: true,
        paragraphs: [{ align: atLeft ? "right" : "left", lineHeight: lineBox, runs: [{ text: a.label, font: "sans", size: labelSize, color: color[a.color] }] }],
      });
    }
  });
  return els;
}
