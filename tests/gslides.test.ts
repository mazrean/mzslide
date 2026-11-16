import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadDeck } from "../src/core/deck/load.js";
import { layoutDeck } from "../src/core/layout/index.js";
import { deckRequests, imageSources, objectId, ptToEmu } from "../src/export/gslides/requests.js";

describe("objectId", () => {
  it("5〜50 文字の英数字と _", () => {
    for (const parts of [["a"], ["s14_0", "s14_d_e3"], ["x".repeat(80)], ["-bad id!"]]) {
      const id = objectId(...parts);
      expect(id).toMatch(/^[A-Za-z0-9_][A-Za-z0-9_]{4,49}$/);
    }
  });
  it("決定的", () => {
    expect(objectId("x".repeat(80))).toBe(objectId("x".repeat(80)));
  });
});

describe("EMU 変換", () => {
  it("1pt = 12700 EMU, 720pt = 9144000 EMU", () => {
    expect(ptToEmu(1)).toBe(12700);
    expect(ptToEmu(720)).toBe(9144000);
    expect(ptToEmu(405)).toBe(5143500);
  });
});

// fixture の画像（assets/）はリポジトリに含めないので、ない環境では画像サイズが変わる。その場合は飛ばす
const hasAssets = existsSync("fixtures/godebug/assets/cat.png");

describe("batchUpdate リクエスト（スナップショット）", () => {
  it.skipIf(!hasAssets)("fixtures/godebug", async () => {
    const loaded = await loadDeck("fixtures/godebug");
    const { ir } = await layoutDeck(loaded.deck, { baseDir: loaded.dir, profile: loaded.profile, profileDir: loaded.profileDir });
    const urls = new Map(imageSources(ir).map((s, i) => [s, `https://example.invalid/img${i}.png`]));
    const reqs = deckRequests(ir, urls);
    // objectId は Deck 内で一意
    const ids = reqs.flat().flatMap((r) => Object.values(r).map((v) => (v as { objectId?: string }).objectId)).filter(Boolean);
    const created = reqs.flat().flatMap((r) => [r.createShape?.objectId, r.createLine?.objectId, r.createImage?.objectId, r.createSlide?.objectId]).filter(Boolean);
    expect(new Set(created).size).toBe(created.length);
    expect(ids.length).toBeGreaterThan(0);
    const named = Object.fromEntries(ir.slides.map((s, i) => [s.id, reqs[i]]));
    await expect(JSON.stringify(named, null, 1)).toMatchFileSnapshot(path.join("__snapshots__", "godebug.requests.json"));
  });
});
