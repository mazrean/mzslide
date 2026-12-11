// 持ち込みアイコン（SPEC §10.1）: 素材集への取り込みと、GUI のサーバ API
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { beforeEach, describe, expect, it } from "vitest";
import { DeckSession } from "../src/agent/session.js";
import { parseOutline } from "../src/core/outline/parse.js";
import { buildSkeleton } from "../src/core/outline/skeleton.js";
import type { Deck } from "../src/core/schema/deck.js";
import { loadIconIndex, iconsDir } from "../src/icons/library.js";
import { importLocalIcon, libraryIconResolver, toCurrentColor } from "../src/icons/store.js";
import type { Renderer } from "../src/render/png/index.js";
import { AppState, createApp } from "../src/server/index.js";

const black = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#000000" d="M0 0h24v24H0z"/><path style="stroke:#333;stroke-width:2" fill="none" d="M2 2h4"/></svg>';
const png1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

beforeEach(async () => {
  process.env.MZSLIDE_CONFIG_DIR = await mkdtemp(path.join(os.tmpdir(), "mzslide-import-"));
});

describe("持ち込みアイコン", () => {
  it("単色にすると色が currentColor になる（none はそのまま）", () => {
    const out = toCurrentColor(black);
    expect(out).toContain('fill="currentColor"');
    expect(out).toContain("stroke:currentColor");
    expect(out).toContain('fill="none"');
    expect(toCurrentColor('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>')).toMatch(/^<svg fill="currentColor"/);
  });
  it("SVG を local:<name> で取り込み、出典・ライセンス・メモを記録。塗り直した PNG を作れる", async () => {
    const e = await importLocalIcon({ name: "my-box", data: Buffer.from(black), license: "自作", memo: "テスト", keywords: ["box"] });
    expect(e).toMatchObject({ id: "local:my-box", license: "自作", source: "持ち込み", memo: "テスト", keywords: ["box"], file: "local_my-box.svg" });
    expect(await readFile(path.join(iconsDir(), e.file), "utf8")).not.toContain("#000000");
    expect((await libraryIconResolver())("local:my-box", "#c2391b")).toMatch(/\.png$/);
  });
  it("PNG・URL から取り込める。同名は replace なしでは断る", async () => {
    await importLocalIcon({ name: "dot", data: png1x1, license: "CC0-1.0" });
    await expect(importLocalIcon({ name: "dot", data: png1x1, license: "CC0-1.0" })).rejects.toThrow(/もうある/);
    const fetchImpl = (async () => new Response(black)) as unknown as typeof fetch;
    const e = await importLocalIcon({ name: "dot", url: "https://example.com/a.svg", license: "MIT", replace: true }, { fetchImpl });
    expect(e).toMatchObject({ source: "https://example.com/a.svg", file: "local_dot.svg" });
    expect((await loadIconIndex()).filter((x) => x.id === "local:dot")).toHaveLength(1);
  });
  it("不正な入力は断る", async () => {
    await expect(importLocalIcon({ name: "Bad Name", data: Buffer.from(black), license: "MIT" })).rejects.toThrow(/名前/);
    await expect(importLocalIcon({ name: "x", data: Buffer.from(black), license: " " })).rejects.toThrow(/ライセンス/);
    await expect(importLocalIcon({ name: "x", data: Buffer.from("hello"), license: "MIT" })).rejects.toThrow(/SVG か PNG/);
    await expect(importLocalIcon({ name: "x", data: Buffer.from('<svg><script>alert(1)</script></svg>'), license: "MIT" })).rejects.toThrow(/スクリプト/);
    await expect(importLocalIcon({ name: "x", url: "file:///etc/passwd", license: "MIT" })).rejects.toThrow(/URL/);
  });
});

describe("GUI のアイコン取り込み API", () => {
  const talk = "---\ntitle: T\n---\n# A\n- 主張: 一つ目\n# まとめ\n";
  const H = { host: "127.0.0.1:5174", "content-type": "application/json" };
  const noRenderer: Renderer = { render: async () => ({ pngs: [], overflows: [] }), close: async () => {} };
  let app: ReturnType<typeof createApp>;
  beforeEach(async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-import-srv-"));
    const deck = buildSkeleton(parseOutline(talk).outline) as Deck;
    deck.slides.push({ id: "s_icon", type: "diagram", outlineRef: "x", title: "図", diagram: { direction: "down", nodes: [{ id: "a", label: "A", icon: "local:srv", style: "box-gray" }], edges: [], groups: [], callouts: [] } });
    await writeFile(path.join(dir, "talk.md"), talk);
    await writeFile(path.join(dir, "deck.yaml"), YAML.stringify(deck));
    app = createApp(new AppState(await DeckSession.open(dir), noRenderer, () => {}));
  });
  const post = (p: string, body?: unknown) => app.request(p, { method: "POST", headers: H, ...(body ? { body: JSON.stringify(body) } : {}) });
  const l061 = (v: { diagnostics: { ruleId: string; slideId: string }[] }) => v.diagnostics.filter((d) => d.ruleId === "L061" && d.slideId === "s_icon");

  it("足りないアイコンの一括取り込みは、取れないものをエラーで返す", async () => {
    const r = await (await post("/api/icons/fetch-deck")).json();
    expect(r.errors.map((e: { id: string }) => e.id)).toEqual(["local:srv"]);
    expect(l061(r)).toHaveLength(1);
  });
  it("持ち込んで差し替えると L061 が消え、スライドは locked。サムネイルも返る", async () => {
    const res = await post("/api/icons/import", { name: "srv", license: "自作", data: Buffer.from(black).toString("base64"), slideId: "s_icon", elementId: "s_icon_d_ni_a" });
    expect(res.status).toBe(200);
    const r = await res.json();
    expect(r.id).toBe("local:srv");
    expect(l061(r)).toHaveLength(0);
    expect(r.deck.slides.find((s: { id: string }) => s.id === "s_icon").locked).toBe(true);
    const f = await app.request("/api/icons/file?id=local%3Asrv", { headers: H });
    expect(f.headers.get("content-type")).toBe("image/svg+xml");
  });
  it("ライセンスなし・アイコンでない要素は 400", async () => {
    expect((await post("/api/icons/import", { name: "srv", license: "", data: Buffer.from(black).toString("base64") })).status).toBe(400);
    expect((await post("/api/icons/import", { name: "srv2", license: "MIT", data: Buffer.from(black).toString("base64"), slideId: "s_icon", elementId: "s_icon_title" })).status).toBe(400);
  });
});
