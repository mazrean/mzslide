import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flatten, type SlideIR } from "../src/core/layout/ir.js";
import { layoutDeck } from "../src/core/layout/index.js";
import { Deck } from "../src/core/schema/deck.js";
import { slideHtml } from "../src/render/html/index.js";
import { motionAttrs } from "../src/render/html/motion.js";

const deck = Deck.parse({
  meta: { title: "t", chapters: ["c", "d"] },
  slides: [
    { id: "a1", type: "agenda", outlineRef: "c0", current: 1 },
    {
      id: "d1",
      type: "diagram",
      outlineRef: "c0.i0",
      title: "図",
      diagram: {
        nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
        edges: [{ from: "a", to: "b", label: "呼ぶ" }, { from: "b", to: "a" }],
      },
      steps: [{}, { reveal: ["node:b", "edge:a->b", "edge:b->a"] }],
    },
    {
      id: "d2",
      type: "diagram",
      outlineRef: "c0.i0",
      title: "図",
      diagram: { direction: "right", nodes: [{ id: "b", label: "B" }, { id: "a", label: "A" }], edges: [{ from: "b", to: "a" }, { from: "a", to: "b", label: "呼ぶ" }] },
    },
    { id: "k1", type: "code", outlineRef: "c0.i0", title: "コード", code: { lang: "go", src: "a()\nb()\n" } },
    { id: "k2", type: "code", outlineRef: "c0.i0", title: "コード", code: { lang: "go", src: "a()\nx()\nb()\nb()\n" } },
    { id: "a2", type: "agenda", outlineRef: "c1", current: 2 },
  ],
});
const { ir } = await layoutDeck(deck, { baseDir: ".", icons: () => undefined });
const at = (id: string, step = 0) => ir.slides.find((s) => s.slideId === id && s.step === step)!;
const keys = (s: SlideIR) => {
  const m = motionAttrs(s);
  return new Map(flatten(s.elements).map((e) => [e.id, m.get(e.id)!.key]));
};
const keyOf = (s: SlideIR, pred: (id: string) => boolean) => [...keys(s)].filter(([id]) => pred(id)).map(([, k]) => k);

describe("発表モードの動き: 対応キー", () => {
  it("要素 ID はコマの中で一意、キーも一意", () => {
    for (const s of ir.slides) {
      const ids = flatten(s.elements).map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      const ks = [...keys(s).values()];
      expect(new Set(ks).size).toBe(ks.length);
    }
  });
  it("同じスライドの段階どうしは同じキー", () => {
    const k0 = keys(at("d1", 0));
    const k1 = keys(at("d1", 1));
    for (const [id, k] of k0) expect(k1.get(id)).toBe(k);
  });
  it("スライドをまたいでも、見出し・ページ番号・目次・同じ ID のノードは対応する", () => {
    const k1 = new Set(keys(at("d1", 1)).values());
    const k2 = new Set(keys(at("d2")).values());
    for (const k of ["mk", "ttl", "pn", "pnt", "d_n_a", "d_n_b"]) {
      expect(k1.has(k), k).toBe(true);
      expect(k2.has(k), k).toBe(true);
    }
    expect([...keys(at("a1")).values()]).toEqual([...keys(at("a2")).values()]);
  });
  it("図の線は通し番号ではなく、どこからどこへの線かで対応する", () => {
    const e1 = keyOf(at("d1", 1), (id) => /_d_el?\d+$/.test(id)).sort();
    const e2 = keyOf(at("d2"), (id) => /_d_el?\d+$/.test(id)).sort();
    expect(e1).toEqual(["d:edge:a->b", "d:edge:a->b:label", "d:edge:b->a"]);
    expect(e2).toEqual(e1);
  });
  it("コードの行は中身で対応する（同じ中身の行は出てきた順に番号）", () => {
    expect(keyOf(at("k1"), (id) => /_code_l\d+$/.test(id))).toEqual(["code:line:a()", "code:line:b()"]);
    expect(keyOf(at("k2"), (id) => /_code_l\d+$/.test(id))).toEqual(["code:line:a()", "code:line:x()", "code:line:b()", "code:line:b()#1"]);
  });
  it("吹き出し・注釈は番号しかないので、別のスライドとは対応しない", async () => {
    const d = Deck.parse({
      meta: { title: "t", chapters: ["c"] },
      slides: ["x", "y"].map((id) => ({
        id,
        type: "diagram",
        outlineRef: "c0.i0",
        title: "図",
        diagram: { nodes: [{ id: "a" }, { id: "b" }], callouts: [{ target: id === "x" ? "a" : "b", text: "注" }] },
      })),
    });
    const r = await layoutDeck(d, { baseDir: ".", icons: () => undefined });
    const cs = r.ir.slides.map((s) => keyOf(s, (id) => /_c[pbt]0$/.test(id)));
    expect(cs[0]).toHaveLength(3);
    expect(cs[0]!.filter((k) => cs[1]!.includes(k))).toEqual([]);
  });
  it("箇条書きは別のスライドとは対応しない（同じスライドの段階どうしは対応する）", async () => {
    const d = Deck.parse({
      meta: { title: "t", chapters: ["c"] },
      slides: [
        { id: "x", type: "content", outlineRef: "c0.i0", title: "A", lead: "主張", bullets: ["一", "二"], steps: [{}, { highlight: ["bullet:1"] }] },
        { id: "y", type: "content", outlineRef: "c0.i0", title: "A", bullets: ["一", "二"] },
      ],
    });
    const r = await layoutDeck(d, { baseDir: ".", icons: () => undefined });
    const b = r.ir.slides.map((s) => keyOf(s, (id) => /_bm?\d/.test(id)));
    expect(b[0]).toEqual(b[1]);
    expect(b[0]!.filter((k) => b[2]!.includes(k))).toEqual([]);
  });
  it("HTML には data-k と、グループの子にも data-t が付く", () => {
    const html = slideHtml(at("d1", 1), { fontCss: [] });
    expect(html).toContain('data-type="diagram"');
    expect(html).toContain('data-k="d_n_b" data-t="node:b"');
    expect(html).toMatch(/data-k="d:edge:a-&gt;b" data-t="edge:a-&gt;b"/);
  });
  it("ブラウザ側のスクリプトは </script> を含まず、トークンから時間を受け取る", () => {
    const js = readFileSync(new URL("../src/render/html/motion.client.js", import.meta.url), "utf8");
    expect(js).not.toMatch(/<\/script/i);
    expect(js).toMatch(/^function mzMotion\(M\)/m);
  });
});
