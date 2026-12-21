// What the user can do with tabs. Every change of the shown note goes through main.js `openNote`,
// which saves the current one first; only background tabs (never edited) change without it.
import { createTabs, connectPanes, TEXT } from "./tabs.js";

/** `app`: openNote(id, opts), editor(), current(), byId, notes(), pane, host (for tabs.js), pickNote(placeholder, exclude, run), toast(text). */
export function createTabActions(app) {
  let M, ui;
  const alive = (t) => { const n = app.byId(t.id); return !!n && (!n.trashed || t.trashed); };
  const go = (t, more = {}) => app.openNote(t.id, { tab: t, push: false, ...more });

  const actions = {
    activate(t, point = null) { return t === M.active || !M.list.includes(t) ? null : go(t, { point }); },

    /** Open `id` (a row or a link) in a tab of its own; if it is open already, go there. */
    open: (id, opts = {}) => (id === app.current() ? null : app.openNote(id, { ...opts, newTab: true })),

    async close(t = M.active) {
      if (!t || M.list.length < 2) return;
      if (t === M.active) {
        const next = M.neighbour(t);
        await go(next);                      // saves what was typed; stays put if that fails
        if (M.active === t) return;
      }
      M.close(t);
      ui.render();
    },

    async closeOthers(keep) {
      await actions.activate(keep);
      if (M.active !== keep) return;
      for (const t of M.list.filter((x) => x !== keep)) M.close(t);
      ui.render();
    },

    reopen() {
      const t = M.takeClosed(alive);
      if (!t) return;
      return M.find(t.id) ? go(M.find(t.id)) : go(t);
    },

    step(delta) { const t = M.step(delta); return t && go(t); },

    pick() { app.pickNote(TEXT.newTab, app.current(), (id) => actions.open(id)); },

    /** Show a tab or a note on the right, next to what is shown now, and edit it there. */
    async openSide(what) {
      if (ui.narrow()) return;
      const t = typeof what === "number" ? M.find(what) : what;
      const id = t ? t.id : what;
      if (id == null || app.current() == null) return;
      if (id === app.current()) {
        // the shown note goes right; another tab takes its place on the left
        const other = M.peer || M.neighbour(M.active);
        if (!other) return app.toast(TEXT.needTwo);
        M.peer = other; M.side = "right";
        return ui.render();
      }
      if (t && t === M.peer && M.side === "right") return go(t);
      return app.openNote(id, { tab: t || null, split: true, push: !t });
    },

    pickSide() { app.pickNote(TEXT.sideNote, app.current(), (id) => actions.openSide(id)); },

    unsplit() { M.unsplit(); ui.render(); },

    toggleSide() {
      if (ui.narrow()) return;
      if (M.peer) return actions.unsplit();
      const other = M.neighbour(M.active);
      if (!other) return actions.pickSide();
      M.peer = other; M.side = "left";
      ui.render();
    },

    otherPane() { return M.peer && !ui.narrow() ? go(M.peer) : null; },
  };

  ui = createTabs({ pane: app.pane, host: app.host, actions });
  M = ui.model;

  connectPanes({
    open: (id, { fragment = "" } = {}) => app.openNote(id, { fragment }),
    openInNewTab: (id) => actions.open(id),
    openToSide: (id = app.current()) => (app.current() == null ? app.openNote(id) : actions.openSide(id)),
    next: () => actions.step(1), previous: () => actions.step(-1),
    close: () => actions.close(), reopen: actions.reopen, pick: actions.pick,
    editor: app.editor, noteId: app.current,
  });

  return {
    ...actions,
    ui, model: M,
    render: () => ui.render(),

    /** The shown note was trashed or removed and there are other tabs: go to the neighbour and close its tab. */
    leaveGone() {
      const t = M.active;
      if (!t || t.id == null || M.list.length < 2 || alive(t)) return null;
      return actions.close(t);
    },

    /** After the note list changed: keep keys current, close background tabs whose note is gone. */
    reconcile() {
      if (!M.list.some((t) => app.byId(t.id))) return;   // the list belongs to another vault
      for (const t of M.list) {
        const n = app.byId(t.id);
        if (!n) continue;
        t.key = [n.folder, n.title];
        if (!n.trashed) t.trashed = false;
      }
      M.reconcile((t) => !alive(t));
      ui.render();
    },

    /** Restore the tabs of vault `key`; returns the tab that was active, or null. */
    load(key, data) {
      return ui.loadVault(key, ([folder, title]) => app.notes().find((n) => !n.trashed && n.folder === folder && n.title === title)?.id ?? null, data);
    },
  };
}
