// HTML → PNG（Playwright / Chromium）。フォントは @fontsource を同梱して、マシンに依存しない描画にする。
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright";
import type { DeckIR } from "../../core/layout/ir.js";
import { componentsReadyScript, deckHtml, overflowScript } from "../html/index.js";

const require = createRequire(import.meta.url);

/**
 * カラー絵文字フォント。@fontsource 版は OT-SVG で Chromium が描けないため、
 * Google Fonts の COLRv1 版（約 25MB, OFL）を初回に ~/.cache/mzslide/fonts/ へ取得する。
 */
const EMOJI_URL = "https://github.com/google/fonts/raw/main/ofl/notocoloremoji/NotoColorEmoji-Regular.ttf";
export async function emojiFontCss(): Promise<string | undefined> {
  const dir = path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"), "mzslide", "fonts");
  const ttf = path.join(dir, "NotoColorEmoji-Regular.ttf");
  if (!existsSync(ttf)) {
    try {
      console.error(`絵文字フォントを取得中: ${EMOJI_URL}`);
      const res = await fetch(EMOJI_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await mkdir(dir, { recursive: true });
      await writeFile(ttf, Buffer.from(await res.arrayBuffer()));
    } catch (e) {
      console.error(`絵文字フォントを取得できなかった（絵文字は表示されない）: ${String(e)}`);
      return undefined;
    }
  }
  const css = path.join(dir, "emoji.css");
  await writeFile(css, `@font-face{font-family:"Noto Color Emoji";src:url("${pathToFileURL(ttf).href}") format("truetype");}`);
  return pathToFileURL(css).href;
}

/** 同梱フォントの CSS（file:// URL） */
export function bundledFontCss(): string[] {
  return [
    "@fontsource/arimo/400.css",
    "@fontsource/arimo/700.css",
    "@fontsource/noto-sans-jp/400.css",
    "@fontsource/noto-sans-jp/700.css",
    "@fontsource/roboto-mono/400.css",
  ].map((m) => pathToFileURL(require.resolve(m)).href);
}

export type Overflow = { slide: string; id: string; width: number; need: number; height: number; needH: number };

export type RenderResult = { files: string[]; overflows: Overflow[] };

/** 画像を保存せずに、はみ出しだけを調べる（lint の L020） */
export async function detectOverflows(ir: DeckIR): Promise<Overflow[]> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-"));
  try {
    return (await renderPng(ir, dir, { screenshots: false })).overflows;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 1920×1080 で全スライドを PNG にする */
export async function renderPng(ir: DeckIR, outDir: string, opts: { scale?: number; only?: string[]; screenshots?: boolean } = {}): Promise<RenderResult> {
  await mkdir(outDir, { recursive: true });
  if (!opts.only) {
    // 全体ビルドでは古い PNG を消す（スライドの削除・改名に追従する）
    for (const f of await readdir(outDir)) if (/^\d+_.+\.png$/.test(f)) await rm(path.join(outDir, f));
  }
  const scale = opts.scale ?? 2; // 720pt = 960 CSS px → ×2 で 1920px
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: "chromium" }); // headless shell はカラー絵文字（COLRv1）を描けないため、通常版を使う
    const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: scale });
    const slides = opts.only ? { ...ir, slides: ir.slides.filter((s) => opts.only!.includes(s.id) || opts.only!.includes(s.slideId)) } : ir;
    const emoji = await emojiFontCss();
    const html = deckHtml(slides, { fontCss: [...bundledFontCss(), ...(emoji ? [emoji] : [])] });
    const htmlPath = path.join(outDir, "deck.html");
    await writeFile(htmlPath, html);
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(componentsReadyScript);
    const overflows = (await page.evaluate(overflowScript)) as Overflow[];
    const files: string[] = [];
    if (opts.screenshots === false) return { files, overflows };
    const sections = await page.$$("section.slide");
    for (const [i, sec] of sections.entries()) {
      const id = await sec.getAttribute("data-slide");
      // --only でも通し番号は Deck 全体のものを使う
      const no = ir.slides.findIndex((s) => s.id === id) + 1;
      const file = path.join(outDir, `${String(no || i + 1).padStart(2, "0")}_${id}.png`);
      await sec.screenshot({ path: file });
      files.push(file);
    }
    return { files, overflows };
  } finally {
    await browser?.close();
  }
}

/** ブラウザを開いたまま、何度もスライドを PNG（Buffer）にする（AI の render_slide・3 秒テスト用） */
export type Renderer = {
  render(ir: DeckIR, slideIds: string[], opts?: { scale?: number }): Promise<{ pngs: { slideId: string; id: string; png: Buffer }[]; overflows: Overflow[] }>;
  close(): Promise<void>;
};

export async function openRenderer(): Promise<Renderer> {
  const browser = await chromium.launch({ channel: "chromium" });
  const emoji = await emojiFontCss();
  const fontCss = [...bundledFontCss(), ...(emoji ? [emoji] : [])];
  const dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-r-"));
  let n = 0;
  return {
    async render(ir, slideIds, opts = {}) {
      const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: opts.scale ?? 1 });
      try {
        const sub = { ...ir, slides: ir.slides.filter((s) => slideIds.includes(s.slideId) || slideIds.includes(s.id)) };
        const htmlPath = path.join(dir, `deck_${n++}.html`);
        await writeFile(htmlPath, deckHtml(sub, { fontCss }));
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(componentsReadyScript);
        const overflows = (await page.evaluate(overflowScript)) as Overflow[];
        const pngs = [];
        for (const sec of await page.$$("section.slide")) {
          const id = (await sec.getAttribute("data-slide")) ?? "";
          const slideId = sub.slides.find((s) => s.id === id)?.slideId ?? id;
          pngs.push({ slideId, id, png: await sec.screenshot() });
        }
        return { pngs, overflows };
      } finally {
        await page.close();
      }
    },
    async close() {
      await browser.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
