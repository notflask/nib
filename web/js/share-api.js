// Talking to the server about shares, and the link keys. The keys exist only on this device (localStorage), never in the
// note or the synced vault: without them a link cannot be copied again, only revoked.
import { invoke } from "@tauri-apps/api/core";
import * as sc from "./share-crypto.js";

const STORE = "share.keys.v1";
const read = () => { try { const v = JSON.parse(localStorage.getItem(STORE) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
export const keys = {
  all: read,
  get: (id) => read()[id] || null,
  put(id, entry) { const all = read(); all[id] = entry; localStorage.setItem(STORE, JSON.stringify(all)); },
  drop(id) { const all = read(); delete all[id]; localStorage.setItem(STORE, JSON.stringify(all)); },
  /** A renamed or moved note keeps its shares. */
  moved(vault, from, to) {
    const all = read();
    let changed = false;
    for (const e of Object.values(all)) if (e.vault === vault && e.note === from) { e.note = to; changed = true; }
    if (changed) localStorage.setItem(STORE, JSON.stringify(all));
  },
};

const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const call = (method, path, { json = null, data = null } = {}) => invoke("share_request", { method, path, json, data: data && b64(data) });

export const account = () => invoke("account_status");
export const list = async () => (await call("GET", "/v1/shares")).shares;
export const create = (days) => call("POST", "/v1/shares", { json: { days } });
export const upload = (id, bytes) => call("PUT", `/v1/shares/${id}`, { data: bytes });
export const setExpiry = (id, days) => call("POST", `/v1/shares/${id}/expiry`, { json: { days } });
export async function revoke(id) {
  try { await call("DELETE", `/v1/shares/${id}`); }
  catch (e) { if (!/not available/i.test(String(e?.message || e))) throw e; }   // already gone: fine
  keys.drop(id);
}
export const linkOf = (server, id, key) => `${server.replace(/\/+$/, "")}/s/${id}#${key}`;

/**
 * Encrypts `page` and uploads it: a new share, or `existing` (an id we hold the key of). `password`: a string sets or
 * replaces it, "" removes it, null keeps what the share already had.
 */
export async function publish(page, { existing = null, days = 30, password = null, note, vault, title }) {
  const known = existing ? keys.get(existing) : null;
  if (existing && !known) throw new Error("no key");
  const key = known?.key || sc.newLinkKey();
  let derived;
  if (password === null && known?.ck) derived = { bits: sc.fromB64url(known.ck), salt: sc.fromB64url(known.salt), iterations: known.iterations };
  else derived = await sc.derive(key, password || "");
  const id = existing || (await create(days)).id;
  const entry = { key, note, vault, title, password: !!derived.iterations, created: known?.created || Date.now() };
  // with a password the derived key is kept, not the password: updating then works without typing it again
  if (entry.password) Object.assign(entry, { ck: sc.b64url(derived.bits), salt: sc.b64url(derived.salt), iterations: derived.iterations });
  try {
    const bytes = await sc.seal(page, id, derived);
    const done = await upload(id, bytes);
    keys.put(id, entry);
    return { id, key, expires: done.expires };
  } catch (e) {
    if (!existing) await revoke(id).catch(() => {});
    throw e;
  }
}
