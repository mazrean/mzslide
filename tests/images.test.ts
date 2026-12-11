// 本文の下半分に画像を並べる（visual.images）
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { layoutDeck } from "../src/core/layout/index.js";
import type { Element } from "../src/core/layout/ir.js";
import * as T from "../src/core/layout/tokens.js";
import { Deck } from "../src/core/schema/deck.js";

/** w×h の PNG（大きさを読む部分だけ） */
const png = (w: number, h: number) => {
  const b = Buffer.alloc(24);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};

const images = async (visual: unknown) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mz-images-"));
  writeFileSync(path.join(dir, "wide.png"), png(1600, 900));
  writeFileSync(path.join(dir, "tall.png"), png(900, 1600));
  const deck = Deck.parse({ meta: { title: "t", chapters: ["c"] }, slides: [{ id: "x", outlineRef: "c0.i0", type: "content", title: "見出し", visual }] });
  const { ir } = await layoutDeck(deck, { baseDir: dir, icons: () => undefined });
  return ir.slides[0]!.elements.filter((e): e is Extract<Element, { kind: "image" }> => e.kind === "image");
};

describe("visual.images", () => {
  it("高さを揃えて横に並べ、図の枠の中央に収める", async () => {
    const els = await images({ images: [{ src: "wide.png" }, { src: "tall.png" }, { src: "wide.png" }] });
    expect(els.map((e) => e.id)).toEqual(["x_img1", "x_img2", "x_img3"]);
    expect(new Set(els.map((e) => Math.round(e.h))).size).toBe(1);
    expect(els[0]!.w / els[0]!.h).toBeCloseTo(16 / 9);
    expect(els[1]!.w / els[1]!.h).toBeCloseTo(9 / 16);
    for (let i = 1; i < els.length; i++) expect(els[i]!.x - (els[i - 1]!.x + els[i - 1]!.w)).toBeCloseTo(T.visual.imageGap);
    const left = els[0]!.x;
    const right = els.at(-1)!.x + els.at(-1)!.w;
    expect(left).toBeGreaterThanOrEqual(T.visual.left - 0.01);
    expect(right).toBeLessThanOrEqual(T.visual.right + 0.01);
    expect(els.every((e) => e.y + e.h <= T.visual.bottom + 0.01)).toBe(true);
  });
  it("読めない画像は 16:9 の枠", async () => {
    const els = await images({ images: [{ src: "none.png" }, { src: "tall.png" }] });
    expect(els[0]!.w / els[0]!.h).toBeCloseTo(16 / 9);
  });
  it("5 枚以上・0 枚はスキーマ違反", () => {
    const parse = (n: number) => Deck.safeParse({ meta: { title: "t", chapters: ["c"] }, slides: [{ id: "x", outlineRef: "c0.i0", type: "content", title: "t", visual: { images: Array.from({ length: n }, () => ({ src: "a.png" })) } }] }).success;
    expect([0, 1, 4, 5].map(parse)).toEqual([false, true, true, false]);
  });
});
