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
  textSub: "#5F5F5F", // 2 段目も dk1（元資料の実測）
  white: "#FFFFFF",
  red: "#E33A19", // theme accent2（図の強調）
  gray: "#777777", // theme dk2（図の線・枠）
  green: "#9BBB59", // theme accent3
  purple: "#8064A2", // theme accent4
  orange: "#F79646", // theme accent6
  teal: "#4BACC6", // theme accent5
  link: "#30A3B3", // theme hlink
  codeBg: "#FFFFFF",
} as const;

export type ColorName = keyof typeof color;
export const colorNames = Object.keys(color) as ColorName[];

export const font = {
  /** プレビュー・発表・PNG 用。Arial と同じメトリクスの Arimo と、日本語用に Noto Sans JP を同梱 */
  cssSans: `Arimo, "Noto Sans JP", "Noto Color Emoji", sans-serif`,
  cssMono: `"Roboto Mono", "Noto Sans JP", monospace`,
} as const;

/** 見出し（全スライド共通） */
export const header = {
  marker: { x: -0.5, y: 23.23, w: 29.01, h: 29.62 },
  /** テキストボックス。左端 = pptx の x 36.5 + 内側余白 3.6 */
  title: { x: 40.1, cy: 38.2, h: 42, size: 35, color: "navy" as ColorName },
} as const;

/**
 * 本文（リード文・箇条書き）。pptx の body プレースホルダ x=103.5 + 余白 3.6 = 左端 107.1。
 * 行の置き方は Google スライドの「行間 1.2 行」に合わせる（docs/DECISIONS.md「本文の行は Slides の 1.2 行に合わせる」）:
 * 行の上端を advance ずつ進め、文字は上端から center の位置に中心が来る（増えた行間は行の下に付く）。
 */
export const body = {
  /** 本文の 1 行目の上端。1 行目の中心（76.75, 元資料の実測）− center */
  top: 62.54,
  right: 690,
  /** 本文の左端（字下げの基準） */
  left: 107.1,
  lead: { x: 107.1, size: 24, advance: 34.52, center: 14.21, color: "text" as ColorName, gapAfter: 12 },
  l1: {
    size: 24,
    /** 行送り（24pt・行間 1.2 の Slides の実測） */
    advance: 34.52,
    /** 行の上端から文字の中心まで（24pt・行間 100% の行の高さの半分） */
    center: 14.21,
    color: "text" as ColorName,
    /** 本文の左端 + 36pt（Slides のインデント 左 1.27cm・ぶら下げ 1.27cm の 1/2） */
    textX: 143.1,
    /**
     * 記号: 本文の左端 + first の位置に右端が来る（Slides は記号を 1 行目のインデント位置に右寄せで描く。その差 gap）。
     * size は 24pt の ■ の見た目の一辺（文字サイズ × 0.47）。bottom は行の中心から記号の下端まで（ベースライン）。
     */
    marker: { first: 18, gap: 1.4, size: 11.28, bottom: 8.05, color: "navy" as ColorName, shape: "rect" as const },
  },
  l2: {
    size: 18,
    advance: 26.23,
    center: 10.85,
    color: "textSub" as ColorName,
    /** 本文の左端 + 72pt */
    textX: 179.1,
    /** size は 18pt の ● の見た目の直径（文字サイズ × 0.44） */
    marker: { first: 54, gap: 1.4, size: 7.92, bottom: 5.0, color: "textSub" as ColorName, shape: "ellipse" as const },
  },
} as const;

/** 図・コードなどを置く領域（箇条書きの下端 + gap 〜 bottom） */
/** imageGap: visual.images の画像どうしの間 */
export const visual = { gap: 12, bottom: 372, left: 60, right: 660, imageGap: 12 } as const;

export const pageNumber = {
  box: { x: 671.0, y: 375.32, w: 29.01, h: 29.68 },
  size: 10,
  lineBox: 12,
  color: "white" as ColorName,
  fill: "navy" as ColorName,
} as const;

export const title = {
  band: { x: 0, y: 176.94, w: 127.49, h: 51.06 },
  x: 141.6,
  right: 700,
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
  /** 番号のテキストボックス幅（右揃え） */
  numW: 60,
} as const;

/**
 * 自己紹介。左に大きな円いアバター（主役）、右に名前と QR の札（qr と同じ作り）、その下に箇条書き。
 * 左右とも、全体を縦の中央に置く
 */
export const profile = {
  /** アバター: 縁（ring）の円の中に、円く切り抜いて置く */
  avatar: { x: 50, y: 77, w: 250, ring: 6, stroke: 1.5, fill: "white" as ColorName, border: "navy" as ColorName },
  /** 右の段の左端。アバターがなければ本文の左端 */
  x: 328,
  /** QR の札。名前のすぐ右（x から、名前が長ければ maxX まで右へ寄る） */
  card: { x: 532, maxX: 582, y: 62, w: 108, pad: 11, radius: 11, border: 2, band: 22, size: 15 },
  /** 名前と札の間隔 */
  gap: 12,
  ruby: { cy: 100, size: 16, lineBox: 22, color: "text" as ColorName },
  /** 名前の中心。ルビがなければ札と中央をそろえる（cyAlone） */
  name: { cy: 136, cyAlone: 127, size: 46, lineBox: 56, color: "navy" as ColorName },
  bulletsTop: 206,
} as const;

/**
 * 連絡先（X）の QR。
 * 自己紹介（大きさは profile.card）: 紺の札 1 枚に、QR（白地、真ん中にロゴ）とアカウント名（下の帯）を収める。
 * 内容を伝えるスライド（corner）: 邪魔にならないよう、囲みなしの灰色の QR を右下にじかに置き、下に小さくアカウント名
 */
export const qr = {
  /** w は QR の幅。余白はスライドの地の色で取れるので、枠は要らない */
  corner: { x: 623, y: 326, w: 60, color: "gray" as ColorName, bg: "bg" as ColorName, label: { cy: 393, w: 66, size: 9, lineBox: 12 } },
  fill: "white" as ColorName,
  color: "navy" as ColorName,
  handleColor: "white" as ColorName,
  /** 真ん中のロゴ（X のアプリのアイコンと同じ、濃い四角に白い X）: 白地・四角・ロゴの大きさ（QR の幅に対する比） */
  logo: { bg: 0.24, tile: 0.22, size: 0.145, radiusRatio: 0.22 },
  /** 帯の左右の余白（札の端から）。アカウント名が長ければ、収まる大きさまで縮める */
  bandPadX: 4,
  /** QR のある Deck のページ番号。QR の右、スライドの右端に付ける */
  pageNumberX: canvas.w - pageNumber.box.w,
  /** 右下の QR と本文などとの間隔 */
  gap: 6,
  /** PNG にするときの、QR のセル 1 つの大きさ（px） */
  cellPx: 20,
  /** 文字幅の見積もりの余裕（アカウント名、自己紹介の名前） */
  textSlack: 1.08,
} as const;

export const diagram = {
  labelSize: 18,
  minLabelSize: 12,
  /** 段階表示で薄くしたアイコンの不透明度（文字・線はグレーにする） */
  dimOpacity: 0.3,
  nodeH: 29.1,
  nodePadX: 8,
  /** pptx の値（76200 EMU / 38100 EMU）。元画像の実測とも一致 */
  boxStroke: 3,
  edgeStroke: 1.5,
  edgeColor: "gray" as ColorName,
  labelColor: "text" as ColorName,
  edgeLabelSize: 15,
  edgeLabelColor: "text" as ColorName,
  /** 縦の線の右に置くラベルの、線からの距離 */
  edgeLabelGap: 6,
  /** 斜めの線のラベルを、線の中点からどれだけ下げるか（文字サイズ比） */
  edgeLabelDrop: 0.3,
  /** 見えない箱なので、Slides で字幅が広くても折り返さないよう大きめに取る（文字サイズ比） */
  labelBoxSlack: 4,
  nodeSpacing: 77,
  layerSpacing: 33.4,
  /** 自動配置で、中心のずれがこれ以下なら同じ行・列とみなす（pt） */
  laneTolerance: 8,
  /** 角丸の半径（短辺に対する比） */
  roundRatio: 0.16,
  group: { pad: 10, labelInset: 4, stroke: 1.5, labelColor: "gray" as ColorName },
  /** ノードの中のアイコン（ノードの高さ比）と、文字との間隔。plain のアイコンノードはアイコンを上、文字を下に置く */
  icon: { inBox: 0.72, gap: 5, plainSize: 48, plainLabelSize: 11, plainLabelGap: 2 },
  /** style: code（コマンドなどを等幅で見せる枠）。他のノードと幅をそろえない */
  codeNode: { stroke: "navy" as ColorName, strokeWidth: 1.5, /** 等幅の文字の行ボックス（文字サイズ比） */ lineBoxRatio: 1.6 },
  /** グループのラベルを、枠の上端から pad の何割下げるか */
  groupLabelDrop: 0.4,
  /** 線のラベルの左右に取る余白（edgeLabelGap の倍数） */
  labelGapMargin: 4,
  /** 素材集にないアイコンの代わりに描く点線の枠 */
  missingIcon: { color: "gray" as ColorName, width: 1 },
  /** 太い矢印（edge kind: block）。幅は両端のノードの狭い方に対する比。右向きの高さはノードの高さ比 */
  block: { widthRatio: 0.75, maxW: 150, gap: 4, color: "navy" as ColorName, minH: 22, rightHRatio: 1.4 },
  /** 太い矢印の形（Slides の DOWN_ARROW / RIGHT_ARROW の既定: 軸の太さは 50%、頭の長さは短辺 × 0.5） */
  blockShape: { shaft: 0.5, head: 0.5 },
  /** 吹き出し（対象の下に、上向きの三角で指す） */
  callout: { size: 13, padX: 10, padY: 5, pointer: 8, gap: 4, fill: "navy" as ColorName, color: "white" as ColorName },
  /**
   * 図が領域の高さの sparse 未満しか使わないとき（1 行だけの図など）は、maxGrow 倍まで拡大して縦も中央に置く。
   * それ以外は等倍・上端（元資料の図はこの形。拡大すると元資料からずれる）
   */
  maxGrow: 1.5,
  sparse: 0.6,
  /** 往復の線（a→b と b→a）をずらす量（ノードの高さ比） */
  parallelOffset: 0.22,
  /** ラベルの行ボックス（文字サイズ比） */
  lineBoxRatio: 1.4,
} as const;

/** 図の中のラベルの頭に付ける記号（SPEC §18）。大きさ・間隔・下げ幅は文字サイズ比 */
export const symbol = { inlineSize: 0.95, inlineGap: 0.18, inlineLead: 0.06, inlineDrop: 0.12 } as const;

/** 図の再掲（SPEC §18）。主役があれば左の sideRatio、なければ中央の soloRatio の幅に置く */
export const recall = { sideRatio: 0.28, gap: 20, soloRatio: 0.7, minH: 40, divider: { color: "gray" as ColorName, width: 0.75 } } as const;

/** 横棒グラフ。行の高さは領域を本数で割り、maxRow で頭打ち */
export const chart = {
  labelSize: 18,
  valueSize: 18,
  lineBox: 25,
  maxRow: 56,
  /** 棒の太さ（行の高さ比） */
  barRatio: 0.55,
  /** ラベルの列の幅の上限（領域の幅比） */
  maxLabelRatio: 0.35,
  gap: 10,
  /** 幅の見積もりの余裕（見積もりは実際の字幅と少しずれる） */
  textSlack: 1.15,
  bar: "gray" as ColorName,
  highlight: "red" as ColorName,
  text: "text" as ColorName,
} as const;

/** 線の矢じり（HTML 描画）。Google スライドの FILL_ARROW に近い大きさ */
export const arrow = { lenPerWidth: 4.5, minLen: 6, halfRatio: 0.45 } as const;

/** アイコンを塗り直して作る PNG の幅（px） */
export const iconPngPx = 256;

export const code = {
  size: 13,
  lineBox: 17,
  /** 領域に余裕があれば、この大きさまで拡大する（元資料のコードは 18pt 前後）。縮小はしない。sizeStep は試す倍率の刻み */
  maxSize: 18,
  sizeStep: 0.05,
  padX: 10,
  padY: 8,
  annotStroke: 2,
  annotPad: 2,
  annotLabelSize: 13,
  annotLabelW: 200,
  bgStroke: 0.75,
  /** 等幅フォント 1 文字の送り幅（em）。Roboto Mono は 0.6em（全角は 2 文字分） */
  charWidthEm: 0.6,
  bg: "codeBg" as ColorName,
  border: "gray" as ColorName,
  /** 構文の色（shiki のテーマ）。元資料のコードは GitHub の明るいテーマに近い */
  theme: "github-light",
  /** 左に置く注釈ラベルとコードの間 */
  annotLabelGap: 8,
} as const;

export const screenshot = {
  box: { x: 36.5, y: 18.56, w: 634.5, h: 360.26 },
  /** 画像が未指定のときの枠（スケルトン・GUI でのドロップ待ち） */
  placeholder: { color: "gray" as ColorName, stroke: 1.5, size: 18, lineBox: 26, text: "画像を指定" },
} as const;

/** 末尾の告知スライドの URL 行（元資料 #25, #27 の推測） */
export const promo = { urlSize: 18, urlColor: "link" as ColorName, lineBox: 26 } as const;

/**
 * 発表モードの動き（HTML だけ。PNG と各コマの見た目は変えない）。
 * 動きは前後のコマの LayoutIR の差分から決める。AI は触らない。時間は ms、距離は pt。
 * 参考: https://cp-20.github.io/regex-calc/ （同じ要素はコマをまたいで動かし、それ以外は入れ替える）
 */
export const motion = {
  /** 前後のコマにある同じ要素: 位置・大きさ・色を補間 */
  morph: { duration: 420, easing: "cubic-bezier(.22,1,.36,1)" },
  /** 前のコマにしかない要素は、すぐ薄く消す */
  fadeOut: { duration: 150 },
  /** 背景色が変わるとき（章扉など）の入れ替え */
  backdrop: { duration: 320 },
  /** 新しく出る要素（既定） */
  fadeIn: { duration: 220, delay: 110 },
  /** 箇条書き・行: 少し下から */
  rise: { duration: 360, delay: 110, offset: 6 },
  /** 図のノード・グループ: 中心から少し拡大 */
  grow: { duration: 320, delay: 110, from: 0.92 },
  /** 注釈・吹き出し: はずむように */
  pop: { duration: 300, delay: 140, from: 0.8, easing: "cubic-bezier(.34,1.56,.64,1)" },
  /**
   * 線・太い矢印: 始点から引く。矢じりは headAt、ラベルは labelAt（引く時間に対する割合）から出す。
   * maskWidth: 線を隠すマスクの太さ（線幅の倍数。折れ目も覆えるように）
   */
  draw: { duration: 380, delay: 90, easing: "cubic-bezier(.6,0,.2,1)", headAt: 0.75, headDuration: 120, labelAt: 0.6, maskWidth: 4 },
  /** 記号: 別のスライドへ移ったとき、新しい記号はこう出る */
  symbol: { duration: 340, delay: 160, from: 0.6, easing: "cubic-bezier(.34,1.56,.64,1)" },
  /** 強調したもの: 一度だけ脈打つ */
  pulse: { duration: 520, delay: 120, scale: 1.12 },
  /** 引いた線・強調した線の上を、粒が 1 回流れる（向きを示す）。r は粒の半径（線幅の倍数） */
  packet: { duration: 620, r: 2.6 },
  /** 同じコマで複数の対象が出るときの時間差（上限あり） */
  stagger: { step: 70, max: 350 },
  /** 部品（Web Component）に mz-play で渡す時間。数え上げなど */
  component: { duration: 900, delay: 120 },
  /** 目次: 前の目次の「今の章」から今の章へ色を移す */
  agenda: { duration: 620 },
  easeOut: "cubic-bezier(.22,1,.36,1)",
  /** 画像を動かすときに混ぜる、ごく小さな縮小（docs/DECISIONS.md「画像は小さな縮小を混ぜて動かす」） */
  imageNudge: 0.999,
} as const;

/**
 * 部品（Web Component）に渡すデザイン。部品は色・書体・文字の大きさをここから CSS 変数（--mz-*）で受け取る。
 * 文字の大きさは pt。display は数字などを大きく見せるとき
 */
export const component = {
  size: { display: 72, title: header.title.size, body: body.l1.size, sub: body.l2.size, caption: 14 },
} as const;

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
  qr,
  diagram,
  symbol,
  recall,
  chart,
  code,
  screenshot,
  arrow,
  promo,
  motion,
  component,
};
export type Tokens = typeof tokens;

export function hex(c: ColorName): string {
  return color[c];
}
