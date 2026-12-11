// この Deck 専用の部品の例: 棒グラフ。data-step（段階）の数だけ棒を出す。
//   props: { values: "go:42,rust:30", unit: 票 }
customElements.define(
  "demo-bars",
  class extends HTMLElement {
    connectedCallback() {
      const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
      const items = (this.getAttribute("values") ?? "").split(",").map((x) => x.split(":"));
      const max = Math.max(...items.map((x) => Number(x[1])));
      const shown = Number(this.dataset.step) + 1;
      root.innerHTML = `<style>
:host{font:var(--mz-size-sub) var(--mz-sans);color:var(--mz-text)}
.g{height:100%;display:grid;grid-template-columns:max-content 1fr;gap:10pt 12pt;align-content:center;align-items:center}
.b{display:flex;align-items:center;gap:6pt}
.f{height:24pt;background:var(--mz-navy);transform-origin:0 50%}
.hide{visibility:hidden}
</style><div class="g"></div>`;
      items.forEach(([name, v], i) => {
        const row = document.createElement("div");
        row.textContent = name;
        const bar = document.createElement("div");
        bar.innerHTML = `<div class="f" style="width:${(v / max) * 80}%"></div><span></span>`;
        bar.className = "b";
        bar.lastChild.textContent = v + (this.getAttribute("unit") ?? "");
        for (const el of [row, bar]) el.classList.toggle("hide", i >= shown);
        root.querySelector(".g").append(row, bar);
      });
      this.playBars ??= ({ detail: d }) => {
        // 前のコマから増えた棒だけ伸ばす
        const before = d.from ? Number(d.from["data-step"]) + 1 : 0;
        [...this.shadowRoot.querySelectorAll(".f")].slice(before, d.step + 1).forEach((f) => f.animate([{ transform: "scaleX(0)" }, { transform: "none" }], { duration: d.duration, delay: d.delay, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" }));
      };
      this.addEventListener("mz-play", this.playBars);
    }
  },
);
