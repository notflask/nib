// Plugin host (JS side). Plugins run in sandboxed iframes (no same-origin, no Tauri access)
// and reach the app only through the postMessage bridge below. Every call is checked against
// the permissions the user granted; the Rust side re-checks storage, files and network.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const API_VERSION = 1;
const NEED = {
  "notes.list": "notes.read", "notes.search": "notes.read", "notes.read": "notes.read",
  "notes.create": "notes.write", "notes.append": "notes.write", "notes.update": "notes.write", "notes.move": "notes.write", "notes.trash": "notes.write", "notes.setTags": "notes.write",
  "ui.addCommand": "ui", "ui.addSidebarSection": "ui", "ui.sectionHtml": "ui", "ui.toast": "ui", "ui.confirm": "ui",
  "storage.get": "storage", "storage.set": "storage", "storage.delete": "storage",
  "net.fetch": "network",
  "settings.get": null, "events.on": null, "events.off": null, "log": null,
};

const P = { list: [], runtimes: new Map(), commands: new Map(), sections: new Map(), procs: new Set(), host: null, logs: new Map(), subs: new Set() };
export const plugins = () => P.list;
export const pluginCommands = () => [...P.commands.values()];
export const pluginSections = () => [...P.sections.values()];
export const pluginLog = (id) => P.logs.get(id) || [];
export const onPluginsChanged = (fn) => { P.subs.add(fn); return () => P.subs.delete(fn); };
const changed = () => P.subs.forEach((f) => f());

function log(id, ...a) {
  const l = P.logs.get(id) || [];
  l.push({ at: Date.now(), text: a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") });
  if (l.length > 200) l.shift();
  P.logs.set(id, l);
}

// Script run inside the iframe: builds the plugin-facing API on top of postMessage.
const BOOT = (id) => `
const __id = ${JSON.stringify(id)}; let __n = 0; const __p = new Map(); const __h = new Map(); const __ev = new Map(); let __settings = {};
const __call = (m, a) => new Promise((res, rej) => { const i = ++__n; __p.set(i, { res, rej }); parent.postMessage({ __plugin: __id, i, m, a }, "*"); });
addEventListener("message", (e) => {
  const d = e.data; if (!d || d.__host !== __id) return;
  if (d.r) { const p = __p.get(d.r); if (!p) return; __p.delete(d.r); d.err ? p.rej(new Error(d.err)) : p.res(d.v); }
  else if (d.cmd) { const f = __h.get(d.cmd); if (f) Promise.resolve(f(d.args)).catch((x) => __call("log", ["command error:", String(x)])); }
  else if (d.render) { const f = __h.get("sec:" + d.render); if (f) Promise.resolve(f()).then((html) => __call("ui.sectionHtml", [d.render, String(html ?? "")])); }
  else if (d.event) { (__ev.get(d.event) || []).forEach((f) => { try { f(d.payload); } catch (x) {} }); }
  else if (d.settings) { __settings = d.settings; (__ev.get("settings") || []).forEach((f) => f(__settings)); }
});
const notes = { list: () => __call("notes.list"), search: (q) => __call("notes.search", [q]), read: (id) => __call("notes.read", [id]), create: (o) => __call("notes.create", [o]), append: (id, t) => __call("notes.append", [id, t]), update: (id, b) => __call("notes.update", [id, b]), move: (id, f) => __call("notes.move", [id, f]), trash: (id) => __call("notes.trash", [id]), setTags: (id, t) => __call("notes.setTags", [id, t]) };
const ui = {
  addCommand: ({ id, title, run }) => { __h.set(id, run); return __call("ui.addCommand", [{ id, title }]); },
  addSidebarSection: ({ id, title, render }) => { __h.set("sec:" + id, render); return __call("ui.addSidebarSection", [{ id, title }]); },
  toast: (m) => __call("ui.toast", [String(m)]), confirm: (m) => __call("ui.confirm", [String(m)]),
};
const storage = { get: (k) => __call("storage.get", [k]), set: (k, v) => __call("storage.set", [k, v]), delete: (k) => __call("storage.delete", [k]) };
const settings = { get: () => __call("settings.get").then((s) => (__settings = s)), onChange: (f) => { (__ev.get("settings") || __ev.set("settings", []).get("settings")).push(f); } };
const events = { on: (n, f) => { (__ev.get(n) || __ev.set(n, []).get(n)).push(f); __call("events.on", [n]); return () => { const a = __ev.get(n) || []; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); }; } };
const net = { fetch: (u, o) => __call("net.fetch", [u, o || {}]) };
const log = (...a) => __call("log", a);
window.onerror = (m) => { __call("log", ["error:", String(m)]); };
`;

function bridgeFor(pl, rt) {
  const granted = new Set(pl.granted);
  const api = {
    "notes.list": () => P.host.listNotes(),
    "notes.search": ([q]) => P.host.searchNotes(String(q ?? "")),
    "notes.read": ([id]) => P.host.readNote(id),
    "notes.create": ([o]) => P.host.createNote(o || {}),
    "notes.append": ([id, t]) => P.host.appendNote(id, String(t)),
    "notes.update": ([id, b]) => P.host.updateNote(id, String(b)),
    "notes.move": ([id, f]) => P.host.moveNote(id, String(f)),
    "notes.trash": ([id]) => P.host.trashNote(id),
    "notes.setTags": ([id, t]) => P.host.setTags(id, (t || []).map(String)),
    "ui.addCommand": ([c]) => { P.commands.set(pl.id + ":" + c.id, { id: pl.id + ":" + c.id, plugin: pl.name, title: String(c.title), run: () => post(rt, { cmd: c.id }) }); changed(); },
    "ui.addSidebarSection": ([s]) => { P.sections.set(pl.id + ":" + s.id, { id: pl.id + ":" + s.id, plugin: pl.id, sid: s.id, title: String(s.title), html: "" }); post(rt, { render: s.id }); changed(); },
    "ui.sectionHtml": ([sid, html]) => { const s = P.sections.get(pl.id + ":" + sid); if (s) { s.html = html; changed(); } },
    "ui.toast": ([m]) => P.host.toast(String(m).slice(0, 300)),
    "ui.confirm": ([m]) => P.host.confirm(String(m).slice(0, 300)),
    "storage.get": ([k]) => invoke("plugins_storage_get", { id: pl.id, key: String(k) }),
    "storage.set": ([k, v]) => invoke("plugins_storage_set", { id: pl.id, key: String(k), value: v }),
    "storage.delete": ([k]) => invoke("plugins_storage_delete", { id: pl.id, key: String(k) }),
    "net.fetch": ([u, o]) => invoke("plugins_fetch", { id: pl.id, url: String(u), method: o.method || "GET", headers: o.headers || {}, body: o.body ?? null }),
    "settings.get": () => invoke("plugins_settings_get", { id: pl.id }),
    "events.on": ([n]) => { rt.events.add(String(n)); },
    "events.off": ([n]) => { rt.events.delete(String(n)); },
    "log": (a) => { log(pl.id, ...a); },
  };
  return { api, granted };
}

function post(rt, msg) { rt.frame?.contentWindow?.postMessage({ __host: rt.pl.id, ...msg }, "*"); }

async function handle(e) {
  const d = e.data;
  if (!d || typeof d.__plugin !== "string" || e.origin !== "null") return; // sandboxed frames have an opaque origin
  const rt = P.runtimes.get(d.__plugin);
  if (!rt || e.source !== rt.frame?.contentWindow) return; // only the plugin's own frame, only while enabled
  const { api, granted } = rt.bridge;
  const reply = (v, err) => post(rt, err ? { r: d.i, err: String(err.message || err) } : { r: d.i, v });
  const fn = api[d.m];
  if (!fn) return reply(null, new Error("unknown method " + d.m));
  const need = NEED[d.m];
  if (need && !granted.has(need)) return reply(null, new Error("permission denied: " + need));
  try { reply(await fn(Array.isArray(d.a) ? d.a : [])); } catch (x) { log(rt.pl.id, "error in", d.m, String(x)); reply(null, x); }
}

// Process plugins: the Rust side runs the program and checks permissions; requests that reach the app arrive here.
const PROC = {
  "notes.list": () => P.host.listNotes(),
  "notes.search": (p) => P.host.searchNotes(String(p.query ?? p.q ?? "")),
  "notes.read": (p) => P.host.readNote(p.id),
  "notes.create": (p) => P.host.createNote(p || {}),
  "notes.append": (p) => P.host.appendNote(p.id, String(p.text)),
  "notes.update": (p) => P.host.updateNote(p.id, String(p.body)),
  "notes.move": (p) => P.host.moveNote(p.id, String(p.folder)),
  "notes.trash": (p) => P.host.trashNote(p.id),
  "notes.setTags": (p) => P.host.setTags(p.id, (p.tags || []).map(String)),
  "storage.get": (p, id) => invoke("plugins_storage_get", { id, key: String(p.key) }),
  "storage.set": (p, id) => invoke("plugins_storage_set", { id, key: String(p.key), value: p.value }),
  "storage.delete": (p, id) => invoke("plugins_storage_delete", { id, key: String(p.key) }),
  "toast": (p) => P.host.toast(String(p.message ?? p.text ?? "").slice(0, 300)),
  "log": (p, id) => log(id, p.message ?? p.text ?? JSON.stringify(p)),
};
async function onProc(e) {
  const { id, method, params, requestId } = e.payload;
  const fn = PROC[method];
  const answer = (body) => requestId != null && invoke("plugins_proc_call", { id, method: "$response", params: { id: requestId, ...body } }).catch(() => {});
  if (!fn) return answer({ error: { code: -32601, message: "unknown method " + method } });
  try { answer({ result: (await fn(params || {}, id)) ?? null }); } catch (x) { log(id, "error in", method, String(x)); answer({ error: { code: -32000, message: String(x.message || x) } }); }
}
async function startProc(pl) {
  try {
    await invoke("plugins_proc_start", { id: pl.id });
    await invoke("plugins_proc_call", { id: pl.id, method: "initialize", params: { apiVersion: API_VERSION, settings: await invoke("plugins_settings_get", { id: pl.id }).catch(() => ({})) } });
  } catch (x) { log(pl.id, "cannot start:", String(x)); return; }
  P.procs.add(pl.id);
  for (const c of pl.contributes?.commands || []) P.commands.set(pl.id + ":" + c.id, { id: pl.id + ":" + c.id, plugin: pl.name, title: String(c.title), run: () => invoke("plugins_proc_call", { id: pl.id, method: "command", params: { id: c.id, args: {} } }).catch((x) => log(pl.id, "command failed:", String(x))) });
}

async function start(pl) {
  if (pl.exec?.length) return startProc(pl);
  if (!pl.main) return;
  let code;
  try { code = await invoke("plugins_read_file", { id: pl.id, path: pl.main }); } catch (e) { log(pl.id, "cannot load", pl.main, String(e)); return; }
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts"); // no allow-same-origin: opaque origin, no access to the app or Tauri
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "display:none";
  // Content Security Policy: the frame cannot load anything or talk to the network by itself.
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'";
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><script>${BOOT(pl.id).replace(/<\/script/gi, "<\\/script")}<\/script><script>${code.replace(/<\/script/gi, "<\\/script")}<\/script>`;
  const rt = { pl, frame, events: new Set() };
  rt.bridge = bridgeFor(pl, rt);
  P.runtimes.set(pl.id, rt);
  document.body.appendChild(frame);
  frame.addEventListener("load", async () => {
    post(rt, { settings: await invoke("plugins_settings_get", { id: pl.id }).catch(() => ({})) });
    emitTo(rt, "app-ready", null);
  });
}

function stop(id) {
  if (P.procs.delete(id)) invoke("plugins_proc_stop", { id }).catch(() => {});
  const rt = P.runtimes.get(id);
  if (rt) { rt.frame.remove(); P.runtimes.delete(id); }
  for (const m of [P.commands, P.sections]) for (const k of [...m.keys()]) if (k.startsWith(id + ":")) m.delete(k);
  changed();
}

function emitTo(rt, name, payload) { if (name === "app-ready" || rt.events.has(name)) post(rt, { event: name, payload }); }
export function emit(name, payload) { for (const rt of P.runtimes.values()) emitTo(rt, name, payload); }

let reloading = Promise.resolve();
export function reload() { return (reloading = reloading.catch(() => {}).then(doReload)); }
async function doReload() {
  for (const id of [...P.runtimes.keys(), ...P.procs]) stop(id);
  try { P.list = await invoke("plugins_list"); } catch { P.list = []; }
  for (const pl of P.list) {
    if (pl.error || !pl.enabled || pl.needsApproval) continue;
    if (pl.apiVersion !== API_VERSION) { log(pl.id, `needs API ${pl.apiVersion}, app has ${API_VERSION}`); continue; }
    await start(pl);
  }
  changed();
}

export async function setState(id, enabled, granted) {
  await invoke("plugins_set_state", { id, enabled, granted });
  await reload();
}

/** host: object with listNotes, searchNotes, readNote, createNote, appendNote, updateNote, moveNote, trashNote, setTags, toast, confirm */
export async function initPlugins(host) {
  P.host = host;
  window.addEventListener("message", handle);
  try {
    await listen("plugin-proc", onProc);
    await listen("plugin-log", (e) => log(e.payload.id, e.payload.line));
  } catch { /* outside Tauri */ }
  await reload();
}

export async function refreshSection(fullId) {
  const s = P.sections.get(fullId); const rt = s && P.runtimes.get(s.plugin);
  if (rt) post(rt, { render: s.sid });
}
export async function pluginsDir() { return invoke("plugins_dir"); }
export async function scaffold(id, name) { const d = await invoke("plugins_scaffold", { id, name }); await reload(); return d; }
