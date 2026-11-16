// GUI のプレビュー HTML。LayoutIR → HTML は PNG 化と同じ関数を使い、フォント・画像はサーバ経由の URL にする。
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { DeckIR } from "../core/layout/ir.js";
import { deckHtml } from "../render/html/index.js";

const require = createRequire(import.meta.url);

/** /fonts/<name>/... → @fontsource のファイル */
export const fontPackages: Record<string, string> = {
  arimo: "@fontsource/arimo",
  "noto-sans-jp": "@fontsource/noto-sans-jp",
  "roboto-mono": "@fontsource/roboto-mono",
};

export function fontFile(name: string, rest: string): string | undefined {
  const pkg = fontPackages[name];
  if (!pkg || rest.includes("..")) return undefined;
  const root = path.dirname(require.resolve(`${pkg}/package.json`));
  const f = path.join(root, rest);
  return f.startsWith(root) && existsSync(f) ? f : undefined;
}

export function emojiFontFile(): string | undefined {
  const f = path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"), "mzslide", "fonts", "NotoColorEmoji-Regular.ttf");
  return existsSync(f) ? f : undefined;
}

const fontCss = () => [
  "/fonts/arimo/400.css",
  "/fonts/arimo/700.css",
  "/fonts/noto-sans-jp/400.css",
  "/fonts/noto-sans-jp/700.css",
  "/fonts/roboto-mono/400.css",
  ...(emojiFontFile() ? ["/fonts/emoji.css"] : []),
];

/** その場編集: 文字をダブルクリックすると、親（GUI）に要素 ID を知らせる */
const editScript = `<style>
.slide{margin:0 auto 12px;box-shadow:0 1px 4px rgba(0,0,0,.25)}
body{background:transparent;padding:0}
.slide .t[data-edit]{cursor:text}
.slide .t[data-edit]:hover{outline:1px dashed rgba(48,163,179,.9);outline-offset:1px}
</style><script>
for (const t of document.querySelectorAll(".slide .t[data-id]")) {
  t.setAttribute("data-edit", "");
  t.addEventListener("dblclick", (ev) => {
    const r = t.getBoundingClientRect();
    parent.postMessage({ type: "mzslide:edit", elementId: t.dataset.id, step: t.closest(".slide").dataset.slide, rect: { x: r.x, y: r.y, w: r.width, h: r.height } }, "*");
    ev.preventDefault();
  });
}
const report = () => parent.postMessage({ type: "mzslide:height", height: document.documentElement.scrollHeight }, "*");
document.fonts.ready.then(report);
addEventListener("resize", report);
</script>`;

/** スライド 1 枚（段階表示はすべての段階を縦に並べる）のプレビュー HTML */
export function previewHtml(ir: DeckIR, slideId: string, assetUrl: (src: string) => string): string {
  const sub = { ...ir, slides: ir.slides.filter((s) => s.slideId === slideId) };
  return deckHtml(sub, { fontCss: fontCss(), imageUrl: (src) => (src.startsWith("data:") ? src : assetUrl(src)) }).replace("</body>", `${editScript}</body>`);
}
