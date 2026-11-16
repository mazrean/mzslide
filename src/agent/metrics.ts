// 3 秒テストの補助指標（決定的に計算する。§11.5）。基準を超えたら AI に見せる前に不合格にする
import { zenkakuLength } from "../core/layout/measure.js";
import type { BulletItem, Slide, SlideBody } from "../core/schema/deck.js";

export type Metrics = { chars: number; emphasis: number; elements: number };

/**
 * 基準。手書きの fixture（GODEBUG）で lintOverride のないスライドの最大値（98 字・強調 6・要素 9）に余裕を足した。
 * まとめは章の数だけ行が増えるので別にする（docs/DECISIONS.md）
 */
const limitsDefault = { chars: 110, emphasis: 6, elements: 9 } as const;
export { limitsDefault as metricLimits };
export const summaryLimits = { chars: 150, emphasis: 8, elements: 10 } as const;

const strip = (t: string) => t.replace(/\*\*|`|\{red:|\}/g, "");

function flat(bs: BulletItem[] = []): string[] {
  return bs.flatMap((b) => (typeof b === "string" ? [b] : [b.text, ...(b.children ?? [])]));
}

/** 聴衆の目に入る文字（タイトル以外） */
export function visibleTexts(s: Slide | SlideBody): string[] {
  switch (s.type) {
    case "inverse":
      return s.lines;
    case "content":
    case "code":
      return [s.lead ?? "", ...flat(s.bullets)].filter(Boolean);
    case "diagram":
      return [s.lead ?? "", ...flat(s.bullets), ...s.diagram.nodes.map((n) => n.label ?? ""), ...s.diagram.edges.map((e) => e.label ?? ""), ...s.diagram.callouts.map((c) => c.text)].filter(Boolean);
    case "summary":
      return flat(s.bullets);
    case "screenshot":
      return [s.caption ?? ""].filter(Boolean);
    case "section":
      return [s.text];
    default:
      return [];
  }
}

export function metricsOf(s: Slide | SlideBody): Metrics {
  const texts = visibleTexts(s);
  const elements =
    s.type === "diagram"
      ? flat(s.bullets).length + s.diagram.nodes.length
      : "bullets" in s && Array.isArray(s.bullets)
        ? flat(s.bullets).length
        : 0;
  return {
    chars: Math.round(texts.reduce((n, t) => n + zenkakuLength(strip(t)), 0)),
    emphasis: texts.reduce((n, t) => n + (t.match(/\*\*[^*]+\*\*/g)?.length ?? 0), 0),
    elements,
  };
}

export function metricFailures(m: Metrics, type?: string): string[] {
  const metricLimits = type === "summary" ? summaryLimits : limitsDefault;
  const out: string[] = [];
  if (m.chars > metricLimits.chars) out.push(`文字が多い（全角 ${m.chars} 字、${metricLimits.chars} 字まで）`);
  if (m.emphasis > metricLimits.emphasis) out.push(`強調が多い（${m.emphasis} か所、${metricLimits.emphasis} まで）`);
  if (m.elements > metricLimits.elements) out.push(`要素が多い（${m.elements} 個、${metricLimits.elements} まで）`);
  return out;
}
