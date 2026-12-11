import { markdown } from "@codemirror/lang-markdown";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, type DecorationSet } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";

const setMarks = StateEffect.define<number[]>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setMarks)) {
        const doc = tr.state.doc;
        v = Decoration.set(
          e.value.filter((l) => l >= 1 && l <= doc.lines).map((l) => Decoration.line({ class: "cm-changed" }).range(doc.line(l).from)),
          true,
        );
      }
    }
    return v;
  },
  provide: (f) => EditorView.decorations.from(f),
});

type Props = {
  text: string;
  /** 「アウトラインが変わっています」の印を付ける行 */
  changedLines: number[];
  onSave: (text: string) => void;
  onDirty: (dirty: boolean) => void;
  onCursorLine: (line: number) => void;
};

export function OutlineEditor({ text, changedLines, onSave, onDirty, onCursorLine }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | undefined>(undefined);
  const saved = useRef(text);
  const cb = useRef({ onSave, onDirty, onCursorLine });
  cb.current = { onSave, onDirty, onCursorLine };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          basicSetup,
          markdown({ addKeymap: false }), // 「- 」の自動継続は、子項目の字下げと衝突するので切る
          marks,
          EditorView.lineWrapping,
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: (ev) => {
                cb.current.onSave(ev.state.doc.toString());
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onDirty(u.state.doc.toString() !== saved.current);
            if (u.selectionSet && !u.docChanged) cb.current.onCursorLine(u.state.doc.lineAt(u.state.selection.main.head).number);
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // サーバ側の内容が変わったら（保存後・undo 後）差し替える
  useEffect(() => {
    const v = view.current;
    saved.current = text;
    if (v && v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
    cb.current.onDirty(false);
  }, [text]);

  useEffect(() => {
    view.current?.dispatch({ effects: setMarks.of(changedLines) });
  }, [changedLines]);

  // ヘッダの「保存」ボタン
  useEffect(() => {
    const on = () => view.current && cb.current.onSave(view.current.state.doc.toString());
    document.addEventListener("mzslide:save-outline", on);
    return () => document.removeEventListener("mzslide:save-outline", on);
  }, []);

  return <div className="outline-editor" ref={host} />;
}
