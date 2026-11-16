import { describe, expect, it } from "vitest";
import { loadDeck } from "../src/core/deck/load.js";
import { fieldOf, getField, setField } from "../src/core/deck/edit.js";
import { layoutDeck } from "../src/core/layout/index.js";
import type { TextEl } from "../src/core/layout/ir.js";
import { parseInline } from "../src/core/schema/inline.js";

describe("プレビューの要素 → deck.yaml の項目", async () => {
  const l = await loadDeck("fixtures/godebug");
  const { ir } = await layoutDeck(l.deck, { baseDir: l.dir, profile: l.profile, profileDir: l.profileDir });
  it("fixture の本文の文字要素は、すべて元の項目に戻せる", () => {
    let n = 0;
    for (const s of ir.slides) {
      const slide = l.deck.slides.find((x) => x.id === s.slideId)!;
      if (["title", "profile", "agenda", "promo"].includes(slide.type)) continue;
      for (const e of s.elements.filter((x): x is TextEl => x.kind === "text")) {
        const f = fieldOf(slide.id, e.id);
        if (!f) continue;
        const src = getField(slide, f);
        expect(src, e.id).toBeDefined();
        expect(parseInline(src!).spans.map((x) => x.text).join(""), e.id).toBe(e.paragraphs.flatMap((p) => p.runs.map((r) => r.text)).join(""));
        n++;
      }
    }
    expect(n).toBeGreaterThan(40);
  });
  it("書き換え（文字列・オブジェクトの箇条書き、子項目、ノード）", () => {
    const s = { id: "a", outlineRef: "x", type: "content" as const, title: "t", bullets: ["b0", { text: "b1", children: ["c"] }] };
    expect(setField(s, fieldOf("a", "a_b0")!, "X").bullets![0]).toBe("X");
    expect(setField(s, fieldOf("a", "a_b1")!, "Y").bullets![1]).toEqual({ text: "Y", children: ["c"] });
    expect(setField(s, fieldOf("a", "a_b1_0")!, "Z").bullets![1]).toEqual({ text: "b1", children: ["Z"] });
    expect(s.bullets[0]).toBe("b0"); // 元は変えない
    expect(fieldOf("a", "a_d_nl_n1")).toEqual({ kind: "node", id: "n1" });
    expect(fieldOf("a", "b_lead")).toBeUndefined();
  });
});
