import { parseInline } from "../schema/inline.js";
import type { Run, TextEl } from "./ir.js";
import { color, type ColorName } from "./tokens.js";

export type TextStyle = {
  size: number;
  color: ColorName;
  /** **強調** の色。既定は navy */
  emphasisColor?: ColorName;
  bold?: boolean;
  font?: "sans" | "mono";
};

/** インライン記法をランに変換する。**強調** は濃紺の太字（§6.2） */
export function toRuns(src: string, st: TextStyle): Run[] {
  return parseInline(src).spans.map((s) => ({
    text: s.text,
    bold: st.bold || s.bold || undefined,
    color: s.red ? color.red : s.bold ? color[st.emphasisColor ?? "navy"] : color[st.color],
    font: s.code ? "mono" : (st.font ?? "sans"),
    size: st.size,
  }));
}

/** 1 行のテキストボックス。中心 y と行ボックスの高さで置き、縦中央揃え */
export function textLine(
  id: string,
  src: string,
  st: TextStyle,
  box: { x: number; cy: number; w: number; lineBox: number },
  align: "left" | "center" | "right" = "left",
  target?: string,
): TextEl {
  return {
    kind: "text",
    id,
    x: box.x,
    y: box.cy - box.lineBox / 2,
    w: box.w,
    h: box.lineBox,
    valign: "middle",
    singleLine: true,
    paragraphs: [{ runs: toRuns(src, st), align, lineHeight: box.lineBox }],
    ...(target ? { target } : {}),
  };
}
