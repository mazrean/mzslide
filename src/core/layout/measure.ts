// 決定的な文字幅の見積もり（ブラウザに頼らない）。図のノード幅などに使う。
// 正確な描画幅ではないので、はみ出しは HTML 描画時に DOM で検出する（§7.5）。

const narrow = /[ -~ -ɏ｡-ﾟ]/;

/** Arial の ASCII 平均幅 ≒ 0.55em、全角 = 1em として見積もる */
export function estimateWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += narrow.test(ch) ? (/[A-Z@mwMW]/.test(ch) ? 0.68 : /[il.,:;'|!\s]/.test(ch) ? 0.3 : 0.55) : 1;
  return em * size;
}

/** 全角換算の文字数（半角は 0.5） */
export function zenkakuLength(text: string): number {
  let n = 0;
  for (const ch of text) n += narrow.test(ch) ? 0.5 : 1;
  return n;
}
