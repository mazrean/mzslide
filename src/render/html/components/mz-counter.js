// 同梱の部品: 数を大きく見せるカウンタ。めくったときに数え上げる。
//   visual: { component: { name: mz-counter, props: { value: 2080, label: フォロワー, goal: 2000 } } }
// 属性: value（数） / label / prefix / suffix / goal（目標。棒を出し、届いていれば「達成」） / from（数え始め。既定 0）
customElements.define(
  "mz-counter",
  class extends HTMLElement {
    connectedCallback() {
      if (!this.shadowRoot) {
        this.attachShadow({ mode: "open" }).innerHTML = `<style>
:host{font-family:var(--mz-sans);color:var(--mz-text)}
.box{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6pt;white-space:nowrap}
.num{font-size:var(--mz-size-display);font-weight:700;line-height:1.1;color:var(--mz-navy);font-variant-numeric:tabular-nums}
.unit{font-size:var(--mz-size-body)}
.label{font-size:var(--mz-size-body);line-height:1.3}
.goal{width:60%;display:flex;flex-direction:column;align-items:center;gap:6pt;font-size:var(--mz-size-sub)}
.bar{width:100%;height:8pt;background:var(--mz-white)}
.fill{height:100%;background:var(--mz-navy)}
.done{color:var(--mz-red);font-weight:700}
[hidden]{display:none}
</style><div class="box"><div class="num"><span class="unit pre"></span><span class="v"></span><span class="unit suf"></span></div><div class="label"></div><div class="goal"><div class="bar"><div class="fill"></div></div><div class="gt"></div></div></div>`;
        this.addEventListener("mz-play", (e) => this.play(e.detail));
        this.addEventListener("mz-stop", () => this.stop());
      }
      this.show(this.value);
    }
    disconnectedCallback() {
      this.stop();
    }
    get value() {
      return Number(this.getAttribute("value")) || 0;
    }
    /** 数 v のときの見た目。動いていないときは value（PNG と同じ） */
    show(v) {
      const $ = (c) => this.shadowRoot.querySelector(c);
      const attr = (k) => this.getAttribute(k) ?? "";
      const digits = (attr("value").split(".")[1] ?? "").length;
      const num = (x) => x.toLocaleString("ja-JP", { minimumFractionDigits: digits, maximumFractionDigits: digits });
      $(".pre").textContent = attr("prefix");
      $(".suf").textContent = attr("suffix");
      $(".v").textContent = num(v);
      $(".label").textContent = attr("label");
      $(".label").hidden = !this.hasAttribute("label");
      const goal = Number(attr("goal"));
      $(".goal").hidden = !(goal > 0);
      if (!(goal > 0)) return;
      $(".fill").style.width = `${Math.max(0, Math.min(1, v / goal)) * 100}%`;
      $(".gt").textContent = v >= goal ? "達成" : `目標 ${goal.toLocaleString("ja-JP")}`;
      $(".gt").classList.toggle("done", v >= goal);
    }
    play({ duration, delay, from }) {
      this.stop();
      const a = Number(from ? from.value : this.getAttribute("from")) || 0;
      const b = this.value;
      if (a === b) return;
      // 見た目を変えないアニメーションを時計にする（発表モードが終わらせれば、数も最後になる）
      const clock = (this.clock = this.animate([{}, {}], { duration, delay, easing: "cubic-bezier(.22,1,.36,1)", fill: "both" }));
      const tick = () => {
        if (this.clock !== clock) return;
        if (clock.playState === "finished") return this.stop();
        const p = clock.effect.getComputedTiming().progress ?? 0;
        this.show(a + (b - a) * p);
        requestAnimationFrame(tick);
      };
      clock.onfinish = () => this.clock === clock && this.stop();
      tick();
    }
    stop() {
      if (!this.clock) return;
      const c = this.clock;
      this.clock = null;
      c.cancel();
      this.show(this.value);
    }
  },
);
