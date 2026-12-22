// Folding in the source editor: heading sections, list items, code, quotes and callouts, front matter, <details>.
// The text is never changed. What is folded is remembered per note on this device. Nothing here runs while typing
// unless something is folded.
import { EditorState, Prec, RangeSetBuilder, StateEffect, Transaction } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from "@codemirror/view";
import { codeFolding, ensureSyntaxTree, foldEffect, foldedRanges, unfoldEffect } from "@codemirror/language";
import { invertedEffects } from "@codemirror/commands";
import { Vim } from "@replit/codemirror-vim";
import { i18nObject, tx, txn } from "./i18n.js";
import { icon } from "./icons.js";
import { model, foldables } from "./block-model.js";

export const TEXT = i18nObject("fold", {
  fold: "Fold",
  unfold: "Unfold",
  toggle: "Toggle fold",
  foldAll: "Fold all",
  unfoldAll: "Unfold all",
  level1: "Fold to heading level 1",
  level2: "Fold to heading level 2",
  level3: "Fold to heading level 3",
});

// ── The block model of an editor state, shared with the block handle ──
const models = new WeakMap();
export function docModel(state) {
  let m = models.get(state.doc);
  if (!m) models.set(state.doc, (m = model(state.doc.toString(), ensureSyntaxTree(state, state.doc.length, 500) || undefined)));
  return m;
}
const folds = new WeakMap();   // model -> Map(head line -> foldable)
function byLine(state) {
  const m = docModel(state);
  let map = folds.get(m);
  if (!map) folds.set(m, (map = new Map(foldables(m).map((f) => [f.line, f]))));
  return map;
}
const rangeOf = (state, f) => ({ from: state.doc.line(f.line + 1).to, to: state.doc.line(f.end + 1).to });

/** The folded ranges as [{ from, to, line, end }] (lines from 0). */
export function folded(state) {
  const out = [];
  for (const c = foldedRanges(state).iter(); c.value; c.next())
    out.push({ from: c.from, to: c.to, line: state.doc.lineAt(c.from).number - 1, end: state.doc.lineAt(c.to).number - 1 });
  return out;
}
const foldedAt = (state, line) => folded(state).find((f) => f.line === line);

// ── Fold and unfold ───────────────────────────────────────
const reduced = () => document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** Run a fold change and let the text below slide to its new place. */
function animated(view, headPos, endPos, change) {
  if (reduced() || !view.dom.offsetParent) return change();
  const before = view.contentDOM.offsetHeight;
  change();
  const delta = before - view.contentDOM.offsetHeight;
  if (!delta || headPos < view.viewport.from || headPos > view.viewport.to) return;
  const lineEl = (pos) => { let n = view.domAtPos(pos).node; while (n && n.parentNode !== view.contentDOM) n = n.parentNode; return n; };
  const head = lineEl(headPos);
  if (!head) return;
  const slide = Math.max(-200, Math.min(200, delta));
  const tail = delta < 0 && endPos < view.state.doc.length ? lineEl(Math.min(view.state.doc.length, endPos + 1)) : null;
  let revealed = delta < 0;
  for (let el = head.nextElementSibling; el; el = el.nextElementSibling) {
    if (el === tail) revealed = false;
    el.animate(revealed ? [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }]
      : [{ transform: `translateY(${slide}px)` }, { transform: "none" }], { duration: 180, easing: EASE });
  }
}

/** Fold effects for ranges; CodeMirror wants them in document order. */
const shut = (ranges) => [...ranges].sort((a, b) => a.from - b.from || b.to - a.to).map((r) => foldEffect.of(r));

/** Fold the foldable blocks in `list`; a caret that would be hidden goes to the end of the line that stays. */
function close(view, list) {
  const { state } = view;
  const have = new Set(folded(state).map((f) => f.from + ":" + f.to));
  const ranges = list.map((f) => rangeOf(state, f)).filter((r) => r.to > r.from && !have.has(r.from + ":" + r.to));
  if (!ranges.length) return false;
  const sel = state.selection.main;
  const over = ranges.filter((r) => sel.to > r.from && sel.from < r.to).sort((a, b) => a.from - b.from)[0];
  const spec = { effects: shut(ranges), userEvent: "select.fold", ...(over ? { selection: { anchor: over.from } } : {}) };
  animated(view, ranges[0].from, ranges[0].to, () => view.dispatch(spec));
  return true;
}
function openRanges(view, ranges) {
  if (!ranges.length) return false;
  animated(view, ranges[0].from, ranges[0].to, () => view.dispatch({ effects: ranges.map((r) => unfoldEffect.of({ from: r.from, to: r.to })) }));
  return true;
}
const caretLine = (state) => state.doc.lineAt(state.selection.main.head).number - 1;

/** The innermost foldable around `line` that is not folded yet. */
function around(state, line, open = true) {
  let best = null;
  const shut = new Set(open ? folded(state).map((f) => f.line) : []);
  for (const f of byLine(state).values()) if (f.line <= line && line <= f.end && !shut.has(f.line) && (!best || f.line > best.line)) best = f;
  return best;
}

export function foldAt(view, line = caretLine(view.state)) { const f = around(view.state, line); return f ? close(view, [f]) : false; }
export function unfoldAt(view, line = caretLine(view.state)) { return openRanges(view, folded(view.state).filter((f) => f.line === line)); }
export function toggleFoldAt(view, line = caretLine(view.state)) { return foldedAt(view.state, line) ? unfoldAt(view, line) : foldAt(view, line); }
export function foldAll(view) { return close(view, [...byLine(view.state).values()]); }
export function unfoldAll(view) { return openRanges(view, folded(view.state)); }
/** Open everything, then close the headings of `level` and deeper. */
export function foldLevel(view, level) {
  openRanges(view, folded(view.state));
  return close(view, [...byLine(view.state).values()].filter((f) => f.type === "heading" && f.level >= level));
}
function jumpFold(view, dir, times = 1) {
  const lines = [...byLine(view.state).keys()].sort((a, b) => a - b);
  const hidden = folded(view.state);
  const seen = lines.filter((l) => !hidden.some((f) => l > f.line && l <= f.end));
  let line = caretLine(view.state);
  for (let i = 0; i < times; i++) line = (dir > 0 ? seen.find((l) => l > line) : [...seen].reverse().find((l) => l < line)) ?? line;
  view.dispatch({ selection: { anchor: view.state.doc.line(line + 1).from }, scrollIntoView: true, userEvent: "select" });
  return true;
}

export function foldActions(getView) {
  const run = { fold: foldAt, unfold: unfoldAt, toggle: toggleFoldAt, foldAll, unfoldAll, level1: (v) => foldLevel(v, 1), level2: (v) => foldLevel(v, 2), level3: (v) => foldLevel(v, 3) };
  const keys = { fold: "Mod+Alt+[", unfold: "Mod+Alt+]", foldAll: "Mod+Alt+Shift+[", unfoldAll: "Mod+Alt+Shift+]" };
  return Object.keys(run).map((id) => ({ id: "fold-" + id, get label() { return TEXT[id]; }, keys: keys[id] || "", editorOnly: true, run: () => { const v = getView(); v.focus(); run[id](v); } }));
}

// Vim: za zo zc zM zR zj zk
for (const [keys, op] of [["za", "toggle"], ["zo", "open"], ["zc", "close"], ["zM", "closeAll"], ["zR", "openAll"], ["zj", "next"], ["zk", "prev"]]) {
  Vim.defineAction("nibFold_" + op, (cm, args) => {
    const view = cm.cm6;
    if (op === "toggle") toggleFoldAt(view);
    else if (op === "open") unfoldAt(view);
    else if (op === "close") foldAt(view);
    else if (op === "closeAll") foldAll(view);
    else if (op === "openAll") unfoldAll(view);
    else jumpFold(view, op === "next" ? 1 : -1, args?.repeat || 1);
  });
  Vim.mapCommand(keys, "action", "nibFold_" + op, {}, { context: "normal" });
}

// ── Remembering, per note ─────────────────────────────────
const STORE = "folds.v1", KEEP = 200;
const read = () => { try { const v = JSON.parse(localStorage.getItem(STORE) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };

/** A fold is remembered by the text of its line (and which one of equal lines it is), so edits elsewhere do not matter. */
function anchors(state) {
  return folded(state).map((f) => {
    const text = state.doc.line(f.line + 1).text.trim();
    let nth = 0;
    for (let i = 1; i <= f.line; i++) if (state.doc.line(i).text.trim() === text) nth++;
    return [text, nth, f.line];
  });
}
function find(state, list) {
  const map = byLine(state);
  const same = new Map();   // text -> foldable lines carrying it, with their occurrence
  const wanted = new Set(list.map((a) => a[0]));
  const counts = new Map();
  for (let i = 1; i <= state.doc.lines; i++) {
    const text = state.doc.line(i).text.trim();
    if (!wanted.has(text)) continue;
    const nth = counts.get(text) || 0;
    counts.set(text, nth + 1);
    if (map.has(i - 1)) { if (!same.has(text)) same.set(text, []); same.get(text).push({ nth, f: map.get(i - 1) }); }
  }
  return list.map(([text, nth, line]) => {
    const c = same.get(text) || [];
    return (c.find((x) => x.nth === nth) || [...c].sort((a, b) => Math.abs(a.f.line - line) - Math.abs(b.f.line - line))[0])?.f;
  }).filter(Boolean);
}

/** `lines` (before) are folded again as `after`: carried through undo and redo when blocks move. */
export const refold = StateEffect.define();
const foldPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.view = view; this.key = null; this.state = view.state; this.timer = 0; this.deco = marks(view.state); }
  update(u) {
    this.state = u.state;
    const changed = foldedRanges(u.startState) !== foldedRanges(u.state);
    if (changed) this.deco = marks(u.state);
    for (const tr of u.transactions) {
      for (const e of tr.effects) if (e.is(refold)) this.later((view) => this.setFolds(view, e.value.after));
      // the file changed outside the editor: the whole text was replaced, find the folded blocks again
      if (tr.docChanged && !tr.annotation(Transaction.userEvent) && foldedRanges(tr.startState).size) {
        let whole = false;
        tr.changes.iterChangedRanges((a, b) => { if (a === 0 && b === tr.startState.doc.length) whole = true; });
        if (whole) { const old = anchors(tr.startState); this.later((view) => close(view, find(view.state, old))); }
      }
    }
    if (this.key != null && (changed || (u.docChanged && foldedRanges(u.state).size))) this.schedule(changed ? 0 : 800);
  }
  later(fn) { queueMicrotask(() => { if (!this.gone) fn(this.view); }); }
  setFolds(view, lines) {
    const map = byLine(view.state);
    const open = folded(view.state);
    if (open.length) view.dispatch({ effects: open.map((f) => unfoldEffect.of({ from: f.from, to: f.to })) });
    const effects = shut(lines.map((l) => map.get(l)).filter(Boolean).map((f) => rangeOf(view.state, f)));
    if (effects.length) view.dispatch({ effects });
  }
  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), ms);
  }
  save() {
    clearTimeout(this.timer);
    this.timer = 0;
    if (this.key == null) return;
    try {
      const all = read(), list = anchors(this.state);
      if (list.length) all[this.key] = { at: Date.now(), f: list };
      else if (all[this.key]) delete all[this.key];
      else return;
      const keys = Object.keys(all);
      if (keys.length > KEEP) for (const k of keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - KEEP)) delete all[k];
      localStorage.setItem(STORE, JSON.stringify(all));
    } catch { /* storage blocked or full: folds last until the note closes */ }
  }
  setKey(key) {
    if (this.timer) this.save();
    this.key = key;
    const stored = key != null && read()[key]?.f;
    if (!stored?.length) return;
    const map = find(this.view.state, stored);
    const caret = this.view.state.selection.main.head;
    const effects = shut(map.map((f) => rangeOf(this.view.state, f)).filter((r) => r.to > r.from && !(caret > r.from && caret < r.to)));
    if (effects.length) this.view.dispatch({ effects });
  }
  destroy() { if (this.timer) this.save(); this.gone = true; }
}, { decorations: (v) => v.deco });

/** Call after the editor got a note's text: `key` names the note on this device. */
export function setFoldKey(view, key) { view.plugin(foldPlugin)?.setKey(key); }

// ── Chevrons and the pill ─────────────────────────────────
const chevron = () => icon("chevronDown", 14);
function chevronButton(view, lineOfButton) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "nib-chevron";
  b.innerHTML = chevron();
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => { e.preventDefault(); const l = lineOfButton(b); if (l != null) toggleFoldAt(view, l); });
  return b;
}
class Mark extends WidgetType {
  eq() { return true; }
  toDOM(view) {
    const s = document.createElement("span");
    s.className = "nib-foldmark";
    const b = chevronButton(view, () => view.state.doc.lineAt(view.posAtDOM(s)).number - 1);
    b.classList.add("folded");
    b.setAttribute("aria-label", tx("Unfold"));
    b.setAttribute("aria-expanded", "false");
    s.append(b);
    return s;
  }
  ignoreEvent() { return true; }
}
function marks(state) {
  const b = new RangeSetBuilder();
  let last = -1;
  for (const c = foldedRanges(state).iter(); c.value; c.next()) {
    const from = state.doc.lineAt(c.from).from;
    if (from !== last) b.add(from, from, Decoration.widget({ widget: new Mark(), side: -1 }));
    last = from;
  }
  return b.finish();
}

const placeholder = codeFolding({
  preparePlaceholder: (state, range) => state.doc.lineAt(range.to).number - state.doc.lineAt(range.from).number,
  placeholderDOM(view, onclick, hidden) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "nib-foldpill";
    b.textContent = "⋯ " + hidden;
    b.setAttribute("aria-label", txn(hidden, "{n} hidden line", "{n} hidden lines"));
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.onclick = (e) => { const at = view.posAtDOM(b); animated(view, at, folded(view.state).find((f) => f.from === at)?.to ?? at, () => onclick(e)); };
    return b;
  },
});

/** The chevron that appears beside the hovered line, when that line can fold. */
const hoverChevron = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.line = null;
    this.button = chevronButton(view, () => this.line);
    this.button.classList.add("hover");
    this.button.hidden = true;
    this.button.tabIndex = -1;
    view.dom.append(this.button);
    this.move = (e) => {
      if (e.pointerType === "touch") return;
      this.last = e;
      this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.show(this.last); });
    };
    this.hide = () => { if (!this.button.hidden) this.button.hidden = true; };
    document.addEventListener("pointermove", this.move, { passive: true });
    view.scrollDOM.addEventListener("scroll", this.hide, { passive: true });
  }
  show(e) {
    const view = this.view;
    if (this.gone || e.target === this.button || this.button.contains(e.target)) return;
    const hit = hoveredLine(view, e);
    if (hit == null) return this.hide();
    const f = byLine(view.state).get(hit);
    if (!f || foldedAt(view.state, hit)) return this.hide();
    this.line = hit;
    const line = view.state.doc.line(hit + 1), block = view.lineBlockAt(line.from);
    const host = view.dom.getBoundingClientRect();
    this.button.style.top = block.top + view.documentTop - host.top + (view.defaultLineHeight - 20) / 2 + "px";
    this.button.style.left = textLeft(view) - host.left - 19 + "px";
    this.button.setAttribute("aria-label", tx("Fold"));
    this.button.hidden = false;
  }
  update(u) { if (u.docChanged || u.geometryChanged || foldedRanges(u.startState) !== foldedRanges(u.state)) this.hide(); }
  destroy() {
    this.gone = true;
    document.removeEventListener("pointermove", this.move);
    this.view.scrollDOM.removeEventListener("scroll", this.hide);
    this.button.remove();
  }
});

export function textLeft(view) {
  return view.contentDOM.getBoundingClientRect().left + (parseFloat(getComputedStyle(view.contentDOM).paddingLeft) || 0);
}
/** The line (from 0) beside the pointer, its left margin included; null when the pointer is not over this editor. */
export function hoveredLine(view, e) {
  const box = view.contentDOM.getBoundingClientRect();
  if (!box.height || e.clientY < box.top || e.clientY > box.bottom || e.clientX > box.right || e.clientX < box.left - 120) return null;
  const column = view.dom.closest(".column");
  if (!(view.dom.contains(e.target) || e.target === column || e.target.contains?.(view.dom) && e.target.closest?.(".pane"))) return null;
  const block = view.lineBlockAtHeight(e.clientY - view.documentTop);
  return view.state.doc.lineAt(block.from).number - 1;
}

// ── What opens a fold by itself ───────────────────────────
// CodeMirror opens a fold when the caret lands inside it. Added: a match or any selection that lies inside one,
// and text that undo, redo or a replacement changes under it.
const opener = EditorState.transactionExtender.of((tr) => {
  if (!tr.selection && !tr.docChanged) return null;
  const set = foldedRanges(tr.startState);
  if (!set.size) return null;
  const touching = tr.isUserEvent("undo") || tr.isUserEvent("redo") || tr.isUserEvent("input.replace");
  const effects = [];
  for (const c = set.iter(); c.value; c.next()) {
    const from = tr.changes.mapPos(c.from, 1), to = tr.changes.mapPos(c.to, -1);
    let hit = !!tr.selection && tr.newSelection.ranges.some((r) => (r.head > from && r.head < to) || (!r.empty && r.from >= from && r.to <= to));
    if (!hit && touching) tr.changes.iterChangedRanges((_a, _b, fb, tb) => { if (tb > from && fb < to) hit = true; });
    if (hit && to > from) effects.push(unfoldEffect.of({ from, to }));
  }
  return effects.length ? { effects } : null;
});

// Enter at the end of a folded line starts a line after what is hidden, not in front of it.
const enter = Prec.highest(keymap.of([{ key: "Enter", run: (view) => {
  const { main, ranges } = view.state.selection;
  if (!main.empty || ranges.length > 1) return false;
  const f = folded(view.state).find((x) => x.from === main.head);
  if (!f) return false;
  view.dispatch({ changes: { from: f.to, insert: "\n" }, selection: { anchor: f.to + 1 }, scrollIntoView: true, userEvent: "input" });
  return true;
} }]));

export const foldExtension = [
  placeholder, foldPlugin, hoverChevron, opener, enter,
  invertedEffects.of((tr) => tr.effects.filter((e) => e.is(refold)).map((e) => refold.of({ before: e.value.after, after: e.value.before }))),
];
