// リンター（SPEC §12）。結果は AI と GUI の両方が使う。
// 静的なルールはここ。L020（はみ出し）は描画時、L031（図の文字の縮小）はレイアウト時に出て、同じ形に合わせる。
import { findMatch } from "../code/layout.js";
import { zenkakuLength } from "../layout/measure.js";
import { outlineIndex, type Outline } from "../outline/parse.js";
import type { BulletItem, ConceptSymbol, Deck, Slide } from "../schema/deck.js";
import { countEmphasis, parseInline, plainText } from "../schema/inline.js";
import { diagramOf, findTerms, recallSource, symbolIdOf, usesOfColor, withSymbols } from "../symbols/index.js";
import { limits as L } from "./limits.js";

export type Severity = "error" | "warn";

export type Diagnostic = {
  ruleId: string;
  severity: Severity;
  /** 対象のスライド。Deck 全体なら "" */
  slideId: string;
  /** deck.yaml 内の位置（例: slides[3].bullets[1].children[0]） */
  path: string;
  message: string;
  /** 直し方（AI への指示にも使う） */
  fixHint: string;
};

/** ルール ID → 重大度（§12）。L016, L017, L070 は SPEC にない追加（docs/DECISIONS.md） */
export const severities: Record<string, Severity> = {
  L001: "error",
  L010: "error",
  L011: "error",
  L012: "warn",
  L013: "error",
  L014: "warn",
  L015: "warn",
  L016: "error",
  L017: "error",
  L020: "error",
  L030: "warn",
  L031: "error",
  L040: "error",
  L041: "warn",
  L050: "error",
  L051: "error",
  L060: "warn",
  L061: "error",
  L070: "warn",
  L080: "error",
  L090: "error",
  L091: "error",
  L092: "warn",
  L093: "warn",
  L094: "warn",
  L095: "warn",
  L096: "warn",
  L097: "warn",
};

/** 見せ方を良くするための警告（§18）。生成では、残っていれば 1 回だけ作り直させる */
export const visualRules = new Set(["L092", "L093", "L094", "L095", "L096", "L097"]);

export type LintOptions = {
  /** あれば L050 / L051 を調べる */
  outline?: Outline;
  /** アイコン ID → ライセンスが記録されているか。あれば L060 を調べる */
  iconLicensed?: (icon: string) => boolean;
};

export function diag(ruleId: string, slideId: string, path: string, message: string, fixHint: string): Diagnostic {
  return { ruleId, severity: severities[ruleId] ?? "error", slideId, path, message, fixHint };
}

export const hasErrors = (ds: Diagnostic[]) => ds.some((d) => d.severity === "error");

/** lintOverride で抑制されたものを除く */
export function applyOverrides(deck: Deck, ds: Diagnostic[]): Diagnostic[] {
  const ov = new Map(deck.slides.map((s) => [s.id, new Set(s.lintOverride ?? [])]));
  return ds.filter((d) => !ov.get(d.slideId)?.has(d.ruleId));
}

export function lintDeck(deck: Deck, opts: LintOptions = {}): Diagnostic[] {
  const out: Diagnostic[] = [];
  deck.slides.forEach((s, i) => {
    out.push(...lintSlide(s, `slides[${i}]`, opts));
    out.push(...lintVisual(deck, s, `slides[${i}]`));
  });
  if (opts.outline) out.push(...lintOutlineRefs(deck, opts.outline));
  return applyOverrides(deck, out);
}

// ---- 文字列のルール ----

type TextField = { path: string; text: string; kind: "title" | "lead" | "bullet" | "line" | "caption" | "label" };

function textFields(s: Slide, p: string): TextField[] {
  const f: TextField[] = [];
  const add = (path: string, text: string | undefined, kind: TextField["kind"]) => {
    if (text !== undefined) f.push({ path: `${p}.${path}`, text, kind });
  };
  if ("title" in s && s.title !== undefined && s.type !== "summary" && s.type !== "promo") add("title", s.title, "title");
  if ("lead" in s) add("lead", s.lead, "lead");
  if ("bullets" in s && s.bullets)
    s.bullets.forEach((b, i) => {
      add(`bullets[${i}]${typeof b === "string" ? "" : ".text"}`, typeof b === "string" ? b : b.text, "bullet");
      if (typeof b !== "string") (b.children ?? []).forEach((c, j) => add(`bullets[${i}].children[${j}]`, c, "bullet"));
    });
  if (s.type === "inverse") s.lines.forEach((l, i) => add(`lines[${i}]`, l, "line"));
  if (s.type === "section") add("text", s.text, "line");
  if (s.type === "screenshot") add("caption", s.caption, "caption");
  return f;
}

/** 許可されていない Markdown（§6.2）。** / ` / {red:} 以外 */
function badMarkdown(text: string): string | undefined {
  const t = text.replace(/`[^`]*`/g, "").replace(/\*\*/g, "");
  if (/\[[^\]]*\]\([^)]*\)/.test(t)) return "リンク記法 [..](..)";
  if (/~~/.test(t)) return "取り消し線 ~~";
  if (/(^|[^\w])__\S/.test(t)) return "__強調__";
  if (/(^|\s)\*[^*\s][^*]*\*(\s|$)/.test(t)) return "*斜体*";
  if (/^\s*(#{1,6}\s|>\s)/.test(t)) return "見出し・引用";
  return undefined;
}

function lintSlide(s: Slide, p: string, opts: LintOptions): Diagnostic[] {
  const out: Diagnostic[] = [];
  const d = (rule: string, path: string, msg: string, hint: string) => out.push(diag(rule, s.id, path, msg, hint));
  const fields = textFields(s, p);
  let emphasis = 0;

  for (const f of fields) {
    const plain = plainText(f.text);
    const len = zenkakuLength(plain);
    const parsed = parseInline(f.text);
    for (const e of parsed.errors) d("L017", f.path, `インライン記法の誤り: ${e}`, "** / ` / {red:} を閉じる");
    const bad = badMarkdown(f.text);
    if (bad) d("L017", f.path, `使えない記法: ${bad}`, "装飾は **強調** だけにする（§6.2）");

    const em = countEmphasis(f.text);
    emphasis += em;
    if (em > L.emphasis.perLine) d("L013", f.path, `強調が ${em} か所（1 行 ${L.emphasis.perLine} まで）`, "覚えて帰ってほしい語だけ強調する");

    if (f.kind !== "title" && /\{red:/.test(f.text)) d("L014", f.path, "本文で {red:} を使っている", "赤は図のラベル・注意喚起専用。強調なら ** にする");
    if (/。\s*$/.test(plain)) d("L015", f.path, "文末に「。」がある", "体言止めか、「。」を取る");

    if (f.kind === "lead") {
      if (/\n/.test(f.text)) d("L010", f.path, "リード文が 2 行以上", "1 文で言い切る。補足はノートに回す");
      else if (len > L.lead.chars) d("L010", f.path, `リード文が全角 ${len} 字（${L.lead.chars} 字まで）`, "主張だけを短く言い切る");
    }
    if (f.kind === "bullet" && len > L.bullet.chars) d("L012", f.path, `箇条書きが全角 ${len} 字（${L.bullet.chars} 字まで）`, "体言止めで削る。説明はノートへ");
    if (f.kind === "title" && len > L.title.chars) d("L016", f.path, `見出しが全角 ${len} 字（${L.title.chars} 字まで）`, "見出しを短くする");
    if (f.kind === "line") {
      const max = s.type === "section" ? L.section.chars : L.inverse.chars;
      if (len > max) d("L016", f.path, `全角 ${len} 字（${max} 字まで）`, "短く言い切る。2 行に分けるなら行を足す");
    }
  }
  if (emphasis > L.emphasis.perSlide) d("L013", p, `強調がスライド全体で ${emphasis} か所（${L.emphasis.perSlide} まで）`, "強調を減らす");

  if (s.type === "inverse" && s.lines.length > L.inverse.lines) d("L016", `${p}.lines`, `${s.lines.length} 行（${L.inverse.lines} 行まで）`, "1 枚に 1 つの問いか言い切りにする");

  // 箇条書きの量
  if ("bullets" in s && s.bullets) {
    const items = s.bullets.length;
    const lines = countLines(s.bullets);
    if (s.type === "summary") {
      if (items > L.summary.items) d("L011", `${p}.bullets`, `まとめが ${items} 項目（${L.summary.items} まで）`, "まとめる。章ごとに 1 項目が目安");
    } else if (s.type !== "promo") {
      const visual = s.type === "diagram" || s.type === "code" || (s.type === "content" && !!s.visual);
      const lim = visual ? L.withVisual : L.content;
      if (items > lim.items) d("L011", `${p}.bullets`, `箇条書きが ${items} 項目（${visual ? "図などがあるので " : ""}${lim.items} まで）`, "分割するか、段階表示にするか、図にする");
      else if (lines > lim.lines) d("L011", `${p}.bullets`, `箇条書きが 2 段目を含めて ${lines} 行（${lim.lines} 行まで）`, "2 段目を減らす。説明はノートへ");
    }
  }

  // 図
  const dg = s.type === "diagram" ? s.diagram : s.type === "content" && s.visual && "diagram" in s.visual ? s.visual.diagram : undefined;
  const dp = s.type === "diagram" ? `${p}.diagram` : `${p}.visual.diagram`;
  if (dg) {
    if (dg.nodes.length > L.diagram.nodes) d("L030", `${dp}.nodes`, `図のノードが ${dg.nodes.length} 個（${L.diagram.nodes} まで）`, "図を分割するか、段階表示にする");
    const ids = new Set(dg.nodes.map((n) => n.id));
    const ends = new Set([...ids, ...dg.groups.map((g) => g.id)]);
    dg.edges.forEach((e, i) => {
      for (const end of [e.from, e.to]) if (!ends.has(end)) d("L001", `${dp}.edges[${i}]`, `線の端 ${end} がノードにもグループにもない`, "nodes か groups の id を指定する");
    });
    dg.groups.forEach((g, i) => g.children.forEach((c) => !ids.has(c) && d("L001", `${dp}.groups[${i}]`, `グループの要素 ${c} がノードにない`, "nodes の id を指定する")));
    dg.callouts.forEach((c, i) => !ids.has(c.target) && d("L001", `${dp}.callouts[${i}]`, `吹き出しの対象 ${c.target} がノードにない`, "nodes の id を指定する"));
  }

  // コード
  const code = s.type === "code" ? s.code : s.type === "content" && s.visual && "code" in s.visual ? s.visual.code : undefined;
  const cp = s.type === "code" ? `${p}.code` : `${p}.visual.code`;
  if (code) {
    const n = code.src.replace(/\n$/, "").split("\n").length;
    if (n > L.code.lines) d("L041", `${cp}.src`, `コードが ${n} 行（${L.code.lines} 行まで）`, "要点の行だけ残す。省略は // ... で示す");
    code.annotate.forEach((a, i) => {
      const r = findMatch(code.src, a.match, a.nth);
      if (r.error) d("L040", `${cp}.annotate[${i}]`, r.error, "コード中にそのまま出てくる文字列を指定する。複数あるなら nth");
    });
  }

  // 段階表示の対象
  (s.steps ?? []).forEach((st, i) => {
    for (const t of [...(st.reveal ?? []), ...(st.hide ?? []), ...(st.highlight ?? []), ...(st.dim ?? [])]) {
      const err = stepTargetError(s, t);
      if (err) d("L001", `${p}.steps[${i}]`, err, "存在する node / edge / bullet / line を指定する");
    }
  });

  // アイコンのライセンス
  if (opts.iconLicensed) {
    for (const [path, icon] of iconsOf(s, p)) if (!opts.iconLicensed(icon)) d("L060", path, `アイコン ${icon} のライセンスが記録されていない`, "ライブラリに取り込んでライセンスを記録する");
  }

  if (s.type === "screenshot" && !s.image) d("L070", `${p}.image`, "画像が未指定", "image.src に画像を指定する");
  return out;
}

function countLines(bs: BulletItem[]): number {
  return bs.reduce((n, b) => n + 1 + (typeof b === "string" ? 0 : (b.children ?? []).length), 0);
}

function stepTargetError(s: Slide, t: string): string | undefined {
  const [kind, rest] = [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)];
  const dg = s.type === "diagram" ? s.diagram : s.type === "content" && s.visual && "diagram" in s.visual ? s.visual.diagram : undefined;
  if (t === "recall") return "recall" in s && s.recall ? undefined : "再掲（recall）がないのに、段階表示の対象になっている";
  switch (kind) {
    case "node":
      return dg?.nodes.some((n) => n.id === rest) ? undefined : `段階表示の対象 ${t} がない`;
    case "edge": {
      const [a, b] = rest.split("->");
      return dg?.edges.some((e) => e.from === a && e.to === b) ? undefined : `段階表示の対象 ${t} がない`;
    }
    case "group":
      return dg?.groups.some((g) => g.id === rest) ? undefined : `段階表示の対象 ${t} がない`;
    case "callout":
      return dg && Number(rest) < dg.callouts.length ? undefined : `段階表示の対象 ${t} がない`;
    case "bullet": {
      const [i, j] = rest.split(".").map(Number);
      const b = "bullets" in s ? s.bullets?.[i!] : undefined;
      if (!b) return `段階表示の対象 ${t} がない`;
      if (j !== undefined && (typeof b === "string" || !(b.children ?? [])[j])) return `段階表示の対象 ${t} がない`;
      return undefined;
    }
    case "line": {
      const n = Number(rest);
      const count = s.type === "inverse" ? s.lines.length : s.type === "code" ? s.code.src.replace(/\n$/, "").split("\n").length : 0;
      return n >= 1 && n <= count ? undefined : `段階表示の対象 ${t} がない`;
    }
    case "annot": {
      const code = s.type === "code" ? s.code : s.type === "content" && s.visual && "code" in s.visual ? s.visual.code : undefined;
      return code && Number(rest) < code.annotate.length ? undefined : `段階表示の対象 ${t} がない`;
    }
  }
  return `段階表示の対象 ${t} の種類が分からない`;
}

/** スライドで使うアイコン（記号 sym:<id> は symbols のときだけ） */
function iconsOf(s: Slide, p: string, symbols = false): [string, string][] {
  const out: [string, string][] = [];
  const dg = s.type === "diagram" ? s.diagram : s.type === "content" && s.visual && "diagram" in s.visual ? s.visual.diagram : undefined;
  const dp = s.type === "diagram" ? `${p}.diagram` : `${p}.visual.diagram`;
  dg?.nodes.forEach((n, i) => n.icon && out.push([`${dp}.nodes[${i}].icon`, n.icon]));
  if (s.type === "content" && s.visual && "icons" in s.visual) s.visual.icons.forEach((ic, i) => out.push([`${p}.visual.icons[${i}].icon`, ic.icon]));
  return out.filter(([, icon]) => (symbolIdOf(icon) !== undefined) === symbols);
}

// ---- 記号・再掲・図の見せ方（L090〜L094、§18） ----

/** 記号を付けなくてよい英単語（文をつなぐ語・単位） */
const plainWords = new Set(["or", "and", "vs", "the", "to", "of", "in", "on", "by", "for", "with", "not", "ms", "kb", "mb", "gb", "pt", "px", "ok", "ng", "yes", "no", "qa"]);

/** 辞書の語・コードを除いて残る英単語（固有名詞・専門用語とみなす） */
function uncoveredWords(text: string, symbols: ConceptSymbol[]): string[] {
  let t = plainText(text.replace(/`[^`]*`/g, " "));
  for (const h of findTerms(t, symbols).reverse()) t = `${t.slice(0, h.start)} ${t.slice(h.end)}`;
  return (t.match(/[A-Za-z][A-Za-z0-9.+#/_-]*[A-Za-z0-9+#]/g) ?? []).filter((w) => !plainWords.has(w.toLowerCase()));
}

function lintVisual(deck: Deck, s: Slide, p: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const d = (rule: string, path: string, msg: string, hint: string) => out.push(diag(rule, s.id, path, msg, hint));
  const symbols = deck.symbols ?? [];
  for (const [path, icon] of iconsOf(s, p, true)) {
    const id = symbolIdOf(icon);
    if (id !== undefined && !symbols.some((x) => x.id === id)) d("L090", path, `記号 ${icon} が辞書にない`, "define_symbols で辞書に足すか、辞書にある id を使う");
  }
  const rc = recallSource(deck, s);
  if (rc && "error" in rc) d("L091", `${p}.recall`, rc.error, "前にある、図のあるスライドの id と、その図のノードの id を指定する");

  // ここから下は、辞書のある Deck だけ（手書きの Deck には言わない）
  if (!symbols.length || s.locked || ["title", "profile", "agenda", "promo"].includes(s.type)) return out;
  const dg = diagramOf(s);
  const words = new Set(textFields(s, p).flatMap((f) => uncoveredWords(f.text, symbols)));
  const nodes = dg ? withSymbols(dg, symbols).nodes.filter((n) => n.style !== "code") : [];
  for (const n of nodes) if (!n.icon) words.add(plainText(n.label ?? n.id));
  if (words.size) d("L092", p, `記号のない語: ${[...words].join("、")}`, "特殊な単語なら define_symbols で記号を決める（同じ概念の別の書き方は、その記号の aliases に入れる）。説明文のようなノードは、概念の名前に短くする");
  if (s.type === "content" && !s.visual && !s.recall) {
    const said = new Set(textFields(s, p).flatMap((f) => findTerms(plainText(f.text), symbols).map((h) => h.symbol)));
    if (said.size) d("L092", p, `記号のある語（${[...said].map((x) => x.term).join("、")}）が、文字だけで出ている`, "図か visual.icons（icon: sym:<id>）で見せる。前に図で説明したものなら recall");
  }
  if (nodes.length >= L.diagram.colored && nodes.every((n) => ["box-gray", "plain"].includes(n.style) && !n.borderColor && !n.fillColor && !n.iconColor && symbolIdOf(n.icon) === undefined))
    d("L093", p, "図が色分けされていない", "役割ごとに色を分ける（記号の色、ノードの style、グループの color）");
  if (dg && dg.nodes.length >= L.diagram.stepped && (s.steps?.length ?? 0) < 2) d("L094", `${p}.steps`, `図のノードが ${dg.nodes.length} 個あるのに、一度に全部出る`, "話す順に steps の reveal で出す（線と行き先のノードを一緒に）。最後に注目する所を highlight する");
  (s.steps ?? []).forEach((st, i) => {
    const bullets = (st.reveal ?? []).filter((t) => t.startsWith("bullet:") && !st.highlight?.includes(t));
    if (bullets.length) d("L095", `${p}.steps[${i}]`, `箇条書きを順に出している（${bullets.join("、")}）`, "箇条書きは最初から全部出す（steps から外す）。特に目立たせたい 1 行だけ、同じコマで highlight もする");
    const shown = i > 0 ? (st.reveal ?? []).filter((t) => t.startsWith("node:")) : [];
    if (shown.length > L.diagram.perStep) d("L097", `${p}.steps[${i}]`, `1 コマでノードが ${shown.length} 個動く（${L.diagram.perStep} まで）`, "動いた所に視線が集まるので、今話す 1 か所だけを出す（線と行き先のノード）。コマを分ける");
    if ((st.highlight?.length ?? 0) > L.red.perStep) d("L096", `${p}.steps[${i}]`, `1 コマで ${st.highlight!.length} か所を赤くしている（${L.red.perStep} まで）`, "そのコマで見てほしい 1 か所に絞る");
  });
  const { steps: _, ...still } = s;
  const bars = s.type === "content" && s.visual && "chart" in s.visual ? s.visual.chart.items.flatMap((x, i) => (x.highlight ? [`visual.chart.items[${i}].highlight`] : [])) : [];
  const reds = [...usesOfColor(still, "red"), ...bars];
  if (reds.length > L.red.perSlide) d("L096", p, `赤が ${reds.length} か所（${L.red.perSlide} まで）: ${reds.join("、")}`, "赤は視線を集めたい 1 か所だけ。役割や概念の区別は purple・teal・gray・orange で");
  return out;
}

// ---- アウトラインとの対応（L050, L051） ----

function lintOutlineRefs(deck: Deck, o: Outline): Diagnostic[] {
  const out: Diagnostic[] = [];
  const idx = outlineIndex(o);
  let last = -1;
  let lastRef = "";
  deck.slides.forEach((s, i) => {
    const e = idx.get(s.outlineRef);
    if (!e) {
      out.push(diag("L050", s.id, `slides[${i}].outlineRef`, `outlineRef ${s.outlineRef} がアウトラインにない`, "talk.md の項目 ID（p.i0, c0.i1 など）を指定する"));
      return;
    }
    if (e.order < last) out.push(diag("L051", s.id, `slides[${i}].outlineRef`, `${s.outlineRef} が ${lastRef} より後ろにある（アウトラインの順と違う）`, "スライドの順をアウトラインの順に戻す"));
    else {
      last = e.order;
      lastRef = s.outlineRef;
    }
  });
  return out;
}
