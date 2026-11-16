import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { Deck, Profile } from "../schema/deck.js";

export const configDir = () => process.env.MZSLIDE_CONFIG_DIR ?? path.join(os.homedir(), ".config", "mzslide");

export type LoadedDeck = {
  dir: string;
  file: string;
  deck: Deck;
  profile?: Profile;
  profileDir?: string;
};

export class SchemaError extends Error {
  constructor(
    message: string,
    readonly issues: { path: string; message: string }[],
  ) {
    super(message);
  }
}

export async function loadDeck(dirOrFile: string): Promise<LoadedDeck> {
  const file = dirOrFile.endsWith(".yaml") ? dirOrFile : path.join(dirOrFile, "deck.yaml");
  const dir = path.dirname(path.resolve(file));
  const raw = YAML.parse(await readFile(file, "utf8"));
  const r = Deck.safeParse(raw);
  if (!r.success) {
    const issues = r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    throw new SchemaError(`deck.yaml のスキーマ違反 (L001):\n${issues.map((i) => `  ${i.path}: ${i.message}`).join("\n")}`, issues);
  }
  const deck = r.data;
  const profileFile = deck.meta.profile ? path.resolve(dir, deck.meta.profile) : path.join(configDir(), "profile.yaml");
  let profile: Profile | undefined;
  if (existsSync(profileFile)) profile = Profile.parse(YAML.parse(await readFile(profileFile, "utf8")));
  return { dir, file: path.resolve(file), deck, profile, profileDir: path.dirname(profileFile) };
}

/** meta の一部だけを書き換えて保存する（コメントや並びを保つため YAML Document を使う） */
export async function updateDeckMeta(file: string, patch: Record<string, string>) {
  const doc = YAML.parseDocument(await readFile(file, "utf8"));
  for (const [k, v] of Object.entries(patch)) doc.setIn(["meta", k], v);
  await writeFile(file, doc.toString());
}
