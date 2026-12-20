// Note views: an extension can replace the editor/preview of matching notes with its own surface (Kanban board …).
// The host owns the container, the toolbar button and the per-note on/off choice; the extension only draws inside it.
import { icon } from "./icons.js";
import { noteViews, toolbarButtons } from "./extensions.js";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("ext-host", {
  show: f("Show {0}"),
  hide: "Back to the note",
});

/** Smallest single change that turns `a` into `b` (keeps caret and undo steps small). */
export function diffChange(a, b) {
  let s = 0;
  const max = Math.min(a.length, b.length);
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  let e = 0;
  while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

export function createExtHost({ pane, scroller, button, getEditor, getMeta, getNoteId }) {
  const box = document.createElement("div");
  box.className = "ext-view";
  box.hidden = true;
  scroller.after(box);
  const off = new Map();            // note id -> true when the user went back to the plain note
  let current = null;               // { view, noteId, ctx }
  let lastBody = "";

  const body = () => getEditor().getDoc();
  const matching = () => {
    const meta = getMeta();
    if (!meta) return [];
    const b = body();
    return noteViews().filter((v) => { try { return v.match(meta, b); } catch { return false; } });
  };

  function unmount() {
    if (!current) return;
    try { current.view.unmount?.(); } catch (e) { console.error(e); }
    box.replaceChildren();
    box.hidden = true;
    scroller.hidden = false;
    pane.dataset.extView = "";
    current = null;
  }

  function mount(view) {
    const ed = getEditor();
    const noteId = getNoteId();
    const ctx = {
      noteId,
      getBody: () => body(),
      /** Set the whole Markdown through one minimal transaction (autosave + undo). */
      setBody(text) {
        const cur = ed.getDoc();
        if (cur === text) return;
        const c = diffChange(cur, text);
        lastBody = text; // before the dispatch: the editor's change listener runs synchronously and must see our own edit
        ed.replaceRange(c.from, c.to, c.insert);
      },
      undo: () => ed.undo?.(),
      redo: () => ed.redo?.(),
      close: () => { off.set(noteId, true); refresh(); },
    };
    scroller.hidden = true;
    box.hidden = false;
    pane.dataset.extView = view.id;
    box.replaceChildren();
    current = { view, noteId, ctx };
    lastBody = body();
    view.mount(box, ctx);
  }

  function renderButton(list) {
    const v = current?.view || list[0];
    button.hidden = !v;
    if (!v) return;
    button.innerHTML = icon(v.icon || "board", 16);
    const label = current ? TEXT.hide : TEXT.show(v.title);
    button.title = label; button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(!!current));
  }

  function refresh() {
    const noteId = getNoteId();
    const list = noteId == null ? [] : matching();
    const want = list[0] && !off.get(noteId) ? list[0] : null;
    if (current && (!want || want.id !== current.view.id || current.noteId !== noteId)) unmount();
    if (want && !current) mount(want);
    renderButton(list);
    syncButtons();
  }

  function toggle(id) {
    const noteId = getNoteId();
    if (noteId == null) return;
    const list = matching().filter((v) => !id || v.id === id || v.id.endsWith(":" + id));
    if (!list.length) return;
    if (current) off.set(noteId, true); else off.delete(noteId);
    refresh();
  }

  button.addEventListener("click", () => toggle());

  // Toolbar buttons contributed by extensions (e.g. "Present note"), kept in step with the registry.
  const placed = new Map();
  function syncButtons() {
    const list = toolbarButtons();
    for (const [b, node] of placed) if (!list.includes(b)) { node.remove(); placed.delete(b); }
    for (const b of list) {
      let node = placed.get(b);
      if (!node) {
        node = document.createElement("button");
        node.className = "icon-btn"; node.type = "button"; node.dataset.extBtn = b.id;
        node.innerHTML = icon(b.icon || "puzzle", 16);
        node.title = b.title; node.setAttribute("aria-label", b.title);
        node.addEventListener("click", () => b.run());
        button.before(node);
        placed.set(b, node);
      }
      node.disabled = getNoteId() == null || (b.when ? !b.when() : false);
    }
  }

  return {
    refresh,
    toggle,
    active: () => current?.view.id || null,
    /** The editor text changed: tell the open view unless it caused the change itself. */
    bodyChanged() {
      if (!current) { if (noteViews().length) refresh(); return; }
      const b = body();
      if (b === lastBody) return;
      lastBody = b;
      if (!matching().some((v) => v.id === current.view.id)) { refresh(); return; }
      current.view.update?.(b);
    },
    leave() { if (current) { off.set(getNoteId(), true); refresh(); } },
  };
}
