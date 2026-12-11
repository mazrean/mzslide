// 発表モードの動き（ブラウザで実行する。src/server/present.ts がそのまま <script> に埋め込む）。
// 前後のコマを比べて、同じ対応キー（data-k）で中身も同じ要素は位置・大きさ・色を補間する（FLIP）。
// それ以外は、前のコマの複製（ghost）を薄く消しながら、新しい要素を対象の種類（data-t）に応じて出す。
// 動き終わったときの見た目は、動きのないコマ（＝PNG）と同じ。時間や緩急は tokens.ts の motion から受け取る。
// eslint-disable-next-line no-unused-vars
function mzMotion(M) {
  "use strict";
  const PX = 4 / 3; // pt → CSS px
  const NS = "http://www.w3.org/2000/svg";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let cleanups = [];
  let seq = 0;

  const scaleOf = (sec) => sec.getBoundingClientRect().width / sec.offsetWidth || 1;
  const rectIn = (el, sr, k) => {
    const r = el.getBoundingClientRect();
    return { x: (r.left - sr.left) / k, y: (r.top - sr.top) / k, w: r.width / k, h: r.height / k };
  };
  const isText = (el) => el.classList.contains("t");
  const isComp = (el) => el.classList.contains("c");
  const isLine = (el) => el.classList.contains("full");
  /** 中身が同じか（違えば補間せずに入れ替える） */
  const sig = (el) =>
    isComp(el)
      ? "c:" + el.tagName
      : isText(el)
      ? "t:" + el.textContent
      : el.tagName === "IMG"
        ? "i:" + el.getAttribute("src")
        : isLine(el)
          ? "l:" + [...el.querySelectorAll("polyline")].map((p) => p.getAttribute("points") + "/" + p.getAttribute("stroke-dasharray")).join("|")
          : "s:" + el.dataset.shape;
  /** 色を持つ部分（文字は run の span、図形は SVG の中の形） */
  const painted = (el) => (isText(el) ? [...el.querySelectorAll("span")] : el.tagName === "svg" ? [...el.querySelectorAll("rect,ellipse,polygon,polyline")] : []);
  const paints = (el) =>
    painted(el).map((n) => {
      const cs = getComputedStyle(n);
      // 太さも補間する（同梱フォントは可変ではないので、途中で切り替わる）
      return n.tagName === "SPAN" ? { color: cs.color, fontWeight: cs.fontWeight } : { fill: cs.fill, stroke: cs.stroke };
    });

  /** 今のコマの要素を記録する（めくる直前に呼ぶ） */
  const capture = (sec) => {
    if (!sec) return null;
    const sr = sec.getBoundingClientRect();
    const k = scaleOf(sec);
    const items = new Map();
    for (const el of sec.querySelectorAll("[data-k]")) items.set(el.dataset.k, { r: rectIn(el, sr, k), sig: sig(el), paints: paints(el), attrs: isComp(el) ? Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])) : null });
    return { items, bg: sec.style.background, ghost: sec.cloneNode(true) };
  };
  /** 表示していないコマ（目次の前の版）の色だけを記録する */
  const colorsOf = (sec) => {
    const items = new Map();
    for (const el of sec.querySelectorAll("[data-k]")) items.set(el.dataset.k, { sig: sig(el), paints: paints(el) });
    return items;
  };

  /** 動きを全部終わらせ、前のコマの複製を片付ける（連打したときも最後のコマが正しく出る） */
  const settle = (frame) => {
    // 部品の中（Shadow DOM）の動きは frame.getAnimations に含まれない
    const inner = [...frame.querySelectorAll(".c")].flatMap((c) => (c.shadowRoot ? c.shadowRoot.getAnimations() : []));
    for (const a of [...frame.getAnimations({ subtree: true }), ...inner]) {
      try {
        a.finish();
      } catch {}
    }
    for (const f of cleanups.splice(0)) f();
    for (const c of frame.querySelectorAll(".c")) c.dispatchEvent(new CustomEvent("mz-stop"));
    for (const g of frame.querySelectorAll(":scope > .ghost")) g.remove();
  };

  const tween = (el, from, opts) => {
    const to = paints(el);
    const nodes = painted(el);
    if (from.length !== to.length) return false;
    let any = false;
    nodes.forEach((n, i) => {
      const a = {};
      const b = {};
      for (const p of Object.keys(to[i])) {
        const f = from[i][p];
        const t = to[i][p];
        if (f === t || f === "none" || t === "none" || f === undefined) continue;
        a[p] = f;
        b[p] = t;
      }
      if (!Object.keys(a).length) return;
      any = true;
      anim(n, [a, b], opts);
    });
    return any;
  };

  const morph = (el, old, sr, k) => {
    const now = rectIn(el, sr, k);
    const dx = old.r.x - now.x;
    const dy = old.r.y - now.y;
    const sy = now.h ? old.r.h / now.h : 1;
    // 文字は縦横同じ倍率（行の高さで決める）。図形・画像は箱に合わせる
    const sx = isText(el) ? sy : now.w ? old.r.w / now.w : 1;
    const opts = { duration: M.morph.duration, easing: M.morph.easing };
    if (Math.abs(dx) + Math.abs(dy) > 0.5 || Math.abs(sx - 1) > 0.005 || Math.abs(sy - 1) > 0.005) {
      anim(
        el,
        [
          { transformOrigin: "0 0", transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})` },
          { transformOrigin: "0 0", transform: "none" },
        ],
        opts,
      );
    }
    tween(el, old.paints, opts);
  };

  /** 対象の種類ごとの出方 */
  const entrance = (el) => {
    const t = el.dataset.t || "";
    if (t.startsWith("edge:")) {
      if (isLine(el)) return "draw";
      if (/Arrow$/.test(el.dataset.shape || "")) return "wipe";
      return "after";
    }
    if (t.startsWith("annot:") || t.startsWith("callout:")) return "pop";
    if (t.startsWith("node:") || t.startsWith("group:")) return "grow";
    if (t.startsWith("bullet:") || t.startsWith("line:")) return "rise";
    return "fade";
  };

  /**
   * すべての動きはここを通す。画像（<img>）には、最初のキーフレームにごく小さな縮小を混ぜる。
   * Chrome は初めて描く画像を不透明度や平行移動だけで動かすと、動き終わっても縮小を粗い補間のまま描き続ける
   * （同じ画像の別の要素にも残る）。拡大縮小を含む動きなら、終わったときに描き直す。
   */
  const anim = (el, frames, opts) => {
    if (el.tagName === "IMG") {
      const f0 = { ...frames[0] };
      f0.transform = (f0.transform && f0.transform !== "none" ? f0.transform + " " : "") + `scale(${M.imageNudge})`;
      if (!f0.transformOrigin) f0.transformOrigin = "50% 50%";
      frames = [f0, ...frames.slice(1).map((f) => ({ transform: "none", ...f, ...(f0.transformOrigin && !f.transformOrigin ? { transformOrigin: f0.transformOrigin } : {}) }))];
    }
    return el.animate(frames, { fill: "backwards", ...opts });
  };

  const fadeIn = (el, delay, duration = M.fadeIn.duration) => anim(el, [{ opacity: 0 }, { opacity: 1 }], { duration, delay, easing: "ease-out" });

  /** 線を始点から引く。点線でも形を崩さないよう、線そのものではなくマスクを伸ばす */
  const drawLine = (svg, delay) => {
    const pl = svg.querySelector("polyline");
    if (!pl) return fadeIn(svg, delay);
    const id = "mz-draw-" + ++seq;
    const vb = svg.viewBox.baseVal;
    const mask = document.createElementNS(NS, "mask");
    mask.setAttribute("id", id);
    mask.setAttribute("maskUnits", "userSpaceOnUse");
    for (const [a, v] of [["x", vb.x], ["y", vb.y], ["width", vb.width], ["height", vb.height]]) mask.setAttribute(a, String(v));
    const m = document.createElementNS(NS, "polyline");
    m.setAttribute("points", pl.getAttribute("points") || "");
    m.setAttribute("fill", "none");
    m.setAttribute("stroke", "#fff");
    m.setAttribute("stroke-width", String((Number(pl.getAttribute("stroke-width")) || 1) * M.draw.maskWidth));
    m.setAttribute("stroke-linejoin", "round");
    m.setAttribute("pathLength", "1");
    m.setAttribute("stroke-dasharray", "1 1");
    m.setAttribute("stroke-dashoffset", "1");
    mask.appendChild(m);
    svg.insertBefore(mask, svg.firstChild);
    pl.setAttribute("mask", `url(#${id})`);
    let done = false;
    const clean = () => {
      if (done) return;
      done = true;
      pl.removeAttribute("mask");
      mask.remove();
    };
    cleanups.push(clean);
    const a = m.animate([{ strokeDashoffset: "1px" }, { strokeDashoffset: "0px" }], { duration: M.draw.duration, delay, easing: M.draw.easing, fill: "both" });
    a.onfinish = clean;
    for (const head of svg.querySelectorAll("polygon")) fadeIn(head, delay + M.draw.duration * M.draw.headAt, M.draw.headDuration);
  };

  /**
   * めくった直後に呼ぶ。frame の先頭が新しいコマ。
   * opt.step: 同じスライドの段階どうし（対象ごとの出方と時間差を使う）
   * opt.pre: 前の目次の色（目次の「今の章」を前の章から移す）
   */
  const play = (frame, cap, opt = {}) => {
    if (reduced || !cap) return;
    const sec = frame.firstElementChild;
    if (!sec) return;
    const sr = sec.getBoundingClientRect();
    const k = scaleOf(sec);

    // 前のコマの複製を上に重ねて消す。背景が同じなら背景は透かす
    const ghost = cap.ghost;
    ghost.classList.add("ghost");
    ghost.removeAttribute("data-slide");
    ghost.style.transform = sec.style.transform;
    ghost.style.pointerEvents = "none";
    const sameBg = cap.bg === sec.style.background;
    if (sameBg) ghost.style.background = "transparent";
    frame.appendChild(ghost);

    const kept = new Set();
    const enter = [];
    for (const el of sec.querySelectorAll("[data-k]")) {
      const key = el.dataset.k;
      const old = cap.items.get(key);
      if (old && old.sig === sig(el)) {
        kept.add(key);
        morph(el, old, sr, k);
        continue;
      }
      const pre = !old && opt.pre ? opt.pre.get(key) : null;
      if (pre && pre.sig === sig(el)) {
        // 目次: いったん前の目次の色で出してから、今の章の色へ
        const d = M.fadeIn.delay;
        fadeIn(el, d);
        tween(el, pre.paints, { duration: M.agenda.duration, delay: d + M.fadeIn.duration, easing: M.easeOut });
        continue;
      }
      enter.push(el);
    }
    for (const g of ghost.querySelectorAll("[data-k]")) if (kept.has(g.dataset.k)) g.style.visibility = "hidden";
    // 部品に「めくられた」と知らせる。前のコマに同じ部品があれば、そのときの属性も渡す（数を前の値から数えるなど）
    for (const c of sec.querySelectorAll(".c")) {
      const old = cap.items.get(c.dataset.k);
      c.dispatchEvent(new CustomEvent("mz-play", { detail: { ...M.component, step: Number(c.dataset.step), from: old && old.sig === sig(c) ? old.attrs : null } }));
    }
    const out = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: sameBg ? M.fadeOut.duration : M.backdrop.duration, easing: "ease-out", fill: "forwards" });
    out.onfinish = () => ghost.remove();

    if (!opt.step) {
      // 別のスライドへ: 新しい要素は静かに出す（読む邪魔をしない）
      for (const el of enter) fadeIn(el, M.fadeIn.delay);
      return;
    }

    // 段階表示: 対象ごとにまとめ、出てきた順に少しずつずらす
    const order = [];
    const groups = new Map();
    for (const el of enter) {
      const t = el.dataset.t || "#" + el.dataset.k;
      if (!groups.has(t)) {
        groups.set(t, []);
        order.push(t);
      }
      groups.get(t).push(el);
    }
    order.forEach((t, i) => {
      const els = groups.get(t);
      const st = Math.min(i * M.stagger.step, M.stagger.max);
      // 拡大・はずみの中心は、対象全体（線を除く）の中心
      const boxes = els.filter((e) => !isLine(e)).map((e) => rectIn(e, sr, k));
      const L = Math.min(...boxes.map((b) => b.x));
      const T = Math.min(...boxes.map((b) => b.y));
      const cx = (L + Math.max(...boxes.map((b) => b.x + b.w))) / 2;
      const cy = (T + Math.max(...boxes.map((b) => b.y + b.h))) / 2;
      for (const el of els) {
        const how = entrance(el);
        const r = rectIn(el, sr, k);
        const origin = `${cx - r.x}px ${cy - r.y}px`;
        if (how === "draw") drawLine(el, M.draw.delay + st);
        else if (how === "wipe") {
          const from = el.dataset.shape === "downArrow" ? "inset(0px 0px 100% 0px)" : "inset(0px 100% 0px 0px)";
          anim(el, [{ clipPath: from }, { clipPath: "inset(0px 0px 0% 0px)" }], { duration: M.draw.duration, delay: M.draw.delay + st, easing: M.draw.easing });
        } else if (how === "after") fadeIn(el, M.draw.delay + st + M.draw.duration * M.draw.labelAt);
        else if (how === "rise")
          anim(el, [{ opacity: 0, transform: `translateY(${M.rise.offset * PX}px)` }, { opacity: 1, transform: "none" }], { duration: M.rise.duration, delay: M.rise.delay + st, easing: M.easeOut });
        else if (how === "grow" || how === "pop") {
          const P = how === "grow" ? M.grow : M.pop;
          anim(
            el,
            [
              { opacity: 0, transformOrigin: origin, transform: `scale(${P.from})` },
              { opacity: 1, transformOrigin: origin, transform: "none" },
            ],
            { duration: P.duration, delay: P.delay + st, easing: P.easing || M.easeOut },
          );
        } else fadeIn(el, M.fadeIn.delay + st);
      }
    });
  };

  return { capture, colorsOf, settle, play, reduced };
}
