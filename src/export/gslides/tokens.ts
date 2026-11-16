// Google スライド側の描画差を吸収する補正値（書き出し専用）。
// レイアウトの値ではないので src/core/layout/tokens.ts には置かない。値はサムネイル比較で校正する（docs/DECISIONS.md）。
export const gslides = {
  /**
   * API で作ったテキストボックスの内側余白（pt）。Slides API には余白を変える項目がない。
   * 既定値（エディタで作る新規テキストボックスと同じ）は左右 0.1in・上下 0.05in とされる。
   */
  textInset: { x: 7.2, y: 3.6 },
  /** 1 行 1 ボックスで縦中央揃えなので、行間は 100% で固定 */
  lineSpacing: 100,
  /** 縦線・横線の幅 0 を避ける最小値（pt） */
  minLineExtent: 0.01,
} as const;
