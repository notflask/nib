// Everything the Vim layer paints into the text: yank flash, jump labels and the preview of `:s`.
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";

const setMarks = StateEffect.define();   // { kind, ranges: DecorationSet }

class Label extends WidgetType {
  constructor(text, kind) { super(); this.text = text; this.kind = kind; }
  eq(o) { return o.text === this.text && o.kind === this.kind; }
  toDOM() {
    const s = document.createElement("span");
    s.className = this.kind;
    s.textContent = this.text;
    return s;
  }
}

export const marksField = StateField.define({
  create: () => ({}),
  update(value, tr) {
    let next = value;
    if (tr.docChanged) next = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v.map(tr.changes)]));
    for (const e of tr.effects) if (e.is(setMarks)) next = { ...next, [e.value.kind]: e.value.ranges };
    return next;
  },
  provide: (f) => EditorView.decorations.compute([f], (state) => {
    const sets = Object.values(state.field(f));
    return Decoration.set(sets.flatMap((set) => { const out = []; for (const it = set.iter(); it.value; it.next()) out.push(it.value.range(it.from, it.to)); return out; }), true);
  }),
});

const put = (view, kind, list) => { if (view.state.field(marksField, false)) view.dispatch({ effects: setMarks.of({ kind, ranges: Decoration.set(list, true) }) }); };

export function flash(view, ranges) {
  put(view, "yank", ranges.filter((r) => r.to > r.from).map((r) => Decoration.mark({ class: "nib-yank" }).range(r.from, r.to)));
  clearTimeout(view.nibFlash);
  view.nibFlash = setTimeout(() => { if (view.dom.isConnected) put(view, "yank", []); }, 320);
}

export const showLabels = (view, targets) =>
  put(view, "leap", targets.map((t) => Decoration.widget({ widget: new Label(t.label, "nib-leap"), side: -1 }).range(t.pos)));

/** `edits` = [{ from, to, insert }] (document offsets); insert null while only the pattern is typed. */
export function showReplace(view, edits) {
  const list = [];
  for (const e of edits) {
    if (e.to > e.from) list.push(Decoration.mark({ class: e.insert === null ? "nib-sub-hit" : "nib-sub-old" }).range(e.from, e.to));
    if (e.insert) list.push(Decoration.widget({ widget: new Label(e.insert.replace(/\n/g, "↵"), "nib-sub-new"), side: 1 }).range(e.to));
  }
  put(view, "sub", list);
}
