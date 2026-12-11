import { describe, expect, it } from "vitest";
import { estimateWidth } from "../src/core/layout/measure.js";
import { flatten, type Element, type SlideIR } from "../src/core/layout/ir.js";
import { layoutDeck } from "../src/core/layout/index.js";
import * as T from "../src/core/layout/tokens.js";
import { Deck, Profile } from "../src/core/schema/deck.js";
import { motionAttrs } from "../src/render/html/motion.js";

const long = "全角で二十四字ちょうどの長いリード文をここに置くよ";
const deck = Deck.parse({
  meta: { title: "t", chapters: ["c"] },
  slides: [
    { id: "title", type: "title", outlineRef: "meta" },
    { id: "profile", type: "profile", outlineRef: "meta" },
    { id: "ag", type: "agenda", outlineRef: "c0", current: 1 },
    { id: "se", type: "section", outlineRef: "c0", text: "章" },
    { id: "iv", type: "inverse", outlineRef: "c0.i0", lines: ["問い"] },
    { id: "short", type: "content", outlineRef: "c0.i0", title: "見出し", lead: "短い", bullets: ["項目"] },
    { id: "long", type: "content", outlineRef: "c0.i0", title: "見出し", lead: long, bullets: ["項目"] },
    { id: "dg", type: "diagram", outlineRef: "c0.i0", title: "図", diagram: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] }, steps: [{}, { reveal: ["node:b"] }] },
    { id: "ss", type: "screenshot", outlineRef: "c0.i0" },
    { id: "cp", type: "component", outlineRef: "c0.i0", component: { name: "no-such" } },
  ],
});
const profile = Profile.parse({ name: "n", ruby: "r", avatar: "a.png", qr: { url: "https://x.com/example", label: "@example", icon: "x" }, bullets: ["b"] });
const lay = async (p?: Profile) => (await layoutDeck(deck, { baseDir: ".", icons: () => undefined, ...(p ? { profile: p } : {}) })).ir.slides;
const slides = await lay(profile);
const plain = await lay();
const find = (s: SlideIR, name: string) => flatten(s.elements).find((e) => e.id === `${s.slideId}_${name}`) as (Extract<Element, { kind: "shape" }>) | undefined;
const at = (ss: SlideIR[], id: string) => ss.find((s) => s.slideId === id)!;
const c = T.qr.card;

describe("連絡先の QR", () => {
  it("内容を伝えるスライドだけ、右下に出る。自己紹介では少し大きいが、アバターのほうが目立つ", () => {
    for (const s of slides) {
      if (["title", "agenda", "section", "inverse"].includes(s.type!)) {
        expect(find(s, "qr")).toBeUndefined();
        continue;
      }
      const q = find(s, "qr")!;
      if (s.type === "profile") {
        expect(q.w).toBeGreaterThan(c.w);
        expect(find(s, "avatar")!.w).toBeGreaterThan(q.w * 2);
      }
      else expect([q.x, q.y, q.w]).toEqual([c.x + c.pad, c.y + c.pad, c.w - c.pad * 2]);
    }
  });
  it("プロフィールか qr がなければ出ない", async () => {
    const { qr: _, ...rest } = profile;
    for (const s of [...plain, ...(await lay(rest))]) expect(find(s, "qr")).toBeUndefined();
  });
  it("ほかの要素は QR のカードに重ならない", () => {
    for (const s of slides) {
      if (s.type === "profile" || !find(s, "qr")) continue;
      for (const e of flatten(s.elements)) {
        if (e.kind === "line" || /_(qr\w*|handle)$/.test(e.id)) continue;
        // 1 行の文字は、箱ではなく見積もった幅で見る（箱は右端まである）
        const centered = e.kind === "text" && e.paragraphs[0]!.align !== "left";
        const w = e.kind === "text" && !centered ? estimateWidth(e.paragraphs[0]!.runs.map((r) => r.text).join(""), e.paragraphs[0]!.runs[0]!.size) : e.w;
        const hit = e.x < c.x + c.w && e.x + w > c.x && e.y < c.y + c.w + c.band && e.y + e.h > c.y;
        expect(hit, e.id).toBe(false);
      }
    }
  });
  it("ページ番号は札の右", () => {
    const n = find(at(slides, "short"), "pn")!;
    expect(n.x).toBeGreaterThan(c.x + c.w);
    expect(n.x + n.w).toBeLessThanOrEqual(T.canvas.w);
    expect(find(at(plain, "short"), "pn")!.x).toBe(T.pageNumber.box.x);
  });
  it("自己紹介からほかのスライドへ、QR が動いてつながる", () => {
    const keys = new Set(slides.filter((s) => find(s, "qr")).map((s) => motionAttrs(s).get(`${s.slideId}_qr`)!.key));
    expect(keys.size).toBe(1);
  });
});
