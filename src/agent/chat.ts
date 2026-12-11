// スライドごとのチャット（GUI の右ペイン。例:「もっと短く」「図にして」「別案」）。そのスライドだけを変更できるツールを渡す
import { loadAiConfig } from "./config.js";
import { itemPrompt, systemPrompt } from "./generate.js";
import { readResearch } from "./research.js";
import { runAgent, type RunResult } from "./sdk.js";
import type { DeckSession } from "./session.js";
import type { SourceAccess } from "./source.js";
import { deckTools } from "./tools.js";

export async function chatSlide(session: DeckSession, slideId: string, message: string, history: { role: "user" | "assistant"; text: string }[] = [], source?: SourceAccess): Promise<RunResult> {
  const cfg = await loadAiConfig();
  const s = session.slide(slideId);
  if (s.locked) throw new Error(`スライド ${slideId} は locked（手で編集済み）。AI に変更させるなら、先に locked を外す`);
  const past = history.length ? `\n\n# これまでのやりとり\n${history.map((h) => `${h.role === "user" ? "ユーザー" : "あなた"}: ${h.text}`).join("\n")}` : "";
  const prompt = `${itemPrompt(session, slideId, "", { research: await readResearch(session), source })}${past}

# ユーザーの指示
${message}

指示に従ってスライドを直す（upsert_slide）。「別案」と言われたら add_variant で見せ方の違う案を作る。直したら render_slide で確かめ、何を変えたかを 1〜2 文で答える。${source ? `
必要なら題材のコードを読み、Bash で実験して確かめる。題材のファイルは変更せず、実験の生成物は mktemp -d に置く。` : ""}`;
  return runAgent({ system: await systemPrompt(), prompt, tools: deckTools(session, { outlineRefs: [s.outlineRef], slideId, autosave: true }), ...(source ? { source: { access: source, exec: true } } : {}), model: cfg.generate, maxTurns: cfg.maxTurns });
}
