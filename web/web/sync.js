// Google Drive sync for the web version: a port of src-tauri/src/sync.rs (same three-way plan, same conflict
// handling, same deletion brake, same Drive layout `Nib/<vault name>`), so web and desktop stay interchangeable.
import { md5 } from "./vault-core.js";
import { component } from "./vault-core.js";
import { keepAncestor, settle } from "./conflicts.js";
import { isPath, mergeBytes } from "../js/ext/annot-core.js";

const DEFAULTS = { api: "https://www.googleapis.com/drive/v3", upload: "https://www.googleapis.com/upload/drive/v3", token: "https://oauth2.googleapis.com/token" };
const FOLDER = "application/vnd.google-apps.folder";
const MAX_FILE = 50 * 1024 * 1024;
const DELETE_FLOOR = 10;
export const CONFIG = ".nib/config.json";
export const SMART = ".nib/smart.json";
export const PROPERTIES = ".nib/properties.json";   // types and select colours of note properties
const shared = (path) => path === CONFIG || path === PROPERTIES || path === SMART;   // last writer wins, no conflict copy

/** Tests (and local development) can point the Drive calls at a mock server. */
const devUrls = () => {
  try { return /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? JSON.parse(localStorage.getItem("nib.dev.drive") || "null") : null; } catch { return null; }
};
const urls = () => ({ ...DEFAULTS, ...(globalThis.__NIB_DRIVE__ || devUrls() || {}) });

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Notes, image attachments and the shared settings file. Everything else stays local. */
export function wanted(rel) {
  if (shared(rel) || isPath(rel)) return true;
  const parts = rel.split("/");
  if (parts.some((p) => !p || !component(p) || p === "." || p === ".." || /[\\:\0]/.test(p))) return false;
  const name = parts[parts.length - 1].toLowerCase();
  if (parts[0] === ".attachments") return parts.length === 2 && [".png", ".jpg", ".webp", ".gif", ".svg"].some((e) => name.endsWith(e));
  return !parts.some((p) => p.startsWith(".")) && name.endsWith(".md");
}

/** Decides what to do for every path. `local`: path → md5, `remote`: path → {id, md5}, `base`: path → {id, md5} after the last sync. */
export function plan(local, remote, base) {
  const paths = [...new Set([...Object.keys(local), ...Object.keys(remote), ...Object.keys(base)])].sort();
  const out = [];
  for (const path of paths) {
    const l = local[path], r = remote[path], b = base[path];
    if (l !== undefined && r && l === r.md5) out.push({ kind: "link", path, file: r });
    else if (l !== undefined && r && b) {
      const [lc, rc] = [l !== b.md5, r.md5 !== b.md5];
      if (lc && !rc) out.push({ kind: "updateRemote", path, id: r.id });
      else if (!lc && rc) out.push({ kind: "download", path, file: r });
      else out.push({ kind: "conflict", path, file: r });
    } else if (l !== undefined && r) out.push({ kind: "conflict", path, file: r });
    else if (l !== undefined && b) out.push(l === b.md5 ? { kind: "deleteLocal", path } : { kind: "upload", path });
    else if (l !== undefined) out.push({ kind: "upload", path });
    else if (r && b) out.push(r.md5 === b.md5 ? { kind: "trashRemote", path, id: r.id } : { kind: "download", path, file: r });
    else if (r) out.push({ kind: "download", path, file: r });
    else out.push({ kind: "forget", path });
  }
  return out;
}

const pad = (n) => String(n).padStart(2, "0");
const stamp = (ms) => { const t = new Date(ms); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}${pad(t.getMinutes())}`; };

/** `Notes/Plan.md` → `Notes/Plan (Drive conflict 2026-12-20 1805).md`, unique among `taken`. */
export function conflictName(rel, ms, taken) {
  const i = rel.lastIndexOf("/");
  const dir = i < 0 ? "" : rel.slice(0, i), file = rel.slice(i + 1);
  const dot = file.lastIndexOf(".");
  const stem = dot < 0 ? file : file.slice(0, dot), ext = dot < 0 ? "" : file.slice(dot + 1);
  for (let n = 0; ; n++) {
    const name = `${stem} (Drive conflict ${stamp(ms)}${n ? ` ${n + 1}` : ""}).${ext}`;
    const full = dir ? `${dir}/${name}` : name;
    if (!taken(full)) return full;
  }
}

// ───────────────────────────── local side ─────────────────────────────

// file record -> md5. A record is replaced on every write, so hashing happens once per version, not every sync cycle.
const textHashes = new WeakMap();

/** The vault as the sync engine sees it: paths, md5 of the bytes, read and write. */
export class LocalFiles {
  constructor(vault) { this.v = vault; this.cache = new Map(); }

  async scan() {
    const out = {};
    for (const [path, rec] of this.v.files) {
      if (!wanted(path)) continue;
      let h = textHashes.get(rec);
      if (!h) textHashes.set(rec, (h = md5(rec.text)));
      out[path] = h;
    }
    for (const [path, rec] of this.v.bins) {
      if (!wanted(path)) continue;
      const key = path + "\0" + rec.mtime;
      let h = this.cache.get(key);
      if (!h) {
        const bytes = await this.v.store.getBin(path);
        if (!bytes || bytes.length > MAX_FILE) continue;
        h = md5(bytes);
        this.cache.set(key, h);
      }
      out[path] = h;
    }
    if (this.cache.size > 5000) this.cache.clear();
    return out;
  }

  /** md5 of the file as it is now, undefined when there is none. */
  async hash(path) {
    if (path.startsWith(".attachments/")) { const b = await this.v.store.getBin(path); return b ? md5(b) : undefined; }
    const t = this.v.readText(path);
    return t == null ? undefined : md5(t);
  }

  async read(path) {
    if (path.startsWith(".attachments/")) { const b = await this.v.store.getBin(path); if (!b) throw new Error("file is gone"); return b; }
    const t = this.v.readText(path);
    if (t == null) throw new Error("file is gone");
    return enc.encode(t);
  }

  async write(path, bytes) {
    this.v.stale = true;
    if (path.startsWith(".attachments/")) { await this.v.saveBin(path.slice(".attachments/".length), bytes); return; }
    let text;
    try { text = dec.decode(bytes); } catch { throw new Error("not valid UTF-8 text"); }
    this.v.writeText(path, text);
    this.v.stale = true;
  }

  exists(path) { return this.v.files.has(path) || this.v.bins.has(path); }

  /** Sync deletions go to the vault's `.trash` (never lost), attachments are simply removed. */
  async discard(path, nowMs) {
    this.v.stale = true;
    if (path.startsWith(".attachments/")) { this.v.remove(path); return; }
    this.v.relocate(path, `.trash/sync-${Math.floor(nowMs / 1000)}/${path}`);
  }
}

// ───────────────────────────── the cycle ─────────────────────────────

/** One sync pass. `base` is updated in place for every path that finished cleanly. */
export async function runCycle(local, remote, base, nowMs = Date.now()) {
  const here = await local.scan();
  const listed = await remote.list();
  const actions = plan(here, listed, base);
  const rep = { uploaded: 0, downloaded: 0, conflicts: 0, deleted: 0, errors: [], warning: "" };

  const deletions = actions.filter((a) => a.kind === "deleteLocal" || a.kind === "trashRemote").length;
  const tracked = Math.max(Object.keys(base).length, 1);
  const brake = deletions > DELETE_FLOOR && deletions * 3 > tracked;
  if (brake) rep.warning = `${deletions} deletions were not applied because they would remove most of your notes. Check both sides, then sync again.`;

  // conflict view: keep the common ancestor of every conflict, and afterwards the text of everything in step
  for (const a of actions) if (a.kind === "conflict" && base[a.path]) keepAncestor(local.v, base[a.path].md5, a.file.md5);

  const taken = new Set(Object.keys(here));
  for (const a of actions) {
    try {
      switch (a.kind) {
        case "link": base[a.path] = { md5: a.file.md5, id: a.file.id }; break;
        case "upload": {
          const data = await local.read(a.path);
          const f = await remote.create(a.path, data);
          base[a.path] = { md5: md5(data), id: f.id };
          rep.uploaded++;
          break;
        }
        case "updateRemote": {
          const data = await local.read(a.path);
          const f = await remote.update(a.id, data);
          base[a.path] = { md5: md5(data), id: f.id };
          rep.uploaded++;
          break;
        }
        case "download": {
          const data = await remote.download(a.file.id);
          if (md5(data) !== a.file.md5) throw new Error("download was corrupted");
          // edited while we were busy: leave it, the next pass sees both sides changed and keeps both
          if ((await local.hash(a.path)) !== here[a.path]) {
            if (here[a.path] === undefined) throw new Error("a file appeared here while syncing; it was not overwritten");
            break;
          }
          await local.write(a.path, data);
          base[a.path] = { md5: a.file.md5, id: a.file.id };
          rep.downloaded++;
          break;
        }
        case "conflict": {
          if (shared(a.path)) {
            // settings and smart folders: last writer wins, no conflict copy
            const data = await local.read(a.path);
            const f = await remote.update(a.file.id, data);
            base[a.path] = { md5: md5(data), id: f.id };
            rep.uploaded++;
            break;
          }
          // keep this side at the path, save the Drive version next to it, then upload this side
          const theirs = await remote.download(a.file.id);
          if (md5(theirs) !== a.file.md5) throw new Error("download was corrupted");
          // annotation records merge field by field: nothing is lost and no copy is needed
          if (isPath(a.path)) {
            const merged = mergeBytes(await local.read(a.path), theirs);
            if (merged) {
              if ((await local.hash(a.path)) !== here[a.path]) break;
              await local.write(a.path, merged);
              const f = await remote.update(a.file.id, merged);
              base[a.path] = { md5: md5(merged), id: f.id };
              rep.uploaded++;
              break;
            }
          }
          const copy = conflictName(a.path, nowMs, (p) => taken.has(p) || local.exists(p));
          await local.write(copy, theirs);
          taken.add(copy);
          const data = await local.read(a.path);
          const f = await remote.update(a.file.id, data);
          base[a.path] = { md5: md5(data), id: f.id };
          rep.conflicts++;
          break;
        }
        case "deleteLocal":
          if (brake) break;
          if ((await local.hash(a.path)) !== here[a.path]) break;   // edited meanwhile: the next pass uploads it
          await local.discard(a.path, nowMs);
          delete base[a.path];
          rep.deleted++;
          break;
        case "trashRemote":
          if (brake) break;
          await remote.trash(a.id);
          delete base[a.path];
          rep.deleted++;
          break;
        case "forget": delete base[a.path]; break;
      }
    } catch (e) {
      rep.errors.push(`${a.path}: ${e.message || e}`);
    }
  }
  settle(local.v, base);
  return rep;
}

// ───────────────────────────── Google Drive ─────────────────────────────

const q = encodeURIComponent;
const lit = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class GoogleAuth {
  /** `cfg`: { clientId, clientSecret, refreshToken } as carried by the Nib account. */
  constructor(cfg) { this.cfg = cfg; this.token = ""; this.until = 0; }
  async access() {
    if (this.token && Date.now() < this.until) return this.token;
    const { clientId, clientSecret, refreshToken } = this.cfg;
    if (!refreshToken) throw new Error("Not connected");
    const body = new URLSearchParams({ client_id: clientId, grant_type: "refresh_token", refresh_token: refreshToken });
    if (clientSecret) body.set("client_secret", clientSecret);
    const r = await fetch(urls().token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    const v = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (v.error === "invalid_grant") { const e = new Error("Google sign-in expired. Connect again on the desktop app and sign in here again."); e.expired = true; throw e; }
      throw new Error(`Google sign-in failed (${v.error_description || v.error || r.status})`);
    }
    this.token = v.access_token;
    this.until = Date.now() + Math.max(60, (v.expires_in || 3000) - 60) * 1000;
    return this.token;
  }
  forget() { this.token = ""; this.until = 0; }
}

export class Drive {
  // `guard` runs before every request and throws when this tab must not touch Drive any more.
  constructor(auth, guard = null) { this.auth = auth; this.guard = guard; this.root = ""; this.dirs = new Map(); }

  async send(url, init = {}) {
    let wait = 500;
    for (let attempt = 0; attempt < 4; attempt++) {
      await this.guard?.();
      let r;
      try {
        r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${await this.auth.access()}` } });
      } catch (e) {
        if (e.expired) throw e;
        if (attempt === 3) throw new Error("Cannot reach Google Drive. Check your connection.");
        await sleep(wait); wait *= 3; continue;
      }
      if (r.status === 429 || r.status >= 500) { if (attempt === 3) throw new Error(`Google Drive is unavailable (${r.status})`); }
      else if (r.status === 401) { if (attempt === 0) { this.auth.forget(); continue; } throw new Error("Google rejected the sign-in. Sign in again."); }
      else if (!r.ok) { const b = await r.json().catch(() => ({})); throw new Error(`Google Drive error ${r.status}: ${b.error?.message || "request failed"}`); }
      else return r;
      await sleep(wait); wait *= 3;
    }
    throw new Error("Google Drive request failed");
  }
  async json(url, init) { return (await this.send(url, init)).json(); }

  async listChildren(parent) {
    const out = [];
    let page = "";
    for (;;) {
      const query = `'${lit(parent)}' in parents and trashed = false`;
      const url = `${urls().api}/files?q=${q(query)}&fields=${q("nextPageToken,files(id,name,mimeType,md5Checksum)")}&pageSize=1000&orderBy=createdTime${page ? `&pageToken=${q(page)}` : ""}`;
      const v = await this.json(url);
      out.push(...(v.files || []));
      if (!v.nextPageToken) return out;
      page = v.nextPageToken;
    }
  }
  async findFolder(parent, name) {
    const query = `'${lit(parent)}' in parents and name = '${lit(name)}' and mimeType = '${FOLDER}' and trashed = false`;
    const v = await this.json(`${urls().api}/files?q=${q(query)}&fields=${q("files(id)")}&pageSize=1`);
    return v.files?.[0]?.id ?? null;
  }
  async makeFolder(parent, name) {
    const v = await this.json(`${urls().api}/files?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) });
    if (!v.id) throw new Error("Drive returned no folder id");
    return v.id;
  }
  async folder(parent, name) { return (await this.findFolder(parent, name)) ?? (await this.makeFolder(parent, name)); }

  /** `Nib/<vault name>` on the user's Drive (created on first use, shared by every device with the same vault name). */
  async open(vaultName) {
    const app = await this.folder("root", "Nib");
    this.root = await this.folder(app, vaultName);
    return this;
  }

  /** The vault folders below `Nib` (what other devices created). */
  static async vaults(auth) {
    const d = new Drive(auth);
    const app = await d.findFolder("root", "Nib");
    if (!app) return [];
    return (await d.listChildren(app)).filter((f) => f.mimeType === FOLDER).map((f) => f.name).sort();
  }

  async ensureDir(relDir) {
    if (!relDir) return this.root;
    if (this.dirs.has(relDir)) return this.dirs.get(relDir);
    const i = relDir.lastIndexOf("/");
    const parent = await this.ensureDir(i < 0 ? "" : relDir.slice(0, i));
    const id = await this.folder(parent, i < 0 ? relDir : relDir.slice(i + 1));
    this.dirs.set(relDir, id);
    return id;
  }

  async list() {
    const files = {};
    const queue = [[this.root, ""]];
    this.dirs.clear();
    while (queue.length) {
      const [id, rel] = queue.pop();
      for (const f of await this.listChildren(id)) {
        if (!f.name) continue;
        const path = rel ? `${rel}/${f.name}` : f.name;
        if (f.mimeType === FOLDER) {
          if (!f.name.includes("/") && component(f.name) && f.name !== "." && f.name !== "..") {
            if (!this.dirs.has(path)) this.dirs.set(path, f.id);
            queue.push([f.id, path]);
          }
        } else if (wanted(path) && f.md5Checksum) {
          if (!files[path]) files[path] = { id: f.id, md5: f.md5Checksum };   // duplicates: the oldest wins (listed by creation time)
        }
      }
    }
    return files;
  }

  async create(rel, data) {
    const i = rel.lastIndexOf("/");
    const parent = await this.ensureDir(i < 0 ? "" : rel.slice(0, i));
    const name = i < 0 ? rel : rel.slice(i + 1);
    const boundary = "nib" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent] })}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`);
    const tail = enc.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + data.length + tail.length);
    body.set(head); body.set(data, head.length); body.set(tail, head.length + data.length);
    const v = await this.json(`${urls().upload}/files?uploadType=multipart&fields=id,md5Checksum`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
    return fileOf(v);
  }
  async update(id, data) {
    const v = await this.json(`${urls().upload}/files/${q(id)}?uploadType=media&fields=id,md5Checksum`, { method: "PATCH", headers: { "Content-Type": "application/octet-stream" }, body: data });
    return fileOf(v);
  }
  async download(id) {
    const r = await this.send(`${urls().api}/files/${q(id)}?alt=media`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length > MAX_FILE) throw new Error("File is too large to sync");
    return bytes;
  }
  async trash(id) {
    await this.json(`${urls().api}/files/${q(id)}?fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: '{"trashed":true}' });
  }
}

function fileOf(v) {
  if (!v.id) throw new Error("Drive returned no file id");
  return { id: v.id, md5: v.md5Checksum || "" };
}
