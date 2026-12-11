// 段階表示の展開（SPEC §6.3）。
// - reveal / hide は累積する。後のコマで reveal される要素は、それより前のコマでは非表示。
// - highlight / dim はそのコマだけに効く（元資料では前のコマの赤は次のコマで戻る）。
import type { Step } from "../schema/deck.js";

export type StepState = {
  hidden: Set<string>;
  highlight: Set<string>;
  dim: Set<string>;
};

export function expandSteps(steps: Step[] | undefined): StepState[] {
  if (!steps || steps.length === 0) return [{ hidden: new Set(), highlight: new Set(), dim: new Set() }];
  // 初期状態: いずれかのコマで reveal される要素は隠しておく
  const hidden = new Set<string>();
  for (const s of steps) for (const t of s.reveal ?? []) hidden.add(t);
  const out: StepState[] = [];
  for (const s of steps) {
    for (const t of s.reveal ?? []) hidden.delete(t);
    for (const t of s.hide ?? []) hidden.add(t);
    out.push({ hidden: new Set(hidden), highlight: new Set(s.highlight ?? []), dim: new Set(s.dim ?? []) });
  }
  return out;
}
