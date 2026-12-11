// Deck → LayoutIR。各スライド型のレイアウトは純粋（入力が同じなら出力も同じ）。
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { layoutCode } from "../code/layout.js";
import { layoutDiagram, type IconResolver } from "../diagram/layout.js";
import { libraryIconResolver } from "../../icons/store.js";
import { diag, type Diagnostic } from "../lint/index.js";
import { Diagram, type BulletItem, type Deck, type Profile, type Slide } from "../schema/deck.js";
import { expandSteps, type StepState } from "../steps/expand.js";
import { symbolPng, symbolResolver } from "../../icons/symbol.js";
import { decorateLabels, iconOnly, recallSource, symbolIdOf, uniqueSymbols, withSymbols } from "../symbols/index.js";
import { chartEls } from "./chart.js";
import { fitContain, imageSize } from "./image-size.js";
import type { DeckIR, Element, SlideIR } from "./ir.js";
import { textLine } from "./text.js";
import * as T from "./tokens.js";

const C = T.color;

export type LayoutContext = {
  /** deck.yaml のあるディレクトリ。画像の相対パスの基準 */
  baseDir: string;
  profile?: Profile;
  /** profile.yaml のあるディレクトリ（avatar の基準） */
  profileDir?: string;
  /** アイコン ID と色 → PNG のパス。省略時は ~/.config/mzslide/icons/ の素材集 */
  icons?: IconResolver;
};

type Ctx = LayoutContext & { deck: Deck; page: number; diagnostics: LayoutDiagnostic[]; icons: IconResolver };

export type LayoutDiagnostic = Diagnostic;

export type LayoutResult = { ir: DeckIR; diagnostics: LayoutDiagnostic[] };

export async function layoutDeck(deck: Deck, lc: LayoutContext): Promise<LayoutResult> {
  const slides: SlideIR[] = [];
  const diagnostics: LayoutDiagnostic[] = [];
  let page = 0;
  const library = lc.icons ?? (await libraryIconResolver());
  const symbols = deck.symbols ?? [];
  const icons = symbolResolver(symbols, library);
  for (const s of deck.slides) {
    const states = expandSteps(s.steps);
    for (const [step, state] of states.entries()) {
      page++;
      const ctx: Ctx = { ...lc, deck, page, diagnostics, icons };
      const laid = await layoutSlide(s, ctx);
      const { background } = laid;
      const elements = uniqueSymbols(decorateLabels(laid.elements, symbols, (x, onDark) => symbolPng(x, library, onDark)));
      slides.push({
        id: states.length > 1 ? `${s.id}_${step}` : s.id,
        slideId: s.id,
        step,
        type: s.type,
        background,
        elements: applyStep(elements, state),
        ...(s.notes ? { notes: s.notes } : {}),
      });
    }
  }
  const images = Object.fromEntries(symbols.map((x) => [x.id, symbolPng(x, library)]).filter((x): x is [string, string] => !!x[1]));
  return { ir: { title: deck.meta.title, width: T.canvas.w, height: T.canvas.h, slides, ...(Object.keys(images).length ? { symbols: images } : {}) }, diagnostics };
}

async function layoutSlide(s: Slide, ctx: Ctx): Promise<{ background: string; elements: Element[] }> {
  const bg = C.bg;
  switch (s.type) {
    case "title":
      return { background: bg, elements: layoutTitle(ctx) };
    case "inverse":
      return { background: C[T.inverse.bg], elements: layoutInverse(s.id, s.lines) };
    case "section":
      return { background: C[T.inverse.bg], elements: layoutInverse(s.id, [s.text]) };
    case "agenda":
      return { background: bg, elements: [...header(s.id, "目次"), ...layoutAgenda(s.id, ctx.deck.meta.chapters, s.current), ...pageNum(s.id, ctx)] };
    case "profile":
      return { background: bg, elements: [...(await layoutProfile(s.id, ctx)), ...pageNum(s.id, ctx)] };
    case "content": {
      const els = [...header(s.id, s.title)];
      const b = layoutBody(s.id, s.lead, s.bullets ?? []);
      els.push(...b.elements);
      const { area, recall } = await withRecall(s, b.bottom, !!s.visual, ctx);
      if (s.visual) {
        if ("diagram" in s.visual) els.push(...(await diagramEls(s.id, s.visual.diagram, area, ctx)));
        else if ("code" in s.visual) els.push(...(await layoutCode(s.visual.code, area, `${s.id}_code`)));
        else if ("image" in s.visual) els.push(imageEl(`${s.id}_img`, resolve(ctx.baseDir, s.visual.image.src), area));
        else if ("icons" in s.visual) els.push(...(await diagramEls(s.id, iconsAsDiagram(s.visual.icons), area, ctx)));
        else if ("chart" in s.visual) els.push(...chartEls(`${s.id}_chart`, s.visual.chart, area));
        else if ("component" in s.visual) els.push(...componentEls(s.id, s.visual.component, area, ctx));
      }
      // 主役の後に置く（同じ記号が両方にあるとき、動いてつながるのは主役のほうになる）
      els.push(...recall);
      return { background: bg, elements: [...els, ...pageNum(s.id, ctx)] };
    }
    case "diagram": {
      const b = layoutBody(s.id, s.lead, s.bullets ?? []);
      const { area, recall } = await withRecall(s, b.bottom, true, ctx);
      const d = await diagramEls(s.id, s.diagram, area, ctx);
      return { background: bg, elements: [...header(s.id, s.title), ...b.elements, ...d, ...recall, ...pageNum(s.id, ctx)] };
    }
    case "code": {
      const b = layoutBody(s.id, s.lead, s.bullets ?? []);
      const { area, recall } = await withRecall(s, b.bottom, true, ctx);
      const c = await layoutCode(s.code, area, `${s.id}_code`);
      return { background: bg, elements: [...header(s.id, s.title), ...b.elements, ...c, ...recall, ...pageNum(s.id, ctx)] };
    }
    case "summary": {
      const b = layoutBody(s.id, undefined, s.bullets);
      const { recall } = await withRecall(s, b.bottom, false, ctx);
      return { background: bg, elements: [...header(s.id, s.title), ...b.elements, ...recall, ...pageNum(s.id, ctx)] };
    }
    case "promo": {
      const b = layoutBody(s.id, s.lead, s.bullets);
      const els = [...header(s.id, s.title), ...b.elements];
      let bottom = b.bottom;
      if (s.url) {
        const u = T.promo;
        bottom += T.visual.gap;
        els.push(textLine(`${s.id}_url`, s.url, { size: u.urlSize, color: u.urlColor }, { x: T.body.l1.textX, cy: bottom + u.lineBox / 2, w: T.body.right - T.body.l1.textX, lineBox: u.lineBox }));
        bottom += u.lineBox;
      }
      if (s.image) els.push(imageEl(`${s.id}_img`, resolve(ctx.baseDir, s.image.src), visualArea(bottom)));
      return { background: bg, elements: [...els, ...pageNum(s.id, ctx)] };
    }
    case "component": {
      const els = s.title ? header(s.id, s.title) : [];
      const area = s.title ? visualArea(T.body.top - T.visual.gap) : { x: 0, y: 0, w: T.canvas.w, h: T.canvas.h };
      return { background: bg, elements: [...els, ...componentEls(s.id, s.component, area, ctx), ...pageNum(s.id, ctx)] };
    }
    case "screenshot": {
      const b = T.screenshot.box;
      const P = T.screenshot.placeholder;
      const els: Element[] = s.image
        ? [imageEl(`${s.id}_img`, resolve(ctx.baseDir, s.image.src), b)]
        : [
            { kind: "shape", id: `${s.id}_ph`, shape: "rect", ...b, stroke: { color: C[P.color], width: P.stroke, dashed: true } },
            textLine(`${s.id}_phl`, s.caption ?? P.text, { size: P.size, color: P.color }, { x: b.x, cy: b.y + b.h / 2, w: b.w, lineBox: P.lineBox }, "center"),
          ];
      return { background: bg, elements: [...els, ...pageNum(s.id, ctx)] };
    }
  }
}

// ---- 共通部品 ----

function header(id: string, title: string): Element[] {
  const h = T.header;
  return [
    { kind: "shape", id: `${id}_mk`, shape: "rect", ...h.marker, fill: C.navy },
    textLine(`${id}_ttl`, title, { size: h.title.size, color: h.title.color }, { x: h.title.x, cy: h.title.cy, w: T.body.right - h.title.x, lineBox: h.title.h }),
  ];
}

function pageNum(id: string, ctx: Ctx): Element[] {
  const p = T.pageNumber;
  return [
    { kind: "shape", id: `${id}_pn`, shape: "rect", ...p.box, fill: C[p.fill] },
    {
      kind: "text",
      id: `${id}_pnt`,
      ...p.box,
      valign: "middle",
      singleLine: true,
      paragraphs: [{ align: "center", lineHeight: p.lineBox, runs: [{ text: String(ctx.page), font: "sans", size: p.size, color: C[p.color] }] }],
    },
  ];
}

/** リード文と箇条書き。返り値の bottom は最後の行ボックスの下端 */
export function layoutBody(id: string, lead: string | undefined, bullets: BulletItem[], dx = 0): { elements: Element[]; bottom: number } {
  const B = T.body;
  const els: Element[] = [];
  const block = `${id}_body`;
  const left = B.left + dx;
  let y = B.top;
  if (lead) {
    const t = textLine(`${id}_lead`, lead, { size: B.lead.size, color: B.lead.color }, { x: B.lead.x + dx, cy: y + B.lead.center, w: B.right - B.lead.x - dx, lineBox: B.lead.advance });
    els.push(t);
    y += B.lead.advance + B.lead.gapAfter;
  }
  const line = (lv: typeof B.l1 | typeof B.l2, level: 1 | 2, text: string, key: string) => {
    const cy = y + lv.center;
    const m = lv.marker;
    const target = `bullet:${key}`;
    const mid = `${id}_bm${key.replace(".", "_")}`;
    const mx = left + m.first - m.gap - m.size;
    els.push({ kind: "shape", id: mid, target, shape: m.shape, x: mx, y: cy + m.bottom - m.size, w: m.size, h: m.size, fill: C[m.color] });
    const t = textLine(`${id}_b${key.replace(".", "_")}`, text, { size: lv.size, color: lv.color }, { x: lv.textX + dx, cy, w: B.right - lv.textX - dx, lineBox: lv.advance }, "left", target);
    els.push(t);
    y += lv.advance;
  };
  bullets.forEach((b, i) => {
    if (typeof b === "string") line(B.l1, 1, b, String(i));
    else {
      line(B.l1, 1, b.text, String(i));
      (b.children ?? []).forEach((c, j) => line(B.l2, 2, c, `${i}.${j}`));
    }
  });
  return { elements: els, bottom: y };
}

function visualArea(bodyBottom: number): { x: number; y: number; w: number; h: number } {
  const v = T.visual;
  const y = bodyBottom + v.gap;
  return { x: v.left, y, w: v.right - v.left, h: v.bottom - y };
}

/**
 * 説明済みの図の再掲（SPEC §18）。主役（図・コードなど）があれば左に小さく置き、主役の領域を右に狭める。
 * 文字が小さくなりすぎるときは、記号のあるノードを記号だけにする
 */
async function withRecall(s: Slide, bodyBottom: number, hasMain: boolean, ctx: Ctx): Promise<{ area: ReturnType<typeof visualArea>; recall: Element[] }> {
  const area = visualArea(bodyBottom);
  const src = recallSource(ctx.deck, s);
  // 使えない指定（src.error）は lint L091 で知らせる
  if (!src || "error" in src || !("recall" in s) || !s.recall) return { area, recall: [] };
  const R = T.recall;
  const w = hasMain ? area.w * R.sideRatio : area.w * R.soloRatio;
  const box = { x: hasMain ? area.x : area.x + (area.w - w) / 2, y: area.y, w, h: Math.max(area.h, R.minH) };
  const main = hasMain ? { ...area, x: area.x + w + R.gap, w: area.w - w - R.gap } : area;
  const d = withSymbols(src.diagram, ctx.deck.symbols ?? []);
  // 自分の図がなければ元の図と同じ名前の要素にする（前のスライドの図が、動いて小さくなる）
  const prefix = `${s.id}_${hasMain ? "r" : "d"}`;
  let r = await layoutDiagram(d, box, prefix, ctx.icons);
  if (r.labelSize < T.diagram.minLabelSize) {
    const simple = iconOnly(d);
    r = await layoutDiagram(simple, box, prefix, ctx.icons);
    if (r.labelSize < T.diagram.minLabelSize && (simple.nodes.some((n) => n.label || !n.icon) || simple.groups.some((g) => g.label)))
      ctx.diagnostics.push(diag("L031", s.id, "recall", `再掲した図の文字が ${r.labelSize.toFixed(1)}pt まで縮小される（${T.diagram.minLabelSize}pt まで）`, "recall.keep で残すノードを絞るか、ノードに記号を付ける（記号だけの表示になる）"));
  }
  const focus = s.recall.focus;
  const dim = new Set(focus ? [...d.nodes.filter((n) => !focus.includes(n.id)).map((n) => `node:${n.id}`), ...d.edges.filter((e) => !focus.includes(e.from) || !focus.includes(e.to)).map((e) => `edge:${e.from}->${e.to}`)] : []);
  const els = applyStep(r.elements, { hidden: new Set(), highlight: new Set(), dim });
  // 主役の図とひと続きに見えないように、間に線を引く
  const x = box.x + w + R.gap / 2;
  if (hasMain) els.push({ kind: "line", id: `${s.id}_rdiv`, points: [{ x, y: box.y }, { x, y: box.y + box.h }], color: C[R.divider.color], width: R.divider.width });
  return { area: main, recall: els.map((e) => ({ ...e, target: "recall" })) };
}

async function diagramEls(id: string, d: Parameters<typeof layoutDiagram>[0], area: ReturnType<typeof visualArea>, ctx: Ctx) {
  const symbols = ctx.deck.symbols ?? [];
  const r = await layoutDiagram(withSymbols(d, symbols), area, `${id}_d`, ctx.icons);
  for (const icon of new Set(r.missingIcons)) {
    // 辞書にない記号は lint L090
    if (symbolIdOf(icon) !== undefined && !symbols.some((x) => x.id === symbolIdOf(icon))) continue;
    ctx.diagnostics.push(diag("L061", id, "diagram", `アイコン ${icon} が素材集にない`, "GUI の「足りないアイコンを取り込む」か mzslide icons fetch で取り込む。持ち込み素材は GUI のプロパティ → アイコン → 持ち込む。別のアイコンなら search_icons"));
  }
  if (r.labelSize < T.diagram.minLabelSize) {
    ctx.diagnostics.push(diag("L031", id, "diagram", `図の文字が ${r.labelSize.toFixed(1)}pt まで縮小される（${T.diagram.minLabelSize}pt まで）`, "図を分割するか、段階表示にする"));
  }
  return r.elements;
}

/** visual.icons は、アイコンを横に並べた図として描く */
function iconsAsDiagram(icons: { icon: string; label?: string; iconColor?: T.ColorName }[]): Diagram {
  return Diagram.parse({
    nodes: icons.map((ic, i) => ({ id: `i${i}`, icon: ic.icon, ...(ic.label ? { label: ic.label } : {}), ...(ic.iconColor ? { iconColor: ic.iconColor } : {}), style: "plain", position: { row: 0, col: i } })),
  });
}

/** 同梱の部品 */
export const builtinComponentsDir = fileURLToPath(new URL("../../render/html/components/", import.meta.url));

/** 部品のスクリプト: Deck の components/ → 同梱の順に探す */
export function componentSource(name: string, baseDir: string): string | undefined {
  // name はスキーマで [a-z0-9-] に限っているので、パスの外には出ない
  for (const dir of [path.join(baseDir, "components"), builtinComponentsDir]) {
    const f = path.join(dir, `${name}.js`);
    if (existsSync(f)) return f;
  }
  return undefined;
}

/** 部品は visual の枠いっぱいに置く。見つからなければ、画像未指定と同じ点線の枠に名前を出す */
function componentEls(id: string, c: { name: string; props: Record<string, string | number | boolean> }, area: { x: number; y: number; w: number; h: number }, ctx: Ctx): Element[] {
  const src = componentSource(c.name, ctx.baseDir);
  if (src) return [{ kind: "component", id: `${id}_comp`, name: c.name, props: c.props, src, ...area }];
  ctx.diagnostics.push(diag("L080", id, "component.name", `部品 ${c.name} が見つからない`, `${path.join(ctx.baseDir, "components", `${c.name}.js`)} を置くか、同梱の部品（${builtinComponentNames().join(", ")}）を使う`));
  const P = T.screenshot.placeholder;
  return [
    { kind: "shape", id: `${id}_comp`, shape: "rect", ...area, stroke: { color: C[P.color], width: P.stroke, dashed: true } },
    textLine(`${id}_compl`, `<${c.name}>`, { size: P.size, color: P.color }, { x: area.x, cy: area.y + area.h / 2, w: area.w, lineBox: P.lineBox }, "center"),
  ];
}

export function builtinComponentNames(): string[] {
  try {
    return readdirSync(builtinComponentsDir)
      .filter((f) => f.endsWith(".js"))
      .map((f) => f.slice(0, -3))
      .sort();
  } catch {
    return [];
  }
}

function resolve(base: string, src: string) {
  return src.startsWith("data:") || path.isAbsolute(src) ? src : path.resolve(base, src);
}

function imageEl(id: string, src: string, box: { x: number; y: number; w: number; h: number }): Element {
  let r = box;
  try {
    r = fitContain(imageSize(src), box);
  } catch {
    // 画像が読めない場合は枠いっぱい（HTML 側でプレースホルダ表示）
  }
  return { kind: "image", id, src, ...r };
}

// ---- 各型 ----

function layoutTitle(ctx: Ctx): Element[] {
  const t = T.title;
  const m = ctx.deck.meta;
  const w = t.right - t.x;
  const els: Element[] = [{ kind: "shape", id: "title_band", shape: "rect", ...t.band, fill: C.navy }];
  if (m.event) els.push(textLine("title_event", m.event, { size: t.event.size, color: t.event.color }, { x: t.x, cy: t.event.cy, w, lineBox: t.event.lineBox }));
  els.push(textLine("title_title", m.title, { size: t.title.size, color: t.title.color }, { x: t.x, cy: t.title.cy, w, lineBox: t.title.lineBox }));
  els.push(textLine("title_author", m.author, { size: t.author.size, color: t.author.color }, { x: t.x, cy: t.author.cy, w, lineBox: t.author.lineBox }));
  return els;
}

function layoutInverse(id: string, lines: string[]): Element[] {
  const v = T.inverse;
  return lines.map((l, i) =>
    textLine(
      `${id}_l${i}`,
      l,
      { size: v.size, color: v.color, emphasisColor: "white" },
      { x: v.margin, cy: v.centerY + (i - (lines.length - 1) / 2) * v.lineBox, w: T.canvas.w - v.margin * 2, lineBox: v.lineBox },
      "center",
      `line:${i + 1}`,
    ),
  );
}

function layoutAgenda(id: string, chapters: string[], current: number): Element[] {
  const a = T.agenda;
  const els: Element[] = [];
  chapters.forEach((ch, i) => {
    const cy = a.firstCy + i * a.pitch;
    const isCur = i + 1 === current;
    els.push({ kind: "shape", id: `${id}_bar${i}`, shape: "rect", x: a.bar.x - a.bar.w / 2, y: cy - a.bar.h / 2, w: a.bar.w, h: a.bar.h, fill: C[a.bar.color] });
    els.push(textLine(`${id}_num${i}`, String(i + 1), { size: a.num.size, color: a.num.color }, { x: a.num.right - a.numW, cy, w: a.numW, lineBox: a.item.lineBox }, "right"));
    els.push(
      textLine(
        `${id}_item${i}`,
        ch,
        { size: a.item.size, color: isCur ? a.item.currentColor : a.item.color, bold: isCur },
        { x: a.item.x, cy, w: T.body.right - a.item.x, lineBox: a.item.lineBox },
      ),
    );
  });
  return els;
}

async function layoutProfile(id: string, ctx: Ctx): Promise<Element[]> {
  const p = ctx.profile;
  const P = T.profile;
  if (!p) {
    ctx.diagnostics.push(diag("L001", id, "", "profile.yaml が見つからない", "~/.config/mzslide/profile.yaml を作るか、meta.profile で指定する"));
    return header(id, "(profile 未設定)");
  }
  const els: Element[] = [...header(id, p.name)];
  if (p.ruby) els.push(textLine(`${id}_ruby`, p.ruby, { size: P.ruby.size, color: P.ruby.color }, { x: P.ruby.x, cy: P.ruby.cy, w: P.ruby.w, lineBox: P.ruby.lineBox }, "center"));
  if (p.avatar) els.push(imageEl(`${id}_avatar`, resolve(ctx.profileDir ?? ctx.baseDir, p.avatar), P.avatar));
  els.push(...layoutBody(id, undefined, p.bullets, P.bulletsX).elements);
  if (p.qr) {
    const png = await QRCode.toBuffer(p.qr.url, { margin: P.qrMargin, width: 512, errorCorrectionLevel: "M" });
    els.push({ kind: "image", id: `${id}_qr`, src: `data:image/png;base64,${png.toString("base64")}`, x: P.qr.x, y: P.qr.y, w: P.qr.w, h: P.qr.w });
    els.push(textLine(`${id}_handle`, p.qr.label, { size: P.handle.size, color: P.handle.color }, { x: P.handle.x, cy: P.handle.cy, w: P.handle.w, lineBox: P.handle.lineBox }, "center"));
  }
  return els;
}

// ---- 段階表示の適用 ----

function applyStep(els: Element[], st: StepState): Element[] {
  const out: Element[] = [];
  for (const e of els) {
    if (e.target && isTargeted(e.target, st.hidden)) continue;
    if (e.kind === "group") {
      out.push({ ...e, children: applyStep(e.children, st) });
      continue;
    }
    const hl = e.target && isTargeted(e.target, st.highlight);
    const dim = e.target && isTargeted(e.target, st.dim);
    const c = hl ? C.red : dim ? C.gray : undefined;
    if (!c) {
      out.push(e);
      continue;
    }
    const pulse = hl ? { pulse: true } : {};
    if (e.kind === "line") out.push({ ...e, color: c, ...pulse });
    else if (e.kind === "shape") out.push(e.stroke ? { ...e, stroke: { ...e.stroke, color: c }, ...pulse } : { ...e, fill: c, ...pulse });
    else if (e.kind === "image") out.push(hl ? { ...e, ...pulse } : { ...e, opacity: T.diagram.dimOpacity });
    else if (e.kind === "text") out.push({ ...e, ...pulse, paragraphs: e.paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r, color: c })) })) });
    else out.push(e);
  }
  return out;
}

/** bullet:1 は bullet:1.0 などの子も対象にする */
function isTargeted(target: string, set: Set<string>): boolean {
  if (set.has(target)) return true;
  const m = target.match(/^bullet:(\d+)\.\d+$/);
  return !!m && set.has(`bullet:${m[1]}`);
}
