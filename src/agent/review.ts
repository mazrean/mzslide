// 3 秒テスト（§11.5）。
// 1. 補助指標（決定的）: 基準を超えたら即不合格
// 2. 見る側: 描画した PNG だけを渡す（Deck のテキストは渡さない）。新しい会話・ツールなし
// 3. 判定: 別の呼び出しで、項目の意図・スライドの主張と、見る側の答えを比べる
import type { OutlineItem } from "../core/outline/parse.js";
import type { Slide } from "../core/schema/deck.js";
import { metricFailures, metricsOf, type Metrics } from "./metrics.js";
import { runAgent } from "./sdk.js";

export type Viewer = { claim: string; firstLook: string; needsReading: string[] };
export type Verdict = {
  slideId: string;
  outlineRef: string;
  pass: boolean;
  reason?: string;
  metrics: Metrics;
  viewer?: Viewer;
  /** 見る側・判定の生の出力（評価の監査用） */
  raw: { viewer?: string; judge?: string };
  costUsd: number;
};

const VIEWER_SYSTEM = `あなたは技術カンファレンスの聴衆です。スライドが 3 秒だけ映ります。じっくり読む時間はありません。
見たままを答えてください。推測で補わないこと。出力は JSON だけ。`;

const VIEWER_PROMPT = `このスライドを 3 秒見た聴衆が受け取る主張を 1 文で。視線が最初に行く場所。読まないと分からない要素があれば挙げて。
次の JSON だけを出力: {"claim": "受け取る主張（1 文）", "firstLook": "視線が最初に行く場所", "needsReading": ["読まないと分からない要素", ...]}`;

const JUDGE_SYSTEM = `あなたはスライドの審査員です。「3 秒見た聴衆が受け取った主張」が、作り手の意図した主張と合っているかを判定します。出力は JSON だけ。`;

/** 3 秒テストの対象（自動で作るスライドは除く） */
export const reviewable = (s: Slide) => !["title", "profile", "agenda", "promo", "component"].includes(s.type);

export function intendedClaim(s: Slide): string {
  switch (s.type) {
    case "inverse":
      return s.lines.join(" / ");
    case "content":
    case "diagram":
    case "code":
      return s.lead ?? s.title;
    case "screenshot":
      return s.caption ?? "（画像で見せる。キャプションなし）";
    case "summary":
      return `まとめ: ${s.bullets.map((b) => (typeof b === "string" ? b : b.text)).join(" / ")}`;
    case "section":
      return s.text;
    default:
      return "";
  }
}

export async function threeSecondTest(s: Slide, item: OutlineItem | undefined, png: Buffer, opts: { model?: string; judgeModel?: string } = {}): Promise<Verdict> {
  const metrics = metricsOf(s);
  const base = { slideId: s.id, outlineRef: s.outlineRef, metrics, raw: {}, costUsd: 0 };
  const over = metricFailures(metrics, s.type);
  if (over.length) return { ...base, pass: false, reason: `補助指標: ${over.join("、")}` };

  const v = await runAgent({ system: VIEWER_SYSTEM, prompt: VIEWER_PROMPT, images: [png], model: opts.model, maxTurns: 1 });
  const viewer = parseJson<Viewer>(v.text);
  if (!viewer) return { ...base, pass: false, reason: `見る側の出力を読めない: ${v.error ?? v.text.slice(0, 200)}`, raw: { viewer: v.text }, costUsd: v.costUsd };

  const intent = item ? `${item.label}: ${item.text}${item.answer ? ` → ${item.answer}` : ""}${item.children.length ? `\n補足: ${item.children.join(" / ")}` : ""}` : "（項目なし）";
  const j = await runAgent({
    system: JUDGE_SYSTEM,
    model: opts.judgeModel ?? opts.model,
    maxTurns: 1,
    prompt: `# アウトラインの項目（話し手の意図）
${intent}

# スライドが意図した主張
${intendedClaim(s) || "（なし。項目の意図で判定する）"}

# 3 秒見た聴衆の答え
- 受け取った主張: ${viewer.claim}
- 視線が最初に行った場所: ${viewer.firstLook}
- 読まないと分からない要素: ${viewer.needsReading.length ? viewer.needsReading.join(" / ") : "なし"}

# 判定の基準
- テンプレートは固定（左上に小さめの見出し、その下にリード文、本文。右上に発表者の連絡先の QR）。配置・大きさ・見出しの位置は評価しない。視線が最初に見出しへ行くのは問題にしない。
- 合格: 受け取った主張が、意図した主張と中身で一致している（言い回し・細部の違いはよい）。
- 不合格: 主張がずれている（別の要素が主張だと受け取られた、主張が伝わっていない）、または主張そのものを理解するのに、読み込まないと分からない要素が必要。
- 補足の細部（2 段目の箇条書き・図の細かいラベル）が読めないこと、補足まで主張に含めて受け取られたことは不合格にしない。
- 問いかけのスライドは、問いが伝われば合格。

次の JSON だけを出力: {"pass": true か false, "reason": "不合格なら直し方が分かる理由（合格なら短く）"}`,
  });
  const verdict = parseJson<{ pass: boolean; reason?: string }>(j.text);
  const costUsd = v.costUsd + j.costUsd;
  if (!verdict) return { ...base, viewer, pass: false, reason: `判定の出力を読めない: ${j.error ?? j.text.slice(0, 200)}`, raw: { viewer: v.text, judge: j.text }, costUsd };
  return { ...base, viewer, pass: !!verdict.pass, reason: verdict.reason, raw: { viewer: v.text, judge: j.text }, costUsd };
}

export function parseJson<T>(text: string): T | undefined {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return undefined;
  try {
    const v = JSON.parse(m[0]);
    if (v && typeof v === "object" && "needsReading" in v && !Array.isArray(v.needsReading)) v.needsReading = v.needsReading ? [String(v.needsReading)] : [];
    return v as T;
  } catch {
    return undefined;
  }
}
