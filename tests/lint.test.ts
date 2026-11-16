import { describe, expect, it } from "vitest";
import { lintDeck, type LintOptions } from "../src/core/lint/index.js";
import { parseOutline } from "../src/core/outline/parse.js";
import { Deck } from "../src/core/schema/deck.js";

const deckOf = (...slides: object[]) => Deck.parse({ meta: { title: "T" }, slides });
const content = (extra: object = {}) => ({ id: "s1", type: "content", outlineRef: "c0.i0", title: "見出し", ...extra });
const rules = (slides: object[], opts?: LintOptions) => lintDeck(deckOf(...slides), opts).map((d) => d.ruleId);

describe("lint ルール", () => {
  it("問題がなければ空", () => {
    expect(rules([content({ lead: "短い主張", bullets: ["a", { text: "b", children: ["c"] }] })])).toEqual([]);
  });
  it("L010 リード文の字数・行数", () => {
    expect(rules([content({ lead: "あ".repeat(25) })])).toEqual(["L010"]);
    expect(rules([content({ lead: "一行目\n二行目" })])).toEqual(["L010"]);
  });
  it("L011 箇条書きの項目数・行数（図ありは少なく）", () => {
    expect(rules([content({ bullets: ["a", "b", "c", "d", "e"] })])).toEqual(["L011"]);
    expect(rules([content({ bullets: [{ text: "a", children: ["1", "2", "3"] }, { text: "b", children: ["1", "2"] }] })])).toEqual(["L011"]);
    expect(rules([content({ bullets: ["a", "b", "c"], visual: { image: { src: "x.png" } } })])).toEqual(["L011"]);
    expect(rules([{ id: "s", type: "summary", outlineRef: "c0", bullets: ["1", "2", "3", "4", "5", "6"] }])).toEqual(["L011"]);
  });
  it("L012 箇条書きの字数（warn）", () => {
    const d = lintDeck(deckOf(content({ bullets: ["あ".repeat(21)] })));
    expect(d.map((x) => [x.ruleId, x.severity])).toEqual([["L012", "warn"]]);
  });
  it("L013 強調の数（1 行・スライド全体）", () => {
    expect(rules([content({ lead: "**a**と**b**と**c**" })])).toEqual(["L013"]);
    expect(rules([content({ lead: "**a**と**b**", bullets: ["**c****d**", "**e**と**f**"] })])).toEqual(["L013"]);
  });
  it("L014 本文の {red:}、L015 文末の「。」", () => {
    expect(rules([content({ lead: "{red:危ない}" })])).toEqual(["L014"]);
    expect(rules([content({ bullets: ["終わり。"] })])).toEqual(["L015"]);
  });
  it("L016 見出し・inverse の字数と行数", () => {
    expect(rules([content({ title: "あ".repeat(17) })])).toEqual(["L016"]);
    expect(rules([{ id: "s", type: "inverse", outlineRef: "c0.i0", lines: ["a", "b", "c"] }])).toEqual(["L016"]);
    expect(rules([{ id: "s", type: "inverse", outlineRef: "c0.i0", lines: ["あ".repeat(19)] }])).toEqual(["L016"]);
  });
  it("L017 使えない記法・閉じていない記法", () => {
    expect(rules([content({ lead: "[link](http://x)" })])).toEqual(["L017"]);
    expect(rules([content({ lead: "**閉じない" })])).toEqual(["L017"]);
  });
  it("L030 図のノード数、L001 線の端がない", () => {
    const nodes = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, label: `${i}` }));
    expect(rules([{ id: "s", type: "diagram", outlineRef: "c0.i0", title: "t", diagram: { nodes } }])).toEqual(["L030"]);
    expect(rules([{ id: "s", type: "diagram", outlineRef: "c0.i0", title: "t", diagram: { nodes: [{ id: "a" }], edges: [{ from: "a", to: "b" }] } }])).toEqual(["L001"]);
  });
  it("L040 コード注釈、L041 コードの行数", () => {
    const code = (src: string, annotate: object[] = []) => ({ id: "s", type: "code", outlineRef: "c0.i0", title: "t", code: { lang: "go", src, annotate } });
    expect(rules([code("a\nb", [{ match: "zzz" }])])).toEqual(["L040"]);
    expect(rules([code("x x", [{ match: "x" }])])).toEqual(["L040"]);
    expect(rules([code("x x", [{ match: "x", nth: 2 }])])).toEqual([]);
    expect(rules([code(Array(13).fill("a").join("\n"))])).toEqual(["L041"]);
  });
  it("段階表示の対象がなければ L001", () => {
    expect(rules([content({ bullets: ["a"], steps: [{}, { reveal: ["bullet:3"] }] })])).toEqual(["L001"]);
    expect(rules([{ id: "s", type: "inverse", outlineRef: "c0.i0", lines: ["Q", "A"], steps: [{}, { reveal: ["line:2"] }] }])).toEqual([]);
  });
  it("L060 アイコンのライセンス", () => {
    const s = content({ visual: { icons: [{ icon: "mdi:account" }] } });
    expect(rules([s], { iconLicensed: () => false })).toEqual(["L060"]);
    expect(rules([s], { iconLicensed: () => true })).toEqual([]);
  });
  it("L070 スクリーンショットの画像が未指定", () => {
    expect(rules([{ id: "s", type: "screenshot", outlineRef: "c0.i0" }])).toEqual(["L070"]);
  });
  it("lintOverride で抑制できる", () => {
    expect(rules([content({ lead: "あ".repeat(25), lintOverride: ["L010"] })])).toEqual([]);
  });
});

describe("L050 / L051 アウトラインとの対応", () => {
  const { outline } = parseOutline("---\ntitle: T\n---\n# A\n- x\n- y\n# B\n- z\n");
  const s = (id: string, ref: string) => content({ id, outlineRef: ref });
  it("存在しない outlineRef", () => {
    expect(rules([s("a", "c9.i0")], { outline })).toEqual(["L050"]);
  });
  it("順序が逆", () => {
    expect(rules([s("a", "c0.i1"), s("b", "c0.i0")], { outline })).toEqual(["L051"]);
    expect(rules([s("a", "c0.i0"), s("b", "c0.i0"), s("c", "c1.i0")], { outline })).toEqual([]);
  });
});
