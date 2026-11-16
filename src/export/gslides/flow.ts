// 本文ブロック（リード文 + 箇条書き）を 1 つのテキストボックスにする（純粋関数）。
// プレビューは 1 行ずつ置くが、Slides では段落を並べ、記号はネイティブの箇条書きにする。
// 手順と、その理由（API の挙動）は docs/DECISIONS.md「箇条書きを Slides のネイティブの箇条書きにできるか」。
import type { slides_v1 } from "googleapis";
import type { Run } from "../../core/layout/ir.js";
import { font } from "../../core/layout/tokens.js";
import { gslides as G } from "./tokens.js";

type Req = slides_v1.Schema$Request;

export type FlowMarker = { x: number; size: number; color: string; shape: "rect" | "ellipse" | "roundRect" };

export type FlowPara = {
  runs: Run[];
  /** 文字の左端（pt） */
  x: number;
  /** 行の中心 y（pt）。プレビューの行ボックスの中心 */
  cy: number;
  /** 箇条書きの階層。リード文は undefined */
  level?: 1 | 2;
  marker?: FlowMarker;
};

export type FlowBlock = { paras: FlowPara[]; right: number };

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt = (v: number) => ({ magnitude: r3(v), unit: "PT" });

export function rgb(hex: string): slides_v1.Schema$RgbColor {
  const h = hex.replace("#", "");
  return {
    red: r3(parseInt(h.slice(0, 2), 16) / 255),
    green: r3(parseInt(h.slice(2, 4), 16) / 255),
    blue: r3(parseInt(h.slice(4, 6), 16) / 255),
  };
}

const maxSize = (p: FlowPara) => Math.max(...p.runs.map((r) => r.size));

/** Slides の 1 行の高さ（行間 100%）。段落内の最大の文字サイズで決まる。1 行目の文字の位置はこれで決まる */
export function slidesLineHeight(p: FlowPara): number {
  return maxSize(p) * G.flow.lineRatio + G.flow.linePad;
}

/** 行間 G.flow.lineSpacing のときの行送り。増えた分は行の下に付く（1 行目の位置は行間によらない） */
export function slidesLineAdvance(p: FlowPara): number {
  return maxSize(p) * G.flow.advanceRatio + G.flow.advancePad;
}

const tabs = (level?: 1 | 2) => (level ? "\t".repeat(G.bullet.tabs[level]) : "");
const paraText = (p: FlowPara) => p.runs.map((r) => r.text).join("");

/**
 * 1 ブロック分のリクエスト。インデックスはすべてここで計算する（読み戻しなし）。
 * 1. タブ付きの本文 + 末尾にダミー段落（タブ 0）を入れる
 * 2. 箇条書きの段落全体を記号のスタイル（色・大きさ）にする
 * 3. createParagraphBullets（タブが消え、階層が決まる。ダミーがあるので階層は絶対値になる）
 * 4. ダミー段落を消す
 * 5. 本文の文字スタイルを、段落全体を 1 回で覆わない範囲に分けて当てる（記号のスタイルを残すため）
 * 6. 段落スタイル（行間・段落前の間隔・字下げ）
 */
export function flowReqs(pageId: string, id: string, b: FlowBlock): Req[] {
  const ps = b.paras;
  if (ps.length === 0) return [];
  const ix = G.textInset.x;
  const iy = G.textInset.y;
  // 記号は字下げ位置の左側に描かれるので、箱の左端は記号の左端までとる
  const contentX = Math.min(...ps.map((p) => Math.min(p.x, p.marker?.x ?? p.x)));
  const hs = ps.map(slidesLineHeight);
  const top = ps[0]!.cy - hs[0]! / 2 + G.flow.dy;
  const bottom = ps.at(-1)!.cy - hs.at(-1)! / 2 + slidesLineAdvance(ps.at(-1)!) + G.flow.dy;
  const reqs: Req[] = [
    {
      createShape: {
        objectId: id,
        shapeType: "TEXT_BOX",
        elementProperties: {
          pageObjectId: pageId,
          size: { width: pt(b.right - contentX + ix * 2), height: pt(bottom - top + iy * 2) },
          transform: { scaleX: 1, scaleY: 1, translateX: r3(contentX - ix), translateY: r3(top - iy), unit: "PT" },
        },
      },
    },
  ];

  const hasItems = ps.some((p) => p.level);
  const dummy = hasItems ? `\n${G.bullet.dummyText}` : "";
  const raw = ps.map((p) => tabs(p.level) + paraText(p)).join("\n") + dummy;
  reqs.push({ insertText: { objectId: id, insertionIndex: 0, text: raw } });

  if (hasItems) {
    // 2. 記号のスタイル（タブ込みのインデックス）
    let i = 0;
    let firstItem = -1;
    for (const p of ps) {
      const len = tabs(p.level).length + paraText(p).length + 1; // 改行込み（ダミーがあるので最後の段落にも改行がある）
      if (p.level && p.marker) {
        if (firstItem < 0) firstItem = i;
        reqs.push(textStyle(id, i, i + len, { font: "sans", size: markerFontSize(p.marker), color: p.marker.color }));
      } else if (p.level && firstItem < 0) firstItem = i;
      i += len;
    }
    // 3. 箇条書き化（最初の項目からダミーまで）
    reqs.push({ createParagraphBullets: { objectId: id, textRange: { type: "FROM_START_INDEX", startIndex: firstItem }, bulletPreset: G.bullet.preset } });
    // 4. ダミー段落を消す（タブが消えた後のインデックス）
    const len = ps.map(paraText).join("\n").length;
    reqs.push({ deleteText: { objectId: id, textRange: { type: "FIXED_RANGE", startIndex: len, endIndex: len + dummy.length } } });
  }

  // 5, 6. 本文の文字スタイルと段落スタイル（タブが消えた後のインデックス）
  let i = 0;
  for (const [k, p] of ps.entries()) {
    const start = i;
    const textLen = paraText(p).length;
    const isLast = k === ps.length - 1;
    const end = start + textLen + (isLast ? 0 : 1); // 改行も本文のスタイルにする（行の高さを本文で決めるため）
    for (const [a, z, r] of splitRuns(start, p.runs, !!p.level, end)) reqs.push(textStyle(id, a, z, r));
    const indentStart = p.x - contentX;
    const indentFirst = p.marker ? p.marker.x + p.marker.size + G.bullet.gap - contentX : indentStart;
    // 行 k の上端 = 行 k-1 の上端 + 行送り + 段落前の間隔。上端は「中心 − 100% の行の高さ / 2」
    const spaceAbove = k === 0 ? 0 : ps[k]!.cy - hs[k]! / 2 - (ps[k - 1]!.cy - hs[k - 1]! / 2) - slidesLineAdvance(ps[k - 1]!);
    reqs.push({
      updateParagraphStyle: {
        objectId: id,
        textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: Math.max(end, start + 1) },
        style: {
          alignment: "START",
          lineSpacing: G.flow.lineSpacing,
          spaceAbove: pt(Math.max(0, spaceAbove)),
          spaceBelow: pt(0),
          indentStart: pt(indentStart),
          indentFirstLine: pt(indentFirst),
          spacingMode: "NEVER_COLLAPSE",
        },
        fields: "alignment,lineSpacing,spaceAbove,spaceBelow,indentStart,indentFirstLine,spacingMode",
      },
    });
    i = start + textLen + 1;
  }
  reqs.push({
    updateShapeProperties: {
      objectId: id,
      shapeProperties: { contentAlignment: "TOP", autofit: { autofitType: "NONE" } },
      fields: "contentAlignment,autofit.autofitType",
    },
  });
  return reqs;
}

/** 記号の文字サイズ。■ / ● は文字サイズより小さく描かれるので、見た目の一辺から逆算する */
export function markerFontSize(m: FlowMarker): number {
  return m.size / (m.shape === "ellipse" ? G.bullet.discRatio : G.bullet.squareRatio);
}

/**
 * ランを [start, end) の範囲に並べる。箇条書きの段落では、1 つの範囲が段落の文字全体を覆わないよう、
 * 最後のランの末尾 1 文字（と改行）を別の範囲に分ける。1 文字だけの段落は分けられない（記号も本文のスタイルになる）。
 */
export function splitRuns(start: number, runs: Run[], isItem: boolean, end: number): [number, number, Run][] {
  const out: [number, number, Run][] = [];
  let i = start;
  for (const r of runs) {
    if (r.text.length) out.push([i, i + r.text.length, r]);
    i += r.text.length;
  }
  if (out.length === 0) return out;
  const last = out.at(-1)!;
  last[1] = end; // 改行を最後のランに含める
  if (isItem && out.length === 1 && last[1] - last[0] >= 2) {
    const [a, z, r] = last;
    const textEnd = i; // 改行を除いた末尾
    const cut = textEnd - 1 > a ? textEnd - 1 : a + 1;
    out.splice(-1, 1, [a, cut, r], [cut, z, r]);
  }
  return out;
}

function textStyle(id: string, start: number, end: number, r: Pick<Run, "font" | "size" | "color" | "bold">): Req {
  return {
    updateTextStyle: {
      objectId: id,
      textRange: { type: "FIXED_RANGE", startIndex: start, endIndex: end },
      style: {
        fontFamily: r.font === "mono" ? font.mono : font.sans,
        fontSize: pt(r.size),
        bold: !!r.bold,
        foregroundColor: { opaqueColor: { rgbColor: rgb(r.color) } },
      },
      fields: "fontFamily,fontSize,bold,foregroundColor",
    },
  };
}
