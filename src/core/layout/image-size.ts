import { readFileSync } from "node:fs";

/** PNG / JPEG / SVG の画素サイズを読む（依存を増やさないための最小実装） */
export function imageSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) {
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1]!;
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  const head = b.subarray(0, 2048).toString("utf8");
  if (head.includes("<svg")) {
    const vb = head.match(/viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/);
    if (vb) return { w: Number(vb[1]), h: Number(vb[2]) };
    const w = head.match(/\bwidth="([\d.]+)/);
    const h = head.match(/\bheight="([\d.]+)/);
    if (w && h) return { w: Number(w[1]), h: Number(h[1]) };
  }
  throw new Error(`画像サイズを読めない: ${file}`);
}

/** box に contain で収める */
export function fitContain(
  img: { w: number; h: number },
  box: { x: number; y: number; w: number; h: number },
  align: "center" | "top" = "center",
) {
  const s = Math.min(box.w / img.w, box.h / img.h);
  const w = img.w * s;
  const h = img.h * s;
  return { x: box.x + (box.w - w) / 2, y: align === "top" ? box.y : box.y + (box.h - h) / 2, w, h };
}
