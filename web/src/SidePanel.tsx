import { useEffect, useRef, useState } from "react";
import { api, assetUrl, iconThumb, slideLabel, type DeckView, type Diagnostic, type Slide } from "./api.js";
import { color as tokenColor, colorNames, type ColorName } from "../../src/core/layout/tokens.js";
import { colorPropsOf, diagramItemName } from "../../src/core/deck/edit.js";
import { pickColors } from "./Preview.js";
import { Btn, Spinner, useAction, type ActionState } from "./ui.js";

type Msg = { role: "user" | "assistant"; text: string };
type Props = { view: DeckView; slide: Slide; busy: string | null; onDeck: (v: DeckView) => void; onError: (e: unknown) => void };

const autoTypes = new Set(["title", "profile", "agenda", "promo"]);

export function SidePanel({ view, slide, busy, onDeck, onError }: Props) {
  const [tab, setTab] = useState<"ai" | "props">("ai");
  const ds = view.diagnostics.filter((d) => d.slideId === slide.id);
  const auto = autoTypes.has(slide.type);
  const act = useAction(onError);

  return (
    <aside className="side">
      <div className="tabs">
        <button className={tab === "ai" ? "on" : ""} onClick={() => setTab("ai")}>
          AI
        </button>
        <button className={tab === "props" ? "on" : ""} onClick={() => setTab("props")}>
          プロパティ
        </button>
      </div>
      <section>
        <h3>
          {slide.id} <span className="type">{slide.type}</span>
          {slide.locked && <span className="badge lock">locked</span>}
          {view.outlineChanged.includes(slide.id) && <span className="badge warn">アウトラインが変わっています</span>}
        </h3>
        <Lint ds={ds} onDeck={onDeck} onError={onError} />
        {slide.review && (
          <div className={`review ${slide.review.pass ? "pass" : "fail"}`}>
            <b>3 秒テスト: {slide.review.pass ? "合格" : "不合格"}</b>
            <div>AI が受け取った主張: {slide.review.perceived || "（なし）"}</div>
            {!slide.review.pass && slide.review.reason && <div className="reason">{slide.review.reason}</div>}
          </div>
        )}
      </section>
      {tab === "ai" ? (
        <>
          {!auto && <Variants slide={slide} state={(n) => act.is(`adopt${n}`)} onAdopt={(n) => act.run(`adopt${n}`, () => api.adopt(slide.id, n), onDeck)} />}
          {slide.proposedSplit && (
            <section>
              <h4>分割の提案（{slide.proposedSplit.length} 枚）</h4>
              <ol className="mini">
                {slide.proposedSplit.map((b, i) => (
                  <li key={i}>{bodyLabel(b)}</li>
                ))}
              </ol>
              <div className="row">
                <Btn state={act.is("split-yes")} disabled={act.any} onClick={() => act.run("split-yes", () => api.split(slide.id, true), onDeck)}>
                  承認して分割
                </Btn>
                <Btn className="ghost" state={act.is("split-no")} disabled={act.any} onClick={() => act.run("split-no", () => api.split(slide.id, false), onDeck)}>
                  却下
                </Btn>
              </div>
            </section>
          )}
          {!auto && <Chat key={slide.id} slide={slide} busy={busy} onDeck={onDeck} onError={onError} />}
          {!auto && (
            <section className="row">
              <Btn
                state={busy === "生成" ? "pending" : act.is("regen")}
                disabled={!!busy || slide.locked}
                onClick={() => act.run("regen", () => api.generate({ only: [slide.outlineRef], force: true }))}
              >
                {busy === "生成" ? "生成中…" : "このスライドを再生成"}
              </Btn>
              <Btn className="ghost" state={act.is("review")} disabled={!!busy} onClick={() => act.run("review", () => api.review(slide.id), onDeck)}>
                {act.is("review") === "pending" ? "3 秒テスト中…" : "3 秒テスト"}
              </Btn>
            </section>
          )}
        </>
      ) : (
        <Props key={slide.id} view={view} slide={slide} onDeck={onDeck} onError={onError} />
      )}
    </aside>
  );
}

function Lint({ ds, onDeck, onError }: { ds: Diagnostic[]; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const act = useAction(onError);
  const [failed, setFailed] = useState<{ id: string; error: string }[]>([]);
  if (!ds.length) return <div className="lint ok">lint: 問題なし</div>;
  const missing = ds.some((d) => d.ruleId === "L061");
  return (
    <>
      <ul className="lint">
        {ds.map((d, i) => (
          <li key={i} className={d.severity}>
            <b>{d.ruleId}</b> {d.message}
            {d.fixHint && <div className="fix">→ {d.fixHint}</div>}
          </li>
        ))}
        {failed.map((f) => (
          <li key={f.id} className="error">
            {f.id}: {f.error}
          </li>
        ))}
      </ul>
      {missing && (
        <Btn
          state={act.is("fetch")}
          onClick={() =>
            act.run("fetch", api.fetchDeckIcons, (r) => {
              setFailed(r.errors);
              onDeck(r);
            })
          }
        >
          {act.is("fetch") === "pending" ? "取り込み中…" : "足りないアイコンを取り込む（Deck 全体）"}
        </Btn>
      )}
    </>
  );
}

function bodyLabel(b: { type: string } & Record<string, unknown>): string {
  return `${b.type}: ${slideLabel(b as unknown as Slide)}${typeof b.lead === "string" ? ` — ${b.lead}` : ""}`.replace(/\*\*/g, "");
}

function Variants({ slide, state, onAdopt }: { slide: Slide; state: (n: number) => ActionState; onAdopt: (n: number) => void }) {
  const vs = slide.variants ?? [];
  if (!vs.length) return null;
  return (
    <section>
      <h4>案</h4>
      <div className="variants">
        <div className="variant on">
          <b>A（採用中）</b> {bodyLabel(slide as never)}
        </div>
        {vs.map((v, i) => (
          <div className="variant" key={i}>
            <b>{String.fromCharCode(66 + i)}</b> {bodyLabel(v as never)}
            {"rationale" in v && v.rationale && <div className="fix">{v.rationale}</div>}
            <Btn state={state(i)} onClick={() => onAdopt(i)}>
              この案にする
            </Btn>
          </div>
        ))}
      </div>
    </section>
  );
}

const quickAsks = ["もっと短く", "図にして", "別案"];

function Chat({ slide, busy, onDeck, onError }: { slide: Slide; busy: string | null; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [asked, setAsked] = useState("");
  const send = async (m: string) => {
    if (!m.trim() || waiting) return;
    setAsked(m);
    const history = msgs;
    setMsgs([...history, { role: "user", text: m }]);
    setText("");
    setWaiting(true);
    try {
      const r = await api.chat(slide.id, m, history);
      setMsgs((x) => [...x, { role: "assistant", text: r.text }]);
      onDeck(r);
    } catch (e) {
      onError(e);
    } finally {
      setWaiting(false);
    }
  };
  return (
    <section className="chat">
      <h4>チャット</h4>
      <div className="msgs">
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.text}
          </div>
        ))}
        {waiting && (
          <div className="msg assistant">
            <Spinner />
            考え中…
          </div>
        )}
      </div>
      <div className="quick">
        {quickAsks.map((q) => (
          <Btn key={q} className="ghost" state={waiting && asked === q ? "pending" : "idle"} disabled={waiting || !!busy || slide.locked} onClick={() => send(q)}>
            {q}
          </Btn>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <div className="row nowrap">
          <input value={text} disabled={waiting || !!busy || slide.locked} placeholder={slide.locked ? "locked を外すと AI に頼める" : "このスライドへの指示"} onChange={(e) => setText(e.target.value)} />
          <Btn state={waiting && !quickAsks.includes(asked) ? "pending" : "idle"} disabled={waiting || !!busy || slide.locked || !text.trim()}>
            送る
          </Btn>
        </div>
      </form>
    </section>
  );
}

function Props({ view, slide, onDeck, onError }: { view: DeckView; slide: Slide; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const [notes, setNotes] = useState(slide.notes ?? "");
  const [transition, setTransition] = useState(slide.transition ?? "");
  const [json, setJson] = useState(() => JSON.stringify(body(slide), null, 2));
  const [err, setErr] = useState("");
  const act = useAction(onError);
  useEffect(() => {
    setNotes(slide.notes ?? "");
    setTransition(slide.transition ?? "");
    setJson(JSON.stringify(body(slide), null, 2));
  }, [slide]);
  const save = (patch: Partial<Slide>, key = "props") => {
    const slides = view.deck.slides.map((s) => (s.id === slide.id ? ({ ...s, ...patch } as Slide) : s));
    return act.run(key, () => api.putDeck({ ...view.deck, slides }), onDeck);
  };
  return (
    <>
      <section>
        <label className="row">
          <input type="checkbox" checked={!!slide.locked} disabled={act.is("lock") === "pending"} onChange={(e) => act.run("lock", () => api.lock(slide.id, e.target.checked), onDeck)} /> locked（AI の再生成で上書きしない）
          {act.is("lock") === "pending" && <Spinner />}
        </label>
      </section>
      {slide.type === "profile" && <ProfileFile view={view} onDeck={onDeck} onError={onError} />}
      <Images slide={slide} onSave={save} onError={onError} />
      <Icons slide={slide} onSave={save} onDeck={onDeck} onError={onError} />
      <DiagramColors slide={slide} onDeck={onDeck} onError={onError} />
      <section>
        <h4>つなぎ</h4>
        <input value={transition} placeholder="では / でも / つまり" onChange={(e) => setTransition(e.target.value)} onBlur={() => transition !== (slide.transition ?? "") && save({ transition: transition || undefined })} />
        <h4>ノート</h4>
        <textarea rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (slide.notes ?? "") && save({ notes })} />
      </section>
      <section>
        <h4>本文（JSON）</h4>
        <textarea className="mono" rows={14} value={json} onChange={(e) => setJson(e.target.value)} />
        {err && <div className="lint"><li className="error">{err}</li></div>}
        <Btn
          state={act.is("body")}
          onClick={() => {
            try {
              setErr("");
              const b = JSON.parse(json) as Record<string, unknown>;
              void save({ ...b, type: slide.type } as Partial<Slide>, "body");
            } catch (e) {
              setErr((e as Error).message);
            }
          }}
        >
          {act.is("body") === "pending" ? "保存中…" : "本文を保存"}
        </Btn>
      </section>
    </>
  );
}

/** 本文だけ（管理用の項目を除く） */
function body(s: Slide) {
  const { id: _i, outlineRef: _o, locked: _l, variants: _v, proposedSplit: _p, review: _r, source: _s, notes: _n, transition: _t, lintOverride: _lo, ...rest } = s;
  return rest;
}

function ProfileFile({ view, onDeck, onError }: { view: DeckView; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const [v, setV] = useState(view.deck.meta.profile ?? "");
  const act = useAction(onError);
  return (
    <section>
      <h4>プロフィールファイル（deck.yaml からの相対パス。空なら ~/.config/mzslide/profile.yaml）</h4>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const meta = { ...view.deck.meta, profile: v || undefined };
          void act.run("set", () => api.putDeck({ ...view.deck, meta }), onDeck);
        }}
      >
        <input value={v} placeholder="../profile.yaml" onChange={(e) => setV(e.target.value)} />
        <Btn state={act.is("set")}>設定</Btn>
      </form>
    </section>
  );
}

type Img = { src: string; alt?: string };

/** スライドの画像。content は visual.image / visual.images（4 枚まで）、screenshot は image（1 枚）。other は画像に入れ替わる今の visual */
function slideImages(s: Slide): { list: Img[]; max: number; other?: string } | undefined {
  if (s.type === "screenshot") return { list: s.image ? [s.image] : [], max: 1 };
  if (s.type !== "content") return undefined;
  const v = s.visual;
  if (!v) return { list: [], max: 4 };
  if ("image" in v) return { list: [v.image], max: 4 };
  if ("images" in v) return { list: v.images, max: 4 };
  return { list: [], max: 4, other: Object.keys(v)[0] };
}

/** 画像の並びをスライドの差分にする（1 枚なら visual.image、0 枚なら消す） */
function withImages(s: Slide, list: Img[]): Partial<Slide> {
  if (s.type === "screenshot") return { image: list[0] } as Partial<Slide>;
  return { visual: list.length === 0 ? undefined : list.length === 1 ? { image: list[0]! } : { images: list } } as Partial<Slide>;
}

/** File → base64（data URL の後ろ） */
const readBase64 = (f: File) =>
  new Promise<string>((ok, ng) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^[^,]*,/, ""));
    r.onerror = () => ng(r.error);
    r.readAsDataURL(f);
  });

/** 画像の追加・並べ替え・削除。ドロップ、ファイル選択、貼り付け（Ctrl+V）で入れる。入れたファイルは Deck の assets/ に置く */
function Images({ slide, onSave, onError }: { slide: Slide; onSave: (patch: Partial<Slide>, key: string) => Promise<void>; onError: (e: unknown) => void }) {
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState(false);
  const info = slideImages(slide);
  const addRef = useRef<(files: File[]) => Promise<void>>(async () => {});
  // 貼り付け（Ctrl+V）は画面のどこでも。文字の入力欄への貼り付けは邪魔しない
  useEffect(() => {
    if (!info) return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.("input, textarea, [contenteditable], .cm-editor")) return;
      const fs = [...(e.clipboardData?.files ?? [])];
      if (!fs.length) return;
      e.preventDefault();
      void addRef.current(fs);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [!!info]);
  if (!info) return null;
  const { list, max, other } = info;
  const single = max === 1;
  const room = single ? 1 : max - list.length;
  const add = async (files: File[]) => {
    const imgs = files.filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|svg)$/i.test(f.name)).slice(0, room);
    if (!imgs.length || sending) return;
    setSending(true);
    try {
      const added: Img[] = [];
      for (const f of imgs) added.push({ src: (await api.uploadImage(f.name, await readBase64(f))).src });
      await onSave(withImages(slide, single ? added : [...list, ...added]), "images");
    } catch (e) {
      onError(e);
    } finally {
      setSending(false);
    }
  };
  addRef.current = add;
  const move = (i: number, d: -1 | 1) => {
    const next = [...list];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    void onSave(withImages(slide, next), "images");
  };
  return (
    <section>
      <h4>画像</h4>
      {list.length > 0 && (
        <ul className="mini image-list">
          {list.map((im, i) => (
            <li key={`${i}:${im.src}`}>
              <img src={assetUrl(im.src)} alt={im.alt ?? ""} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
              <code title={im.src}>{im.src}</code>
              {!single && (
                <>
                  <button className="ghost" disabled={sending || i === 0} title="左へ" onClick={() => move(i, -1)}>
                    ←
                  </button>
                  <button className="ghost" disabled={sending || i === list.length - 1} title="右へ" onClick={() => move(i, 1)}>
                    →
                  </button>
                </>
              )}
              <button className="ghost" disabled={sending} onClick={() => void onSave(withImages(slide, list.filter((_, j) => j !== i)), "images")}>
                外す
              </button>
            </li>
          ))}
        </ul>
      )}
      {room > 0 ? (
        <label
          className={`drop${over ? " over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void add([...e.dataTransfer.files]);
          }}
        >
          {sending ? (
            <>
              <Spinner /> 入れている…
            </>
          ) : (
            <>
              {single && list.length ? "差し替える画像" : "画像"}をドロップ・クリックして選ぶ・Ctrl+V で貼り付け（PNG / JPEG / SVG{single ? "" : `、あと ${room} 枚`}）
            </>
          )}
          <input type="file" accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml" multiple={!single} hidden onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }} />
        </label>
      ) : (
        <div className="hint">{max} 枚まで</div>
      )}
      {other && <div className="hint">入れると、いまの {other} と入れ替わる（元に戻すは undo）</div>}
      {!single && list.length > 1 && <div className="hint">横に並ぶ。高さは揃う</div>}
    </section>
  );
}

/** スライドの中のアイコン（図のノード・visual.icons）と、要素 ID（その場編集と同じ命名） */
type IconField = { elementId: string; label: string; icon: string; iconColor?: ColorName; withColor: (c: ColorName | undefined) => Partial<Slide> };

/** スライドの中のアイコンと、色を変えたときのスライドの差分 */
function iconFields(s: Slide): IconField[] {
  type Item = { id?: string; label?: string; icon?: string; iconColor?: ColorName };
  type Dg = { nodes: Item[] };
  const a = s as unknown as { diagram?: Dg; visual?: { diagram?: Dg; icons?: Item[] } };
  const set = (x: Item, c: ColorName | undefined): Item => {
    const { iconColor: _c, ...rest } = x;
    return c ? { ...rest, iconColor: c } : rest;
  };
  const out: IconField[] = [];
  const dg = a.diagram ?? a.visual?.diagram;
  for (const n of dg?.nodes ?? []) {
    if (!n.icon) continue;
    const withColor = (c: ColorName | undefined): Partial<Slide> => {
      const d = { ...dg!, nodes: dg!.nodes.map((m) => (m === n ? set(m, c) : m)) };
      return (a.diagram ? { diagram: d } : { visual: { ...a.visual, diagram: d } }) as Partial<Slide>;
    };
    out.push({ elementId: `${s.id}_d_ni_${n.id}`, label: n.label ?? n.id ?? "", icon: n.icon, ...(n.iconColor ? { iconColor: n.iconColor } : {}), withColor });
  }
  (a.visual?.icons ?? []).forEach((ic, k) => {
    const withColor = (c: ColorName | undefined): Partial<Slide> => ({ visual: { icons: a.visual!.icons!.map((m, j) => (j === k ? set(m, c) : m)) } }) as Partial<Slide>;
    out.push({ elementId: `${s.id}_d_ni_i${k}`, label: ic.label ?? `アイコン ${k + 1}`, icon: ic.icon!, ...(ic.iconColor ? { iconColor: ic.iconColor } : {}), withColor });
  });
  return out;
}

type DgList = Record<string, Record<string, unknown>[] | undefined>;

/** 図の色（ノード・線・グループ・吹き出し）。プレビューで要素をクリックしても同じことができる。変えるとスライドは locked */
function DiagramColors({ slide, onDeck, onError }: { slide: Slide; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const a = slide as unknown as { diagram?: DgList; visual?: { diagram?: DgList } };
  const dg = a.diagram ?? a.visual?.diagram;
  const [pending, setPending] = useState<string | null>(null);
  if (!dg) return null;
  const kinds = (["nodes", "edges", "groups", "callouts"] as const).filter((kind) => (dg[kind] ?? []).length);
  const label = { nodes: "ノード", edges: "線", groups: "グループ", callouts: "吹き出し" } as const;
  return (
    <section>
      <details>
        <summary>
          <h4 className="inline">図の色</h4> <span className="hint inline">（既定は style の色。プレビューで図をクリックしても変えられる）</span>
        </summary>
        {kinds.map((kind) => (
          <div key={kind} className="dc-kind">
            <div className="dc-head">{label[kind]}</div>
            {(dg[kind] ?? []).map((x, k) => (
              <div key={k} className="dc-row">
                <span className="dc-name" title={diagramItemName(kind, x)}>
                  {diagramItemName(kind, x)}
                </span>
                {colorPropsOf(kind, x).map(([prop, name]) => {
                  const key = `${kind}:${k}:${prop}`;
                  const v = (x[prop] as ColorName | undefined) ?? "";
                  return (
                    <label key={prop} className="icon-color">
                      {name}
                      <i className="swatch" style={{ background: v ? tokenColor[v] : "transparent" }} />
                      <select
                        value={v}
                        disabled={pending !== null}
                        onChange={(e) => {
                          setPending(key);
                          api
                            .setColor(slide.id, kind, k, prop, e.target.value || null)
                            .then(onDeck, onError)
                            .finally(() => setPending(null));
                        }}
                      >
                        <option value="">既定</option>
                        {pickColors.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      {pending === key && <Spinner />}
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        ))}
      </details>
    </section>
  );
}

/** アイコンに使える色（背景用のものは除く） */
const iconColors = colorNames.filter((c) => !["bg", "codeBg", "textSub"].includes(c));

function Icons({ slide, onSave, onDeck, onError }: { slide: Slide; onSave: (patch: Partial<Slide>, key: string) => Promise<void>; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const fields = iconFields(slide);
  const [target, setTarget] = useState<string | null>(null);
  const [mode, setMode] = useState<"search" | "import">("search");
  const [importOnly, setImportOnly] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; source: "local" | "iconify"; license: string }[]>([]);
  const [done, setDone] = useState("");
  const act = useAction(onError);
  const close = () => {
    setTarget(null);
    setImportOnly(false);
    setHits([]);
  };
  return (
    <section>
      <h4>アイコン</h4>
      {fields.length > 0 && (
        <ul className="mini icon-fields">
          {fields.map((f) => (
            <li key={f.elementId}>
              <img src={iconThumb(f.icon)} alt="" width={18} height={18} onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> {f.label}: <code>{f.icon}</code>{" "}
              <span className="icon-color">
                <i className="swatch" style={{ background: f.iconColor ? tokenColor[f.iconColor] : "transparent" }} />
                <select
                  value={f.iconColor ?? ""}
                  title="アイコンの色"
                  disabled={act.is(`color:${f.elementId}`) === "pending"}
                  onChange={(e) => void act.run(`color:${f.elementId}`, () => onSave(f.withColor((e.target.value || undefined) as ColorName | undefined), `color:${f.elementId}`))}
                >
                  <option value="">既定の色</option>
                  {iconColors.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {act.is(`color:${f.elementId}`) === "pending" && <Spinner />}
              </span>{" "}
              <button
                className="ghost"
                onClick={() => {
                  setImportOnly(false);
                  setTarget(target === f.elementId ? null : f.elementId);
                }}
              >
                差し替え
              </button>
            </li>
          ))}
        </ul>
      )}
      {!target && !importOnly && (
        <button className="ghost" onClick={() => { setDone(""); setImportOnly(true); }}>
          素材集に持ち込む（SVG / PNG）
        </button>
      )}
      {done && <div className="hint">{done}</div>}
      {importOnly && (
        <IconImport
          onCancel={close}
          onError={onError}
          onDone={(v) => {
            setDone(`${v.id} を素材集に入れた（図では icon: "${v.id}"）`);
            close();
            onDeck(v);
          }}
        />
      )}
      {target && (
        <>
          <div className="tabs small">
            <button className={mode === "search" ? "on" : ""} onClick={() => setMode("search")}>
              検索
            </button>
            <button className={mode === "import" ? "on" : ""} onClick={() => setMode("import")}>
              持ち込む
            </button>
          </div>
          {mode === "search" ? (
            <>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (q.trim()) void act.run("search", () => api.searchIcons(q), (r) => setHits(r.hits));
                }}
              >
                <input value={q} placeholder="英語のキーワード（例: server database）" onChange={(e) => setQ(e.target.value)} />
                <Btn state={act.is("search") === "pending" ? "pending" : "idle"}>検索</Btn>
              </form>
              {act.is("search") === "done" && !hits.length && <div className="hint">見つからない（別の英語のキーワードで）</div>}
              <div className="icon-hits">
                {hits.map((h) => {
                  const st = act.is(`pick:${h.id}`);
                  return (
                    <button
                      key={h.id}
                      className={`ghost${st === "pending" ? " is-busy" : ""}`}
                      disabled={act.any}
                      aria-busy={st === "pending"}
                      title={`${h.id}（${h.source === "local" ? "素材集" : "Iconify"}、${h.license}）`}
                      onClick={() =>
                        act.run(`pick:${h.id}`, () => api.setField(slide.id, target, h.id), (v) => {
                          setDone(`${h.id} に差し替えた`);
                          close();
                          onDeck(v);
                        })
                      }
                    >
                      {st === "pending" ? <Spinner /> : <img src={iconThumb(h.id, h.source)} alt={h.id} width={24} height={24} />}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <IconImport
              target={{ slideId: slide.id, elementId: target }}
              onCancel={close}
              onError={onError}
              onDone={(v) => {
                setDone(`${v.id} に差し替えた`);
                close();
                onDeck(v);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

const licenseChoices = ["MIT", "Apache-2.0", "ISC", "CC0-1.0", "CC-BY-4.0", "自作", "社内素材"];

/** ファイル名から local:<name> の name を作る */
const nameFrom = (file: string) =>
  file
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/** 持ち込みアイコンの取り込み（ドロップ・ファイル選択・URL）。target があれば、取り込んだあとそのアイコンを差し替える */
function IconImport({
  target,
  onDone,
  onCancel,
  onError,
}: {
  target?: { slideId: string; elementId: string };
  onDone: (v: DeckView & { id: string }) => void;
  onCancel: () => void;
  onError: (e: unknown) => void;
}) {
  const [file, setFile] = useState<{ name: string; data: string; preview: string; svg: boolean } | null>(null);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [license, setLicense] = useState("");
  const [source, setSource] = useState("");
  const [memo, setMemo] = useState("");
  const [keywords, setKeywords] = useState("");
  const [recolor, setRecolor] = useState(true);
  const [replace, setReplace] = useState(false);
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState(false);
  const pick = (f: File | undefined) => {
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      setFile({ name: f.name, data: s.slice(s.indexOf(",") + 1), preview: s, svg: /svg/i.test(f.type) || /\.svg$/i.test(f.name) });
      setUrl("");
      if (!name) setName(nameFrom(f.name));
    };
    r.readAsDataURL(f);
  };
  const ready = !!(file || /^https?:\/\//i.test(url)) && /^[a-z0-9][a-z0-9-]{0,39}$/.test(name) && !!license.trim();
  const isSvg = file ? file.svg : !/\.png($|\?)/i.test(url);
  return (
    <form
      className="icon-import"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setSending(true);
        api
          .importIcon({
            name,
            license,
            ...(source ? { source } : {}),
            ...(memo ? { memo } : {}),
            ...(keywords.trim() ? { keywords: keywords.split(/[,\s]+/).filter(Boolean) } : {}),
            recolor,
            replace,
            ...(file ? { data: file.data } : { url }),
            ...(target ?? {}),
          })
          .then(onDone, onError)
          .finally(() => setSending(false));
      }}
    >
      <label
        className={`drop${over ? " over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          pick(e.dataTransfer.files[0]);
        }}
      >
        {file ? (
          <>
            <img src={file.preview} alt="" width={40} height={40} /> {file.name}
          </>
        ) : (
          "SVG / PNG をドロップ、またはクリックして選ぶ"
        )}
        <input type="file" accept=".svg,.png,image/svg+xml,image/png" hidden onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {!file && (
        <input
          value={url}
          placeholder="または URL（https://…/icon.svg）"
          onChange={(e) => {
            setUrl(e.target.value);
            const m = /\/([^/?#]+)(?:[?#].*)?$/.exec(e.target.value);
            if (!name && m) setName(nameFrom(m[1]!));
          }}
        />
      )}
      <label>
        名前 <code>local:</code>
        <input value={name} placeholder="my-server" onChange={(e) => setName(e.target.value.toLowerCase())} />
      </label>
      <label>
        ライセンス（必須）
        <input list="icon-licenses" value={license} placeholder="MIT / CC0-1.0 / 自作 …" onChange={(e) => setLicense(e.target.value)} />
        <datalist id="icon-licenses">
          {licenseChoices.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
      </label>
      <label>
        出典
        <input value={source} placeholder={url || "URL や作者名（省略可）"} onChange={(e) => setSource(e.target.value)} />
      </label>
      <label>
        キーワード
        <input value={keywords} placeholder="検索用（例: server rack）" onChange={(e) => setKeywords(e.target.value)} />
      </label>
      <label>
        メモ
        <input value={memo} onChange={(e) => setMemo(e.target.value)} />
      </label>
      {isSvg && (
        <label className="row">
          <input type="checkbox" checked={recolor} onChange={(e) => setRecolor(e.target.checked)} /> 単色として塗り直す（図の色に合わせる）
        </label>
      )}
      <label className="row">
        <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> 同じ名前があれば置き換える
      </label>
      <div className="row">
        <Btn state={sending ? "pending" : "idle"} disabled={!ready}>
          {sending ? "取り込み中…" : target ? "取り込んで差し替え" : "取り込む"}
        </Btn>
        <button type="button" className="ghost" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}
