// スライドの統合（AI を呼ばない部分）
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { describe, expect, it } from "vitest";
import { syncWithOutline, itemPrompt } from "../src/agent/generate.js";
import { mergeStructure } from "../src/agent/merge.js";
import { DeckSession } from "../src/agent/session.js";
import { mergeOutlineItems, mergeProblem } from "../src/core/deck/merge.js";
import { outlineIndex, parseOutline } from "../src/core/outline/parse.js";
import { buildSkeleton } from "../src/core/outline/skeleton.js";
import { lintDeck } from "../src/core/lint/index.js";
import { mcpTools } from "../src/mcp/server.js";
import { AppState, createApp } from "../src/server/index.js";

const talk = `---
title: T
---
# A
- 主張: 一つ目
- 説明: 二つ目
  - 子

- 例: 三つ目
- 例: 四つ目
# B
- 主張: 五つ目
# まとめ
`;
const merged = talk.replace("- 説明: 二つ目\n  - 子", "  - 説明: 二つ目\n    - 子");

/** 全項目が生成済みの Deck */
async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-merge-"));
  await writeFile(path.join(dir, "talk.md"), talk);
  await writeFile(path.join(dir, "deck.yaml"), YAML.stringify(buildSkeleton(parseOutline(talk).outline)));
  const s = await DeckSession.open(dir);
  const idx = outlineIndex(s.outline);
  for (const x of s.deck.slides) if (idx.get(x.outlineRef)?.item) x.source = idx.get(x.outlineRef)!.item!.hash;
  const id = (ref: string) => s.deck.slides.find((x) => x.outlineRef === ref && x.type !== "agenda")!.id;
  return { dir, s, id, talkMd: () => readFile(path.join(dir, "talk.md"), "utf8") };
}
const split = (s: DeckSession, id: string) => {
  const i = s.deck.slides.findIndex((x) => x.id === id);
  s.deck.slides.splice(i + 1, 0, { ...structuredClone(s.deck.slides[i]!), id: `${id}_2` });
};

describe("統合の構造", () => {
  it("違う項目: talk.md は子項目になり、後ろのスライドは正しい項目のまま。同期しても変わらない", async () => {
    const { s, id, talkMd } = await setup();
    const [a, b, c, d] = ["c0.i0", "c0.i1", "c0.i2", "c0.i3"].map(id);
    s.slide(d!).locked = true;
    delete s.slide(d!).source; // 生成前に手で直したスライド
    const r = await mergeStructure(s, [b!, a!]);
    expect(r.slideId).toBe(a);
    expect(r.originals.map((x) => x.id)).toEqual([a, b]);
    expect(await talkMd()).toBe(merged);
    expect(s.outline.chapters[0]!.items[0]!.children).toEqual(["説明: 二つ目", "子"]);
    expect([c, d].map((x) => s.slide(x!).outlineRef)).toEqual(["c0.i1", "c0.i2"]);
    expect(lintDeck(s.deck, { outline: s.outline }).filter((x) => ["L050", "L051"].includes(x.ruleId))).toEqual([]);
    const before = s.deck.slides.map((x) => `${x.id}:${x.outlineRef}`);
    expect(syncWithOutline(s)).toEqual([]);
    expect(s.deck.slides.map((x) => `${x.id}:${x.outlineRef}`)).toEqual(before);
  });
  it("同じ項目（分割したもの）: talk.md は変えない", async () => {
    const { s, id, talkMd } = await setup();
    const a = id("c0.i0");
    split(s, a);
    await mergeStructure(s, [a, `${a}_2`]);
    expect(s.deck.slides.filter((x) => x.outlineRef === "c0.i0").map((x) => x.id)).toEqual([a]);
    expect(await talkMd()).toBe(talk);
  });
  it("分割の 2 枚目と次の項目: 1 枚目は残り、書き込みは 2 枚目だけ", async () => {
    const { s, id } = await setup();
    const a = id("c0.i0");
    split(s, a);
    const r = await mergeStructure(s, [`${a}_2`, id("c0.i1")]);
    s.upsert("c0.i0", { type: "inverse", lines: ["統合"] }, r.slideId);
    expect(s.slide(a).type).toBe("content");
    expect(s.slide(`${a}_2`)).toMatchObject({ type: "inverse", outlineRef: "c0.i0" });
    expect(s.slide(a).source).toBe(s.outline.chapters[0]!.items[0]!.hash);
  });
  it("消したスライドの図の再掲は、統合したスライドを指す", async () => {
    const { s, id } = await setup();
    const [a, b] = [id("c0.i0"), id("c0.i1")];
    (s.slide(id("c0.i2")) as { recall?: unknown }).recall = { from: b };
    const c = id("c0.i2");
    await mergeStructure(s, [a, b]);
    expect(s.slide(c)).toMatchObject({ recall: { from: a } });
  });
  it("断る: 1 枚・離れている・章またぎ・自動のスライド・locked・外で変わった talk.md", async () => {
    const { s, id, dir } = await setup();
    const p = (...ids: string[]) => mergeProblem(s.deck.slides, ids);
    expect(p(id("c0.i0"))).toMatch(/2 枚以上/);
    expect(p(id("c0.i0"), id("c0.i2"))).toMatch(/続いている/);
    expect(p("title", "profile")).toMatch(/目次/);
    expect(mergeProblem(s.deck.slides.filter((x) => x.type !== "agenda"), [id("c0.i3"), id("c1.i0")])).toMatch(/同じ章/);
    await writeFile(path.join(dir, "talk.md"), talk.replace("四つ目", "4"));
    await expect(mergeStructure(s, [id("c0.i0"), id("c0.i1")])).rejects.toThrow(/外で変わって/);
    s.slide(id("c0.i1")).locked = true;
    expect(p(id("c0.i0"), id("c0.i1"))).toMatch(/locked/);
  });
  it("前置き・CRLF", () => {
    const src = "---\r\ntitle: T\r\n---\r\n- a\r\n- b\r\n# A\r\n- c\r\n";
    expect(mergeOutlineItems(src, parseOutline(src).outline, ["p.i0", "p.i1"])).toBe(src.replace("- b", "  - b"));
  });
  it("指示に元のスライドの本文が入り、スケルトンとは言わない", async () => {
    const { s, id } = await setup();
    const r = await mergeStructure(s, [id("c0.i0"), id("c0.i1")]);
    const text = itemPrompt(s, r.slideId, "", { merged: r.originals });
    expect(text).toContain('"lead":"二つ目"');
    expect(text).not.toContain("スケルトン（文言");
  });
});

describe("統合の API・MCP", () => {
  const H = { host: "127.0.0.1:5174", "content-type": "application/json" };
  const open = async (fail = false) => {
    const x = await setup();
    const app = createApp(new AppState(x.s, { render: async () => ({ pngs: [], overflows: [] }), close: async () => {} }, () => {}), {
      merge: async (s, ids) => {
        await mergeStructure(s, ids);
        if (fail) throw new Error("だめ");
      },
    });
    const post = (p: string, b?: unknown) => app.request(p, { method: "POST", headers: H, ...(b ? { body: JSON.stringify(b) } : {}) });
    return { ...x, post };
  };
  it("統合 → undo → redo で、Deck も talk.md も行き来する", async () => {
    const { s, id, post, talkMd } = await open();
    const ids = [id("c0.i0"), id("c0.i1")];
    const n = s.deck.slides.length;
    const r = await (await post("/api/merge", { slideIds: ids })).json();
    expect(r.deck.slides).toHaveLength(n - 1);
    expect(r.outlineChanged).toEqual([]);
    await post("/api/undo");
    expect(s.deck.slides).toHaveLength(n);
    expect(await talkMd()).toBe(talk);
    expect(s.outline.chapters[0]!.items).toHaveLength(4);
    await post("/api/redo");
    expect(s.deck.slides).toHaveLength(n - 1);
    expect(await talkMd()).toBe(merged);
  });
  it("失敗したら元に戻り、undo にも残らない。統合できないものは 400", async () => {
    const { s, id, post, talkMd } = await open(true);
    const before = JSON.stringify(s.deck);
    expect((await post("/api/merge", { slideIds: [id("c0.i0"), id("c0.i1")] })).status).toBe(500);
    expect(JSON.stringify(s.deck)).toBe(before);
    expect(await talkMd()).toBe(talk);
    expect((await (await post("/api/undo")).json()).canRedo).toBe(false);
    expect((await post("/api/merge", { slideIds: ["title", "profile"] })).status).toBe(400);
  });
  it("MCP の merge_slides は、本文も置き換える", async () => {
    const { s, id, talkMd } = await setup();
    const a = id("c0.i0");
    const t = mcpTools(s).find((x) => x.name === "merge_slides")!;
    const r = await t.run({ slideIds: [a, id("c0.i1")], slide: { type: "content", title: "統合", lead: "まとめた主張" } } as never);
    expect(r.isError).toBeFalsy();
    expect(s.slide(a)).toMatchObject({ lead: "まとめた主張", source: s.outline.chapters[0]!.items[0]!.hash });
    expect(await talkMd()).toBe(merged);
  });
});
