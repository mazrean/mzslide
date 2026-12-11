import { describe, expect, it } from "vitest";
import { countEmphasis, parseInline, plainText } from "../src/core/schema/inline.js";

describe("parseInline", () => {
  it("強調・コード・赤を分解する", () => {
    expect(parseInline("新バージョンでも**コンパイル**が`go vet`{red:注意}").spans).toEqual([
      { text: "新バージョンでも" },
      { text: "コンパイル", bold: true },
      { text: "が" },
      { text: "go vet", code: true },
      { text: "注意", red: true },
    ]);
  });
  it("閉じていない記法はエラー", () => {
    expect(parseInline("**途中").errors).toHaveLength(1);
  });
  it("plainText と強調数", () => {
    expect(plainText("**a**b**c**")).toBe("abc");
    expect(countEmphasis("**a**b**c**")).toBe(2);
  });
});
