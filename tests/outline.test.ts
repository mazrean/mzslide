import { readFileSync } from "node:fs";
import YAML from "yaml";
import { describe, expect, it } from "vitest";
import { lintDeck } from "../src/core/lint/index.js";
import { outlineIndex, parseOutline, OutlineError } from "../src/core/outline/parse.js";
import { buildSkeleton, clip } from "../src/core/outline/skeleton.js";
import { Deck } from "../src/core/schema/deck.js";

const src = `---
title: T
event: E
intro:
  - 普段は Go を書く
  - { text: SRE, children: [子] }
promo:
  - { title: 宣伝, bullets: [a] }
---

- 問い: 知ってる？

# 章1
- 問い: 壊れない？ → 壊れる
- 例: k8s の例
  - 子1
  - 子2
- ラベルなしの項目
- 1.17: コロン付きの説明

# まとめ
`;

describe("parseOutline", () => {
  const { outline: o, warnings } = parseOutline(src);
  it("frontmatter", () => {
    expect(o.meta).toMatchObject({ title: "T", event: "E", author: "@mazrean" });
    expect(o.meta.promo[0]!.title).toBe("宣伝");
  });
  it("前置き・章・項目の ID", () => {
    expect(o.preamble.map((i) => i.id)).toEqual(["p.i0"]);
    expect(o.chapters.map((c) => c.id)).toEqual(["c0", "c1"]);
    expect(o.chapters[0]!.items.map((i) => i.id)).toEqual(["c0.i0", "c0.i1", "c0.i2", "c0.i3"]);
  });
  it("ラベル・→・子項目", () => {
    const [q, ex, plain, colon] = o.chapters[0]!.items;
    expect(q).toMatchObject({ label: "問い", text: "壊れない？", answer: "壊れる" });
    expect(ex).toMatchObject({ label: "例", text: "k8s の例", children: ["子1", "子2"] });
    expect(plain).toMatchObject({ label: "説明", text: "ラベルなしの項目" });
    // 既知のラベルでなければ全体が本文
    expect(colon).toMatchObject({ label: "説明", text: "1.17: コロン付きの説明" });
  });
  it("空の まとめ は警告しない", () => {
    expect(warnings).toEqual([]);
  });
  it("項目を挿入しても、他の項目のハッシュは変わらない", () => {
    const o2 = parseOutline(src.replace("- 例: k8s の例", "- 主張: 新しい項目\n- 例: k8s の例")).outline;
    const h1 = o.chapters[0]!.items.map((i) => i.hash);
    const h2 = o2.chapters[0]!.items.map((i) => i.hash);
    expect(h2).toEqual([h1[0], expect.any(String), h1[1], h1[2], h1[3]]);
    expect(o2.chapters[0]!.items[2]!.id).toBe("c0.i2"); // 位置の ID はずれる
  });
  it("子項目の前に親がないとエラー", () => {
    expect(() => parseOutline("---\ntitle: T\n---\n  - 子\n")).toThrow(OutlineError);
  });
  it("title がないとエラー", () => {
    expect(() => parseOutline("- a\n")).toThrow(OutlineError);
  });
  it("索引は アウトライン順", () => {
    const idx = outlineIndex(o);
    const order = ["meta", "p.i0", "c0", "c0.i0", "c0.i3", "c1", "promo.0"].map((k) => idx.get(k)!.order);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("buildSkeleton", () => {
  const { outline } = parseOutline(src);
  const deck = Deck.parse(buildSkeleton(outline));
  it("冒頭・目次・まとめ・告知", () => {
    expect(deck.slides.map((s) => `${s.type}:${s.outlineRef}`)).toEqual([
      "title:meta",
      "profile:meta",
      "inverse:p.i0",
      "agenda:c0",
      "inverse:c0.i0",
      "content:c0.i1",
      "content:c0.i2",
      "content:c0.i3",
      "agenda:c1",
      "summary:c1",
      "promo:promo.0",
    ]);
  });
  it("intro は自己紹介の箇条書きになる（なければ付けない）", () => {
    const bullets = ["普段は Go を書く", { text: "SRE", children: ["子"] }];
    expect(deck.slides[1]).toMatchObject({ type: "profile", bullets });
    expect(buildSkeleton(parseOutline("---\ntitle: T\n---\n").outline).slides[1]).not.toHaveProperty("bullets");
  });
  it("問い → 答え は 2 行 + 段階表示", () => {
    const s = deck.slides[4]!;
    expect(s).toMatchObject({ type: "inverse", lines: ["Q. 壊れない？", "A. 壊れる"], steps: [{}, { reveal: ["line:2"] }] });
  });
  it("lint（静的）が通る", () => {
    expect(lintDeck(deck, { outline }).filter((d) => d.severity === "error")).toEqual([]);
  });
  it("clip は全角換算で切る", () => {
    expect(clip("あいうえお", 3)).toBe("あい…");
    expect(clip("abcdef", 3)).toBe("abcdef"); // 半角は 0.5 字
    expect(clip("abcdefgh", 3)).toBe("abcd…");
    expect(clip("終わり。", 10)).toBe("終わり");
  });
});

describe("受け入れ（M1）: fixture のアウトライン → スケルトン", () => {
  const { outline } = parseOutline(readFileSync("fixtures/godebug/talk.md", "utf8"));
  const skeleton = Deck.parse(buildSkeleton(outline, { profile: "./profile.yaml" }));
  const handwritten = Deck.parse(YAML.parse(readFileSync("fixtures/godebug/deck.yaml", "utf8")));

  it("スケルトンの lint（静的）が通る", () => {
    expect(lintDeck(skeleton, { outline }).filter((d) => d.severity === "error")).toEqual([]);
  });
  it("手書きの deck.yaml と、型・outlineRef の並びが一致する", () => {
    const seq = (d: Deck) => d.slides.map((s) => `${s.type}:${s.outlineRef}`);
    expect(seq(skeleton)).toEqual(seq(handwritten));
  });
  it("手書きの deck.yaml も、アウトラインに対して lint が通る", () => {
    expect(lintDeck(handwritten, { outline }).filter((d) => d.severity === "error")).toEqual([]);
  });
});
