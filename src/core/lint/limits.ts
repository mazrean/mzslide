// 情報量の上限（SPEC §6.3 の初期値）。字数は全角換算（半角 = 0.5）。
export const limits = {
  /** content / diagram / code の見出し */
  title: { chars: 16 },
  /** section の文言 */
  section: { chars: 16 },
  /** inverse: 行数と 1 行の字数 */
  /** chars は SPEC の 20 から 18.5 に。35pt で幅 648pt に入るのは全角 18.5 字まで（元資料の最長も 18.5 字。docs/DECISIONS.md） */
  inverse: { lines: 2, chars: 18.5 },
  /** リード文: 1 行 */
  lead: { chars: 24 },
  /** 箇条書き 1 項目（1 段目・2 段目とも） */
  bullet: { chars: 20 },
  /**
   * content の箇条書き。items は 1 段目の数、lines は 2 段目を含めた行数。
   * visual（図・コード・画像・アイコン）がある場合と、diagram / code スライドは withVisual。
   * lines は SPEC にない。元資料の典型（図なし: 3 項目 + 子 2 行 = 5 行、図あり: 2 項目 + 子 1 行ずつ = 4 行）から決めた（docs/DECISIONS.md）
   */
  content: { items: 4, lines: 5 },
  withVisual: { items: 2, lines: 4 },
  summary: { items: 5 },
  /** 強調（**）: 1 行あたり・スライド全体 */
  emphasis: { perLine: 2, perSlide: 5 },
  /** colored・stepped: ノードがこの数以上なら、色分け・段階表示をすすめる。perStep: 2 コマ目からの 1 コマで出すノードの数 */
  diagram: { nodes: 8, minLabelSize: 12, skeletonLabel: 12, colored: 3, stepped: 3, perStep: 2 },
  /** 赤（視線を集める色）: スライドに書いた指定の数、1 コマで highlight する対象の数（線と行き先のノードで 2） */
  red: { perSlide: 1, perStep: 2 },
  code: { lines: 12 },
} as const;
