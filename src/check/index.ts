// Deck の検査をまとめて行う: スキーマ（L001）→ 静的 lint → レイアウト（L031 など）→ 描画のはみ出し（L020）。
// CLI の lint / build / export、AI のツール、GUI が同じ関数を使う。
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadDeck, SchemaError, type LoadedDeck } from "../core/deck/load.js";
import type { DeckIR } from "../core/layout/ir.js";
import { layoutDeck } from "../core/layout/index.js";
import { applyOverrides, diag, lintDeck, type Diagnostic } from "../core/lint/index.js";
import { parseOutline, type Outline } from "../core/outline/parse.js";
import { iconLicenseChecker } from "../icons/library.js";
import { detectOverflows, type Overflow } from "../render/png/index.js";

export type CheckResult = { loaded?: LoadedDeck; outline?: Outline; ir?: DeckIR; diagnostics: Diagnostic[] };

export type CheckOptions = {
  /** talk.md のパス。省略時は deck.yaml と同じディレクトリの talk.md（あれば） */
  outlineFile?: string;
  /** 描画してはみ出し（L020）を調べる（Chromium を起動するので遅い） */
  render?: boolean;
};

export async function loadOutline(file: string): Promise<Outline> {
  return parseOutline(await readFile(file, "utf8")).outline;
}

export async function checkDeck(deckPath: string, opts: CheckOptions = {}): Promise<CheckResult> {
  let loaded: LoadedDeck;
  try {
    loaded = await loadDeck(deckPath);
  } catch (e) {
    if (e instanceof SchemaError) return { diagnostics: e.issues.map((i) => diag("L001", slideIdAt(i.path), i.path, i.message, "deck.yaml をスキーマ（deck.schema.json）に合わせる")) };
    throw e;
  }
  const outlineFile = opts.outlineFile ?? path.join(loaded.dir, "talk.md");
  const outline = existsSync(outlineFile) ? await loadOutline(outlineFile) : undefined;
  const diagnostics = lintDeck(loaded.deck, { outline, iconLicensed: await iconLicenseChecker() });
  const { ir, diagnostics: layoutDs } = await layoutDeck(loaded.deck, { baseDir: loaded.dir, profile: loaded.profile, profileDir: loaded.profileDir });
  diagnostics.push(...applyOverrides(loaded.deck, layoutDs));
  if (opts.render) diagnostics.push(...applyOverrides(loaded.deck, overflowDiagnostics(ir, await detectOverflows(ir))));
  return { loaded, outline, ir, diagnostics };
}

export function overflowDiagnostics(ir: DeckIR, overflows: Overflow[]): Diagnostic[] {
  return overflows.map((o) => {
    const s = ir.slides.find((x) => x.id === o.slide);
    const what = o.need > o.width + 0.5 ? `幅 ${o.width.toFixed(0)}px に ${o.need.toFixed(0)}px` : `高さ ${o.height.toFixed(0)}px に ${o.needH.toFixed(0)}px`;
    return diag("L020", s?.slideId ?? o.slide, o.id, `${o.id} がはみ出している（${what}）`, "文言を短くするか、分割する（フォントは縮小しない）");
  });
}

/** zod の path（slides.3.bullets...）から slideId を取れないので、位置で返す */
function slideIdAt(p: string): string {
  const m = p.match(/^slides\.(\d+)/);
  return m ? `#${Number(m[1]) + 1}` : "";
}

export function formatDiagnostic(d: Diagnostic): string {
  return `${d.severity === "error" ? "error" : "warn "} ${d.ruleId} ${d.slideId || "-"} ${d.path}: ${d.message}${d.fixHint ? `（→ ${d.fixHint}）` : ""}`;
}
