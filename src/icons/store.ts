// アイコンの取得・保存・描画用 PNG（SPEC §10）。
// - 検索: ローカルの素材集を先に（usedCount の多い順）、次に Iconify（許可したライセンスのみ）
// - 使うアイコンは素材集（~/.config/mzslide/icons/）に SVG で取り込む。レイアウトはネットワークを使わず、素材集だけを見る
// - 描画・書き出し用に、色ごとの PNG（resvg、256px）を作ってキャッシュする
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
export function iconsInDeck(deck: { slides: unknown[] }): string[] {
  const ids = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "icon" && typeof x === "string") ids.add(x);
        else if (k !== "variants" && k !== "proposedSplit") walk(x);
      }
    }
  };
  walk(deck.slides);
  return [...ids];
}

/** Deck で使うアイコンをすべて素材集にそろえる（取得できないものはエラーの一覧で返す） */
export async function ensureDeckIcons(deck: { slides: unknown[] }, opts: { fetchImpl?: typeof fetch } = {}): Promise<{ id: string; error: string }[]> {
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
  const key = createHash("sha1").update(`${entry.file}|${hex}|${px}`).digest("hex").slice(0, 12);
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
