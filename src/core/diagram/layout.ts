// 図 DSL → LayoutIR（SPEC §8）。
// - すべてのノードに position {row, col} があればグリッドで置く（元資料の図はほぼこれ）。
// - なければ elkjs（layered）で配置する。
// - 線は「元の下辺中央 → 先の上辺中央」の直線。先の上辺中央が真上からの線で埋まっていれば、向かい合う側辺の中央に入れる。
import ELKModule from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api.js";
import type { Element, LineEl, ShapeEl, TextEl } from "../layout/ir.js";
import { estimateWidth } from "../layout/measure.js";
import { textLine } from "../layout/text.js";
import { color, diagram as T, type ColorName } from "../layout/tokens.js";
import type { Diagram } from "../schema/deck.js";

type Rect = { x: number; y: number; w: number; h: number };
type Placed = { id: string; rect: Rect; row: number; col: number };

export type DiagramResult = {
  elements: Element[];
  /** 収めるために掛けた倍率 */
  scale: number;
  /** 縮小後のノード文字サイズ（12pt 未満なら lint エラー L031） */
  labelSize: number;
  bounds: Rect;
};

// elkjs は CJS。NodeNext 下では default の型がずれるので、コンストラクタとして取り直す
type ElkCtor = new () => { layout(g: ElkNode): Promise<ElkNode> };
const ELK = ((ELKModule as unknown as { default?: ElkCtor }).default ?? ELKModule) as unknown as ElkCtor;
const elk = new ELK();

function nodeWidth(d: Diagram): number {
  // 元資料に合わせ、図の中のノード幅はそろえる
  const max = Math.max(...d.nodes.map((n) => estimateWidth(n.label ?? n.id, T.labelSize)));
  return Math.ceil(max + T.nodePadX * 2);
}

async function place(d: Diagram): Promise<Placed[]> {
  const w = nodeWidth(d);
  const h = T.nodeH;
  if (d.nodes.every((n) => n.position)) {
    return d.nodes.map((n) => {
      const { row, col } = n.position!;
      const [r, c] = d.direction === "right" ? [col, row] : [row, col];
      return {
        id: n.id,
        row: r,
        col: c,
        rect: { x: c * (w + T.nodeSpacing), y: r * (h + T.layerSpacing * 1), w, h },
      };
    });
  }
  const g = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": d.direction === "right" ? "RIGHT" : "DOWN",
      "elk.spacing.nodeNode": String(T.nodeSpacing),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(T.layerSpacing),
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.randomSeed": "1",
    },
    children: d.nodes.map((n) => ({ id: n.id, width: w, height: h })),
    edges: d.edges.map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  });
  return (g.children ?? []).map((c: ElkNode) => {
    const rect = { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? w, h: c.height ?? h };
    return {
      id: c.id,
      rect,
      row: Math.round(rect.y / (h + T.layerSpacing)),
      col: Math.round(rect.x / (w + T.nodeSpacing)),
    };
  });
}

function styleOf(style: string): { stroke?: ColorName; fill?: ColorName; textColor: ColorName; round: boolean } {
  if (style === "plain") return { textColor: T.labelColor, round: false };
  if (style === "dark") return { fill: "navy", textColor: "white", round: true };
  const [kind, c] = style.split("-") as ["box" | "fill", ColorName];
  if (!Object.hasOwn(color, c)) throw new Error(`未知の色トークン: ${c}`);
  return kind === "box" ? { stroke: c, textColor: T.labelColor, round: false } : { fill: c, textColor: "white", round: true };
}

export async function layoutDiagram(d: Diagram, area: Rect, idPrefix: string): Promise<DiagramResult> {
  const placed = await place(d);
  const byId = new Map(placed.map((p) => [p.id, p]));
  for (const e of d.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) throw new Error(`edge ${e.from}->${e.to} のノードが存在しない`);
  }

  // 縮小率を決めて、領域の中央・上端に寄せる
  const minX = Math.min(...placed.map((p) => p.rect.x));
  const minY = Math.min(...placed.map((p) => p.rect.y));
  const maxX = Math.max(...placed.map((p) => p.rect.x + p.rect.w));
  const maxY = Math.max(...placed.map((p) => p.rect.y + p.rect.h));
  const scale = Math.min(1, area.w / (maxX - minX), area.h / (maxY - minY));
  const ox = area.x + (area.w - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = area.y - minY * scale;
  const tr = (r: Rect): Rect => ({ x: ox + r.x * scale, y: oy + r.y * scale, w: r.w * scale, h: r.h * scale });
  const rects = new Map(placed.map((p) => [p.id, tr(p.rect)]));
  const labelSize = T.labelSize * scale;

  const elements: Element[] = [];

  // グループ（枠のみ）
  for (const g of d.groups) {
    const rs = g.children.map((c) => rects.get(c)).filter((r): r is Rect => !!r);
    if (!rs.length) continue;
    const pad = T.group.pad * scale;
    const x = Math.min(...rs.map((r) => r.x)) - pad;
    const y = Math.min(...rs.map((r) => r.y)) - pad - (g.label ? labelSize * T.lineBoxRatio : 0);
    const x2 = Math.max(...rs.map((r) => r.x + r.w)) + pad;
    const y2 = Math.max(...rs.map((r) => r.y + r.h)) + pad;
    elements.push({
      kind: "shape",
      id: `${idPrefix}_g_${g.id}`,
      target: `group:${g.id}`,
      shape: "rect",
      x,
      y,
      w: x2 - x,
      h: y2 - y,
      stroke: { color: color[T.edgeColor], width: T.group.stroke, dashed: g.style === "dashed" },
    });
    if (g.label) {
      elements.push(
        textLine(
          `${idPrefix}_gl_${g.id}`,
          g.label,
          { size: labelSize, color: "gray" },
          { x: x + T.group.labelInset, cy: y + (labelSize * T.lineBoxRatio) / 2, w: x2 - x - T.group.labelInset * 2, lineBox: labelSize * T.lineBoxRatio },
          "left",
          `group:${g.id}`,
        ),
      );
    }
  }

  // 線
  const topTaken = new Set<string>();
  const vertical = d.direction === "down";
  // 線の入り口: 同じ列（真上）からの線が上辺中央を取る
  const ordered = [...d.edges.entries()].sort(([, a], [, b]) => {
    const sa = byId.get(a.from)!.col === byId.get(a.to)!.col ? 0 : 1;
    const sb = byId.get(b.from)!.col === byId.get(b.to)!.col ? 0 : 1;
    return sa - sb;
  });
  const edgeEls: Element[] = [];
  for (const [i, e] of ordered) {
    const s = rects.get(e.from)!;
    const t = rects.get(e.to)!;
    const sameLane = vertical ? byId.get(e.from)!.col === byId.get(e.to)!.col : byId.get(e.from)!.row === byId.get(e.to)!.row;
    const p1 = vertical ? { x: s.x + s.w / 2, y: s.y + s.h } : { x: s.x + s.w, y: s.y + s.h / 2 };
    let p2: { x: number; y: number };
    // 実線は合流してよい（元資料の「新規/既存 → slated」）。点線は別経路なので、空いていなければ側辺から入れる
    if (sameLane || !e.dashed || !topTaken.has(e.to)) {
      p2 = vertical ? { x: t.x + t.w / 2, y: t.y } : { x: t.x, y: t.y + t.h / 2 };
    } else if (vertical) {
      p2 = { x: p1.x < t.x ? t.x : t.x + t.w, y: t.y + t.h / 2 };
    } else {
      p2 = { x: t.x + t.w / 2, y: p1.y < t.y ? t.y : t.y + t.h };
    }
    if (sameLane) topTaken.add(e.to);
    const target = `edge:${e.from}->${e.to}`;
    const line: LineEl = {
      kind: "line",
      id: `${idPrefix}_e${i}`,
      target,
      points: [p1, p2],
      color: color[e.color ?? T.edgeColor],
      width: T.edgeStroke,
      dashed: e.dashed,
      arrowEnd: true,
    };
    edgeEls.push(line);
    if (e.label) {
      const size = T.edgeLabelSize * scale;
      const lb = size * T.lineBoxRatio;
      const isStraight = Math.abs(p1.x - p2.x) < 1 || Math.abs(p1.y - p2.y) < 1;
      const w = estimateWidth(e.label, size) + size * T.labelBoxSlack;
      const lbl: TextEl = isStraight
        ? textLine(`${idPrefix}_el${i}`, e.label, { size, color: T.edgeLabelColor }, { x: p1.x + T.edgeLabelGap, cy: (p1.y + p2.y) / 2, w, lineBox: lb }, "left", target)
        : textLine(`${idPrefix}_el${i}`, e.label, { size, color: T.edgeLabelColor }, { x: p1.x - w / 2, cy: (p1.y + p2.y) / 2 + size * T.edgeLabelDrop, w, lineBox: lb }, "center", target);
      edgeEls.push(lbl);
    }
  }
  elements.push(...edgeEls);

  // ノード
  for (const n of d.nodes) {
    const r = rects.get(n.id)!;
    const st = styleOf(n.style);
    if (st.stroke || st.fill) {
      const shape: ShapeEl = {
        kind: "shape",
        id: `${idPrefix}_n_${n.id}`,
        target: `node:${n.id}`,
        shape: st.round ? "roundRect" : "rect",
        ...r,
        ...(st.fill ? { fill: color[st.fill] } : {}),
        ...(st.stroke ? { stroke: { color: color[st.stroke], width: T.boxStroke } } : {}),
      };
      elements.push(shape);
    }
    elements.push(
      textLine(
        `${idPrefix}_nl_${n.id}`,
        n.label ?? n.id,
        { size: labelSize, color: st.textColor, emphasisColor: st.textColor === "white" ? "white" : "navy" },
        // 枠より広い見えない箱にして、Slides 側で字幅が広くても折り返さないようにする
        { x: r.x - labelSize * T.labelBoxSlack, cy: r.y + r.h / 2, w: r.w + labelSize * T.labelBoxSlack * 2, lineBox: r.h },
        "center",
        `node:${n.id}`,
      ),
    );
  }

  const all = [...rects.values()];
  const bounds = {
    x: Math.min(...all.map((r) => r.x)),
    y: Math.min(...all.map((r) => r.y)),
    w: Math.max(...all.map((r) => r.x + r.w)) - Math.min(...all.map((r) => r.x)),
    h: Math.max(...all.map((r) => r.y + r.h)) - Math.min(...all.map((r) => r.y)),
  };
  return { elements, scale, labelSize, bounds };
}
