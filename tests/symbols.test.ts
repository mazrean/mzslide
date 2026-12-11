// 記号の辞書・図の再掲（SPEC §18）
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { writeComponent } from "../src/agent/components.js";
import { DeckSession } from "../src/agent/session.js";
import { deckTools } from "../src/agent/tools.js";
import { layoutDeck } from "../src/core/layout/index.js";
import { flatten, type ImageEl, type LineEl, type TextEl } from "../src/core/layout/ir.js";
import { lintDeck } from "../src/core/lint/index.js";
import { parseOutline } from "../src/core/outline/parse.js";
import { buildSkeleton } from "../src/core/outline/skeleton.js";
import { ConceptSymbol, Deck } from "../src/core/schema/deck.js";
import { findTerms } from "../src/core/symbols/index.js";
import { ensureDeckIcons, iconsInDeck } from "../src/icons/store.js";
import { deckHtml } from "../src/render/html/index.js";
import { motionAttrs } from "../src/render/html/motion.js";

const raw = [
  { id: "go", term: "Go", shape: "circle", color: "teal" },
  { id: "server", term: "サーバー", aliases: ["server"], shape: "hexagon", color: "purple" },
  { id: "client", term: "クライアント", shape: "square", color: "orange" },
];
const symbols = raw.map((s) => ConceptSymbol.parse(s));
const figure = {
  id: "f1",
  type: "diagram",
  outlineRef: "x",
  title: "構成",
  diagram: { direction: "right", nodes: [{ id: "c", label: "クライアント" }, { id: "s", label: "サーバー" }, { id: "k", label: "Go" }], edges: [{ from: "c", to: "s", label: "要求" }, { from: "s", to: "k" }], callouts: [{ target: "s", text: "重い" }] },
};
const deckOf = (slides: unknown[], syms: unknown[] = raw) => Deck.parse({ meta: { title: "t" }, symbols: syms, slides });
const lay = async (slides: unknown[], syms?: unknown[]) => layoutDeck(deckOf(slides, syms), { baseDir: "/tmp", icons: () => undefined });

beforeAll(async () => {
  process.env.MZSLIDE_CONFIG_DIR = await mkdtemp(path.join(os.tmpdir(), "mzslide-sym-"));
});

describe("記号", () => {
  it("語を見つける: 長い語を優先し、英単語の途中には当てない", () => {
    expect(findTerms("GoogleのGo", symbols).map((h) => [h.start, h.symbol.id])).toEqual([[7, "go"]]);
    const two = [ConceptSymbol.parse({ id: "a", term: "証明書", shape: "circle" }), ConceptSymbol.parse({ id: "b", term: "証明書ストア", shape: "circle" })];
    expect(findTerms("証明書ストアの証明書", two).map((h) => h.symbol.id)).toEqual(["b", "a"]);
  });
  it("文章には付けない。図の中のラベルは、語そのもののときだけ頭に付く", async () => {
    const icons = (els: { kind: string }[]) => els.filter((e): e is TextEl => e.kind === "text" && (e as TextEl).paragraphs.some((p) => p.runs.some((r) => r.icon))).map((e) => e.id);
    const { ir } = await lay([
      { id: "s", type: "content", outlineRef: "x", title: "Go", lead: "**Go**は速い", bullets: ["Go"] },
      { id: "i", type: "inverse", outlineRef: "x", lines: ["Go"] },
      { id: "d", type: "diagram", outlineRef: "x", title: "Go", diagram: { nodes: [{ id: "a", label: "あ" }, { id: "b", label: "い" }], edges: [{ from: "a", to: "b", label: "Go" }, { from: "b", to: "a", label: "Goで返す" }] } },
    ]);
    expect(ir.slides.map((s) => icons(s.elements))).toEqual([[], [], ["d_d_el0"]]);
    expect(deckHtml(ir, { fontCss: [] })).toContain('class="ri"');
  });
  it("図: ラベルが語ならノードに記号と色が付き、別のスライドの同じ記号と対応する", async () => {
    const other = { ...figure, id: "f2", diagram: { nodes: [{ id: "zzz", icon: "sym:server", style: "plain" }] } };
    const { ir } = await lay([figure, other]);
    const key = (i: number, id: string) => motionAttrs(ir.slides[i]!).get(id)!.key;
    expect(key(0, "f1_d_ni_s")).toBe("sym:server");
    expect(key(1, "f2_d_ni_zzz")).toBe("sym:server");
    const box = ir.slides[0]!.elements.find((e) => e.id === "f1_d_n_s");
    expect(box).toMatchObject({ stroke: { color: "#8064A2" } });
  });
  it("同じ記号が 1 枚に 2 つあるときは、最初の 1 つだけ対応させる", async () => {
    const { ir } = await lay([{ ...figure, diagram: { nodes: [{ id: "a", label: "Go" }, { id: "b", label: "go" }] } }]);
    expect(ir.slides[0]!.elements.filter((e): e is ImageEl => e.kind === "image").map((e) => e.symbol)).toEqual(["go", undefined]);
  });
  it("アイコンの一覧: sym: は辞書のアイコンで数える", async () => {
    expect(iconsInDeck({ symbols: [{ icons: ["mdi:a"] }], slides: [{ icon: "sym:x" }, { icon: "mdi:b" }] })).toEqual(["mdi:a", "mdi:b"]);
    await expect(ensureDeckIcons({ slides: [{ icon: "sym:x" }] })).resolves.toEqual([]);
  });
});

describe("図の再掲", () => {
  it("線のラベル・吹き出しを省いて小さく出し、focus 以外は薄くする。段階表示の対象は recall", async () => {
    const { ir, diagnostics } = await lay([figure, { id: "s", type: "content", outlineRef: "x", title: "t", lead: "あ", recall: { from: "f1", focus: ["c", "s"] } }]);
    const els = ir.slides[1]!.elements.filter((e) => e.target === "recall");
    expect(diagnostics).toEqual([]);
    expect(els.some((e) => e.kind === "text" && /要求|重い/.test(JSON.stringify(e)))).toBe(false);
    expect(els.find((e) => e.id === "s_d_ni_k")).toMatchObject({ opacity: expect.any(Number) });
    expect(els.find((e) => e.id === "s_d_ni_c")).not.toHaveProperty("opacity");
  });
  it("主役の図があれば左に置き、重ならない。小さければ記号だけ", async () => {
    const { ir } = await lay([figure, { ...figure, id: "s", recall: { from: "f1" } }]);
    const els = flatten(ir.slides[1]!.elements);
    const right = (e: { x?: number; w?: number }) => e.x! + e.w!;
    const imgs = els.filter((e): e is ImageEl => e.kind === "image");
    const mini = imgs.filter((e) => e.id.startsWith("s_r_"));
    const main = imgs.filter((e) => e.id.startsWith("s_d_"));
    expect(mini).toHaveLength(3);
    expect(Math.max(...mini.map(right))).toBeLessThan(Math.min(...main.map((e) => e.x)));
    expect(els.filter((e) => e.kind === "text" && e.id.startsWith("s_r_"))).toEqual([]);
    // 横に並んだ記号を結ぶ線は、横にまっすぐ
    for (const l of els.filter((e): e is LineEl => e.kind === "line" && e.id.startsWith("s_r_"))) expect(l.points[0]!.y).toBeCloseTo(l.points.at(-1)!.y, 0);
  });
  it("keep でノードを絞れる", async () => {
    const { ir } = await lay([figure, { id: "s", type: "summary", outlineRef: "x", bullets: ["あ"], recall: { from: "f1", keep: ["c", "s"] } }]);
    expect(ir.slides[1]!.elements.filter((e) => e.kind === "image")).toHaveLength(2);
    expect(ir.slides[1]!.elements.filter((e) => e.kind === "line")).toHaveLength(1);
  });
  it("使えない再掲は L091", () => {
    const at = (slides: unknown[]) => lintDeck(deckOf(slides)).filter((d) => d.ruleId === "L091").length;
    const s = (recall: unknown) => ({ id: "s", type: "content", outlineRef: "x", title: "あ", recall });
    expect(at([figure, s({ from: "f1" })])).toBe(0);
    expect(at([s({ from: "f1" }), figure])).toBe(1);
    expect(at([s({ from: "no" })])).toBe(1);
    expect(at([figure, s({ from: "f1", keep: ["no"] })])).toBe(1);
  });
});

describe("見せ方の lint", () => {
  const rules = (slides: unknown[], syms?: unknown[]) => lintDeck(deckOf(slides, syms)).map((d) => d.ruleId).filter((r) => r.startsWith("L09"));
  it("辞書にない記号は error、記号のない語・段階表示のない図は warn", () => {
    expect(rules([{ id: "s", type: "content", outlineRef: "x", title: "あ", visual: { icons: [{ icon: "sym:no" }] } }])).toEqual(["L090"]);
    expect(rules([{ id: "s", type: "content", outlineRef: "x", title: "kubelet" }])).toEqual(["L092"]);
    expect(rules([{ id: "s", type: "content", outlineRef: "x", title: "Go" }])).toEqual(["L092"]);
    expect(rules([{ id: "s", type: "content", outlineRef: "x", title: "Go", visual: { icons: [{ icon: "sym:go" }] } }])).toEqual([]);
    expect(rules([figure])).toEqual(["L094"]);
    expect(rules([{ ...figure, steps: [{}, { reveal: ["node:s"] }] }])).toEqual([]);
  });
  it("色分けのない図は warn", () => {
    expect(rules([{ ...figure, steps: [{}, {}], diagram: { nodes: ["a", "b", "c"].map((id) => ({ id, label: "あ", icon: "mdi:x" })) } }])).toContain("L093");
  });
  it("1 コマで 3 つ以上のノードを動かすと warn（最初のコマは除く）", () => {
    const all = ["node:c", "node:s", "node:k"];
    expect(rules([{ ...figure, steps: [{}, { reveal: all }] }])).toEqual(["L097"]);
    expect(rules([{ ...figure, steps: [{ reveal: all }, { highlight: ["node:s"] }] }])).toEqual([]);
  });
  it("箇条書きを順に出す・赤が多いときは warn", () => {
    const list = { id: "s", type: "summary", outlineRef: "x", bullets: ["あ", "い"] };
    expect(rules([{ ...list, steps: [{}, { reveal: ["bullet:1"] }] }])).toEqual(["L095"]);
    expect(rules([{ ...list, steps: [{}, { reveal: ["bullet:1"], highlight: ["bullet:1"] }] }])).toEqual([]);
    const red = (n: number) => ({ ...figure, steps: [{}, { highlight: ["node:s"] }], diagram: { ...figure.diagram, nodes: figure.diagram.nodes.map((x, i) => (i < n ? { ...x, borderColor: "red" } : x)) } });
    expect(rules([red(1)])).toEqual([]);
    expect(rules([red(2)])).toEqual(["L096"]);
    expect(rules([{ ...figure, steps: [{}, { highlight: ["node:s", "node:c", "node:k"] }] }])).toEqual(["L096"]);
  });
  it("記号の赤・紺は灰で描き、緑は枠線には使わない", async () => {
    const { ir } = await lay([figure], [{ ...raw[1], color: "red" }, { ...raw[2], color: "green" }]);
    const stroke = (id: string) => (ir.slides[0]!.elements.find((e) => e.id === id) as { stroke: { color: string } }).stroke.color;
    expect([stroke("f1_d_n_s"), stroke("f1_d_n_c")]).toEqual(["#777777", "#777777"]);
    const navy = await lay([figure], [{ ...raw[1], color: "navy" }]);
    expect(navy.ir.slides[0]!.elements.find((e) => e.id === "f1_d_n_s")).toMatchObject({ stroke: { color: "#777777" } });
  });
  it("辞書のない Deck・locked のスライドには言わない", () => {
    expect(rules([figure, { id: "s", type: "content", outlineRef: "x", title: "kubelet" }], [])).toEqual([]);
    expect(rules([{ ...figure, locked: true }])).toEqual([]);
  });
});

describe("AI のツール", () => {
  const open = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-symtool-"));
    const src = "---\ntitle: T\n---\n# A\n- 主張: 一つ目\n";
    await writeFile(path.join(dir, "talk.md"), src);
    await writeFile(path.join(dir, "deck.yaml"), YAML.stringify(buildSkeleton(parseOutline(src).outline)));
    const session = await DeckSession.open(dir);
    const tools = deckTools(session, { autosave: true });
    return { dir, session, run: (name: string, a: unknown) => tools.find((t) => t.name === name)!.run(a as never) };
  };
  it("define_symbols: 保存され、決まった記号は変わらず、同じ絵は断る", async () => {
    const { dir, run } = await open();
    await run("define_symbols", { symbols: [symbols[0]] });
    await run("define_symbols", { symbols: [{ ...symbols[0], aliases: ["Golang"], color: "orange" }, { ...symbols[1], shape: "circle", color: "teal" }] });
    const again = await DeckSession.open(dir);
    expect(again.deck.symbols).toEqual([{ ...symbols[0], aliases: ["Golang"] }]);
  });
  it("赤い記号、緑の枠・線のスライドは保存しない（アイコンの緑はよい）", async () => {
    const { run, session } = await open();
    expect(ConceptSymbol.safeParse({ ...symbols[0], color: "red" }).success).toBe(false);
    expect(ConceptSymbol.safeParse({ ...symbols[0], color: "green" }).success).toBe(true);
    const slide = { type: "diagram", title: "あ", diagram: { nodes: [{ id: "a", label: "あ", style: "box-green" }] } };
    const r = await run("upsert_slide", { outlineRef: "c0.i0", slide });
    expect(r.text).toMatch(/緑は見づらい/);
    expect(session.deck.slides.some((s) => s.type === "diagram")).toBe(false);
    expect((await run("upsert_slide", { outlineRef: "c0.i0", slide: { ...slide, diagram: { nodes: [{ id: "a", label: "あ", iconColor: "green" }] } } })).isError).toBeFalsy();
  });
  it("紺は、記号・ノード・アイコンの色にできない（枠・線・吹き出しの飾りにはよい）", async () => {
    const { run, session } = await open();
    expect(ConceptSymbol.safeParse({ ...symbols[0], color: "navy" }).success).toBe(false);
    const save = (node: object, extra: object = {}) => run("upsert_slide", { outlineRef: "c0.i0", slide: { type: "diagram", title: "あ", diagram: { nodes: [{ id: "a", label: "あ", ...node }, { id: "b", label: "い" }], ...extra } } });
    for (const n of [{ style: "box-navy" }, { style: "dark" }, { iconColor: "navy" }, { borderColor: "navy" }]) expect((await save(n)).text).toMatch(/紺は飾り/);
    expect((await run("upsert_slide", { outlineRef: "c0.i0", slide: { type: "content", title: "あ", visual: { icons: [{ icon: "mdi:x", iconColor: "navy" }] } } })).text).toMatch(/紺は飾り/);
    const ok = await save({}, { edges: [{ from: "a", to: "b", color: "navy" }], groups: [{ id: "g", label: "う", children: ["a"], color: "navy" }], callouts: [{ target: "a", text: "え", color: "navy" }] });
    expect(ok.isError, ok.text).toBeFalsy();
    expect(session.deck.slides.some((s) => s.type === "diagram")).toBe(true);
  });
  it("write_component: 使えない機能・構文の誤り・ユーザーの部品の上書きを断る", async () => {
    const { dir, run } = await open();
    const code = (body: string, name = "my-part") => `customElements.define("${name}", class extends HTMLElement { connectedCallback() { ${body} } });`;
    expect((await run("write_component", { name: "my-part", code: code("this.textContent = 1;") })).isError).toBeFalsy();
    expect(await readFile(path.join(dir, "components", "my-part.js"), "utf8")).toMatch(/^\/\/ mzslide:generated/);
    expect((await run("write_component", { name: "my-part", code: code("this.innerHTML = '<p>Worker Node / location</p>';") })).isError).toBeFalsy();
    expect((await run("write_component", { name: "my-part", code: code("fetch('/api/deck');") })).text).toMatch(/使えない機能/);
    const css = (c: string) => run("write_component", { name: "my-part", code: code(`this.innerHTML = "<style>p{${c}}</style>";`) });
    expect((await css("background:var(--mz-green)")).isError).toBeFalsy();
    for (const c of ["color:var(--mz-green)", "border:1pt solid var(--mz-green)", "animation:x 1s infinite"]) expect((await css(c)).isError).toBe(true);
    expect((await run("write_component", { name: "my-part", code: code("((") })).text).toMatch(/構文/);
    expect((await run("write_component", { name: "../x-y", code: code("", "../x-y") })).isError).toBe(true);
    await mkdir(path.join(dir, "components"), { recursive: true });
    await writeFile(path.join(dir, "components", "user-part.js"), "// 手書き");
    await expect(writeComponent(dir, "user-part", code("", "user-part"), [])).rejects.toThrow(/ユーザー/);
  });
});
