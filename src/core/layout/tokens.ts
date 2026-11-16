// デザイントークン。色・座標・サイズはこのファイル以外にハードコードしない。
// 値の出典: fixtures/godebug の元 .pptx（1440×810pt。720pt 幅に換算＝1/2）と、
// 元スライド画像（reference/）からの実測。経緯は docs/DECISIONS.md。
//
// テキストは「1 行 = 1 テキストボックス、縦中央揃え」で置く。
// 行ボックス（line box）の高さと中心 y を決めれば、フォントのメトリクス差に強い。

export const canvas = { w: 720, h: 405 } as const;

export const color = {
  bg: "#F2F3F7", // theme lt1
  navy: "#111F4D", // theme accent1
  text: "#5F5F5F", // theme dk1
  textSub: "#6B6B6B",
  white: "#FFFFFF",
  red: "#E0442B",
  gray: "#808080",
  green: "#8BC34A",
  purple: "#7E57C2",
  orange: "#F4A04A",
  teal: "#2BA3B5",
  codeBg: "#FFFFFF",
} as const;

export type ColorName = keyof typeof color;
export const colorNames = Object.keys(color) as ColorName[];

export const font = {
  /** 書き出し（Google スライド）で指定するフォント名 */
  sans: "Arial",
  mono: "Roboto Mono",
  /** プレビュー／PNG 用。Arial と同じメトリクスの Arimo と、日本語用に Noto Sans JP を同梱 */
  cssSans: `Arimo, "Noto Sans JP", "Noto Color Emoji", sans-serif`,
  cssMono: `"Roboto Mono", "Noto Sans JP", monospace`,
} as const;

/** 見出し（全スライド共通） */
export const header = {
  marker: { x: -0.5, y: 23.23, w: 29.01, h: 29.62 },
  /** テキストボックス。左端 = pptx の x 36.5 + 内側余白 3.6 */
  title: { x: 40.1, cy: 38.2, h: 42, size: 35, color: "navy" as ColorName },
} as const;

/** 本文（リード文・箇条書き）。pptx の body プレースホルダ x=103.5 + 余白 3.6 */
export const body = {
  /** 本文の 1 行目の行ボックス上端 */
  top: 59.3,
  right: 690,
  lead: { x: 107.1, size: 24, lineBox: 34.9, color: "text" as ColorName, gapAfter: 12 },
  l1: {
    size: 24,
    lineBox: 34.9,
    color: "text" as ColorName,
    textX: 143.1,
    marker: { x: 112.6, size: 10.5, dy: 2.8, color: "navy" as ColorName, shape: "rect" as const },
  },
  l2: {
    size: 18,
    lineBox: 26.6,
    color: "textSub" as ColorName,
    textX: 179.1,
    marker: { x: 151.9, size: 7.4, dy: 1.3, color: "textSub" as ColorName, shape: "ellipse" as const },
  },
} as const;

/** 図・コードなどを置く領域（箇条書きの下端 + gap 〜 bottom） */
export const visual = { gap: 12, bottom: 372, left: 60, right: 660 } as const;

export const pageNumber = {
  box: { x: 671.0, y: 375.32, w: 29.01, h: 29.68 },
  size: 10,
  color: "white" as ColorName,
  fill: "navy" as ColorName,
} as const;

export const title = {
  band: { x: 0, y: 176.94, w: 127.49, h: 51.06 },
  x: 141.6,
  event: { cy: 186.6, lineBox: 26, size: 19, color: "text" as ColorName },
  title: { cy: 214.2, lineBox: 36, size: 27, color: "navy" as ColorName },
  author: { cy: 255.2, lineBox: 24, size: 18, color: "text" as ColorName },
} as const;

export const inverse = {
  size: 35,
  color: "white" as ColorName,
  bg: "navy" as ColorName,
  /**
   * 行のかたまりの中心 y。段階表示で後から出る行も場所を確保する（元資料の Q → Q+A は
   * 2 行分の箱の中央揃えで、Q の位置が変わらない）
   */
  centerY: 201.4,
  lineBox: 37.9,
  margin: 36,
} as const;

export const agenda = {
  /** 1 項目目の中心 y と項目間隔 */
  firstCy: 113.4,
  pitch: 71.0,
  bar: { x: 211.65, w: 0.75, h: 60.56, color: "navy" as ColorName },
  num: { right: 203.1, size: 24, color: "navy" as ColorName },
  item: { x: 220.2, size: 24, lineBox: 34, color: "text" as ColorName, currentColor: "navy" as ColorName },
} as const;

export const profile = {
  name: { x: 40.1, cy: 38.2, size: 35, color: "navy" as ColorName },
  ruby: { x: 40.74, w: 134.46, cy: 19.4, size: 16, color: "text" as ColorName },
  avatar: { x: 103.5, y: 134.3, w: 171.21, h: 171.21 },
  bulletsX: 274.73 - 103.5,
  qr: { x: 311.07, y: 231.39, w: 116.72 },
  handle: { x: 305.88, w: 127.13, cy: 367, size: 18, color: "text" as ColorName },
} as const;

export const diagram = {
  labelSize: 18,
  minLabelSize: 12,
  nodeH: 29.1,
  nodePadX: 8,
  boxStroke: 2,
  edgeStroke: 1.2,
  edgeColor: "gray" as ColorName,
  labelColor: "text" as ColorName,
  edgeLabelSize: 15,
  nodeSpacing: 77,
  layerSpacing: 33.4,
  roundRadius: 4,
} as const;

export const code = {
  size: 13,
  lineBox: 17,
  padX: 10,
  padY: 8,
  annotStroke: 2,
  annotLabelSize: 12,
  /** 等幅フォント 1 文字の送り幅（em）。Roboto Mono は 0.6em */
  charWidthEm: 0.6,
  bg: "codeBg" as ColorName,
  border: "gray" as ColorName,
} as const;

export const screenshot = { box: { x: 36.5, y: 18.56, w: 634.5, h: 360.26 } } as const;

/** 書き出し先（Google スライド）のテキストボックス内側余白。HTML 側でも同じ余白を置く */
export const textInset = { x: 0, y: 0 } as const;

export const tokens = {
  canvas,
  color,
  font,
  header,
  body,
  visual,
  pageNumber,
  title,
  inverse,
  agenda,
  profile,
  diagram,
  code,
  screenshot,
  textInset,
};
export type Tokens = typeof tokens;

export function hex(c: ColorName): string {
  return color[c];
}
