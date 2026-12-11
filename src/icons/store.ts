// アイコンの取得・保存・描画用 PNG（SPEC §10）。
// - 検索: ローカルの素材集を先に（usedCount の多い順）、次に Iconify（許可したライセンスのみ）
// - 使うアイコンは素材集（~/.config/mzslide/icons/）に SVG で取り込む。レイアウトはネットワークを使わず、素材集だけを見る
// - 描画用に、色ごとの PNG（resvg、256px）を作ってキャッシュする
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import YAML from "yaml";
import { z } from "zod";
import { configDir } from "../core/deck/load.js";
import { iconPngPx } from "../core/layout/tokens.js";
import { iconsDir, IconEntry, loadIconIndex } from "./library.js";

const API = "https://api.iconify.design";

/** 許可するライセンス（SPDX）。~/.config/mzslide/config.yaml の icons.licenses で変えられる */
export const defaultLicenses = ["MIT", "Apache-2.0", "ISC", "CC0-1.0", "CC-BY-4.0"];

async function allowedLicenses(): Promise<string[]> {
  const f = path.join(configDir(), "config.yaml");
  if (!existsSync(f)) return defaultLicenses;
  const v = z.array(z.string()).safeParse(YAML.parse(await readFile(f, "utf8"))?.icons?.licenses);
  return v.success ? v.data : defaultLicenses;
}

export type IconHit = { id: string; source: "local" | "iconify"; license: string; attribution?: string };

/** CC-BY など、出典表記が必要なライセンス */
export const needsAttribution = (license?: string) => !!license && /^CC-BY/i.test(license);

export async function searchIcons(keywords: string[], opts: { limit?: number; fetchImpl?: typeof fetch } = {}): Promise<IconHit[]> {
  const limit = opts.limit ?? 8;
  const kws = keywords.map((k) => k.toLowerCase());
  const local = (await loadIconIndex())
    .filter((e) => kws.some((k) => e.id.toLowerCase().includes(k) || e.keywords.some((w) => w.toLowerCase().includes(k))))
    .sort((a, b) => b.usedCount - a.usedCount)
    .map((e): IconHit => ({ id: e.id, source: "local", license: e.license ?? "（未記録）", ...(e.attribution ? { attribution: e.attribution } : {}) }));
  const allowed = new Set(await allowedLicenses());
  const remote: IconHit[] = [];
  const f = opts.fetchImpl ?? fetch;
  for (const k of keywords) {
    if (local.length + remote.length >= limit) break;
    const res = await f(`${API}/search?query=${encodeURIComponent(k)}&limit=64`);
    if (!res.ok) continue;
    const data = (await res.json()) as { icons: string[]; collections: Record<string, { name: string; license?: { spdx?: string }; author?: { name?: string }; palette?: boolean }> };
    for (const id of data.icons) {
      const c = data.collections[id.split(":")[0]!];
      const spdx = c?.license?.spdx;
      // 単色のもの（palette: false）だけ。トークン色に塗り直すため
      if (!c || !spdx || !allowed.has(spdx) || c.palette) continue;
      if ([...local, ...remote].some((h) => h.id === id)) continue;
      remote.push({ id, source: "iconify", license: spdx, ...(needsAttribution(spdx) ? { attribution: `${c.name} by ${c.author?.name ?? "?"} (${spdx})` } : {}) });
    }
  }
  return [...local, ...remote].slice(0, limit);
}

const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "_");

async function saveIndex(entries: IconEntry[]) {
  await mkdir(iconsDir(), { recursive: true });
  await writeFile(path.join(iconsDir(), "index.json"), `${JSON.stringify(entries, null, 2)}\n`);
}

/**
 * アイコンを素材集に取り込む（なければ Iconify から取得）。使った回数も数える。
 * 許可していないライセンスなら取り込まない（例外）
 */
export async function ensureIcon(id: string, opts: { fetchImpl?: typeof fetch; countUse?: boolean } = {}): Promise<IconEntry> {
  const index = await loadIconIndex();
  let e = index.find((x) => x.id === id);
  const isNew = !e;
  if (!e) {
    const [prefix, name] = id.split(":");
    if (!prefix || !name || prefix === "local") throw new Error(`アイコン ${id} は素材集にない（Iconify の "<prefix>:<name>" か、GUI で取り込んだ local:<name>）`);
    const f = opts.fetchImpl ?? fetch;
    const info = await f(`${API}/collections?prefixes=${encodeURIComponent(prefix)}`);
    const c = info.ok ? ((await info.json()) as Record<string, { name: string; license?: { spdx?: string }; author?: { name?: string } }>)[prefix] : undefined;
    const spdx = c?.license?.spdx;
    if (!spdx || !(await allowedLicenses()).includes(spdx)) throw new Error(`アイコン ${id} のライセンス（${spdx ?? "不明"}）は許可していない`);
    const svgRes = await f(`${API}/${encodeURIComponent(prefix)}/${encodeURIComponent(name)}.svg`);
    const svg = svgRes.ok ? await svgRes.text() : "";
    if (!svg.startsWith("<svg")) throw new Error(`アイコン ${id} を取得できない（HTTP ${svgRes.status}）`);
    const file = `${safe(id)}.svg`;
    await mkdir(iconsDir(), { recursive: true });
    await writeFile(path.join(iconsDir(), file), svg);
    e = IconEntry.parse({
      id,
      keywords: name.split("-"),
      source: `https://icon-sets.iconify.design/${prefix}/${name}/`,
      license: spdx,
      ...(needsAttribution(spdx) ? { attribution: `${c!.name} by ${c!.author?.name ?? "?"} (${spdx})` } : {}),
      file,
    });
    index.push(e);
  }
  if (opts.countUse) {
    e.usedCount += 1;
    e.lastUsed = new Date().toISOString();
  }
  if (isNew || opts.countUse) await saveIndex(index);
  return e;
}

/** Deck で使っているアイコン ID */
export function iconsInDeck(deck: { slides: unknown[]; symbols?: { icons: string[] }[] }): string[] {
  const ids = new Set<string>((deck.symbols ?? []).flatMap((s) => s.icons));
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "icon" && typeof x === "string") {
          // 記号（sym:<id>）は、辞書のアイコンで数える
          if (!x.startsWith("sym:")) ids.add(x);
        }
        else if (k !== "variants" && k !== "proposedSplit") walk(x);
      }
    }
  };
  walk(deck.slides);
  return [...ids];
}

/** Deck で使うアイコンをすべて素材集にそろえる（取得できないものはエラーの一覧で返す） */
export async function ensureDeckIcons(deck: { slides: unknown[]; symbols?: { icons: string[] }[] }, opts: { fetchImpl?: typeof fetch } = {}): Promise<{ id: string; error: string }[]> {
  const errors: { id: string; error: string }[] = [];
  const have = new Set((await loadIconIndex()).map((e) => e.id));
  for (const id of iconsInDeck(deck)) {
    if (have.has(id)) continue;
    try {
      await ensureIcon(id, opts);
    } catch (e) {
      errors.push({ id, error: (e as Error).message });
    }
  }
  return errors;
}

/** 素材集の SVG を、色を塗り直した PNG にする（キャッシュ）。素材集になければ undefined。レイアウトから同期で呼ぶ */
export function iconPng(entry: IconEntry, hex: string, px = iconPngPx): string | undefined {
  const src = path.join(iconsDir(), entry.file);
  if (!existsSync(src)) return undefined;
  // 持ち込みを置き換えるとファイル名は同じまま中身が変わるので、更新時刻もキーに入れる
  const key = createHash("sha1").update(`${entry.file}|${statSync(src).mtimeMs}|${hex}|${px}`).digest("hex").slice(0, 12);
  const out = path.join(iconsDir(), "cache", `${safe(entry.id)}_${key}.png`);
  if (existsSync(out)) return out;
  if (entry.file.endsWith(".png")) return src;
  // 単色の SVG は currentColor を塗り直す（§10.2）
  const raw = readFileSync(src, "utf8").replace(/currentColor/g, hex);
  const png = new Resvg(raw, { fitTo: { mode: "width", value: px }, background: "rgba(0,0,0,0)" }).render().asPng();
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, png);
  return out;
}

/** 素材集を見るアイコンの解決（レイアウト用）。index は 1 回だけ読む */
export async function libraryIconResolver(): Promise<(id: string, hex: string) => string | undefined> {
  const idx = new Map((await loadIconIndex()).map((e) => [e.id, e]));
  return (id, hex) => {
    const e = idx.get(id);
    return e ? iconPng(e, hex) : undefined;
  };
}

/** 持ち込みアイコンの上限（SVG・PNG とも） */
export const maxImportBytes = 2 * 1024 * 1024;

export type ImportIconInput = {
  /** local:<name> の name（英小文字・数字・-） */
  name: string;
  /** ファイルの中身。url を渡したときは省略 */
  data?: Buffer;
  /** 取得元の URL（http/https）。data がなければここから取る */
  url?: string;
  /** SPDX など。ユーザー入力（必須） */
  license: string;
  /** 出典（URL や「自作」）。url を渡したときの既定は url */
  source?: string;
  memo?: string;
  keywords?: string[];
  /** 単色として、トークン色に塗り直せるようにする（SVG の色を currentColor に置き換える） */
  recolor?: boolean;
  /** 同じ名前があれば置き換える */
  replace?: boolean;
};

/** 単色 SVG の色を currentColor にする（none・url(#…) はそのまま）。色の指定がなければルートに fill="currentColor" */
export function toCurrentColor(svg: string): string {
  const isPaint = (v: string) => !/^(none|currentColor|transparent|inherit)$/i.test(v.trim()) && !/^url\(/i.test(v.trim());
  let out = svg.replace(/\b(fill|stroke)\s*=\s*(["'])([^"']*)\2/gi, (m, k: string, q: string, v: string) => (isPaint(v) ? `${k}=${q}currentColor${q}` : m));
  out = out.replace(/\b(fill|stroke)\s*:\s*([^;"'}]+)/gi, (m, k: string, v: string) => (isPaint(v) ? `${k}:currentColor` : m));
  if (!/<svg\b[^>]*\bfill\s*=/i.test(out)) out = out.replace(/<svg\b/i, '<svg fill="currentColor"');
  return out;
}

function sniff(buf: Buffer): "svg" | "png" | undefined {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  const head = buf.subarray(0, 1024).toString("utf8").replace(/^﻿/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg\b/i.test(head)) return "svg";
  return undefined;
}

/**
 * ユーザーが持ち込んだ SVG / PNG を素材集に取り込む（SPEC §10.1）。id は local:<name>。
 * ライセンスはユーザー入力をそのまま記録する（許可リストの対象外。持ち込んだ人の責任）
 */
export async function importLocalIcon(input: ImportIconInput, opts: { fetchImpl?: typeof fetch } = {}): Promise<IconEntry> {
  const name = input.name.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new Error("名前は英小文字・数字・- で 40 字まで");
  const license = input.license.trim();
  if (!license) throw new Error("ライセンスを入力して（自作なら「自作」など）");
  let data = input.data;
  if (!data) {
    if (!input.url || !/^https?:\/\//i.test(input.url)) throw new Error("ファイルか http(s) の URL が必要");
    const res = await (opts.fetchImpl ?? fetch)(input.url);
    if (!res.ok) throw new Error(`取得できない（HTTP ${res.status}）`);
    data = Buffer.from(await res.arrayBuffer());
  }
  if (data.length > maxImportBytes) throw new Error(`大きすぎる（${Math.round(data.length / 1024)} KB。上限 ${maxImportBytes / 1024 / 1024} MB）`);
  const kind = sniff(data);
  if (!kind) throw new Error("SVG か PNG だけ取り込める");
  const id = `local:${name}`;
  const index = await loadIconIndex();
  const prev = index.find((x) => x.id === id);
  if (prev && !input.replace) throw new Error(`${id} はもうある（置き換えるなら「置き換える」を選ぶ）`);
  let body: Buffer = data;
  if (kind === "svg") {
    let svg = data.toString("utf8");
    // スクリプト・外部参照は持ち込まない（描画は resvg だが、GUI でも表示するため）
    if (/<script\b|\son\w+\s*=|<foreignObject\b/i.test(svg)) throw new Error("スクリプトを含む SVG は取り込めない");
    if (input.recolor !== false) svg = toCurrentColor(svg);
    try {
      new Resvg(svg).render();
    } catch (e) {
      throw new Error(`SVG を描画できない: ${(e as Error).message}`);
    }
    body = Buffer.from(svg);
  }
  const file = `${safe(id)}.${kind}`;
  await mkdir(iconsDir(), { recursive: true });
  await writeFile(path.join(iconsDir(), file), body);
  const keywords = (input.keywords?.length ? input.keywords : name.split("-")).map((k) => k.trim()).filter(Boolean);
  const e = IconEntry.parse({
    id,
    keywords,
    source: input.source?.trim() || input.url || "持ち込み",
    license,
    ...(input.memo?.trim() ? { memo: input.memo.trim() } : {}),
    ...(prev ? { usedCount: prev.usedCount, ...(prev.lastUsed ? { lastUsed: prev.lastUsed } : {}) } : {}),
    file,
  });
  await saveIndex([...index.filter((x) => x.id !== id), e]);
  return e;
}

/** 素材集にあるアイコンのファイル（GUI のサムネイル用） */
export async function iconFile(id: string): Promise<string | undefined> {
  const e = (await loadIconIndex()).find((x) => x.id === id);
  const f = e && path.join(iconsDir(), e.file);
  return f && existsSync(f) ? f : undefined;
}
