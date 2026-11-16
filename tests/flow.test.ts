import type { slides_v1 } from "googleapis";
import { describe, expect, it } from "vitest";
import type { Run } from "../src/core/layout/ir.js";
import { flowReqs, splitRuns, type FlowPara } from "../src/export/gslides/flow.js";
import { gslides as G } from "../src/export/gslides/tokens.js";

const run = (text: string, extra: Partial<Run> = {}): Run => ({ text, size: 24, color: "#5F5F5F", font: "sans", ...extra });
// 本文の左端 107.1 + 18 − gap 1.4 − 一辺 11.28（core の tokens と同じ置き方）
const mk = { x: 112.42, size: 11.28, color: "#111F4D", shape: "rect" as const };

type Req = slides_v1.Schema$Request;
const of = <K extends keyof Req>(reqs: Req[], k: K) => reqs.filter((r) => r[k]).map((r) => r[k]!);

/** リクエストを順に適用し、テキストの変化を真似る（タブの除去とダミーの削除だけ） */
function simulate(reqs: Req[]): string {
  let text = "";
  for (const r of reqs) {
    if (r.insertText) text = r.insertText.text!;
    if (r.createParagraphBullets) {
      const from = r.createParagraphBullets.textRange!.startIndex!;
      text = text.slice(0, from) + text.slice(from).replace(/^\t+/gm, "");
    }
    if (r.deleteText) {
      const { startIndex: a, endIndex: z } = r.deleteText.textRange!;
      text = text.slice(0, a!) + text.slice(z!);
    }
  }
  return text;
}

describe("flowReqs", () => {
  const paras: FlowPara[] = [
    { runs: [run("リード文")], x: 107.1, cy: 76.75 },
    { runs: [run("新"), run("太字", { bold: true, color: "#111F4D" }), run("😀です")], x: 143.1, cy: 123.65, level: 1, marker: mk },
    { runs: [run("二段目", { size: 18 })], x: 179.1, cy: 154.4, level: 2, marker: { x: 151.78, size: 7.92, color: "#111F4D", shape: "ellipse" } },
  ];
  const reqs = flowReqs("page_1", "box_1", { paras, left: 107.1, right: 690 });

  it("タブで階層を指定し、末尾にダミー段落を入れる", () => {
    const [ins] = of(reqs, "insertText");
    expect(ins!.text).toBe(`リード文\n\t\t新太字😀です\n\t\t\t二段目\n${G.bullet.dummyText}`);
  });

  it("箇条書きはリード文の後から。ダミーを消すと本文だけが残る", () => {
    const [cb] = of(reqs, "createParagraphBullets");
    expect(cb!.textRange).toEqual({ type: "FROM_START_INDEX", startIndex: "リード文\n".length });
    expect(simulate(reqs)).toBe("リード文\n新太字😀です\n二段目");
  });

  it("記号のスタイルは箇条書き化の前に、段落全体（タブ・改行込み）へ当てる", () => {
    const idx = reqs.findIndex((r) => r.createParagraphBullets);
    const before = reqs.slice(0, idx).filter((r) => r.updateTextStyle).map((r) => r.updateTextStyle!.textRange);
    const p1 = "リード文\n".length;
    const p2 = p1 + "\t\t新太字😀です\n".length;
    // 記号は本文と同じ文字サイズ
    expect(reqs.slice(0, idx).filter((r) => r.updateTextStyle).map((r) => r.updateTextStyle!.style!.fontSize!.magnitude)).toEqual([24, 18]);
    expect(before).toEqual([
      { type: "FIXED_RANGE", startIndex: p1, endIndex: p2 },
      { type: "FIXED_RANGE", startIndex: p2, endIndex: p2 + "\t\t\t二段目\n".length },
    ]);
  });

  it("本文のスタイルは、どの範囲も箇条書きの段落全体を 1 回で覆わない", () => {
    const idx = reqs.findIndex((r) => r.deleteText);
    const after = reqs.slice(idx).filter((r) => r.updateTextStyle).map((r) => r.updateTextStyle!.textRange!);
    const text = simulate(reqs);
    // 段落の範囲（タブ除去後, UTF-16）
    const p = [
      [0, "リード文".length],
      ["リード文\n".length, "リード文\n新太字😀です".length],
      ["リード文\n新太字😀です\n".length, text.length],
    ] as const;
    for (const [a, z] of p.slice(1)) {
      for (const r of after) expect(r.startIndex! <= a && r.endIndex! >= z).toBe(false);
    }
    // 全文字が覆われている（絵文字はサロゲートペアの 2 単位）
    const covered = new Set<number>();
    for (const r of after) for (let i = r.startIndex!; i < r.endIndex!; i++) covered.add(i);
    for (let i = 0; i < text.length; i++) if (text[i] !== "\n") expect(covered.has(i)).toBe(true);
  });

  it("段落前の間隔で、行の中心をプレビューにそろえる", () => {
    const ps = of(reqs, "updateParagraphStyle").map((r) => r.style!);
    const h = (s: number) => s * G.flow.lineRatio + G.flow.linePad;
    const adv = (s: number) => s * G.flow.advanceRatio + G.flow.advancePad;
    expect(ps[0]!.spaceAbove!.magnitude).toBe(0);
    // リード文 → 1 段目: 上端の差 − リード文の行送り
    // 0.1pt 単位に丸める
    expect(ps[1]!.spaceAbove!.magnitude).toBeCloseTo(Math.round((123.65 - h(24) / 2 - (76.75 - h(24) / 2) - adv(24)) * 10) / 10, 5);
    // 1 段目 → 2 段目は行送りのほうが大きく、負になるので 0
    expect(154.4 - h(18) / 2 - (123.65 - h(24) / 2) - adv(24)).toBeLessThan(0);
    expect(ps[2]!.spaceAbove!.magnitude).toBe(0);
    expect(ps.every((s) => s.lineSpacing === G.flow.lineSpacing)).toBe(true);
    expect(ps.every((s) => s.spacingMode === "NEVER_COLLAPSE")).toBe(true);
    // 字下げ: 記号の右端 + gap、本文は x
    // 字下げ: 手作業のスライドと同じ（1 段目 18 / 36、2 段目 54 / 72）
    expect(ps[1]!.indentFirstLine!.magnitude).toBeCloseTo(18, 2);
    expect(ps[1]!.indentStart!.magnitude).toBeCloseTo(36, 2);
    expect(ps[2]!.indentFirstLine!.magnitude).toBeCloseTo(54, 2);
    expect(ps[2]!.indentStart!.magnitude).toBeCloseTo(72, 2);
  });

  it("リード文がないときも、ダミーで階層が絶対値になる", () => {
    const r = flowReqs("page_1", "box_2", { paras: [paras[1]!], left: 107.1, right: 690 });
    expect(of(r, "createParagraphBullets")[0]!.textRange!.startIndex).toBe(0);
    expect(simulate(r)).toBe("新太字😀です");
  });
});

describe("splitRuns", () => {
  it("単一ランの箇条書きは、末尾 1 文字（と改行）を分ける", () => {
    expect(splitRuns(10, [run("あいう")], true, 14).map(([a, z]) => [a, z])).toEqual([
      [10, 12],
      [12, 14],
    ]);
  });
  it("リード文は分けない", () => {
    expect(splitRuns(0, [run("あいう")], false, 4).map(([a, z]) => [a, z])).toEqual([[0, 4]]);
  });
  it("1 文字の段落は、文字と改行に分かれるだけ（文字の範囲が段落全体になり、記号も本文のスタイルになる）", () => {
    expect(splitRuns(0, [run("あ")], true, 2).map(([a, z]) => [a, z])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });
});
