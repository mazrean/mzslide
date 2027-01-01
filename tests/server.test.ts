// GUI のサーバ（AI・ブラウザを使わない部分）
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { beforeEach, describe, expect, it } from "vitest";
import { DeckSession } from "../src/agent/session.js";
import { parseOutline } from "../src/core/outline/parse.js";
import { buildSkeleton } from "../src/core/outline/skeleton.js";
import type { Deck } from "../src/core/schema/deck.js";
import type { Renderer } from "../src/render/png/index.js";
import { AppState, createApp } from "../src/server/index.js";

const talk = "---\ntitle: T\n---\n# A\n- 主張: 一つ目\n# まとめ\n";
const H = { host: "127.0.0.1:5174", "content-type": "application/json" };
const noRenderer: Renderer = { render: async () => ({ pngs: [], overflows: [] }), close: async () => {} };

let app: ReturnType<typeof createApp>;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-server-"));
  await writeFile(path.join(dir, "talk.md"), talk);
  await writeFile(path.join(dir, "deck.yaml"), YAML.stringify(buildSkeleton(parseOutline(talk).outline)));
  const session = await DeckSession.open(dir);
  app = createApp(new AppState(session, noRenderer, () => {}));
});

const get = async (p: string) => (await app.request(p, { headers: H })).json() as Promise<any>;
const send = (method: string, p: string, body?: unknown, headers: Record<string, string> = H) => app.request(p, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });

describe("サーバ", () => {
  it("他のホスト・他のオリジンからの要求は拒否", async () => {
    expect((await app.request("/api/deck", { headers: { host: "evil.example" } })).status).toBe(403);
    expect((await send("POST", "/api/undo", undefined, { ...H, origin: "https://evil.example" })).status).toBe(403);
  });
  it("変えていない Deck を保存しても locked にならない。変えたスライドだけ locked", async () => {
    const { deck } = (await get("/api/deck")) as { deck: Deck };
    let r = await (await send("PUT", "/api/deck", { deck })).json();
    expect(r.deck.slides.filter((s: { locked?: boolean }) => s.locked)).toEqual([]);
    const i = deck.slides.findIndex((s) => s.type === "content");
    (deck.slides[i] as { lead?: string }).lead = "手で直した";
    r = await (await send("PUT", "/api/deck", { deck })).json();
    expect(r.deck.slides.filter((s: { locked?: boolean }) => s.locked).map((s: { id: string }) => s.id)).toEqual([deck.slides[i]!.id]);
  });
  it("その場編集 → locked、undo で戻る。ファイルにも保存される", async () => {
    const { deck } = (await get("/api/deck")) as { deck: Deck };
    const s = deck.slides.find((x) => x.type === "content")!;
    let r = await (await send("PATCH", `/api/slides/${s.id}/field`, { elementId: `${s.id}_lead`, value: "新しい主張" })).json();
    expect(r.deck.slides.find((x: { id: string }) => x.id === s.id)).toMatchObject({ lead: "新しい主張", locked: true });
    expect(await readFile(path.join(dir, "deck.yaml"), "utf8")).toContain("新しい主張");
    r = await (await send("POST", "/api/undo")).json();
    expect(r.deck.slides.find((x: { id: string }) => x.id === s.id).locked).toBeUndefined();
    expect(r.canRedo).toBe(true);
  });
  it("図の色: 変えると locked、undo で戻る。色トークン以外は 400", async () => {
    const { deck } = (await get("/api/deck")) as { deck: Deck };
    const d = deck.slides.find((x) => x.type === "content")!;
    const slides = deck.slides.map((x) => (x.id === d.id ? { ...x, type: "diagram", title: "図", diagram: { direction: "down", nodes: [{ id: "a", label: "A", style: "box-gray" }], edges: [], groups: [], callouts: [] } } : x));
    await send("PUT", "/api/deck", { deck: { ...deck, slides } });
    expect((await send("PATCH", `/api/slides/${d.id}/color`, { kind: "nodes", index: 0, prop: "fillColor", value: "#fff" })).status).toBe(400);
    let r = await (await send("PATCH", `/api/slides/${d.id}/color`, { kind: "nodes", index: 0, prop: "fillColor", value: "teal" })).json();
    expect(r.deck.slides.find((x: { id: string }) => x.id === d.id)).toMatchObject({ locked: true, diagram: { nodes: [{ fillColor: "teal" }] } });
    r = await (await send("POST", "/api/undo")).json();
    expect(r.deck.slides.find((x: { id: string }) => x.id === d.id).diagram.nodes[0].fillColor).toBeUndefined();
  });
  it("スキーマ違反は 400", async () => {
    const res = await send("PUT", "/api/deck", { deck: { meta: {}, slides: [] } });
    expect(res.status).toBe(400);
  });
  it("文法エラーのアウトラインは 400、正しければ Deck に反映", async () => {
    expect((await send("PUT", "/api/outline", { text: "  - 親のない子\n" })).status).toBe(400);
    const r = await (await send("PUT", "/api/outline", { text: talk.replace("title: T", "title: 新題") })).json();
    expect(r.deck.meta.title).toBe("新題");
  });
  it("発表モード: 全スライドを 1 枚の HTML に。ノートは埋め込み、編集用のスクリプトは入れない", async () => {
    const { deck } = (await get("/api/deck")) as { deck: Deck };
    const slides = deck.slides.map((x, i) => (i === 0 ? { ...x, notes: "話す</script>こと" } : x));
    await send("PUT", "/api/deck", { deck: { ...deck, slides } });
    const html = await (await app.request("/api/present", { headers: H })).text();
    expect(html.match(/<section class="slide"/g)?.length).toBe(deck.slides.length);
    expect(html).toContain("話す\\u003c/script>こと");
    expect(html).not.toContain("mzslide:edit");
    expect(html).toContain('"view":"audience"');
    // 動き: ブラウザ側のスクリプト、トークンの時間、要素の対応キー
    expect(html).toContain("function mzMotion(M)");
    expect(html).toContain('"motion":{"morph":{"duration"');
    expect(html).toMatch(/data-k="ttl"/);
    expect(await (await app.request("/api/present?view=presenter", { headers: H })).text()).toContain('"view":"presenter"');
  });
  it("記号はプレビューに埋め込む（ほかの通信が混んでいても遅れないように）", async () => {
    const before = process.env.MZSLIDE_CONFIG_DIR;
    const cfg = (process.env.MZSLIDE_CONFIG_DIR = await mkdtemp(path.join(os.tmpdir(), "mzslide-cfg-")));
    try {
      await mkdir(path.join(cfg, "icons"));
      await writeFile(path.join(cfg, "icons", "gear.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path fill="currentColor" d="M0 0h1v1z"/></svg>');
      await writeFile(path.join(cfg, "icons", "index.json"), JSON.stringify([{ id: "mdi:gear", file: "gear.svg", license: "MIT", source: "iconify" }]));
      const { deck } = (await get("/api/deck")) as { deck: Deck };
      const d = deck.slides.find((x) => x.type === "content")!;
      const slides = deck.slides.map((x) => (x.id === d.id ? { ...x, visual: { icons: [{ icon: "sym:g" }] } } : x));
      const put = await send("PUT", "/api/deck", { deck: { ...deck, symbols: [{ id: "g", term: "G", icons: ["mdi:gear"], color: "teal" }], slides } });
      expect(put.status).toBe(200);
      const html = await (await app.request(`/api/preview/${d.id}`, { headers: H })).text();
      expect(html).toMatch(/data-id="[^"]*_d_ni_i0"[^>]*src="data:image\/png;base64,/);
      expect(html).not.toContain("/api/asset");
    } finally {
      if (before === undefined) delete process.env.MZSLIDE_CONFIG_DIR;
      else process.env.MZSLIDE_CONFIG_DIR = before;
    }
  });
  it("サムネイルは、絵が変わったスライドだけ描き直す", async () => {
    const drawn: string[] = [];
    const state = new AppState(await DeckSession.open(dir), { render: async (_ir, ids) => (drawn.push(...ids), { pngs: [], overflows: [] }), close: async () => {} }, () => {});
    const [a, b] = state.session.deck.slides.filter((x) => ["content", "summary"].includes(x.type));
    const all = () => Promise.all([a!, b!].map((x) => state.thumb(x.id)));
    await all();
    (a as { title: string }).title = "変えた";
    await state.changed();
    await all();
    expect(drawn).toEqual([a!.id, b!.id, a!.id]);
  });
  it("画像の保存: assets/ に置き、相対パスで返す。同じ中身は同じファイル、名前がぶつかれば番号を付ける", async () => {
    const png = (n: number) => {
      const b = Buffer.alloc(32);
      b.writeUInt32BE(0x89504e47, 0);
      b.writeUInt32BE(n, 16);
      b.writeUInt32BE(n, 20);
      return b.toString("base64");
    };
    const up = async (name: string, data: string) => send("POST", "/api/images", { name, data });
    expect(await (await up("スクショ 1.png", png(10))).json()).toEqual({ src: "assets/スクショ-1.png" });
    expect(await (await up("スクショ 1.png", png(10))).json()).toEqual({ src: "assets/スクショ-1.png" });
    expect(await (await up("スクショ 1.PNG", png(20))).json()).toEqual({ src: "assets/スクショ-1-2.png" });
    // 拡張子は中身で決める
    expect(await (await up("x.png", Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64"))).json()).toEqual({ src: "assets/x.svg" });
    expect(await (await up("../../evil.png", png(30))).json()).toEqual({ src: "assets/evil.png" });
    expect((await up("a.txt", Buffer.from("hello").toString("base64"))).status).toBe(400);
    expect(await readFile(path.join(dir, "assets", "スクショ-1-2.png"), "base64")).toBe(png(20));
    // GUI のサムネイルは Deck からの相対パスで取れる
    expect((await app.request(`/api/asset?p=${encodeURIComponent("assets/x.svg")}`, { headers: H })).headers.get("content-security-policy")).toContain("default-src 'none'");
  });
  it("画像は Deck・プロフィールの下だけ", async () => {
    expect((await app.request(`/api/asset?p=${encodeURIComponent("/etc/passwd")}`, { headers: H })).status).toBe(404);
    expect((await app.request(`/api/asset?p=${encodeURIComponent("../../../../etc/passwd")}`, { headers: H })).status).toBe(404);
    expect((await app.request(`/api/asset?p=${encodeURIComponent(path.join(dir, "talk.md"))}`, { headers: H })).status).toBe(200);
  });
});
