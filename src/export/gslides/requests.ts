// LayoutIR → Slides API batchUpdate リクエスト（純粋関数。API は呼ばない）。
import { createHash } from "node:crypto";
import type { slides_v1 } from "googleapis";
import { flatten, type DeckIR, type ImageEl, type LineEl, type ShapeEl, type SlideIR, type TextEl } from "../../core/layout/ir.js";
import { font } from "../../core/layout/tokens.js";
import { flowReqs, rgb, type FlowBlock } from "./flow.js";
import { gslides as G } from "./tokens.js";

type Req = slides_v1.Schema$Request;

export const EMU_PER_PT = 12700;
export const ptToEmu = (pt: number) => Math.round(pt * EMU_PER_PT);

/** objectId: 英数字と _ で 5〜50 文字。slideId + 要素のパスから決定的に作る */
export function objectId(...parts: string[]): string {
  const raw = parts.join("__").replace(/[^A-Za-z0-9_]/g, "_");
  const id = /^[A-Za-z0-9_]/.test(raw) ? raw : `o${raw}`;
  if (id.length >= 5 && id.length <= 50) return id;
  if (id.length < 5) return id.padEnd(5, "_");
  return `${id.slice(0, 37)}_${createHash("sha1").update(raw).digest("hex").slice(0, 12)}`;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt = (v: number) => ({ magnitude: r3(v), unit: "PT" });

function props(pageId: string, x: number, y: number, w: number, h: number, sx = 1, sy = 1): slides_v1.Schema$PageElementProperties {
  return {
    pageObjectId: pageId,
    size: { width: pt(w), height: pt(h) },
    transform: { scaleX: sx, scaleY: sy, translateX: r3(x), translateY: r3(y), unit: "PT" },
  };
}

function shapeReqs(pageId: string, id: string, e: ShapeEl): Req[] {
  const shapeType = ({ ellipse: "ELLIPSE", roundRect: "ROUND_RECTANGLE", rect: "RECTANGLE", downArrow: "DOWN_ARROW", rightArrow: "RIGHT_ARROW", triangle: "TRIANGLE" } as const)[e.shape];
  return [
    { createShape: { objectId: id, shapeType, elementProperties: props(pageId, e.x, e.y, e.w, e.h) } },
    {
      updateShapeProperties: {
        objectId: id,
        shapeProperties: {
          shapeBackgroundFill: e.fill ? { solidFill: { color: { rgbColor: rgb(e.fill) } } } : { propertyState: "NOT_RENDERED" },
          outline: e.stroke
            ? { outlineFill: { solidFill: { color: { rgbColor: rgb(e.stroke.color) } } }, weight: pt(e.stroke.width), dashStyle: e.stroke.dashed ? "DASH" : "SOLID" }
            : { propertyState: "NOT_RENDERED" },
        },
        fields: "shapeBackgroundFill,outline",
      },
    },
  ];
}

function textReqs(pageId: string, id: string, e: TextEl): Req[] {
  // Slides のテキストボックスには API で変えられない内側余白がある。その分だけ箱を広げて、文字の位置を HTML とそろえる
  const ix = G.textInset.x;
  const iy = G.textInset.y;
  const reqs: Req[] = [
    { createShape: { objectId: id, shapeType: "TEXT_BOX", elementProperties: props(pageId, e.x - ix, e.y - iy, e.w + ix * 2, e.h + iy * 2) } },
  ];
  const text = e.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");
  if (!text) return reqs;
  reqs.push({ insertText: { objectId: id, insertionIndex: 0, text } });
  // インデックスは UTF-16 コード単位（JS の length と同じ）
  let i = 0;
  for (const [pi, p] of e.paragraphs.entries()) {
    const pStart = i;
    for (const r of p.runs) {
      const end = i + r.text.length;
      if (end > i) {
        reqs.push({
          updateTextStyle: {
            objectId: id,
            textRange: { type: "FIXED_RANGE", startIndex: i, endIndex: end },
            style: {
              fontFamily: r.font === "mono" ? font.mono : font.sans,
              fontSize: pt(r.size),
              bold: !!r.bold,
              foregroundColor: { opaqueColor: { rgbColor: rgb(r.color) } },
            },
            fields: "fontFamily,fontSize,bold,foregroundColor",
          },
        });
      }
      i = end;
    }
    const pEnd = i + (pi < e.paragraphs.length - 1 ? 1 : 0);
    reqs.push({
      updateParagraphStyle: {
        objectId: id,
        textRange: { type: "FIXED_RANGE", startIndex: pStart, endIndex: Math.max(pEnd, pStart + 1) },
        style: {
          alignment: p.align === "center" ? "CENTER" : p.align === "right" ? "END" : "START",
          lineSpacing: G.lineSpacing,
          spaceAbove: pt(0),
          spaceBelow: pt(0),
          indentStart: pt(0),
          indentFirstLine: pt(0),
        },
        fields: "alignment,lineSpacing,spaceAbove,spaceBelow,indentStart,indentFirstLine",
      },
    });
    i = pEnd;
  }
  reqs.push({
    updateShapeProperties: {
      objectId: id,
      shapeProperties: {
        contentAlignment: e.valign === "top" ? "TOP" : e.valign === "bottom" ? "BOTTOM" : "MIDDLE",
        autofit: { autofitType: "NONE" },
      },
      fields: "contentAlignment,autofit.autofitType",
    },
  });
  return reqs;
}

function lineReqs(pageId: string, id: string, e: LineEl): Req[] {
  const reqs: Req[] = [];
  for (let k = 0; k < e.points.length - 1; k++) {
    const a = e.points[k]!;
    const b = e.points[k + 1]!;
    const sid = e.points.length > 2 ? objectId(id, String(k)) : id;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // (0,0)→(w,h) の線を、符号付きスケールで a→b に写す
    reqs.push({
      createLine: {
        objectId: sid,
        category: "STRAIGHT",
        elementProperties: props(pageId, a.x, a.y, Math.max(Math.abs(dx), G.minLineExtent), Math.max(Math.abs(dy), G.minLineExtent), dx < 0 ? -1 : 1, dy < 0 ? -1 : 1),
      },
    });
    const last = k === e.points.length - 2;
    reqs.push({
      updateLineProperties: {
        objectId: sid,
        lineProperties: {
          lineFill: { solidFill: { color: { rgbColor: rgb(e.color) } } },
          weight: pt(e.width),
          dashStyle: e.dashed ? "DASH" : "SOLID",
          endArrow: e.arrowEnd && last ? "FILL_ARROW" : "NONE",
        },
        fields: "lineFill,weight,dashStyle,endArrow",
      },
    });
  }
  return reqs;
}

function imageReqs(pageId: string, id: string, e: ImageEl, urls: Map<string, string>): Req[] {
  const url = urls.get(e.src);
  if (!url) throw new Error(`画像の公開 URL がない: ${e.src.slice(0, 60)}`);
  return [{ createImage: { objectId: id, url, elementProperties: props(pageId, e.x, e.y, e.w, e.h) } }];
}

export function slideRequests(s: SlideIR, index: number, urls: Map<string, string>): Req[] {
  const pageId = objectId("p", s.id);
  const reqs: Req[] = [
    { createSlide: { objectId: pageId, insertionIndex: index, slideLayoutReference: { predefinedLayout: "BLANK" } } },
    {
      updatePageProperties: {
        objectId: pageId,
        pageProperties: { pageBackgroundFill: { solidFill: { color: { rgbColor: rgb(s.background) } } } },
        fields: "pageBackgroundFill",
      },
    },
  ];
  const els = flatten(s.elements);
  const blocks = flowBlocks(els);
  for (const e of els) {
    const id = objectId(s.id, e.id);
    if (e.kind === "shape" && e.flow) continue; // 記号はネイティブの箇条書きで描く
    if (e.kind === "text" && e.flow) {
      // ブロックの最初の行の位置で、ブロック全体を 1 つの箱として出す
      const b = blocks.get(e.flow.block);
      if (b && b.first === e) reqs.push(...flowReqs(pageId, objectId(s.id, e.flow.block), b.block));
      continue;
    }
    if (e.kind === "shape") reqs.push(...shapeReqs(pageId, id, e));
    else if (e.kind === "text") reqs.push(...textReqs(pageId, id, e));
    else if (e.kind === "line") reqs.push(...lineReqs(pageId, id, e));
    else if (e.kind === "image") reqs.push(...imageReqs(pageId, id, e, urls));
  }
  return reqs;
}

/** 本文ブロックの行（段階表示を適用した後の、見えている行だけ）を集める */
function flowBlocks(els: ReturnType<typeof flatten>): Map<string, { first: TextEl; block: FlowBlock }> {
  const markers = new Map<string, ShapeEl>();
  for (const e of els) if (e.kind === "shape" && e.flow) markers.set(e.id, e);
  const out = new Map<string, { first: TextEl; block: FlowBlock }>();
  for (const e of els) {
    if (e.kind !== "text" || !e.flow) continue;
    let b = out.get(e.flow.block);
    if (!b) out.set(e.flow.block, (b = { first: e, block: { paras: [], left: e.flow.left, right: e.x + e.w } }));
    const m = e.flow.marker ? markers.get(e.flow.marker) : undefined;
    const p = e.paragraphs[0];
    if (!p) continue;
    b.block.right = Math.max(b.block.right, e.x + e.w);
    b.block.paras.push({
      runs: p.runs,
      x: e.x,
      cy: e.y + e.h / 2,
      ...(e.flow.level ? { level: e.flow.level } : {}),
      ...(m ? { marker: { x: m.x, size: m.w, color: m.fill ?? m.stroke?.color ?? "#000000", shape: m.shape as "rect" | "roundRect" | "ellipse" } } : {}),
    });
  }
  return out;
}

/** 全スライド分。返り値はスライドごとのリクエスト列（呼び出し側で batch に分ける） */
export function deckRequests(ir: DeckIR, urls: Map<string, string>): Req[][] {
  return ir.slides.map((s, i) => slideRequests(s, i, urls));
}

export function imageSources(ir: DeckIR): string[] {
  const set = new Set<string>();
  for (const s of ir.slides) for (const e of flatten(s.elements)) if (e.kind === "image") set.add(e.src);
  return [...set];
}

export const pageObjectId = (s: SlideIR) => objectId("p", s.id);
