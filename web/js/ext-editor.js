// Editor side of the extensions: block widgets below fenced blocks whose language an extension renders,
// and the extra slash-menu items. All of it is data-driven from the registry, so nothing is left behind when an extension is off.
import { EditorView, Decoration, WidgetType, keymap } from "@codemirror/view";
import { Prec, StateEffect, StateField } from "@codemirror/state";
import { blockRenderer, ensureLoaded, claimedLang, editorWidgetLangs, findFences, slashItems } from "./extensions.js";

export const refreshExtWidgets = StateEffect.define();

class BlockWidget extends WidgetType {
  constructor(lang, source, index) { super(); this.lang = lang; this.source = source; this.index = index; }
  eq(o) { return o.lang === this.lang && o.source === this.source && o.index === this.index; }
  toDOM(view) {
    const el = document.createElement("div");
    el.className = "cm-ext-widget pv-ext-block";
    el.dataset.extLang = this.lang;
    const ctx = { el, lang: this.lang, index: this.index, editor: true, isCurrent: () => el.isConnected };
    const r = blockRenderer(this.lang);
    const run = (rr) => Promise.resolve(rr.editorWidget === true ? rr.preview(this.source, ctx) : rr.editorWidget(this.source, ctx))
      .then((out) => {
        el.textContent = ""; if (out) el.append(out); el.dataset.rendered = "1";
        if (rr.editorUpdate && typeof ResizeObserver === "function") (el._ro = new ResizeObserver(() => view.requestMeasure())).observe(el); // its height changes as it is used
        view.requestMeasure();
      })
      .catch((err) => { el.textContent = String(err?.message || err); });
    if (r?.editorWidget) run(r);
    else { const id = claimedLang(this.lang); if (id) ensureLoaded(id).then(() => { const rr = blockRenderer(this.lang); if (rr?.editorWidget) run(rr); }); }
    return el;
  }
  /** A renderer with `editorUpdate` keeps its DOM (scroll, focus) when the block's text changes. */
  updateDOM(dom) {
    if (dom.dataset.extLang !== this.lang || !dom.dataset.rendered) return false;
    return blockRenderer(this.lang)?.editorUpdate?.(dom, this.source, { index: this.index }) === true;
  }
  destroy(dom) { dom._ro?.disconnect(); }
  ignoreEvent() { return true; }
}

/** The selection is inside the fence (not just touching it): a replaced block shows its source then. */
const inside = (sel, a, b) => sel.ranges.some((r) => r.to > a && r.from < b);

function build(state) {
  const langs = new Set(editorWidgetLangs());
  const none = { deco: Decoration.none, spans: [], replaced: [], hidden: [] };
  if (!langs.size) return none;
  const text = state.doc.toString();
  const ranges = [], spans = [], replaced = [], hidden = [];
  const seen = new Map();
  for (const f of findFences(text, "")) {
    if (!langs.has(f.lang)) continue;
    const idx = seen.get(f.lang) ?? 0; seen.set(f.lang, idx + 1);
    spans.push([f.fenceFrom, f.fenceTo]);
    const source = text.slice(f.from, f.to);
    const widget = new BlockWidget(f.lang, source, idx);
    // `editorReplace`: the widget stands in for the whole fence (only a closed, readable one).
    const to = Math.min(state.doc.length, f.fenceTo);
    const closed = f.to < text.length && /(```|~~~)[ \t]*$/.test(text.slice(f.fenceFrom, to));
    if (closed && blockRenderer(f.lang)?.editorReplace?.(source)) {
      const open = inside(state.selection, f.fenceFrom, to);
      replaced.push([f.fenceFrom, to, open]);
      if (!open) { hidden.push([f.fenceFrom, to]); ranges.push(Decoration.replace({ widget, block: true }).range(f.fenceFrom, to)); continue; }
    }
    ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(to));
  }
  return { deco: Decoration.set(ranges, true), spans, replaced, hidden };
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
    if (tr.selection && v.replaced.some(([a, b, open]) => inside(tr.state.selection, tr.changes.mapPos(a), tr.changes.mapPos(b)) !== open)) return build(tr.state);
    if (!tr.docChanged) return v;
    const map = ([a, b, ...rest]) => [tr.changes.mapPos(a), tr.changes.mapPos(b), ...rest];
    return { deco: v.deco.map(tr.changes), spans: v.spans.map(map), replaced: v.replaced.map(map), hidden: v.hidden.map(map) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    // the caret steps over a replaced block instead of into its hidden text
    EditorView.atomicRanges.of((view) => Decoration.set((view.state.field(f, false)?.hidden || []).map(([a, b]) => Decoration.mark({}).range(a, b)), true)),
  ],
});

/** Backspace or Delete next to a replaced block selects it first, so one key press never removes a whole table. */
const guard = (forward) => (view) => {
  const { main } = view.state.selection, doc = view.state.doc;
  if (!main.empty) return false;
  for (const [a, b] of view.state.field(field, false)?.hidden || []) {
    const line = doc.lineAt(main.head);
    const next = forward ? main.head + 1 === a : main.head === b + 1;
    const at = forward ? main.head === a : main.head === b;
    if (next && !line.length) return false; // an empty line beside the block can simply go
    if (next || at) { view.dispatch({ selection: { anchor: a, head: b } }); return true; }
  }
  return false;
};

export const extWidgets = () => [field, Prec.highest(keymap.of([{ key: "Backspace", run: guard(false) }, { key: "Delete", run: guard(true) }]))];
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
