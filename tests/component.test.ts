import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AiSlideBody } from "../src/agent/tools.js";
import { layoutDeck } from "../src/core/layout/index.js";
import { Deck } from "../src/core/schema/deck.js";
import { deckHtml } from "../src/render/html/index.js";

const deckOf = (component: unknown, body: object = { type: "component" }) =>
  Deck.parse({ meta: { title: "t", chapters: ["c"] }, slides: [{ id: "x", outlineRef: "c0.i0", component, ...body }] });
const render = async (deck: Deck, baseDir = ".") => {
  const { ir, diagnostics } = await layoutDeck(deck, { baseDir, icons: () => undefined });
  return { html: deckHtml(ir, { fontCss: [] }), diagnostics };
};

describe("部品（Web Component）", () => {
  it("同梱の部品を要素として置き、スクリプトを 1 度だけ埋め込む", async () => {
    const d = deckOf({ name: "mz-counter", props: { value: 10, label: '"<b>', fooBar: true, off: false } });
    d.slides.push({ ...d.slides[0]!, id: "y" });
    const { html, diagnostics } = await render(d);
    expect(diagnostics).toEqual([]);
    expect(html).toContain('value="10" label="&quot;&lt;b&gt;" foo-bar style=');
    expect(html).not.toContain(" off=");
    expect(html.match(/<script type="module" data-component="mz-counter">/g)).toHaveLength(1);
  });
  it("Deck の components/ が同梱より優先。</script> で閉じられない", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mz-comp-"));
    mkdirSync(path.join(dir, "components"));
    writeFileSync(path.join(dir, "components", "mz-counter.js"), 'const s = "</script></head></body>";');
    const { html } = await render(deckOf({ name: "mz-counter" }), dir);
    expect(html).toContain('"<\\/script><\\/head><\\/body>"');
    expect(html.match(/<\/head>/g)).toHaveLength(1);
  });
  it("見つからなければ L080 と仮の枠", async () => {
    const { html, diagnostics } = await render(deckOf({ name: "no-such" }));
    expect(diagnostics.map((x) => [x.ruleId, x.severity])).toEqual([["L080", "error"]]);
    expect(html).toContain("&lt;no-such&gt;");
  });
  it("名前はハイフン入り、props に style・on* は使えない", () => {
    for (const c of [{ name: "counter" }, { name: "../a-b" }, { name: "a-b", props: { onclick: "x" } }, { name: "a-b", props: { style: "x" } }]) expect(() => deckOf(c)).toThrow();
  });
  it("AI は content の部品を使える（component 型は使えない）", () => {
    const component = { name: "mz-counter" };
    expect(AiSlideBody.safeParse({ type: "component", component }).success).toBe(false);
    expect(AiSlideBody.safeParse({ type: "content", title: "t", visual: { component } }).success).toBe(true);
    expect(AiSlideBody.safeParse({ type: "content", title: "t" }).success).toBe(true);
  });
});
