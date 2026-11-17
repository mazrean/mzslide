// プレビューの要素 → deck.yaml の項目（GUI のその場編集用）。要素 ID の命名（src/core/layout）から逆引きする。
import type { ColorName } from "../layout/tokens.js";
import type { BulletItem, Slide } from "../schema/deck.js";

export type FieldPath =
  | { kind: "title" }
  | { kind: "lead" }
  | { kind: "caption" }
  | { kind: "line"; i: number }
  | { kind: "bullet"; i: number; child?: number }
  | { kind: "node"; id: string }
  | { kind: "edge"; i: number }
  /** 図のグループの見出し */
  | { kind: "group"; id: string }
  /** 図の吹き出しの文字 */
  | { kind: "callout"; i: number }
  /** 図のノードのアイコン（visual.icons は i<k> のノードとして描く） */
  | { kind: "icon"; id: string };

/** 要素 ID（例: s06_lead、s06_b1_0、s14_d_nl_permanent）から、編集できる項目を返す */
export function fieldOf(slideId: string, elementId: string): FieldPath | undefined {
  if (!elementId.startsWith(`${slideId}_`)) return undefined;
  const r = elementId.slice(slideId.length + 1);
  let m: RegExpMatchArray | null;
  if (r === "ttl") return { kind: "title" };
  if (r === "lead") return { kind: "lead" };
  if (r === "phl") return { kind: "caption" };
  if ((m = r.match(/^l(\d+)$/))) return { kind: "line", i: Number(m[1]) };
  if ((m = r.match(/^b(\d+)(?:_(\d+))?$/))) return { kind: "bullet", i: Number(m[1]), ...(m[2] !== undefined ? { child: Number(m[2]) } : {}) };
  if ((m = r.match(/^d_nl_(.+)$/))) return { kind: "node", id: m[1]! };
  if ((m = r.match(/^d_el(\d+)$/))) return { kind: "edge", i: Number(m[1]) };
  if ((m = r.match(/^d_ni_(.+)$/))) return { kind: "icon", id: m[1]! };
  if ((m = r.match(/^d_gl_(.+)$/))) return { kind: "group", id: m[1]! };
  if ((m = r.match(/^d_ct(\d+)$/))) return { kind: "callout", i: Number(m[1]) };
  return undefined;
}

const bulletText = (b: BulletItem) => (typeof b === "string" ? b : b.text);

/** 図（diagram 型の diagram、content の visual.diagram） */
const diagramOf = (a: Record<string, any>) => a.diagram ?? a.visual?.diagram;
/** visual.icons の k 番目（描画では i<k> のノード） */
const iconItem = (a: Record<string, any>, id: string) => {
  const m = id.match(/^i(\d+)$/);
  return m && a.visual?.icons ? a.visual.icons[Number(m[1])] : undefined;
};
const nodeOf = (a: Record<string, any>, id: string) => diagramOf(a)?.nodes.find((n: { id: string }) => n.id === id);

export function getField(s: Slide, f: FieldPath): string | undefined {
  const a = s as Record<string, any>;
  switch (f.kind) {
    case "title":
    case "lead":
    case "caption":
      return a[f.kind];
    case "line":
      return a.lines?.[f.i];
    case "bullet": {
      const b: BulletItem | undefined = a.bullets?.[f.i];
      if (b === undefined) return undefined;
      if (f.child === undefined) return bulletText(b);
      return typeof b === "string" ? undefined : b.children?.[f.child];
    }
    case "node":
      return (iconItem(a, f.id) ?? nodeOf(a, f.id))?.label;
    case "edge":
      return diagramOf(a)?.edges[f.i]?.label;
    case "group":
      return diagramOf(a)?.groups?.find((g: { id: string }) => g.id === f.id)?.label;
    case "callout":
      return diagramOf(a)?.callouts?.[f.i]?.text;
    case "icon":
      return (iconItem(a, f.id) ?? nodeOf(a, f.id))?.icon;
  }
}

/** 項目を書き換えた新しいスライドを返す（元は変えない） */
export function setField<T extends Slide>(s: T, f: FieldPath, value: string): T {
  const a = structuredClone(s) as Record<string, any>;
  switch (f.kind) {
    case "title":
    case "lead":
    case "caption":
      a[f.kind] = value;
      break;
    case "line":
      a.lines[f.i] = value;
      break;
    case "bullet": {
      const b: BulletItem = a.bullets[f.i];
      if (f.child === undefined) a.bullets[f.i] = typeof b === "string" ? value : { ...b, text: value };
      else if (typeof b !== "string" && b.children) b.children[f.child] = value;
      break;
    }
    case "node": {
      const n = iconItem(a, f.id) ?? nodeOf(a, f.id);
      if (n) n.label = value;
      break;
    }
    case "edge":
      diagramOf(a).edges[f.i].label = value;
      break;
    case "group": {
      const g = diagramOf(a)?.groups?.find((x: { id: string }) => x.id === f.id);
      if (g) g.label = value;
      break;
    }
    case "callout":
      diagramOf(a).callouts[f.i].text = value;
      break;
    case "icon": {
      const n = iconItem(a, f.id) ?? nodeOf(a, f.id);
      if (n) n.icon = value;
      break;
    }
  }
  return a as T;
}

// ---- 図の要素の選択（GUI のプレビューで、クリックした要素の色・文字を変える） ----

export type DiagramKind = "nodes" | "edges" | "groups" | "callouts" | "icons";
export type DiagramItem = { kind: DiagramKind; index: number; name: string; /** 文字を編集する要素 ID（文字がなければ省略） */ textElementId?: string };

/** 要素ごとに変えられる色の項目と、GUI での名前 */
export const colorProps: Record<DiagramKind, [prop: string, name: string][]> = {
  nodes: [
    ["textColor", "文字"],
    ["borderColor", "枠"],
    ["fillColor", "塗り"],
    ["iconColor", "アイコン"],
  ],
  edges: [
    ["color", "線"],
    ["labelColor", "ラベル"],
  ],
  groups: [
    ["color", "枠"],
    ["labelColor", "見出し"],
  ],
  callouts: [
    ["color", "塗り"],
    ["textColor", "文字"],
  ],
  icons: [["iconColor", "アイコン"]],
};

type Item = Record<string, any>;

/** その要素に意味のある色の項目（ラベルのない線にラベル色は出さない、など） */
export function colorPropsOf(kind: DiagramKind, x: Item): [string, string][] {
  return colorProps[kind].filter(([p]) => {
    if (kind === "nodes" && p === "iconColor") return !!x.icon;
    if ((kind === "edges" || kind === "groups") && p === "labelColor") return !!x.label;
    if (kind === "nodes" && p === "textColor") return !!x.label || !x.icon;
    return true;
  });
}

function itemsOf(s: Slide, kind: DiagramKind): Item[] | undefined {
  const a = s as Record<string, any>;
  if (kind === "icons") return a.visual?.icons;
  return diagramOf(a)?.[kind];
}

export function diagramItemName(kind: DiagramKind, x: Item): string {
  if (kind === "edges") return `${x.from} → ${x.to}${x.label ? `（${x.label}）` : ""}`;
  if (kind === "callouts") return `吹き出し「${x.text}」`;
  return String(x.label || x.id || x.icon);
}

/** プレビューの要素 ID → 図の要素（ノード・線・グループ・吹き出し、visual.icons の項目） */
export function diagramItemOf(s: Slide, elementId: string): DiagramItem | undefined {
  const pre = `${s.id}_d_`;
  if (!elementId.startsWith(pre)) return undefined;
  const r = elementId.slice(pre.length);
  let m: RegExpMatchArray | null;
  const a = s as Record<string, any>;
  const make = (kind: DiagramKind, index: number, text?: string): DiagramItem | undefined => {
    const x = itemsOf(s, kind)?.[index];
    if (!x) return undefined;
    return { kind, index, name: diagramItemName(kind, x), ...(text ? { textElementId: `${pre}${text}` } : {}) };
  };
  if ((m = r.match(/^n[li]?_(.+)$/))) {
    const id = m[1]!;
    const k = id.match(/^i(\d+)$/);
    if (k && a.visual?.icons) return make("icons", Number(k[1]), `nl_${id}`);
    const nodes: Item[] = diagramOf(a)?.nodes ?? [];
    const i = nodes.findIndex((n) => n.id === id);
    return i < 0 ? undefined : make("nodes", i, nodes[i]!.label || !nodes[i]!.icon ? `nl_${id}` : undefined);
  }
  if ((m = r.match(/^el?(\d+)$/))) {
    const i = Number(m[1]);
    return make("edges", i, diagramOf(a)?.edges?.[i]?.label ? `el${i}` : undefined);
  }
  if ((m = r.match(/^gl?_(.+)$/))) {
    const groups: Item[] = diagramOf(a)?.groups ?? [];
    const i = groups.findIndex((g) => g.id === m![1]);
    return i < 0 ? undefined : make("groups", i, groups[i]!.label ? `gl_${m[1]}` : undefined);
  }
  if ((m = r.match(/^c[pbt](\d+)$/))) return make("callouts", Number(m[1]), `ct${m[1]}`);
  return undefined;
}

export function getColor(s: Slide, kind: DiagramKind, index: number, prop: string): ColorName | undefined {
  return itemsOf(s, kind)?.[index]?.[prop];
}

/** 図の要素の色を変えた新しいスライド（value が undefined なら指定を外して style の色に戻す） */
export function setColor<T extends Slide>(s: T, kind: DiagramKind, index: number, prop: string, value: ColorName | undefined): T {
  if (!colorProps[kind].some(([p]) => p === prop)) throw new Error(`${prop} は ${kind} の色の項目ではない`);
  const a = structuredClone(s) as T;
  const x = itemsOf(a, kind)?.[index];
  if (!x) throw new Error(`${kind}[${index}] がない`);
  if (value) x[prop] = value;
  else delete x[prop];
  return a;
}
