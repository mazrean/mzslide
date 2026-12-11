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
import { estimateWidth } from "./measure.js";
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

type Ctx = LayoutContext & { deck: Deck; page: number; diagnostics: LayoutDiagnostic[]; icons: IconResolver; qr?: Qr };

/** 右下に QR を置くスライド（内容を伝えるもの）。タイトル・目次・章扉・反転には置かない */
const qrTypes = new Set<Slide["type"]>(["content", "diagram", "code", "screenshot", "component", "summary", "promo"]);

export type LayoutDiagnostic = Diagnostic;

export type LayoutResult = { ir: DeckIR; diagnostics: LayoutDiagnostic[] };

export async function layoutDeck(deck: Deck, lc: LayoutContext): Promise<LayoutResult> {
  const slides: SlideIR[] = [];
  const diagnostics: LayoutDiagnostic[] = [];
  let page = 0;
  const library = lc.icons ?? (await libraryIconResolver());
  const symbols = deck.symbols ?? [];
  const icons = symbolResolver(symbols, library);
  const qr = await makeQr(lc.profile);
  for (const s of deck.slides) {
    const states = expandSteps(s.steps);
    for (const [step, state] of states.entries()) {
      page++;
      const ctx: Ctx = { ...lc, deck, page, diagnostics, icons, ...(qr ? { qr } : {}) };
      const laid = await layoutSlide(s, ctx);
      const { background } = laid;
      if (qr && qrTypes.has(s.type)) laid.elements.push(...cornerQr(s.id, qr));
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
      return { background: bg, elements: [...(await layoutProfile(s.id, s.bullets ?? [], ctx)), ...pageNum(s.id, ctx)] };
    case "content": {
      const els = [...header(s.id, s.title)];
      const b = layoutBody(s.id, s.lead, s.bullets ?? [], { avoid: keepOut(ctx) });
      els.push(...b.elements);
      const { area, recall } = await withRecall(s, b.bottom, !!s.visual, ctx);
      if (s.visual) {
        if ("diagram" in s.visual) els.push(...(await diagramEls(s.id, s.visual.diagram, area, ctx)));
        else if ("code" in s.visual) els.push(...(await layoutCode(s.visual.code, area, `${s.id}_code`)));
        else if ("image" in s.visual) els.push(imageEl(`${s.id}_img`, resolve(ctx.baseDir, s.visual.image.src), area));
        else if ("images" in s.visual) els.push(...imageRow(`${s.id}_img`, s.visual.images.map((x) => resolve(ctx.baseDir, x.src)), area));
        else if ("icons" in s.visual) els.push(...(await diagramEls(s.id, iconsAsDiagram(s.visual.icons), area, ctx)));
        else if ("chart" in s.visual) els.push(...chartEls(`${s.id}_chart`, s.visual.chart, area));
        else if ("component" in s.visual) els.push(...componentEls(s.id, s.visual.component, area, ctx));
      }
      // 主役の後に置く（同じ記号が両方にあるとき、動いてつながるのは主役のほうになる）
      els.push(...recall);
      return { background: bg, elements: [...els, ...pageNum(s.id, ctx)] };
    }
    case "diagram": {
      const b = layoutBody(s.id, s.lead, s.bullets ?? [], { avoid: keepOut(ctx) });
      const { area, recall } = await withRecall(s, b.bottom, true, ctx);
      const d = await diagramEls(s.id, s.diagram, area, ctx);
      return { background: bg, elements: [...header(s.id, s.title), ...b.elements, ...d, ...recall, ...pageNum(s.id, ctx)] };
    }
    case "code": {
      const b = layoutBody(s.id, s.lead, s.bullets ?? [], { avoid: keepOut(ctx) });
      const { area, recall } = await withRecall(s, b.bottom, true, ctx);
      const c = await layoutCode(s.code, area, `${s.id}_code`);
      return { background: bg, elements: [...header(s.id, s.title), ...b.elements, ...c, ...recall, ...pageNum(s.id, ctx)] };
    }
    case "summary": {
      const b = layoutBody(s.id, undefined, s.bullets, { avoid: keepOut(ctx) });
      const { recall } = await withRecall(s, b.bottom, false, ctx);
      return { background: bg, elements: [...header(s.id, s.title), ...b.elements, ...recall, ...pageNum(s.id, ctx)] };
    }
    case "promo": {
      const b = layoutBody(s.id, s.lead, s.bullets, { avoid: keepOut(ctx) });
      const els = [...header(s.id, s.title), ...b.elements];
      let bottom = b.bottom;
      if (s.url) {
        const u = T.promo;
        bottom += T.visual.gap;
        els.push(textLine(`${s.id}_url`, s.url, { size: u.urlSize, color: u.urlColor }, { x: T.body.l1.textX, cy: bottom + u.lineBox / 2, w: T.body.right - T.body.l1.textX, lineBox: u.lineBox }));
        bottom += u.lineBox;
      }
      if (s.image) els.push(imageEl(`${s.id}_img`, resolve(ctx.baseDir, s.image.src), visualArea(bottom, ctx)));
      return { background: bg, elements: [...els, ...pageNum(s.id, ctx)] };
    }
    case "component": {
      const els = s.title ? header(s.id, s.title) : [];
      const area = s.title ? visualArea(T.body.top - T.visual.gap, ctx) : fullArea(ctx);
      return { background: bg, elements: [...els, ...componentEls(s.id, s.component, area, ctx), ...pageNum(s.id, ctx)] };
    }
    case "screenshot": {
      const k = keepOut(ctx);
      // 画像は右下の QR の左に収める
      const B = T.screenshot.box;
      const b = k ? { ...B, w: k.left - B.x } : B;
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

/** 右下の QR のために空ける場所（左端と上端） */
type KeepOut = { left: number; top: number };

function keepOut(ctx: Ctx): KeepOut | undefined {
  const c = T.qr.corner;
  return ctx.qr ? { left: c.x - T.qr.gap, top: c.y - T.qr.gap } : undefined;
}

/** 見出しのない部品の枠。右下に QR があれば、その左まで */
function fullArea(ctx: Ctx) {
  return { x: 0, y: 0, w: keepOut(ctx)?.left ?? T.canvas.w, h: T.canvas.h };
}

function header(id: string, title: string): Element[] {
  const h = T.header;
  return [
    { kind: "shape", id: `${id}_mk`, shape: "rect", ...h.marker, fill: C.navy },
    textLine(`${id}_ttl`, title, { size: h.title.size, color: h.title.color }, { x: h.title.x, cy: h.title.cy, w: T.body.right - h.title.x, lineBox: h.title.h }),
  ];
}

function pageNum(id: string, ctx: Ctx): Element[] {
  const p = T.pageNumber;
  const box = ctx.qr ? { ...p.box, x: T.qr.pageNumberX } : p.box;
  return [
    { kind: "shape", id: `${id}_pn`, shape: "rect", ...box, fill: C[p.fill] },
    {
      kind: "text",
      id: `${id}_pnt`,
      ...box,
      valign: "middle",
      singleLine: true,
      paragraphs: [{ align: "center", lineHeight: p.lineBox, runs: [{ text: String(ctx.page), font: "sans", size: p.size, color: C[p.color] }] }],
    },
  ];
}

/**
 * リード文と箇条書き。返り値の bottom は最後の行ボックスの下端。
 * avoid（右下の QR）の横の行は、QR の手前まで（届いたら L020 で分かる）
 */
export function layoutBody(id: string, lead: string | undefined, bullets: BulletItem[], opt: { dx?: number; top?: number; avoid?: KeepOut } = {}): { elements: Element[]; bottom: number } {
  const B = T.body;
  const els: Element[] = [];
  const block = `${id}_body`;
  const { dx = 0, avoid } = opt;
  const left = B.left + dx;
  let y = opt.top ?? B.top;
  const rightOf = (lv: { advance: number }) => (avoid && y + lv.advance > avoid.top ? avoid.left : B.right);
  if (lead) {
    const t = textLine(`${id}_lead`, lead, { size: B.lead.size, color: B.lead.color }, { x: B.lead.x + dx, cy: y + B.lead.center, w: rightOf(B.lead) - B.lead.x - dx, lineBox: B.lead.advance });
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
    const t = textLine(`${id}_b${key.replace(".", "_")}`, text, { size: lv.size, color: lv.color }, { x: lv.textX + dx, cy, w: rightOf(lv) - lv.textX - dx, lineBox: lv.advance }, "left", target);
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

function visualArea(bodyBottom: number, ctx: Ctx): { x: number; y: number; w: number; h: number } {
  const v = T.visual;
  const y = bodyBottom + v.gap;
  // 右下に QR があれば、その左まで
  return { x: v.left, y, w: (keepOut(ctx)?.left ?? v.right) - v.left, h: v.bottom - y };
}

/**
 * 説明済みの図の再掲（SPEC §18）。主役（図・コードなど）があれば左に小さく置き、主役の領域を右に狭める。
 * 文字が小さくなりすぎるときは、記号のあるノードを記号だけにする
 */
async function withRecall(s: Slide, bodyBottom: number, hasMain: boolean, ctx: Ctx): Promise<{ area: ReturnType<typeof visualArea>; recall: Element[] }> {
  const area = visualArea(bodyBottom, ctx);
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

/** 画像を横に並べる。高さを揃え、枠に収まる最大の大きさで中央に置く（読めない画像は 16:9 の枠） */
function imageRow(id: string, srcs: string[], box: { x: number; y: number; w: number; h: number }): Element[] {
  const ratios = srcs.map((src) => {
    try {
      const { w, h } = imageSize(src);
      return w > 0 && h > 0 ? w / h : 16 / 9;
    } catch {
      return 16 / 9;
    }
  });
  const gap = T.visual.imageGap;
  const h = Math.min(box.h, (box.w - gap * (srcs.length - 1)) / ratios.reduce((a, b) => a + b, 0));
  let x = box.x + (box.w - gap * (srcs.length - 1) - ratios.reduce((a, r) => a + r * h, 0)) / 2;
  return srcs.map((src, i) => {
    const w = ratios[i]! * h;
    const e: Element = { kind: "image", id: `${id}${i + 1}`, src, x, y: box.y + (box.h - h) / 2, w, h };
    x += w + gap;
    return e;
  });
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

// ---- 連絡先の QR（自己紹介では名前の横、内容を伝えるスライドでは右下に） ----

/** X のロゴ（24×24） */
const X_LOGO = "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z";

type Qr = { png: string; cornerPng: string; label: string; x: boolean };

async function makeQr(p: Profile | undefined): Promise<Qr | undefined> {
  if (!p?.qr) return undefined;
  // 余白は札の白で取る。真ん中にロゴを重ねるので、誤り訂正は Q（約 25%）
  const url = p.qr.url;
  const png = async (dark: string, light: string) => `data:image/png;base64,${(await QRCode.toBuffer(url, { margin: 0, scale: T.qr.cellPx, errorCorrectionLevel: "Q", color: { dark, light } })).toString("base64")}`;
  const k = T.qr.corner;
  return { png: await png(C[T.qr.color], C[T.qr.fill]), cornerPng: await png(C[k.color], C[k.bg]), label: p.qr.label, x: p.qr.icon === "x" };
}

/** X のロゴ。中心と一辺で置く */
function xLogo(id: string, cx: number, cy: number, w: number, color: T.ColorName): Element {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${C[color]}" d="${X_LOGO}"/></svg>`;
  return { kind: "image", id, src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, x: cx - w / 2, y: cy - w / 2, w, h: w };
}

/** QR の札: 紺の札に、白地の QR（真ん中に X のロゴ）と、下の帯にアカウント名 */
function qrCard(id: string, q: Qr, c: { x: number; y: number; w: number; pad: number; radius: number; border: number; band: number; size: number }): Element[] {
  const K = T.qr;
  const w = c.w - c.pad * 2;
  const cx = c.x + c.w / 2;
  const cy = c.y + c.w / 2;
  const els: Element[] = [
    { kind: "shape", id: `${id}_qrbadge`, shape: "roundRect", x: c.x, y: c.y, w: c.w, h: c.w + c.band, radius: c.radius, fill: C[K.color] },
    { kind: "shape", id: `${id}_qrcard`, shape: "roundRect", x: c.x + c.border, y: c.y + c.border, w: c.w - c.border * 2, h: c.w - c.border * 2, radius: c.radius - c.border, fill: C[K.fill] },
    { kind: "image", id: `${id}_qr`, src: q.png, x: c.x + c.pad, y: c.y + c.pad, w, h: w },
  ];
  if (q.x) {
    const b = w * K.logo.bg;
    const t = w * K.logo.tile;
    els.push({ kind: "shape", id: `${id}_qrxbg`, shape: "rect", x: cx - b / 2, y: cy - b / 2, w: b, h: b, fill: C[K.fill] });
    els.push({ kind: "shape", id: `${id}_qrxtile`, shape: "roundRect", x: cx - t / 2, y: cy - t / 2, w: t, h: t, radius: t * K.logo.radiusRatio, fill: C[K.color] });
    els.push(xLogo(`${id}_qrx`, cx, cy, w * K.logo.size, K.handleColor));
  }
  const bw = c.w - K.bandPadX * 2;
  const size = Math.min(c.size, bw / (estimateWidth(q.label, 1) * K.textSlack));
  // 帯のうち、白地の下端から札の下端までの中央
  const by = c.y + c.w + (c.band - c.border) / 2;
  els.push(textLine(`${id}_handle`, q.label, { size, color: K.handleColor }, { x: c.x + K.bandPadX, cy: by, w: bw, lineBox: c.band }, "center"));
  return els;
}

/** 右下の QR: 囲みなしで、灰色で静かに置く */
function cornerQr(id: string, q: Qr): Element[] {
  const K = T.qr;
  const c = K.corner;
  const cx = c.x + c.w / 2;
  const cy = c.y + c.w / 2;
  const els: Element[] = [{ kind: "image", id: `${id}_qr`, src: q.cornerPng, x: c.x, y: c.y, w: c.w, h: c.w }];
  if (q.x) {
    const b = c.w * K.logo.bg;
    els.push({ kind: "shape", id: `${id}_qrxbg`, shape: "rect", x: cx - b / 2, y: cy - b / 2, w: b, h: b, fill: C[c.bg] }, xLogo(`${id}_qrx`, cx, cy, c.w * K.logo.tile, c.color));
  }
  const L = c.label;
  const size = Math.min(L.size, L.w / (estimateWidth(q.label, 1) * K.textSlack));
  els.push(textLine(`${id}_handle`, q.label, { size, color: c.color }, { x: cx - L.w / 2, cy: L.cy, w: L.w, lineBox: L.lineBox }, "center"));
  return els;
}

async function layoutProfile(id: string, bullets: BulletItem[], ctx: Ctx): Promise<Element[]> {
  const p = ctx.profile;
  const P = T.profile;
  if (!p) {
    ctx.diagnostics.push(diag("L001", id, "", "profile.yaml が見つからない", "~/.config/mzslide/profile.yaml を作るか、meta.profile で指定する"));
    return header(id, "(profile 未設定)");
  }
  const els: Element[] = [];
  const x = p.avatar ? P.x : T.body.left;
  if (p.avatar) {
    const A = P.avatar;
    els.push({ kind: "shape", id: `${id}_avring`, shape: "ellipse", x: A.x, y: A.y, w: A.w, h: A.w, fill: C[A.fill], stroke: { color: C[A.border], width: A.stroke } });
    els.push({ kind: "image", id: `${id}_avatar`, src: resolve(ctx.profileDir ?? ctx.baseDir, p.avatar), x: A.x + A.ring, y: A.y + A.ring, w: A.w - A.ring * 2, h: A.w - A.ring * 2, round: true });
  }
  // 札は名前のすぐ右。名前が長ければ右へ寄せる
  const nameW = estimateWidth(p.name, P.name.size) * T.qr.textSlack;
  const cardX = Math.min(P.card.maxX, Math.max(P.card.x, x + nameW + P.gap));
  const w = (ctx.qr ? cardX - P.gap : T.body.right) - x;
  if (p.ruby) els.push(textLine(`${id}_ruby`, p.ruby, { size: P.ruby.size, color: P.ruby.color }, { x, cy: P.ruby.cy, w, lineBox: P.ruby.lineBox }));
  els.push(textLine(`${id}_name`, p.name, { size: P.name.size, color: P.name.color, bold: true }, { x, cy: p.ruby ? P.name.cy : P.name.cyAlone, w, lineBox: P.name.lineBox }));
  if (ctx.qr) els.push(...qrCard(id, ctx.qr, { ...P.card, x: cardX }));
  els.push(...layoutBody(id, undefined, bullets, { dx: x - T.body.left, top: P.bulletsTop }).elements);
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
