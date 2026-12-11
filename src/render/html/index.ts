// LayoutIR → HTML。GUI のプレビューと PNG 化で共用する。単位は pt のまま CSS に渡す。
import { pathToFileURL } from "node:url";
import type { DeckIR, Element, ImageEl, LineEl, ShapeEl, SlideIR, TextEl } from "../../core/layout/ir.js";
import { arrow, canvas, diagram, font } from "../../core/layout/tokens.js";
import { motionAttrs, type MotionAttrs } from "./motion.js";

export type HtmlOptions = {
  /** フォント CSS の URL（@fontsource の 400/700） */
  fontCss: string[];
  /** 画像 src をブラウザから読める URL に変換する */
  imageUrl?: (src: string) => string;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v: number) => `${Math.round(v * 1000) / 1000}pt`;

function defaultImageUrl(src: string) {
  return src.startsWith("data:") ? src : pathToFileURL(src).href;
}

/** 発表モードの動きに使う属性（data-k: 対応キー、data-t: 段階表示の対象）。見た目には関わらない */
const mo = (m: MotionAttrs | undefined) => (m ? ` data-k="${esc(m.key)}"${m.target ? ` data-t="${esc(m.target)}"` : ""}` : "");

function text(e: TextEl, m?: MotionAttrs): string {
  const just = e.valign === "top" ? "flex-start" : e.valign === "bottom" ? "flex-end" : "center";
  const ps = e.paragraphs
    .map((p) => {
      const runs = p.runs
        .map(
          (r) =>
            `<span style="font-size:${n(r.size)};color:${r.color};font-weight:${r.bold ? 700 : 400};font-family:${esc(r.font === "mono" ? font.cssMono : font.cssSans)}">${esc(r.text)}</span>`,
        )
        .join("");
      const size = Math.max(...p.runs.map((r) => r.size), 1);
      // p のフォントサイズを run と揃えないと、strut と run のベースライン合わせで行ボックスが膨らむ
      // フォントの種類も揃える（等幅だけの段落で、strut が sans のままだと行が高くなる）
      const mono = p.runs.length > 0 && p.runs.every((r) => r.font === "mono");
      return `<p style="margin:0;font-size:${n(size)};line-height:${n(p.lineHeight)};text-align:${p.align}${mono ? `;font-family:${esc(font.cssMono)}` : ""}">${runs}</p>`;
    })
    .join("");
  return `<div class="t${e.singleLine ? " one" : ""}" data-id="${esc(e.id)}"${mo(m)} style="left:${n(e.x)};top:${n(e.y)};width:${n(e.w)};height:${n(e.h)};justify-content:${just}">${ps}</div>`;
}

function shape(e: ShapeEl, m?: MotionAttrs): string {
  const sw = e.stroke?.width ?? 0;
  const pad = sw;
  const common = `fill="${e.fill ?? "none"}"${e.stroke ? ` stroke="${e.stroke.color}" stroke-width="${sw}"${e.stroke.dashed ? ` stroke-dasharray="${sw * 3} ${sw * 2}"` : ""}` : ""}`;
  const blockShape = diagram.blockShape;
  const W = e.w;
  const H = e.h;
  // 太い矢印（形はトークン diagram.blockShape。Slides の既定に合わせる）
  const poly: Record<string, string> = {
    downArrow: (() => {
      const a = (W * (1 - blockShape.shaft)) / 2;
      const hy = H - Math.min(W, H) * blockShape.head;
      return `${a},0 ${W - a},0 ${W - a},${hy} ${W},${hy} ${W / 2},${H} 0,${hy} ${a},${hy}`;
    })(),
    rightArrow: (() => {
      const a = (H * (1 - blockShape.shaft)) / 2;
      const hx = W - Math.min(W, H) * blockShape.head;
      return `0,${a} ${hx},${a} ${hx},0 ${W},${H / 2} ${hx},${H} ${hx},${H - a} 0,${H - a}`;
    })(),
    triangle: `${W / 2},0 ${W},${H} 0,${H}`,
  };
  const inner = poly[e.shape]
    ? `<polygon transform="translate(${pad} ${pad})" points="${poly[e.shape]}" ${common}/>`
    : e.shape === "ellipse"
      ? `<ellipse cx="${pad + e.w / 2}" cy="${pad + e.h / 2}" rx="${e.w / 2}" ry="${e.h / 2}" ${common}/>`
      : `<rect x="${pad}" y="${pad}" width="${e.w}" height="${e.h}"${e.shape === "roundRect" ? ` rx="${Math.min(e.w, e.h) * diagram.roundRatio}"` : ""} ${common}/>`;
  return `<svg class="g" data-id="${esc(e.id)}"${mo(m)} data-shape="${e.shape}" style="left:${n(e.x - pad)};top:${n(e.y - pad)}" width="${n(e.w + pad * 2)}" height="${n(e.h + pad * 2)}" viewBox="0 0 ${e.w + pad * 2} ${e.h + pad * 2}">${inner}</svg>`;
}

/** 矢印の先端。Google スライドの FILL_ARROW に近い大きさ（線幅に比例、下限あり） */
export function arrowSize(width: number) {
  const len = Math.max(arrow.minLen, width * arrow.lenPerWidth);
  return { len, half: len * arrow.halfRatio };
}

function line(e: LineEl, m?: MotionAttrs): string {
  const pts = e.points.map((p) => ({ ...p }));
  let head = "";
  if (e.arrowEnd && pts.length >= 2) {
    const a = pts[pts.length - 2]!;
    const b = pts[pts.length - 1]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / L;
    const uy = (b.y - a.y) / L;
    const { len, half } = arrowSize(e.width);
    const bx = b.x - ux * len;
    const by = b.y - uy * len;
    head = `<polygon points="${b.x},${b.y} ${bx - uy * half},${by + ux * half} ${bx + uy * half},${by - ux * half}" fill="${e.color}"/>`;
    // 線は矢じりの根元まで
    pts[pts.length - 1] = { x: bx + ux * 0.5, y: by + uy * 0.5 };
  }
  const d = pts.map((p) => `${p.x},${p.y}`).join(" ");
  return `<svg class="g full" data-id="${esc(e.id)}"${mo(m)} viewBox="0 0 ${canvas.w} ${canvas.h}"><polyline points="${d}" fill="none" stroke="${e.color}" stroke-width="${e.width}"${e.dashed ? ` stroke-dasharray="${e.width * 4} ${e.width * 3}"` : ""}/>${head}</svg>`;
}

function image(e: ImageEl, opt: HtmlOptions, m?: MotionAttrs): string {
  const url = (opt.imageUrl ?? defaultImageUrl)(e.src);
  return `<img class="i" data-id="${esc(e.id)}"${mo(m)} src="${esc(url)}" style="left:${n(e.x)};top:${n(e.y)};width:${n(e.w)};height:${n(e.h)}">`;
}

function element(e: Element, opt: HtmlOptions, ms: Map<string, MotionAttrs>): string {
  const m = ms.get(e.id);
  switch (e.kind) {
    case "text":
      return text(e, m);
    case "shape":
      return shape(e, m);
    case "line":
      return line(e, m);
    case "image":
      return image(e, opt, m);
    case "group":
      return e.children.map((c) => element(c, opt, ms)).join("");
  }
}

export function slideHtml(s: SlideIR, opt: HtmlOptions): string {
  const ms = motionAttrs(s);
  return `<section class="slide" data-slide="${esc(s.id)}"${s.type ? ` data-type="${esc(s.type)}"` : ""} style="background:${s.background}">${s.elements.map((e) => element(e, opt, ms)).join("")}</section>`;
}

export const baseCss = `
*{box-sizing:border-box}
body{margin:0;background:#888}
.slide{position:relative;width:${canvas.w}pt;height:${canvas.h}pt;overflow:hidden;font-family:${font.cssSans};-webkit-font-smoothing:antialiased;font-kerning:normal;font-feature-settings:"palt"}
.slide>*{position:absolute}
.slide .t{display:flex;flex-direction:column;white-space:pre-wrap;overflow:visible}
.slide .t.one{white-space:pre}
.slide .g{overflow:visible}
.slide .g.full{left:0;top:0;width:${canvas.w}pt;height:${canvas.h}pt}
.slide .i{object-fit:fill}
`;

export function deckHtml(ir: DeckIR, opt: HtmlOptions): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ir.title)}</title>${opt.fontCss
    .map((h) => `<link rel="stylesheet" href="${esc(h)}">`)
    .join("")}<style>${baseCss}</style></head><body>${ir.slides.map((s) => slideHtml(s, opt)).join("")}</body></html>`;
}

/**
 * ブラウザ内で実行する、はみ出し検出（L020）。フォントは縮小しない。
 * 1 行指定のテキストが箱の幅を超える、または複数行テキストが箱の高さを超えるものを返す。
 */
export const overflowScript = `(() => {
  const out = [];
  for (const sec of document.querySelectorAll('section.slide')) {
    for (const t of sec.querySelectorAll('.t')) {
      const box = t.getBoundingClientRect();
      let w = 0, h = 0;
      for (const p of t.children) { const r = p.getBoundingClientRect(); h += r.height; for (const s of p.children) { const rr = s.getBoundingClientRect(); w = Math.max(w, rr.right - box.left); } }
      if (w > box.width + 0.5 || h > box.height + 0.5) out.push({ slide: sec.dataset.slide, id: t.dataset.id, width: box.width, need: w, height: box.height, needH: h });
    }
  }
  return out;
})()`;
