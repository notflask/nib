// Everything the Vim layer needs from the app, injected by main.js. A missing entry falls back to the nearest
// thing Nib can do with one editor, so tabs and panes can be connected later.
const host = {};
export const setVimActions = (actions) => Object.assign(host, actions);
export const has = (name) => typeof host[name] === "function";
export const call = (name, ...args) => host[name]?.(...args);

const byName = (name) => {
  const q = name.trim().toLowerCase();
  const all = call("notes") || [];
  return all.find((n) => n.title.toLowerCase() === q) || all.find((n) => n.title.toLowerCase().startsWith(q)) || all.find((n) => n.title.toLowerCase().includes(q)) || null;
};

export const actions = {
  notes: () => call("notes") || [],
  commands: () => call("commands") || [],
  currentNote: () => call("currentNote"),
  /** `:e name`: the best matching note, else the link rules (which create it). */
  async openName(name, how = "openNote") {
    const n = byName(name);
    const open = has(how) ? how : "openNote";
    if (n) return call(open, n.id);
    return call("openWiki", name.trim());
  },
  openId: (id) => call("openNote", id),
  openWiki: (target) => call("openWiki", target),
  openUrl: (url) => call("openUrl", url),
  newNote: () => call("newNote"),
  save: () => call("save"),
  search: (query) => call("search", query),
  run: (id) => call("run", id),
  nextTab: (n = 1) => (has("nextTab") ? call("nextTab", n) : call("stepNote", n)),
  prevTab: (n = 1) => (has("prevTab") ? call("prevTab", n) : call("stepNote", -n)),
  goTab: (n) => (has("goTab") ? call("goTab", n) : call("stepNote", 1)),
  closeTab: () => (has("closeTab") ? call("closeTab") : call("leaveEditor")),
  newTab: (name) => (name ? actions.openName(name, "openInNewTab") : has("newTab") ? call("newTab") : call("newNote")),
  split: (name) => {
    if (name) return actions.openName(name, "openInSplit");
    return call("splitRight");
  },
  focusPane: (dir) => (has("focusPane") ? call("focusPane", dir) : call("focusZone", dir)),
};
