// プレビューの要素 → deck.yaml の項目（GUI のその場編集用）。要素 ID の命名（src/core/layout）から逆引きする。
import type { BulletItem, Slide } from "../schema/deck.js";

export type FieldPath =
  | { kind: "title" }
  | { kind: "lead" }
  | { kind: "caption" }
  | { kind: "line"; i: number }
  | { kind: "bullet"; i: number; child?: number }
  | { kind: "node"; id: string }
  | { kind: "edge"; i: number }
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
      return nodeOf(a, f.id)?.label;
    case "edge":
      return diagramOf(a)?.edges[f.i]?.label;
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
      const n = nodeOf(a, f.id);
      if (n) n.label = value;
      break;
    }
    case "edge":
      diagramOf(a).edges[f.i].label = value;
      break;
    case "icon": {
      const n = iconItem(a, f.id) ?? nodeOf(a, f.id);
      if (n) n.icon = value;
      break;
    }
  }
  return a as T;
}
