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

describe("図の要素の選択・色・文字", () => {
  const s = {
    id: "a",
    outlineRef: "x",
    type: "diagram" as const,
    title: "t",
    diagram: {
      direction: "down" as const,
      nodes: [
        { id: "n1", label: "N1", style: "box-gray" },
        { id: "n2", icon: "mdi:server", style: "plain" },
      ],
      edges: [{ from: "n1", to: "n2", label: "L", arrow: true, kind: "line" as const }, { from: "n2", to: "n1", arrow: true, kind: "line" as const }],
      groups: [{ id: "g", label: "G", children: ["n1"], style: "dashed" as const }],
      callouts: [{ target: "n1", text: "注意" }],
    },
  };
  it("要素 ID から図の要素を引く（枠・文字・アイコン・線・グループ・吹き出し）", async () => {
    const { diagramItemOf } = await import("../src/core/deck/edit.js");
    expect(diagramItemOf(s, "a_d_n_n1")).toMatchObject({ kind: "nodes", index: 0, textElementId: "a_d_nl_n1" });
    expect(diagramItemOf(s, "a_d_ni_n2")).toMatchObject({ kind: "nodes", index: 1 });
    expect(diagramItemOf(s, "a_d_ni_n2")!.textElementId).toBeUndefined();
    expect(diagramItemOf(s, "a_d_e0")).toMatchObject({ kind: "edges", index: 0, textElementId: "a_d_el0" });
    expect(diagramItemOf(s, "a_d_e1")!.textElementId).toBeUndefined();
    expect(diagramItemOf(s, "a_d_g_g")).toMatchObject({ kind: "groups", index: 0, textElementId: "a_d_gl_g" });
    expect(diagramItemOf(s, "a_d_cb0")).toMatchObject({ kind: "callouts", index: 0, textElementId: "a_d_ct0" });
    expect(diagramItemOf(s, "a_ttl")).toBeUndefined();
    expect(diagramItemOf(s, "a_d_n_zz")).toBeUndefined();
  });
  it("グループの見出し・吹き出しの文字も、その場で書き換えられる", async () => {
    const { fieldOf, getField, setField } = await import("../src/core/deck/edit.js");
    expect(getField(s, fieldOf("a", "a_d_gl_g")!)).toBe("G");
    expect(setField(s, fieldOf("a", "a_d_gl_g")!, "H").diagram.groups[0]!.label).toBe("H");
    expect(setField(s, fieldOf("a", "a_d_ct0")!, "軽い").diagram.callouts[0]!.text).toBe("軽い");
  });
  it("色を変える・外す（色の項目でなければ例外）", async () => {
    const { setColor, getColor, colorPropsOf } = await import("../src/core/deck/edit.js");
    const t = setColor(s, "nodes", 0, "fillColor", "teal");
    expect(getColor(t, "nodes", 0, "fillColor")).toBe("teal");
    expect(getColor(s, "nodes", 0, "fillColor")).toBeUndefined();
    expect("fillColor" in setColor(t, "nodes", 0, "fillColor", undefined).diagram.nodes[0]!).toBe(false);
    expect(() => setColor(s, "nodes", 0, "label", "red")).toThrow();
    expect(colorPropsOf("edges", s.diagram.edges[1]!).map(([p]) => p)).toEqual(["color"]);
    expect(colorPropsOf("nodes", s.diagram.nodes[1]!).map(([p]) => p)).toEqual(["borderColor", "fillColor", "iconColor"]);
  });
});
