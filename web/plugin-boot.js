// Runs inside the sandboxed plugin frame. Builds the plugin-facing API on top of postMessage.
const __id = self.__PID || location.pathname.split("/")[1]; let __n = 0; const __p = new Map(); const __h = new Map(); const __ev = new Map(); let __settings = {};
const __call = (m, a) => new Promise((res, rej) => { const i = ++__n; __p.set(i, { res, rej }); parent.postMessage({ __plugin: __id, i, m, a }, "*"); });
addEventListener("message", (e) => {
  if (e.source !== parent) return; // only the app, never a sibling frame
  const d = e.data; if (!d || d.__host !== __id) return;
  if (d.r) { const p = __p.get(d.r); if (!p) return; __p.delete(d.r); d.err ? p.rej(new Error(d.err)) : p.res(d.v); }
  else if (d.cmd) { const f = __h.get(d.cmd); if (f) Promise.resolve(f(d.args)).catch((x) => __call("log", ["command error:", String(x)])); }
  else if (d.render) { const f = __h.get("sec:" + d.render); if (f) Promise.resolve(f()).then((html) => __call("ui.sectionHtml", [d.render, String(html ?? "")])); }
  else if (d.sourceRun) { const f = __h.get("src:" + d.sourceRun); if (f) Promise.resolve(f(d.itemId)).catch((x) => __call("log", ["source error:", String(x)])); }
  else if (d.event) { (__ev.get(d.event) || []).forEach((f) => { try { f(d.payload); } catch (x) {} }); }
  else if (d.settings) { __settings = d.settings; (__ev.get("settings") || []).forEach((f) => f(__settings)); }
});
const notes = { list: () => __call("notes.list"), search: (q) => __call("notes.search", [q]), read: (id) => __call("notes.read", [id]), create: (o) => __call("notes.create", [o]), append: (id, t) => __call("notes.append", [id, t]), update: (id, b) => __call("notes.update", [id, b]), move: (id, f) => __call("notes.move", [id, f]), trash: (id) => __call("notes.trash", [id]), setTags: (id, t) => __call("notes.setTags", [id, t]) };
const ui = {
  addCommand: ({ id, title, run }) => { __h.set(id, run); return __call("ui.addCommand", [{ id, title }]); },
  addSidebarSection: ({ id, title, render }) => { __h.set("sec:" + id, render); return __call("ui.addSidebarSection", [{ id, title }]); },
  addPaletteSource: ({ id, title, prefix = "", items = [], onSelect }) => { if (onSelect) __h.set("src:" + id, onSelect); return __call("ui.addPaletteSource", [{ id, title, prefix, items }]); },
  updatePaletteSource: (id, items) => __call("ui.updatePaletteSource", [id, items]),
  toast: (m) => __call("ui.toast", [String(m)]), confirm: (m) => __call("ui.confirm", [String(m)]),
};
const storage = { get: (k) => __call("storage.get", [k]), set: (k, v) => __call("storage.set", [k, v]), delete: (k) => __call("storage.delete", [k]) };
const settings = { get: () => __call("settings.get").then((s) => (__settings = s)), onChange: (f) => { (__ev.get("settings") || __ev.set("settings", []).get("settings")).push(f); } };
const events = { on: (n, f) => { (__ev.get(n) || __ev.set(n, []).get(n)).push(f); __call("events.on", [n]); return () => { const a = __ev.get(n) || []; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); }; } };
const net = { fetch: (u, o) => __call("net.fetch", [u, o || {}]) };
const log = (...a) => __call("log", a);
window.onerror = (m) => { __call("log", ["error:", String(m)]); };
