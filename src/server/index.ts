// GUI のサーバ（Hono）。127.0.0.1 だけで待ち受ける。Deck の変更はすべてここを通し、zod と lint で検査してから保存する。
import { createHash } from "node:crypto";
import { existsSync, type FSWatcher, readFileSync, statSync, watch } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve, upgradeWebSocket, type ServerType } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { WebSocketServer } from "ws";
import { chatSlide } from "../agent/chat.js";
import { mergeSlides } from "../agent/merge.js";
import { runGeneration, syncWithOutline } from "../agent/generate.js";
import { loadAiConfig } from "../agent/config.js";
import { reviewable, threeSecondTest } from "../agent/review.js";
import { autoTypes, DeckSession } from "../agent/session.js";
import { colorProps, fieldOf, getField, setColor, setField, type DiagramKind } from "../core/deck/edit.js";
import { mergeProblem } from "../core/deck/merge.js";
import { colorNames } from "../core/layout/tokens.js";
import { iconsDir } from "../icons/library.js";
import { ensureDeckIcons, ensureIcon, iconFile, importLocalIcon, maxImportBytes, searchIcons } from "../icons/store.js";
import { outlineIndex, OutlineError, parseOutline } from "../core/outline/parse.js";
import { Deck, Slide } from "../core/schema/deck.js";
import type { SourceAccess } from "../agent/source.js";
import { deckHtml } from "../render/html/index.js";
import { openRenderer, type Renderer } from "../render/png/index.js";
import { emojiFontFile, fontFile, previewHtml } from "./preview.js";
import { presentHtml } from "./present.js";

export type ServerOptions = { dir: string; port?: number; webDist?: string; /** 題材のディレクトリ（AI が読む・試す） */ source?: SourceAccess; log?: (s: string) => void };

type Event = { type: "deck"; version: number } | { type: "log"; text: string } | { type: "busy"; task: string | null };

/** 手で編集したかの比較から外す項目（AI・ツールが書く管理用の項目） */
const meta = new Set(["review", "source", "locked", "variants", "proposedSplit"]);
/** キーの順序に依らない比較（zod の parse でキーの順序が変わるため） */
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v)
          .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
          .join(",")}}`
      : JSON.stringify(v);
export const bodyKey = (s: Slide) => stable(Object.fromEntries(Object.entries(Slide.parse(s)).filter(([k]) => !meta.has(k))));

/** undo で戻すもの。talk は talk.md も変える操作（アウトラインの保存・統合）のときだけ */
type Snapshot = { deck: string; talk?: string };

export class AppState {
  version = 0;
  busy: string | null = null;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private listeners = new Set<(e: Event) => void>();
  private thumbs = new Map<string, { key: string; png: Promise<Buffer> }>();
  private layouting?: ReturnType<DeckSession["layout"]>;

  constructor(
    readonly session: DeckSession,
    readonly renderer: Renderer,
    readonly log: (s: string) => void,
    readonly source?: SourceAccess,
  ) {}

  on(f: (e: Event) => void) {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  emit(e: Event) {
    for (const f of this.listeners) f(e);
  }

  /** 変更の前に呼ぶ（undo 用に今の Deck を積む） */
  snapshot() {
    this.push({ deck: JSON.stringify(this.session.deck) });
  }

  /** talk.md も変える操作の前に呼ぶ。返り値を rollback に渡すと、なかったことにする */
  async snapshotWithOutline(): Promise<Snapshot> {
    const snap = await this.capture(true);
    this.push(snap);
    return snap;
  }

  async rollback(snap: Snapshot) {
    this.undoStack = this.undoStack.filter((x) => x !== snap);
    await this.restore(snap);
    await this.changed();
  }

  private push(snap: Snapshot) {
    this.undoStack.push(snap);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }

  private async capture(talk: boolean): Promise<Snapshot> {
    return { deck: JSON.stringify(this.session.deck), ...(talk ? { talk: await readFile(this.session.outlineFile, "utf8") } : {}) };
  }

  private async restore(snap: Snapshot) {
    if (snap.talk !== undefined) {
      await writeFile(this.session.outlineFile, snap.talk);
      await this.session.reloadOutline();
    }
    this.session.replaceDeck(JSON.parse(snap.deck));
  }

  async changed() {
    this.version++;
    await this.session.save();
    this.emit({ type: "deck", version: this.version });
  }

  /** Deck は同じで、部品のファイルが変わった（プレビュー・発表を読み直させる） */
  reload() {
    this.version++;
    this.emit({ type: "deck", version: this.version });
  }

  async undo(redo = false) {
    const from = redo ? this.redoStack : this.undoStack;
    const to = redo ? this.undoStack : this.redoStack;
    const prev = from.pop();
    if (!prev) return false;
    to.push(await this.capture(prev.talk !== undefined));
    await this.restore(prev);
    await this.changed();
    return true;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  /** 絵が変わったスライドだけ描き直す（更新のたびに全部描くと、ブラウザの同時接続を塞ぎ、プレビューの画像が遅れる） */
  async thumb(slideId: string): Promise<Buffer> {
    // サムネイルは一度に全部要求されるので、レイアウトは共有する
    const { ir } = await (this.layouting ??= this.session.layout().finally(() => (this.layouting = undefined)));
    const sub = { ...ir, slides: ir.slides.filter((x) => x.slideId === slideId) };
    // 部品の中身は HTML に含まれる。画像はパスだけなので、更新時刻も見る
    const times: number[] = [];
    const html = deckHtml(sub, {
      fontCss: [],
      imageUrl: (src) => {
        if (!src.startsWith("data:")) times.push(statSync(src, { throwIfNoEntry: false })?.mtimeMs ?? 0);
        return src;
      },
    });
    const key = createHash("sha1").update(JSON.stringify([html, times])).digest("hex");
    const c = this.thumbs.get(slideId);
    if (c?.key === key) return c.png;
    const png = this.renderer.render(ir, [slideId], { scale: 0.5 }).then(({ pngs }) => pngs.at(-1)?.png ?? Buffer.alloc(0));
    const entry = { key, png };
    this.thumbs.set(slideId, entry);
    png.catch(() => this.thumbs.get(slideId) === entry && this.thumbs.delete(slideId));
    return png;
  }

  /** 長い処理（生成など）は 1 つずつ */
  async task<T>(name: string, f: () => Promise<T>): Promise<T> {
    if (this.busy) throw new HttpError(409, `${this.busy} の途中`);
    this.busy = name;
    this.emit({ type: "busy", task: name });
    try {
      return await f();
    } finally {
      this.busy = null;
      this.emit({ type: "busy", task: null });
    }
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

/** プレビューの画像の URL。アイコン・記号は小さいので埋め込む（ほかの通信が混んでいても、文字と同時に出るように） */
function previewAsset(src: string): string {
  if (src.endsWith(".png") && path.resolve(src).startsWith(path.resolve(iconsDir()) + path.sep)) {
    try {
      return `data:image/png;base64,${readFileSync(src).toString("base64")}`;
    } catch {
      // 消えていたら、下の URL（404）にする
    }
  }
  return `/api/asset?p=${encodeURIComponent(src)}`;
}

export function createApp(state: AppState, opts: { webDist?: string; /** テスト用に差し替える */ merge?: (s: DeckSession, ids: string[]) => Promise<unknown> } = {}) {
  const app = new Hono();
  const s = state.session;

  // DNS リバインディング・他サイトからの要求を拒否する（127.0.0.1 で待ち受けていても、ブラウザ経由で届くため）
  app.use("*", async (c, next) => {
    const host = c.req.header("host") ?? "";
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return c.text("forbidden host", 403);
    const origin = c.req.header("origin");
    if (origin && c.req.method !== "GET" && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return c.text("forbidden origin", 403);
    await next();
  });
  app.onError((e, c) => {
    if (e instanceof HttpError) return c.json({ error: e.message }, e.status);
    if (e instanceof OutlineError) return c.json({ error: e.message }, 400);
    state.log(`error: ${(e as Error).stack ?? e}`);
    return c.json({ error: (e as Error).message }, 500);
  });

  const deckView = async () => {
    const diagnostics = await s.check();
    const idx = outlineIndex(s.outline);
    const changed = s.deck.slides
      .filter((x) => reviewable(x) && x.source && x.source !== (idx.get(x.outlineRef)?.item?.hash ?? idx.get(x.outlineRef)?.chapter?.hash))
      .map((x) => x.id);
    return { version: state.version, deck: s.deck, diagnostics, outlineChanged: changed, busy: state.busy, canUndo: state.canUndo, canRedo: state.canRedo };
  };
  const slideOr404 = (id: string) => {
    const x = s.deck.slides.find((y) => y.id === id);
    if (!x) throw new HttpError(404, `スライド ${id} がない`);
    return x;
  };
  const body = async <T>(c: Context): Promise<T> => {
    try {
      return (await c.req.json()) as T;
    } catch {
      throw new HttpError(400, "JSON が読めない");
    }
  };

  app.get("/api/deck", async (c) => c.json(await deckView()));

  /** Deck を丸ごと保存する（GUI のプロパティ編集）。本文を手で変えたスライドは locked にする */
  app.put("/api/deck", async (c) => {
    const { deck } = await body<{ deck: unknown }>(c);
    const r = Deck.safeParse(deck);
    if (!r.success) throw new HttpError(400, `スキーマ違反: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const before = new Map(s.deck.slides.map((x) => [x.id, bodyKey(x)]));
    for (const x of r.data.slides) if (before.has(x.id) && before.get(x.id) !== bodyKey(x) && !autoTypes.has(x.type)) x.locked = true;
    state.snapshot();
    const profileChanged = r.data.meta.profile !== s.deck.meta.profile;
    s.replaceDeck(r.data);
    await state.changed();
    if (profileChanged) await s.reloadProfile();
    return c.json(await deckView());
  });

  /** プレビューでのその場編集 */
  app.patch("/api/slides/:id/field", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const { elementId, value } = await body<{ elementId: string; value: string }>(c);
    const f = fieldOf(x.id, elementId);
    if (!f || getField(x, f) === undefined) throw new HttpError(400, `${elementId} は編集できない`);
    // アイコンは素材集に取り込んでから（ライセンスを確かめる。だめなら 400）
    if (f.kind === "icon") {
      try {
        await ensureIcon(value, { countUse: true });
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    }
    state.snapshot();
    const next = setField(x, f, value);
    if (!autoTypes.has(next.type)) next.locked = true;
    s.replaceDeck({ ...s.deck, slides: s.deck.slides.map((y) => (y.id === x.id ? next : y)) });
    await state.changed();
    return c.json(await deckView());
  });

  /** 図の要素の色（プレビューで選んだ要素・プロパティの「図の色」） */
  app.patch("/api/slides/:id/color", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const { kind, index, prop, value } = await body<{ kind: DiagramKind; index: number; prop: string; value: string | null }>(c);
    if (!Object.hasOwn(colorProps, kind) || !Number.isInteger(index)) throw new HttpError(400, "kind と index が必要");
    if (value !== null && !(colorNames as string[]).includes(value)) throw new HttpError(400, `${value} は色トークンではない`);
    let next;
    try {
      next = setColor(x, kind, index, prop, (value ?? undefined) as never);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    state.snapshot();
    if (!autoTypes.has(next.type)) next.locked = true;
    s.replaceDeck({ ...s.deck, slides: s.deck.slides.map((y) => (y.id === x.id ? next : y)) });
    await state.changed();
    return c.json(await deckView());
  });

  app.get("/api/slides/:id/field", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const f = fieldOf(x.id, c.req.query("elementId") ?? "");
    const value = f ? getField(x, f) : undefined;
    if (value === undefined) throw new HttpError(400, "編集できない要素");
    return c.json({ value });
  });

  app.post("/api/slides/:id/lock", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const { locked } = await body<{ locked: boolean }>(c);
    state.snapshot();
    if (locked) x.locked = true;
    else delete x.locked;
    await state.changed();
    return c.json(await deckView());
  });

  /** 案の切り替え: 今の本文と案 n を入れ替える */
  app.post("/api/slides/:id/variants/:n/adopt", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const n = Number(c.req.param("n"));
    const v = x.variants?.[n];
    if (!v) throw new HttpError(404, `案 ${n} がない`);
    state.snapshot();
    const { id, outlineRef, locked, lintOverride, variants, proposedSplit, source, review: _r, ...current } = x;
    const swapped = variants!.map((y, i) => (i === n ? current : y));
    const next = { ...v, id, outlineRef, variants: swapped, ...(locked ? { locked } : {}), ...(lintOverride ? { lintOverride } : {}), ...(proposedSplit ? { proposedSplit } : {}), ...(source ? { source } : {}) };
    s.replaceDeck({ ...s.deck, slides: s.deck.slides.map((y) => (y.id === id ? next : y)) });
    await state.changed();
    return c.json(await deckView());
  });

  /** 分割の提案を承認・却下する */
  app.post("/api/slides/:id/split", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const { accept } = await body<{ accept: boolean }>(c);
    if (!x.proposedSplit) throw new HttpError(404, "分割の提案がない");
    state.snapshot();
    if (!accept) delete x.proposedSplit;
    else {
      const parts = x.proposedSplit.map((b, i) => ({ ...b, id: i === 0 ? x.id : `${x.id}_${i + 1}`, outlineRef: x.outlineRef, ...(x.source ? { source: x.source } : {}) }));
      const i = s.deck.slides.indexOf(x);
      const slides = [...s.deck.slides];
      slides.splice(i, 1, ...(parts as Slide[]));
      s.replaceDeck({ ...s.deck, slides });
    }
    await state.changed();
    return c.json(await deckView());
  });

  /** 続いているスライドを 1 枚に統合する（違う項目なら talk.md の項目もまとめる）。失敗したら元に戻す */
  app.post("/api/merge", async (c) => {
    const { slideIds } = await body<{ slideIds: string[] }>(c);
    if (!Array.isArray(slideIds)) throw new HttpError(400, "slideIds が必要");
    const problem = mergeProblem(s.deck.slides, slideIds);
    if (problem) throw new HttpError(400, problem);
    await state.task("統合", async () => {
      const snap = await state.snapshotWithOutline();
      try {
        await (opts.merge ?? mergeSlides)(s, slideIds, { ...(state.source ? { source: state.source } : {}), log: (t) => state.emit({ type: "log", text: t }) });
      } catch (e) {
        await state.rollback(snap);
        throw e;
      }
      await state.changed();
    });
    return c.json(await deckView());
  });

  app.post("/api/undo", async (c) => {
    await state.undo();
    return c.json(await deckView());
  });
  app.post("/api/redo", async (c) => {
    await state.undo(true);
    return c.json(await deckView());
  });

  /** 項目 → 行番号（アウトラインの行をクリックすると、対応するスライドへ移動する） */
  const outlineLines = () =>
    [...outlineIndex(s.outline)].flatMap(([id, at]) => {
      const line = at.item?.line ?? at.chapter?.line;
      return line ? [{ id, line }] : [];
    });
  app.get("/api/outline", async (c) => c.json({ text: await readFile(s.outlineFile, "utf8"), lines: outlineLines() }));

  /** talk.md を保存し、Deck に反映する（新しい項目にはスケルトン。生成はしない） */
  app.put("/api/outline", async (c) => {
    const { text } = await body<{ text: string }>(c);
    const { warnings } = parseOutline(text); // 文法エラーなら OutlineError → 400
    await state.snapshotWithOutline();
    await writeFile(s.outlineFile, text);
    await s.reloadOutline();
    const changes = syncWithOutline(s);
    await state.changed();
    return c.json({ changes, warnings, lines: outlineLines(), ...(await deckView()) });
  });

  app.post("/api/generate", async (c) => {
    const { only, force } = await body<{ only?: string[]; force?: boolean }>(c);
    state.snapshot();
    void state
      .task("生成", () => runGeneration(s, { ...(only ? { only } : {}), force: !!force, ...(state.source ? { source: state.source } : {}), log: (t) => state.emit({ type: "log", text: t }) }))
      .then(async (r) => {
        state.emit({ type: "log", text: `生成: ${r.summary.ok}/${r.summary.items} 件が lint を通過、3 秒テスト ${r.summary.passed}/${r.summary.reviewed} 合格` });
        await state.changed();
      })
      .catch((e) => state.emit({ type: "log", text: `生成に失敗: ${(e as Error).message}` }));
    return c.json({ started: true });
  });

  app.post("/api/slides/:id/chat", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const { message, history } = await body<{ message: string; history?: { role: "user" | "assistant"; text: string }[] }>(c);
    state.snapshot();
    const r = await state.task("チャット", () => chatSlide(s, x.id, message, history ?? [], state.source));
    await state.changed();
    return c.json({ text: r.ok ? r.text : `失敗: ${r.error}`, ...(await deckView()) });
  });

  app.post("/api/slides/:id/review", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const cfg = await loadAiConfig();
    const pngs = await s.render(x.id);
    const v = await threeSecondTest(x, outlineIndex(s.outline).get(x.outlineRef)?.item, pngs[pngs.length - 1]!, { model: cfg.review, judgeModel: cfg.judge });
    x.review = { pass: v.pass, perceived: v.viewer?.claim ?? "", ...(v.reason ? { reason: v.reason } : {}), at: new Date().toISOString() };
    await state.changed();
    return c.json(await deckView());
  });


  /** 発表モード（?view=presenter で発表者用。?slide=<id> でそのスライドから） */
  app.get("/api/present", async (c) => {
    const { ir } = await s.layout();
    const view = c.req.query("view") === "presenter" ? "presenter" : "audience";
    return c.html(presentHtml(ir, view, (src) => `/api/asset?p=${encodeURIComponent(src)}`));
  });

  app.get("/api/preview/:id", async (c) => {
    const x = slideOr404(c.req.param("id"));
    const { ir } = await s.layout();
    return c.html(previewHtml(ir, x.id, previewAsset));
  });

  app.get("/api/thumb/:id", async (c) => {
    const x = slideOr404(c.req.param("id").replace(/\.png$/, ""));
    return c.body(new Uint8Array(await state.thumb(x.id)), 200, { "content-type": "image/png", "cache-control": "no-store" });
  });

  /** アイコンを探す（素材集 → Iconify） */
  app.get("/api/icons/search", async (c) => {
    const q = (c.req.query("q") ?? "").split(/[,\s]+/).filter(Boolean);
    if (!q.length) throw new HttpError(400, "q が必要");
    return c.json({ hits: await searchIcons(q, { limit: 24 }) });
  });

  /** 素材集のアイコン（サムネイル用） */
  app.get("/api/icons/file", async (c) => {
    const f = await iconFile(c.req.query("id") ?? "");
    if (!f) throw new HttpError(404, "素材集にない");
    return c.body(new Uint8Array(await readFile(f)), 200, { "content-type": f.endsWith(".png") ? "image/png" : "image/svg+xml", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
  });

  /** 持ち込みアイコンの取り込み（ファイルは base64、または URL）。slideId と elementId があれば、そのアイコンを差し替える */
  app.post("/api/icons/import", async (c) => {
    const b = await body<{ name: string; license: string; source?: string; memo?: string; keywords?: string[]; recolor?: boolean; replace?: boolean; data?: string; url?: string; slideId?: string; elementId?: string }>(c);
    if (typeof b.name !== "string" || typeof b.license !== "string") throw new HttpError(400, "name と license が必要");
    if (b.data !== undefined && (typeof b.data !== "string" || b.data.length > Math.ceil((maxImportBytes * 4) / 3) + 8)) throw new HttpError(400, "ファイルが大きすぎる");
    // 差し替え先は、取り込む前に確かめる（だめなら素材集を変えない）
    const target = b.slideId && b.elementId ? (() => {
      const x = slideOr404(b.slideId!);
      const f = fieldOf(x.id, b.elementId!);
      if (!f || f.kind !== "icon" || getField(x, f) === undefined) throw new HttpError(400, `${b.elementId} はアイコンではない`);
      return { x, f };
    })() : undefined;
    let entry;
    try {
      entry = await importLocalIcon({
        name: b.name,
        license: b.license,
        ...(b.source ? { source: b.source } : {}),
        ...(b.memo ? { memo: b.memo } : {}),
        ...(Array.isArray(b.keywords) ? { keywords: b.keywords.filter((k) => typeof k === "string") } : {}),
        ...(b.recolor !== undefined ? { recolor: !!b.recolor } : {}),
        ...(b.replace ? { replace: true } : {}),
        ...(b.data ? { data: Buffer.from(b.data, "base64") } : {}),
        ...(b.url ? { url: b.url } : {}),
      });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (target) {
      const { x, f } = target;
      await ensureIcon(entry.id, { countUse: true });
      state.snapshot();
      const next = setField(x, f, entry.id);
      if (!autoTypes.has(next.type)) next.locked = true;
      s.replaceDeck({ ...s.deck, slides: s.deck.slides.map((y) => (y.id === x.id ? next : y)) });
    }
    // 素材集が変わると描画も変わる（置き換え・L061 の解消）
    await state.changed();
    return c.json({ id: entry.id, ...(await deckView()) });
  });

  /** Deck で使っているのに素材集にないアイコンを、まとめて取り込む（CLI の icons fetch と同じ） */
  app.post("/api/icons/fetch-deck", async (c) => {
    const errors = await ensureDeckIcons(s.deck);
    await state.changed();
    return c.json({ errors, ...(await deckView()) });
  });

  /** 画像を Deck の assets/ に保存する（GUI のドロップ・貼り付け）。返る src を deck.yaml に書く。Deck は変えない */
  app.post("/api/images", async (c) => {
    const b = await body<{ name?: string; data?: string }>(c);
    if (typeof b.data !== "string" || !b.data) throw new HttpError(400, "data（base64）が必要");
    if (b.data.length > Math.ceil((maxImageBytes * 4) / 3) + 8) throw new HttpError(400, `画像が大きすぎる（${maxImageBytes / 1024 / 1024} MiB まで）`);
    const data = Buffer.from(b.data, "base64");
    const ext = imageExt(data);
    if (!ext) throw new HttpError(400, "PNG・JPEG・SVG の画像だけ");
    return c.json({ src: await saveAsset(s.loaded.dir, typeof b.name === "string" ? b.name : "", ext, data) });
  });

  /** 画像。Deck・プロフィール・アイコンの素材集のディレクトリの下だけ。相対パスは Deck のディレクトリから */
  app.get("/api/asset", async (c) => {
    const p = path.resolve(s.loaded.dir, c.req.query("p") ?? "");
    const roots = [s.loaded.dir, s.loaded.profileDir, iconsDir()].filter(Boolean).map((r) => path.resolve(r!) + path.sep);
    if (!roots.some((r) => p.startsWith(r)) || !existsSync(p)) throw new HttpError(404, "画像がない");
    // SVG を直接開かれても、中のスクリプトは動かさない
    return c.body(new Uint8Array(await readFile(p)), 200, { "content-type": mime(p), "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:" });
  });

  app.get("/fonts/emoji.css", (c) => c.text('@font-face{font-family:"Noto Color Emoji";src:url("/fonts/emoji.ttf") format("truetype");}', 200, { "content-type": "text/css" }));
  app.get("/fonts/emoji.ttf", async (c) => {
    const f = emojiFontFile();
    if (!f) throw new HttpError(404, "no emoji font");
    return c.body(new Uint8Array(await readFile(f)), 200, { "content-type": "font/ttf", "cache-control": "max-age=86400" });
  });
  app.get("/fonts/:name/*", async (c) => {
    const name = c.req.param("name");
    const rest = c.req.path.slice(`/fonts/${name}/`.length);
    const f = fontFile(name, rest);
    if (!f) throw new HttpError(404, "no font");
    return c.body(new Uint8Array(await readFile(f)), 200, { "content-type": mime(f), "cache-control": "max-age=86400" });
  });

  app.get(
    "/api/events",
    upgradeWebSocket(() => {
      let off: (() => void) | undefined;
      return {
        onOpen: (_e, ws) => {
          off = state.on((ev) => ws.send(JSON.stringify(ev)));
          ws.send(JSON.stringify({ type: "deck", version: state.version }));
        },
        onClose: () => off?.(),
      };
    }),
  );

  // ビルド済みの GUI
  const dist = opts.webDist;
  if (dist && existsSync(dist)) {
    app.get("*", async (c) => {
      const rel = c.req.path === "/" ? "index.html" : c.req.path.slice(1);
      let f = path.resolve(dist, rel);
      if (!f.startsWith(path.resolve(dist)) || !existsSync(f)) f = path.join(dist, "index.html");
      return c.body(new Uint8Array(await readFile(f)), 200, { "content-type": mime(f) });
    });
  }
  return app;
}

const maxImageBytes = 10 * 1024 * 1024;

/** 中身から画像の種類を決める（拡張子は信じない）。描画で大きさを読める種類だけ */
export function imageExt(b: Buffer): ".png" | ".jpg" | ".svg" | undefined {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return ".png";
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ".jpg";
  const head = b.subarray(0, 2048).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return ".svg";
  return undefined;
}

/** <dir>/assets/<name><ext> に保存し、Deck からの相対パスを返す。同じ中身のファイルがあればそれを使い、名前がぶつかれば -2, -3… */
export async function saveAsset(dir: string, name: string, ext: string, data: Buffer): Promise<string> {
  const { mkdir } = await import("node:fs/promises");
  const base =
    path
      .basename(name)
      .replace(/\.[^.]*$/, "")
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || `image-${createHash("sha1").update(data).digest("hex").slice(0, 8)}`;
  const assets = path.join(dir, "assets");
  await mkdir(assets, { recursive: true });
  for (let n = 1; ; n++) {
    const file = `${base}${n > 1 ? `-${n}` : ""}${ext}`;
    const f = path.join(assets, file);
    if (existsSync(f)) {
      if (Buffer.compare(await readFile(f), data) === 0) return `assets/${file}`;
      continue;
    }
    await writeFile(f, data, { flag: "wx" });
    return `assets/${file}`;
  }
}

function mime(f: string): string {
  const ext = path.extname(f).toLowerCase();
  return (
    {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript",
      ".css": "text/css",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".gif": "image/gif",
      ".svg": "image/svg+xml",
      ".webp": "image/webp",
      ".woff2": "font/woff2",
      ".woff": "font/woff",
      ".ttf": "font/ttf",
      ".json": "application/json",
    }[ext] ?? "application/octet-stream"
  );
}

const TEMPLATE = `---
title: トークのタイトル
event: イベント名
intro:
  - 自己紹介に書くこと
---

- 問い: 聴衆への問いかけ？

# 1つ目の章
- 主張: この章で一番伝えたいこと
  - 補足の材料

# まとめ
`;

/** 空のディレクトリでも始められるように、talk.md の雛形とスケルトン Deck を作る（GUI だけで完結させる） */
async function ensureDeck(dir: string, log: (s: string) => void) {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
  const talk = path.join(dir, "talk.md");
  if (!existsSync(talk)) {
    await writeFile(talk, TEMPLATE);
    log(`talk.md の雛形を作った: ${talk}`);
  }
  const deckFile = path.join(dir, "deck.yaml");
  if (!existsSync(deckFile)) {
    const YAML = (await import("yaml")).default;
    const { buildSkeleton } = await import("../core/outline/skeleton.js");
    const deck = buildSkeleton(parseOutline(await readFile(talk, "utf8")).outline);
    await writeFile(deckFile, `# mzslide が管理する Deck（手で編集してもよい）\n${YAML.stringify(deck, { lineWidth: 0 })}`);
    log(`スケルトン Deck を作った: ${deckFile}`);
  }
}

/** <dir>/components/ の変更を知らせる。後から作られても気付くよう、Deck のディレクトリも見る */
function watchComponents(dir: string, onChange: () => void): { close: () => void } {
  const target = path.join(dir, "components");
  let inner: FSWatcher | undefined;
  let timer: NodeJS.Timeout | undefined;
  // 1 回の保存で何度も届くのでまとめる
  const fire = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 150);
  };
  const attach = () => {
    inner?.close();
    inner = existsSync(target) ? watch(target, fire).on("error", () => {}) : undefined;
  };
  attach();
  const outer = watch(dir, (_e, f) => {
    if (f !== "components") return;
    attach();
    fire();
  }).on("error", () => {});
  return {
    close: () => {
      clearTimeout(timer);
      inner?.close();
      outer.close();
    },
  };
}

export async function startServer(o: ServerOptions): Promise<{ server: ServerType; url: string; close: () => Promise<void> }> {
  const log = o.log ?? ((t: string) => console.error(t));
  await ensureDeck(o.dir, log);
  const renderer = await openRenderer();
  const session = await DeckSession.open(o.dir, { renderer });
  const state = new AppState(session, renderer, log, o.source);
  state.on((e) => {
    if (e.type === "log") log(e.text);
  });
  const watchers = watchComponents(o.dir, () => state.reload());
  const webDist = o.webDist ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "dist");
  const app = createApp(state, { webDist });
  const wss = new WebSocketServer({ noServer: true });
  const port = o.port ?? 5174;
  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1", websocket: { server: wss } });
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      watchers.close();
      wss.close();
      server.close();
      await renderer.close();
    },
  };
}
