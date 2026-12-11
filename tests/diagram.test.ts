// 図の M4 機能（アイコン・吹き出し・太い矢印・elbow・往復の線・グループ端）
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";
import { layoutDiagram } from "../src/core/diagram/layout.js";
import { Diagram } from "../src/core/schema/deck.js";
import type { LineEl, ShapeEl } from "../src/core/layout/ir.js";

const area = { x: 60, y: 150, w: 600, h: 220 };
const lines = (els: { kind: string }[]) => els.filter((e): e is LineEl => e.kind === "line");

describe("layoutDiagram（M4）", () => {
  it("往復の線は上下にずらし、ラベルは上と下に分ける", async () => {
    const d = Diagram.parse({
      nodes: [
        { id: "c", position: { row: 0, col: 0 } },
        { id: "s", position: { row: 0, col: 2 } },
      ],
      edges: [
        { from: "s", to: "c", label: "戻り" },
        { from: "c", to: "s", label: "行き" },
      ],
    });
    const r = await layoutDiagram(d, area, "x");
    const [a, b] = lines(r.elements);
    expect(a!.points[0]!.y).not.toBe(b!.points[0]!.y);
    for (const l of [a!, b!]) expect(l.points[0]!.y).toBe(l.points[1]!.y);
  });
  it("elbow は縦→横→縦の 4 点。arrow: false なら矢じりなし", async () => {
    const d = Diagram.parse({
      nodes: [
        { id: "p", position: { row: 0, col: 0.5 } },
        { id: "a", position: { row: 1, col: 0 } },
      ],
      edges: [{ from: "p", to: "a", route: "elbow", arrow: false }],
    });
    const [l] = lines((await layoutDiagram(d, area, "x")).elements);
    expect(l!.points).toHaveLength(4);
    expect(l!.arrowEnd).toBeUndefined();
  });
  it("太い矢印はグループに向けられる。吹き出しは三角と箱", async () => {
    const d = Diagram.parse({
      nodes: [
        { id: "cmd", label: "$ run", style: "code", position: { row: 0, col: 0 } },
        { id: "n", position: { row: 1, col: 0 } },
      ],
      edges: [{ from: "cmd", to: "g", kind: "block" }],
      groups: [{ id: "g", label: "群", children: ["n"] }],
      callouts: [{ target: "n", text: "ここ" }],
    });
    const els = (await layoutDiagram(d, area, "x")).elements as ShapeEl[];
    const arrow = els.find((e) => e.shape === "downArrow")!;
    const group = els.find((e) => e.id === "x_g_g")!;
    expect(arrow.y + arrow.h).toBeLessThanOrEqual(group.y);
    expect(els.some((e) => e.shape === "triangle")).toBe(true);
  });
  it("アイコンが素材集になければ missingIcons に入り、枠で代用する", async () => {
    const d = Diagram.parse({ nodes: [{ id: "a", icon: "mdi:server", label: "S" }] });
    const r = await layoutDiagram(d, area, "x", () => undefined);
    expect(r.missingIcons).toEqual(["mdi:server"]);
    const ok = await layoutDiagram(d, area, "x", (id, hex) => `/icons/${id}-${hex}.png`);
    expect(ok.elements.some((e) => e.kind === "image")).toBe(true);
  });
  it("iconColor でアイコンの色を変えられる（省略時は文字の色）", async () => {
    const asked: string[] = [];
    const d = Diagram.parse({
      nodes: [
        { id: "a", icon: "mdi:server", label: "S", iconColor: "red" },
        { id: "b", icon: "mdi:server", label: "S", style: "fill-navy" },
        { id: "c", icon: "mdi:account", label: "U", style: "plain", iconColor: "teal" },
      ],
    });
    await layoutDiagram(d, area, "x", (id, hex) => (asked.push(`${id} ${hex}`), `/icons/${id}.png`));
    expect(asked).toEqual(["mdi:server #E33A19", "mdi:server #FFFFFF", "mdi:account #4BACC6"]);
    expect(Diagram.safeParse({ nodes: [{ id: "a", icon: "mdi:server", iconColor: "#ff0000" }] }).success).toBe(false);
  });
  it("ノードの文字・枠・塗り、グループの枠・見出し、吹き出しの色を変えられる", async () => {
    const d = Diagram.parse({
      nodes: [
        { id: "a", label: "**A**", textColor: "red", borderColor: "teal", fillColor: "white" },
        { id: "b", label: "B", style: "code", borderColor: "orange" },
        { id: "c", label: "C" },
      ],
      groups: [{ id: "g", label: "G", children: ["a", "b"], color: "purple", labelColor: "navy" }],
      callouts: [{ target: "c", text: "注意", color: "red", textColor: "white" }],
    });
    const r = await layoutDiagram(d, area, "x");
    const by = (id: string) => r.elements.find((e) => e.id === id) as ShapeEl & { paragraphs?: { runs: { color: string }[] }[] };
    expect(by("x_n_a")).toMatchObject({ fill: "#FFFFFF", stroke: { color: "#4BACC6" } });
    expect(by("x_nl_a").paragraphs![0]!.runs[0]!.color).toBe("#E33A19");
    expect(by("x_n_b").stroke!.color).toBe("#F79646");
    expect(by("x_n_c").stroke!.color).toBe("#777777");
    expect(by("x_g_g").stroke!.color).toBe("#8064A2");
    expect(by("x_gl_g").paragraphs![0]!.runs[0]!.color).toBe("#111F4D");
    expect(by("x_cb0").fill).toBe("#E33A19");
    expect(by("x_cp0").fill).toBe("#E33A19");
  });
});

describe("アイコンの素材集", () => {
  beforeAll(async () => {
    process.env.MZSLIDE_CONFIG_DIR = await mkdtemp(path.join(os.tmpdir(), "mzslide-icons-"));
  });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M0 0h24v24H0z"/></svg>';
  const fakeFetch = (spdx: string) =>
    (async (url: string) => {
      const u = String(url);
      if (u.includes("/collections")) return new Response(JSON.stringify({ mdi: { name: "MDI", license: { spdx }, author: { name: "A" } } }));
      if (u.includes("/search")) return new Response(JSON.stringify({ icons: ["mdi:server", "bad:server"], collections: { mdi: { name: "MDI", license: { spdx }, palette: false }, bad: { name: "B", license: { spdx: "GPL-3.0" }, palette: false } } }));
      return new Response(svg);
    }) as unknown as typeof fetch;

  it("検索は許可したライセンスだけ。取り込むと PNG を作れ、以後は素材集が先に出る", async () => {
    const { searchIcons, ensureIcon, libraryIconResolver } = await import("../src/icons/store.js");
    expect((await searchIcons(["server"], { fetchImpl: fakeFetch("MIT") })).map((h) => h.id)).toEqual(["mdi:server"]);
    await ensureIcon("mdi:server", { fetchImpl: fakeFetch("MIT"), countUse: true });
    const hits = await searchIcons(["server"], { fetchImpl: fakeFetch("MIT") });
    expect(hits[0]).toMatchObject({ id: "mdi:server", source: "local", license: "MIT" });
    const png = (await libraryIconResolver())("mdi:server", "#1f2a5a");
    expect(png).toMatch(/\.png$/);
  });
  it("許可していないライセンスは取り込まない。CC-BY は出典を記録", async () => {
    const { ensureIcon } = await import("../src/icons/store.js");
    await expect(ensureIcon("mdi:gpl", { fetchImpl: fakeFetch("GPL-3.0") })).rejects.toThrow(/許可していない/);
    expect((await ensureIcon("mdi:ccby", { fetchImpl: fakeFetch("CC-BY-4.0") })).attribution).toMatch(/CC-BY-4.0/);
  });
});

describe("段階表示（図）", () => {
  it("node・group・callout を後から出せる", async () => {
    const { lintDeck } = await import("../src/core/lint/index.js");
    const { layoutDeck } = await import("../src/core/layout/index.js");
    const { Deck } = await import("../src/core/schema/deck.js");
    const deck = Deck.parse({
      meta: { title: "t", chapters: ["c"] },
      slides: [
        {
          id: "d",
          type: "diagram",
          outlineRef: "c0.i0",
          title: "図",
          diagram: { nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }], groups: [{ id: "g", children: ["b"] }], callouts: [{ target: "a", text: "注" }] },
          steps: [{}, { reveal: ["group:g", "node:b", "edge:a->b"] }, { reveal: ["callout:0"] }],
        },
      ],
    });
    expect(lintDeck(deck, {}).filter((x) => x.ruleId.startsWith("L05"))).toEqual([]);
    const { ir } = await layoutDeck(deck, { baseDir: ".", icons: () => undefined });
    const ids = (i: number) => ir.slides[i]!.elements.map((e) => e.id);
    expect(ir.slides).toHaveLength(3);
    expect(ids(0).some((x) => x.includes("_cb0"))).toBe(false);
    expect(ids(0).some((x) => x.includes("_n_b"))).toBe(false);
    expect(ids(1).some((x) => x.includes("_n_b"))).toBe(true);
    expect(ids(2).some((x) => x.includes("_cb0"))).toBe(true);
  });
});
