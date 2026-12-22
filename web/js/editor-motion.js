// Cursor and movement animation. Drawing only: the real caret, the selection and what input methods and screen
// readers see stay CodeMirror's. Three things happen here:
//  · the drawn caret: Elastic / Trail stretch it towards a far target, Vim mode changes morph its shape. While it
//    is up, the stock cursor layers are invisible (data-nib-caret); typing and small steps are placed at once.
//  · the landing flash on the line a jump (search, gg/G, a link, the outline) ends on.
//  · gliding text: after lines are deleted, pasted, moved or folded, the lines below slide into place.
// One frame loop for every editor, stopped when nothing flies; the rest is compositor animation (translate, opacity).
import { StateEffect } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";
import { foldedRanges } from "@codemirror/language";
import { getCM } from "@replit/codemirror-vim";
import { baseOf } from "./editor-cursors.js";
import * as settings from "./settings.js";

const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const still = () => document.documentElement.dataset.motion === "off" || !!reduced?.matches;
export const SPEED = { slow: 1.6, normal: 1, fast: 0.65 };
const pace = () => SPEED[settings.get().cursorSpeed] || 1;

/** Dispatch with any transaction to light up the line of `of` (a position). */
export const flashLine = StateEffect.define();

// ── Geometry ──────────────────────────────────────────────
const corners = (r) => [r.x, r.y, r.x + r.w, r.y, r.x + r.w, r.y + r.h, r.x, r.y + r.h];
const SIGN = [-1, -1, 1, -1, 1, 1, -1, 1];
const ease = (t) => 1 - (1 - t) ** 3;
const same = (a, b) => !!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;

/** Outline of a set of points [x0,y0,x1,y1,…] (monotone chain), so a stretched caret never folds over itself. */
export function hull(p) {
  const pts = [];
  for (let i = 0; i < p.length; i += 2) pts.push([p[i], p[i + 1]]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const q of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return half(pts).concat(half(pts.reverse()));
}

// ── One frame loop for all carets ─────────────────────────
const flying = new Set();
let frame = 0;
function tick(now) {
  frame = 0;
  for (const c of flying) if (!c.step(now)) flying.delete(c);
  if (flying.size) frame = requestAnimationFrame(tick);
}

/** A caret made of two boxes (body and tail). At rest they are plain rectangles; in flight a clip path. */
export class Caret {
  constructor(host, onRest) {
    this.tail = host.appendChild(document.createElement("div"));
    this.tail.className = "nib-fly-tail";
    this.el = host.appendChild(document.createElement("div"));
    this.el.className = "nib-fly";
    this.rect = null;      // where it is going, or where it is
    this.onRest = onRest;
    this.hide();
  }

  get flying() { return flying.has(this); }

  hide() {
    flying.delete(this);
    this.el.hidden = this.tail.hidden = true;
    this.rect = null;
  }

  shape(name) { this.el.dataset.shape = this.tail.dataset.shape = name; }

  place(rect) {
    flying.delete(this);
    this.rect = rect;
    this.rest();
  }

  rest() {
    const r = this.rect, s = this.el.style;
    this.cur = corners(r);
    this.tailCur = this.cur;
    this.el.classList.remove("nib-flying");
    this.el.hidden = false;
    this.tail.hidden = true;
    s.clipPath = "";
    s.transform = `translate3d(${r.x}px,${r.y}px,0)`;
    s.width = r.w + "px";
    s.height = r.h + "px";
  }

  /** kind: "elastic" | "trail" | "quick" (rigid: small steps and mode morphs) */
  go(rect, kind) {
    if (!this.rect) return this.place(rect);
    let from = this.flying ? this.cur : corners(this.rect);
    let tail = this.flying ? this.tailCur : from;
    const to = corners(rect);
    let dx = (to[0] + to[4] - from[0] - from[4]) / 2, dy = (to[1] + to[5] - from[1] - from[5]) / 2;
    const dist = Math.hypot(dx, dy);
    const MAX = 640;   // a very long jump starts close enough to be seen arriving
    if (dist > MAX) {
      const k = 1 - MAX / dist, mx = dx * k, my = dy * k;
      from = from.map((v, i) => v + (i % 2 ? my : mx));
      tail = from;
    }
    const D = (kind === "quick" ? 80 : 130 + Math.min(130, dist * 0.2)) * pace();
    const norm = Math.abs(dx) + Math.abs(dy) || 1;
    this.dur = to.map((_, i) => {
      if (kind === "quick") return D;
      if (kind === "trail") return D * 0.55;
      const c = i >> 1, lead = (SIGN[c * 2] * dx + SIGN[c * 2 + 1] * dy) / norm;   // -1 rear … 1 front
      return D * (0.7 - 0.3 * lead);
    });
    this.tailDur = kind === "quick" ? 0 : D * (kind === "trail" ? 1.6 : 1.3);
    this.fade = kind === "trail" ? 0.4 : 0.2;
    this.from = from;
    this.to = to;
    this.tailFrom = tail;
    this.cur = from;
    this.tailCur = tail;
    this.rect = rect;
    this.t0 = performance.now();

    // One box around the whole flight, sized once; each frame only moves the clip path inside it (paint, no layout).
    const all = [...from, ...to, ...tail];
    const xs = all.filter((_, i) => !(i % 2)), ys = all.filter((_, i) => i % 2);
    this.ox = Math.floor(Math.min(...xs));
    this.oy = Math.floor(Math.min(...ys));
    const w = Math.ceil(Math.max(...xs)) - this.ox, h = Math.ceil(Math.max(...ys)) - this.oy;
    for (const el of [this.el, this.tail]) {
      el.style.transform = `translate3d(${this.ox}px,${this.oy}px,0)`;
      el.style.width = w + "px";
      el.style.height = h + "px";
    }
    this.el.classList.add("nib-flying");
    this.el.hidden = false;
    this.tail.hidden = !this.tailDur;
    this.draw(0);
    flying.add(this);
    if (!frame) frame = requestAnimationFrame(tick);
  }

  clip(points) {
    return "polygon(" + hull(points).map((p) => `${(p[0] - this.ox).toFixed(1)}px ${(p[1] - this.oy).toFixed(1)}px`).join(",") + ")";
  }

  /** Draw the state `ms` after the start; true while something still moves. */
  draw(ms) {
    let more = false;
    this.cur = this.to.map((v, i) => {
      const t = Math.min(1, ms / this.dur[i]);
      if (t < 1) more = true;
      return this.from[i] + (v - this.from[i]) * ease(t);
    });
    this.el.style.clipPath = this.clip(this.cur);
    if (this.tailDur) {
      const t = Math.min(1, ms / this.tailDur);
      if (t < 1) more = true;
      this.tailCur = this.to.map((v, i) => this.tailFrom[i] + (v - this.tailFrom[i]) * t * t * (3 - 2 * t));
      this.tail.style.clipPath = this.clip([...this.cur, ...this.tailCur]);
      this.tail.style.opacity = this.fade * (1 - t * t);
    }
    return more;
  }

  step(now) {
    if (this.draw(Math.max(0, now - this.t0))) return true;
    this.rest();
    this.onRest?.();
    return false;
  }
}

// ── Vim ───────────────────────────────────────────────────
export function vimMode(view) {
  const cm = getCM(view), vim = cm?.state.vim;
  if (!vim) return "";
  return vim.insertMode ? (cm.state.overwrite ? "replace" : "insert") : vim.visualMode ? "visual" : "normal";
}

const shapeFor = (mode) =>
  mode === "normal" || mode === "visual" ? "block" : mode === "replace" ? "underline" : mode === "insert" ? "line" : settings.get().cursorStyle;

/** The caret's box in the scroller's own pixels, or null when the position is not rendered. */
function caretRect(view, mode) {
  const { state } = view, sel = state.selection.main;
  let head = sel.head;
  if ((mode === "normal" || mode === "visual") && sel.anchor < head && head > 0 && state.sliceDoc(head, head + 1) !== "\n") head--;   // Vim's block sits on the last selected character
  const c = view.coordsAtPos(head, sel.empty ? sel.assoc || 1 : 1);
  if (!c) return null;
  const base = baseOf(view), sx = view.scaleX, sy = view.scaleY;
  const shape = shapeFor(mode);
  let x = c.left, y = c.top, h = c.bottom - c.top, w = 2 * sx;
  if (shape === "line") x -= sx;
  else {
    const ch = view.coordsForChar(head);
    const own = ch && ch.right - ch.left > 1 && Math.abs(ch.top - c.top) < h / 2;
    if (own) x = ch.left;
    w = own ? ch.right - ch.left : view.defaultCharacterWidth * sx;
    if (shape === "underline") { y += h - 2 * sy; h = 2 * sy; }
    else if (mode === "normal" && getCM(view).state.vim.status) { y += h / 2; h /= 2; }   // operator pending, as Vim draws it
  }
  return { shape, x: (x - base.left) / sx, y: (y - base.top) / sy, w: w / sx, h: h / sy };
}

/** How a move from `a` to `b` is shown: not at all ("" = at once), a short rigid step, or a flight. */
export function moveKind(a, b, cw, lh, style) {
  const dx = Math.abs(b.x - a.x) / cw, dy = Math.abs(b.y - a.y) / lh;
  if (dy < 0.6 && dx <= 2.5) return "";
  if (dy <= 1.6 && dx <= 6) return "quick";
  return style;
}

// ── Gliding text ──────────────────────────────────────────
const GLIDE_MS = 150, MAX_LINES = 30;

/** The rendered blocks: where each starts and where it sits. */
function blocks(view) {
  const out = [];
  for (const el of view.contentDOM.children) {
    if (el.classList.contains("cm-gap") && !el.classList.contains("cm-line")) continue;
    out.push({ el, pos: view.posAtDOM(el), top: el.offsetTop, text: el.textContent });
  }
  return out;
}

/** Old block for every new one: same place and text, else same text (a moved line), else same place. */
function pair(old, now) {
  const at = new Map(), texts = new Map(), used = new Set();
  for (const o of old) {
    if (!at.has(o.pos) || o.text) at.set(o.pos, o);
    (texts.get(o.text) || texts.set(o.text, []).get(o.text)).push(o);
  }
  const out = new Array(now.length);
  const take = (i, o) => { if (o && !used.has(o)) { used.add(o); out[i] = o; } };
  now.forEach((n, i) => { const o = at.get(n.pos); if (o && o.text === n.text) take(i, o); });
  now.forEach((n, i) => { if (!out[i] && n.text) take(i, texts.get(n.text)?.find((o) => !used.has(o))); });
  now.forEach((n, i) => { if (!out[i]) take(i, at.get(n.pos)); });
  return out;
}

/** True when `u` rearranges lines in a way worth showing: not typing, not a whole-document swap. */
function rearranges(u) {
  if (foldedRanges(u.startState) !== foldedRanges(u.state)) return true;
  if (!u.docChanged) return false;
  const typed = u.transactions.some((tr) => tr.isUserEvent("input") && !tr.isUserEvent("input.paste") && !tr.isUserEvent("input.drop"));
  if (typed) return false;
  const moved = u.transactions.some((tr) => tr.isUserEvent("move"));
  const delta = Math.abs(u.state.doc.lines - u.startState.doc.lines);
  if (!delta && !moved) return false;
  let size = 0;
  u.changes.iterChangedRanges((a, b, c, d) => { size += Math.max(b - a, d - c); });
  return delta <= MAX_LINES && size <= 4000;
}

// ── Landing: which transactions are jumps ─────────────────
const jumps = (tr) => tr.effects.some((e) => e.is(flashLine)) || (!!tr.selection && !tr.docChanged &&
  (tr.isUserEvent("select.search") || tr.effects.some((e) => e.value?.range && e.value.y === "center")));   // "go there and centre it": links, outline, palette, search

class Motion {
  constructor(view) {
    this.view = view;
    this.box = view.scrollDOM.appendChild(document.createElement("div"));
    this.box.className = "nib-motion";
    this.box.setAttribute("aria-hidden", "true");
    this.caret = new Caret(this.box, () => this.landed());
    this.last = null;          // { rect, mode, head }
    this.typed = this.selected = this.dragging = false;
    this.repeat = false;       // a held key
    this.armed = null;         // a Vim jump key was just pressed
    this.req = { key: this, read: () => this.read(), write: (m) => this.write(m) };
    this.flashReq = { key: this.box, read: () => this.readFlash(), write: (m) => m && this.writeFlash(m) };
    this.key = (e) => this.keydown(e);
    view.dom.addEventListener("keydown", this.key, true);
    this.ping = () => { this.paintMode(); this.view.requestMeasure(this.req); };
    this.off = settings.subscribe((_, changed) => {
      if ("animations" in changed || "cursorMotion" in changed || "cursorStyle" in changed) { this.drop(); this.ping(); }
    });
    reduced?.addEventListener("change", this.ping);
    this.attachVim();
    this.ping();
  }

  attachVim() {
    const cm = getCM(this.view);
    if (cm === this.cm) return;
    for (const ev of ["vim-mode-change", "vim-keypress", "vim-command-done"]) {
      this.cm?.off(ev, this.ping);
      cm?.on(ev, this.ping);
    }
    this.cm = cm;
    this.paintMode();
  }

  paintMode() {
    const mode = vimMode(this.view), dom = this.view.dom;
    if ((dom.dataset.vimMode || "") === mode) return;
    if (mode) dom.dataset.vimMode = mode;
    else delete dom.dataset.vimMode;
  }

  keydown(e) {
    this.repeat = e.repeat;
    const vim = this.cm?.state.vim;
    if (!vim || vim.insertMode) return (this.armed = null);
    const panel = e.target !== this.view.contentDOM;
    let kind = null;
    if (panel) kind = e.key === "Enter" ? "search" : null;                              // /pattern, ?pattern, :42
    else if (e.ctrlKey && (e.key === "o" || e.key === "i")) kind = "line";               // jump list
    else if (e.key === "n" || e.key === "N" || e.key === "*" || e.key === "#") kind = "search";
    else if (e.key === "G" || (e.key === "g" && this.lastKey === "g")) kind = "line";
    if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) this.lastKey = panel ? "" : e.key;
    this.armed = kind && { kind, at: performance.now(), line: this.view.state.doc.lineAt(this.view.state.selection.main.head).number };
  }

  update(u) {
    this.attachVim();
    if (settings.get().glidingText && !still() && !this.repeat && !u.view.composing && rearranges(u)) this.glideFrom(u);
    if (u.docChanged) {
      this.typed = true;
      if (this.flashPos != null) this.flashPos = u.changes.mapPos(this.flashPos);
    }
    if (u.selectionSet) {
      this.selected = true;
      this.dragging = !u.state.selection.main.empty && u.transactions.some((tr) => tr.isUserEvent("select.pointer"));
    }
    this.detectJump(u);
    const reshaped = u.geometryChanged || u.viewportChanged;
    if (reshaped && this.flash) u.view.requestMeasure(this.flashReq);
    if (u.docChanged || u.selectionSet || reshaped || u.focusChanged) u.view.requestMeasure(this.req);
  }

  detectJump(u) {
    let jump = u.transactions.some(jumps);
    if (!jump && this.armed && u.selectionSet && !u.docChanged) {
      const line = u.state.doc.lineAt(u.state.selection.main.head).number;
      jump = performance.now() - this.armed.at < 600 && (this.armed.kind === "search" || line !== this.armed.line);
    }
    if (!jump) return;
    this.armed = null;
    if (!settings.get().landingFlash || still()) return;
    const effect = u.transactions.flatMap((tr) => tr.effects).find((e) => e.is(flashLine));
    this.flashPos = effect ? Math.min(effect.value, u.state.doc.length) : u.state.selection.main.head;
    this.flash?.remove();
    this.flash = null;
    this.fresh = true;
    u.view.requestMeasure(this.flashReq);
  }

  readFlash() {
    const view = this.view;
    if (this.flashPos == null) return null;
    const { from } = view.state.doc.lineAt(this.flashPos);
    if (from < view.viewport.from || from > view.viewport.to) return null;
    let el = view.domAtPos(from).node;
    while (el && el.parentNode !== view.contentDOM) el = el.parentNode;
    if (!el?.getBoundingClientRect) return null;
    const r = el.getBoundingClientRect(), base = baseOf(view), sx = view.scaleX, sy = view.scaleY;
    return { x: (r.left - base.left) / sx, y: (r.top - base.top) / sy, w: r.width / sx, h: r.height / sy };
  }

  writeFlash({ x, y, w, h }) {
    if (this.fresh) {
      this.fresh = false;
      const el = (this.flash = this.box.appendChild(document.createElement("div")));
      el.className = "nib-flash";
      el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], { duration: 850, easing: "ease-out" })
        .onfinish = () => { el.remove(); if (this.flash === el) { this.flash = null; this.flashPos = null; } };
    }
    if (!this.flash) return;
    const s = this.flash.style;
    s.transform = `translate3d(${x - 4}px,${y}px,0)`;
    s.width = w + 8 + "px";
    s.height = h + "px";
  }

  /** Called before CodeMirror rewrites its DOM: remember where the lines are, then slide them from there. */
  glideFrom(u) {
    if (this.glideOld) {   // several edits before one repaint: keep the first picture
      this.glideChanges = this.glideChanges.composeDesc(u.changes.desc);
      return;
    }
    const old = blocks(u.view);
    this.glideOld = old;
    this.glideChanges = u.changes.desc;
    u.view.requestMeasure({
      key: old,
      read: () => blocks(this.view),
      write: (now) => this.glide(now),
    });
  }

  glide(now) {
    const old = this.glideOld, changes = this.glideChanges;
    this.glideOld = null;
    if (!old) return;
    for (const o of old) o.pos = changes.mapPos(o.pos, 1);
    const from = pair(old, now);
    if (now.filter((_, i) => !from[i]).length > MAX_LINES) return;
    const head = this.view.state.selection.main.head;
    const timing = { duration: GLIDE_MS * pace(), easing: "cubic-bezier(.2,.8,.2,1)" };
    const slide = (el, d) => el.animate([{ translate: `0 ${d}px` }, { translate: "0 0" }], timing);
    let caretShift = 0;
    now.forEach((n, i) => {
      const o = from[i];
      if (!o) { if (n.text) n.el.animate([{ opacity: 0 }, { opacity: 1 }], timing); return; }
      const d = o.top - n.top;
      if (Math.abs(d) < 1 || Math.abs(d) > 600) return;
      slide(n.el, d);
      if (n.pos <= head && head <= n.pos + n.text.length) caretShift = d;
    });
    // The caret rides along with its line. Calm's stock caret already glides there by its own transition.
    const layers = document.documentElement.dataset.smooth === "on" ? ":scope > .nib-motion" : ":scope > .cm-cursorLayer, :scope > .nib-motion";
    if (caretShift) for (const el of this.view.scrollDOM.querySelectorAll(layers)) slide(el, caretShift);
  }

  read() {
    const view = this.view, { cursorMotion } = settings.get();
    const mode = vimMode(view);
    const flies = cursorMotion === "elastic" || cursorMotion === "trail";
    // Calm draws here only while a Vim mode morphs; without Vim it costs nothing.
    const on = (flies || (cursorMotion === "calm" && mode)) && !still() && view.hasFocus &&
      view.state.selection.ranges.length === 1 && !this.cm?.state.vim?.visualBlock;
    return { on, mode, flies, style: cursorMotion, rect: on ? caretRect(view, mode) : null, cw: view.defaultCharacterWidth, lh: view.defaultLineHeight };
  }

  write({ on, mode, flies, style, rect, cw, lh }) {
    this.paintMode();
    const { typed, selected, dragging } = this;
    this.typed = this.selected = false;
    if (!on || !rect) return this.drop();
    const last = this.last, morph = !!last && last.mode !== mode;
    this.last = { rect, mode };
    const caret = this.caret;
    if (flies) {
      this.view.dom.dataset.nibCaret = "";
      if (caret.rect && same(caret.rect, rect) && !caret.el.hidden) return caret.shape(rect.shape);
      caret.shape(rect.shape);
      if (!caret.rect) return caret.place(rect);
      if (morph) return caret.go(rect, "quick");
      if (this.view.composing || dragging || typed) return caret.place(rect);
      if (!selected) return caret.flying ? caret.go(rect, "quick") : caret.place(rect);   // reflow, not movement
      const kind = moveKind(caret.rect, rect, cw, lh, style);
      return kind && !(this.repeat && kind === style) ? caret.go(rect, kind) : caret.place(rect);
    }
    if (morph) {
      this.view.dom.dataset.nibCaret = "";
      caret.shape(last.rect.shape);
      caret.place(last.rect);
      caret.el.getBoundingClientRect();   // the old look must be committed for the colour to cross-fade
      caret.shape(rect.shape);
      if (same(last.rect, rect)) return this.landed();
      return caret.go(rect, "quick");
    }
    if (caret.flying && !same(caret.rect, rect)) this.handBack();
  }

  landed() {
    if (settings.get().cursorMotion === "calm") this.handBack();
  }

  handBack() {
    this.caret.hide();
    delete this.view.dom.dataset.nibCaret;
  }

  drop() {
    this.handBack();
    this.last = null;
  }

  destroy() {
    this.drop();
    this.off();
    reduced?.removeEventListener("change", this.ping);
    for (const ev of ["vim-mode-change", "vim-keypress", "vim-command-done"]) this.cm?.off(ev, this.ping);
    this.view.dom.removeEventListener("keydown", this.key, true);
    delete this.view.dom.dataset.vimMode;
    this.box.remove();
  }
}

export const editorMotion = ViewPlugin.fromClass(Motion);

// ── The little cursor in Settings ─────────────────────────
const SAMPLE = ["## Morning notes", "- ship the settings window", "- water the plants", "if (a != b) return x;"];
// [line, column, Vim mode]
const TOUR = [[0, 3, "normal"], [3, 14, "normal"], [3, 15, "insert"], [1, 2, "normal"], [1, 11, "visual"], [2, 8, "replace"], [0, 15, "insert"]];

if (typeof customElements !== "undefined") {
  customElements.define("nib-cursor-preview", class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("aria-hidden", "true");
      this.lines = SAMPLE.map((t) => Object.assign(document.createElement("div"), { textContent: t }));
      this.replaceChildren(...this.lines);
      this.box = this.appendChild(document.createElement("div"));
      this.box.className = "nib-motion";
      this.caret = new Caret(this.box);
      this.step = 0;
      this.onpointerdown = (e) => {
        const line = this.lines.indexOf(e.target);
        if (line < 0) return;
        const cw = this.charWidth();
        this.move(line, Math.min(SAMPLE[line].length - 1, Math.floor((e.clientX - e.target.getBoundingClientRect().left) / cw)), this.mode);
        clearInterval(this.timer);
      };
      this.start = setTimeout(() => {
        this.move(...TOUR[0]);
        this.start = setTimeout(() => this.next(), 350);
        this.timer = setInterval(() => this.next(), 1100);
      }, 30);
    }

    disconnectedCallback() {
      clearTimeout(this.start);
      clearInterval(this.timer);
      this.caret.hide();
    }

    next() {
      if (still() || document.hidden) return;
      this.move(...TOUR[++this.step % TOUR.length]);
    }

    charWidth() {
      const range = document.createRange();
      range.selectNodeContents(this.lines[0]);
      return range.getBoundingClientRect().width / SAMPLE[0].length;
    }

    move(line, col, mode) {
      const s = settings.get();
      this.mode = mode;
      const range = document.createRange(), text = this.lines[line].firstChild;
      range.setStart(text, col);
      range.setEnd(text, col + 1);
      const r = range.getBoundingClientRect(), base = this.getBoundingClientRect();
      // the sheet may still be growing in: undo that scale
      const k = base.width / this.offsetWidth || 1;
      const shape = s.vim ? shapeFor(mode) : s.cursorStyle;
      if (s.vim) this.dataset.vimMode = mode;
      const rect = { x: (r.left - base.left) / k - (shape === "line" ? 1 : 0), y: (r.top - base.top) / k, w: shape === "line" ? 2 : r.width / k, h: r.height / k };
      if (shape === "underline") { rect.y += rect.h - 2; rect.h = 2; }
      this.caret.shape(shape);
      const style = s.cursorMotion;
      this.classList.toggle("calm", style === "calm");
      if (!this.caret.rect || still() || style === "off" || style === "calm") this.caret.place(rect);
      else this.caret.go(rect, moveKind(this.caret.rect, rect, this.charWidth(), r.height / k, style) || "quick");
    }
  });
}

// ── Selftest ──────────────────────────────────────────────
/** Runs in the app's selftest against the live editor; leaves document, caret and settings as they were. */
export async function editorMotionSelftest({ check, sleep, editor }) {
  const view = editor.view, doc = view.state.doc.toString(), head = view.state.selection.main.head;
  const was = { ...settings.get() };
  const layer = () => view.dom.querySelector(".nib-motion"), fly = () => layer().querySelector(".nib-fly");
  const off = still();
  check("motion · hull keeps the outline", hull([0, 0, 2, 0, 2, 2, 0, 2, 1, 1]).length === 4);
  check("motion · small steps are instant", moveKind({ x: 0, y: 0 }, { x: 8, y: 0 }, 8, 20, "elastic") === "" && moveKind({ x: 0, y: 0 }, { x: 0, y: 200 }, 8, 20, "elastic") === "elastic");
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: Array.from({ length: 30 }, (_, i) => "line " + i).join("\n") }, selection: { anchor: 0 } });
  settings.set({ cursorMotion: "elastic" });
  view.focus();
  await sleep(200);
  check("motion · elastic draws its own caret", off || (view.dom.hasAttribute("data-nib-caret") && !fly().hidden));
  view.dispatch({ selection: { anchor: view.state.doc.line(12).to } });
  await sleep(50);
  check("motion · a jump flies", off || fly().classList.contains("nib-flying"));
  await sleep(600);
  check("motion · and comes to rest", off || (!fly().classList.contains("nib-flying") && !flying.size));
  view.dispatch({ changes: { from: view.state.selection.main.head, insert: "x" }, selection: { anchor: view.state.selection.main.head + 1 }, userEvent: "input.type" });
  await sleep(50);
  check("motion · typing is instant", !fly().classList.contains("nib-flying"));
  view.dispatch({ selection: { anchor: 0 }, effects: flashLine.of(view.state.doc.line(20).from) });
  await sleep(100);
  check("motion · landing flash", off || !!layer().querySelector(".nib-flash"));
  const l2 = view.state.doc.line(2);
  view.dispatch({ changes: { from: l2.from, to: l2.to + 1 }, userEvent: "delete.line" });
  await sleep(40);
  check("motion · lines glide after a delete", off || view.contentDOM.getAnimations({ subtree: true }).length > 0);
  settings.set({ cursorMotion: "off" });
  await sleep(100);
  check("motion · off leaves the stock caret", !view.dom.hasAttribute("data-nib-caret"));
  settings.set(was);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, selection: { anchor: Math.min(head, doc.length) } });
  await sleep(900);
}
