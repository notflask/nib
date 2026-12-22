// The block handle: beside a hovered block a + and a grip. Drag the grip to move the block, click it for the menu.
// Blocks and every change to the text come from block-model.js; this file is pointer, keyboard and paint.
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { startCompletion } from "@codemirror/autocomplete";
import { i18nObject, tx, txn } from "./i18n.js";
import { icon } from "./icons.js";
import * as settings from "./settings.js";
import { blocks as refBlocks } from "./refs.js";
import { moveBlocks, deleteBlocks, duplicateBlocks, insertBlock, turnInto, highlight, dropTargets, reach, contentColumn, ITEM } from "./block-model.js";
import { docModel, folded, foldAt, refold, textLeft, hoveredLine } from "./editor-fold.js";

export const TEXT = i18nObject("blocks", {
  add: "Add block below",
  grip: "Drag to move, click for options",
  menu: "Block options",
  select: "Select block",
  turn: "Turn into…",
  turnHead: "Turn into",
  text: "Text", h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", bullet: "Bullet list", ordered: "Numbered list",
  task: "Task list", quote: "Block quote", callout: "Callout", code: "Code block",
  duplicate: "Duplicate block",
  copy: "Copy",
  link: "Copy link to block",
  highlight: "Highlight",
  up: "Move block up",
  down: "Move block down",
  remove: "Delete block",
  removeSection: "Delete section",
  moved: "Block moved",
  linked: "Link copied",
  failed: "Copy failed",
});

let host = {};   // { showMenu, toast, noteTitle } — set by main.js
export const setBlockHost = (h) => { host = h; };

const enabled = (view) => settings.get().blockHandle !== false && !view.state.readOnly;
const coarse = () => matchMedia("(pointer: coarse)").matches;
const reduced = () => document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── Picked blocks, dragged blocks, the one that just landed ──
const pick = StateEffect.define();    // [{line, end}] or null
const lift = StateEffect.define();
const land = StateEffect.define();
const paint = (state, sources, cls) => {
  const out = [];
  for (const s of sources || []) for (let l = s.line; l <= s.end && l < state.doc.lines; l++) {
    const edge = (l === s.line ? " first" : "") + (l === s.end ? " last" : "");
    out.push(Decoration.line({ class: cls + edge }).range(state.doc.line(l + 1).from));
  }
  return Decoration.set(out, true);
};
const marksField = (effect, cls, attrs) => StateField.define({
  create: () => ({ sources: null, deco: Decoration.none }),
  update(v, tr) {
    for (const e of tr.effects) if (e.is(effect)) return { sources: e.value, deco: paint(tr.state, e.value, cls) };
    if (v.sources && (tr.docChanged || tr.selection)) return { sources: null, deco: Decoration.none };
    return v;
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), ...(attrs ? [EditorView.editorAttributes.from(f, (v) => (v.sources ? attrs : {}))] : [])],
});
const picked = marksField(pick, "cm-picked", { class: "nib-picking" });
const lifted = marksField(lift, "cm-lifted");
const landed = marksField(land, "cm-landed");
export const pickedBlocks = (view) => view.state.field(picked, false)?.sources || null;

// ── Which block ───────────────────────────────────────────
const movable = (b) => b.type !== "front";
/** The deepest block holding `line`; a heading only on its own lines. */
function blockAt(m, line) {
  let best = null;
  for (const b of m.blocks) {
    if (b.line > line) break;
    if (line <= b.end && movable(b)) best = b;
  }
  return best;
}
const caretBlock = (view) => blockAt(docModel(view.state), view.state.doc.lineAt(view.state.selection.main.head).number - 1);
const sourceOf = (b, section = true) => ({ line: b.line, end: reach(b, section) });
/** Blocks in lines a..b, the ones inside others dropped. */
function covering(m, a, b) {
  const out = [];
  for (const x of m.blocks) {
    if (!movable(x) || x.end < a || x.line > b) continue;
    if (out.length && x.line <= out[out.length - 1].end) continue;
    out.push(sourceOf(x));
  }
  return out;
}
/** What an action applies to: the picked blocks, or the one with the caret. */
function chosen(view) {
  const p = pickedBlocks(view);
  if (p) return p;
  const b = caretBlock(view);
  return b ? [sourceOf(b)] : null;
}
const headOf = (m, source) => m.blocks.find((b) => b.line === source.line) || null;

const FENCE_LINE = /^[ \t]*(```|~~~)/;
/** Where the caret stands for a block: the end of its first line. In a rendered fence that would show the source. */
const restAt = (doc, line) => { const l = doc.line(line + 1); return FENCE_LINE.test(l.text) ? l.from : l.to; };

function select(view, sources, { focus = true } = {}) {
  if (!sources?.length) return;
  view.dispatch({ selection: { anchor: restAt(view.state.doc, sources[0].line) }, effects: pick.of(sources), userEvent: "select.block" });
  if (focus) view.focus();
}
function extend(view, to) {
  const have = pickedBlocks(view);
  if (!have) return select(view, [to]);
  const m = docModel(view.state);
  select(view, covering(m, Math.min(have[0].line, to.line), Math.max(have[have.length - 1].end, to.end)));
}

// ── Changing the text: one transaction, one undo step ─────
function announce(view, text) {
  const live = view.plugin(handle)?.live;
  if (live) live.textContent = text;
}
/** Write `result` (from block-model) into the editor. Folds travel with their lines. */
function apply(view, result, { userEvent = "input.block", flash = true, caret } = {}) {
  if (!result || view.state.readOnly) return false;
  const old = view.state.doc.toString(), next = result.text.replace(/\r\n?/g, "\n");
  if (old === next) return false;
  let a = 0, z = 0;
  while (a < old.length && a < next.length && old[a] === next[a]) a++;
  while (z < old.length - a && z < next.length - a && old[old.length - 1 - z] === next[next.length - 1 - z]) z++;
  const before = folded(view.state).map((f) => f.line);
  const after = result.map ? before.map((l) => result.map.get(l)).filter((l) => l !== undefined) : before;
  const lines = next.split("\n");
  const first = Math.max(0, Math.min(lines.length - 1, result.start));
  let at = 0;
  for (let i = 0; i < first; i++) at += lines[i].length + 1;
  view.dispatch({
    changes: { from: a, to: old.length - z, insert: next.slice(a, next.length - z) },
    selection: { anchor: caret ?? at + (FENCE_LINE.test(lines[first]) ? 0 : lines[first].length) },
    effects: before.length ? [refold.of({ before, after })] : [],
    annotations: isolateHistory.of("full"),
    userEvent, scrollIntoView: true,
  });
  if (flash && !reduced() && result.end >= result.start && result.start >= 0) {
    view.dispatch({ effects: land.of([{ line: result.start, end: Math.min(view.state.doc.lines - 1, result.end) }]) });
    setTimeout(() => { if (view.dom.isConnected && view.state.field(landed, false)?.sources) view.dispatch({ effects: land.of(null) }); }, 600);
  }
  return true;
}

export function moveStep(view, dir) {
  const sources = chosen(view);
  if (!sources) return false;
  const m = docModel(view.state), was = pickedBlocks(view);
  const first = headOf(m, sources[0]), last = headOf(m, sources[sources.length - 1]);
  if (!first || !last) return false;
  const i = m.blocks.indexOf(first);
  let target = null;
  if (dir < 0) {
    for (let j = i - 1; j >= 0 && !target; j--) {
      const b = m.blocks[j];
      if (!movable(b)) break;
      if (first.type === "heading") { if (b.type === "heading" && b.level <= first.level) target = { line: b.line, depth: 0 }; else if (j === 0 || !movable(m.blocks[j - 1])) target = { line: b.line, depth: 0 }; }
      else if (first.type === "item") {
        if (b.depth === first.depth) target = { line: b.line, depth: b.type === "item" ? first.depth : 0 };
        else if (b.depth < first.depth) target = { line: b.line, depth: b.depth };
      } else if (b.type !== "item") target = { line: b.line, depth: 0 };
      else {   // a whole list is stepped over, not split
        let k = j;
        while (k > 0 && m.blocks[k - 1].type === "item") k--;
        target = { line: m.blocks[k].line, depth: 0 };
      }
    }
  } else {
    const end = sources[sources.length - 1].end;
    let j = m.blocks.findIndex((b) => b.line > end);
    const next = m.blocks[j];
    if (next) {
      if (first.type === "heading") target = { line: reach(next) + 1, depth: 0 };
      else if (first.type === "item") {
        if (next.type === "item") target = next.depth < first.depth ? { line: (next.end > next.line ? next.line + 1 : next.end + 1), depth: next.depth + 1 } : { line: next.end + 1, depth: first.depth };
        else target = { line: next.end + 1, depth: 0 };
      } else if (next.type === "item") {
        while (m.blocks[j + 1]?.type === "item") j++;
        let e = m.blocks[j].end;
        for (let k = j; k >= 0 && m.blocks[k].type === "item"; k--) e = Math.max(e, m.blocks[k].end);
        target = { line: e + 1, depth: 0 };
      } else target = { line: next.end + 1, depth: 0 };
    }
  }
  if (!target) return false;
  const result = moveBlocks(view.state.doc.toString(), sources, target);
  if (!apply(view, result, { userEvent: "move.block", flash: !was })) return false;
  if (was) select(view, covering(docModel(view.state), result.start, result.end));
  announce(view, TEXT.moved);
  return true;
}

export function duplicate(view) {
  const s = chosen(view);
  return !!s && apply(view, duplicateBlocks(view.state.doc.toString(), s));
}
export function remove(view) {
  const s = chosen(view);
  return !!s && apply(view, deleteBlocks(view.state.doc.toString(), s), { userEvent: "delete.block", flash: false });
}
export function turn(view, kind) {
  const s = chosen(view);
  return !!s && apply(view, turnInto(view.state.doc.toString(), s, kind));
}
export function mark(view) {
  const s = chosen(view);
  return !!s && apply(view, highlight(view.state.doc.toString(), s));
}

const textOf = (view, sources) => sources.map((s) => view.state.sliceDoc(view.state.doc.line(s.line + 1).from, view.state.doc.line(s.end + 1).to)).join("\n\n");
async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); if (done) host.toast?.(done); } catch { host.toast?.(TEXT.failed); }
}

/** A link to the block: headings by name, anything else by a ^id written at its end. */
export function blockLink(view) {
  const s = chosen(view);
  const title = host.noteTitle?.();
  if (!s || !title) return null;
  const locked = view.state.readOnly;   // a link that needs a new id cannot be made then
  const m = docModel(view.state), b = headOf(m, s[0]);
  if (!b) return null;
  const lines = m.lines;
  if (b.type === "heading") {
    const name = lines[b.line].replace(/^[ \t]{0,3}#{1,6}[ \t]*/, "").replace(/[ \t]+#+[ \t]*$/, "").replace(/[ \t]+\^[A-Za-z0-9-]+$/, "").replace(/[[\]|]/g, "").trim();
    return `[[${title}#${name}]]`;
  }
  // a paragraph or item takes the id at the end of its own text; other blocks get it on a line below
  let end = b.line;
  const own = b.type === "text" || b.type === "item";
  if (own) while (end < b.end && lines[end + 1].trim() && !ITEM.test(lines[end + 1]) && !/^\s*(`{3}|~{3})/.test(lines[end + 1])) end++;
  else end = b.end;
  const at = view.state.doc.line(end + 1);
  const have = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/.exec(at.text) || (!own && /^\s*\n?\s*\^([A-Za-z0-9-]+)\s*$/.exec(lines.slice(end + 1, end + 3).join("\n").replace(/\n+$/, "")));
  if (have) return `[[${title}#^${have[1]}]]`;
  if (locked) return null;
  const used = new Set(refBlocks(view.state.doc.toString()).map((x) => x.id));
  let id;
  do id = Math.random().toString(36).slice(2, 8); while (used.has(id));
  const next = end + 2 <= view.state.doc.lines ? view.state.doc.line(end + 2).text : "";
  view.dispatch({
    changes: { from: at.to, insert: own ? " ^" + id : "\n\n^" + id + (next.trim() ? "\n" : "") },
    annotations: isolateHistory.of("full"), userEvent: "input.block",
  });
  return `[[${title}#^${id}]]`;
}
export function copyLink(view) {
  const link = blockLink(view);
  if (link) copyText(link, TEXT.linked);
  return !!link;
}

/** An empty block below, with the slash menu open in it. */
export function addBelow(view, block = null) {
  const b = block || headOf(docModel(view.state), chosen(view)?.[0] || {}) || caretBlock(view);
  const doc = view.state.doc;
  if (view.state.readOnly) return false;
  view.focus();
  if (!b) {
    const at = view.state.selection.main.head;
    view.dispatch({ changes: { from: at, insert: "/" }, selection: { anchor: at + 1 }, userEvent: "input.type" });
    startCompletion(view);
    return true;
  }
  let chunk = "/";
  if (b.type === "item") {
    const m = ITEM.exec(doc.line(b.line + 1).text);
    const marker = /\d/.test(m[2]) ? parseInt(m[2], 10) + 1 + m[2].slice(-1) : m[2];
    chunk = marker + " " + (b.task ? "[ ] " : "") + "/";
  }
  const result = insertBlock(doc.toString(), b, chunk);
  if (!apply(view, result, { userEvent: "input.block", flash: false })) return false;
  view.dispatch({ selection: { anchor: view.state.doc.line(result.start + 1).to }, scrollIntoView: true });
  startCompletion(view);
  return true;
}

// ── Menu ──────────────────────────────────────────────────
const anchorFor = (view, rect) => ({ getBoundingClientRect: () => rect, contains: () => false, isConnected: true, focus: () => view.focus() });
export function openMenu(view, rect) {
  const s = chosen(view);
  if (!s || !host.showMenu || view.state.readOnly) return false;
  if (!pickedBlocks(view)) select(view, s, { focus: !coarse() });
  if (!rect) {
    const c = view.coordsAtPos(view.state.doc.line(s[0].line + 1).from);
    const x = textLeft(view);
    rect = { left: x, right: x, top: c?.top ?? 120, bottom: c?.bottom ?? 140 };
  }
  const anchor = anchorFor(view, rect);
  const head = headOf(docModel(view.state), s[0]);
  const item = (label, name, run, shortcut) => ({ label, icon: icon(name, 16), run, shortcut: coarse() ? undefined : shortcut });
  const kinds = [["text", "type"], ["h1", "hash"], ["h2", "hash"], ["h3", "hash"], ["bullet", "bullets"], ["ordered", "listNum"], ["task", "tasks"], ["quote", "outline"], ["callout", "info"], ["code", "code"]];
  const submenu = () => host.showMenu(anchor, [{ head: TEXT.turnHead }, ...kinds.map(([k, i]) => item(TEXT[k], i, () => { select(view, s); turn(view, k); }))]);
  host.showMenu(anchor, [
    item(TEXT.turn, "type", () => queueMicrotask(submenu)),
    item(TEXT.add, "plus", () => addBelow(view, head)),
    item(TEXT.duplicate, "duplicate", () => { select(view, s); duplicate(view); }),
    item(TEXT.copy, "copy", () => copyText(textOf(view, s))),
    item(TEXT.link, "link", () => { select(view, s); copyLink(view); }),
    item(TEXT.highlight, "marker", () => { select(view, s); mark(view); }),
    { sep: true },
    item(TEXT.up, "arrowUp", () => { select(view, s); moveStep(view, -1); }, "block-up"),
    item(TEXT.down, "arrowDown", () => { select(view, s); moveStep(view, 1); }, "block-down"),
    { sep: true },
    item(head?.type === "heading" && head.section > head.end ? TEXT.removeSection : TEXT.remove, "trash", () => { select(view, s); remove(view); }),
  ]);
  return true;
}

export function blockActions(getView) {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform);
  const arrows = mac ? "Ctrl+Shift+Arrow" : "Mod+Shift+Arrow";
  const list = [
    ["menu", "Mod+.", (v) => openMenu(v)],
    ["select", "Mod+Shift+E", (v) => select(v, chosen(v))],
    ["up", arrows + "Up", (v) => moveStep(v, -1)],
    ["down", arrows + "Down", (v) => moveStep(v, 1)],
    ["add", "", (v) => addBelow(v)],
    ["duplicate", "", duplicate],
    ["link", "", copyLink],
    ["remove", "", remove],
  ];
  return list.map(([id, keys, run]) => ({ id: "block-" + id, get label() { return TEXT[id]; }, keys, editorOnly: true, run: () => { const v = getView(); v.focus(); run(v); } }));
}

// ── The handle and dragging ───────────────────────────────
const handle = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.block = null;   // { line } of the block the handle stands at
    this.el = document.createElement("div");
    this.el.className = "nib-handle";
    this.el.hidden = true;
    const button = (cls, name, label, size) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.innerHTML = icon(name, size);
      b.setAttribute("aria-label", label);
      this.el.append(b);
      return b;
    };
    this.plus = button("nib-plus", "plus", TEXT.add, 16);
    this.grip = button("nib-grip", "grip", TEXT.grip, 16);
    this.grip.setAttribute("aria-haspopup", "menu");
    this.live = document.createElement("div");
    this.live.className = "nib-live";
    this.live.setAttribute("aria-live", "polite");
    view.dom.append(this.el, this.live);
    this.plus.addEventListener("mousedown", (e) => e.preventDefault());
    this.plus.addEventListener("click", () => { const b = this.current(); if (b) addBelow(view, b); this.hide(); });
    this.grip.addEventListener("pointerdown", (e) => this.press(e));
    this.grip.addEventListener("contextmenu", (e) => e.preventDefault());
    this.grip.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });   // no iOS text selection or callout
    this.grip.addEventListener("click", (e) => { if (e.detail === 0) this.choose(false); });   // keyboard

    this.move = (e) => {
      if (e.pointerType === "touch" || this.drag || this.margin) return;
      this.last = e;
      this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.hover(this.last); });
    };
    this.down = (e) => this.marginDown(e);
    this.scrolled = () => { if (!this.drag && !this.margin) this.hide(); };
    this.keys = (e) => this.keydown(e);
    this.clip = (e) => this.clipboard(e);
    document.addEventListener("pointermove", this.move, { passive: true });
    document.addEventListener("pointerdown", this.down, true);
    view.scrollDOM.addEventListener("scroll", this.scrolled, { passive: true });
    view.dom.addEventListener("keydown", this.keys, true);
    for (const t of ["copy", "cut"]) view.dom.addEventListener(t, this.clip, true);
  }

  hide() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.block = null;
  }
  current() {
    return this.block && headOf(docModel(this.view.state), this.block);
  }
  hover(e) {
    if (this.gone || this.drag || this.margin) return;
    if (this.el.contains(e.target)) return;
    if (!enabled(this.view) || e.buttons) return this.hide();
    const line = hoveredLine(this.view, e);
    if (line == null) return this.hide();
    const b = blockAt(docModel(this.view.state), line);
    if (b) this.place(b);
  }
  place(b) {
    const view = this.view;
    if (folded(view.state).some((f) => b.line > f.line && b.line <= f.end)) return this.hide();
    const at = view.lineBlockAt(view.state.doc.line(b.line + 1).from);
    const host_ = view.dom.getBoundingClientRect();
    const gutter = view.dom.querySelector(".cm-gutters");
    // beside the line numbers, the blank room in front of the widest one is margin too
    let edge = textLeft(view) - 18;
    if (gutter?.offsetWidth) {
      const g = gutter.getBoundingClientRect();
      edge = Math.max(g.left - 2, g.right - 28 - String(view.state.doc.lines).length * view.defaultCharacterWidth);
    }
    const pane = view.dom.closest(".column")?.getBoundingClientRect().left ?? 0;
    this.block = { line: b.line };
    this.el.hidden = false;
    const size = this.grip.offsetWidth || 20;
    const narrow = edge - pane < size * 2 + 1;
    this.el.classList.toggle("narrow", narrow);
    const width = narrow ? size : this.el.offsetWidth;
    const height = this.grip.offsetHeight || 22;
    this.el.style.top = at.top + view.documentTop - host_.top + (view.defaultLineHeight - height) / 2 + "px";
    this.el.style.left = Math.max(pane, edge - width) - host_.left + "px";
  }
  /** On touch there is no hover: the grip stands at the block with the caret, but not while typing. */
  follow() {
    if (!coarse() || !enabled(this.view)) return;
    this.view.requestMeasure({
      key: this,
      read: (view) => (view.hasFocus ? caretBlock(view) : null),
      write: (b) => queueMicrotask(() => { if (this.gone || this.drag) return; if (b) this.place(b); else if (!pickedBlocks(this.view)) this.hide(); }),
    });
  }
  update(u) {
    if (u.startState.readOnly !== u.state.readOnly) { this.hide(); if (this.drag) this.cancel(); }
    if (u.docChanged) { this.hide(); if (this.drag) this.cancel(); return; }
    if (u.geometryChanged && !this.drag && !coarse()) this.hide();
    if (u.selectionSet && !this.drag) this.follow();
    if (u.startState.field(picked, false) !== u.state.field(picked, false) || u.startState.field(lifted, false) !== u.state.field(lifted, false)) this.widgets();
  }

  /** Rendered blocks have no lines to tint: their widgets carry the mark themselves. */
  widgets() {
    this.view.requestMeasure({
      key: "nib-widgets",
      read: (view) => [...view.contentDOM.querySelectorAll(":scope > .cm-ext-widget")].map((el) => {
        const line = view.state.doc.lineAt(view.posAtDOM(el)).number - 1;
        const in_ = (field) => !!view.state.field(field, false)?.sources?.some((s) => line >= s.line && line <= s.end);
        return [el, in_(picked), in_(lifted)];
      }),
      write: (list) => { for (const [el, p, l] of list) { el.classList.toggle("cm-picked", p); el.classList.toggle("cm-lifted", l); } },
    });
  }

  // ── keyboard while blocks are picked ──
  keydown(e) {
    if (!this.el.hidden && !this.el.contains(e.target) && !coarse() && !["Shift", "Meta", "Control", "Alt"].includes(e.key)) this.hide();
    if (this.drag) return;
    const have = pickedBlocks(this.view);
    // keys typed in a table cell or another widget are that widget's
    if (!have || e.isComposing || e.target !== this.view.contentDOM) return;
    const view = this.view, m = docModel(view.state);
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") { done(); view.dispatch({ effects: pick.of(null) }); }
    else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !mod && !e.altKey) {
      done();
      const up = e.key === "ArrowUp";
      if (e.shiftKey) {
        const all = covering(m, 0, m.lines.length);
        const a = all.findIndex((x) => x.line >= have[0].line), z = all.findLastIndex((x) => x.line <= have[have.length - 1].end);
        // grow away from where the picking started; going back shrinks
        this.anchor ??= have[0].line;
        const fromTop = this.anchor <= have[0].line;
        let top = a, bottom = z;
        if (up) { if (fromTop && bottom > top) bottom--; else top = Math.max(0, top - 1); }
        else if (!fromTop && bottom > top) top++; else bottom = Math.min(all.length - 1, bottom + 1);
        const keep = this.anchor;
        select(view, all.slice(top, bottom + 1));
        this.anchor = keep;
      } else {
        const list = m.blocks.filter(movable);
        const edge = up ? have[0].line : have[have.length - 1].line;
        const next = up ? [...list].reverse().find((b) => b.line < edge) : list.find((b) => b.line > edge);
        if (next) select(view, [sourceOf(next, false)]);
        this.anchor = null;
      }
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line((pickedBlocks(view)?.[0].line ?? 0) + 1).from) });
    } else if (e.key === "Enter" && !mod) { done(); openMenu(view); }
    else if (e.key === "Backspace" || e.key === "Delete") { done(); remove(view); }
    else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") { done(); duplicate(view); }
    else if (!mod && !e.altKey && e.key.length === 1) { done(); }   // typing does nothing to a picked block
  }
  clipboard(e) {
    const have = pickedBlocks(this.view);
    if (!have || e.target.closest?.(".cm-ext-widget")) return;
    e.preventDefault(); e.stopPropagation();
    e.clipboardData.setData("text/plain", textOf(this.view, have));
    if (e.type === "cut") remove(this.view);
  }

  // ── dragging in the margin picks several blocks ──
  marginDown(e) {
    const view = this.view;
    if (!enabled(view) || e.button !== 0 || e.pointerType === "touch" || this.el.contains(e.target) || !view.dom.isConnected) return;
    const box = view.contentDOM.getBoundingClientRect();
    if (!box.height || e.clientY < box.top || e.clientY > box.bottom) return;
    const column = view.dom.closest(".column");
    const inMargin = (e.target === column || e.target.closest?.(".editor-host") && view.dom.parentElement.contains(e.target) && !view.contentDOM.contains(e.target))
      && e.clientX < textLeft(view) - 20 && !e.target.closest("button, .cm-panels, .cm-tooltip, .nib-foldmark");
    if (!inMargin) return;
    e.preventDefault();
    const lineAt = (y) => view.state.doc.lineAt(view.lineBlockAtHeight(y - view.documentTop).from).number - 1;
    const start = lineAt(e.clientY), y0 = e.clientY;
    let moved = false;
    this.margin = true;
    this.hide();
    const over = (ev) => {
      if (!moved && Math.abs(ev.clientY - y0) < 4) return;
      moved = true;
      const end = lineAt(ev.clientY);
      const list = covering(docModel(view.state), Math.min(start, end), Math.max(start, end));
      // a heading crossed by the drag counts with its section only when the drag began on it
      select(view, list, { focus: false });
    };
    const up = () => {
      this.margin = false;
      window.removeEventListener("pointermove", over, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      if (moved) view.focus();
      else if (pickedBlocks(view)) view.dispatch({ effects: pick.of(null) });
    };
    window.addEventListener("pointermove", over, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
  }

  // ── the grip: click for the menu, drag (long press on touch) to move ──
  press(e) {
    if (e.button !== 0 || this.drag) return;
    e.preventDefault(); e.stopPropagation();
    const touch = e.pointerType === "touch" || e.pointerType === "pen";
    const b = this.current();
    if (!b) return;
    const state = { x: e.clientX, y: e.clientY, id: e.pointerId, touch, shift: e.shiftKey, block: b, started: false, timer: 0 };
    try { this.grip.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
    const move = (ev) => {
      if (ev.pointerId !== state.id) return;
      const far = Math.hypot(ev.clientX - state.x, ev.clientY - state.y);
      if (!state.started) {
        if (state.touch ? far > 12 && !state.armed : far > 4) { if (state.touch) return finish(ev, true); this.start(state, ev); }
        else if (state.armed && far > 4) this.start(state, ev);
        return;
      }
      ev.preventDefault();
      this.over(ev);
    };
    const finish = (ev, cancelled) => {
      clearTimeout(state.timer);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", escape, true);
      this.pending = null;
      this.grip.classList.remove("armed");
      if (state.started) this.drop(cancelled);
      else if (!cancelled) this.choose(state.shift, state.block);
    };
    const up = (ev) => { if (ev.pointerId === state.id) finish(ev, false); };
    const cancel = (ev) => { if (ev.pointerId === state.id) finish(ev, true); };
    const escape = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); finish(ev, true); } };
    if (touch) state.timer = setTimeout(() => { state.armed = true; this.grip.classList.add("armed"); navigator.vibrate?.(8); this.start(state, { clientX: state.x, clientY: state.y, altKey: false }); }, 320);
    this.pending = () => finish(null, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", escape, true);
  }
  choose(shift, block = this.current()) {
    const view = this.view;
    if (!block) return;
    const have = pickedBlocks(view);
    if (shift) return extend(view, sourceOf(block));
    if (!have?.some((s) => block.line >= s.line && block.line <= s.end)) select(view, [sourceOf(block)], { focus: !coarse() });
    this.anchor = null;
    openMenu(view, this.grip.getBoundingClientRect());
  }

  start(state, ev) {
    const view = this.view, b = state.block;
    clearTimeout(state.timer);
    state.started = true;
    state.armed = true;
    const have = pickedBlocks(view);
    const inPick = have?.some((s) => b.line >= s.line && b.line <= s.end);
    const m = docModel(view.state);
    const hidden = folded(view.state);
    const scroller = this.scroller();
    this.drag = {
      state, m, startX: ev.clientX, x: ev.clientX, y: ev.clientY, alt: !!ev.altKey, inPick: inPick ? have : null, block: b,
      hidden: (line) => hidden.some((f) => line > f.line && line <= f.end), scroller, target: null,
    };
    this.line = document.createElement("div");
    this.line.className = "nib-drop";
    view.dom.append(this.line);
    this.ghost = document.createElement("div");
    this.ghost.className = "nib-ghost";
    document.body.append(this.ghost);
    this.el.classList.add("dragging");
    document.body.classList.add("nib-dragging");
    this.sources();
    const loop = () => {
      const d = this.drag;
      if (!d) return;
      const box = d.scroller.getBoundingClientRect();
      const zone = 56;
      const speed = d.y < box.top + zone ? -(box.top + zone - d.y) : d.y > box.bottom - zone ? d.y - (box.bottom - zone) : 0;
      if (speed) { const was = d.scroller.scrollTop; d.scroller.scrollTop += Math.round(Math.max(-zone, Math.min(zone, speed)) / 3); if (d.scroller.scrollTop !== was) this.aim(); }
      d.raf = requestAnimationFrame(loop);
    };
    this.drag.raf = requestAnimationFrame(loop);
    this.over(ev);
  }
  scroller() {
    for (let n = this.view.scrollDOM; n; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return document.scrollingElement;
  }
  /** What is being dragged (Alt leaves a heading's section behind), its ghost and where it may go. */
  sources() {
    const d = this.drag, view = this.view;
    d.list = d.inPick || [sourceOf(d.block, !d.alt)];
    d.targets = dropTargets(d.m, d.list, d.hidden);
    view.dispatch({ effects: lift.of(d.list) });
    const all = d.list.flatMap((s) => d.m.lines.slice(s.line, s.end + 1));
    const shown = all.slice(0, 5);
    this.ghost.textContent = "";
    const pre = document.createElement("pre");
    pre.textContent = shown.join("\n");
    this.ghost.append(pre);
    if (all.length > shown.length) {
      const more = document.createElement("span");
      more.textContent = txn(all.length - shown.length, "+{n} line", "+{n} lines");
      this.ghost.append(more);
    }
  }
  over(ev) {
    const d = this.drag;
    d.x = ev.clientX; d.y = ev.clientY;
    if (!!ev.altKey !== d.alt && !d.inPick && d.block.type === "heading") { d.alt = !!ev.altKey; this.sources(); }
    this.ghost.style.transform = `translate(${Math.min(d.x + 14, innerWidth - this.ghost.offsetWidth - 8)}px, ${d.y + (d.state.touch ? -this.ghost.offsetHeight - 24 : 10)}px)`;
    this.aim();
  }
  /** The nearest allowed place to the pointer; how far right it is chooses the list level. */
  aim() {
    const d = this.drag, view = this.view, doc = view.state.doc;
    const y = d.y - view.documentTop;
    const last = d.m.blocks[d.m.blocks.length - 1];
    let best = null, dist = Infinity;
    for (const t of d.targets) {
      const top = t.line < doc.lines ? view.lineBlockAt(doc.line(t.line + 1).from).top : view.lineBlockAt(doc.line((last?.end ?? 0) + 1).from).bottom;
      const gap = Math.abs(top - y);
      if (gap < dist) { dist = gap; best = { ...t, top }; }
    }
    if (!best) { this.line.hidden = true; d.target = null; return; }
    const own = d.block.type === "item" ? d.block.depth : 0;
    const depth = Math.max(best.min, Math.min(best.max, own + Math.round((d.x - d.startX) / 24)));
    // the indent the block would get: the text column of the item it goes under
    let indent = 0;
    if (depth) {
      let parent = null;
      for (const b of d.m.blocks) {
        if (b.line >= best.line) break;
        if (b.type === "item" && b.depth === depth - 1 && !d.list.some((s) => b.line >= s.line && b.line <= s.end)) parent = b;
      }
      indent = parent ? Math.max(0, contentColumn(d.m.lines[parent.line])) : depth * 2;
    }
    const host_ = view.dom.getBoundingClientRect(), box = view.contentDOM.getBoundingClientRect();
    const left = textLeft(view) + indent * view.defaultCharacterWidth - host_.left;
    this.line.hidden = false;
    this.line.style.top = best.top + view.documentTop - host_.top - 1 + "px";
    this.line.style.left = left + "px";
    this.line.style.width = Math.max(40, box.right - host_.left - 16 - left) + "px";
    d.target = { line: best.line, depth };
  }
  drop(cancelled) {
    const d = this.drag, view = this.view;
    if (!d) return;
    cancelAnimationFrame(d.raf);
    this.drag = null;
    this.line.remove();
    this.ghost.remove();
    this.el.classList.remove("dragging");
    document.body.classList.remove("nib-dragging");
    if (view.dom.isConnected) view.dispatch({ effects: lift.of(null) });
    this.hide();
    if (cancelled || !d.target) return;
    const result = moveBlocks(view.state.doc.toString(), d.list, d.target);
    if (apply(view, result, { userEvent: "move.block" })) {
      announce(view, TEXT.moved);
      if (!d.state.touch) view.focus();
    }
  }
  cancel() { this.pending?.(); }

  destroy() {
    this.gone = true;
    this.pending?.();
    if (this.drag) { this.line?.remove(); this.ghost?.remove(); document.body.classList.remove("nib-dragging"); this.drag = null; }
    document.removeEventListener("pointermove", this.move);
    document.removeEventListener("pointerdown", this.down, true);
    this.view.scrollDOM.removeEventListener("scroll", this.scrolled);
    this.view.dom.removeEventListener("keydown", this.keys, true);
    for (const t of ["copy", "cut"]) this.view.dom.removeEventListener(t, this.clip, true);
    this.el.remove();
    this.live.remove();
  }
});

export const blockExtension = [picked, lifted, landed, handle];

// Selftest: in a hidden editor of its own, never in a note.
export async function blockSelftest(check, createEditor, config) {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;top:0;width:600px;opacity:0;pointer-events:none";
  document.body.append(box);
  const ed = createEditor(box, { settings: { ...config, vim: false }, onChange() {} });
  const v = ed.view, wait = () => new Promise((r) => setTimeout(r, 50));
  const at = (s) => v.dispatch({ selection: { anchor: ed.getDoc().indexOf(s) + s.length } });
  try {
    const text = "# A\n\n- one\n- two\n  child\n\n# B\n\nlast";
    ed.setDoc(text);
    at("two");
    moveStep(v, -1);
    check("blocks · move an item with its child", ed.getDoc().startsWith("# A\n\n- two\n  child\n- one"));
    ed.undo();
    check("blocks · a move is one undo step", ed.getDoc() === text);
    at("# B");
    foldAt(v);
    await wait();
    at("# A");
    moveStep(v, 1);
    await wait();
    check("blocks · folds travel with their section", folded(v.state).length === 1 && v.state.doc.line(folded(v.state)[0].line + 1).text === "# B");
    v.dispatch({ selection: { anchor: ed.getDoc().indexOf("last") } });
    check("fold · the caret inside opens", folded(v.state).length === 0);
    ed.setDoc("plain");
    turn(v, "task");
    check("blocks · turn into a task", ed.getDoc() === "- [ ] plain");
    ed.setReadOnly(true);
    check("blocks · nothing changes when read-only", !turn(v, "h1") && !duplicate(v) && ed.getDoc() === "- [ ] plain");
  } finally {
    v.destroy();
    box.remove();
  }
}
