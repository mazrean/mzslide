// AI の設定（~/.config/mzslide/config.yaml の ai:）。モデル ID はコードに埋め込まず、既定は別名にする
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { configDir } from "../core/deck/load.js";

export const AiConfig = z.object({
  /** 生成のモデル。省略時は Claude Code の既定 */
  generate: z.string().optional(),
  /** 3 秒テストの見る側（画像だけを見る）のモデル。軽量なもの */
  review: z.string().default("haiku"),
  /** 3 秒テストの判定（テキストだけ）のモデル。haiku では同じスライドの判定が実行ごとに揺れたため一段上にした（docs/DECISIONS.md） */
  judge: z.string().default("sonnet"),
  /** 同時に生成する項目の数 */
  concurrency: z.number().int().min(1).max(4).default(2),
  /** 1 項目あたりのターン上限 */
  maxTurns: z.number().int().default(30),
  /** 題材の調査（--source）と、見せ方の計画のターン上限 */
  researchMaxTurns: z.number().int().default(80),
});
export type AiConfig = z.infer<typeof AiConfig>;

export async function loadAiConfig(): Promise<AiConfig> {
  const f = path.join(configDir(), "config.yaml");
  const raw = existsSync(f) ? (YAML.parse(await readFile(f, "utf8"))?.ai ?? {}) : {};
  return AiConfig.parse(raw);
}
