// Note tabs and the side-by-side pane as plain data (no DOM, tested by scripts/tabs-test.mjs).
//
// The one rule that keeps text safe: a note is in at most one tab, and only the active tab is editable.
// The second pane (`peer`) is another tab, shown read-only until it becomes the active one.
//
// tab = { id, history, fragments, hpos, state, scroll, trashed (opened from the Trash), key: [folder, title] }

const KEEP_CLOSED = 20;

export const newTab = (id = null) => ({ id, history: [], fragments: [], hpos: -1, state: null, scroll: null, trashed: false, key: null });

export function createModel() {
  const M = {
    list: [], active: null, peer: null,
    side: "left",   // which side the active tab is on while there is a peer
    closed: [],     // { tab, index }

    find: (id) => (id == null ? null : M.list.find((t) => t.id === id) || null),
    /** True when `id` is open in a tab other than the active one. */
    elsewhere: (id) => { const t = M.find(id); return !!t && t !== M.active; },

    /**
     * Make `id` the active note. `tab`: a particular tab (also a closed one coming back), `fresh`: in a new tab,
     * `split`: on the right, keeping the current note on the left. Without them the active tab takes the note,
     * unless it is already open somewhere: then that tab wins. Returns { tab, switched, replaced }.
     */
    enter(id, { tab = null, fresh = false, split = false } = {}) {
      const out = M.active;
      let target = tab && M.list.includes(tab) ? tab : M.find(id);
      let replaced = false;
      if (!target) {
        const empty = out && out.id == null;
        if (tab) {   // reopened
          target = tab; target.id = id;
          M.list.splice(Math.min(tab.index ?? M.list.length, M.list.length), 0, target);
        } else if (out && (empty || !(fresh || split))) {
          target = out; replaced = out.id !== id;
          if (replaced) { out.id = id; out.state = null; out.scroll = null; }
        } else {
          target = newTab(id);
          M.list.splice(out ? M.list.indexOf(out) + 1 : M.list.length, 0, target);
        }
      }
      if (target === out) return { tab: target, switched: false, replaced };
      if (split && out && out.id != null) { M.peer = out; M.side = "right"; }
      else if (target === M.peer) { M.peer = out; M.side = M.side === "left" ? "right" : "left"; }
      M.active = target;
      if (out && out.id == null) M.drop(out);
      if (M.peer === M.active || (M.peer && M.peer.id == null)) M.peer = null;
      return { tab: target, switched: true, replaced };
    },

    /** The tab to go to when `tab` closes. */
    neighbour(tab) {
      if (tab === M.active && M.peer) return M.peer;
      const i = M.list.indexOf(tab);
      return M.list[i + 1] || M.list[i - 1] || null;
    },

    /** Next or previous tab of the active one, wrapping around. */
    step(delta) {
      if (M.list.length < 2) return null;
      const i = M.list.indexOf(M.active);
      return M.list[(i + delta + M.list.length) % M.list.length];
    },

    drop(tab) {
      const i = M.list.indexOf(tab);
      if (i < 0) return -1;
      M.list.splice(i, 1);
      if (M.peer === tab) M.peer = null;
      return i;
    },

    /** Close a tab that is not the active one (switch away first). */
    close(tab) {
      if (tab === M.active) return false;
      const index = M.drop(tab);
      if (index < 0) return false;
      if (tab.id != null) {
        tab.index = index;
        M.closed.push(tab);
        if (M.closed.length > KEEP_CLOSED) M.closed.shift();
      }
      return true;
    },

    /** The most recently closed tab whose note can still be opened. */
    takeClosed(alive) {
      while (M.closed.length) {
        const t = M.closed.pop();
        if (alive(t)) return t;
      }
      return null;
    },

    move(tab, index) {
      const i = M.list.indexOf(tab);
      if (i < 0) return;
      M.list.splice(i, 1);
      M.list.splice(Math.max(0, Math.min(index, M.list.length)), 0, tab);
    },

    /** No note is shown in the active tab any more. */
    empty() {
      if (!M.active) return;
      M.active.id = null; M.active.state = null; M.active.scroll = null; M.active.key = null;
      M.active.history = []; M.active.fragments = []; M.active.hpos = -1;
      M.peer = null;
    },

    /** Close background tabs whose note is gone. Returns true if anything changed. */
    reconcile(isGone) {
      const gone = M.list.filter((t) => t !== M.active && t.id != null && isGone(t));
      for (const t of gone) M.close(t);
      return gone.length > 0;
    },

    unsplit() { M.peer = null; },

    reset() { M.list = []; M.active = null; M.peer = null; M.side = "left"; M.closed = []; },

    /** What survives a restart: notes by folder and title (ids change every run). */
    serialize() {
      const tabs = M.list.filter((t) => t.id != null && t.key);
      return { t: tabs.map((t) => t.key), a: tabs.indexOf(M.active), p: tabs.indexOf(M.peer), s: M.side };
    },

    /** Rebuild from `serialize()`; `idOf([folder, title])` returns an id or null. Returns the tab to open, or null. */
    restore(data, idOf) {
      M.reset();
      if (!data || !Array.isArray(data.t)) return null;
      const made = data.t.map((key) => {
        const id = Array.isArray(key) ? idOf(key) : null;
        if (id == null || M.find(id)) return null;
        const t = newTab(id); t.key = key;
        M.list.push(t);
        return t;
      });
      M.side = data.s === "right" ? "right" : "left";
      const active = made[data.a] || M.list[0] || null;
      M.peer = made[data.p] && made[data.p] !== active ? made[data.p] : null;
      return active;
    },
  };
  return M;
}
