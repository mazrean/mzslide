// 元スライド画像を SpeakerDeck から取得して fixtures/<name>/reference/ に保存する。
// 個人利用の参照用。リポジトリには含めない（.gitignore 済み）。
// usage: pnpm fetch:reference [name]
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const SOURCES: Record<string, string> = {
  godebug: "https://speakerdeck.com/mazrean/go127party",
  // M2 のパターン集・評価用（SPEC 付録 B）
  gocon2026: "https://speakerdeck.com/mazrean/gocon2026-timetable",
  k8s: "https://speakerdeck.com/mazrean/n-study202609",
  anime: "https://speakerdeck.com/mazrean/engineers-anime-2026",
};

async function main() {
  const names = process.argv.slice(2);
  for (const name of names.length ? names : Object.keys(SOURCES)) {
    const url = SOURCES[name];
    if (!url) throw new Error(`unknown fixture: ${name}`);
    const html = await (await fetch(url)).text();
    const m = html.match(/files\.speakerdeck\.com\/presentations\/([0-9a-f]+)\/slide_\d+\.jpg/);
    if (!m) throw new Error(`presentation id not found: ${url}`);
    const dir = path.join("fixtures", name, "reference");
    await mkdir(dir, { recursive: true });
    for (let n = 0; ; n++) {
      const res = await fetch(`https://files.speakerdeck.com/presentations/${m[1]}/slide_${n}.jpg`);
      if (!res.ok) break;
      await writeFile(path.join(dir, `slide_${n}.jpg`), Buffer.from(await res.arrayBuffer()));
      console.log(`${dir}/slide_${n}.jpg`);
    }
  }
}
await main();
