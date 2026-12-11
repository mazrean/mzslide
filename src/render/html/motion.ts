// 発表モードの動きのための「対応キー」。前後のコマで同じキーの要素は位置・大きさ・色を補間し、
// それ以外は入れ替える（消える・出る）。キーは LayoutIR から決定的に決める（AI は関わらない）。
//
// - 同じスライドの段階どうし: 要素 ID がそのまま対応する（段階は要素を消す・色を変えるだけで座標は同じ）
// - スライドをまたぐとき: ID の先頭のスライド ID を外した「役割」で対応させる
//   （見出し・ページ番号・目次・同じ ID の図のノード。コードの行は中身で対応させる。
//    吹き出し・注釈・箇条書きは番号しかないので、別のスライドとは対応させない）
import type { Element, SlideIR } from "../../core/layout/ir.js";

export type MotionAttrs = {
  /** 対応キー（data-k） */
  key: string;
  /** 段階表示の対象（data-t）。グループの子は親の対象を継ぐ */
  target?: string;
  /** 記号（SPEC §18）の id（data-sym） */
  symbol?: string;
  /** このコマで強調されている（data-hl） */
  pulse?: boolean;
};

const textOf = (e: Element) => (e.kind === "text" ? e.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n") : "");

/** スライドの全要素（グループの中も）について、id → 対応キーと対象 */
export function motionAttrs(s: SlideIR): Map<string, MotionAttrs> {
  const out = new Map<string, MotionAttrs>();
  const seen = new Map<string, number>();
  const prefix = `${s.slideId}_`;
  // 同じキーが 2 つ以上あれば出てきた順に番号を付ける（往復の線、同じ中身のコード行など）
  const uniq = (k: string) => {
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return n ? `${k}#${n}` : k;
  };
  const walk = (els: Element[], inherited?: string) => {
    for (const e of els) {
      const target = e.target ?? inherited;
      if (e.kind === "group") {
        walk(e.children, target);
        continue;
      }
      const local = e.id.startsWith(prefix) ? e.id.slice(prefix.length) : e.id;
      let key = local;
      // コードの行: 行番号ではなく中身で対応させる（行を足すと下の行がずれて動く）
      const code = /^((?:.*_)?code)_l\d+$/.exec(local);
      if (code && e.kind === "text") key = `${code[1]}:line:${textOf(e)}`;
      // 図の線とラベル: 通し番号ではなく、どこからどこへの線かで対応させる
      const edge = /^((?:.*_)?d)_(e|el)\d+$/.exec(local);
      if (edge && target?.startsWith("edge:")) key = `${edge[1]}:${target}${edge[2] === "el" ? ":label" : e.kind === "line" ? "" : ":block"}`;
      // 別のスライドとは対応させないもの:
      // - 吹き出し・コードの注釈: 番号は指す相手と関係ない
      // - 箇条書き: 別のスライドの n 番目は別の話。印は形が同じなので、対応させると印だけが飛ぶ
      // - グラフ: 別のスライドの n 本目は別の値
      if (/^chart_/.test(local) || /^(callout|annot|bullet):/.test(target ?? "")) key = `${s.slideId}:${local}`;
      // 記号: どのスライドでも同じ概念なら同じもの（ノードの ID が違っても動いてつながる）
      const symbol = e.kind === "image" ? e.symbol : undefined;
      if (symbol) key = `sym:${symbol}`;
      out.set(e.id, { key: uniq(key), ...(target ? { target } : {}), ...(symbol ? { symbol } : {}), ...("pulse" in e && e.pulse ? { pulse: true } : {}) });
    }
  };
  walk(s.elements);
  return out;
}
