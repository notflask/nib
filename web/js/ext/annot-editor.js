// Annotations in the editor. The field holds where each passage is now: typing moves the ranges, undo brings a
// deleted one back, and text that arrives from outside (sync, another program) is searched again by its anchor.
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view";
import { StateEffect, StateField } from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";
import { keepsAnchor, makeAnchor, resolve } from "./annot-core.js";

const PERSIST_MS = 1500;
/** [{ id, at: {from,to}|null, anchor, ver, color, resolved, active }] — the whole list for this note. */
export const setMarks = StateEffect.define();
const restore = StateEffect.define({
  map: (list, changes) => list.map((m) => ({ id: m.id, from: changes.mapPos(m.from, 1), to: changes.mapPos(m.to, -1) })),
});
const byUser = (tr) => ["input", "delete", "undo", "redo", "move"].some((e) => tr.isUserEvent(e));

export const marks = StateField.define({
  create: () => [],
  update(list, tr) {
    for (const e of tr.effects) if (e.is(setMarks)) {
      const have = new Map(list.map((m) => [m.id, m]));
      // the range that followed the typing wins over a stored anchor that has not changed since
      list = e.value.map((m) => { const old = have.get(m.id); return old && old.ver === m.ver && old.at ? { ...m, at: old.at } : m; });
    }
    if (!tr.docChanged || !list.length) return list;
    let text = null;
    const find = (a) => resolve(text ??= tr.newDoc.toString(), a);
    const user = byUser(tr);
    list = list.map((m) => {
      if (!user) return { ...m, at: find(m.anchor) };       // replaced from outside: positions mean nothing
      if (!m.at) return { ...m, at: find(m.anchor) };       // detached: it may have just been pasted back
      const from = tr.changes.mapPos(m.at.from, 1), to = tr.changes.mapPos(m.at.to, -1);
      return { ...m, at: to > from ? { from, to } : find(m.anchor) };
    });
    for (const e of tr.effects) if (e.is(restore)) for (const r of e.value) {
      const i = list.findIndex((m) => m.id === r.id);
      if (i >= 0 && r.to > r.from) list[i] = { ...list[i], at: { from: r.from, to: r.to } };
    }
    return list;
  },
  provide: (f) => EditorView.decorations.from(f, (list) => Decoration.set(
    list.filter((m) => m.at && (!m.resolved || m.active)).map((m) => Decoration.mark({
      class: `cm-annot annot-c${m.color}${m.active ? " active" : ""}${m.resolved ? " resolved" : ""}`,
      attributes: { "data-annot": m.id },
    }).range(m.at.from, m.at.to)), true)),
});

// The second pane's read-only editor: the same look, no behaviour. Added to its state only when there is something.
const setPeer = StateEffect.define();
const peerField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) if (e.is(setPeer)) return e.value;
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});
const drawn = new WeakMap();   // state field value -> what it shows
export function paintPeerEditor(view, list) {
  const shown = list.filter((a) => a.at && !a.resolved);
  const sig = JSON.stringify(shown.map((a) => [a.id, a.color, a.at.from, a.at.to]));
  const have = view.state.field(peerField, false);
  if (have ? drawn.get(have) === sig : !shown.length) return;
  const deco = Decoration.set(shown.map((a) => Decoration.mark({ class: `cm-annot annot-c${a.color}` }).range(a.at.from, a.at.to)), true);
  drawn.set(deco, sig);
  view.dispatch({ effects: [...(have ? [] : [StateEffect.appendConfig.of(peerField)]), setPeer.of(deco)] });
}

/** Undo of an edit inside or over a passage also restores exactly where the passage was. */
const undoRanges = invertedEffects.of((tr) => {
  const list = tr.startState.field(marks, false);
  if (!list || !tr.docChanged) return [];
  const hit = list.filter((m) => m.at && tr.changes.touchesRange(m.at.from, m.at.to)).map((m) => ({ id: m.id, from: m.at.from, to: m.at.to }));
  return hit.length ? [restore.of(hit)] : [];
});

/** `control` is the extension (annot.js): told about new views, selections and edits; asked for anchors to store. */
export function editorExtension(control) {
  const watch = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view; this.timer = 0; this.note = null; this.dirty = null;
      control.addView(this);
    }
    update(u) {
      if (u.docChanged) {
        if (u.transactions.some(byUser)) {
          this.dirty = { doc: u.state.doc, list: u.state.field(marks) };
          clearTimeout(this.timer);
          this.timer = setTimeout(() => this.persist(), PERSIST_MS);
        } else this.dirty = null;
      } else if (this.dirty) this.dirty.list = u.state.field(marks);
      if (u.selectionSet) control.selected(this);
      if (u.docChanged || u.geometryChanged || u.viewportChanged) control.moved(this, u.docChanged);
    }
    /** Writes the anchors of passages that were edited. */
    persist() {
      clearTimeout(this.timer);
      const d = this.dirty;
      this.dirty = null;
      if (!d || !this.note) return;
      const text = d.doc.toString();
      for (const m of d.list) {
        if (!m.at || m.id === "draft") continue;
        const next = makeAnchor(text, m.at.from, m.at.to), old = m.anchor;
        if ((next.quote !== old.quote || next.prefix !== old.prefix || next.suffix !== old.suffix) && keepsAnchor(next.quote, old.orig || old.quote))
          control.anchored(this.note, m.id, next);
      }
    }
    destroy() { this.persist(); control.dropView(this); }
  }, {
    eventHandlers: {
      click(e) {
        const el = e.target.closest?.("[data-annot]");
        if (el && this.view.state.selection.main.empty && !e.metaKey && !e.ctrlKey) control.open(el.dataset.annot, el);
        return false;
      },
    },
  });
  return [marks, undoRanges, watch];
}
