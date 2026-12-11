// 記号（SPEC §18）→ 1 枚の PNG。図形・アイコン・右下の小さなアイコンを重ねる。
// アイコンと同じ扱い（画像 1 枚）にするので、図・文章・部品のどこでも同じ絵になる。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { color, iconPngPx } from "../core/layout/tokens.js";
import type { ConceptSymbol } from "../core/schema/deck.js";
import { symbolColor, symbolIdOf } from "../core/symbols/index.js";
import { iconsDir } from "./library.js";

type IconResolver = (id: string, hex: string) => string | undefined;

/** 図形（96×96 の枠） */
const shapes: Record<NonNullable<ConceptSymbol["shape"]>, string> = {
  circle: `<circle cx="48" cy="48" r="46"/>`,
  square: `<rect x="4" y="4" width="88" height="88" rx="12"/>`,
  hexagon: `<path d="M48 2 90 25V71L48 94 6 71V25Z"/>`,
  diamond: `<path d="M48 1 95 48 48 95 1 48Z"/>`,
  triangle: `<path d="M48 4 95 92H1Z"/>`,
  cylinder: `<path d="M8 18C8 -2 88 -2 88 18V78C88 98 8 98 8 78Z"/>`,
  document: `<path d="M14 2H60L84 26V94H14Z"/>`,
};

/** 図形の中のアイコンの位置と大きさ */
const inner = (shape: ConceptSymbol["shape"]) => (shape === "triangle" ? { x: 29, y: 44, s: 38 } : shape === "diamond" ? { x: 27, y: 27, s: 42 } : shape === "document" ? { x: 27, y: 34, s: 44 } : { x: 18, y: shape === "cylinder" ? 22 : 18, s: 60 });

/** アイコンが素材集になければ undefined。onDark: 紺地・色地の上に置く */
export function symbolPng(s: ConceptSymbol, icons: IconResolver, onDark = false): string | undefined {
  const base = color[symbolColor(s)];
  const [main, badge] = s.icons;
  // 図形なし・アイコン 1 つ・明るい地なら、アイコンそのもの
  if (!s.shape && main && !badge && !onDark) return icons(main, base);

  const plateOnDark = !s.shape && onDark; // 図形のない記号は、暗い地では白い丸に載せる
  const ink = s.shape && !onDark ? color.white : base;
  const mainSrc = main ? icons(main, ink) : undefined;
  const badgeSrc = badge ? icons(badge, base) : undefined;
  if ((main && !mainSrc) || (badge && !badgeSrc)) return undefined;

  const key = createHash("sha1").update(JSON.stringify([2, s.shape, base, ink, plateOnDark, mainSrc, badgeSrc])).digest("hex").slice(0, 16);
  const out = path.join(iconsDir(), "cache", `sym_${key}.png`);
  if (existsSync(out)) return out;

  const img = (src: string, x: number, y: number, size: number) => `<image x="${x}" y="${y}" width="${size}" height="${size}" href="data:image/png;base64,${readFileSync(src).toString("base64")}"/>`;
  const m = s.shape ? inner(s.shape) : plateOnDark ? { x: 18, y: 18, s: 60 } : badge ? { x: 0, y: 0, s: 78 } : { x: 0, y: 0, s: 96 };
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">`,
    s.shape ? `<g fill="${onDark ? color.white : base}">${shapes[s.shape]}</g>` : plateOnDark ? `<circle cx="48" cy="48" r="48" fill="${color.white}"/>` : "",
    mainSrc ? img(mainSrc, m.x, m.y, m.s) : "",
    badgeSrc ? `<circle cx="70" cy="70" r="24.5" fill="${color.white}" stroke="${base}" stroke-width="3"/>${img(badgeSrc, 52, 52, 36)}` : "",
    "</svg>",
  ].join("");
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, new Resvg(svg, { fitTo: { mode: "width", value: iconPngPx } }).render().asPng());
  return out;
}

/** "sym:<id>" も引けるようにしたアイコンの解決 */
export function symbolResolver(symbols: ConceptSymbol[], icons: IconResolver): IconResolver {
  if (!symbols.length) return icons;
  const byId = new Map(symbols.map((s) => [s.id, s]));
  return (id, hex) => {
    const sid = symbolIdOf(id);
    if (sid === undefined) return icons(id, hex);
    const s = byId.get(sid);
    return s && symbolPng(s, icons, hex === color.white);
  };
}
