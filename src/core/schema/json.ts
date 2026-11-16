import { z } from "zod";
import { Deck } from "./deck.js";

/** deck.yaml の JSON Schema（エディタの補完・検証用。入力側の形） */
export function deckJsonSchema() {
  return { $id: "https://github.com/mazrean/mzslide/deck.schema.json", ...z.toJSONSchema(Deck, { io: "input", unrepresentable: "any", reused: "ref" }) };
}
