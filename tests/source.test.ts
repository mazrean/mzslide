// 題材を読む・試す設定（AI は呼ばない）と、横棒グラフ
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/claude-agent-sdk", async (orig) => ({ ...(await orig<object>()), query }));

import { runAgent } from "../src/agent/sdk.js";
import { openSource } from "../src/agent/source.js";
import { chartEls } from "../src/core/layout/chart.js";
import { Chart } from "../src/core/schema/deck.js";

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "mzslide-src-")));
  vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tmp, "claude"));
  query.mockReset().mockImplementation(async function* () {});
});
afterEach(() => vi.unstubAllEnvs());

const options = async (source?: { exec: boolean }) => {
  await runAgent({ system: "s", prompt: "p", ...(source ? { source: { access: openSource(tmp), ...source } } : {}) });
  return query.mock.calls[0]![0].options;
};

describe("題材のディレクトリ", () => {
  it("source がなければ組み込みツールは使えない（3 秒テストの見る側が deck.yaml を読めないように）", async () => {
    const o = await options();
    expect(o.tools).toEqual([]);
    expect(o.permissionMode).toBeUndefined();
  });
  it("exec のときだけ Bash を使え、許可は auto mode に任せる（allowedTools に入れない）", async () => {
    const o = await options({ exec: true });
    expect(o).toMatchObject({ cwd: tmp, permissionMode: "auto", settingSources: [] });
    expect(o.tools).toContain("Bash");
    expect(o.allowedTools ?? []).not.toContain("Bash");
    query.mockClear();
    expect((await options({ exec: false })).tools).toEqual(["Read", "Glob", "Grep"]);
  });
  it("memory は Git のルートまで親をたどって探す", async () => {
    const root = path.join(tmp, "my.repo");
    await mkdir(path.join(root, ".git"), { recursive: true });
    await mkdir(path.join(root, "sub"));
    expect(openSource(path.join(root, "sub")).memoryDir).toBeUndefined();
    const mem = path.join(tmp, "claude", "projects", root.replace(/[^A-Za-z0-9]/g, "-"), "memory");
    await mkdir(mem, { recursive: true });
    expect(openSource(path.join(root, "sub"))).toEqual({ dir: path.join(root, "sub"), memoryDir: mem });
  });
  it("ディレクトリでなければ断る", async () => {
    await writeFile(path.join(tmp, "f"), "");
    expect(() => openSource(path.join(tmp, "f"))).toThrow(/ディレクトリではない/);
  });
});

describe("横棒グラフ", () => {
  const area = { x: 60, y: 100, w: 600, h: 200 };
  it("棒の長さは値に比例し、領域に収まる", () => {
    const els = chartEls("c", Chart.parse({ unit: "ms", items: [{ label: "旧", value: 100 }, { label: "新", value: 25, highlight: true }, { label: "なし", value: 0 }] }), area) as any[];
    const get = (id: string) => els.find((e) => e.id === id);
    expect(get("c_b0").w / get("c_b1").w).toBeCloseTo(4);
    expect(get("c_b2")).toBeUndefined();
    expect(get("c_v1").paragraphs[0].runs[0].text).toBe("25ms");
    for (const e of els) {
      expect(e.x + e.w).toBeLessThanOrEqual(area.x + area.w + 0.01);
      expect(e.y + e.h).toBeLessThanOrEqual(area.y + area.h);
    }
  });
  it("すべて 0 でも壊れない", () => {
    expect(chartEls("c", Chart.parse({ items: [{ label: "a", value: 0 }, { label: "b", value: 0 }] }), area)).toHaveLength(4);
  });
});
