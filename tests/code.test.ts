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
