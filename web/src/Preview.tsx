import { useEffect, useRef, useState } from "react";
import { colorPropsOf, diagramItemOf, getColor, type DiagramItem } from "../../src/core/deck/edit.js";
import { color as tokenColor, type ColorName } from "../../src/core/layout/tokens.js";
import { api, type DeckView, type Slide } from "./api.js";
import { Spinner } from "./ui.js";

/** 図の色に選べるトークン（背景用は除く） */
export const pickColors = (["navy", "text", "gray", "red", "orange", "green", "teal", "purple", "link", "white"] as ColorName[]).filter((c) => c in tokenColor);

type Edit = { elementId: string; value: string; x: number; y: number; w: number; h: number };
type Rect = { x: number; y: number; w: number; h: number };
type Sel = { elementId: string; item: DiagramItem; rect: Rect };

/** スライドのプレビュー（段階表示は縦に並べる）。文字をダブルクリックすると、その場で記法のまま編集できる */
export function Preview({ slide, version, onDeck, onError }: { slide: Slide; version: number; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const slideId = slide.id;
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.6);
  const [height, setHeight] = useState(540);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [sel, setSel] = useState<{ elementId: string; rect: Rect } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const slideRef = useRef(slide);
  slideRef.current = slide;
  // 選んだ要素は、スライドが変わっても（色を変えた後も）同じ ID で引き直す
  const selected: Sel | null = sel ? (() => {
    const item = diagramItemOf(slide, sel.elementId);
    return item ? { ...sel, item } : null;
  })() : null;

  const startEdit = async (elementId: string, rect: Rect) => {
    try {
      const { value } = await api.getField(slideId, elementId);
      setEdit({ elementId, value, ...rect });
    } catch {
      // 編集できない要素（目次・自己紹介など）は何もしない
    }
  };

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setScale(Math.min(1.2, (el.clientWidth - 2) / 960)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const on = async (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow) return;
      const d = ev.data as { type: string; height?: number; elementId?: string; rect?: { x: number; y: number; w: number; h: number } };
      if (d.type === "mzslide:height" && d.height) setHeight(d.height);
      if (d.type === "mzslide:edit" && d.elementId && d.rect) {
        setSel(null);
        await startEdit(d.elementId, d.rect);
      }
      if (d.type === "mzslide:select") {
        const ok = d.elementId && d.rect && diagramItemOf(slideRef.current, d.elementId);
        setSel(ok ? { elementId: d.elementId!, rect: d.rect! } : null);
      }
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [slideId]);

  useEffect(() => {
    setEdit(null);
    setSel(null);
  }, [slideId]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && setSel(null);
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);

  const changeColor = async (s: Sel, prop: string, value: string) => {
    setSaving(prop);
    try {
      onDeck(await api.setColor(slideId, s.item.kind, s.item.index, prop, value || null));
    } catch (err) {
      onError(err);
    } finally {
      setSaving(null);
    }
  };

  const commit = async () => {
    if (!edit) return;
    const e = edit;
    setEdit(null);
    try {
      onDeck(await api.setField(slideId, e.elementId, e.value));
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="preview" ref={wrap}>
      <div className="preview-inner" style={{ height: height * scale }}>
        <div className="preview-clip">
          <iframe
            ref={frame}
            title="preview"
            src={`/api/preview/${slideId}?v=${version}`}
            style={{ width: 960, height, transform: `scale(${scale})` }}
          />
        </div>
        {selected && !edit && (
          <>
            <div className="pick-box" style={{ left: selected.rect.x * scale - 3, top: selected.rect.y * scale - 3, width: selected.rect.w * scale + 6, height: selected.rect.h * scale + 6 }} />
            <div
              className="pick-bar"
              style={{
                left: Math.max(0, Math.min(selected.rect.x * scale, 960 * scale - 300)),
                // 要素の下に出す（スライドの下にはみ出してもよい。サムネイルの上に重なる）
                top: (selected.rect.y + selected.rect.h) * scale + 8,
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <b className="pick-name" title={selected.item.name}>
                {selected.item.name}
              </b>
              {colorPropsOf(selected.item.kind, itemOf(slide, selected.item)).map(([prop, name]) => {
                const v = getColor(slide, selected.item.kind, selected.item.index, prop) ?? "";
                return (
                  <label key={prop} className="icon-color">
                    {name}
                    <i className="swatch" style={{ background: v ? tokenColor[v] : "transparent" }} />
                    <select value={v} disabled={saving !== null} onChange={(e) => void changeColor(selected, prop, e.target.value)}>
                      <option value="">既定</option>
                      {pickColors.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    {saving === prop && <Spinner />}
                  </label>
                );
              })}
              {selected.item.textElementId && (
                <button className="ghost" onClick={() => void startEdit(selected.item.textElementId!, selected.rect)}>
                  文字を編集
                </button>
              )}
              <button className="ghost" title="閉じる（Esc）" onClick={() => setSel(null)}>
                ×
              </button>
            </div>
          </>
        )}
        {edit && (
          <textarea
            className="inline-edit"
            autoFocus
            value={edit.value}
            style={{ left: edit.x * scale - 4, top: edit.y * scale - 4, width: Math.max(edit.w * scale + 8, 240), minHeight: edit.h * scale + 8 }}
            onChange={(ev) => setEdit({ ...edit, value: ev.target.value })}
            onBlur={commit}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" && !ev.shiftKey) {
                ev.preventDefault();
                void commit();
              }
              if (ev.key === "Escape") setEdit(null);
            }}
          />
        )}
      </div>
      <p className="hint">文字をダブルクリックで編集（`**強調**` などの記法のまま）。図の要素はクリックで選ぶと、色と文字を変えられる。手で編集したスライドは locked になり、AI の再生成で上書きされない。</p>
    </div>
  );
}

function itemOf(s: Slide, item: DiagramItem): Record<string, unknown> {
  const a = s as unknown as { diagram?: Record<string, unknown[]>; visual?: { diagram?: Record<string, unknown[]>; icons?: unknown[] } };
  const list = item.kind === "icons" ? a.visual?.icons : (a.diagram ?? a.visual?.diagram)?.[item.kind];
  return (list?.[item.index] ?? {}) as Record<string, unknown>;
}
