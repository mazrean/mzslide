// アイコンのローカルライブラリ（SPEC §10.2）。~/.config/mzslide/icons/index.json
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { configDir } from "../core/deck/load.js";

export const IconEntry = z.object({
  /** "<prefix>:<name>"（Iconify）または "local:<name>"（持ち込み） */
  id: z.string(),
  keywords: z.array(z.string()).default([]),
  source: z.string(),
  /** SPDX など。未記録なら L060 */
  license: z.string().optional(),
  attribution: z.string().optional(),
  memo: z.string().optional(),
  usedCount: z.number().int().default(0),
  lastUsed: z.string().optional(),
  /** ライブラリ内のファイル名（<id を安全にした名前>.svg | .png） */
  file: z.string(),
});
export type IconEntry = z.infer<typeof IconEntry>;

export const iconsDir = () => path.join(configDir(), "icons");

export async function loadIconIndex(): Promise<IconEntry[]> {
  const f = path.join(iconsDir(), "index.json");
  if (!existsSync(f)) return [];
  return z.array(IconEntry).parse(JSON.parse(await readFile(f, "utf8")));
}

/** L060 用: ライセンスが記録されているか */
export async function iconLicenseChecker(): Promise<(icon: string) => boolean> {
  const idx = new Map((await loadIconIndex()).map((e) => [e.id, e]));
  return (icon) => !!idx.get(icon)?.license;
}
