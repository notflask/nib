// Multiple cursors with motion. CodeMirror (and Vim) redraw their cursor elements by list position, so adding one
// cursor makes every other one slide to its neighbour. While there is more than one selection this plugin draws
// them itself: each element belongs to one selection for its whole life, so it glides where that selection goes,
// a new one splits off the previous main cursor, a removed one flies back into it, and all of them blink as one
// layer. With a single cursor nothing here runs and the stock layers draw it.
import { Direction, EditorView, RectangleMarker, ViewPlugin } from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";

const SPAWN_MS = 180, LEAVE_MS = 150, MANY = 60;
const EASE = "cubic-bezier(.2,.8,.2,1)";
const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const lively = () => {
  const d = document.documentElement.dataset;
  return d.smooth === "on" && d.motion !== "off" && !reduced?.matches;
};
const at = (x, y) => `translate3d(${x}px,${y}px,0)`;
const slot = (r) => ({ anchor: r.anchor, head: r.head, el: null, rects: [], geom: null, from: null });

/**
 * Pair old slots with new ranges, both sorted by position: returns, for every new range, the index of the old
 * slot that continues in it (or -1). Order is kept and as many pairs as possible are made, each with its nearest.
 */
export function matchSlots(oldHeads, newHeads) {
  const flip = oldHeads.length > newHeads.length;
  const short = flip ? newHeads : oldHeads, long = flip ? oldHeads : newHeads;
  const out = new Array(newHeads.length).fill(-1);
  for (let i = 0, j = 0; i < short.length; i++, j++) {
    const last = long.length - (short.length - i);   // leave room for the ones still to be matched
    while (j < last && Math.abs(long[j + 1] - short[i]) <= Math.abs(long[j] - short[i])) j++;
    if (flip) out[i] = j; else out[j] = i;
  }
  return out;
}

const vimState = (view) => {
  const cm = getCM(view), vim = cm?.state.vim;
  return { block: !!vim?.visualBlock, fat: !!vim && (!vim.insertMode || !!cm.state.overwrite) };
};
const wanted = (view) => view.state.selection.ranges.length > 1 && !vimState(view).block;   // Vim draws its own block selection

export function baseOf(view) {
  const r = view.scrollDOM.getBoundingClientRect();
  const left = view.textDirection === Direction.LTR ? r.left : r.right - view.scrollDOM.clientWidth * view.scaleX;
  return { left: left - view.scrollDOM.scrollLeft * view.scaleX, top: r.top - view.scrollDOM.scrollTop * view.scaleY };
}

/** Caret box at `pos`, or null when it is not rendered. */
function caretAt(view, base, pos, assoc) {
  const c = view.coordsAtPos(pos, assoc || 1);
  if (!c) return null;
  const ch = view.coordsForChar(pos);
  return { x: c.left - base.left, y: c.top - base.top, h: c.bottom - c.top, w: (ch && ch.right - ch.left) || view.defaultCharacterWidth };
}

function selectionRects(view, base, r) {
  if (r.empty || r.to <= view.viewport.from || r.from >= view.viewport.to) return [];
  // Most selections sit on one visual row: two lookups, not CodeMirror's full rectangle search.
  const a = view.coordsAtPos(r.from, 1), b = view.coordsAtPos(r.to, -1);
  if (a && b && Math.abs(a.top - b.top) < 2 && b.right >= a.left) {
    return [{ x: a.left - base.left, y: a.top - base.top, w: b.right - a.left, h: a.bottom - a.top }];
  }
  return RectangleMarker.forRange(view, "nib-sel", r).map((m) => ({ x: m.left, y: m.top, w: m.width, h: m.height }));
}

class MultiCursors {
  constructor(view) {
    this.view = view;
    this.slots = null;    // one per selection range while active
    this.leaving = [];    // slots whose selection is gone, waiting to be animated out
    this.origin = null;   // where new cursors split off from
    this.moved = false;
    const layer = (name) => {
      const el = view.scrollDOM.appendChild(document.createElement("div"));
      el.className = name;
      el.setAttribute("aria-hidden", "true");
      return el;
    };
    this.under = layer("nib-sels");
    this.over = layer("nib-carets");
    this.req = { key: this, read: () => this.read(), write: (m) => m && this.write(m) };
    if (wanted(view)) {
      this.slots = view.state.selection.ranges.map(slot);
      this.main = view.state.selection.mainIndex;
      view.requestMeasure(this.req);
    }
  }

  update(u) {
    const want = wanted(u.view);
    if (!this.slots && !want) return;
    const changed = u.docChanged || u.selectionSet || !this.slots === want;
    if (changed) this.follow(u, want);
    if (changed || u.geometryChanged || u.viewportChanged || u.focusChanged || u.transactions.length) u.view.requestMeasure(this.req);
  }

  /** Carry each slot over to the selection it became. */
  follow(u, want) {
    this.moved = true;
    const before = u.startState.selection;
    let old = this.slots, main = this.main;
    if (!old) {   // one cursor until now: CodeMirror drew it, so it starts without an entrance
      old = before.ranges.map(slot);
      main = before.mainIndex;
    }
    if (u.docChanged) for (const s of old) { s.anchor = u.changes.mapPos(s.anchor); s.head = u.changes.mapPos(s.head); }
    const origin = old[main] || old[0];
    this.origin = { head: origin.head, geom: origin.geom };
    const sel = u.state.selection;
    if (!want) {   // collapsed: the stock layer takes the main cursor back, the others fold into it
      const match = matchSlots(old.map((s) => s.head), [sel.main.head])[0];
      old.forEach((s, i) => { if (i === match) this.drop(s); else this.leaving.push(s); });
      this.slots = null;
      return;
    }
    const match = matchSlots(old.map((s) => s.head), sel.ranges.map((r) => r.head));
    const kept = new Set(match);
    old.forEach((s, i) => { if (!kept.has(i)) this.leaving.push(s); });
    this.slots = sel.ranges.map((r, i) => {
      const s = match[i] < 0 ? Object.assign(slot(r), { from: this.origin }) : old[match[i]];
      s.anchor = r.anchor;
      s.head = r.head;
      return s;
    });
    this.main = sel.mainIndex;
  }

  read() {
    if (!this.slots && !this.leaving.length) return null;
    const view = this.view, { state, viewport } = view, sel = state.selection;
    const base = baseOf(view), { fat } = vimState(view);
    const visible = (p) => p >= viewport.from && p <= viewport.to;
    const boxes = this.slots?.map((s, i) => {
      const r = sel.ranges[i];
      let head = r.head;
      if (fat && r.anchor < r.head && head > 0 && state.sliceDoc(head, head + 1) !== "\n") head--;   // Vim's block sits on the last selected character
      return { caret: visible(head) ? caretAt(view, base, head, r.assoc) : null, rects: selectionRects(view, base, r) };
    });
    let origin = this.origin?.geom || null;
    if (!origin && this.origin && visible(this.origin.head)) origin = caretAt(view, base, this.origin.head);
    const target = this.leaving.length && visible(sel.main.head) ? caretAt(view, base, sel.main.head, sel.main.assoc) : null;
    return { boxes, origin, target, fat, scaleX: view.scaleX, scaleY: view.scaleY };
  }

  write({ boxes, origin, target, fat, scaleX, scaleY }) {
    const soft = lively(), dom = this.view.dom;
    const scale = scaleX === 1 && scaleY === 1 ? "" : `scale(${1 / scaleX}, ${1 / scaleY})`;
    for (const layer of [this.over, this.under]) {
      layer.style.transform = scale;
      layer.classList.toggle("nib-snap", !this.moved);   // reflow and scrolling must not look like movement
    }
    dom.toggleAttribute("data-multi", !!this.slots);
    dom.toggleAttribute("data-fat", fat);
    this.under.classList.toggle("nib-many", (this.slots?.length || 0) > MANY);
    this.moved = false;

    for (const s of this.leaving) this.leave(s, target, soft);
    this.leaving = [];
    if (!this.slots || !boxes || boxes.length !== this.slots.length) return;

    let born = 0;
    this.slots.forEach((s, i) => {
      const { caret, rects } = boxes[i];
      const fresh = !!s.from;
      const delay = fresh ? Math.min(born++ * 4, 70) : 0;
      s.from = null;
      s.geom = caret;
      if (!caret) { s.el?.remove(); s.el = null; }
      else {
        const made = !s.el;
        if (made) { s.el = document.createElement("div"); s.el.className = "nib-caret"; }
        const to = at(caret.x, caret.y);
        s.el.style.transform = to;
        s.el.style.height = caret.h + "px";
        s.el.style.setProperty("--w", caret.w + "px");
        s.el.classList.toggle("nib-primary", i === this.main);
        if (made) {
          this.over.append(s.el);
          if (fresh && soft) {
            const from = origin ? at(origin.x, origin.y) : to;
            s.el.animate([{ transform: from, opacity: 0.2 }, { transform: to, opacity: 1 }], { duration: SPAWN_MS, delay, easing: EASE, fill: "backwards" });
          }
        }
      }
      while (s.rects.length > rects.length) s.rects.pop().remove();
      rects.forEach((box, k) => {
        let el = s.rects[k];
        const made = !el;
        if (made) { el = s.rects[k] = document.createElement("div"); el.className = "nib-sel"; }
        const to = at(box.x, box.y);
        el.style.transform = to;
        el.style.width = box.w + "px";
        el.style.height = box.h + "px";
        if (made) {
          this.under.append(el);
          // grows out of its start, after the cursor has mostly arrived
          if (soft) el.animate([{ opacity: 0, transform: to + " scaleX(0.4)" }, { opacity: 1, transform: to + " scaleX(1)" }], { duration: SPAWN_MS, delay: delay + (fresh ? 60 : 0), easing: EASE, fill: "backwards" });
        }
      });
    });
    this.origin = null;
  }

  drop(s) {
    s.el?.remove();
    for (const el of s.rects) el.remove();
    s.el = null;
    s.rects = [];
  }

  leave(s, target, soft) {
    if (!soft) return this.drop(s);
    const out = (el, frames) => {
      el.classList.add("nib-leaving");
      el.animate(frames, { duration: LEAVE_MS, easing: "ease-out", fill: "forwards" }).onfinish = () => el.remove();
    };
    if (s.el) out(s.el, [{ transform: s.el.style.transform, opacity: 1 }, { transform: target ? at(target.x, target.y) : s.el.style.transform, opacity: 0 }]);
    for (const el of s.rects) out(el, [{ opacity: 1 }, { opacity: 0 }]);
    s.el = null;
    s.rects = [];
  }

  destroy() {
    this.over.remove();
    this.under.remove();
    this.view.dom.removeAttribute("data-multi");
    this.view.dom.removeAttribute("data-fat");
  }
}

export const multiCursors = [
  ViewPlugin.fromClass(MultiCursors),
  // Alt-click adds a cursor as well as Cmd-click (Ctrl-click outside macOS); Alt+Shift-drag selects a column.
  EditorView.clickAddsSelectionRange.of((e) => (e.altKey && !e.shiftKey) || (/Mac|iP(hone|ad)/.test(navigator.platform) ? e.metaKey : e.ctrlKey)),
];

/** Runs in the app's selftest against the live editor; leaves the document and caret as they were. */
export async function multiCursorSelftest({ check, sleep, editor, actions }) {
  const view = editor.view, doc = view.state.doc.toString(), head = view.state.selection.main.head;
  const carets = () => view.dom.querySelectorAll(".nib-caret:not(.nib-leaving)").length;
  const run = (id) => actions.find((a) => a.id === "power-" + id).run();
  const frames = () => sleep(120);
  check("cursors · matching keeps identity", matchSlots([10], [2, 10]).join() === "-1,0" && matchSlots([2, 10, 20], [10]).join() === "1" && matchSlots([1, 5], [2, 6]).join() === "0,1");
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "cat one\ncat two\ncat three\n" }, selection: { anchor: 9 } });
  run("below"); await frames();
  check("cursors · add below draws two", view.state.selection.ranges.length === 2 && carets() === 2 && view.dom.hasAttribute("data-multi"));
  const kept = view.dom.querySelector(".nib-caret");
  run("above"); await frames();
  check("cursors · add above keeps elements", carets() === 3 && [...view.dom.querySelectorAll(".nib-caret")].includes(kept));
  check("cursors · stock layer hidden", getComputedStyle(view.dom.querySelector(".cm-cursorLayer")).display === "none");
  view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await sleep(350);
  check("cursors · Escape collapses", view.state.selection.ranges.length === 1 && !view.dom.querySelector(".nib-caret") && !view.dom.hasAttribute("data-multi"));
  view.dispatch({ selection: { anchor: 1 } });
  run("next"); run("next"); await frames();
  check("cursors · next occurrence", view.state.selection.ranges.length === 2 && view.dom.querySelectorAll(".nib-sel").length === 2);
  run("all"); await frames();
  check("cursors · all occurrences", view.state.selection.ranges.length === 3 && carets() === 3);
  view.dispatch(view.state.replaceSelection("dog"));
  await frames();
  check("cursors · typing edits every one", view.state.doc.toString() === "dog one\ndog two\ndog three\n" && carets() === 3);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, selection: { anchor: Math.min(head, doc.length) } });
  await sleep(350);
}
