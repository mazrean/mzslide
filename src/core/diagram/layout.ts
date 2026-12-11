// 図 DSL → LayoutIR（SPEC §8）。
// - すべてのノードに position {row, col}（0.5 刻み）があればグリッドで置く（元資料の図はほぼこれ）。なければ elkjs（layered）。
// - ノードの幅はそろえる（元資料に合わせる）。style: code のノードだけは自分の幅
// - 線: 同じ行なら横、同じ列なら縦。それ以外は向き（direction）に従う。elbow は縦→横→縦。往復の線は上下にずらす
// - kind: block の線は太い矢印の図形にする。線の端にはグループも指定できる
import ELKModule from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api.js";
import type { Element, LineEl, ShapeEl, TextEl } from "../layout/ir.js";
import { estimateWidth } from "../layout/measure.js";
import { textLine } from "../layout/text.js";
import { code as CT, color, diagram as T, type ColorName } from "../layout/tokens.js";
import type { Diagram } from "../schema/deck.js";
import { symbolIdOf } from "../symbols/index.js";

type Rect = { x: number; y: number; w: number; h: number };
type Placed = { id: string; rect: Rect; row: number; col: number };

/** アイコン ID と色（HEX）→ PNG のパス。素材集になければ undefined */
export type IconResolver = (id: string, hex: string) => string | undefined;

export type DiagramResult = {
  elements: Element[];
  /** 掛けた倍率（1 より大きければ拡大） */
  scale: number;
  /** 縮小後のノード文字サイズ（12pt 未満なら lint エラー L031） */
  labelSize: number;
  bounds: Rect;
  /** 素材集にないアイコン */
  missingIcons: string[];
};

// elkjs は CJS。NodeNext 下では default の型がずれるので、コンストラクタとして取り直す
type ElkCtor = new () => { layout(g: ElkNode): Promise<ElkNode> };
const ELK = ((ELKModule as unknown as { default?: ElkCtor }).default ?? ELKModule) as unknown as ElkCtor;
const elk = new ELK();

type Node = Diagram["nodes"][number];
const isIconPlain = (n: Node) => !!n.icon && n.style === "plain";
const plainIconH = () => T.icon.plainSize + (T.icon.plainLabelSize * T.lineBoxRatio + T.icon.plainLabelGap);

/** 等幅の字幅（Roboto Mono は 0.6em。全角は 2 字分） */
const monoWidth = (t: string, size: number) => [...t].reduce((n, ch) => n + (/[\u0000-ÿ]/.test(ch) ? 0.6 : 1.2), 0) * size;
const stripCode = (t: string) => t.replace(/^`|`$/g, "");

function nodeSize(d: Diagram): Map<string, { w: number; h: number }> {
  const iconW = T.nodeH * T.icon.inBox + T.icon.gap;
  const labelW = (n: Node) => (n.label ? estimateWidth(n.label, T.labelSize) : n.icon ? 0 : estimateWidth(n.id, T.labelSize));
  // 元資料に合わせ、図の中のノード幅はそろえる（code と、アイコンだけのノードは除く）
  const uniform = d.nodes.filter((n) => n.style !== "code" && !isIconPlain(n));
  const w = Math.ceil(Math.max(0, ...uniform.map((n) => labelW(n) + (n.icon ? iconW : 0))) + T.nodePadX * 2);
  const m = new Map<string, { w: number; h: number }>();
  for (const n of d.nodes) {
    if (n.style === "code") m.set(n.id, { w: Math.ceil(monoWidth(stripCode(n.label ?? n.id), T.labelSize) + T.nodePadX * 2), h: T.nodeH });
    else if (isIconPlain(n)) {
      const lw = n.label ? estimateWidth(n.label, T.icon.plainLabelSize) : 0;
      m.set(n.id, { w: Math.max(T.icon.plainSize, lw), h: n.label ? plainIconH() : T.icon.plainSize });
    } else m.set(n.id, { w, h: T.nodeH });
  }
  return m;
}

/** 横向きの線のラベルが収まる、ノード間の横の間隔（ラベルがノードに重ならないように） */
function labelGap(d: Diagram, horizontal: (e: Diagram["edges"][number]) => boolean): number {
  const ws = d.edges.filter((e) => e.label && horizontal(e)).map((e) => estimateWidth(e.label!, T.edgeLabelSize) + T.edgeLabelGap * T.labelGapMargin);
  return Math.max(0, ...ws);
}

async function place(d: Diagram): Promise<Placed[]> {
  const size = nodeSize(d);
  const cellW = Math.max(...[...size.values()].map((s) => s.w));
  if (d.nodes.every((n) => n.position)) {
    // 列の幅はそろったノード幅（code など広いノードは中央に置く）、行の高さは行ごとの最大
    const uniformW = Math.max(...d.nodes.filter((n) => n.style !== "code").map((n) => size.get(n.id)!.w), 0) || cellW;
    const rowOf = (id: string) => {
      const p = d.nodes.find((n) => n.id === id)?.position;
      return p ? (d.direction === "right" ? p.col : p.row) : undefined;
    };
    const colGap = Math.max(T.nodeSpacing, labelGap(d, (e) => rowOf(e.from) !== undefined && rowOf(e.from) === rowOf(e.to)));
    const pos = d.nodes.map((n) => {
      const { row, col } = n.position!;
      return { n, ...(d.direction === "right" ? { r: col, c: row } : { r: row, c: col }) };
    });
    const rows = [...new Set(pos.map((p) => p.r))].sort((a, b) => a - b);
    const rowH = new Map(rows.map((r) => [r, Math.max(...pos.filter((p) => p.r === r).map((p) => size.get(p.n.id)!.h))]));
    // グループの枠とラベルの分だけ、グループの始まる行の前・終わる行の後を空ける
    const extra = new Map<number, number>();
    for (const g of d.groups) {
      const rs = pos.filter((p) => g.children.includes(p.n.id)).map((p) => p.r);
      if (!rs.length) continue;
      const top = Math.min(...rs);
      const bottom = Math.max(...rs);
      const head = T.group.pad + (g.label ? T.labelSize * T.lineBoxRatio : 0);
      extra.set(top, Math.max(extra.get(top) ?? 0, head));
      const next = rows.find((r) => r > bottom);
      if (next !== undefined) extra.set(next, Math.max(extra.get(next) ?? 0, T.group.pad));
    }
    const rowY = new Map<number, number>();
    let y = 0;
    rows.forEach((r, i) => {
      if (i > 0) y += T.layerSpacing;
      y += extra.get(r) ?? 0;
      rowY.set(r, y);
      y += rowH.get(r)!;
    });
    return pos.map(({ n, r, c }) => {
      const s = size.get(n.id)!;
      const cx = c * (uniformW + colGap) + uniformW / 2;
      const cy = rowY.get(r)! + rowH.get(r)! / 2;
      return { id: n.id, row: r, col: c, rect: { x: cx - s.w / 2, y: cy - s.h / 2, w: s.w, h: s.h } };
    });
  }
  const g = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": d.direction === "right" ? "RIGHT" : "DOWN",
      "elk.spacing.nodeNode": String(T.nodeSpacing),
      // 右向きの図は層の間が横の間隔。線のラベルが入る幅を取る
      "elk.layered.spacing.nodeNodeBetweenLayers": String(d.direction === "right" ? Math.max(T.layerSpacing, labelGap(d, () => true)) : T.layerSpacing),
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.randomSeed": "1",
    },
    children: d.nodes.map((n) => ({ id: n.id, width: size.get(n.id)!.w, height: size.get(n.id)!.h })),
    edges: d.edges.filter((e) => size.has(e.from) && size.has(e.to)).map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  });
  const rects = (g.children ?? []).map((c: ElkNode) => {
    const s = size.get(c.id)!;
    return { id: c.id, rect: { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? s.w, h: c.height ?? s.h } };
  });
  // 中心がほぼ揃っているノードを、同じ行・同じ列とみなす（ノードの大きさはアイコンだけだと小さく、割り算では決められない）
  const row = lanes(rects.map((r) => center(r.rect).y));
  const col = lanes(rects.map((r) => center(r.rect).x));
  return rects.map((r, i) => ({ ...r, row: row[i]!, col: col[i]! }));
}

/** 近い値をまとめて、小さい順の番号にする */
function lanes(vs: number[]): number[] {
  const sorted = [...vs].sort((a, b) => a - b);
  let n = 0;
  const lane = new Map(sorted.map((v, i) => [v, i > 0 && v - sorted[i - 1]! > T.laneTolerance ? ++n : n]));
  return vs.map((v) => lane.get(v)!);
}

/** style に、ノードごとの色の指定（textColor・borderColor・fillColor）を重ねる */
function nodeStyle(n: Node): ReturnType<typeof styleOf> & { emphasis: ColorName } {
  const st = styleOf(n.style);
  const textColor = n.textColor ?? st.textColor;
  return {
    ...st,
    textColor,
    ...(n.borderColor ? { stroke: n.borderColor } : {}),
    ...(n.fillColor ? { fill: n.fillColor } : {}),
    // **強調** の色: 文字色を指定したらそれに合わせる。なければ白地の文字は navy、色地は白
    emphasis: n.textColor ?? (textColor === "white" ? "white" : "navy"),
  };
}

function styleOf(style: string): { stroke?: ColorName; fill?: ColorName; textColor: ColorName; round: boolean; strokeWidth?: number } {
  if (style === "plain") return { textColor: T.labelColor, round: false };
  if (style === "dark") return { fill: "navy", textColor: "white", round: true };
  if (style === "code") return { stroke: T.codeNode.stroke, strokeWidth: T.codeNode.strokeWidth, fill: "codeBg", textColor: "text", round: false };
  const [kind, c] = style.split("-") as ["box" | "fill", ColorName];
  if (!Object.hasOwn(color, c)) throw new Error(`未知の色トークン: ${c}`);
  return kind === "box" ? { stroke: c, textColor: T.labelColor, round: false } : { fill: c, textColor: "white", round: true };
}

const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export async function layoutDiagram(d: Diagram, area: Rect, idPrefix: string, icons: IconResolver = () => undefined): Promise<DiagramResult> {
  const placed = await place(d);
  const byId = new Map(placed.map((p) => [p.id, p]));
  const groupIds = new Set(d.groups.map((g) => g.id));
  for (const e of d.edges) {
    for (const end of [e.from, e.to]) if (!byId.has(end) && !groupIds.has(end)) throw new Error(`edge ${e.from}->${e.to} のノードが存在しない`);
  }

  // 倍率を決めて（図が小さければ拡大して縦も中央、収まらなければ縮小）、横は中央に置く（グループの枠も含めて収める）
  const groupBox = (rs: Rect[], label: boolean, s: number) => {
    const pad = T.group.pad * s;
    return {
      x: Math.min(...rs.map((r) => r.x)) - pad,
      y: Math.min(...rs.map((r) => r.y)) - pad - (label ? T.labelSize * s * T.lineBoxRatio : 0),
      x2: Math.max(...rs.map((r) => r.x + r.w)) + pad,
      y2: Math.max(...rs.map((r) => r.y + r.h)) + pad,
    };
  };
  const raw = placed.map((p) => p.rect);
  const ext = [...raw.map((r) => ({ x: r.x, y: r.y, x2: r.x + r.w, y2: r.y + r.h }))];
  for (const g of d.groups) {
    const rs = g.children.map((c) => byId.get(c)?.rect).filter((r): r is Rect => !!r);
    if (rs.length) ext.push(groupBox(rs, !!g.label, 1));
  }
  const calloutH = d.callouts.length ? T.callout.size * T.lineBoxRatio + T.callout.padY * 2 + T.callout.pointer + T.callout.gap : 0;
  const minX = Math.min(...ext.map((r) => r.x));
  const minY = Math.min(...ext.map((r) => r.y));
  const maxX = Math.max(...ext.map((r) => r.x2));
  const maxY = Math.max(...ext.map((r) => r.y2)) + calloutH;
  const sparse = (maxY - minY) < area.h * T.sparse;
  const scale = Math.min(sparse ? T.maxGrow : 1, area.w / (maxX - minX), area.h / (maxY - minY));
  const ox = area.x + (area.w - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = (sparse ? area.y + (area.h - (maxY - minY) * scale) / 2 : area.y) - minY * scale;
  const tr = (r: Rect): Rect => ({ x: ox + r.x * scale, y: oy + r.y * scale, w: r.w * scale, h: r.h * scale });
  const rects = new Map(placed.map((p) => [p.id, tr(p.rect)]));
  const labelSize = T.labelSize * scale;
  const missingIcons: string[] = [];

  const elements: Element[] = [];

  // グループ（枠のみ）。線の端にもなる
  for (const g of d.groups) {
    const rs = g.children.map((c) => rects.get(c)).filter((r): r is Rect => !!r);
    if (!rs.length) continue;
    const b = groupBox(rs, !!g.label, scale);
    rects.set(g.id, { x: b.x, y: b.y, w: b.x2 - b.x, h: b.y2 - b.y });
    elements.push({
      kind: "shape",
      id: `${idPrefix}_g_${g.id}`,
      target: `group:${g.id}`,
      shape: "rect",
      x: b.x,
      y: b.y,
      w: b.x2 - b.x,
      h: b.y2 - b.y,
      stroke: { color: color[g.color ?? T.edgeColor], width: T.group.stroke, dashed: g.style === "dashed" },
    });
    if (g.label) {
      elements.push(
        textLine(
          `${idPrefix}_gl_${g.id}`,
          g.label,
          { size: labelSize, color: g.labelColor ?? T.group.labelColor },
          { x: b.x + T.group.labelInset, cy: b.y + T.group.pad * scale * T.groupLabelDrop + (labelSize * T.lineBoxRatio) / 2, w: b.x2 - b.x - T.group.labelInset * 2, lineBox: labelSize * T.lineBoxRatio },
          "left",
          `group:${g.id}`,
        ),
      );
    }
  }

  // 線
  const lane = (id: string) => byId.get(id) ?? { row: Number.NaN, col: Number.NaN };
  const topTaken = new Set<string>();
  const vertical = d.direction === "down";
  // 線の入り口: 同じ列（真上）からの線が上辺中央を取る
  const ordered = [...d.edges.entries()].sort(([, a], [, b]) => {
    const sa = lane(a.from).col === lane(a.to).col ? 0 : 1;
    const sb = lane(b.from).col === lane(b.to).col ? 0 : 1;
    return sa - sb;
  });
  const pairKey = (a: string, b: string) => [a, b].sort().join("\u0000");
  const pairs = new Map<string, number>();
  for (const e of d.edges) pairs.set(pairKey(e.from, e.to), (pairs.get(pairKey(e.from, e.to)) ?? 0) + 1);
  const edgeEls: Element[] = [];
  const gridPlaced = d.nodes.every((n) => n.position);
  for (const [i, e0] of ordered) {
    const e = { ...e0, route: e0.route ?? (gridPlaced ? "straight" : "elbow") };
    const s = rects.get(e.from)!;
    const t = rects.get(e.to)!;
    const target = `edge:${e.from}->${e.to}`;
    const cs = center(s);
    const ct = center(t);

    if (e.kind === "block") {
      // 太い矢印の図形。縦（下向き）か横（右向き）
      const down = Math.abs(ct.y - cs.y) >= Math.abs(ct.x - cs.x);
      const gap = T.block.gap * scale;
      if (down) {
        const y1 = Math.min(s.y + s.h, t.y + t.h) === s.y + s.h ? s.y + s.h + gap : t.y + t.h + gap;
        const y2 = (cs.y < ct.y ? t.y : s.y) - gap;
        const w = Math.min(T.block.maxW * scale, Math.min(s.w, t.w) * T.block.widthRatio);
        const h = Math.max(T.block.minH * scale, y2 - y1);
        edgeEls.push({ kind: "shape", id: `${idPrefix}_e${i}`, target, shape: "downArrow", x: (cs.x + ct.x) / 2 - w / 2, y: y1, w, h, fill: color[e.color ?? T.block.color] });
      } else {
        const x1 = (cs.x < ct.x ? s.x + s.w : t.x + t.w) + gap;
        const x2 = (cs.x < ct.x ? t.x : s.x) - gap;
        const h = Math.min(s.h, t.h) * T.block.rightHRatio;
        edgeEls.push({ kind: "shape", id: `${idPrefix}_e${i}`, target, shape: "rightArrow", x: x1, y: (cs.y + ct.y) / 2 - h / 2, w: Math.max(T.block.minH * scale, x2 - x1), h, fill: color[e.color ?? T.block.color] });
      }
      continue;
    }

    const sameRow = lane(e.from).row === lane(e.to).row;
    const sameCol = lane(e.from).col === lane(e.to).col;
    // 往復の線（a→b と b→a）は上下（左右）にずらす。左向き・上向きの線を先（上・左）にする
    const twoWay = (pairs.get(pairKey(e.from, e.to)) ?? 0) > 1;
    let points: { x: number; y: number }[];
    let labelSide: "above" | "below" | "right" = "above";
    if (sameRow && !sameCol) {
      const off = twoWay ? (cs.x > ct.x ? -1 : 1) * Math.min(s.h, t.h) * T.parallelOffset : 0;
      const y = (cs.y + ct.y) / 2 + off;
      const x1 = cs.x < ct.x ? s.x + s.w : s.x;
      const x2 = cs.x < ct.x ? t.x : t.x + t.w;
      points = [
        { x: x1, y },
        { x: x2, y },
      ];
      labelSide = twoWay && off > 0 ? "below" : "above";
    } else if (vertical || sameCol) {
      const p1 = { x: s.x + s.w / 2, y: cs.y < ct.y ? s.y + s.h : s.y };
      let p2: { x: number; y: number };
      // 実線は合流してよい（元資料の「新規/既存 → slated」）。点線は別経路なので、空いていなければ側辺から入れる
      if (sameCol || !e.dashed || !topTaken.has(e.to) || e.route === "elbow") p2 = { x: t.x + t.w / 2, y: cs.y < ct.y ? t.y : t.y + t.h };
      else p2 = { x: p1.x < t.x ? t.x : t.x + t.w, y: t.y + t.h / 2 };
      if (sameCol) topTaken.add(e.to);
      if (e.route === "elbow" && Math.abs(p1.x - p2.x) > 0.5) {
        const my = (p1.y + p2.y) / 2;
        points = [p1, { x: p1.x, y: my }, { x: p2.x, y: my }, p2];
      } else points = [p1, p2];
      labelSide = "right";
    } else {
      const p1 = { x: s.x + s.w, y: s.y + s.h / 2 };
      const p2 = { x: t.x, y: t.y + t.h / 2 };
      if (e.route === "elbow" && Math.abs(p1.y - p2.y) > 0.5) {
        const mx = (p1.x + p2.x) / 2;
        points = [p1, { x: mx, y: p1.y }, { x: mx, y: p2.y }, p2];
      } else points = [p1, p2];
    }
    const line: LineEl = {
      kind: "line",
      id: `${idPrefix}_e${i}`,
      target,
      points,
      color: color[e.color ?? T.edgeColor],
      width: T.edgeStroke,
      ...(e.dashed ? { dashed: true } : {}),
      ...(e.arrow ? { arrowEnd: true } : {}),
    };
    edgeEls.push(line);
    if (e.label) edgeEls.push(edgeLabel(`${idPrefix}_el${i}`, e.label, points, labelSide, scale, target, e.labelColor));
  }
  elements.push(...edgeEls);

  // ノード
  for (const n of d.nodes) {
    const r = rects.get(n.id)!;
    const st = nodeStyle(n);
    if (isIconPlain(n)) {
      // アイコンを上、ラベルを下に
      const size = T.icon.plainSize * scale;
      const src = icons(n.icon!, color[n.iconColor ?? T.labelColor]);
      if (!src) missingIcons.push(n.icon!);
      elements.push(iconEl(`${idPrefix}_ni_${n.id}`, src, { x: r.x + r.w / 2 - size / 2, y: r.y, w: size, h: size }, `node:${n.id}`, n.icon));
      if (n.label) {
        // 記号のノードは、図を縮めてもラベルを小さくしない（記号のない図の見た目は変えない）
        const ls = T.icon.plainLabelSize * (symbolIdOf(n.icon) !== undefined ? Math.max(scale, 1) : scale);
        elements.push(
          textLine(`${idPrefix}_nl_${n.id}`, n.label, { size: ls, color: st.textColor }, { x: r.x - ls * T.labelBoxSlack, cy: r.y + size + T.icon.plainLabelGap * scale + (ls * T.lineBoxRatio) / 2, w: r.w + ls * T.labelBoxSlack * 2, lineBox: ls * T.lineBoxRatio }, "center", `node:${n.id}`),
        );
      }
      continue;
    }
    if (st.stroke || st.fill) {
      const shape: ShapeEl = {
        kind: "shape",
        id: `${idPrefix}_n_${n.id}`,
        target: `node:${n.id}`,
        shape: st.round ? "roundRect" : "rect",
        ...r,
        ...(st.fill ? { fill: color[st.fill] } : {}),
        ...(st.stroke ? { stroke: { color: color[st.stroke], width: st.strokeWidth ?? T.boxStroke } } : {}),
      };
      elements.push(shape);
    }
    let textBox = { x: r.x, w: r.w };
    if (n.icon) {
      // アイコンを文字の左に（アイコン + 文字のかたまりを中央に）
      const is = T.nodeH * T.icon.inBox * scale;
      const gap = T.icon.gap * scale;
      const lw = n.label ? estimateWidth(n.label, labelSize) : 0;
      const x0 = r.x + (r.w - (is + gap + lw)) / 2;
      const src = icons(n.icon, color[n.iconColor ?? st.textColor]);
      if (!src) missingIcons.push(n.icon);
      elements.push(iconEl(`${idPrefix}_ni_${n.id}`, src, { x: x0, y: r.y + (r.h - is) / 2, w: is, h: is }, `node:${n.id}`, n.icon));
      textBox = { x: x0 + is + gap, w: lw };
    }
    if (n.label || !n.icon) {
      const label = n.style === "code" && !(n.label ?? "").startsWith("`") ? `\`${n.label ?? n.id}\`` : (n.label ?? n.id);
      const slack = labelSize * T.labelBoxSlack;
      elements.push(
        textLine(
          `${idPrefix}_nl_${n.id}`,
          label,
          { size: labelSize, color: st.textColor, emphasisColor: st.emphasis },
          // 枠より広い見えない箱にして、Slides 側で字幅が広くても折り返さないようにする
          // 等幅の字は行の高さが大きいので、code の箱は枠より高くする（はみ出し検出の誤検知を避ける）
          n.icon ? { x: textBox.x, cy: r.y + r.h / 2, w: textBox.w + slack, lineBox: r.h } : { x: r.x - slack, cy: r.y + r.h / 2, w: r.w + slack * 2, lineBox: n.style === "code" ? Math.max(r.h, labelSize * T.codeNode.lineBoxRatio) : r.h },
          n.icon ? "left" : "center",
          `node:${n.id}`,
        ),
      );
    }
  }

  // 吹き出し（対象の下。上向きの三角で指す）
  d.callouts.forEach((c, i) => {
    const t = rects.get(c.target);
    if (!t) return;
    const size = T.callout.size * scale;
    const lb = size * T.lineBoxRatio;
    const w = estimateWidth(c.text, size) + T.callout.padX * 2 * scale;
    const h = lb + T.callout.padY * 2 * scale;
    const p = T.callout.pointer * scale;
    const cx = Math.min(Math.max(t.x + t.w / 2, area.x + w / 2), area.x + area.w - w / 2);
    const y = t.y + t.h + T.callout.gap * scale + p;
    const target = `callout:${i}`;
    const fill = color[c.color ?? T.callout.fill];
    const tc = c.textColor ?? T.callout.color;
    elements.push({ kind: "shape", id: `${idPrefix}_cp${i}`, target, shape: "triangle", x: t.x + t.w / 2 - p, y: y - p, w: p * 2, h: p + 0.5, fill });
    elements.push({ kind: "shape", id: `${idPrefix}_cb${i}`, target, shape: "rect", x: cx - w / 2, y, w, h, fill });
    elements.push(textLine(`${idPrefix}_ct${i}`, c.text, { size, color: tc, emphasisColor: tc }, { x: cx - w / 2, cy: y + h / 2, w, lineBox: lb }, "center", target));
  });

  const all = [...rects.values()];
  const bounds = {
    x: Math.min(...all.map((r) => r.x)),
    y: Math.min(...all.map((r) => r.y)),
    w: Math.max(...all.map((r) => r.x + r.w)) - Math.min(...all.map((r) => r.x)),
    h: Math.max(...all.map((r) => r.y + r.h)) - Math.min(...all.map((r) => r.y)),
  };
  return { elements, scale, labelSize, bounds, missingIcons };
}

function iconEl(id: string, src: string | undefined, box: Rect, target: string, icon?: string): Element {
  const symbol = symbolIdOf(icon);
  if (src) return { kind: "image", id, target, src, ...box, ...(symbol ? { symbol } : {}) };
  // 素材集にない: 灰色の枠（lint L060 で知らせる）
  return { kind: "shape", id, target, shape: "rect", ...box, stroke: { color: color[T.missingIcon.color], width: T.missingIcon.width, dashed: true } };
}

/** 線のラベル。横の線は上（往復の下側の線は下）、縦の線は右、斜めの線は元の真下 */
function edgeLabel(id: string, text: string, pts: { x: number; y: number }[], side: "above" | "below" | "right", scale: number, target: string, labelColor?: ColorName): TextEl {
  const size = T.edgeLabelSize * scale;
  const lb = size * T.lineBoxRatio;
  const w = estimateWidth(text, size) + size * T.labelBoxSlack;
  const p1 = pts[0]!;
  const p2 = pts[pts.length - 1]!;
  // elbow は真ん中の区間に付ける
  const [a, b] = pts.length === 4 ? [pts[1]!, pts[2]!] : [p1, p2];
  const horizontal = Math.abs(a.y - b.y) < 0.5;
  const vertical = Math.abs(a.x - b.x) < 0.5;
  const st = { size, color: labelColor ?? T.edgeLabelColor };
  if (horizontal) {
    const cy = a.y + (side === "below" ? lb / 2 + 1 : -lb / 2 - 1);
    return textLine(id, text, st, { x: (a.x + b.x) / 2 - w / 2, cy, w, lineBox: lb }, "center", target);
  }
  if (vertical) return textLine(id, text, st, { x: a.x + T.edgeLabelGap, cy: (a.y + b.y) / 2, w, lineBox: lb }, "left", target);
  // 斜めの線: 元の真下（中点の高さ）。元資料の「Proposal accept 必須」の位置
  return textLine(id, text, st, { x: p1.x - w / 2, cy: (p1.y + p2.y) / 2 + size * T.edgeLabelDrop, w, lineBox: lb }, "center", target);
}
