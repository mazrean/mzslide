import { useEffect, useRef, useState } from "react";
import { api, type DeckView } from "./api.js";

type Edit = { elementId: string; value: string; x: number; y: number; w: number; h: number };

/** スライドのプレビュー（段階表示は縦に並べる）。文字をダブルクリックすると、その場で記法のまま編集できる */
export function Preview({ slideId, version, onDeck, onError }: { slideId: string; version: number; onDeck: (v: DeckView) => void; onError: (e: unknown) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.6);
  const [height, setHeight] = useState(540);
  const [edit, setEdit] = useState<Edit | null>(null);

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
        try {
          const { value } = await api.getField(slideId, d.elementId);
          setEdit({ elementId: d.elementId, value, x: d.rect.x, y: d.rect.y, w: d.rect.w, h: d.rect.h });
        } catch {
          // 編集できない要素（目次・自己紹介など）は何もしない
        }
      }
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [slideId]);

  useEffect(() => setEdit(null), [slideId]);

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
        <iframe
          ref={frame}
          title="preview"
          src={`/api/preview/${slideId}?v=${version}`}
          style={{ width: 960, height, transform: `scale(${scale})` }}
        />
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
      <p className="hint">文字をダブルクリックで編集（`**強調**` などの記法のまま）。手で編集したスライドは locked になり、AI の再生成で上書きされない。</p>
    </div>
  );
}
