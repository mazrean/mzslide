// AI を呼ばない部分（Deck の操作・ツールの制限・同期・補助指標）
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { beforeEach, describe, expect, it } from "vitest";
import { syncWithOutline, itemPrompt } from "../src/agent/generate.js";
import { metricFailures, metricsOf } from "../src/agent/metrics.js";
import { parseJson } from "../src/agent/review.js";
import { DeckSession } from "../src/agent/session.js";
import { deckTools } from "../src/agent/tools.js";
import { parseOutline } from "../src/core/outline/parse.js";
import { buildSkeleton } from "../src/core/outline/skeleton.js";

const talk = `---
title: T
---
# A
- 主張: 一つ目
- 説明: 二つ目
  - 子
# B
- 問い: 三つ目？ → はい
# まとめ
`;

async function setup(src = talk) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-agent-"));
  await writeFile(path.join(dir, "talk.md"), src);
  await writeFile(path.join(dir, "deck.yaml"), YAML.stringify(buildSkeleton(parseOutline(src).outline)));
  return { dir, session: await DeckSession.open(dir) };
}

const body = { type: "content" as const, title: "見出し", lead: "主張を一文で" };

describe("DeckSession", () => {
  let s: DeckSession;
  let dir: string;
  beforeEach(async () => ({ dir, session: s } = await setup()));

  it("既存のスライドを置き換え、id は変えない", () => {
    const before = s.deck.slides.find((x) => x.outlineRef === "c0.i0")!;
    const after = s.upsert("c0.i0", body);
    expect(after.id).toBe(before.id);
    expect(s.deck.slides.filter((x) => x.outlineRef === "c0.i0")).toHaveLength(1);
  });
  it("スライドのない項目は、アウトライン順の位置に入る", () => {
    s.deck.slides = s.deck.slides.filter((x) => x.outlineRef !== "c0.i1");
    s.upsert("c0.i1", body);
    const refs = s.deck.slides.map((x) => x.outlineRef);
    expect(refs.indexOf("c0.i1")).toBe(refs.indexOf("c0.i0") + 1);
  });
  it("アウトラインにない outlineRef・locked は拒否", () => {
    expect(() => s.upsert("c9.i0", body)).toThrow(/アウトラインにない/);
    s.deck.slides.find((x) => x.outlineRef === "c0.i0")!.locked = true;
    expect(() => s.upsert("c0.i0", body)).toThrow(/locked/);
  });
  it("まとめの章は、目次ではなく まとめ スライドを置き換える", () => {
    const sum = s.deck.slides.find((x) => x.type === "summary")!;
    const agenda = s.deck.slides.find((x) => x.type === "agenda" && x.outlineRef === sum.outlineRef)!;
    s.upsert(sum.outlineRef, { type: "summary", title: "まとめ", bullets: ["a"] });
    expect(s.slide(agenda.id).type).toBe("agenda");
    expect(s.slide(sum.id)).toMatchObject({ type: "summary", bullets: ["a"] });
  });
  it("保存して読み直せる（variants は末尾）", async () => {
    const id = s.upsert("c0.i0", body).id;
    s.addVariant(id, { type: "inverse", lines: ["別案"] });
    await s.save();
    const again = await DeckSession.open(dir);
    expect(again.slide(id).variants).toEqual([{ type: "inverse", lines: ["別案"] }]);
  });
});

describe("ツール", () => {
  it("担当外の outlineRef は変更できない。存在してはいけないツールがない", async () => {
    const { session } = await setup();
    const tools = deckTools(session, { outlineRefs: ["c0.i0"] });
    const upsert = tools.find((t) => t.name === "upsert_slide")!;
    const r = await upsert.run({ outlineRef: "c0.i1", slide: body });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/対象外/);
    const ok = await upsert.run({ outlineRef: "c0.i0", slide: body });
    expect(ok.text).toMatch(/保存した/);
    expect(tools.map((t) => t.name).filter((n) => /move|reorder|position|insert|delete/.test(n))).toEqual([]);
  });
  it("取り込めないアイコン（許可していないライセンス）を使うスライドは保存しない", async () => {
    process.env.MZSLIDE_CONFIG_DIR = await mkdtemp(path.join(os.tmpdir(), "mzslide-cfg-"));
    const { session } = await setup();
    const fetchImpl = (async () => new Response(JSON.stringify({ mdi: { name: "M", license: { spdx: "GPL-3.0" } } }))) as unknown as typeof fetch;
    const upsert = deckTools(session, { fetchImpl }).find((t) => t.name === "upsert_slide")!;
    const r = await upsert.run({ outlineRef: "c0.i0", slide: { ...body, visual: { icons: [{ icon: "mdi:account" }] } } });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/許可していない/);
    expect((session.deck.slides.find((x) => x.outlineRef === "c0.i0") as { lead?: string }).lead).not.toBe(body.lead);
  });
  it("lint の結果を返す", async () => {
    const { session } = await setup();
    const upsert = deckTools(session).find((t) => t.name === "upsert_slide")!;
    const r = await upsert.run({ outlineRef: "c0.i0", slide: { ...body, lead: "あ".repeat(30) } });
    expect(r.text).toMatch(/L010/);
  });
});

describe("syncWithOutline", () => {
  it("項目の挿入: ハッシュで突き合わせて outlineRef を付け直し、新しい項目にスケルトンを入れる", async () => {
    const { session: s, dir } = await setup();
    const gen = s.upsert("c0.i1", body);
    gen.source = s.outline.chapters[0]!.items[1]!.hash;
    await s.save();
    await writeFile(path.join(dir, "talk.md"), talk.replace("- 主張: 一つ目", "- 主張: 一つ目\n- 例: 新しい"));
    const s2 = await DeckSession.open(dir);
    const changes = syncWithOutline(s2);
    expect(s2.slide(gen.id).outlineRef).toBe("c0.i2");
    expect(changes.join("\n")).toMatch(/追加（c0.i1）/);
    expect(s2.deck.slides.filter((x) => x.outlineRef === "c0.i1")).toHaveLength(1);
  });
  it("章を足すと目次が増え、タイトルも追従する。並びはアウトライン順", async () => {
    const { session: s, dir } = await setup();
    await writeFile(path.join(dir, "talk.md"), talk.replace("title: T", "title: 新しい題").replace("# まとめ", "# C\n- 主張: 四つ目\n# まとめ"));
    const s2 = await DeckSession.open(dir);
    syncWithOutline(s2);
    expect(s2.deck.meta.title).toBe("新しい題");
    expect(s2.deck.slides.filter((x) => x.type === "agenda").map((x) => x.id)).toEqual(["agenda_1", "agenda_2", "agenda_3", "agenda_4"]);
    expect(s2.deck.slides.map((x) => x.outlineRef)).toEqual(["meta", "meta", "c0", "c0.i0", "c0.i1", "c1", "c1.i0", "c2", "c2.i0", "c3", "c3"]);
    void s;
  });
  it("消えた項目のスライドは消す（locked は残す）", async () => {
    const { session: s, dir } = await setup();
    s.deck.slides.find((x) => x.outlineRef === "c1.i0")!.locked = true;
    await s.save();
    await writeFile(path.join(dir, "talk.md"), talk.replace("- 説明: 二つ目\n  - 子\n", "").replace("- 問い: 三つ目？ → はい\n", ""));
    const s2 = await DeckSession.open(dir);
    syncWithOutline(s2);
    expect(s2.deck.slides.some((x) => x.outlineRef === "c0.i1")).toBe(false);
    expect(s2.deck.slides.some((x) => x.outlineRef === "c1.i0" && x.locked)).toBe(true);
  });
});

describe("指示・補助指標・JSON", () => {
  it("項目・子項目・前後の項目・既定の型が指示に入る", async () => {
    const { session } = await setup();
    const id = session.deck.slides.find((x) => x.outlineRef === "c0.i1")!.id;
    const p = itemPrompt(session, id, "前回のフィードバック");
    expect(p).toContain("説明: 二つ目");
    expect(p).toContain("  - 子");
    expect(p).toContain("前: 主張: 一つ目");
    expect(p).toContain("次: 問い: 三つ目？ → はい");
    expect(p).toContain("既定の型: content");
    expect(p).toContain("前回のフィードバック");
  });
  it("補助指標", () => {
    const m = metricsOf({ type: "content", title: "t", lead: "**a**と**b**", bullets: ["x", { text: "y", children: ["z"] }] });
    expect(m).toEqual({ chars: 4, emphasis: 2, elements: 3 }); // aとb = 2、x y z = 1.5
    expect(metricFailures({ chars: 200, emphasis: 0, elements: 0 })).toHaveLength(1);
    expect(metricFailures({ chars: 140, emphasis: 0, elements: 0 }, "summary")).toEqual([]);
  });
  it("JSON の取り出し", () => {
    expect(parseJson('説明\n```json\n{"pass": true}\n```')).toEqual({ pass: true });
    expect(parseJson<{ needsReading: string[] }>('{"claim":"a","firstLook":"b","needsReading":"c"}')!.needsReading).toEqual(["c"]);
    expect(parseJson("なし")).toBeUndefined();
  });
});

describe("MCP サーバのツール", () => {
  it("書いたスライドは sync_outline の後も残る。talk.md の変更が反映される", async () => {
    const { mcpTools } = await import("../src/mcp/server.js");
    const { session: s, dir } = await setup();
    const tools = mcpTools(s);
    const run = (n: string, a: object) => tools.find((t) => t.name === n)!.run(a as never);
    await run("upsert_slide", { outlineRef: "c0.i0", slide: body });
    await writeFile(path.join(dir, "talk.md"), talk.replace("- 主張: 一つ目", "- 例: 前に足した\n- 主張: 一つ目"));
    const r = await run("sync_outline", {});
    expect(r.text).toMatch(/追加（c0.i0）/);
    expect(s.deck.slides.find((x) => x.outlineRef === "c0.i1")).toMatchObject({ lead: body.lead });
  });
});
