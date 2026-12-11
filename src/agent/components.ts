// AI が書く部品（Web Component。SPEC §17）。<deckDir>/components/<name>.js に置く。
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { Component } from "../core/schema/deck.js";

/** AI が書いたものの印。これがないファイル（ユーザーが書いた部品）は上書きしない */
const MARK = "// mzslide:generated";
const maxBytes = 20_000;

/**
 * 使わせない機能。部品は見た目だけのもので、通信・保存・画面の移動は要らない。
 * 部品は GUI と同じ権限で動くので、うっかりを防ぐための検査（悪意のあるコードを防ぎきるものではない）
 */
const forbidden = /\b(fetch|eval|Function|importScripts|postMessage|sendBeacon|import)\s*\(|\bnew\s+(XMLHttpRequest|WebSocket|EventSource|BroadcastChannel|SharedWorker|Worker|Function)\b|\b(localStorage|sessionStorage|indexedDB|navigator|globalThis)\s*[.[]|\bdocument\s*\.\s*cookie\b|\blocation\s*(\.|=[^=])|\bwindow\s*[.[]|^\s*(import|export)\b|https?:\/\/(?!www\.w3\.org)|<\s*(script|iframe|object|embed)\b/m;

export async function writeComponent(deckDir: string, name: string, code: string, builtins: string[]): Promise<string> {
  if (!Component.shape.name.safeParse(name).success) throw new Error("部品の名前は英小文字・数字・ハイフン（ハイフンを 1 つ以上）");
  if (builtins.includes(name)) throw new Error(`${name} は同梱の部品。別の名前にする`);
  const file = path.join(deckDir, "components", `${name}.js`);
  if (existsSync(file) && !(await readFile(file, "utf8")).startsWith(MARK)) throw new Error(`${name} はユーザーが書いた部品なので変更できない。別の名前にする`);
  if (Buffer.byteLength(code) > maxBytes) throw new Error(`長すぎる（${maxBytes} バイトまで）`);
  if (!code.includes(`customElements.define("${name}"`)) throw new Error(`customElements.define("${name}", …) がない`);
  const bad = code.match(forbidden);
  if (bad) throw new Error(`使えない機能: ${bad[0]}（部品は見た目だけ。通信・保存・外部の読み込みはできない）`);
  if (/(?<![-\w])(color|border[\w-]*|outline[\w-]*|stroke|text-decoration[\w-]*)\s*:[^;}]*--mz-green\b|stroke="var\(--mz-green/.test(code)) throw new Error("緑（--mz-green）は線・枠・文字には見づらいので使えない。絵や面だけに使う");
  if (/\binfinite\b|iterations\s*:\s*(Infinity|1e)|\bsetInterval\s*\(/.test(code)) throw new Error("動き続けるものは、話している間も視線を奪うので使えない。1 回で終わらせる");
  try {
    new vm.Script(code, { filename: `${name}.js` });
  } catch (e) {
    throw new Error(`構文の誤り: ${(e as Error).message}`);
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${MARK}\n${code.trim()}\n`);
  return file;
}
