// The web version's replacement for the Rust backend: answers the same `invoke(command, args)` calls the desktop
// frontend makes, using the in-browser vault (vault.js), the Nib account (account.js) and Google Drive (sync.js).
import * as core from "./vault-core.js";
import { Vault } from "./vault.js";
import { IdbStore, meta, wipeAll, setFence, fenceHolds, rescues } from "./store.js";
import { TabOwner } from "./tabs.js";
import { i18nObject } from "../js/i18n.js";
import * as acct from "./account.js";
import { LocalFiles, Drive, GoogleAuth, runCycle, conflictName, CONFIG, PROPERTIES, SMART } from "./sync.js";
import { emit } from "./tauri-event.js";
import * as exporter from "./export.js";
import * as annotations from "./annotations.js";
import * as pw from "./plugins-web.js";
import { readConflict, applyConflict, pendingChanges } from "./conflicts.js";
import * as replace from "./replace-web.js";

const SESSION = "nib.session.v1";
export const session = {
  get() { try { return JSON.parse(localStorage.getItem(SESSION) || "null"); } catch { return null; } },
  set(v) { localStorage.setItem(SESSION, JSON.stringify(v)); },
  clear() { localStorage.removeItem(SESSION); },
};

const B = {
  vault: null,            // the open Vault
  names: [],              // vaults kept on this device
  driveNames: [],         // vault folders seen on Drive (may not be here yet)
  google: null,           // { clientId, clientSecret, refreshToken, email, name } or null
  auth: null,
  status: { state: "off", lastSync: null, lastError: "", uploaded: 0, downloaded: 0, conflicts: 0, deleted: 0, warning: "" },
  base: {},
  syncing: false, again: false, timer: null, started: false,
  interval: 60,
  tab: null,              // this tab's claim on the open vault (tabs.js)
  readOnly: false,        // another tab has it
  releasing: false, stopSync: false, running: null,
  app: null,              // the editor side: { save, capture, setReadOnly, reload }
};

export const TEXT = i18nObject("tabs", {
  refused: "Read-only: this vault is in use in another tab.",
  moved: "This vault moved to another tab.",
  busy: "Another tab is using this vault. Close it first.",
});
const listeners = new Set();
/** `f({ readOnly, blocked?, kept? })` after every change of ownership, refused write or rescued text. */
export const onTabState = (f) => { listeners.add(f); f({ readOnly: B.readOnly, kept: B.kept }); B.kept = 0; return () => listeners.delete(f); };
const announce = (more = {}) => { B.app?.setReadOnly(B.readOnly); for (const f of listeners) f({ readOnly: B.readOnly, ...more }); };
export const setApp = (app) => { B.app = app; app.setReadOnly(B.readOnly); };
export const isReadOnly = () => B.readOnly;

const fail = (m) => { throw new Error(m); };
const NOT_ON_WEB = "This is not available in the web version.";

// ───────────────────────────── start-up (called by the login flow) ─────────────────────────────

export async function loadState() {
  B.names = (await meta.get("vaults")) || [];
  B.google = (await meta.get("google")) || null;
  B.interval = (await meta.get("interval")) || 60;
  B.auth = B.google ? new GoogleAuth(B.google) : null;
  return { signedIn: !!session.get(), names: B.names, google: B.google };
}

export async function setGoogle(g) {
  B.google = g;
  B.auth = g ? new GoogleAuth(g) : null;
  await (g ? meta.set("google", g) : meta.del("google"));
}

export async function driveVaults() {
  if (!B.auth) return [];
  B.driveNames = await Drive.vaults(B.auth);
  return B.driveNames;
}

/** Opens a vault: for writing when no other tab has it, read-only otherwise. */
export async function openVault(name, { rescue = true } = {}) {
  B.names = (await meta.get("vaults")) || [];   // another tab may have added some
  if (!B.names.includes(name)) { B.names.push(name); await meta.set("vaults", B.names); }
  await meta.set("active", name);
  if (B.tab?.vault !== name) { B.tab?.close(); B.tab = new TabOwner(name, { release, lost, rescue: importRescued }); }
  const tab = B.tab;
  const owned = await tab.claim();
  const store = new IdbStore(name);
  // the fence goes up before the files are read: whoever had the vault cannot change them after that
  if (owned) await setFence(name, tab.id);
  store.fence = owned ? tab.id : null;
  const email = B.google?.email || "";
  // read the sync state before the files, so it is never newer than they are; then swap both at once
  const base = (await meta.get(`base\0${name}\0${email}`)) || {};
  const vault = await Vault.open(name, store);
  B.vault = vault;
  B.base = base;
  B.readOnly = !owned;
  store.onStale = () => { if (B.vault === vault) lost(); };
  // what a read-only tab was started with (share, "open with") goes to the owner
  if (!owned) vault.elsewhere = async (title, text) => { await rescues.add(name, [{ path: `${title}.md`, text }]); tab.post("rescue"); };
  if (owned && rescue) await importRescued();
  return vault;
}

/** The "Use here" button. False when the other tab could not save and keeps the vault. */
export async function useHere() {
  if (!(await B.tab.claim(true))) return false;
  await openVault(B.tab.vault, { rescue: false });
  await B.app?.reload();   // show what is stored now before anything can be typed
  B.status = { ...B.status, lastSync: null };
  announce();
  await importRescued();
  syncNow();
  return true;
}

/** Another tab asks for the vault: everything typed gets stored, sync stops, this tab turns read-only. */
async function release() {
  const vault = B.vault;
  if (!(await fenceHolds(vault.name, B.tab.id))) { lost(); return true; }
  B.releasing = true;
  try {
    if (B.running) {
      await Promise.race([B.running, new Promise((r) => setTimeout(r, 4000))]);
      B.stopSync = true;   // a slow sync is cut short, the next owner runs it again
      await B.running;
    }
    for (let i = 0; i < 3 && B.app && !(await B.app.save()); i++);
    if (B.app && !(await B.app.save())) return false;
    B.readOnly = true;   // in the same turn as the last save: nothing can be typed in between
    B.app?.setReadOnly(true);
    try { await vault.flush(); } catch { B.readOnly = false; announce(); return false; }
    if (B.readOnly) vault.store.fence = null;
    announce();
    return true;
  } finally {
    B.releasing = false;
  }
}

/** The vault was taken while this tab was frozen or stuck. It must not write; what it had not saved is set aside. */
function lost() {
  const vault = B.vault;
  if (!vault || B.readOnly) return;
  const pending = B.app?.capture();   // while the editor still takes what open drawings hand over
  B.readOnly = true;
  B.stopSync = true;
  vault.store.fence = null;
  B.tab.drop();
  const files = new Map();
  for (const p of vault.unsaved) if (vault.files.has(p) && p.endsWith(".md") && !p.startsWith(".")) files.set(p, vault.files.get(p).text);
  const n = pending && vault.notes.find((x) => !x.trashed && x.path === pending.path);
  if (n) files.set(n.path, core.serialize(n.front, pending.text));
  announce();
  if (files.size && session.get()) rescues.add(vault.name, [...files].map(([path, text]) => ({ path, text }))).then(() => B.tab.post("rescue")).catch((e) => console.error("[rescue]", e));
}

let rescuing = Promise.resolve();
/** The owner stores what other tabs set aside: at its path if that is free, else as a conflict copy next to it. */
function importRescued() {
  return (rescuing = rescuing.then(async () => {
    const vault = B.vault;
    if (!vault || B.readOnly) return;
    let kept = 0;
    for (const { key, files } of await rescues.list(vault.name)) {
      for (const { path, text } of files) {
        if (vault.readText(path) === text || (text && [...vault.files.values()].some((r) => r.text === text))) continue;
        const to = vault.taken(path) ? conflictName(path, Date.now(), (p) => vault.taken(p)) : path;
        vault.writeText(to, text);
        vault.notes.push(vault.makeNote(to));
        kept++;
      }
      await vault.flush();
      await rescues.done(key);
    }
    if (!listeners.size) B.kept = kept;   // told once the interface is up
    if (kept) { emit("vault-changed", null); announce({ kept }); syncSoon(1500); }
  }).catch((e) => console.error("[rescue]", e)));
}

/** A tab coming back to the foreground: an owner checks it still is one, a reader shows the latest state. */
export async function wake() {
  const vault = B.vault;
  if (!vault) return;
  if (!B.readOnly) { if (!(await fenceHolds(vault.name, B.tab.id))) lost(); else await importRescued(); return; }
  const sig = (v) => [...v.files].map(([p, r]) => p + r.mtime).sort().join() + v.bins.size;
  const store = new IdbStore(vault.name);
  store.fence = null;
  const fresh = await Vault.open(vault.name, store);
  if (B.vault !== vault || !B.readOnly || sig(fresh) === sig(vault)) return;
  fresh.elsewhere = vault.elsewhere;
  B.vault = fresh;
  await B.app?.reload();
}

export const currentVault = () => B.vault;
export const flushVault = () => B.vault?.flush();
export const activeVaultName = async () => { const a = await meta.get("active"); return B.names.includes(a) ? a : B.names[0] || null; };

export async function signOutEverywhere() {
  const s = session.get();
  if (s?.token) await acct.signOut(s.token);
  session.clear();
  clearInterval(B.timer);
  B.started = false;
  await wipeAll();
  localStorage.clear();
}

// ───────────────────────────── sync ─────────────────────────────

const syncOn = () => !!B.google && !!B.vault;

export async function syncNow() {
  if (!syncOn() || B.readOnly || B.releasing) return;
  if (B.syncing) { B.again = true; return B.running; }
  return (B.running = cycle().finally(() => { B.running = null; }));
}

async function cycle() {
  B.syncing = true;
  B.stopSync = false;
  B.status = { ...B.status, state: "syncing", lastError: "" };
  // the user may switch vaults or accounts while this pass runs: it stays with what it started with
  const vault = B.vault, base = B.base, auth = B.auth, email = B.google.email || "", token = B.tab.id;
  const guard = async () => { if (B.stopSync || !(await fenceHolds(vault.name, token))) throw new Error(TEXT.moved); };
  try {
    const drive = await new Drive(auth, guard).open(vault.name);
    const rep = await runCycle(new LocalFiles(vault), drive, base);
    await vault.flush();   // throws when the device cannot store the files: then the state is not saved either
    await vault.store.setMeta(`base\0${vault.name}\0${email}`, base);
    B.status = { state: rep.errors.length ? "error" : "idle", lastSync: Date.now(), lastError: rep.errors[0] || "", uploaded: rep.uploaded, downloaded: rep.downloaded, conflicts: rep.conflicts, deleted: rep.deleted, warning: rep.warning };
    if (rep.downloaded || rep.conflicts || rep.deleted) emit("vault-changed", null);
  } catch (e) {
    B.status = { ...B.status, state: "error", lastError: e.message || String(e) };
    if (e.expired) B.google = { ...B.google, expired: true };
  } finally {
    B.syncing = false;
  }
  if (B.again) { B.again = false; setTimeout(syncNow, 500); }
}

let soon;
/** Sync shortly after a change (typing is batched). */
const syncSoon = (ms = 4000) => { if (!syncOn()) return; clearTimeout(soon); soon = setTimeout(syncNow, ms); };

export function startSync() {
  if (B.started) return;
  B.started = true;
  const tick = () => { if (!document.hidden && !B.google?.expired) syncNow(); };
  const due = () => { if (!B.status.lastSync || Date.now() - B.status.lastSync >= B.interval * 1000) tick(); };
  B.timer = setInterval(due, 5000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) due(); });
  addEventListener("online", () => syncNow());
  addEventListener("focus", due);
  syncNow();
}

// ───────────────────────────── commands ─────────────────────────────

const V = () => B.vault || fail("No vault is open");
const note = (id) => V().notes[id] || fail("unknown note");

// What is read out of a note's text, kept until the text changes (the list asks for every note at once).
const derived = new WeakMap();
function derive(n) {
  let d = derived.get(n);
  if (d && d.body === n.body && d.front === n.front) return d;
  const [done, total] = core.tasks(n.body);
  d = {
    body: n.body, front: n.front, excerpt: core.excerpt(n.body), status: core.status(n.front), pinned: core.pinned(n.front),
    kanban: (core.frontGet(n.front, "kanban") || "").toLowerCase() === "true", tags: core.tags(n.front), done, total,
  };
  derived.set(n, d);
  return d;
}

function metaOf(id) {
  const n = V().notes[id];
  const d = derive(n);
  return {
    unread: false, linkId: n.path, id, title: n.title, folder: n.folder, excerpt: d.excerpt,
    created: n.created, modified: n.modified, status: d.status, pinned: d.pinned,
    kanban: d.kanban,
    tags: d.tags.slice(), trashed: n.trashed, tasksDone: d.done, tasksTotal: d.total,
  };
}

const sniff = (b) => {
  const s = (x) => x.every((c, i) => b[i] === c);
  if (s([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (s([255, 216, 255])) return "jpg";
  if (s([...("GIF8")].map((c) => c.charCodeAt(0)))) return "gif";
  if (s([...("RIFF")].map((c) => c.charCodeAt(0))) && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  let t = new TextDecoder().decode(b.slice(0, 4096)).replace(/^\uFEFF/, "").trimStart();
  if (t.startsWith("<?xml ")) t = t.slice(t.indexOf("?>") + 2).trimStart();
  return /^<svg[\s>/]/.test(t) ? "svg" : null;
};

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

const layoutPath = ".nib/order.json";
const scanned = new Map(); // body -> its calendar entries
const scannedTasks = new Map(); // body -> all its tasks

const handlers = {
  // — vault
  vault_path: () => V().name,
  list: ({ query }) => {
    const q = (query || "").trim().toLowerCase();
    return V().notes.map((n, i) => [n, i]).filter(([n]) => !q || n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q)).map(([, i]) => metaOf(i));
  },
  note_graph: () => V().linkEdges(),
  calendar_scan: async () => (await import("../js/calendar/model.js")).scanNotes(V().notes, scanned),
  tasks_scan: async () => {
    const m = await import("../js/calendar/model.js");
    return m.scanNotes(V().notes, scannedTasks, m.scanTaskBody);
  },
  calendar_export: ({ text }) => exporter.deliver([{ name: "calendar.ics", data: new TextEncoder().encode(text) }], "calendar"),
  read: ({ id }) => {
    const n = note(id);
    return {
      template: core.templateFields(n.folder, n.front), meta: metaOf(id), body: n.body,
      backlinks: V().backlinks(id).map((i) => ({ snippet: core.snippet(V().notes[i].body, n.title), id: i, title: V().notes[i].title })),
      mentions: core.mentions(V().notes, id),
    };
  },
  write: async ({ id, body, base }) => {
    const v = V();
    note(id);
    if (v.notes[id].body !== body) {
      if (base != null && base !== v.notes[id].body) fail("save conflict: the note changed since it was opened");
      v.writeBody(id, body);
    }
    const saved = metaOf(id);
    syncSoon();
    await v.flush();   // "Saved" only once it is on the device
    return saved;
  },
  create: ({ folder, title }) => { const i = title != null ? V().create(folder, title) : V().create(folder); syncSoon(1500); return i; },
  rename: ({ id, title }) => { note(id); if (!V().rename(id, title)) fail("name unavailable"); syncSoon(1500); return metaOf(id); },
  set_status: ({ id, status }) => { note(id); V().setStatus(id, status); syncSoon(1500); return metaOf(id); },
  note_front: ({ id }) => note(id).front,
  set_front: async ({ id, expect, front }) => { note(id); V().setFront(id, expect, front); syncSoon(1500); await V().flush(); return metaOf(id); },
  properties_read: () => [V().generation, V().readText(PROPERTIES)],
  properties_write: ({ generation, json }) => {
    if (generation !== V().generation) fail("vault changed");
    V().writeText(PROPERTIES, json);
    syncSoon(1500);
  },
  folders: () => V().folders(),
  change_folder: ({ from, to }) => { V().changeFolder(from ?? null, to ?? null); syncSoon(1500); },
  move_note: ({ id, folder }) => { note(id); V().moveTo(id, folder); syncSoon(1500); return metaOf(id); },
  set_pinned: ({ id, pinned }) => { note(id); V().updateMeta(id, null, pinned); syncSoon(1500); return metaOf(id); },
  set_tags: ({ id, tags }) => { note(id); V().updateMeta(id, tags, null); syncSoon(1500); return metaOf(id); },
  trash: ({ id }) => { note(id); V().trash(id); syncSoon(1500); },
  restore: ({ id }) => { note(id); V().restore(id); syncSoon(1500); },
  rescan: ({ protect }) => V().rescan(protect ?? null),
  resolve_link: ({ title, from }) => {
    const i = V().findTitle(title);
    if (i >= 0) return i;
    refuseReadOnly();
    const folder = from != null && V().notes[from] ? V().notes[from].folder : "";
    return V().createWithContent(folder, title, "", null);
  },
  search: ({ query }) => core.search(V().notes, query),
  replace_find: ({ options }) => replace.find(V(), options),
  replace_apply: async (args) => { const r = await replace.apply(V(), args); await V().flush(); syncSoon(1500); return r; },
  replace_undo: async () => { const r = replace.undo(V()); await V().flush(); syncSoon(1500); return r; },
  note_body: ({ id }) => note(id).body,
  link_preview: ({ id }) => Array.from(note(id).body).slice(0, 1200).join(""),
  template_body: ({ body }) => core.templateBody(body),
  organization: ({ generation, update }) => {
    if (update && !B.readOnly) {
      if (generation !== V().generation) fail("vault changed");
      V().writeText(layoutPath, JSON.stringify(update));
    }
    let layout = { order: [], workspace: "" };
    try { layout = { ...layout, ...JSON.parse(V().readText(layoutPath) || "{}") }; } catch { /* unreadable: start over */ }
    return [V().generation, layout];
  },
  smart_read: () => V().readText(SMART),
  smart_write: ({ json, base }) => {
    JSON.parse(json);
    const old = V().readText(SMART);
    if (old !== (base ?? null)) fail("conflict");
    if (old != null) try { JSON.parse(old); } catch { V().writeText(`.nib/smart-broken-${Date.now()}.json`, old); }
    V().writeText(SMART, json);
    syncSoon(1500);
  },
  config_read: () => V().readText(CONFIG),
  config_write: ({ json }) => { if (B.readOnly) return; V().writeText(CONFIG, json); syncSoon(1500); },
  annot_list: ({ since }) => annotations.list(V(), since),
  annot_write: ({ item }) => { if (B.readOnly) return item; const saved = annotations.save(V(), item); syncSoon(1500); return saved; },
  annot_save_html: async ({ name, html }) => {
    return exporter.deliver([{ name: name.replace(/[\\/:*?"<>|]+/g, "-"), data: new TextEncoder().encode(html) }]);
  },

  // — conflict view
  conflict_read: (a) => readConflict(V(), a),
  conflict_apply: (a) => { applyConflict(V(), a); syncSoon(500); },
  sync_pending: async () => (syncOn() ? pendingChanges(await (B.scanner?.v === V() ? B.scanner : (B.scanner = new LocalFiles(V()))).scan(), B.base) : []),

  // — images
  save_image: async (bytes) => {
    if (!(bytes instanceof Uint8Array) || bytes.length > 25 * 1024 * 1024) return null;
    const ext = sniff(bytes);
    if (!ext) return null;
    const name = hex(await crypto.subtle.digest("SHA-256", bytes)) + "." + ext;
    if (!V().bins.has(".attachments/" + name)) await V().saveBin(name, bytes);
    syncSoon(1500);
    return name;
  },
  read_image: async ({ name }) => {
    if (!/^[0-9a-f]{64}\.(png|jpg|gif|webp|svg)$/.test(name)) fail("invalid image name");
    const b = await V().loadBin(name);
    if (!b) fail("image not found");
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  },
  image_cleanup: () => [],

  // — what the browser cannot do
  pick_vault: () => null,
  open_url: ({ url }) => { if (/^(https?:|mailto:)/.test(url)) window.open(url, "_blank", "noopener"); },
  fetch_github_snippet: () => fail(NOT_ON_WEB),
  page_title: () => null,
  take_note_link: () => null,
  history: () => [],
  history_checkpoint: () => null,
  backup: () => fail(NOT_ON_WEB),
  export_notes: async ({ id, folder, html }) => {
    const v = V();
    const files = await exporter.build(v, { id: id ?? null, folder: folder ?? null, html: !!html });
    if (!files.length) fail("There is nothing to export.");
    const label = id != null ? v.notes[id].title : folder || v.name;
    return exporter.deliver(files, label);
  },
  save_pdf: (data, options) => {
    const title = new TextDecoder().decode(Uint8Array.from(atob(options?.headers?.name || ""), (c) => c.charCodeAt(0)));
    return exporter.deliver([{ name: (title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Nib") + ".pdf", data }], title);
  },
  open_draft: () => fail(NOT_ON_WEB),
  publish_draft: () => fail(NOT_ON_WEB),
  log: ({ msg }) => console.log("[ui]", msg),
  flags: () => ({ solidWindow: "1" }),

  // — agents and plugins are desktop features
  agents_connected: () => [], agents_activity: () => [], agents_detect: () => [], activity_log: () => [],
  agents_info: () => ({}), agents_get_config: () => ({ readOnly: false, agents: [] }), agents_set_config: () => null, agents_install: () => fail(NOT_ON_WEB),
  plugins_list: () => pw.list(), plugins_dir: () => "",
  plugins_settings_get: (a) => pw.settingsGet(a), plugins_settings_set: (a) => pw.settingsSet(a),
  plugins_storage_get: (a) => pw.storage(a), plugins_storage_set: (a) => pw.storage(a, { value: a.value }), plugins_storage_delete: (a) => pw.storage(a, { del: true }),
  plugins_set_state: (a) => pw.setState(a).then(() => null),
  plugins_proc_start: () => fail(NOT_ON_WEB), plugins_proc_stop: () => null, plugins_proc_call: () => fail(NOT_ON_WEB),
  plugins_scaffold: (a) => pw.scaffold(a), plugins_fetch: (a) => pw.fetchFor(a),
  plugins_examples: () => pw.EXAMPLES.map((e) => ({ id: e.id, ...JSON.parse(e.files["plugin.json"]) })).map(({ id, name, description }) => ({ id, name, description })),
  plugins_install_example: ({ id }) => { const e = pw.EXAMPLES.find((x) => x.id === id) || fail("unknown example"); return pw.install(e.id, e.files).then(() => null); },
  plugins_frame: (a) => pw.frame(a), plugins_install: ({ id, files }) => pw.install(id, files).then(() => null), plugins_remove: (a) => pw.remove(a).then(() => null),
  tray_theme: () => null, tray_status: () => ({}), tray_action: () => null,

  // — vaults
  vaults_list: () => {
    const all = [...new Set([...B.names, ...B.driveNames])];
    return all.map((name) => ({ path: name, name, sync: true, exists: true, active: name === B.vault?.name }));
  },
  vault_switch: async ({ path }) => { await leaveVault(); await openVault(path); B.status = { ...B.status, lastSync: null }; announce(); syncNow(); return path; },
  vault_create: async ({ name }) => {
    const clean = core.cleanTitle(name || "");
    if (!clean) fail("Enter a name for the vault");
    await leaveVault();
    await openVault(clean);
    announce();
    syncNow();
    return clean;
  },
  vault_forget: async ({ path }) => {
    if (path === B.vault?.name) fail("Switch to another vault first");
    const other = new TabOwner(path, {});
    const held = await other.held();
    other.close();
    if (held) fail(TEXT.busy);
    await new IdbStore(path).destroy();
    B.names = B.names.filter((n) => n !== path);
    await meta.set("vaults", B.names);
  },
  vault_set_sync: () => null,
  vault_new_window: () => fail(NOT_ON_WEB),

  // — sync and account (the web version syncs through the Google access its Nib account carries)
  sync_status: () => ({
    clientId: "", hasSecret: false, configured: true, connected: !!B.google && !B.google.expired, connecting: false, enabled: true,
    vaultSync: true, interval: B.interval, email: B.google?.email || "", name: B.google?.name || "", status: B.status, web: true,
  }),
  sync_now: () => { syncNow(); },
  sync_set: async ({ patch } = {}) => {
    const p = patch || {};
    if (p.interval) { B.interval = Math.min(3600, Math.max(15, p.interval)); await meta.set("interval", B.interval); }
    return handlers.sync_status();
  },
  sync_connect: () => fail("Connect Google Drive in the desktop app, then sign in to your Nib account here."),
  sync_disconnect: () => fail(NOT_ON_WEB),
  account_status: () => ({ signedIn: !!session.get(), email: session.get()?.email || "", enabled: true, server: location.origin }),
  account_usage: async () => acct.usage(session.get()?.token),
  account_logout: async () => { await signOutEverywhere(); location.reload(); },
  account_set_enabled: () => null,
  account_change_password: () => fail("Change your password in the desktop app."),
  account_delete: () => fail("Delete your account in the desktop app."),
  share_request: async ({ method, path, json, data }) => {
    if (!/^\/v1\/shares(\/[A-Za-z0-9_-]{22}(\/expiry)?)?$/.test(path)) fail("unknown request");
    const bytes = data ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : null;
    return acct.shareRequest(session.get()?.token, method, path, { json, bytes });
  },
};

// Refused in a read-only tab. (organization, config_write and resolve_link decide for themselves.)
const WRITES = new Set(["write", "create", "rename", "set_status", "change_folder", "move_note", "set_pinned", "set_tags", "set_front", "properties_write", "trash", "restore", "replace_apply", "replace_undo", "conflict_apply", "save_image", "plugins_storage_set", "plugins_storage_delete", "smart_write"]);
function refuseReadOnly() {
  if (!B.readOnly) return;
  announce({ blocked: true });
  fail(TEXT.refused);
}
/** Before another vault opens: what is typed goes into this one. */
async function leaveVault() {
  if (B.readOnly) return;   // nothing to store (and after a takeover, nothing that may be)
  await B.app?.save();
  await B.vault?.flush();
}

export async function invoke(cmd, args, options) {
  const h = handlers[cmd];
  if (!h) { console.warn("[web] command not available:", cmd); throw new Error(NOT_ON_WEB); }
  if (WRITES.has(cmd)) refuseReadOnly();
  return h(args === undefined ? {} : args, options);
}

export const internals = B;
