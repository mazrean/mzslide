import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { deckJsonSchema } from "../src/core/schema/json.js";

it("deck.schema.json がスキーマと一致する（ずれたら pnpm gen:schema）", () => {
  expect(JSON.parse(readFileSync("deck.schema.json", "utf8"))).toEqual(JSON.parse(JSON.stringify(deckJsonSchema())));
});
