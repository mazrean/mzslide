import { useEffect, useState } from "react";
import { api, slideLabel, type DeckView, type Diagnostic, type Slide } from "./api.js";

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
        <Lint ds={ds} />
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

function Lint({ ds }: { ds: Diagnostic[] }) {
  if (!ds.length) return <div className="lint ok">lint: 問題なし</div>;
  return (
    <ul className="lint">
      {ds.map((d, i) => (
        <li key={i} className={d.severity}>
          <b>{d.ruleId}</b> {d.message}
          {d.fixHint && <div className="fix">→ {d.fixHint}</div>}
        </li>
      ))}
    </ul>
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
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; source: string; license: string }[]>([]);
  if (!fields.length) return null;
  return (
    <section>
      <h4>アイコン</h4>
      <ul className="mini">
        {fields.map((f) => (
          <li key={f.elementId}>
            {f.label}: <code>{f.icon}</code>{" "}
            <button className="ghost" onClick={() => setTarget(target === f.elementId ? null : f.elementId)}>
              差し替え
            </button>
          </li>
        ))}
      </ul>
      {target && (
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
                    setTarget(null);
                    setHits([]);
                    onDeck(v);
                  }, onError)
                }
              >
                <img src={`https://api.iconify.design/${h.id.replace(":", "/")}.svg`} alt={h.id} width={24} height={24} />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
