// deck.schema.json を zod のスキーマから作る（§6）。usage: pnpm gen:schema
import { writeFileSync } from "node:fs";
import { deckJsonSchema } from "../src/core/schema/json.js";
writeFileSync("deck.schema.json", `${JSON.stringify(deckJsonSchema(), null, 2)}\n`);
console.log("deck.schema.json");
