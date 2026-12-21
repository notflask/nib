// Plugins in the browser. Same manifest, permissions and sandboxed frame as the desktop app; the plugin folders live in
// IndexedDB instead of the plugins folder, and a plugin runs from a `srcdoc` frame with an opaque origin.
// Plugins that start a program (`exec`) need the desktop app.
import { meta } from "./store.js";
import bootJs from "../plugin-boot.js" with { type: "text" };
import wordCountJson from "../../examples/plugins/word-count/plugin.json" with { type: "text" };
import wordCountMain from "../../examples/plugins/word-count/main.js" with { type: "text" };
import dailyJson from "../../examples/plugins/daily-note/plugin.json" with { type: "text" };
import dailyMain from "../../examples/plugins/daily-note/main.js" with { type: "text" };
import cardsJson from "../../examples/plugins/flashcards/plugin.json" with { type: "text" };
import cardsMain from "../../examples/plugins/flashcards/main.js" with { type: "text" };
import timerJson from "../../examples/plugins/focus-timer/plugin.json" with { type: "text" };
import timerMain from "../../examples/plugins/focus-timer/main.js" with { type: "text" };
import tasksJson from "../../examples/plugins/open-tasks/plugin.json" with { type: "text" };
import tasksMain from "../../examples/plugins/open-tasks/main.js" with { type: "text" };
import sheetJson from "../../examples/plugins/study-sheet/plugin.json" with { type: "text" };
import sheetMain from "../../examples/plugins/study-sheet/main.js" with { type: "text" };

export const EXAMPLES = [
  { id: "word-count", files: { "plugin.json": wordCountJson, "main.js": wordCountMain } },
  { id: "daily-note", files: { "plugin.json": dailyJson, "main.js": dailyMain } },
  { id: "flashcards", files: { "plugin.json": cardsJson, "main.js": cardsMain } },
  { id: "focus-timer", files: { "plugin.json": timerJson, "main.js": timerMain } },
  { id: "open-tasks", files: { "plugin.json": tasksJson, "main.js": tasksMain } },
  { id: "study-sheet", files: { "plugin.json": sheetJson, "main.js": sheetMain } },
];

const MB = 1024 * 1024;
const PERMS = ["notes.read", "notes.write", "ui", "storage", "network", "process"];
const fail = (m) => { throw new Error(m); };
const check = (ok, m) => { if (!ok) fail(m); };
const validId = (id) => typeof id === "string" && id.length <= 128 && id.split("-").every((s) => /^[a-z0-9]+$/.test(s));
const relative = (p) => typeof p === "string" && !/[\\:\0]/.test(p) && p.split("/").every((c) => c && c !== "." && c !== "..");
const nonEmpty = (v) => typeof v === "string" && v.trim() !== "" && !v.includes("\0");
const hostOk = (h) => h === "127.0.0.1" || (h.length <= 253 && h.split(".").every((s) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)));

function settingOk(s, v) {
  switch (s.type) {
    case "text": return typeof v === "string";
    case "number": return typeof v === "number" && Number.isFinite(v);
    case "switch": return typeof v === "boolean";
    case "select": return Array.isArray(s.options) && s.options.some((o) => o[0] === v);
    default: return false;
  }
}

function validate(id, m) {
  check(validId(id), "invalid plugin id");
  check(m && m.id === id && m.apiVersion === 1, "invalid id or apiVersion");
  check(nonEmpty(m.name) && nonEmpty(m.version), "invalid name or version");
  for (const k of ["description", "author"]) { check(m[k] === undefined || typeof m[k] === "string", "invalid metadata"); m[k] ??= ""; }
  for (const k of ["permissions", "network", "settings"]) m[k] ??= [];
  m.contributes ??= {};
  check(typeof m.contributes === "object" && !Array.isArray(m.contributes), "invalid contributes");
  for (const p of m.permissions) check(PERMS.includes(p), "unknown permission");
  for (const h of m.network) check(nonEmpty(h) && hostOk(h), "invalid network host");
  check(!m.permissions.includes("network") || m.network.length > 0, "missing host allowlist");
  if (m.main !== undefined && m.exec === undefined) check(relative(m.main), "invalid plugin path");
  else if (m.exec !== undefined && m.main === undefined) check(m.permissions.includes("process") && Array.isArray(m.exec) && m.exec.length, "process permission and argv required");
  else fail("expected main or exec");
  const keys = new Set();
  for (const s of m.settings) {
    check(nonEmpty(s.key) && !keys.has(s.key), "duplicate setting"); keys.add(s.key);
    check(nonEmpty(s.label), "invalid setting");
    check(settingOk(s, s.default), "invalid setting");
  }
  for (const k of ["commands", "sidebarSections", "noteActions"]) for (const c of m.contributes[k] || []) check(nonEmpty(c.id) && nonEmpty(c.title), "invalid contribution");
}

const lenPrefixed = (tag, name, data) => {
  const n = new TextEncoder().encode(name), d = new TextEncoder().encode(data);
  const out = new Uint8Array(1 + 8 + n.length + 8 + d.length), v = new DataView(out.buffer);
  out[0] = tag; v.setBigUint64(1, BigInt(n.length), true); out.set(n, 9); v.setBigUint64(9 + n.length, BigInt(d.length), true); out.set(d, 17 + n.length);
  return out;
};
async function hashOf(files, m) {
  const parts = [lenPrefixed(9, "", files["plugin.json"])];
  if (m.main) parts.push(lenPrefixed(0, "main", files[m.main]));
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const stored = async () => (await meta.get("plugins.v1")) || {};
const states = async () => (await meta.get("plugins.state.v1")) || {};

/** Reads and checks one plugin: { m, hash, files }. */
async function snapshot(id) {
  const files = (await stored())[id] || fail("unknown plugin");
  let m;
  try { m = JSON.parse(files["plugin.json"]); } catch { fail("plugin.json is not valid JSON"); }
  validate(id, m);
  if (m.main) check(typeof files[m.main] === "string" && files[m.main].length <= 2 * MB, "missing main");
  return { m, files, hash: await hashOf(files, m) };
}

async function approved(id, perm) {
  const { m, hash, files } = await snapshot(id);
  const s = (await states())[id];
  check(s && s.hash === hash && s.enabled === true && (!perm || (m.permissions.includes(perm) && s.granted.includes(perm))), `permission denied: ${perm || "enabled"}`);
  return { m, files };
}

export async function list() {
  const all = await stored(), st = await states(), out = [];
  let dirty = false;
  for (const id of Object.keys(all).sort()) {
    const row = { hash: null, id, name: id, version: "", description: "", author: "", apiVersion: null, main: null, exec: null, permissions: [], network: [], settings: [], contributes: {}, dir: "", enabled: false, granted: [], needsApproval: true, error: null };
    let current = false;
    try {
      const { m, hash } = await snapshot(id);
      if (m.exec) fail("This plugin starts a program and needs the desktop app.");
      for (const k of ["name", "version", "description", "author", "apiVersion", "main", "exec", "permissions", "network", "settings", "contributes"]) row[k] = m[k] ?? row[k];
      row.hash = hash;
      current = st[id]?.hash === hash;
      if (current) { row.enabled = st[id].enabled === true; row.granted = st[id].granted; row.needsApproval = false; }
    } catch (e) { row.error = e.message || String(e); }
    if (!current && st[id]) { delete st[id]; dirty = true; }
    out.push(row);
  }
  for (const id of Object.keys(st)) if (!all[id]) { delete st[id]; dirty = true; }
  if (dirty) await meta.set("plugins.state.v1", st);
  return out;
}

export async function setState({ id, enabled, granted, expectedHash }) {
  const { m, hash } = await snapshot(id);
  check(expectedHash == null || expectedHash === hash, "manifest changed, review again");
  for (const p of granted) check(m.permissions.includes(p), `permission denied: ${p}`);
  const st = await states();
  st[id] = { enabled: !!enabled, hash, granted: [...granted] };
  await meta.set("plugins.state.v1", st);
}

/** Adds or replaces a plugin from { path: text } (a plugin folder read in the browser). */
export async function install(id, files) {
  check(validId(id), "invalid plugin id");
  let total = 0;
  for (const [p, t] of Object.entries(files)) { check(relative(p) && typeof t === "string", "invalid plugin path"); total += t.length; }
  check(total <= 4 * MB, "size limit exceeded");
  check(files["plugin.json"], "plugin.json is missing");
  const all = await stored();
  all[id] = files;
  await meta.set("plugins.v1", all);
}
export async function remove({ id }) {
  const all = await stored(); delete all[id]; await meta.set("plugins.v1", all);
  const st = await states(); delete st[id]; await meta.set("plugins.state.v1", st);
  await meta.del("plugin.data." + id); await meta.del("plugin.settings." + id);
}

export async function scaffold({ id, name }) {
  check(validId(id), "invalid plugin id"); check(nonEmpty(name), "missing name");
  check(!(await stored())[id], "a plugin with this id already exists");
  const m = { id, name, version: "1.0.0", apiVersion: 1, main: "main.js", permissions: ["ui"], settings: [{ key: "greeting", label: "Greeting", type: "text", default: "Hello!" }], contributes: { commands: [{ id: "hello", title: "Say hello" }] } };
  await install(id, { "plugin.json": JSON.stringify(m, null, 2), "main.js": 'ui.addCommand({ id: "hello", title: "Say hello", async run() {\n  const { greeting } = await settings.get();\n  await ui.toast(greeting);\n}});\n' });
  return id;
}

export async function settingsGet({ id }, change) {
  const { m } = await approved(id, "");
  const data = (await meta.get("plugin.settings." + id)) || {};
  const out = {};
  for (const s of m.settings) out[s.key] = settingOk(s, data[s.key]) ? data[s.key] : s.default;
  if (change) {
    const s = m.settings.find((x) => x.key === change.key) || fail("unknown setting");
    check(settingOk(s, change.value), "invalid setting");
    out[change.key] = change.value;
    await meta.set("plugin.settings." + id, out);
  }
  return out;
}
export const settingsSet = ({ id, key, value }) => settingsGet({ id }, { key, value }).then(() => null);

export async function storage({ id, key }, change) {
  await approved(id, "storage");
  const data = (await meta.get("plugin.data." + id)) || {};
  if (!change) return data[key] ?? null;
  if (change.del) delete data[key]; else data[key] = change.value;
  check(JSON.stringify(data).length <= MB, "size limit exceeded");
  await meta.set("plugin.data." + id, data);
  return null;
}

/** The sandboxed page of a plugin: boot script and plugin code inline, no network, opaque origin. */
export async function frame({ id }) {
  const { files, m } = await approved(id, "");
  const inline = (js) => js.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><script>self.__PID=${JSON.stringify(id)};</script><script>${inline(bootJs)}</script><script>${inline(files[m.main])}</script>`;
}

function allowedUrl(url, hosts) {
  const denied = "permission denied: network";
  let u;
  try { u = new URL(url); } catch { fail(denied); }
  const raw = url.split("://")[1]?.split(/[/?#]/)[0] || "";
  check(!/[\x00-\x1f\x7f\\]/.test(url) && !raw.includes("@") && raw.split(":")[0].toLowerCase() === u.hostname.toLowerCase() && !u.username && !u.password, denied);
  check(u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname)), denied);
  check(hostOk(u.hostname) && hosts.some((h) => String(h).toLowerCase() === u.hostname.toLowerCase()), denied);
  return u;
}
export async function fetchFor({ id, url, method, headers, body }) {
  const { m } = await approved(id, "network");
  const u = allowedUrl(url, m.network);
  const verb = String(method || "GET").toUpperCase();
  check(/^[A-Z]+$/.test(verb) && verb !== "CONNECT", "permission denied: network");
  const bad = ["host", "content-length", "transfer-encoding", "connection", "upgrade", "proxy-authorization"];
  for (const k of Object.keys(headers || {})) check(!bad.includes(k.toLowerCase()), "permission denied: network");
  if (body != null) check(String(body).length <= 5 * MB, "size limit exceeded");
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(u, { method: verb, headers, body: verb === "GET" || verb === "HEAD" ? undefined : body, redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer", signal: ctl.signal });
    const text = await r.text();
    check(text.length <= 5 * MB, "size limit exceeded");
    return { status: r.status, headers: Object.fromEntries(r.headers), body: text };
  } catch (e) {
    fail(e?.name === "AbortError" ? "The request timed out." : "The request failed. The server may not allow requests from a browser (CORS).");
  } finally { clearTimeout(timer); }
}
