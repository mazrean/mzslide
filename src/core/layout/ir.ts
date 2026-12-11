// LayoutIR: 座標確定済みの描画命令列。プレビュー・発表（HTML）と PNG 化の唯一の入力。
// 単位はすべて pt。色は HEX（トークンから解決済み）。

export type Box = { x: number; y: number; w: number; h: number };

export type Run = {
  text: string;
  bold?: boolean;
  color: string;
  font: "sans" | "mono";
  size: number;
  /** ラベルの頭の記号（画像のパス）。text は空 */
  icon?: string;
};

export type Paragraph = {
  runs: Run[];
  align: "left" | "center" | "right";
  /** 行送り（pt）。HTML の line-height はこの値から決める */
  lineHeight: number;
};

/** 発表モードの動きの手がかり。静止した見た目には関わらない */
export type MotionHint = {
  /** このコマで強調されている（めくったときに脈打つ） */
  pulse?: boolean;
};

export type TextEl = Box & MotionHint & {
  kind: "text";
  id: string;
  /** 段階表示の対象（node:x, edge:a->b, bullet:0 など） */
  target?: string;
  valign: "top" | "middle" | "bottom";
  paragraphs: Paragraph[];
  /** 1 行に収めるべきテキスト（折り返したら overflow 扱い） */
  singleLine?: boolean;
};

export type ShapeEl = Box & MotionHint & {
  kind: "shape";
  id: string;
  target?: string;
  shape: "rect" | "roundRect" | "ellipse" | "downArrow" | "rightArrow" | "triangle";
  fill?: string;
  /** roundRect の角の半径（pt）。省略時は短辺に対する比（トークン diagram.roundRatio） */
  radius?: number;
  stroke?: { color: string; width: number; dashed?: boolean };
};

export type LineEl = MotionHint & {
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

export type ImageEl = Box & MotionHint & {
  kind: "image";
  id: string;
  target?: string;
  /** ローカルファイルの絶対パス、または data: URL */
  src: string;
  /** 記号（§18）の id。スライドをまたいで同じ記号をつなぐ */
  symbol?: string;
  /** 円く切り抜く（箱いっぱいに広げ、はみ出した分は切る） */
  round?: boolean;
  /** 段階表示の dim など（省略時 1） */
  opacity?: number;
};

/** ユーザーが用意する部品（Web Component）。中身は部品が描く。レイアウトは箱だけを決める */
export type ComponentEl = Box & {
  kind: "component";
  id: string;
  target?: string;
  /** カスタム要素の名前 */
  name: string;
  /** 要素の属性になる値 */
  props: Record<string, string | number | boolean>;
  /** 部品のスクリプト（絶対パス）。HTML に埋め込む */
  src: string;
};

export type GroupEl = {
  kind: "group";
  id: string;
  target?: string;
  children: Element[];
};

export type Element = TextEl | ShapeEl | LineEl | ImageEl | ComponentEl | GroupEl;

export type SlideIR = {
  /** slideId + step（段階表示の 1 段） */
  id: string;
  slideId: string;
  step: number;
  /** スライド型（deck.yaml の type）。発表モードの動きの決め方に使う */
  type?: string;
  background: string;
  elements: Element[];
  notes?: string;
};

export type DeckIR = {
  title: string;
  width: number;
  height: number;
  slides: SlideIR[];
  /** 記号（§18）の id → 画像。部品に CSS 変数（--mz-sym-<id>）で渡す */
  symbols?: Record<string, string>;
};

export function flatten(els: Element[]): Exclude<Element, GroupEl>[] {
  return els.flatMap((e) => (e.kind === "group" ? flatten(e.children) : [e]));
}
