// Editor side of the extensions: block widgets below fenced blocks whose language an extension renders,
// and the extra slash-menu items. All of it is data-driven from the registry, so nothing is left behind when an extension is off.
import { EditorView, Decoration, ViewPlugin, WidgetType } from "@codemirror/view";
import { Compartment, StateEffect, StateField } from "@codemirror/state";
import { blockRenderer, ensureLoaded, claimedLang, editorWidgetLangs, findFences, slashItems, editorExtensions, onChange } from "./extensions.js";

export const refreshExtWidgets = StateEffect.define();

class BlockWidget extends WidgetType {
  constructor(lang, source, index) { super(); this.lang = lang; this.source = source; this.index = index; }
  eq(o) { return o.lang === this.lang && o.source === this.source && o.index === this.index; }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-ext-widget pv-ext-block";
    el.dataset.extLang = this.lang;
    const ctx = { el, lang: this.lang, index: this.index, editor: true, isCurrent: () => el.isConnected };
    const r = blockRenderer(this.lang);
    const run = (rr) => Promise.resolve(rr.editorWidget === true ? rr.preview(this.source, ctx) : rr.editorWidget(this.source, ctx))
      .then((out) => { el.textContent = ""; if (out) el.append(out); el.dataset.rendered = "1"; })
      .catch((err) => { el.textContent = String(err?.message || err); });
    if (r?.editorWidget) run(r);
    else { const id = claimedLang(this.lang); if (id) ensureLoaded(id).then(() => { const rr = blockRenderer(this.lang); if (rr?.editorWidget) run(rr); }); }
    return el;
  }
  ignoreEvent() { return true; }
}

function build(state) {
  const langs = new Set(editorWidgetLangs());
  const wanted = [...new Set([...langs])];
  if (!wanted.length) return { deco: Decoration.none, atomic: Decoration.none, spans: [] };
  const text = state.doc.toString();
  const ranges = [], spans = [], hidden = [];
  const seen = new Map();
  for (const f of findFences(text, "")) {
    if (!langs.has(f.lang)) continue;
    const idx = seen.get(f.lang) ?? 0; seen.set(f.lang, idx + 1);
    spans.push([f.fenceFrom, f.fenceTo]);
    const source = text.slice(f.from, f.to), widget = new BlockWidget(f.lang, source, idx);
    if (blockRenderer(f.lang)?.replaces?.(source)) {
      // the widget stands in for the whole block; the caret steps over it and Backspace removes it in one go
      const range = Decoration.replace({ widget, block: true }).range(f.fenceFrom, f.fenceTo);
      ranges.push(range); hidden.push(range);
    } else ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(Math.min(state.doc.length, f.fenceTo)));
  }
  return { deco: Decoration.set(ranges, true), atomic: Decoration.set(hidden, true), spans };
}

const touches = (tr, spans, hasLangs) => {
  if (!hasLangs) return false;
  let hit = false;
  tr.changes.iterChanges((fa, ta, _fb, _tb, ins) => {
    if (hit) return;
    if (ins.toString().includes("`") || tr.startState.sliceDoc(fa, ta).includes("`")) hit = true;
    else for (const [a, b] of spans) if (fa <= b && ta >= a) { hit = true; break; }
  });
  return hit;
};

const field = StateField.define({
  create: (state) => build(state),
  update(v, tr) {
    const forced = tr.effects.some((e) => e.is(refreshExtWidgets));
    if (forced || touches(tr, v.spans, editorWidgetLangs().length > 0 || v.spans.length > 0)) return build(tr.state);
    if (!tr.docChanged) return v;
    return { deco: v.deco.map(tr.changes), atomic: v.atomic.map(tr.changes), spans: v.spans.map(([a, b]) => [tr.changes.mapPos(a), tr.changes.mapPos(b)]) };
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.atomicRanges.of((view) => view.state.field(f).atomic)],
});

// CodeMirror extensions registered by extensions. Every editor follows the registry by itself.
const slot = new Compartment();
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const follow = (initial) => ViewPlugin.define((view) => {
  let have = initial, gone = false;
  const sync = () => queueMicrotask(() => {
    const next = editorExtensions();
    if (gone || same(have, next)) return;
    have = next;
    view.dispatch({ effects: slot.reconfigure(next) });
  });
  const off = onChange(sync);
  sync();
  return { destroy() { gone = true; off(); } };
});

export const extWidgets = () => { const now = editorExtensions(); return [field, slot.of(now), follow(now)]; };
export const refreshWidgets = (view) => view.dispatch({ effects: refreshExtWidgets.of(null) });

/** Slash-menu completions contributed by extensions. `insert` may contain ¦ for the caret; or `run(view, from, to)`. */
export function extSlashOptions() {
  return slashItems().map((s) => ({
    label: s.label,
    detail: s.detail,
    apply(view, _, from, to) {
      if (s.run) {
        view.dispatch({ changes: { from: from - 1, to, insert: "" } });
        s.run(view, from - 1);
        return;
      }
      const insert = s.insert.replace("¦", "");
      const anchor = from - 1 + (s.insert.includes("¦") ? s.insert.indexOf("¦") : insert.length);
      view.dispatch({ changes: { from: from - 1, to, insert }, selection: { anchor }, scrollIntoView: true });
    },
  }));
}
