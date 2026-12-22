import { i18nObject, f, tx, txn } from "./i18n.js";
// Extensions framework: first-party, optional, lazily loaded modules (Mermaid, Math, Kanban, Drawing, Presentations).
// An extension is defined once (cheap metadata); its code is only imported when it is enabled and needed.
// Everything it registers goes through the `api` object below, so turning it off disposes it completely, without a reload.
// Third-party plugins (sandboxed iframes, docs/plugins.md) are a separate system.

export const TEXT = i18nObject("extensions", {
  title: "Built-in extensions",
  insertExamples: "Insert examples", back: "Back to plugins", settings: "Settings", settingsOf: f("Settings of {0}"),
  offHint: "This feature is turned off. Your settings are kept and apply when you turn it on again.",
  command: "Extensions…",
  intro: "Optional features. Turn off what you do not use: its code is not loaded and it adds nothing to menus or the preview.",
  on: "On",
  off: "Off",
  loadFailed: f("Could not load the {0} extension"),
  toggleLabel: f("Enable {0}"),
  removeItem: f("Remove {0}"),
  overlayClose: "Close",
});

const KEY = "extensions.enabled";
const defs = new Map();      // id -> definition (metadata + loader)
const live = new Map();      // id -> { mod, bag, dispose }
const loading = new Map();   // id -> Promise
const listeners = new Set();
let override = readStored(); // id -> boolean (only what the user changed)
let host = {};               // bridge to the app (notes, toast, settings …), set by main.js

function readStored() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, b]) => typeof b === "boolean")) : {};
  } catch { return {}; }
}
export const reloadStored = () => { override = readStored(); };

/** Wire the app in. Every member is optional. */
export function setHost(h) { host = h || {}; }
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(what) { for (const f of listeners) { try { f(what); } catch (e) { console.error(e); } } }

/**
 * defineExtension({ id, name, description, icon, size, defaultEnabled, lazy, langs, load })
 *  langs : fenced-code languages this extension renders (so the preview knows to wait for it)
 *  lazy  : only import when first needed (a block of one of its langs is seen); otherwise it loads at start when enabled.
 *          Keep the module itself small and import heavy parts (libraries, editors) from inside it on demand.
 *  load  : () => import("./ext/<id>.js"), a module exporting activate(api) and optionally dispose()
 */
export function defineExtension(def) {
  if (!def?.id || typeof def.load !== "function") throw new Error("extension needs id and load()");
  // Keep getters (translated name/description) live instead of copying their current value.
  defs.set(def.id, Object.defineProperties({ defaultEnabled: true, langs: [], lazy: false }, Object.getOwnPropertyDescriptors(def)));
}
export function undefineExtension(id) { disable(id); defs.delete(id); }

export const extensionList = () => [...defs.values()].filter((d) => !d.hidden).map((d) => ({ ...d, enabled: isEnabled(d.id), active: live.has(d.id) }));
export function isEnabled(id) {
  const d = defs.get(id);
  return !!d && (id in override ? override[id] : d.defaultEnabled);
}
export const isActive = (id) => live.has(id);

const CFG_KEY = "ext.settings.v1"; // { extId: { key: value } }, shared between devices (see config-sync.js)
// Read for every formula the Markdown parser meets, so the parsed value is kept until the stored text changes.
let cfgRaw = null, cfgVal = {};
const readCfg = () => {
  let raw = null;
  try { raw = localStorage.getItem(CFG_KEY); } catch { return {}; }
  if (raw === cfgRaw) return cfgVal;
  cfgRaw = raw;
  try { const v = JSON.parse(raw || "{}"); cfgVal = v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { cfgVal = {}; }
  return cfgVal;
};
// Settings marked `local` (e.g. a server address) stay on this device: they are not part of the synced settings.
const LOCAL_KEY = "ext.local.v1";
const readLocal = () => { try { const v = JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } };

/** Current values of an extension's settings (defaults filled in, unknown or wrongly typed values ignored). */
export function extConfig(id) {
  const d = defs.get(id), shared = readCfg()[id] || {}, local = d?.settings?.some((s) => s.local) ? readLocal()[id] || {} : {};
  const out = {};
  for (const s of d?.settings || []) {
    const v = (s.local ? local : shared)[s.key];
    out[s.key] = s.type === "switch" ? (typeof v === "boolean" ? v : s.default)
      : s.type === "list" ? (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 2000) : [])
      : s.type === "input" ? (typeof v === "string" ? v.slice(0, 500) : s.default || "")
      : s.type === "text" ? (typeof v === "string" ? v.slice(0, 20000) : s.default || "")
      : (s.options || []).some(([k]) => k === v) ? v : s.default;
  }
  return out;
}
const cap = (t) => t.replace(/(^|[-_])(\w)/g, (_, __, c) => c.toUpperCase());
/** Mirrors every extension setting onto <html data-x-<id>-<key>="value"> so CSS can react to it live. */
export function applyExtConfig() {
  for (const d of defs.values()) {
    if (!d.settings?.length) continue;
    const cfg = extConfig(d.id);
    for (const [k, v] of Object.entries(cfg)) if (!Array.isArray(v) && !d.settings.some((s) => s.key === k && s.type === "input")) document.documentElement.dataset["x" + cap(d.id) + cap(k)] = String(v);
  }
}
export function setExtConfig(id, key, value) {
  const local = defs.get(id)?.settings?.some((s) => s.key === key && s.local);
  const all = { ...(local ? readLocal() : readCfg()) };
  all[id] = { ...(all[id] || {}), [key]: value };
  try { localStorage.setItem(local ? LOCAL_KEY : CFG_KEY, JSON.stringify(all)); } catch { /* storage blocked */ }
  applyExtConfig();
  emit({ type: "config", id });
}

function persist() { try { localStorage.setItem(KEY, JSON.stringify(override)); } catch { /* storage blocked */ } }

export async function setEnabled(id, on) {
  const d = defs.get(id);
  if (!d) return;
  if (on === isEnabled(id)) return;
  override[id] = !!on;
  persist();
  if (on) {
    if (!d.lazy) await ensureLoaded(id);
    emit({ type: "enabled", id });
  } else {
    disable(id);
    emit({ type: "disabled", id });
  }
}

/** Load and activate when enabled (idempotent). Resolves to the live record or null. */
export async function ensureLoaded(id) {
  const d = defs.get(id);
  if (!d || !isEnabled(id)) return null;
  if (live.has(id)) return live.get(id);
  if (loading.has(id)) return loading.get(id);
  const p = (async () => {
    try {
      const mod = await d.load();
      if (!isEnabled(id)) return null; // switched off while the chunk was loading
      const bag = newBag(id);
      const rec = { id, mod, bag, dispose: null };
      live.set(id, rec);
      rec.dispose = (await mod.activate?.(makeApi(d, bag))) || null;
      emit({ type: "activated", id });
      return rec;
    } catch (e) {
      live.delete(id);
      console.error("extension", id, e);
      host.toast?.(TEXT.loadFailed(d.name));
      return null;
    } finally { loading.delete(id); }
  })();
  loading.set(id, p);
  return p;
}

/** Load every enabled, non-lazy extension (call once at start). */
export async function init() {
  await Promise.all([...defs.values()].filter((d) => !d.lazy).map((d) => ensureLoaded(d.id)));
}

function disable(id) {
  const rec = live.get(id);
  if (!rec) return;
  live.delete(id);
  try { rec.dispose?.(); } catch (e) { console.error(e); }
  try { rec.mod.dispose?.(); } catch (e) { console.error(e); }
  for (const f of rec.bag.disposers.splice(0).reverse()) { try { f(); } catch (e) { console.error(e); } }
  rec.bag.commands.length = 0; rec.bag.buttons.length = 0; rec.bag.renderers.clear(); rec.bag.views.length = 0;
  rec.bag.slash.length = 0; rec.bag.syntaxes.length = 0; rec.bag.hooks.length = 0;
  rec.bag.editor.length = 0; rec.bag.exports.length = 0;
}

const newBag = (id) => ({ id, buttons: [], commands: [], renderers: new Map(), views: [], slash: [], syntaxes: [], hooks: [], editor: [], exports: [], disposers: [], overlays: new Set() });
const bags = () => [...live.values()].map((r) => r.bag);

function makeApi(def, bag) {
  const add = (list, item) => { list.push(item); emit({ type: "registry" }); return () => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); emit({ type: "registry" }); }; };
  const api = {
    id: def.id,
    /** Render fenced blocks of this language in the preview (and as widget in the editor when editorWidget is set). */
    registerBlockRenderer(lang, r) {
      bag.renderers.set(String(lang).toLowerCase(), r);
      emit({ type: "registry" });
      return () => { bag.renderers.delete(String(lang).toLowerCase()); emit({ type: "registry" }); };
    },
    registerCommand: (c) => add(bag.commands, { icon: "puzzle", ...c, id: `${def.id}:${c.id}`, ext: def.id }),
    registerNoteView: (v) => add(bag.views, { icon: "board", ...v, ext: def.id }),
    /** A button in the note toolbar: { id, title, icon, run, when? } */
    registerToolbarButton: (b) => add(bag.buttons, { ...b, ext: def.id }),
    registerSlash: (s) => add(bag.slash, { ...s, ext: def.id }),
    /** A CodeMirror extension for every note editor, present only while this extension is on. */
    registerEditorExtension: (e) => add(bag.editor, e),
    /** Opt-in additions to exported notes: { id, options: [{ key, label }], apply({ title, folder, body }, flags) -> body } */
    registerExportOption: (o) => add(bag.exports, { ...o, ext: def.id }),
    /** Marked syntax: { level: "block"|"inline", start(src), tokenizer(src) -> {raw,...}, renderer(token, state) -> html } */
    registerSyntax: (s) => add(bag.syntaxes, { ...s, ext: def.id }),
    /** { afterRender(host, state, { isCurrent }) } called after each preview render. */
    registerPreviewHook: (h) => add(bag.hooks, { ...h, ext: def.id }),
    /** Show the editor when only the preview is visible. */
    showEditor: () => host.showEditor?.(),
    /** Glass overlay window. Returns { el, body, close }. Closed automatically when the extension is turned off. */
    createOverlay(opts) {
      const o = createOverlay(opts);
      bag.overlays.add(o);
      const done = o.onClose;
      o.onClose = () => { bag.overlays.delete(o); done?.(); };
      bag.disposers.push(() => o.close({ silent: true }));
      return o;
    },
    note: {
      id: () => host.noteId?.() ?? null,
      meta: () => host.noteMeta?.() ?? null,
      /** Every note's metadata (id, title, folder, trashed). */
      list: () => host.notes?.() ?? [],
      body: () => host.getBody?.() ?? "",
      /** Replace [from,to) through the normal editor transaction: autosave and undo just work. */
      replaceRange: (from, to, text) => host.replaceRange?.(from, to, text),
      /** Caret offset in the editor, or null when only the preview is showing. */
      cursor: () => host.cursor?.() ?? null,
      setBody: (text) => host.setBody?.(text),
      insertAtCursor: (text, cursor) => host.insertAtCursor?.(text, cursor),
      /** Replace the source of the n-th fenced block of `lang` in the current note. */
      replaceBlock: (lang, index, source) => replaceBlock(host.getBody?.() ?? "", lang, index, source, (f, t, s) => host.replaceRange?.(f, t, s)),
      /** Make sure the note is shown as Markdown; with a position, put the caret there. */
      reveal: (pos) => host.reveal?.(pos),
      undo: () => host.undo?.(),
      redo: () => host.redo?.(),
      onChange: (fn) => { const off = host.onBodyChange?.(fn); if (off) bag.disposers.push(off); return off; },
    },
    settings: { get: () => host.settings?.() ?? {} },
    /** This extension's own settings (see `settings` in its definition). */
    config: () => extConfig(def.id),
    setConfig: (key, value) => setExtConfig(def.id, key, value),
    onConfigChange: (fn) => { bag.disposers.push(onChange((e) => { if (e.type === "config" && e.id === def.id) fn(); })); },
    toast: (m) => host.toast?.(m),
    /** Follow a [[title]] link / a web or mail address. */
    openWiki: (title) => host.openWiki?.(title),
    /** The notes of the vault as the list shows them, and opening one. */
    notes: () => host.notes?.() ?? [],
    openNote: (id) => host.openNote?.(id),
    openUrl: (url) => host.openUrl?.(url),
    noteTitles: () => host.noteTitles?.() ?? [],
    openSettings: (cat) => host.openSettings?.(cat),
    /** Show or hide this note's registered note view (the host decides which one matches). */
    toggleNoteView: (id) => host.toggleNoteView?.(id),
    /** Create a note and open it: { title, body, folder } */
    createNote: (o) => host.createNote?.(o),
    /** Markdown renderer into any element (used by Presentations). */
    renderMarkdown: (el, md, opts) => host.renderMarkdown?.(el, md, opts),
    onDispose: (fn) => { bag.disposers.push(fn); },
  };
  return api;
}

// ── Readers used by the app ──────────────────────────────────────────────────
export const commands = () => bags().flatMap((b) => b.commands);
export const toolbarButtons = () => bags().flatMap((b) => b.buttons);
export const slashItems = () => bags().flatMap((b) => b.slash);
export const syntaxes = (level) => bags().flatMap((b) => b.syntaxes).filter((s) => s.level === level);
export const previewHooks = () => bags().flatMap((b) => b.hooks);
export const exportOptions = () => bags().flatMap((b) => b.exports);
export const noteViews = () => bags().flatMap((b) => b.views);
export const editorExtensions = () => bags().flatMap((b) => b.editor);

export function blockRenderer(lang) {
  const l = String(lang || "").toLowerCase();
  for (const b of bags()) if (b.renderers.has(l)) return b.renderers.get(l);
  return null;
}
/** Extension id that is enabled and claims this fenced language (even before its code has loaded). */
export function claimedLang(lang) {
  const l = String(lang || "").toLowerCase();
  if (!l) return null;
  for (const d of defs.values()) if (d.langs.includes(l) && isEnabled(d.id)) return d.id;
  return null;
}
export const hasEditorWidget = (lang) => !!blockRenderer(lang)?.editorWidget;
export const editorWidgetLangs = () => bags().flatMap((b) => [...b.renderers].filter(([, r]) => r.editorWidget).map(([l]) => l));

// ── Fence helper: locate the n-th fenced block of a language ─────────────────
export function findFences(body, lang) {
  const out = [];
  const re = /^([ \t]*)(`{3,}|~{3,})[ \t]*([\w.+#-]*)[^\n]*\n/gm;
  let m;
  while ((m = re.exec(body))) {
    const fence = m[2];
    const start = m.index + m[0].length;
    const closeRe = new RegExp(`^[ \\t]*${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`, "m");
    const rest = body.slice(start);
    const c = closeRe.exec(rest);
    const end = c ? start + c.index : body.length;
    if (!lang || m[3].toLowerCase() === lang) out.push({ lang: m[3].toLowerCase(), from: start, to: end, fenceFrom: m.index, fenceTo: c ? start + c.index + c[0].length : body.length });
    re.lastIndex = c ? start + c.index + c[0].length : body.length;
  }
  return out;
}
function replaceBlock(body, lang, index, source, apply) {
  const f = findFences(body, String(lang).toLowerCase())[index];
  if (!f) return false;
  apply(f.from, f.to, source.endsWith("\n") || !source ? source : source + "\n");
  return true;
}

// ── Overlay: one glass window, Esc/click-outside closes, focus returns ───────
export function createOverlay({ title = "", className = "", wide = false, onClose, label } = {}) {
  const prev = document.activeElement;
  const scrim = document.createElement("div");
  scrim.className = "scrim ext-scrim";
  const win = document.createElement("div");
  win.className = `ext-overlay ${wide ? "wide" : ""} ${className}`.trim();
  win.setAttribute("role", "dialog");
  win.setAttribute("aria-modal", "true");
  win.setAttribute("aria-label", label || title || "Extension");
  const head = document.createElement("header");
  head.className = "ext-ov-head";
  const h = document.createElement("h2");
  h.textContent = title;
  const actions = document.createElement("div");
  actions.className = "ext-ov-actions";
  const x = document.createElement("button");
  x.type = "button"; x.className = "icon-btn ext-ov-x"; x.textContent = "×"; x.setAttribute("aria-label", TEXT.overlayClose);
  head.append(h, actions, x);
  const body = document.createElement("div");
  body.className = "ext-ov-body";
  win.append(head, body);
  scrim.append(win);
  document.body.append(scrim);
  let closed = false;
  const o = {
    el: win, body, actions, head, title: h, scrim, onClose,
    close({ silent = false } = {}) {
      if (closed) return;
      if (!silent && o.beforeClose?.() === false) return;
      closed = true;
      scrim.remove();
      document.removeEventListener("keydown", key, true);
      if (!silent) { try { prev?.focus?.(); } catch { /* gone */ } }
      o.onClose?.();
      o.onDismiss?.();
    },
  };
  const key = (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !o.keepEsc?.(e)) { e.preventDefault(); e.stopPropagation(); o.close(); }
  };
  document.addEventListener("keydown", key, true);
  x.addEventListener("click", () => o.close());
  scrim.addEventListener("mousedown", (e) => { if (e.target === scrim && !o.sticky) o.close(); });
  return o;
}

// ── Selftest: registry behaviour (defaults, persistence, dispose) ───────────
export async function selftestExtensions(check) {
  const id = "selftest-ext";
  const savedOverride = { ...override };
  let disposed = 0;
  defineExtension({
    id, name: "Selftest", description: "x", icon: "puzzle", hidden: true, lazy: true, langs: ["zz-test"],
    load: async () => ({
      activate(api) {
        api.registerCommand({ id: "hello", title: "Selftest hello", run() {} });
        api.registerBlockRenderer("zz-test", { preview: (s) => Object.assign(document.createElement("b"), { textContent: s }) });
        api.registerSlash({ id: "zz", label: "ZZ", insert: "zz" });
        api.onDispose(() => { disposed++; });
      },
    }),
  });
  check("extension defaults to enabled", isEnabled(id) === true);
  await ensureLoaded(id);
  check("extension activate registers command, renderer, slash",
    commands().some((c) => c.id === `${id}:hello`) && !!blockRenderer("zz-test") && slashItems().some((s) => s.ext === id) && claimedLang("zz-test") === id);
  await setEnabled(id, false);
  check("disable disposes commands, renderers, slash items, and runs disposers",
    !commands().some((c) => c.ext === id) && !blockRenderer("zz-test") && !slashItems().some((s) => s.ext === id) && claimedLang("zz-test") === null && disposed === 1 && !isActive(id));
  const stored = JSON.parse(localStorage.getItem(KEY) || "{}");
  reloadStored();
  check("enabled state persists", stored[id] === false && isEnabled(id) === false);
  await setEnabled(id, true);
  await ensureLoaded(id);
  check("re-enable activates again without reload", isActive(id) && !!blockRenderer("zz-test"));
  undefineExtension(id);
  override = savedOverride; persist();
  check("fence finder locates the n-th block", (() => {
    const b = "a\n```x\n1\n```\n\n~~~x\n2\n~~~\n";
    const f = findFences(b, "x");
    return f.length === 2 && b.slice(f[1].from, f[1].to) === "2\n";
  })());
}
