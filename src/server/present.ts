// 発表モードの HTML。プレビューと同じ LayoutIR → HTML を使い、段階表示は 1 段ずつめくる。
// 2 つの表示がある: 聴衆用（スライドだけを画面いっぱい）と発表者用（今・次のスライド、ノート、経過時間）。
// 2 つの窓は BroadcastChannel で同じページを指す。
import { readFileSync } from "node:fs";
import type { DeckIR } from "../core/layout/ir.js";
import { canvas, motion } from "../core/layout/tokens.js";
import { deckHtml } from "../render/html/index.js";
import { fontCss } from "./preview.js";

export type PresentView = "audience" | "presenter";

/** 前後のコマの差分から決める動き（ブラウザ側）。素の JS のまま埋め込む */
const motionClient = readFileSync(new URL("../render/html/motion.client.js", import.meta.url), "utf8");

/** </script> を閉じられないよう、JSON を script の中に埋める */
const jsonInScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

const css = `
html,body{height:100%}
body{background:#000;overflow:hidden;color:#eee;font-family:system-ui,sans-serif}
#pool{display:none}
.frame{position:relative;overflow:hidden;background:#000}
.frame>.slide{position:absolute;left:0;top:0;transform-origin:0 0}
body.audience .frame.cur{position:absolute}
body.audience.idle{cursor:none}
body.audience.black .frame.cur>.slide{visibility:hidden}
#p-black{display:none;color:#f66}
body.black #p-black{display:inline}
#presenter{display:none;height:100%;box-sizing:border-box;padding:16px;gap:16px;grid-template-columns:3fr 2fr;grid-template-rows:auto 1fr auto}
body.presenter #presenter{display:grid}
#presenter .label{font-size:13px;color:#999;margin:0 0 6px}
#p-cur{grid-row:1/3}
#p-side{grid-row:1/3;display:flex;flex-direction:column;min-height:0}
#p-notes{flex:1;overflow:auto;white-space:pre-wrap;font-size:22px;line-height:1.6;margin-top:16px;padding:12px;background:#151515;border-radius:6px}
#p-notes.empty{color:#666;font-size:15px}
#p-bar{grid-column:1/3;display:flex;gap:16px;align-items:center;font-size:20px;font-variant-numeric:tabular-nums}
#p-bar button{font:inherit;font-size:15px;padding:6px 14px;background:#2a2a2a;color:#eee;border:1px solid #444;border-radius:6px;cursor:pointer}
#p-bar .spacer{flex:1}
#p-timer{cursor:pointer}
#p-end{color:#999;font-size:18px;display:flex;align-items:center;justify-content:center;height:100%}
#help{position:fixed;right:12px;bottom:12px;font-size:12px;color:#888;background:rgba(0,0,0,.6);padding:6px 10px;border-radius:6px;transition:opacity .6s}
#help.off{opacity:0;pointer-events:none}
`;

type Cfg = { slides: { slideId: string; step: number; type?: string; notes: string }[]; view: PresentView; w: number; h: number; motion: typeof motion };

const script = (cfg: Cfg) => `<script>
${motionClient}
(() => {
const CFG = ${jsonInScript(cfg)};
const motion = mzMotion(CFG.motion);
const N = CFG.slides.length;
const all = [...document.querySelectorAll("body > section.slide")];
const pool = document.createElement("div");
pool.id = "pool";
for (const s of all) pool.appendChild(s);
document.body.appendChild(pool);
const presenter = CFG.view === "presenter";
document.body.classList.add(CFG.view);
document.title = (presenter ? "発表者: " : "") + document.title;

const params = new URLSearchParams(location.search);
const fromHash = () => {
  const n = Number(location.hash.slice(1));
  return Number.isInteger(n) && n >= 1 ? Math.min(n, N) - 1 : null;
};
let i = fromHash();
// ?slide= で開いたときだけ、その位置を他の窓に知らせる（読み直しのときは知らせない）
const explicit = i === null && params.has("slide");
if (i === null) {
  const sid = params.get("slide");
  const k = sid ? CFG.slides.findIndex((s) => s.slideId === sid) : -1;
  i = k >= 0 ? k : 0;
}

// 表示枠: スライドを枠の大きさに合わせて拡大縮小する
const frame = (cls) => {
  const f = document.createElement("div");
  f.className = "frame " + cls;
  return f;
};
const fit = (f, maxW, maxH) => {
  const k = Math.max(0.05, Math.min(maxW / CFG.w, maxH / CFG.h));
  f.style.width = CFG.w * k + "px";
  f.style.height = CFG.h * k + "px";
  const s = f.firstElementChild;
  if (s) s.style.transform = "scale(" + k + ")";
  return k;
};
const put = (f, idx, clone) => {
  const old = f.firstElementChild;
  if (old && !clone) pool.appendChild(old);
  else if (old) old.remove();
  if (idx < 0 || idx >= N) return;
  f.appendChild(clone ? all[idx].cloneNode(true) : all[idx]);
};

const cur = frame("cur");
let next, notes, count, timer, endMsg;
if (presenter) {
  const root = document.createElement("div");
  root.id = "presenter";
  root.innerHTML = '<div id="p-cur"><p class="label">今のスライド</p></div>' +
    '<div id="p-side"><p class="label">次</p><div id="p-next"></div><p class="label" style="margin-top:16px">ノート</p><div id="p-notes"></div></div>' +
    '<div id="p-bar"><button data-go="-1">← 前</button><button data-go="1">次 →</button><span id="p-count"></span><span class="spacer"></span>' +
    '<span id="p-black">暗転中</span><span id="p-timer" title="クリックでリセット">00:00</span><span id="p-clock"></span></div>';
  document.body.appendChild(root);
  root.querySelector("#p-cur").appendChild(cur);
  next = frame("next");
  root.querySelector("#p-next").appendChild(next);
  notes = root.querySelector("#p-notes");
  count = root.querySelector("#p-count");
  timer = root.querySelector("#p-timer");
  endMsg = document.createElement("div");
  endMsg.id = "p-end";
  endMsg.textContent = "（終わり）";
  for (const b of root.querySelectorAll("[data-go]")) b.addEventListener("click", () => go(i + Number(b.dataset.go)));
  // 経過時間は窓ごとに保つ（Deck の変更で読み直しても 0 に戻さない）
  let t0 = Number(sessionStorage.getItem("mzslide:t0")) || Date.now();
  sessionStorage.setItem("mzslide:t0", String(t0));
  timer.addEventListener("click", () => { t0 = Date.now(); sessionStorage.setItem("mzslide:t0", String(t0)); tick(); });
  const pad = (n) => String(n).padStart(2, "0");
  const tick = () => {
    const s = Math.floor((Date.now() - t0) / 1000);
    timer.textContent = (s >= 3600 ? Math.floor(s / 3600) + ":" : "") + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60);
    const d = new Date();
    root.querySelector("#p-clock").textContent = pad(d.getHours()) + ":" + pad(d.getMinutes());
  };
  tick();
  setInterval(tick, 1000);
} else {
  document.body.appendChild(cur);
}

const layout = () => {
  if (presenter) {
    const side = document.querySelector("#p-side");
    const curBox = document.querySelector("#p-cur");
    fit(cur, curBox.clientWidth, curBox.clientHeight - 24);
    if (next.firstElementChild) fit(next, side.clientWidth, Math.min(side.clientHeight * 0.45, side.clientWidth * CFG.h / CFG.w));
    else { next.style.width = side.clientWidth + "px"; next.style.height = side.clientWidth * CFG.h / CFG.w + "px"; }
  } else {
    const k = fit(cur, innerWidth, innerHeight);
    cur.style.left = (innerWidth - CFG.w * k) / 2 + "px";
    cur.style.top = (innerHeight - CFG.h * k) / 2 + "px";
  }
};

const ch = "BroadcastChannel" in window ? new BroadcastChannel("mzslide-present") : null;
// 隣のコマへ動くときだけ動きを付ける（Home / End・URL・読み直しはすぐ切り替える）
let shown = null;
const go = (n, broadcast = true, anim = true) => {
  n = Math.max(0, Math.min(N - 1, n));
  motion.settle(cur);
  const from = shown;
  const animate = anim && from !== null && Math.abs(n - from) === 1;
  const cap = animate ? motion.capture(cur.firstElementChild) : null;
  i = n;
  shown = n;
  put(cur, i, false);
  if (presenter) {
    put(next, i + 1, true);
    if (i + 1 >= N) next.appendChild(endMsg);
    const t = CFG.slides[i]?.notes ?? "";
    notes.textContent = t || "（ノートなし）";
    notes.classList.toggle("empty", !t);
    const s = CFG.slides[i];
    count.textContent = (i + 1) + " / " + N + (s && s.step > 0 ? "（段階 " + (s.step + 1) + "）" : "");
  }
  history.replaceState(null, "", "#" + (i + 1));
  layout();
  if (cap) {
    const a = CFG.slides[from];
    const b = CFG.slides[n];
    let pre = null;
    // 目次へ進むとき: 前の目次の「今の章」から色を移す
    if (b.type === "agenda" && a.type !== "agenda" && n > from) {
      for (let j = n - 1; j >= 0; j--) if (CFG.slides[j].type === "agenda") { pre = motion.colorsOf(all[j]); break; }
    }
    motion.play(cur, cap, { step: a.slideId === b.slideId, pre });
  }
  if (broadcast && ch) ch.postMessage({ type: "go", i });
};
if (ch) ch.onmessage = (e) => {
  if (e.data?.type === "go") go(e.data.i, false);
  if (e.data?.type === "hello") ch.postMessage({ type: "go", i });
  if (e.data?.type === "black") document.body.classList.toggle("black", e.data.on);
};

const toggleBlack = () => {
  const on = !document.body.classList.contains("black");
  document.body.classList.toggle("black", on);
  if (ch) ch.postMessage({ type: "black", on });
};
const openPresenter = () => {
  const u = new URL(location.href);
  u.searchParams.set("view", "presenter");
  u.searchParams.delete("slide");
  window.open(u.href, "mzslide-presenter", "width=1280,height=800");
};
// 部品の中のボタンや入力欄を操作しているときは、めくらない
const inControl = (e) => e.composedPath().some((x) => x instanceof Element && x.matches("a,button,input,select,textarea,summary,video,[contenteditable],[data-interactive]") && x.getRootNode() instanceof ShadowRoot);
addEventListener("keydown", (e) => {
  if (inControl(e)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"].includes(k)) go(i + 1);
  else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"].includes(k)) go(i - 1);
  else if (k === "Home") go(0, true, false);
  else if (k === "End") go(N - 1, true, false);
  else if (k === "f" || k === "F") document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  else if (k === "b" || k === "B" || k === ".") toggleBlack();
  else if ((k === "s" || k === "S") && !presenter) openPresenter();
  else return;
  e.preventDefault();
});
if (!presenter) {
  cur.addEventListener("click", (e) => { if (!inControl(e)) go(i + 1); });
  addEventListener("contextmenu", (e) => { e.preventDefault(); go(i - 1); });
  let idle;
  addEventListener("mousemove", () => {
    document.body.classList.remove("idle");
    clearTimeout(idle);
    idle = setTimeout(() => document.body.classList.add("idle"), 2000);
  });
  const help = document.createElement("div");
  help.id = "help";
  help.textContent = "→ / Space: 次　← : 前　F: 全画面　S: 発表者用の窓　B: 暗転";
  document.body.appendChild(help);
  setTimeout(() => help.classList.add("off"), 4000);
}
addEventListener("hashchange", () => { const n = fromHash(); if (n !== null && n !== i) go(n, true, false); });
addEventListener("resize", () => { motion.settle(cur); layout(); });
document.fonts.ready.then(layout);
// 発表者用は今の位置を聞く
go(i, !presenter && explicit);
if (ch && presenter) ch.postMessage({ type: "hello" });

// Deck が変わったら（GUI で直したら）同じ位置で読み直す
try {
  const ws = new WebSocket((location.protocol === "https:" ? "wss" : "ws") + "://" + location.host + "/api/events");
  // 接続直後にも今の版が届くので、それを基準に、版が変わったときだけ
  let seen = null;
  ws.onmessage = (m) => {
    try {
      const e = JSON.parse(m.data);
      if (e.type !== "deck") return;
      if (seen !== null && e.version !== seen) location.reload();
      seen = e.version;
    } catch {}
  };
} catch {}
})();
</script>`;

/** 発表用の HTML（全スライド・全段階）。view で聴衆用 / 発表者用を切り替える */
export function presentHtml(ir: DeckIR, view: PresentView, assetUrl: (src: string) => string): string {
  const slides = ir.slides.map((s) => ({ slideId: s.slideId, step: s.step, ...(s.type ? { type: s.type } : {}), notes: s.notes ?? "" }));
  const px = (pt: number) => (pt * 4) / 3;
  return deckHtml(ir, { fontCss: fontCss(), imageUrl: (src) => (src.startsWith("data:") ? src : assetUrl(src)) })
    .replace("</head>", `<style>${css}</style></head>`)
    .replace("</body>", `${script({ slides, view, w: px(canvas.w), h: px(canvas.h), motion })}</body>`);
}
