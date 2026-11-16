import { useCallback, useEffect, useMemo, useState } from "react";
import { api, connectEvents, slideLabel, type DeckView, type OutlineLine } from "./api.js";
import { OutlineEditor } from "./OutlineEditor.js";
import { Preview } from "./Preview.js";
import { SidePanel } from "./SidePanel.js";

export function App() {
  const [view, setView] = useState<DeckView>();
  const [outline, setOutline] = useState<{ text: string; lines: OutlineLine[] }>();
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [exported, setExported] = useState<string>();

  const onError = useCallback((e: unknown) => setError((e as Error).message ?? String(e)), []);
  const onDeck = useCallback((v: DeckView) => {
    setView(v);
    setBusy(v.busy);
  }, []);
  const refresh = useCallback(() => api.deck().then(onDeck, onError), [onDeck, onError]);

  useEffect(() => {
    void refresh();
    api.outline().then(setOutline, onError);
    return connectEvents((e) => {
      if (e.type === "deck") void refresh();
      if (e.type === "log") setLog((l) => [...l.slice(-200), e.text]);
      if (e.type === "busy") setBusy(e.task);
      if (e.type === "exported") setExported(e.url);
    });
  }, [refresh, onError]);

  const slides = view?.deck.slides ?? [];
  const slide = slides.find((s) => s.id === sel) ?? slides[0];

  // undo / redo（テキスト入力中は各入力欄のものを使う）
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, .cm-editor")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        (e.shiftKey ? api.redo() : api.undo()).then(onDeck, onError);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        api.redo().then(onDeck, onError);
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const i = slides.findIndex((s) => s.id === slide?.id);
        const n = slides[i + (e.key === "ArrowDown" ? 1 : -1)];
        if (n) {
          e.preventDefault();
          setSel(n.id);
        }
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [slides, slide, onDeck, onError]);

  /** アウトラインの「変わった項目」の行 */
  const changedLines = useMemo(() => {
    if (!view || !outline) return [];
    const refs = new Set(slides.filter((s) => view.outlineChanged.includes(s.id)).map((s) => s.outlineRef));
    return outline.lines.filter((l) => refs.has(l.id)).map((l) => l.line);
  }, [view, outline, slides]);

  const saveOutline = async (text: string) => {
    try {
      const r = await api.putOutline(text);
      setOutline({ text, lines: r.lines });
      onDeck(r);
      setLog((l) => [...l, ...(r.changes.length ? r.changes : ["アウトラインを保存した（変更なし）"]), ...r.warnings.map((w) => `warn ${w.line}行: ${w.message}`)]);
      setError("");
    } catch (e) {
      onError(e);
    }
  };

  const gotoLine = (line: number) => {
    if (!outline) return;
    // カーソル行以前で最も近い項目
    const hit = [...outline.lines].filter((l) => l.line <= line).sort((a, b) => b.line - a.line)[0];
    const s = hit && slides.find((x) => x.outlineRef === hit.id && !["agenda"].includes(x.type));
    if (s) setSel(s.id);
  };

  const errors = view?.diagnostics.filter((d) => d.severity === "error").length ?? 0;
  const pending = slides.filter((s) => !["title", "profile", "agenda", "promo"].includes(s.type) && !s.source && !s.locked).length;

  return (
    <div className="app">
      <header>
        <b className="logo">mzslide</b>
        <span className="title">{view?.deck.meta.title}</span>
        <span className="spacer" />
        {busy && <span className="busy">{busy}中…</span>}
        <button className="ghost" disabled={!view?.canUndo} onClick={() => api.undo().then(onDeck, onError)} title="Ctrl+Z">
          元に戻す
        </button>
        <button className="ghost" disabled={!view?.canRedo} onClick={() => api.redo().then(onDeck, onError)} title="Ctrl+Shift+Z">
          やり直す
        </button>
        <button disabled={!!busy || dirty} onClick={() => api.generate().catch(onError)} title={dirty ? "アウトラインを保存してから" : ""}>
          生成{pending ? `（未生成 ${pending}）` : ""}
        </button>
        <button
          className="primary"
          disabled={!!busy || errors > 0}
          title={errors ? `lint の error が ${errors} 件` : "Google スライドへ書き出す"}
          onClick={() => api.exportDeck().then((r) => setExported(r.url), onError)}
        >
          Google スライドへ書き出し
        </button>
      </header>
      {(error || exported) && (
        <div className={`banner ${error ? "error" : "ok"}`}>
          {error ? (
            <pre>{error}</pre>
          ) : (
            <span>
              書き出した:{" "}
              <a href={exported} target="_blank" rel="noreferrer">
                {exported}
              </a>
            </span>
          )}
          <button className="ghost" onClick={() => (setError(""), setExported(undefined))}>
            閉じる
          </button>
        </div>
      )}
      <main>
        <section className="left">
          <div className="pane-head">
            アウトライン（talk.md）{dirty && <span className="badge warn">未保存</span>}
            <span className="spacer" />
            <button disabled={!dirty} onClick={() => document.dispatchEvent(new CustomEvent("mzslide:save-outline"))}>
              保存（Ctrl+S）
            </button>
          </div>
          {outline && <OutlineEditor text={outline.text} changedLines={changedLines} onSave={saveOutline} onDirty={setDirty} onCursorLine={gotoLine} />}
        </section>
        <section className="center">
          {slide && view && <Preview slideId={slide.id} version={view.version} onDeck={onDeck} onError={onError} />}
          <div className="thumbs">
            {slides.map((s, i) => {
              const bad = view?.diagnostics.some((d) => d.slideId === s.id && d.severity === "error");
              return (
                <button key={s.id} className={`thumb ${s.id === slide?.id ? "on" : ""}`} onClick={() => setSel(s.id)} title={slideLabel(s)}>
                  <img src={`/api/thumb/${s.id}.png?v=${view?.version}`} alt="" loading="lazy" />
                  <span className="no">
                    {i + 1}
                    {bad && <i className="dot error" />}
                    {s.review && !s.review.pass && <i className="dot warn" />}
                    {s.locked && <i className="dot lock" />}
                  </span>
                </button>
              );
            })}
          </div>
          <pre className="log">{log.slice(-8).join("\n")}</pre>
        </section>
        {slide && view && <SidePanel view={view} slide={slide} busy={busy} onDeck={onDeck} onError={onError} />}
      </main>
    </div>
  );
}
