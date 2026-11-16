// LayoutIR: 座標確定済みの描画命令列。プレビュー（HTML）と Google スライド書き出しの唯一の入力。
// 単位はすべて pt。色は HEX（トークンから解決済み）。

export type Box = { x: number; y: number; w: number; h: number };

export type Run = {
  text: string;
  bold?: boolean;
  color: string;
  font: "sans" | "mono";
  size: number;
};

export type Paragraph = {
  runs: Run[];
  align: "left" | "center" | "right";
  /** 行送り（pt）。HTML の line-height と Slides の行間はこの値から決める */
  lineHeight: number;
};

export type TextEl = Box & {
  kind: "text";
  id: string;
  /** 段階表示の対象（node:x, edge:a->b, bullet:0 など） */
  target?: string;
  valign: "top" | "middle" | "bottom";
  paragraphs: Paragraph[];
  /** 1 行に収めるべきテキスト（折り返したら overflow 扱い） */
  singleLine?: boolean;
  /** 本文ブロックの 1 行。書き出しでは同じ block の行を 1 つのテキストボックスの段落にまとめる */
  flow?: FlowInfo;
};

/**
 * 本文ブロック（リード文 + 箇条書き）の情報。描画の座標は変えない（プレビューは無視してよい）。
 * left はブロックの左端（字下げの基準）。level があれば箇条書きの項目で、marker はその記号の図形の id。
 */
export type FlowInfo = { block: string; left: number; level?: 1 | 2; marker?: string };

export type ShapeEl = Box & {
  kind: "shape";
  id: string;
  target?: string;
  shape: "rect" | "roundRect" | "ellipse" | "downArrow" | "rightArrow" | "triangle";
  fill?: string;
  stroke?: { color: string; width: number; dashed?: boolean };
  /** 本文ブロックの箇条書きの記号。書き出しではネイティブの箇条書きの記号になる */
  flow?: { block: string };
};

export type LineEl = {
  kind: "line";
  id: string;
  target?: string;
  /** 折れ線。2 点以上 */
  points: { x: number; y: number }[];
  color: string;
  width: number;
  dashed?: boolean;
  arrowEnd?: boolean;
};

export type ImageEl = Box & {
  kind: "image";
  id: string;
  target?: string;
  /** ローカルファイルの絶対パス、または data: URL */
  src: string;
};

export type GroupEl = {
  kind: "group";
  id: string;
  target?: string;
  children: Element[];
};

export type Element = TextEl | ShapeEl | LineEl | ImageEl | GroupEl;

export type SlideIR = {
  /** 書き出しの objectId の元。slideId + step */
  id: string;
  slideId: string;
  step: number;
  background: string;
  elements: Element[];
  notes?: string;
};

export type DeckIR = {
  title: string;
  width: number;
  height: number;
  slides: SlideIR[];
};

export function flatten(els: Element[]): Exclude<Element, GroupEl>[] {
  return els.flatMap((e) => (e.kind === "group" ? flatten(e.children) : [e]));
}
