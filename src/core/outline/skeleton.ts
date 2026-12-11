// アウトライン → スケルトン Deck（構造だけ。言葉選び・作図は M2 の AI が行う）。
// 決まり（docs/DECISIONS.md「スケルトン Deck」）:
// - 冒頭: title, profile。前置きの項目。章が 2 つ以上なら、各章の先頭に「現在の章を強調した目次」
// - 項目 1 つ = スライド 1 枚。型は論理ラベルの既定（§5.2）
// - 文言は項目の本文をそのまま入れ、上限を超える分は「…」で切る（lint を通す。生成で置き換える）
import { zenkakuLength } from "../layout/measure.js";
import { limits } from "../lint/limits.js";
import type { BulletItem, Deck, Slide } from "../schema/deck.js";
import { isSummaryChapter, type Chapter, type Label, type Outline, type OutlineItem } from "./parse.js";

export type SkeletonOptions = {
  /** deck.yaml の meta.profile（deck.yaml からの相対パス）。省略時は ~/.config/mzslide/profile.yaml */
  profile?: string;
};

/** 全角換算で n 字に収める（超えたら末尾を「…」にする）。文末の「。」は消す */
export function clip(text: string, n: number): string {
  const t = text.trim().replace(/。$/, "");
  if (zenkakuLength(t) <= n) return t;
  let out = "";
  for (const ch of t) {
    if (zenkakuLength(out + ch) > n - 1) break;
    out += ch;
  }
  return `${out}…`;
}

/** ラベル → 既定のスライド型（§5.2） */
export function defaultType(label: Label): Slide["type"] {
  switch (label) {
    case "問い":
    case "手応え":
      return "inverse";
    case "手順":
      return "diagram";
    case "画面":
      return "screenshot";
    case "まとめ":
      return "summary";
    default:
      return "content";
  }
}

export function buildSkeleton(o: Outline, opts: SkeletonOptions = {}): Deck {
  const L = limits;
  const slides: Slide[] = [];
  const used = new Set<string>();
  const sid = (base: string) => {
    let id = `s_${base}`;
    for (let k = 2; used.has(id); k++) id = `s_${base}_${k}`;
    used.add(id);
    return id;
  };

  slides.push({ id: "title", type: "title", outlineRef: "meta" });
  slides.push({ id: "profile", type: "profile", outlineRef: "meta", ...(o.meta.intro?.length ? { bullets: o.meta.intro } : {}) });
  const context = o.meta.title;
  for (const it of o.preamble) slides.push(itemSlide(it, context, sid(it.hash)));

  const showAgenda = o.chapters.length >= 2;
  o.chapters.forEach((c, k) => {
    if (showAgenda) slides.push({ id: `agenda_${k + 1}`, type: "agenda", outlineRef: c.id, current: k + 1 });
    if (isSummaryChapter(c)) {
      slides.push(summarySlide(o, c, sid(c.hash)));
      return;
    }
    for (const it of c.items) slides.push(itemSlide(it, c.title, sid(it.hash)));
  });

  o.meta.promo.forEach((p, i) => {
    slides.push({
      id: `promo_${i + 1}`,
      type: "promo",
      outlineRef: `promo.${i}`,
      title: p.title,
      ...(p.lead ? { lead: p.lead } : {}),
      bullets: p.bullets,
      ...(p.url ? { url: p.url } : {}),
      ...(p.image ? { image: p.image } : {}),
    });
  });

  return {
    meta: {
      title: o.meta.title,
      ...(o.meta.event ? { event: o.meta.event } : {}),
      author: o.meta.author,
      outlineHash: o.hash,
      chapters: o.chapters.map((c) => c.title),
      ...(opts.profile ? { profile: opts.profile } : {}),
    },
    slides: slides.map(typeFirst),
  };

  function itemSlide(it: OutlineItem, chapterTitle: string, id: string): Slide {
    const base = { id, outlineRef: it.id, notes: noteOf(it) };
    const title = clip(chapterTitle, L.title.chars);
    const lead = clip(it.text, L.lead.chars);
    switch (defaultType(it.label)) {
      case "inverse": {
        if (it.label === "手応え") return { ...base, type: "inverse", lines: [clip(it.text, L.inverse.chars)] };
        const q = clip(`Q. ${it.text}`, L.inverse.chars);
        if (!it.answer) return { ...base, type: "inverse", lines: [q] };
        // 問い → 答え: 1 枚に 2 行。答えは段階表示で後から出す（元資料と同じ）
        return { ...base, type: "inverse", lines: [q, clip(`A. ${it.answer}`, L.inverse.chars)], steps: [{}, { reveal: ["line:2"] }] };
      }
      case "diagram": {
        // 子項目を順に並べた流れ図。子項目がなければ本文 1 ノード
        const labels = it.children.length ? it.children : [it.text];
        const nodes = labels.slice(0, L.diagram.nodes).map((t, i) => ({ id: `n${i + 1}`, label: clip(t, L.diagram.skeletonLabel), style: "box-gray" }));
        const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id, arrow: true, kind: "line" as const }));
        return { ...base, type: "diagram", title, lead, diagram: { direction: "down", nodes, edges, groups: [], callouts: [] } };
      }
      case "screenshot":
        return { ...base, type: "screenshot", caption: clip(it.text, L.lead.chars) };
      case "summary":
        return { ...base, type: "summary", title: "まとめ", bullets: bulletsOf(it.children.length ? it.children : [it.text], L.summary.items) };
      default: {
        const bullets = bulletsOf(it.children, L.content.items);
        return { ...base, type: "content", title, lead, ...(bullets.length ? { bullets } : {}) };
      }
    }
  }

  function summarySlide(o: Outline, c: Chapter, id: string): Slide {
    // まとめの章に項目があればそれを、なければ各章の名前を並べる（中身は生成で作る）
    // 章が まとめ だけなら、前置きの項目を並べる
    const titles = o.chapters.filter((x) => !isSummaryChapter(x)).map((x) => x.title);
    const src = c.items.length ? c.items.map((i) => i.text) : titles.length ? titles : o.preamble.map((i) => i.text);
    return { id, type: "summary", outlineRef: c.id, title: "まとめ", bullets: bulletsOf(src, L.summary.items) };
  }

  function bulletsOf(src: string[], max: number): BulletItem[] {
    return src.slice(0, max).map((t) => clip(t, L.bullet.chars));
  }
}

/** スケルトンのノート: 項目の全文（切った文言を生成で補えるように） */
function noteOf(it: OutlineItem): string {
  const head = `${it.label}: ${it.text}${it.answer ? ` → ${it.answer}` : ""}`;
  return [head, ...it.children.map((c) => `- ${c}`)].join("\n");
}

/** YAML で読みやすいように id, type, outlineRef を先頭に並べる */
function typeFirst(s: Slide): Slide {
  const { id, type, outlineRef, ...rest } = s;
  return { id, type, outlineRef, ...rest } as Slide;
}
