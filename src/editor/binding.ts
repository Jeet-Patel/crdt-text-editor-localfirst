import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { Annotation, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { SyncEngine } from "../sync/sync";

const remoteOrigin = Annotation.define<boolean>();

export function mountEditor(parent: HTMLElement, engine: SyncEngine): EditorView {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: engine.rga.toString(),
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        EditorView.theme({
          "&": { height: "100%", fontSize: "14px" },
          ".cm-content": {
            fontFamily: "ui-monospace, Menlo, monospace",
            padding: "10px",
            overflowWrap: "anywhere",
          },
          ".cm-scroller": { overflow: "auto" },
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          for (const tr of update.transactions) {
            if (tr.annotation(remoteOrigin) === true) continue;
            const changes: Array<{ fromA: number; toA: number; inserted: string }> = [];
            tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
              changes.push({ fromA, toA, inserted: inserted.toString() });
            });
            for (let i = changes.length - 1; i >= 0; i--) {
              const { fromA, toA, inserted } = changes[i]!;
              if (toA > fromA) engine.localDelete(fromA, toA - fromA);
              if (inserted.length > 0) engine.localInsert(fromA, inserted);
            }
          }
        }),
      ],
    }),
  });

  engine.setChangeListener((edits) => {
    for (const e of edits) {
      view.dispatch({
        changes: { from: e.from, to: e.to, insert: e.insert },
        annotations: remoteOrigin.of(true),
      });
    }
  });

  return view;
}
