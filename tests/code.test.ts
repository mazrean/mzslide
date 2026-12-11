import { describe, expect, it } from "vitest";
import { findMatch } from "../src/core/code/layout.js";

const src = `var _ = kessoku.Inject[*App](
    "InjectApp",
    kessoku.Async(kessoku.Provide(NewCache)),
)`;

describe("findMatch（コード注釈の位置）", () => {
  it("行と列（半角単位）を返す", () => {
    expect(findMatch(src, "NewCache").pos).toEqual({ line: 2, col: 34, len: 8 });
  });
  it("複数あって nth がなければエラー", () => {
    expect(findMatch(src, "kessoku.").error).toMatch(/nth/);
    expect(findMatch(src, "kessoku.", 3).pos).toEqual({ line: 2, col: 18, len: 8 });
  });
  it("見つからなければエラー", () => {
    expect(findMatch(src, "nothing").error).toBeDefined();
  });
});

describe("layoutCode（構文の色）", () => {
  it("GUI のサーバ（@hono/node-server が global の Response を差し替える）を起動した後でも色が付く", async () => {
    const { createAdaptorServer } = await import("@hono/node-server");
    const { Hono } = await import("hono");
    createAdaptorServer({ fetch: new Hono().fetch });
    const { layoutCode } = await import("../src/core/code/layout.js");
    const els = await layoutCode({ lang: "go", src: "var a = f()", annotate: [] }, { x: 0, y: 0, w: 600, h: 200 }, "c");
    const colors = new Set(els.flatMap((e) => (e.kind === "text" ? e.paragraphs.flatMap((p) => p.runs.map((r) => r.color)) : [])));
    expect(colors.size).toBeGreaterThan(1);
  });
});
