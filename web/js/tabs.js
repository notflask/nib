// The tab strip, the phone switcher, the divider and the read-only second pane. The data lives in tabs-model.js,
// every switch of notes goes through main.js (`actions`), which saves first.
import { createModel } from "./tabs-model.js";
import { createPeerView } from "./editor.js";
import { agentWriter } from "./agent-writer.js";
import { icon } from "./icons.js";
import { i18nObject, f } from "./i18n.js";

export const TEXT = i18nObject("tabs", {
  openNew: "Open in new tab",
  openSide: "Open to the side",
  newTab: "Open a note in a new tab…",
  sideNote: "Open a note to the side…",
  close: "Close tab",
  closeOthers: "Close other tabs",
  closeSide: "Close the side pane",
  list: "Open notes",
  second: f("Second note: {0}. Press Enter to edit it."),
  resize: "Resize the panes",
  empty: "No note",
  needTwo: "Open a second note first",
});

// ── The door for other modules (Vim :e :vs :tabnew gt, a home page, hover previews) ──
// import { panes } from "./tabs.js";  Ready once the app has booted; before that the calls do nothing.
// Every call that changes the shown note saves the current one first and returns a promise (or nothing).
//
//   panes.open(id, { fragment })      show note `id` in the active tab (in its own tab if it is open already)
//   panes.openInNewTab(id)            show it in a new tab
//   panes.openToSide(id?)             show it in the right pane and edit it there; without `id`, the shown note
//                                     moves to the right. Does nothing in narrow windows.
//   panes.next() / panes.previous()   switch tabs, wrapping around
//   panes.close()                     close the active tab (the last one stays)
//   panes.reopen()                    bring back the last closed tab
//   panes.pick()                      ask for a note to open in a new tab
//   panes.editor()                    the focused editor (createEditor's object, `.view` is the CodeMirror view).
//                                     Only the focused pane is editable, so there is exactly one.
//   panes.noteId()                    the note in it, or null
//   panes.onChange(fn)                fn({ editor, id, side }) whenever the focused editor shows another note or
//                                     moves to the other side (`side`: "left" | "right" | null when not split).
//                                     Returns a function that unsubscribes.
let impl = null, last = "null";
const listeners = new Set();
const call = (name) => (...args) => impl?.[name](...args);
export const panes = {
  open: call("open"), openInNewTab: call("openInNewTab"), openToSide: call("openToSide"),
  next: call("next"), previous: call("previous"), close: call("close"), reopen: call("reopen"), pick: call("pick"),
  editor: () => impl?.editor() ?? null,
  noteId: () => impl?.noteId() ?? null,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
export const connectPanes = (next) => { impl = next; };
function announce(id, side) {
  const now = JSON.stringify([id, side]);
  if (now === last) return;
  last = now;
  queueMicrotask(() => {   // after the switch has finished
    const editor = panes.editor();
    for (const fn of listeners) try { fn({ editor, id, side }); } catch (e) { console.error(e); }
  });
}

const STORE = "tabs.v1";
const narrow = matchMedia("(max-width: 700px)");
const read = () => { try { return JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch { return {}; } };
const el = (tag, cls, attrs = {}) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

/** `host`: byId, readBody(id), renderPreview(el, text), meta(note) -> html, settings(), mode(), menu(anchor, items),
 *  keys(actionId) -> hint. `actions`: activate(tab, point), close(tab), closeOthers(tab), openSide(tab), unsplit(), pick(). */
export function createTabs({ pane, host, actions }) {
  const M = createModel();
  const title = (t) => (t.id == null ? TEXT.empty : host.byId(t.id)?.title ?? t.key?.[1] ?? TEXT.empty);

  // ── persistence, per vault ──
  let vault = null, saveTimer = 0;
  const snapshot = () => ({ ...M.serialize(), r: ratio });
  const writeNow = () => {
    clearTimeout(saveTimer);
    if (vault == null || host.readOnly?.()) return;   // the tab that owns the vault keeps the layout
    const all = read();
    all[vault] = snapshot();
    try { localStorage.setItem(STORE, JSON.stringify(all)); } catch { /* storage full or blocked */ }
  };
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(writeNow, 200); };
  window.addEventListener("pagehide", writeNow);
  window.addEventListener("blur", writeNow);

  // ── elements ──
  const strip = el("div", "tabstrip", { role: "tablist", "aria-label": TEXT.list });
  const plus = el("button", "icon-btn tab-new", { type: "button" });
  const switcher = el("button", "tab-switch", { type: "button", "aria-haspopup": "menu" });
  const bar = el("div", "tabbar");
  bar.hidden = true;
  bar.append(strip, plus, switcher);
  const divider = el("div", "tab-divider", { role: "separator", "aria-orientation": "vertical", tabindex: "0", "aria-valuemin": "25", "aria-valuemax": "75" });
  const peerBox = el("section", "peer", { tabindex: "0", role: "region" });
  const peerScroll = el("div", "peer-scroll");
  const column = el("div", "column");
  const peerTitle = el("div", "title");
  const peerMeta = el("div", "meta");
  const body = el("div", "body");
  const peerEditorHost = el("div", "editor-host");
  const peerPreview = el("article", "preview");
  body.append(peerEditorHost, peerPreview);
  column.append(peerTitle, peerMeta, body);
  peerScroll.append(column);
  peerBox.append(peerScroll);
  const drop = el("div", "tab-drop");
  divider.hidden = peerBox.hidden = drop.hidden = true;
  pane.querySelector(".pane-bar").after(bar);
  pane.append(divider, peerBox, drop);
  plus.innerHTML = icon("plus", 15);

  // ── divider ──
  let ratio = 0.5;
  function setRatio(r) {
    ratio = Math.max(0.25, Math.min(0.75, r || 0.5));
    pane.style.setProperty("--split-a", ratio + "fr");
    pane.style.setProperty("--split-b", 1 - ratio + "fr");
    divider.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  }
  setRatio(0.5);
  divider.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    divider.setPointerCapture(e.pointerId);
    const move = (ev) => { const r = pane.getBoundingClientRect(); setRatio((ev.clientX - r.left) / r.width); };
    const up = () => { divider.removeEventListener("pointermove", move); divider.removeEventListener("lostpointercapture", up); save(); };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("lostpointercapture", up);
  });
  divider.addEventListener("dblclick", () => { setRatio(0.5); save(); });
  divider.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key];
    if (!step && e.key !== "Home") return;
    e.preventDefault(); e.stopPropagation();
    setRatio(step ? ratio + step : 0.5); save();
  });

  // ── second pane ──
  let view = null, previewer = null, shown = null, peerSeq = 0;
  function paintPeer(tab, text) {
    const mode = host.mode() === "preview" ? "preview" : "source";
    const cfg = host.settings();
    const note = host.byId(tab.id);
    peerTitle.textContent = title(tab);
    peerMeta.hidden = !cfg.showMeta;
    peerMeta.innerHTML = note ? host.meta(note) : "";
    peerBox.setAttribute("aria-label", TEXT.second(title(tab)));
    // for extensions that decorate the other note (annotations)
    peerBox.dataset.noteId = String(tab.id);
    peerBox.noteText = text;
    const key = JSON.stringify([tab.id, mode, cfg.lineNumbers, cfg.wordWrap, cfg.tabSize, text]);
    if (key === shown) return;
    const last = shown && JSON.parse(shown), same = last && last[0] === tab.id;
    // only the text changed: apply it as a change, so an agent's edit is typed here too
    const onlyText = same && mode === "source" && view && JSON.stringify(last.slice(0, -1)) === JSON.stringify(JSON.parse(key).slice(0, -1));
    const at = same ? peerScroll.scrollTop : tab.scroll?.top || 0;
    shown = key;
    column.dataset.mode = mode;
    if (mode === "preview") { previewer ??= host.preview(peerPreview, () => (M.peer ? { id: M.peer.id, title: title(M.peer) } : null)); previewer.set(text); }
    else if (onlyText) return agentWriter.patch(view.view, tab.id, text);
    else { view ??= createPeerView(peerEditorHost); view.set(text, cfg); }
    peerScroll.scrollTop = at;
    requestAnimationFrame(() => { if (shown === key) peerScroll.scrollTop = at; });
  }
  /** Draw the other tab: at once from what it last showed, then from disk (the truth). */
  async function renderPeer() {
    const tab = M.peer;
    const seq = ++peerSeq;
    if (!tab) { shown = null; return; }
    const showsIt = shown && JSON.parse(shown)[0] === tab.id;
    if (tab.state && !showsIt) paintPeer(tab, tab.state.doc.toString());
    else if (shown && JSON.parse(shown)[0] !== tab.id) { shown = null; peerEditorHost.hidden = true; }
    try {
      const text = await host.readBody(tab.id);
      if (seq !== peerSeq || M.peer !== tab) return;
      peerEditorHost.hidden = false;
      paintPeer(tab, text);
    } catch { /* the note is gone: reconcile closes the tab */ }
  }
  // Nothing inside the second pane acts by itself: any click makes it the pane you edit.
  peerBox.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    const sel = getSelection();
    if (sel && !sel.isCollapsed && peerBox.contains(sel.anchorNode)) return;   // copying from the other note
    if (M.peer) actions.activate(M.peer, { x: e.clientX, y: e.clientY });
  }, true);
  for (const type of ["auxclick", "dblclick"]) peerBox.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); }, true);
  peerBox.addEventListener("keydown", (e) => {
    if ((e.key !== "Enter" && e.key !== " ") || e.metaKey || e.ctrlKey || e.altKey || !M.peer) return;
    e.preventDefault(); e.stopPropagation();
    actions.activate(M.peer);
  });

  // ── strip ──
  const tabOf = (node) => M.list[Number(node?.closest?.(".tab")?.dataset.i)];
  let drawn = "";
  function renderStrip() {
    const state = JSON.stringify([M.list.map(title), M.list.indexOf(M.active), M.list.indexOf(M.peer), M.side, TEXT.close]);
    if (state === drawn) return;
    drawn = state;
    const focus = strip.contains(document.activeElement) ? tabOf(document.activeElement) : null;
    strip.replaceChildren(...M.list.map((t, i) => {
      const on = t === M.active;
      const node = el("div", "tab" + (t === M.peer ? " peer-tab" : ""), { role: "tab", "data-i": i, "aria-selected": String(on), tabindex: on ? "0" : "-1" });
      const name = el("span", "tab-name");
      name.textContent = title(t);
      node.append(name);
      if (M.peer && (on || t === M.peer)) {
        const mark = el("span", "tab-pane", { "aria-hidden": "true", "data-at": on === (M.side === "right") ? "right" : "left" });
        node.prepend(mark);
      }
      const x = el("button", "tab-x", { type: "button", tabindex: "-1", "aria-label": TEXT.close });
      x.innerHTML = icon("close", 11);
      node.append(x);
      return node;
    }));
    plus.setAttribute("aria-label", TEXT.newTab);
    switcher.innerHTML = `<span class="tab-name"></span><span class="tab-count"></span>${icon("chevronDown", 13)}`;
    switcher.firstChild.textContent = M.active ? title(M.active) : TEXT.empty;
    switcher.children[1].textContent = `${M.list.indexOf(M.active) + 1}/${M.list.length}`;
    switcher.setAttribute("aria-label", TEXT.list);
    if (focus) strip.children[M.list.indexOf(focus)]?.focus();
    strip.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  function tabMenu(anchor, t) {
    host.menu(anchor, [
      !narrow.matches && t !== M.peer && { label: TEXT.openSide, icon: icon("split", 15), run: () => actions.openSide(t) },
      M.peer && { label: TEXT.closeSide, icon: icon("close", 15), run: () => actions.unsplit() },
      { label: TEXT.close, icon: icon("close", 15), run: () => actions.close(t) },
      { label: TEXT.closeOthers, icon: icon("close", 15), run: () => actions.closeOthers(t) },
    ].filter(Boolean));
  }

  let dragged = false;
  strip.addEventListener("click", (e) => {
    const t = tabOf(e.target);
    if (!t || dragged) return;
    if (e.target.closest(".tab-x")) actions.close(t);
    else if (t !== M.active) actions.activate(t);
  });
  strip.addEventListener("mousedown", (e) => { if (e.button === 1 || e.button === 0 && !e.target.closest(".tab-x")) e.preventDefault(); });   // keep the caret, no autoscroll
  strip.addEventListener("auxclick", (e) => { const t = tabOf(e.target); if (t && e.button === 1) { e.preventDefault(); actions.close(t); } });
  strip.addEventListener("contextmenu", (e) => { const t = tabOf(e.target); if (!t) return; e.preventDefault(); tabMenu(e.target.closest(".tab"), t); });
  strip.addEventListener("keydown", (e) => {
    const t = tabOf(e.target);
    if (!t || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = M.list.indexOf(t);
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: M.list.length - 1 }[e.key];
    if (to != null) strip.children[(to + M.list.length) % M.list.length]?.focus();
    else if (e.key === "Enter" || e.key === " ") actions.activate(t);
    else if (e.key === "Delete" || e.key === "Backspace") actions.close(t);
    else if (e.key === "ContextMenu" || e.shiftKey && e.key === "F10") tabMenu(e.target.closest(".tab"), t);
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  plus.onclick = () => actions.pick();
  switcher.onclick = () => host.menu(switcher, [
    ...M.list.map((t) => ({ label: title(t), checked: t === M.active, run: () => actions.activate(t) })),
    { sep: true },
    { label: TEXT.newTab, icon: icon("plus", 15), run: () => actions.pick() },
    { label: TEXT.close, icon: icon("close", 15), run: () => actions.close(M.active) },
  ]);

  // Drag with the pointer (works with mouse, pen and touch): along the strip it reorders, on the right edge it splits.
  strip.addEventListener("pointerdown", (e) => {
    const node = e.target.closest(".tab");
    const t = tabOf(e.target);
    dragged = false;
    if (!t || e.button !== 0 || e.target.closest(".tab-x")) return;
    const startX = e.clientX, startY = e.clientY;
    let index = M.list.indexOf(t), side = false;
    const move = (ev) => {
      if (!dragged && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      if (!dragged) { dragged = true; node.classList.add("dragging"); node.setPointerCapture?.(ev.pointerId); }
      const box = pane.getBoundingClientRect(), row = bar.getBoundingClientRect();
      side = !narrow.matches && ev.clientY > row.bottom + 8 && ev.clientX > box.left + box.width * 0.65 && ev.clientX < box.right;
      drop.hidden = !side;
      drop.style.top = row.bottom - box.top + "px";
      if (side) return;
      const others = [...strip.children].filter((n) => n !== node);
      const at = others.findIndex((n) => { const r = n.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
      index = at < 0 ? others.length : at;
      strip.insertBefore(node, others[index] || null);
    };
    const end = (ev) => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
      removeEventListener("keydown", cancel, true);
      drop.hidden = true;
      if (!dragged) return;
      node.classList.remove("dragging");
      drawn = "";
      if (ev?.type === "pointerup") {
        if (side) actions.openSide(t);
        else M.move(t, index);
      }
      render();
      setTimeout(() => { dragged = false; });
    };
    const cancel = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); end(); } };
    addEventListener("pointermove", move); addEventListener("pointerup", end); addEventListener("pointercancel", end);
    addEventListener("keydown", cancel, true);
  });

  function render() {
    bar.hidden = M.list.length < 2;
    pane.classList.toggle("has-tabs", !bar.hidden);
    if (!bar.hidden) renderStrip(); else drawn = "";
    const split = !!M.peer;
    pane.dataset.split = split ? M.side : "";
    divider.hidden = peerBox.hidden = !split;
    divider.setAttribute("aria-label", TEXT.resize);
    void renderPeer();
    save();
    announce(M.active?.id ?? null, split ? M.side : null);
  }

  return {
    model: M,
    render,
    narrow: () => narrow.matches,
    /** The second pane as an editor an agent's edit can be played in, or null. */
    peerEditor: () => (M.peer && view && !peerEditorHost.hidden && column.dataset.mode === "source" && shown && JSON.parse(shown)[0] === M.peer.id
      ? { editor: view, noteId: M.peer.id } : null),
    /** The notes are about to get new ids (another vault, a reload): write the tabs, forget them and stop saving.
     *  Returns what `loadVault` needs to bring the same ones back. */
    leaveVault() {
      writeNow();
      const kept = { vault, data: snapshot() };
      vault = null; M.reset(); render();
      return kept;
    },
    /** Read the saved tabs of `key`; returns the tab to open, or null. From now on changes are saved. */
    loadVault(key, idOf, data = read()[key]) {
      const active = M.restore(data, idOf);
      setRatio(data?.r);
      vault = key;
      return active;
    },
    save: writeNow,
  };
}
