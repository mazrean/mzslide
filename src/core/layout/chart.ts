// 横棒グラフのレイアウト。左にラベル、0 から伸びる棒、棒の右に値。
import type { Chart } from "../schema/deck.js";
import { plainText } from "../schema/inline.js";
import type { Box, Element } from "./ir.js";
import { estimateWidth } from "./measure.js";
import { textLine } from "./text.js";
import * as T from "./tokens.js";

export function chartEls(id: string, c: Chart, area: Box): Element[] {
  const t = T.chart;
  const width = (s: string, size: number) => estimateWidth(s, size) * t.textSlack;
  const values = c.items.map((i) => `${i.value.toLocaleString("en-US", { maximumFractionDigits: 20 })}${c.unit ?? ""}`);
  const labelW = Math.min(area.w * t.maxLabelRatio, Math.max(...c.items.map((i) => width(plainText(i.label), t.labelSize))));
  const valueW = Math.max(...values.map((v) => width(v, t.valueSize)));
  const barX = area.x + labelW + t.gap;
  const barMax = area.x + area.w - valueW - t.gap - barX;
  const max = Math.max(...c.items.map((i) => i.value));
  const row = Math.min(t.maxRow, area.h / c.items.length);
  const top = area.y + (area.h - row * c.items.length) / 2;
  return c.items.flatMap((it, i): Element[] => {
    const cy = top + row * (i + 0.5);
    const w = max > 0 ? (it.value / max) * barMax : 0;
    const h = row * t.barRatio;
    const color = it.highlight ? t.highlight : t.text;
    return [
      textLine(`${id}_l${i}`, it.label, { size: t.labelSize, color, bold: it.highlight }, { x: area.x, cy, w: labelW, lineBox: t.lineBox }, "right"),
      ...(w > 0 ? [{ kind: "shape", id: `${id}_b${i}`, shape: "rect", x: barX, y: cy - h / 2, w, h, fill: T.color[it.highlight ? t.highlight : t.bar] } satisfies Element] : []),
      textLine(`${id}_v${i}`, values[i]!, { size: t.valueSize, color, bold: it.highlight }, { x: barX + w + t.gap, cy, w: valueW, lineBox: t.lineBox }),
    ];
  });
}
