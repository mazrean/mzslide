// AI ツール・GUI・CLI が共有する「編集中の Deck」。変更はすべてここを通し、変更のたびに検査する。
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { overflowDiagnostics } from "../check/index.js";
import { loadDeck, type LoadedDeck } from "../core/deck/load.js";
import type { DeckIR } from "../core/layout/ir.js";
import { layoutDeck } from "../core/layout/index.js";
import { applyOverrides, lintDeck, type Diagnostic } from "../core/lint/index.js";
import { outlineIndex, parseOutline, type Outline } from "../core/outline/parse.js";
import { Deck, Slide, type ConceptSymbol, type SlideBody } from "../core/schema/deck.js";
import { termsOf } from "../core/symbols/index.js";
import { iconLicenseChecker } from "../icons/library.js";
import type { Renderer } from "../render/png/index.js";

export class SessionError extends Error {}

/** 自動で作るスライド（AI は作成・変更しない）。まとめの章では目次と まとめ が同じ outlineRef を持つ */
export const autoTypes = new Set(["title", "profile", "agenda", "promo"]);

export class DeckSession {
  private constructor(
    readonly loaded: LoadedDeck,
    public outline: Outline,
    private renderer?: Renderer,
  ) {}

  /** talk.md の場所 */
  get outlineFile(): string {
    return path.join(this.loaded.dir, "talk.md");
  }

  /** Deck を丸ごと置き換える（GUI の保存・undo/redo）。スキーマで検証する */
  replaceDeck(d: unknown) {
    this.loaded.deck = Deck.parse(d);
  }

  /** meta.profile を変えたら、プロフィールを読み直す（保存してから呼ぶ） */
  async reloadProfile() {
    const l = await loadDeck(this.loaded.file);
    this.loaded.profile = l.profile;
    this.loaded.profileDir = l.profileDir;
  }

  /** talk.md を読み直す */
  async reloadOutline() {
    this.outline = parseOutline(await readFile(this.outlineFile, "utf8")).outline;
  }

  static async open(dirOrFile: string, opts: { renderer?: Renderer; outlineFile?: string } = {}) {
    const loaded = await loadDeck(dirOrFile);
    const outlineFile = opts.outlineFile ?? path.join(loaded.dir, "talk.md");
    if (!existsSync(outlineFile)) throw new SessionError(`${outlineFile} がない`);
    const { outline } = parseOutline(await readFile(outlineFile, "utf8"));
    return new DeckSession(loaded, outline, opts.renderer);
  }

  get deck(): Deck {
    return this.loaded.deck;
  }

  slide(id: string): Slide {
    const s = this.deck.slides.find((x) => x.id === id);
    if (!s) throw new SessionError(`スライド ${id} がない`);
    return s;
  }

  private saving: Promise<void> = Promise.resolve();

  /** 保存は直列にする（並行して生成しても、書きかけのファイルが混ざらないように） */
  save(): Promise<void> {
    this.saving = this.saving.then(() => this.write());
    return this.saving;
  }

  private async write() {
    // 読みやすいように id, type, outlineRef を先頭、管理用の項目を末尾に並べる
    const tail = ["notes", "variants", "proposedSplit", "source", "review", "locked", "lintOverride"];
    const slides = this.deck.slides.map((s) => {
      const o: Record<string, unknown> = { id: s.id, type: s.type, outlineRef: s.outlineRef };
      for (const [k, v] of Object.entries(s)) if (!(k in o) && !tail.includes(k)) o[k] = v;
      for (const k of tail) if ((s as Record<string, unknown>)[k] !== undefined) o[k] = (s as Record<string, unknown>)[k];
      return o;
    });
    await writeFile(this.loaded.file, `# mzslide が管理する Deck（手で編集してもよい）\n${YAML.stringify({ ...this.deck, slides }, { lineWidth: 0 })}`);
  }

  /**
   * outlineRef のスライドを作成・更新する。既にあれば（最初の 1 枚を）置き換え、なければアウトライン順の位置に入れる。
   * slideId を指定すると、同じ outlineRef のスライドのうちそれを置き換える（分割した 2 枚目以降）。
   * 並べ替え・outlineRef なしの追加・座標の指定はできない（§11.2）。
   */
  upsert(outlineRef: string, body: SlideBody, slideId?: string): Slide {
    const idx = outlineIndex(this.outline);
    const at = idx.get(outlineRef);
    if (!at) throw new SessionError(`outlineRef ${outlineRef} はアウトラインにない`);
    const i = this.deck.slides.findIndex((s) => s.outlineRef === outlineRef && !autoTypes.has(s.type) && (!slideId || s.id === slideId));
    if (slideId && i < 0) throw new SessionError(`スライド ${slideId}（${outlineRef}）がない`);
    const old = i >= 0 ? this.deck.slides[i] : undefined;
    if (old?.locked) throw new SessionError(`スライド ${old.id} は locked（手で編集済み）なので変更できない`);
    const id = old?.id ?? this.newId(outlineRef);
    const keep = old ? { ...(old.variants ? { variants: old.variants } : {}), ...(old.lintOverride ? { lintOverride: old.lintOverride } : {}) } : {};
    const slide = Slide.parse({ ...body, id, outlineRef, ...keep });
    if (i >= 0) this.deck.slides[i] = slide;
    else {
      // アウトライン順で、自分より前の最後のスライドの後ろに入れる
      const order = at.order;
      let pos = 0;
      this.deck.slides.forEach((s, k) => {
        if ((idx.get(s.outlineRef)?.order ?? -1) <= order) pos = k + 1;
      });
      this.deck.slides.splice(pos, 0, slide);
    }
    return slide;
  }

  addVariant(slideId: string, body: SlideBody) {
    const s = this.slide(slideId);
    if (s.locked) throw new SessionError(`スライド ${s.id} は locked なので変更できない`);
    s.variants = [...(s.variants ?? []), body];
    return s.variants.length;
  }

  proposeSplit(slideId: string, bodies: SlideBody[]) {
    const s = this.slide(slideId);
    if (bodies.length < 2) throw new SessionError("分割は 2 枚以上");
    s.proposedSplit = bodies;
  }

  /**
   * 記号を辞書に足す（SPEC §18）。決まった記号は変えない（同じ概念の記号が、スライドによって変わらないように）。
   * 同じ記号に別の書き方だけを足すことはできる。1 つずつ結果の文を返す
   */
  addSymbols(list: ConceptSymbol[]): string[] {
    const symbols = (this.deck.symbols ??= []);
    const look = (s: ConceptSymbol) => JSON.stringify([s.icons, s.shape ?? null, s.color]);
    const lower = (t: string) => t.trim().toLowerCase();
    const ownerOf = (t: string) => symbols.find((x) => termsOf(x).some((u) => lower(u) === lower(t)));
    return list.map((s) => {
      if (!s.icons.length && !s.shape) return `${s.id}: icons か shape が必要`;
      const old = symbols.find((x) => x.id === s.id) ?? ownerOf(s.term);
      if (old) {
        const add = termsOf(s).filter((t) => !ownerOf(t));
        old.aliases.push(...add);
        return `${old.id}: もうある（term: ${old.term}）${add.length ? `。別の書き方に ${add.join("、")} を足した` : ""}`;
      }
      const same = symbols.find((x) => look(x) === look(s));
      if (same) return `${s.id}: ${same.id} と同じ絵になる。アイコン・図形・色のどれかを変える`;
      symbols.push({ ...s, aliases: s.aliases.filter((t) => !ownerOf(t)) });
      return `${s.id}: 足した`;
    });
  }

  setNotes(slideId: string, notes: string, transition?: string) {
    const s = this.slide(slideId);
    if (s.locked) throw new SessionError(`スライド ${s.id} は locked なので変更できない`);
    s.notes = notes;
    if (transition) s.transition = transition;
    else delete s.transition;
  }

  async layout(): Promise<{ ir: DeckIR; diagnostics: Diagnostic[] }> {
    const l = this.loaded;
    return layoutDeck(this.deck, { baseDir: l.dir, profile: l.profile, profileDir: l.profileDir });
  }

  /** 静的 lint + レイアウト + （renderer があれば）はみ出し。slideId を指定するとそのスライドだけ */
  async check(slideId?: string): Promise<Diagnostic[]> {
    const ds = lintDeck(this.deck, { outline: this.outline, iconLicensed: await iconLicenseChecker() });
    const { ir, diagnostics } = await this.layout();
    ds.push(...applyOverrides(this.deck, diagnostics));
    if (this.renderer) {
      const ids = slideId ? [slideId] : this.deck.slides.map((s) => s.id);
      const { overflows } = await this.renderer.render(ir, ids);
      ds.push(...applyOverrides(this.deck, overflowDiagnostics(ir, overflows)));
    }
    return slideId ? ds.filter((d) => d.slideId === slideId) : ds;
  }

  /** スライドの各段階の PNG（960×540） */
  async render(slideId: string, scale = 1): Promise<Buffer[]> {
    if (!this.renderer) throw new SessionError("renderer がない");
    this.slide(slideId);
    const { ir } = await this.layout();
    const { pngs } = await this.renderer.render(ir, [slideId], { scale });
    return pngs.map((p) => p.png);
  }

  private newId(outlineRef: string) {
    const base = `s_${createHash("sha1").update(outlineRef + Date.now()).digest("hex").slice(0, 8)}`;
    return this.deck.slides.some((s) => s.id === base) ? `${base}_2` : base;
  }
}
