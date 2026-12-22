// Suggestion mode: what an agent proposed (src-tauri/src/suggest.rs keeps it) is drawn over the note as removed
// and new text, with accept and reject. The document changes only on accept, as one ordinary, undoable edit;
// undoing it brings the suggestion back. Only the focused editor shows suggestions, never the read-only peer pane.
import { StateEffect, StateField, Transaction, Prec } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, showTooltip } from "@codemirror/view";
import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Caret, badge, budget, diffText, who } from "./agent-writer.js";
import { icon } from "./icons.js";
import { tx, txn } from "./i18n.js";

// ── Finding the place (the same rules as `locate` in suggest.rs, tested against shared cases) ──
const KEY = 16;
const solid = (s) => [...s].filter((c) => !/\s/.test(c)).length;
/** The new text already stands at `at`: applying again would double it. */
const applied = (body, s, at) => s.new.length > s.old.length
  && (s.new.startsWith(s.old) && body.startsWith(s.new, at) || s.new.endsWith(s.old) && body.slice(0, at + s.old.length).endsWith(s.new));

/** Where `s.old` is in `body` now, or null: the place is gone or no longer certain. Nothing is guessed. */
export function locate(body, s) {
  if (s.end) return body.length;
  const { old, before, after } = s;
  if (!old) return null;
  const found = [];
  for (let i = body.indexOf(old); i >= 0; i = body.indexOf(old, i + 1)) found.push(i);
  const full = found.filter((i) => body.slice(0, i).endsWith(before) && body.startsWith(after, i + old.length));
  let at;
  if (full.length === 1) at = full[0];
  else {
    const score = (i) => (before.length < KEY ? i === before.length && body.startsWith(before) : body.slice(0, i).endsWith(before.slice(-KEY)))
      + (after.length < KEY ? body.slice(i + old.length) === after : body.startsWith(after.slice(0, KEY), i + old.length));
    const scores = found.map(score), best = Math.max(-1, ...scores);
    const top = found.filter((_, k) => scores[k] === best);
    if (top.length !== 1 || !(best > 0 || found.length === 1 && solid(old) >= 32)) return null;
    at = top[0];
  }
  return applied(body, s, at) ? null : at;
}

// ── Editor state ─────────────────────────────────────────
export const load = StateEffect.define();     // {noteId, items}
const resolve = StateEffect.define();         // suggestion: accepted (or rejected)
const restore = StateEffect.define();         // suggestion: an acceptance was undone
export const activate = StateEffect.define(); // id | null
const shown = StateEffect.define();           // {id, n}: how much of the new text the agent has typed

const hunksOf = (s) => (s.end ? [{ from: 0, to: 0, insert: s.new }] : diffText(s.old, s.new));
const item = (s) => ({ s, hunks: hunksOf(s), at: null, n: null });

/** Keep a found place while its text is still there (it moved along with the edits), else look again. */
function place(it, doc, text, changes) {
  const { s } = it, len = s.end ? 0 : s.old.length;
  if (s.end) return { ...it, at: doc.length };
  if (it.at != null) {
    const at = changes ? changes.mapPos(it.at, 1) : it.at;
    if (doc.sliceString(at, at + len) === s.old && !(s.new.length > len && s.new.startsWith(s.old) && doc.sliceString(at, at + s.new.length) === s.new))
      return at === it.at ? it : { ...it, at };
  }
  const at = locate(text(), s);
  return at === it.at ? it : { ...it, at };
}

/** In document order; the ones whose place is gone come last. */
const order = (items) => [...items].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.s.created - b.s.created);

export const suggestField = StateField.define({
  create: () => ({ noteId: null, items: [], active: null }),
  update(value, tr) {
    let { noteId, items, active } = value;
    let text;
    const read = () => (text ??= tr.newDoc.toString());
    if (tr.docChanged) items = items.map((it) => place(it, tr.newDoc, read, tr.changes));
    for (const e of tr.effects) {
      if (e.is(load)) {
        const old = new Map(noteId === e.value.noteId ? items.map((it) => [it.s.id, it]) : []);
        noteId = e.value.noteId;
        items = e.value.items.map((s) => place(old.get(s.id) || item(s), tr.newDoc, read));
      } else if (e.is(resolve)) items = items.filter((it) => it.s.id !== e.value.id);
      else if (e.is(restore) && !items.some((it) => it.s.id === e.value.id)) items = [...items, place(item(e.value), tr.newDoc, read)];
      else if (e.is(activate)) active = e.value;
      else if (e.is(shown)) items = items.map((it) => (it.s.id === e.value.id ? { ...it, n: e.value.n } : it));
    }
    if (active != null && !items.some((it) => it.s.id === active)) active = null;
    return noteId === value.noteId && active === value.active && items.length === value.items.length && items.every((it, i) => it === value.items[i])
      ? value : { noteId, items, active };
  },
});

const label = (s) => tx("Suggestion from {name}", { name: who(s.agent).name });

class Added extends WidgetType {
  constructor(text, s, on) { super(); this.text = text; this.s = s; this.on = on; }
  eq(o) { return o.text === this.text && o.s.id === this.s.id && o.on === this.on; }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-sg-ins" + (this.on ? " on" : "");
    el.dataset.aw = who(this.s.agent).kind;
    el.dataset.sg = this.s.id;
    el.textContent = this.text;   // agent text is never parsed as HTML
    return el;
  }
  ignoreEvent() { return false; }
}
class Handle extends WidgetType {
  constructor(s, on) { super(); this.s = s; this.on = on; }
  eq(o) { return o.s.id === this.s.id && o.on === this.on; }
  toDOM() {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "cm-sg-handle";
    el.dataset.aw = who(this.s.agent).kind;
    el.dataset.sg = this.s.id;
    el.setAttribute("aria-label", label(this.s));
    el.setAttribute("aria-expanded", String(this.on));
    el.innerHTML = badge(this.s.agent, 11);
    return el;
  }
  ignoreEvent() { return false; }
}

export function decorations(state) {
  const { items, active } = state.field(suggestField), out = [];
  for (const { s, hunks, at, n } of items) {
    if (at == null) continue;
    const on = s.id === active, kind = who(s.agent).kind;
    let left = n ?? Infinity, caret = n != null, end = at;
    for (const [i, h] of hunks.entries()) {
      const from = at + h.from, to = at + h.to;
      if (to > from) out.push(Decoration.mark({ class: "cm-sg-del" + (on ? " on" : ""), attributes: { "data-aw": kind, "data-sg": s.id } }).range(from, to));
      let text = h.insert.slice(0, Math.max(0, left));
      // whole new lines: the handle belongs at the end of the last one, not on the line after it
      const tail = i === hunks.length - 1 && n == null && text.length > 1 && text.endsWith("\n");
      if (tail) text = text.slice(0, -1), out.push(Decoration.widget({ widget: new Added("\n", s, on), side: 4 }).range(to));
      if (text) out.push(Decoration.widget({ widget: new Added(text, s, on), side: 1 }).range(to));
      if (caret && left <= h.insert.length) caret = false, out.push(Decoration.widget({ widget: new Caret(s.agent, state.doc.lineAt(to).number === 1), side: 2 }).range(to));
      left -= h.insert.length;
      end = to;
    }
    if (n == null) out.push(Decoration.widget({ widget: new Handle(s, on), side: 3 }).range(end));
  }
  return Decoration.set(out, true);
}

/** Undo of an acceptance brings the suggestion back, redo takes it again. */
export const undoable = invertedEffects.of((tr) => tr.effects.flatMap((e) => (e.is(resolve) && tr.docChanged ? [restore.of(e.value)] : e.is(restore) ? [resolve.of(e.value)] : [])));

// ── Accept, reject, move between ─────────────────────────
const field = (view) => view.state.field(suggestField, false);
const find = (view, id) => field(view)?.items.find((it) => it.s.id === id);
const neighbour = (view, id, step = 1) => {
  const all = order(field(view)?.items || []), i = all.findIndex((it) => it.s.id === id);
  return all.length > (i < 0 ? 0 : 1) ? all[(i < 0 ? (step > 0 ? 0 : all.length - 1) : (i + step + all.length) % all.length)].s.id : null;
};

/** One ordinary edit (its own undo step), as small as the change itself so a caret nearby stays put. */
export function accept(view, id, advance = true) {
  const it = find(view, id);
  if (!it || it.at == null || view.state.readOnly) return false;
  const { s, hunks, at } = it, next = advance ? neighbour(view, id) : null;
  view.dispatch({
    changes: hunks.map((h) => ({ from: at + h.from, to: at + h.to, insert: h.insert })),
    effects: [resolve.of(s), activate.of(next)],
    annotations: isolateHistory.of("full"),
    userEvent: "input.suggestion",
  });
  return true;
}
export function reject(view, id, advance = true) {
  const it = find(view, id);
  if (!it || view.state.readOnly) return false;
  view.dispatch({ effects: [resolve.of(it.s), activate.of(advance ? neighbour(view, id) : null)], annotations: Transaction.addToHistory.of(false) });
  return true;
}
export function acceptAll(view) {
  for (const id of order(field(view)?.items || []).map((it) => it.s.id)) accept(view, id, false);
}
export function rejectAll(view) {
  for (const it of [...(field(view)?.items || [])]) reject(view, it.s.id, false);
}
/** Select the next (or previous) suggestion and bring it into view. */
export function step(view, dir = 1) {
  const f = field(view);
  if (!f?.items.length) return false;
  const id = neighbour(view, f.active, dir) ?? f.items[0].s.id, it = find(view, id);
  view.dispatch({ effects: [activate.of(id), ...(it.at != null ? [EditorView.scrollIntoView(it.at, { y: "center" })] : [])] });
  return true;
}

// ── Card ─────────────────────────────────────────────────
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
function button(cls, glyph, text, run, only = false) {
  const b = el("button", "sg-btn " + cls);
  b.type = "button";
  b.innerHTML = icon(glyph, 16);
  if (only) b.setAttribute("aria-label", text);
  else b.append(el("span", null, text));
  b.addEventListener("mousedown", (e) => e.preventDefault());   // focus and caret stay in the note
  b.onclick = run;
  return b;
}
const row = (glyph, text, cls = "") => {
  const n = el("div", "sg-row " + cls);
  n.innerHTML = icon(glyph, 16);
  n.append(el("span", null, text));
  return n;
};
function card(view, it) {
  const { s } = it, box = el("div", "sg-card"), head = el("div", "sg-head"), mark = el("span", "sg-who");
  box.dataset.aw = who(s.agent).kind;
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", label(s));
  mark.innerHTML = badge(s.agent, 13);
  head.append(mark, el("strong", null, who(s.agent).name));
  box.append(head);
  if (s.reason) box.append(row("info", s.reason));
  const actions = el("div", "sg-actions");
  if (it.at == null) {
    box.append(row("eyeOff", tx("The passage changed. This suggestion cannot be applied."), "sg-gone"));
    if (s.old) box.append(row("minus", s.old, "sg-was"));
    if (s.new) box.append(row("plus", s.new, "sg-will"));
    actions.append(button("", "trash", tx("Dismiss"), () => reject(view, s.id)));
  } else actions.append(button("", "close", tx("Reject"), () => reject(view, s.id)), button("primary", "check", tx("Accept"), () => accept(view, s.id)));
  box.append(actions);
  return box;
}

const tooltip = showTooltip.compute([suggestField], (state) => {
  const f = state.field(suggestField), it = f.items.find((x) => x.s.id === f.active);
  if (!it || it.at == null) return null;
  return {
    pos: it.at + (it.hunks.at(-1)?.to || 0),
    above: false,
    create: (view) => ({ dom: card(view, it), offset: { x: -12, y: 6 } }),
  };
});

// ── Bar ──────────────────────────────────────────────────
function barPlugin(host) {
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.show());
      this.watch?.observe(view.dom);
      this.show();
    }
    update(u) { if (u.startState.field(suggestField, false) !== u.state.field(suggestField)) this.show(); }
    destroy() { this.watch?.disconnect(); this.bar?.remove(); }
    show() {
      const view = this.view, f = field(view);
      const pane = view.dom?.closest?.(".pane");
      // the card would float over whatever now covers the editor (calendar, preview): close it
      if (f?.active != null && !view.dom.offsetParent && find(view, f.active)?.at != null)
        setTimeout(() => { if (!view.dom.offsetParent && field(view)?.active != null) view.dispatch({ effects: activate.of(null) }); });
      if (!pane || !f?.items.length || !(view.dom.offsetParent || host().preview?.())) { this.bar?.remove(); this.bar = null; return; }
      if (!this.bar) {
        this.bar = el("div", "sg-bar");
        this.bar.setAttribute("role", "toolbar");
      }
      if (this.bar.parentElement !== pane) pane.append(this.bar);
      const n = f.items.length, names = new Set(f.items.map((it) => who(it.s.agent).name)), first = f.items[0].s;
      const title = names.size === 1 ? txn(n, "{n} suggestion from {name}", "{n} suggestions from {name}", { name: who(first.agent).name }) : txn(n, "{n} suggestion", "{n} suggestions");
      const active = f.items.find((it) => it.s.id === f.active);
      const key = JSON.stringify([title, active?.s.id, active?.at == null, f.items.some((it) => it.at != null)]);
      if (key === this.key && this.bar.firstChild) return;
      this.key = key;
      const go = (dir) => () => { if (!view.dom.offsetParent) host().show?.(); step(view, dir); };
      const line = el("div", "sg-line"), mark = el("span", "sg-who");
      line.dataset.aw = who(first.agent).kind;
      mark.innerHTML = names.size === 1 ? badge(first.agent, 13) : icon("bot", 14);
      const all = button("primary", "check", tx("Accept all"), () => acceptAll(view));
      all.disabled = !f.items.some((it) => it.at != null);
      const name = el("span", "sg-title", title);
      name.setAttribute("aria-live", "polite");
      line.append(mark, name,
        button("icon", "arrowUp", tx("Previous suggestion"), go(-1), true), button("icon", "arrowDown", tx("Next suggestion"), go(1), true),
        button("", "close", tx("Reject all"), () => rejectAll(view)), all);
      this.bar.setAttribute("aria-label", title);
      // a suggestion without a place has no spot in the text: its card sits on the bar
      this.bar.replaceChildren(...(active && active.at == null ? [card(view, active)] : []), line);
    }
  });
}

// ── Controller ───────────────────────────────────────────
export function createSuggestions() {
  let host = { options: () => ({}), views: () => [], onRows: () => {}, saved: async () => true, preview: () => false, show: () => {}, readOnly: () => false };
  let counts = {}, queue = Promise.resolve();
  const gone = new Set();      // accepted or rejected, so a list read before the removal cannot bring them back
  const attached = new Set();  // views showing suggestions
  const typing = new WeakMap();
  const then = (job) => (queue = queue.then(job).catch((e) => console.error("suggestions:", e)));

  /** Tell the backend what became of suggestions. Accepted text is saved first: it must never exist nowhere. */
  const store = EditorView.updateListener.of((u) => {
    for (const tr of u.transactions) for (const e of tr.effects) {
      if (!e.is(resolve) && !e.is(restore)) continue;
      const id = u.state.field(suggestField).noteId, s = e.value;
      const undone = e.is(restore), edit = tr.docChanged;
      undone ? gone.delete(s.id) : gone.add(s.id);
      then(async () => {
        if (edit && !undone && !(await host.saved())) return;
        await invoke(undone ? "suggestions_restore" : "suggestions_remove", undone ? { id, items: [s] } : { id, ids: [s.id] });
        await refreshCounts();
      });
    }
  });
  const extension = [
    suggestField,
    EditorView.decorations.compute([suggestField], decorations),
    undoable,
    store,
    tooltip,
    barPlugin(() => host),
    Prec.high(keymap.of([{ key: "Escape", run: (v) => (field(v)?.active != null ? (v.dispatch({ effects: activate.of(null) }), true) : false) }])),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        const hit = e.target.closest?.("[data-sg]"), f = field(view);
        if (hit) view.dispatch({ effects: activate.of(hit.dataset.sg) });
        else if (f?.active != null && !e.target.closest?.(".sg-card")) view.dispatch({ effects: activate.of(null) });
        return !!hit?.matches("button");
      },
      // the handle from the keyboard
      click(e, view) {
        const hit = e.target.closest?.("button[data-sg]");
        if (hit && e.detail === 0) view.dispatch({ effects: activate.of(hit.dataset.sg) });
        return !!hit;
      },
    }),
  ];

  /** Type the new suggestions in with the agent's cursor, one after the other. */
  function type(view, ids) {
    const calm = typeof document === "undefined" || document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const { agentWrite, agentSpeed } = host.options();
    if (calm || agentWrite === false || agentSpeed === "instant") return;
    let t = typing.get(view);
    if (!t) typing.set(view, (t = { ids: [] }));
    for (const id of ids) {
      const it = find(view, id);
      if (it?.at == null) continue;
      t.ids.push(id);
      view.dispatch({ effects: shown.of({ id, n: 0 }) });
    }
    const tick = () => {
      t.timer = null;
      const id = t.ids[0], it = id && find(view, id);
      if (!id) return;
      if (it && it.n != null) {
        const total = it.hunks.reduce((n, h) => n + h.insert.length, 0);
        t.start ??= Date.now();
        const done = (Date.now() - t.start) / budget(total, agentSpeed);
        view.dispatch({ effects: shown.of({ id, n: done >= 1 ? null : Math.floor(total * done) }) });
        if (done < 1) return (t.timer = setTimeout(tick, 32));
      }
      t.ids.shift();
      t.start = null;
      tick();
    };
    if (!t.timer) tick();
  }

  async function refreshCounts() {
    let next = {};
    try { next = (await invoke("suggestions_counts")) || {}; } catch { /* no agents here (web) */ }
    const changed = JSON.stringify(next) !== JSON.stringify(counts);
    counts = next;
    if (changed) host.onRows();
  }

  /** Show in each editor the suggestions of its note. Cheap when there are none. `fresh`: type new ones in. */
  function sync(fresh = false) {
    if (typeof __WEB__ !== "undefined" && __WEB__) return queue;   // agents only reach the desktop app
    return then(async () => {
      await refreshCounts();
      const views = host.readOnly() ? [] : host.views();
      for (const view of attached) if (!views.some((v) => v.editor.view === view)) {
        attached.delete(view);
        if (field(view)?.items.length) view.dispatch({ effects: load.of({ noteId: null, items: [] }) });
      }
      for (const { editor, noteId } of views) {
        const view = editor.view;
        const have = field(view), same = have?.noteId === noteId;
        if (!counts[noteId] && !have?.items.length) continue;
        const list = (await invoke("suggestions_list", { id: noteId })).filter((s) => !gone.has(s.id));
        if (!host.views().some((v) => v.editor.view === view && v.noteId === noteId)) continue;
        if (!field(view)) view.dispatch({ effects: StateEffect.appendConfig.of(extension) });
        const known = new Set(same ? have.items.map((it) => it.s.id) : []);
        view.dispatch({ effects: load.of({ noteId, items: list }) });
        attached.add(view);
        if (fresh) type(view, list.filter((s) => !known.has(s.id)).map((s) => s.id));
      }
    });
  }

  /** The badge on a note's row. */
  function rowMark(noteId) {
    const c = counts[noteId];
    if (!c) return "";
    const { kind } = who(c.agent), text = txn(c.count, "{n} suggestion", "{n} suggestions");
    return `<span class="sg-count" data-aw="${kind}" role="img" aria-label="${text}" title="${text}">${icon("edit", 11)}<b>${Number(c.count)}</b></span>`;
  }

  const view = () => host.views()[0]?.editor.view;
  const pending = () => !!(view() && field(view())?.items.length);
  /** Keyboard and palette. Accept and reject only act on a selected suggestion: first press selects. */
  function run(what) {
    const v = view();
    if (!v || !pending()) return;
    if (!v.dom.offsetParent) host.show();
    const active = field(v).active;
    if (what === "next" || what === "prev") step(v, what === "next" ? 1 : -1);
    else if (what === "acceptAll") acceptAll(v);
    else if (what === "rejectAll") rejectAll(v);
    else if (active == null) step(v);
    else (what === "accept" ? accept : reject)(v, active);
  }

  async function init(next) {
    host = { ...host, ...next };
    try { await listen("agent-suggest", () => sync(true)); } catch { /* no MCP server here */ }
  }

  return { init, sync, rowMark, run, pending, settled: () => queue };
}

export const suggestions = createSuggestions();
