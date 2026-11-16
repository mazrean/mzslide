// Deck 全体の 3 秒テスト。結果を evals/ に保存する（§14 AI）
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { outlineIndex } from "../core/outline/parse.js";
import { openRenderer } from "../render/png/index.js";
import { loadAiConfig } from "./config.js";
import { pool } from "./pool.js";
import { reviewable, threeSecondTest, type Verdict } from "./review.js";
import { DeckSession } from "./session.js";

export type ReviewOptions = { only?: string[]; write?: boolean; evalName?: string; log?: (s: string) => void };

export async function reviewDeck(dir: string, opts: ReviewOptions = {}) {
  const cfg = await loadAiConfig();
  const renderer = await openRenderer();
  const log = opts.log ?? ((s: string) => console.error(s));
  try {
    const session = await DeckSession.open(dir, { renderer });
    const idx = outlineIndex(session.outline);
    const targets = session.deck.slides.filter((s) => reviewable(s) && (!opts.only || opts.only.includes(s.id)));
    const verdicts = await pool(targets, 3, async (s) => {
      const pngs = await session.render(s.id);
      const v = await threeSecondTest(s, idx.get(s.outlineRef)?.item, pngs[pngs.length - 1]!, { model: cfg.review, judgeModel: cfg.judge });
      log(`${v.pass ? "pass" : "FAIL"} ${s.id} (${s.outlineRef}) ${v.viewer?.claim ?? ""}${v.pass ? "" : ` — ${v.reason}`}`);
      return v;
    });
    if (opts.write) {
      const at = new Date().toISOString();
      for (const v of verdicts) {
        const s = session.slide(v.slideId);
        s.review = { pass: v.pass, perceived: v.viewer?.claim ?? "", ...(v.reason ? { reason: v.reason } : {}), at };
      }
      await session.save();
    }
    const summary = summarize(verdicts);
    const file = await saveEval(opts.evalName ?? path.basename(path.resolve(dir)), "review", { dir, model: cfg.review, judgeModel: cfg.judge, summary, verdicts });
    return { verdicts, summary, file };
  } finally {
    await renderer.close();
  }
}

export function summarize(vs: Verdict[]) {
  const passed = vs.filter((v) => v.pass).length;
  return { total: vs.length, passed, rate: vs.length ? passed / vs.length : 0, costUsd: vs.reduce((n, v) => n + v.costUsd, 0) };
}

export async function saveEval(name: string, kind: string, data: unknown): Promise<string> {
  const dir = path.join("evals", name);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${kind}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
  return file;
}
