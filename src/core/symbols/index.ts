// 記号の辞書（SPEC §18）。概念（特殊な単語）1 つに記号を 1 つ決め、Deck のどこでも同じ記号を出す。
// - 図のノード: icon に "sym:<id>"。ラベルが辞書の語そのものなら、書かなくても記号が付く
// - 図の中のラベル: 辞書の語そのものなら、頭に小さな記号を付ける。文章には付けない
import type { Element } from "../layout/ir.js";
import { estimateWidth } from "../layout/measure.js";
import { color, symbol as T } from "../layout/tokens.js";
import type { ConceptSymbol, Deck, Diagram, Slide } from "../schema/deck.js";
import { plainText } from "../schema/inline.js";

const PREFIX = "sym:";
/** "sym:<id>" → id */
export const symbolIdOf = (icon: string | undefined): string | undefined => (icon?.startsWith(PREFIX) ? icon.slice(PREFIX.length) : undefined);
export const symbolIcon = (id: string) => `${PREFIX}${id}`;

/** 記号の色。赤と紺は概念に使わない（§18.4）ので、前に決めたものは灰にする */
export const symbolColor = (s: ConceptSymbol) => (s.color === "red" || s.color === "navy" ? "gray" : s.color);
/** 記号の色を枠線に使うときの色。緑は線にすると見づらいので、灰にする（絵だけが緑になる） */
const symbolLineColor = (s: ConceptSymbol) => (symbolColor(s) === "green" ? "gray" : symbolColor(s));

/** 指定された色（〜Color・color の値と、ノードの style。dark は紺）が c である所 */
export function usesOfColor(v: unknown, c: string, path = ""): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => usesOfColor(x, c, `${path}[${i}]`));
  if (!v || typeof v !== "object") return [];
  return Object.entries(v).flatMap(([k, x]) => {
    const p = path ? `${path}.${k}` : k;
    if (k === "props" || k === "variants" || k === "proposedSplit") return [];
    if (typeof x === "string") return (/color$/i.test(k) && x === c) || (k === "style" && (x.endsWith(`-${c}`) || (x === "dark" && c === "navy"))) ? [p] : [];
    return usesOfColor(x, c, p);
  });
}

export const termsOf = (s: ConceptSymbol) => [s.term, ...s.aliases];
const norm = (t: string) => t.trim().toLowerCase();

/** 語が辞書のどれかと（大文字小文字を除いて）同じなら、その記号 */
export function symbolFor(symbols: ConceptSymbol[], text: string): ConceptSymbol | undefined {
  const t = norm(plainText(text));
  return symbols.find((s) => termsOf(s).some((x) => norm(x) === t));
}

export type TermHit = { start: number; end: number; symbol: ConceptSymbol };

const word = /[A-Za-z0-9]/;

/** 文中の辞書の語。長い語を優先し、英数字の語は単語の途中では当てない（Go は Google に当たらない） */
export function findTerms(text: string, symbols: ConceptSymbol[]): TermHit[] {
  const terms = symbols.flatMap((s) => termsOf(s).map((t) => ({ t, s }))).sort((a, b) => b.t.length - a.t.length);
  const hits: TermHit[] = [];
  const lower = text.toLowerCase();
  for (let i = 0; i < text.length; ) {
    const m = terms.find(({ t }) => {
      if (!lower.startsWith(t.toLowerCase(), i)) return false;
      const end = i + t.length;
      return !(word.test(t[0]!) && word.test(text[i - 1] ?? "")) && !(word.test(t.at(-1)!) && word.test(text[end] ?? ""));
    });
    if (!m) {
      i++;
      continue;
    }
    hits.push({ start: i, end: i + m.t.length, symbol: m.s });
    i += m.t.length;
  }
  return hits;
}

/** スライドが持つ図 */
export function diagramOf(s: Slide): Diagram | undefined {
  if (s.type === "diagram") return s.diagram;
  if (s.type === "content" && s.visual && "diagram" in s.visual) return s.visual.diagram;
  return undefined;
}

/** 図のノードに辞書の記号と色を当てる。個別の指定（icon・borderColor・既定以外の style）は残す */
export function withSymbols(d: Diagram, symbols: ConceptSymbol[]): Diagram {
  if (!symbols.length) return d;
  const byId = new Map(symbols.map((s) => [s.id, s]));
  return {
    ...d,
    nodes: d.nodes.map((n) => {
      const id = symbolIdOf(n.icon);
      const s = id !== undefined ? byId.get(id) : n.icon || n.style === "code" ? undefined : symbolFor(symbols, n.label ?? n.id);
      if (!s) return n;
      return {
        ...n,
        icon: symbolIcon(s.id),
        // ラベルは語で補う。大きな記号だけで見せたい plain は、書かなければ付けない
        ...(n.label === undefined && n.style !== "plain" ? { label: s.term } : {}),
        ...(n.style === "box-gray" && !n.borderColor ? { borderColor: symbolLineColor(s) } : {}),
      };
    }),
  };
}

/** 記号を付ける図の中の短い文字（線のラベル・吹き出し・グループの見出し・グラフの項目） */
const figureLabel = /_(d_(el|ct)\d+|d_gl_.+|chart_l\d+)$/;

export type SymbolImage = (s: ConceptSymbol, onDark: boolean) => string | undefined;

/**
 * 図の中のラベルが、辞書の語そのものなら、頭に記号を付ける。入りきらなければ付けない。
 * 文章（見出し・リード文・箇条書きなど）には付けない（文の途中に絵があると目が滑る）
 */
export function decorateLabels(els: Element[], symbols: ConceptSymbol[], image: SymbolImage): Element[] {
  if (!symbols.length) return els;
  return els.map((e) => {
    const p = e.kind === "text" && figureLabel.test(e.id) ? e.paragraphs[0] : undefined;
    const r = p?.runs[0];
    if (e.kind !== "text" || !p || !r) return e;
    const s = symbolFor(symbols, p.runs.map((x) => x.text).join(""));
    const width = p.runs.reduce((n, x) => n + estimateWidth(x.text, x.size), r.size * (T.inlineLead + T.inlineSize + T.inlineGap));
    const src = s && width <= e.w ? image(s, r.color === color.white) : undefined;
    return src ? { ...e, paragraphs: [{ ...p, runs: [{ ...r, text: "", icon: src }, ...p.runs] }, ...e.paragraphs.slice(1)] } : e;
  });
}

/**
 * スライドをまたいで同じ記号が動いてつながるように、画像に記号の id を残す。
 * 同じ記号が 1 枚に 2 つ以上あるときは最初の 1 つだけ（段階表示で片方だけ隠れても、対応がずれないように）
 */
export function uniqueSymbols(els: Element[]): Element[] {
  const seen = new Set<string>();
  return els.map((e) => {
    if (e.kind !== "image" || !e.symbol) return e;
    if (!seen.has(e.symbol)) {
      seen.add(e.symbol);
      return e;
    }
    const { symbol: _, ...rest } = e;
    return rest;
  });
}

// ---- 図の再掲（recall） ----

/** recall の元の図。前にあるスライドの図だけ。使えなければ理由 */
export function recallSource(deck: Pick<Deck, "slides">, s: Slide): { diagram: Diagram } | { error: string } | undefined {
  const r = "recall" in s ? s.recall : undefined;
  if (!r) return undefined;
  const at = deck.slides.findIndex((x) => x.id === s.id);
  const i = deck.slides.findIndex((x) => x.id === r.from);
  if (i < 0) return { error: `再掲の元のスライド ${r.from} がない` };
  if (i >= at) return { error: `再掲の元のスライド ${r.from} が前にない（説明済みの図だけ再掲できる）` };
  const d = diagramOf(deck.slides[i]!);
  if (!d) return { error: `スライド ${r.from} に図がない` };
  for (const id of [...(r.keep ?? []), ...(r.focus ?? [])]) if (!d.nodes.some((n) => n.id === id)) return { error: `スライド ${r.from} の図にノード ${id} がない` };
  return { diagram: recallDiagram(d, r.keep) };
}

/** 再掲用に簡略化した図: 線のラベルと吹き出しを省き、keep があればそのノードだけにする */
export function recallDiagram(d: Diagram, keep?: string[]): Diagram {
  const has = new Set((keep?.length ? d.nodes.filter((n) => keep.includes(n.id)) : d.nodes).map((n) => n.id));
  const groups = d.groups.map((g) => ({ ...g, children: g.children.filter((c) => has.has(c)) })).filter((g) => g.children.length);
  const ends = new Set([...has, ...groups.map((g) => g.id)]);
  return {
    ...d,
    nodes: d.nodes.filter((n) => has.has(n.id)),
    edges: d.edges.filter((e) => ends.has(e.from) && ends.has(e.to)).map(({ label: _, ...e }) => e),
    groups,
    callouts: [],
  };
}

/** さらに簡略化: アイコン（記号）のあるノードは、アイコンだけにする */
export function iconOnly(d: Diagram): Diagram {
  return { ...d, nodes: d.nodes.map((n) => (n.icon ? (({ label: _, ...rest }) => ({ ...rest, style: "plain" }))(n) : n)) };
}
