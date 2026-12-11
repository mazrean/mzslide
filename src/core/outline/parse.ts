// talk.md パーサ（SPEC §5.1）。アウトラインは構成の唯一の正。
import { createHash } from "node:crypto";
import YAML from "yaml";
import { z } from "zod";
import { BulletItem } from "../schema/deck.js";

/** 論理ラベル（§5.2）。ラベルなしは「説明」 */
export const labels = ["問い", "主張", "説明", "例", "比較", "手順", "問題", "解決", "手応え", "画面", "まとめ"] as const;
export type Label = (typeof labels)[number];

export type OutlineItem = {
  /** 位置の ID。前置きは p.i<n>、章の項目は c<k>.i<n> */
  id: string;
  label: Label;
  /** ラベルを除いた本文（`→` の前） */
  text: string;
  /** `→` の後（問い → 答え などの対） */
  answer?: string;
  /** インデントした子項目（補足材料。独立したスライドにはしない） */
  children: string[];
  /** 内容のハッシュ（ラベル・本文・答え・子項目）。再生成で項目を突き合わせる */
  hash: string;
  /** talk.md の行番号（1 始まり） */
  line: number;
};

export type Chapter = { id: string; title: string; items: OutlineItem[]; hash: string; line: number };

export const PromoDef = z.object({
  title: z.string(),
  lead: z.string().optional(),
  bullets: z.array(BulletItem).default([]),
  url: z.string().optional(),
  image: z.object({ src: z.string(), alt: z.string().optional() }).optional(),
});
export type PromoDef = z.infer<typeof PromoDef>;

export const OutlineMeta = z.object({
  title: z.string(),
  event: z.string().optional(),
  duration: z.string().optional(),
  author: z.string().default("@mazrean"),
  /** 自己紹介の箇条書き。トークごとに違うので profile.yaml ではなく talk.md に書く（docs/DECISIONS.md） */
  intro: z.array(BulletItem).optional(),
  /** 末尾の告知スライド。トークごとに違うので talk.md に書く（docs/DECISIONS.md） */
  promo: z.array(PromoDef).default([]),
});
export type OutlineMeta = z.infer<typeof OutlineMeta>;

export type Outline = {
  meta: OutlineMeta;
  /** 最初の章（# 見出し）より前の項目。目次より前に置く導入（問いかけなど） */
  preamble: OutlineItem[];
  chapters: Chapter[];
  /** アウトライン全体のハッシュ（deck.yaml の meta.outlineHash） */
  hash: string;
};

export type OutlineDiagnostic = { line: number; message: string };

export class OutlineError extends Error {
  constructor(readonly diagnostics: OutlineDiagnostic[]) {
    super(`talk.md を解析できない:\n${diagnostics.map((d) => `  ${d.line}行目: ${d.message}`).join("\n")}`);
  }
}

const sha = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 8);

/** 章が「まとめ」か（本文が空でもよい章） */
export const isSummaryChapter = (c: Chapter) => c.title.trim() === "まとめ";

export function parseOutline(src: string): { outline: Outline; warnings: OutlineDiagnostic[] } {
  const errors: OutlineDiagnostic[] = [];
  const warnings: OutlineDiagnostic[] = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");

  // frontmatter
  let start = 0;
  let metaRaw: unknown = {};
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
    if (end < 0) errors.push({ line: 1, message: "frontmatter が閉じていない（--- がない）" });
    else {
      try {
        metaRaw = YAML.parse(lines.slice(1, end).join("\n")) ?? {};
      } catch (e) {
        errors.push({ line: 1, message: `frontmatter の YAML が読めない: ${(e as Error).message}` });
      }
      start = end + 1;
    }
  }
  const metaR = OutlineMeta.safeParse(metaRaw);
  if (!metaR.success) for (const i of metaR.error.issues) errors.push({ line: 1, message: `frontmatter の ${i.path.join(".") || "(全体)"}: ${i.message}` });

  const preamble: OutlineItem[] = [];
  const chapters: Chapter[] = [];
  let cur: OutlineItem | undefined;
  for (let n = start; n < lines.length; n++) {
    const raw = lines[n]!;
    const lineNo = n + 1;
    if (!raw.trim()) continue;
    const h = raw.match(/^#\s+(.+?)\s*$/);
    if (h) {
      chapters.push({ id: `c${chapters.length}`, title: h[1]!, items: [], hash: "", line: lineNo });
      cur = undefined;
      continue;
    }
    if (/^#{2,}\s/.test(raw)) {
      warnings.push({ line: lineNo, message: "## 以下の見出しは使わない（章は # だけ）。無視した" });
      continue;
    }
    const top = raw.match(/^[-*]\s+(.+?)\s*$/);
    if (top) {
      const ch = chapters.at(-1);
      const list = ch ? ch.items : preamble;
      const id = ch ? `${ch.id}.i${list.length}` : `p.i${list.length}`;
      cur = { id, ...splitItem(top[1]!), children: [], hash: "", line: lineNo };
      list.push(cur);
      continue;
    }
    const child = raw.match(/^\s+[-*]\s+(.+?)\s*$/);
    if (child) {
      if (!cur) errors.push({ line: lineNo, message: "子項目の前に親の項目がない" });
      else cur.children.push(child[1]!);
      continue;
    }
    warnings.push({ line: lineNo, message: "箇条書きでも見出しでもない行。無視した" });
  }
  if (errors.length) throw new OutlineError(errors);

  const hashItem = (it: OutlineItem) => (it.hash = sha([it.label, it.text, it.answer ?? "", ...it.children].join("\u0000")));
  preamble.forEach(hashItem);
  for (const c of chapters) {
    c.items.forEach(hashItem);
    c.hash = sha([c.title, ...c.items.map((i) => i.hash)].join("\u0000"));
    if (c.items.length === 0 && !isSummaryChapter(c)) warnings.push({ line: c.line, message: `章「${c.title}」に項目がない` });
  }
  const meta = metaR.data!;
  const hash = sha(JSON.stringify([meta, preamble.map((i) => i.hash), chapters.map((c) => c.hash)]));
  return { outline: { meta, preamble, chapters, hash }, warnings };
}

/** 「ラベル: 本文 → 答え」を分ける。既知のラベルでなければ全体を本文（説明）とみなす */
function splitItem(s: string): Pick<OutlineItem, "label" | "text" | "answer"> {
  let label: Label = "説明";
  let body = s;
  const m = s.match(/^([^:：\s]{1,4})\s*[:：]\s*(.*)$/);
  if (m && (labels as readonly string[]).includes(m[1]!)) {
    label = m[1] as Label;
    body = m[2]!;
  }
  const arrow = body.split(/\s*(?:→|->)\s*/);
  if (arrow.length >= 2) return { label, text: arrow[0]!, answer: arrow.slice(1).join(" → ") };
  return { label, text: body };
}

/** outlineRef → 項目・章の索引。meta と promo.<n> も含む。order はアウトライン上の順番 */
export function outlineIndex(o: Outline): Map<string, { order: number; item?: OutlineItem; chapter?: Chapter }> {
  const m = new Map<string, { order: number; item?: OutlineItem; chapter?: Chapter }>();
  let order = 0;
  m.set("meta", { order: order++ });
  for (const it of o.preamble) m.set(it.id, { order: order++, item: it });
  for (const c of o.chapters) {
    m.set(c.id, { order: order++, chapter: c });
    for (const it of c.items) m.set(it.id, { order: order++, item: it, chapter: c });
  }
  o.meta.promo.forEach((_p, i) => m.set(`promo.${i}`, { order: order++ }));
  return m;
}
