// 発表モードの動きの検証（docs/SPEC.md §15.1）。
//   pnpm tsx scripts/verify-motion.ts <deckDir>... [--mid "n:t,t;n:t"] [--out dir]
// 1. 全コマを前後どちら向きにもめくり、動きを終わらせた画面が、そのコマを直接開いた画面とピクセル単位で一致するか（違えば両方を out に保存する）
// 2. 連打しても最後のコマが正しく出て、前のコマの複製・線のマスクが残らないか
// 3. --mid: 指定のコマへ進む途中（t ms 時点）の画面を out に保存する（目で確かめる用）
// Deck は一時ディレクトリに複製してから開く（GUI サーバが書き込んでも元を変えない）。
import { cp, mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium, type BrowserContext, type Page } from "playwright";
import { startServer } from "../src/server/index.js";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { mid: { type: "string" }, out: { type: "string" } } });
if (!positionals.length) {
  console.error("usage: tsx scripts/verify-motion.ts <deckDir>... [--mid '4:150,300;9:200'] [--out dir]");
  process.exit(2);
}
const out = path.resolve(values.out ?? "out/motion");
const browser = await chromium.launch();
const view = { width: 960, height: 540 };
let failed = false;

async function open(ctx: BrowserContext, url: string, errors: string[]): Promise<Page> {
  const p = await ctx.newPage();
  p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(url);
  await p.addStyleTag({ content: "#help{display:none!important}" });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(200);
  return p;
}
const settle = (p: Page) =>
  p.evaluate(async () => {
    // 部品の中（Shadow DOM）の動きは document.getAnimations に含まれない
    const inner = [...document.querySelectorAll(".frame .c")].flatMap((c) => c.shadowRoot?.getAnimations() ?? []);
    for (const a of [...document.getAnimations(), ...inner]) a.finish();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { left: document.querySelectorAll(".ghost, mask").length, hash: location.hash };
  });

let port = 5300;
for (const src of positionals) {
  const name = path.basename(path.resolve(src));
  const dir = await mkdtemp(path.join(os.tmpdir(), "mzslide-motion-"));
  await cp(src, dir, { recursive: true, filter: (f) => !/[\\/]out$/.test(f) });
  const srv = await startServer({ dir, port: ++port, log: () => {} });
  const base = `${srv.url}/api/present`;
  const errors: string[] = [];
  // 比べる側は別の文脈で開く（同じ文脈だと BroadcastChannel で一緒にめくられる）
  const ctx = await browser.newContext({ viewport: view });
  const ref = await open(await browser.newContext({ viewport: view }), base + "#1", errors);
  const p = await open(ctx, base + "#1", errors);
  const N = await p.evaluate(() => document.querySelectorAll("section.slide").length);
  const fresh = async (n: number) => {
    await ref.evaluate((n) => (location.hash = "#" + n), n);
    await ref.waitForTimeout(60);
    return ref.screenshot();
  };
  const bad: string[] = [];
  for (const dir of [1, -1]) {
    for (let s = 0; s < N - 1; s++) {
      const n = dir > 0 ? s + 2 : N - s - 1;
      await p.keyboard.press(dir > 0 ? "ArrowRight" : "ArrowLeft");
      const st = await settle(p);
      const got = await p.screenshot();
      const want = await fresh(n);
      const same = got.equals(want);
      if (!same) {
        await mkdir(path.join(out, name), { recursive: true });
        await writeFile(path.join(out, name, `diff-${n}-anim.png`), got);
        await writeFile(path.join(out, name, `diff-${n}-fresh.png`), want);
      }
      if (!same || st.left || st.hash !== "#" + n) bad.push(`${dir > 0 ? "→" : "←"}${n}${same ? "" : " 画面が違う"}${st.left ? " 残り" + st.left : ""}`);
    }
  }
  await p.evaluate(() => (location.hash = "#1"));
  await p.waitForTimeout(80);
  const k = Math.min(10, N - 1);
  for (let i = 0; i < k; i++) await p.keyboard.press("ArrowRight");
  await p.waitForTimeout(1500);
  const st = await settle(p);
  if (st.left || st.hash !== "#" + (k + 1) || !(await p.screenshot()).equals(await fresh(k + 1))) bad.push(`連打 ${JSON.stringify(st)}`);

  if (values.mid) {
    await mkdir(path.join(out, name), { recursive: true });
    for (const item of values.mid.split(";")) {
      const [n, ts] = item.split(":");
      for (const t of (ts ?? "180").split(",").map(Number)) {
        // 止めた動きは合成スレッド側に反映されないことがあるので、CDP で再生速度を 0 にしてから時刻を指定する
        const q = await open(ctx, `${base}#${Number(n) - 1}`, errors);
        const cdp = await ctx.newCDPSession(q);
        await cdp.send("Animation.enable");
        await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
        await q.keyboard.press("ArrowRight");
        await q.evaluate((t) => [...document.getAnimations(), ...[...document.querySelectorAll(".frame .c")].flatMap((c) => c.shadowRoot?.getAnimations() ?? [])].forEach((a) => (a.currentTime = t)), t);
        await q.waitForTimeout(120);
        await writeFile(path.join(out, name, `${n}_${t}.png`), await q.screenshot());
        await q.close();
      }
    }
  }
  console.log(`${name}: ${N} コマ、${2 * (N - 1)} 回めくった。${bad.length ? "NG: " + bad.join(", ") : "すべて一致"}${errors.length ? "\n  エラー: " + errors.join(" / ") : ""}`);
  if (bad.length || errors.length) failed = true;
  await ctx.close();
  await srv.close();
}
await browser.close();
if (values.mid) console.log(`途中の画面: ${out}`);
process.exit(failed ? 1 : 0);
