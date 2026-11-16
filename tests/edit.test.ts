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

describe("アイコンの差し替え（M4）", () => {
  it("図のノード・visual.icons のアイコンを要素 ID から書き換える", async () => {
    const { fieldOf, getField, setField } = await import("../src/core/deck/edit.js");
    const s = {
      id: "s",
      type: "content",
      outlineRef: "c0.i0",
      title: "t",
      visual: { icons: [{ icon: "mdi:a" }, { icon: "mdi:b", label: "B" }] },
    } as never;
    const f = fieldOf("s", "s_d_ni_i1")!;
    expect(f).toEqual({ kind: "icon", id: "i1" });
    expect(getField(s, f)).toBe("mdi:b");
    expect((setField(s, f, "mdi:c") as { visual: { icons: { icon: string }[] } }).visual.icons[1]!.icon).toBe("mdi:c");
    const d = { id: "d", type: "content", outlineRef: "c0.i0", title: "t", visual: { diagram: { nodes: [{ id: "n", label: "N", icon: "mdi:x" }] } } } as never;
    expect(getField(d, fieldOf("d", "d_d_ni_n")!)).toBe("mdi:x");
    expect(getField(d, fieldOf("d", "d_d_nl_n")!)).toBe("N");
  });
});
