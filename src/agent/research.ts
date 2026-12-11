// 題材の調査。生成の前に 1 回だけ行い、<deckDir>/research.md に残す。
// 各スライドの生成はこれを読むだけにする（並行・再試行のたびに実験をやり直さず、スライドどうしで数字が食い違わないように）。
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { loadAiConfig } from "./config.js";
import { runAgent } from "./sdk.js";
import type { DeckSession } from "./session.js";
import { sourcePrompt, type SourceAccess } from "./source.js";
import { outlineText, type ToolDef } from "./tools.js";

export const researchFile = (s: DeckSession) => path.join(s.loaded.dir, "research.md");

export async function readResearch(s: DeckSession): Promise<string | undefined> {
  const f = researchFile(s);
  return existsSync(f) ? await readFile(f, "utf8") : undefined;
}

const SYSTEM = `あなたは、登壇スライドの材料を集める調査役です。アウトラインの各項目を裏づける事実を、題材のコードと実験から集めます。スライドは作りません。

# 守ること
- 確かめたことだけを書く。推測・一般論・記憶は書かない。確かめられなかったことは「未確認」に書く。
- 根拠を必ず添える。コードなら「ファイル:行」、実験なら実行したコマンド・条件・出力の要点。
- 性能などの数値は複数回測り、回数とばらつきも書く。条件（版・機種・件数）がなければ数値を書かない。
- 題材のディレクトリのファイルは変更しない。実験のコードや生成物は mktemp -d で作った場所に置く。
- 依存の追加・外部への送信・デプロイなど、元に戻しにくい操作はしない。コマンドが拒否されたら、迂回せず「未確認」に書く。
- アウトラインと食い違う事実を見つけたら、「食い違い」として目立つように書く。`;

export async function runResearch(session: DeckSession, source: SourceAccess, log: (s: string) => void): Promise<{ file: string; costUsd: number }> {
  const cfg = await loadAiConfig();
  const file = researchFile(session);
  let saved = false;
  const save: ToolDef<{ markdown: z.ZodString }> = {
    name: "save_research",
    description: "調査結果（research.md の全文）を保存する。呼ぶたびに全体を置き換える",
    input: { markdown: z.string().min(1) },
    run: async ({ markdown }) => {
      await writeFile(file, `${markdown.trim()}\n`);
      saved = true;
      return { text: "保存した" };
    },
  };
  log(`調査: ${source.dir}${source.memoryDir ? "（memory あり）" : ""}`);
  const r = await runAgent({
    system: SYSTEM,
    prompt: `${sourcePrompt(source)}

# アウトライン
${outlineText(session)}

# 手順
1. README・ディレクトリ構成・memory から全体をつかむ。
2. 項目ごとに、主張を裏づけるコード・構成・数値を探す。動かして確かめられるもの（出力例・ベンチマーク・再現）は実験する。
3. save_research で保存する。200 行以内。題材と関係のない項目（自己紹介など）は書かない。

# research.md の形
## [outlineRef] 項目の短い名前
- 事実: …
  - 根拠: …
- 図の材料: 構成要素とその関係、または比べる値（項目名・値・単位）
- 見せるコード: 必要なら 12 行以内の抜粋（出典つき）
- 未確認・食い違い: あれば`,
    tools: [save as unknown as ToolDef],
    source: { access: source, exec: true },
    model: cfg.generate,
    maxTurns: cfg.researchMaxTurns,
  });
  // ターンの上限などで終わっても、保存まで済んでいれば使う
  if (!saved) throw new Error(`調査結果が保存されなかった: ${r.error ?? (r.text.slice(0, 200) || "理由は不明")}`);
  log(`調査結果: ${file}`);
  return { file, costUsd: r.costUsd };
}
