import { useCallback, useEffect, useMemo, useState } from "react";
import { api, connectEvents, slideLabel, type DeckView, type OutlineLine } from "./api.js";
import { mergeProblem } from "../../src/core/deck/merge.js";
import { OutlineEditor } from "./OutlineEditor.js";
import { Preview } from "./Preview.js";
import { SidePanel } from "./SidePanel.js";
import { Btn, Spinner, useAction, useInflight } from "./ui.js";

export function App() {
  const [view, setView] = useState<DeckView>();
  const [outline, setOutline] = useState<{ text: string; lines: OutlineLine[] }>();
  const [dirty, setDirty] = useState(false);
  const [sel, setSel] = useState<string>();
  /** 複数選択の端（Shift+クリック）。もう一方の端は選択中のスライド */
  const [rangeEnd, setRangeEnd] = useState<string>();
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState("");

  const onError = useCallback((e: unknown) => setError((e as Error).message ?? String(e)), []);
  const onDeck = useCallback((v: DeckView) => {
    setView(v);
    setBusy(v.busy);
  }, []);
  const act = useAction(onError);
  const net = useInflight();
  const refresh = useCallback(() => api.deck().then(onDeck, onError), [onDeck, onError]);

  useEffect(() => {
    void refresh();
    api.outline().then(setOutline, onError);
    return connectEvents((e) => {
      if (e.type === "deck") {
        void refresh();
        // 統合・undo は talk.md も変える。同じ文なら、編集中の欄には触らない
        api.outline().then((o) => setOutline((cur) => (cur?.text === o.text ? cur : o)), onError);
      }
      if (e.type === "log") setLog((l) => [...l.slice(-200), e.text]);
      if (e.type === "busy") setBusy(e.task);
    });
  }, [refresh, onError]);

  const slides = view?.deck.slides ?? [];
  const slide = slides.find((s) => s.id === sel) ?? slides[0];
  const select = (id: string) => {
    setSel(id);
    setRangeEnd(undefined);
  };
  const from = slides.findIndex((s) => s.id === slide?.id);
  const end = slides.findIndex((s) => s.id === rangeEnd);
  const range = end < 0 || end === from ? [] : slides.slice(Math.min(from, end), Math.max(from, end) + 1);
  const toMerge = (range.length ? range : slides.slice(from, from + 2)).map((s) => s.id);
  const mergeBlock = dirty ? "アウトラインを保存してから" : mergeProblem(slides, toMerge);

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
          select(n.id);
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

  const saveOutline = (text: string) =>
    act.run(
      "outline",
      () => api.putOutline(text),
      (r) => {
        setOutline({ text, lines: r.lines });
        onDeck(r);
        setLog((l) => [...l, ...(r.changes.length ? r.changes : ["アウトラインを保存した（変更なし）"]), ...r.warnings.map((w) => `warn ${w.line}行: ${w.message}`)]);
        setError("");
      },
    );

  const gotoLine = (line: number) => {
    if (!outline) return;
    // カーソル行以前で最も近い項目
    const hit = [...outline.lines].filter((l) => l.line <= line).sort((a, b) => b.line - a.line)[0];
    const s = hit && slides.find((x) => x.outlineRef === hit.id && !["agenda"].includes(x.type));
    if (s) select(s.id);
  };

  const errors = view?.diagnostics.filter((d) => d.severity === "error").length ?? 0;
  const pending = slides.filter((s) => !["title", "profile", "agenda", "promo"].includes(s.type) && !s.source && !s.locked).length;

  return (
    <div className="app">
      <header>
        <b className="logo">mzslide</b>
        <span className="title">{view?.deck.meta.title}</span>
        <span className="spacer" />
        {net.count > 0 && !busy ? (
          <span className="saving" role="status">
            <Spinner />
            通信中…
          </span>
        ) : net.justDone && !busy ? (
          <span className="saving ok" role="status">
            ✓ 保存した
          </span>
        ) : null}
        {busy && (
          <span className="busy" role="status">
            <Spinner />
            {busy}中…
          </span>
        )}
        <Btn className="ghost" state={act.is("undo")} disabled={!view?.canUndo} onClick={() => act.run("undo", api.undo, onDeck)} title="Ctrl+Z">
          元に戻す
        </Btn>
        <Btn className="ghost" state={act.is("redo")} disabled={!view?.canRedo} onClick={() => act.run("redo", api.redo, onDeck)} title="Ctrl+Shift+Z">
          やり直す
        </Btn>
        <Btn
          state={busy === "生成" ? "pending" : act.is("gen")}
          disabled={!!busy || dirty}
          onClick={() => act.run("gen", () => api.generate())}
          title={dirty ? "アウトラインを保存してから" : ""}
        >
          {busy === "生成" ? "生成中…" : `生成${pending ? `（未生成 ${pending}）` : ""}`}
        </Btn>
        <Btn
          className="primary"
          disabled={!slide}
          title={`このスライドから発表する（新しいタブ。F: 全画面、S: 発表者用の窓）${errors ? `\nlint の error が ${errors} 件ある` : ""}`}
          onClick={() => window.open(`/api/present?slide=${encodeURIComponent(slide?.id ?? "")}`, "mzslide-present")}
        >
          発表
        </Btn>
      </header>
      {error && (
        <div className="banner error">
          <pre>{error}</pre>
          <button className="ghost" onClick={() => setError("")}>
            閉じる
          </button>
        </div>
      )}
      <main>
        <section className="left">
          <div className="pane-head">
            アウトライン（talk.md）{dirty && <span className="badge warn">未保存</span>}
            <span className="spacer" />
            <Btn state={act.is("outline")} disabled={!dirty} onClick={() => document.dispatchEvent(new CustomEvent("mzslide:save-outline"))}>
              {act.is("outline") === "pending" ? "保存中…" : "保存（Ctrl+S）"}
            </Btn>
          </div>
          {outline && <OutlineEditor text={outline.text} changedLines={changedLines} onSave={saveOutline} onDirty={setDirty} onCursorLine={gotoLine} />}
        </section>
        <section className="center">
          {slide && view && <Preview slide={slide} version={view.version} onDeck={onDeck} onError={onError} />}
          <div className="row">
            <Btn
              className={range.length ? "" : "ghost"}
              state={busy === "統合" ? "pending" : act.is("merge")}
              disabled={!!busy || !!mergeBlock}
              title={mergeBlock ?? "AI が 1 枚に作り直す。項目が違うなら、アウトラインの項目もまとめる（元に戻せる）"}
              onClick={() =>
                act.run("merge", () => api.merge(toMerge), (v) => {
                  onDeck(v);
                  select(toMerge[0]!);
                })
              }
            >
              {busy === "統合" ? "統合中…" : range.length ? `選んだ ${range.length} 枚を 1 枚に統合` : "次のスライドと統合"}
            </Btn>
            {range.length ? (
              <button className="ghost" onClick={() => setRangeEnd(undefined)}>
                選択を解除
              </button>
            ) : null}
            <span className="fix">{range.length ? mergeBlock : "Shift+クリックで、統合するスライドを複数選ぶ"}</span>
          </div>
          <div className="thumbs">
            {slides.map((s, i) => {
              const bad = view?.diagnostics.some((d) => d.slideId === s.id && d.severity === "error");
              return (
                <button key={s.id} className={`thumb ${s.id === slide?.id ? "on" : range.includes(s) ? "in-range" : ""}`} onClick={(e) => (e.shiftKey ? setRangeEnd(s.id) : select(s.id))} title={slideLabel(s)}>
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
