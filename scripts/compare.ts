// 元スライド画像・プレビュー PNG・（あれば）Google スライドのサムネイルを横に並べた比較画像を作る。
// usage: pnpm tsx scripts/compare.ts <deckDir> [--diff]
//   入力: <deckDir>/reference/slide_<n>.jpg, <deckDir>/out/*.png, <deckDir>/out/gslides/*.png
//   出力: <deckDir>/out/compare/<id>.png と sheet.png
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import YAML from "yaml";

const dir = path.resolve(process.argv[2] ?? "fixtures/godebug");
const diff = process.argv.includes("--diff");
const map = YAML.parse(await readFile(path.join(dir, "reference-map.yaml"), "utf8")) as Record<string, number>;
const outDir = path.join(dir, "out");
const cmpDir = path.join(outDir, "compare");
await mkdir(cmpDir, { recursive: true });
const pngs = readdirSync(outDir).filter((f) => f.endsWith(".png"));
const gsDir = path.join(outDir, "gslides");
const url = (f: string) => pathToFileURL(f).href;

const rows: { id: string; cols: { label: string; src: string }[] }[] = [];
for (const f of pngs.sort()) {
  const id = f.replace(/^\d+_/, "").replace(/\.png$/, "");
  const cols = [] as { label: string; src: string }[];
  const n = map[id];
  if (n !== undefined && existsSync(path.join(dir, "reference", `slide_${n}.jpg`))) cols.push({ label: `元資料 #${n + 1}`, src: path.join(dir, "reference", `slide_${n}.jpg`) });
  cols.push({ label: `プレビュー ${id}`, src: path.join(outDir, f) });
  if (existsSync(path.join(gsDir, f))) cols.push({ label: `Google スライド`, src: path.join(gsDir, f) });
  rows.push({ id, cols });
}

const find = (r: (typeof rows)[number], prefix: string) => r.cols.find((c) => c.label.startsWith(prefix));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 400 } });
const css = `body{margin:0;background:#333;color:#fff;font:14px sans-serif}.row{display:flex;gap:8px;padding:8px}.c{flex:1}.c img{width:100%;display:block}.c div{padding:2px 0}
.ov{position:relative}.ov img+img{position:absolute;inset:0;mix-blend-mode:difference}`;
for (const r of rows) {
  const pair = (label: string, a?: { src: string }, b?: { src: string }) =>
    a && b ? `<div class="c"><div>${label}</div><div class="ov"><img src="${url(a.src)}"><img src="${url(b.src)}"></div></div>` : "";
  const ovl = diff ? pair("差分（元資料 − プレビュー）", find(r, "元資料"), find(r, "プレビュー")) + pair("差分（プレビュー − Google スライド）", find(r, "プレビュー"), find(r, "Google")) : "";
  const html = `<style>${css}</style><div class="row">${r.cols.map((c) => `<div class="c"><div>${c.label}</div><img src="${url(c.src)}"></div>`).join("")}${ovl}</div>`;
  const tmp = path.join(cmpDir, `_${r.id}.html`);
  await writeFile(tmp, html);
  await page.goto(url(tmp));
  await page.locator(".row").screenshot({ path: path.join(cmpDir, `${r.id}.png`) });
}
const sheet = `<style>${css}</style>${rows.map((r) => `<div class="row">${r.cols.map((c) => `<div class="c"><div>${c.label}</div><img src="${url(c.src)}"></div>`).join("")}</div>`).join("")}`;
await writeFile(path.join(cmpDir, "_sheet.html"), sheet);
await page.goto(url(path.join(cmpDir, "_sheet.html")));
await page.screenshot({ path: path.join(cmpDir, "sheet.png"), fullPage: true });
await browser.close();
console.log(path.join(cmpDir, "sheet.png"));
