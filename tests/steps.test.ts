import { describe, expect, it } from "vitest";
import { expandSteps } from "../src/core/steps/expand.js";

describe("expandSteps", () => {
  it("steps なしは 1 コマ", () => {
    expect(expandSteps(undefined)).toHaveLength(1);
  });
  it("reveal は累積、highlight はそのコマだけ", () => {
    const s = expandSteps([{}, { highlight: ["edge:a->b"] }, { reveal: ["node:c"] }]);
    expect(s.map((x) => [...x.hidden])).toEqual([["node:c"], ["node:c"], []]);
    expect(s.map((x) => [...x.highlight])).toEqual([[], ["edge:a->b"], []]);
  });
  it("hide は以降のコマに残る", () => {
    const s = expandSteps([{}, { hide: ["bullet:0"] }, {}]);
    expect(s.map((x) => x.hidden.has("bullet:0"))).toEqual([false, true, true]);
  });
});
