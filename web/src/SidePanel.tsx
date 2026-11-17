import { useEffect, useState } from "react";
import { api, iconThumb, slideLabel, type DeckView, type Diagnostic, type Slide } from "./api.js";

type Msg = { role: "user" | "assistant"; text: string };
type Props = { view: DeckView; slide: Slide; busy: string | null; onDeck: (v: DeckView) => void; onError: (e: unknown) => void };

const autoTypes = new Set(["title", "profile", "agenda", "promo"]);

export function SidePanel({ view, slide, busy, onDeck, onError }: Props) {
  const [tab, setTab] = useState<"ai" | "props">("ai");
  const ds = view.diagnostics.filter((d) => d.slideId === slide.id);
  const auto = autoTypes.has(slide.type);
  const run = (f: () => Promise<DeckView>) => f().then(onDeck, onError);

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
          {!auto && <Variants slide={slide} onAdopt={(n) => run(() => api.adopt(slide.id, n))} />}
          {slide.proposedSplit && (
            <section>
              <h4>分割の提案（{slide.proposedSplit.length} 枚）</h4>
              <ol className="mini">
                {slide.proposedSplit.map((b, i) => (
                  <li key={i}>{bodyLabel(b)}</li>
                ))}
              </ol>
              <div className="row">
                <button onClick={() => run(() => api.split(slide.id, true))}>承認して分割</button>
                <button className="ghost" onClick={() => run(() => api.split(slide.id, false))}>
                  却下
                </button>
              </div>
            </section>
          )}
          {!auto && <Chat key={slide.id} slide={slide} busy={busy} onDeck={onDeck} onError={onError} />}
          {!auto && (
            <section className="row">
              <button disabled={!!busy || slide.locked} onClick={() => api.generate({ only: [slide.outlineRef], force: true }).catch(onError)}>
                このスライドを再生成
              </button>
              <button className="ghost" disabled={!!busy} onClick={() => run(() => api.review(slide.id))}>
                3 秒テスト
              </button>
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
  const [fetching, setFetching] = useState(false);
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
        <button
          disabled={fetching}
          onClick={() => {
            setFetching(true);
            api
              .fetchDeckIcons()
              .then((r) => {
                setFailed(r.errors);
                onDeck(r);
              }, onError)
              .finally(() => setFetching(false));
          }}
        >
          {fetching ? "取り込み中…" : "足りないアイコンを取り込む（Deck 全体）"}
        </button>
      )}
    </>
  );
}

function bodyLabel(b: { type: string } & Record<string, unknown>): string {
  return `${b.type}: ${slideLabel(b as unknown as Slide)}${typeof b.lead === "string" ? ` — ${b.lead}` : ""}`.replace(/\*\*/g, "");
}

function Variants({ slide, onAdopt }: { slide: Slide; onAdopt: (n: number) => void }) {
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
            <button onClick={() => onAdopt(i)}>この案にする</button>
          </div>
        ))}
      </div>
    </section>
  );
}

function Chat({ slide, busy, onDeck, onError }: { slide: Slide; busy: string | null; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const send = async (m: string) => {
    if (!m.trim()) return;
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
        {waiting && <div className="msg assistant">考え中…</div>}
      </div>
      <div className="quick">
        {["もっと短く", "図にして", "別案"].map((q) => (
          <button key={q} className="ghost" disabled={waiting || !!busy || slide.locked} onClick={() => send(q)}>
            {q}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <input value={text} disabled={waiting || !!busy || slide.locked} placeholder={slide.locked ? "locked を外すと AI に頼める" : "このスライドへの指示"} onChange={(e) => setText(e.target.value)} />
      </form>
    </section>
  );
}

function Props({ view, slide, onDeck, onError }: { view: DeckView; slide: Slide; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const [notes, setNotes] = useState(slide.notes ?? "");
  const [transition, setTransition] = useState(slide.transition ?? "");
  const [json, setJson] = useState(() => JSON.stringify(body(slide), null, 2));
  const [err, setErr] = useState("");
  useEffect(() => {
    setNotes(slide.notes ?? "");
    setTransition(slide.transition ?? "");
    setJson(JSON.stringify(body(slide), null, 2));
  }, [slide]);
  const save = (patch: Partial<Slide>) => {
    const slides = view.deck.slides.map((s) => (s.id === slide.id ? ({ ...s, ...patch } as Slide) : s));
    api.putDeck({ ...view.deck, slides }).then(onDeck, onError);
  };
  return (
    <>
      <section>
        <label className="row">
          <input type="checkbox" checked={!!slide.locked} onChange={(e) => api.lock(slide.id, e.target.checked).then(onDeck, onError)} /> locked（AI の再生成で上書きしない）
        </label>
      </section>
      {slide.type === "profile" && <ProfileFile view={view} onDeck={onDeck} onError={onError} />}
      <Icons slide={slide} onDeck={onDeck} onError={onError} />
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
        <button
          onClick={() => {
            try {
              setErr("");
              const b = JSON.parse(json) as Record<string, unknown>;
              save({ ...b, type: slide.type } as Partial<Slide>);
            } catch (e) {
              setErr((e as Error).message);
            }
          }}
        >
          本文を保存
        </button>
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
  return (
    <section>
      <h4>プロフィールファイル（deck.yaml からの相対パス。空なら ~/.config/mzslide/profile.yaml）</h4>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const meta = { ...view.deck.meta, profile: v || undefined };
          api.putDeck({ ...view.deck, meta }).then(onDeck, onError);
        }}
      >
        <input value={v} placeholder="../profile.yaml" onChange={(e) => setV(e.target.value)} />
        <button>設定</button>
      </form>
    </section>
  );
}

/** スライドの中のアイコン（図のノード・visual.icons）と、要素 ID（その場編集と同じ命名） */
function iconFields(s: Slide): { elementId: string; label: string; icon: string }[] {
  const a = s as unknown as { diagram?: Dg; visual?: { diagram?: Dg; icons?: { icon: string; label?: string }[] } };
  type Dg = { nodes: { id: string; label?: string; icon?: string }[] };
  const dg = a.diagram ?? a.visual?.diagram;
  const out = (dg?.nodes ?? []).filter((n) => n.icon).map((n) => ({ elementId: `${s.id}_d_ni_${n.id}`, label: n.label ?? n.id, icon: n.icon! }));
  (a.visual?.icons ?? []).forEach((ic, k) => out.push({ elementId: `${s.id}_d_ni_i${k}`, label: ic.label ?? `アイコン ${k + 1}`, icon: ic.icon }));
  return out;
}

function Icons({ slide, onDeck, onError }: { slide: Slide; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const fields = iconFields(slide);
  const [target, setTarget] = useState<string | null>(null);
  const [mode, setMode] = useState<"search" | "import">("search");
  const [importOnly, setImportOnly] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; source: "local" | "iconify"; license: string }[]>([]);
  const [done, setDone] = useState("");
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
                  api.searchIcons(q).then((r) => setHits(r.hits), onError);
                }}
              >
                <input value={q} placeholder="英語のキーワード（例: server database）" onChange={(e) => setQ(e.target.value)} />
                <button>検索</button>
              </form>
              <div className="icon-hits">
                {hits.map((h) => (
                  <button
                    key={h.id}
                    className="ghost"
                    title={`${h.id}（${h.source === "local" ? "素材集" : "Iconify"}、${h.license}）`}
                    onClick={() =>
                      api.setField(slide.id, target, h.id).then((v) => {
                        close();
                        onDeck(v);
                      }, onError)
                    }
                  >
                    <img src={iconThumb(h.id, h.source)} alt={h.id} width={24} height={24} />
                  </button>
                ))}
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
        <button disabled={!ready || sending}>{sending ? "取り込み中…" : target ? "取り込んで差し替え" : "取り込む"}</button>
        <button type="button" className="ghost" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}
