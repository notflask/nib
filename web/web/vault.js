// The web vault: the same model as the desktop app (a tree of Markdown files), kept in memory and mirrored to a store
// (IndexedDB in the browser, a Map in tests). Ids are indices into `notes`, which only ever grows.
import * as core from "./vault-core.js";
import { mapValues } from "./front-core.js";

const TRASH = ".trash";
const MAX_NOTE = 32 * 1024 * 1024;

const dirOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const baseOf = (p) => p.slice(p.lastIndexOf("/") + 1);
const hidden = (p) => p.split("/").some((c) => c.startsWith("."));
const isNote = (p) => p.toLowerCase().endsWith(".md");

// note -> { body, targets }: backlinks look at every note, parsing each one only when its text changed
const linkCache = new WeakMap();
function linkTargets(n) {
  let c = linkCache.get(n);
  if (c?.body !== n.body) linkCache.set(n, (c = { body: n.body, targets: new Set(core.wikilinks(n.body).map((t) => t.toLowerCase())) }));
  return c.targets;
}

export class VaultError extends Error {}
const fail = (m) => { throw new VaultError(m); };

/** In-memory store, the shape every store has. IndexedDB version lives in store.js. */
export class MemStore {
  constructor() { this.text = new Map(); this.bin = new Map(); this.dirs = new Set(); }
  async load() { return { files: [...this.text].map(([path, r]) => ({ path, ...r })), bins: [...this.bin].map(([path, r]) => ({ path, mtime: r.mtime })), dirs: [...this.dirs] }; }
  async put(path, rec) { this.text.set(path, { ...rec }); }
  async del(path) { this.text.delete(path); this.bin.delete(path); }
  async putBin(path, bytes, mtime) { this.bin.set(path, { bytes, mtime }); }
  async getBin(path) { return this.bin.get(path)?.bytes ?? null; }
  async setDirs(dirs) { this.dirs = new Set(dirs); }
}

export class Vault {
  constructor(name, store) {
    this.name = name;
    this.store = store;
    this.files = new Map();   // path -> { text, mtime, created }
    this.bins = new Map();    // .attachments/<name> -> { mtime }
    this.dirs = new Set();    // folders that exist without notes
    this.notes = [];
    this.generation = 1 + Math.floor(Math.random() * 1e6);
    this.stale = false;   // files changed underneath (by sync): the next rescan has work to do
    this.queue = Promise.resolve();
    this.unsaved = new Set();   // paths whose last store write has not succeeded
  }

  static async open(name, store) {
    const v = new Vault(name, store);
    const d = await store.load();
    for (const f of d.files) v.files.set(f.path, { text: f.text, mtime: f.mtime, created: f.created ?? f.mtime });
    for (const b of d.bins) v.bins.set(b.path, { mtime: b.mtime });
    for (const dir of d.dirs) v.dirs.add(dir);
    v.notes = v.scan(false).concat(v.scanTrash());
    return v;
  }

  /** Waits for pending writes to reach the store, retries the failed ones and throws if some still cannot be saved. */
  async flush() {
    await this.queue;
    if (!this.unsaved.size) return;
    // writes before deletes: a moved note must be stored at its new path before the old one goes
    await this.persist(...[...this.unsaved].sort((a, b) => this.files.has(b) - this.files.has(a)));
    if (this.unsaved.size) fail("Could not save to this device. Its storage may be full.");
  }
  /** Makes the store match memory for `paths`, in order. A failure stops there, so a later delete cannot lose data. */
  persist(...paths) {
    for (const p of paths) this.unsaved.add(p);
    this.queue = this.queue.then(async () => {
      for (const p of paths) {
        const rec = this.files.get(p);
        if (rec) await this.store.put(p, rec);
        else if (!this.bins.has(p)) await this.store.del(p);
        this.unsaved.delete(p);
      }
    }).catch((e) => console.error("[store]", e));
    return this.queue;
  }

  // ───────────── files ─────────────

  readText(path) { return this.files.get(path)?.text ?? null; }
  writeText(path, text) {
    if (text.length > MAX_NOTE) fail("The note is too large");
    const old = this.files.get(path);
    const rec = { text, mtime: Date.now(), created: old?.created ?? Date.now() };
    this.files.set(path, rec);
    this.persist(path);
    return rec;
  }
  remove(path) {
    this.files.delete(path);
    this.bins.delete(path);
    this.persist(path);
  }
  relocate(from, to) {
    const rec = this.files.get(from);
    if (!rec) fail("missing file");
    this.files.delete(from);
    this.files.set(to, rec);
    this.persist(to, from);
  }
  saveDirs() { const d = [...this.dirs]; this.queue = this.queue.then(() => this.store.setDirs(d)).catch((e) => console.error("[store]", e)); }

  // ───────────── notes from files ─────────────

  makeNote(path, trashed = false) {
    const rec = this.files.get(path);
    const [front, body] = core.splitFront(rec.text);
    let folder = dirOf(path);
    if (trashed) { const rest = folder.slice(TRASH.length + 1); const i = rest.indexOf("/"); folder = i < 0 ? "" : rest.slice(i + 1); }
    return { unread: false, path, folder, title: baseOf(path).replace(/\.md$/i, ""), front, body, created: rec.created, modified: rec.mtime, trashed, revision: rec.text };
  }

  paths() { return [...this.files.keys()].sort().filter((p) => isNote(p) && !hidden(p)); }
  scan() { return this.paths().map((p) => this.makeNote(p)); }
  scanTrash() {
    const out = [];
    for (const p of [...this.files.keys()].sort()) if (isNote(p) && p.startsWith(TRASH + "/")) out.push(this.makeNote(p, true));
    return out;
  }

  /** Picks up files that changed underneath (after a sync). Returns the indices that changed. `protect` has unsaved edits. */
  rescan(protect = null) {
    if (!this.stale) return [];
    this.stale = false;
    const changed = [];
    const seen = new Set();
    const at = new Map();   // path -> index of the live note
    this.notes.forEach((n, i) => { if (!n.trashed && !at.has(n.path)) at.set(n.path, i); });
    for (const path of this.paths()) {
      seen.add(path);
      const i = at.get(path) ?? -1;
      // a note whose file still is what it was read from is not parsed again
      if (i >= 0 && this.notes[i].revision === this.files.get(path).text) continue;
      const d = this.makeNote(path);
      if (i < 0) { this.notes.push(d); changed.push(this.notes.length - 1); continue; }
      const n = this.notes[i];
      if (i === protect) { if (n.revision !== d.revision) this.stale = true; continue; }   // picked up by a later rescan
      if (n.revision !== d.revision) {
        Object.assign(n, { body: d.body, front: d.front, modified: d.modified, created: d.created, revision: d.revision });
        changed.push(i);
      }
    }
    this.notes.forEach((n, i) => {
      if (n.trashed || seen.has(n.path)) return;
      if (i === protect) this.stale = true;
      else { n.trashed = true; changed.push(i); }
    });
    return changed;
  }

  // ───────────── folders ─────────────

  folderExists(f) { return f === "" || this.folders().includes(f); }
  folders() {
    const set = new Set();
    const add = (f) => { for (let p = f; p; p = dirOf(p)) set.add(p); };
    for (const d of this.dirs) add(d);
    for (const n of this.notes) if (!n.trashed) add(n.folder);
    return [...set].filter((f) => core.validFolder(f, () => true)).sort();
  }
  checkFolder(folder) {
    if (!core.validFolder(folder, (p) => this.folders().includes(p))) fail("invalid notebook name");
  }

  // ───────────── operations ─────────────

  /** A file other than `own` has this path. Case is ignored: the desktop disks this vault syncs with ignore it too. */
  taken(path, own = null) {
    const p = path.toLowerCase();
    return [...this.files.keys()].some((k) => k !== own && k.toLowerCase() === p);
  }

  uniqueTitle(folder, base) {
    let title = base, n = 1;
    const taken = (t) => this.taken(folder ? `${folder}/${t}.md` : `${t}.md`);
    while (taken(title)) { n++; title = `${base} ${n}`; }
    return title;
  }

  createWithContent(folder, base, body = "", tags = null) {
    this.checkFolder(folder);
    base = core.cleanTitle(base) || "Untitled";
    const title = this.uniqueTitle(folder, base);
    const path = folder ? `${folder}/${title}.md` : `${title}.md`;
    let front = "";
    if (tags) { const clean = core.cleanTags(tags); if (!clean) fail("invalid tags"); front = core.setTags(front, clean); }
    const rec = this.writeText(path, core.serialize(front, body));
    const note = { unread: false, path, folder, title, front, body, created: rec.created, modified: rec.mtime, trashed: false, revision: rec.text };
    this.notes.push(note);
    return this.notes.length - 1;
  }
  create(folder, title = "Untitled") { return this.createWithContent(folder, title, "", null); }

  save(i) {
    const n = this.notes[i];
    if (n.trashed) fail("note is in the trash");
    this.checkFolder(n.folder);
    // like the desktop app: never write over a version this note was not loaded from (main.js recovers from "conflict")
    if (this.readText(n.path) !== n.revision) fail("save conflict: the note changed underneath");
    const data = core.serialize(n.front, n.body);
    const rec = this.writeText(n.path, data);
    n.modified = rec.mtime;
    n.revision = data;
  }

  /** Replaces the front matter, if it is still `expect` and cannot be mistaken for part of the body. */
  setFront(i, expect, front) {
    const n = this.notes[i], old = n.front;
    if (old !== expect) fail("save conflict: the properties changed");
    const [head, body] = core.splitFront(core.serialize(front, n.body));
    const trim = (s) => s.replace(/[\r\n]+$/, "");
    if (body !== n.body || trim(head) !== trim(front)) fail("invalid properties");
    n.front = front;
    try { this.save(i); } catch (e) { n.front = old; throw e; }
  }

  writeBody(i, body) {
    const old = this.notes[i].body;
    this.notes[i].body = body;
    try { this.save(i); } catch (e) { this.notes[i].body = old; throw e; }
  }

  findTitle(title) {
    const t = title.trim().toLowerCase();
    return this.notes.findIndex((n) => !n.trashed && n.title.toLowerCase() === t);
  }

  /** Every [[link]] between two notes outside the Trash, as [from, to]: the graph view's edges. */
  linkEdges() {
    const titles = new Map();
    this.notes.forEach((n, i) => { const t = n.title.toLowerCase(); if (!n.trashed && !titles.has(t)) titles.set(t, i); });
    const out = [];
    this.notes.forEach((n, i) => {
      if (n.trashed) return;
      for (const link of core.wikilinks(n.body)) { const j = titles.get(link.toLowerCase()); if (j !== undefined && j !== i) out.push([i, j]); }
    });
    return out;
  }

  backlinks(i) {
    const title = this.notes[i].title.toLowerCase();
    const out = [];
    const isTitle = (t) => this.findTitle(t) >= 0;
    this.notes.forEach((n, j) => { if (j !== i && !n.trashed && [...linkTargets(n)].some((t) => core.pointsTo(t, title, isTitle))) out.push(j); });
    return out;
  }

  /** Renames the file. Returns false (and changes nothing) when the name is empty or taken. */
  rename(i, title) {
    title = core.cleanTitle(title);
    const n = this.notes[i];
    if (n.trashed || !title || title === n.title) return false;
    const target = n.folder ? `${n.folder}/${title}.md` : `${title}.md`;
    if (this.taken(target, n.path)) return false;
    this.relocate(n.path, target);
    n.path = target;
    const old = n.title;
    n.title = title;
    if (this.findTitle(old) >= 0 && this.findTitle(old) !== i) return true;   // another note still answers to the old title
    const failed = [];
    const titles = new Set(this.notes.filter((x) => !x.trashed).map((x) => x.title.toLowerCase()));
    const isTitle = (t) => titles.has(t.toLowerCase());
    this.notes.forEach((m, j) => {
      if (m.trashed) return;
      const text = this.readText(m.path);   // the current file, which sync may have changed
      if (text == null) return;
      const [front, body] = core.splitFront(text);
      // properties that are a link to the note (`parent: "[[Old]]"`) follow it too
      const relinked = mapValues(front, (v) => (/^\[\[[^\]]*\]\]$/.test(v) ? core.rewriteLinks(v, old, title, isTitle) : null));
      const inBody = core.wikilinks(body).some((t) => core.pointsTo(t, old.toLowerCase(), isTitle));
      if (!inBody && relinked === front) return;
      Object.assign(m, { front: relinked, body, revision: text });
      try {
        const rewritten = inBody ? core.rewriteLinks(m.body, old, title, isTitle) : body;
        if (rewritten == null) fail("too large");
        this.writeBody(j, rewritten);
      } catch (e) { failed.push(`${m.path} (${e.message})`); }
    });
    if (failed.length) fail(`Renamed, but backlink updates failed for ${failed.join(", ")}`);
    return true;
  }

  trash(i) {
    const n = this.notes[i];
    if (n.trashed) fail("already in the trash");
    const name = baseOf(n.path);
    let dest = `${TRASH}/${name}`;
    if (n.folder || this.files.has(dest)) {
      for (let slot = 1; ; slot++) {
        dest = `${TRASH}/slot-${slot}/${n.folder ? n.folder + "/" : ""}${name}`;
        if (!this.files.has(dest)) break;
      }
    }
    this.relocate(n.path, dest);
    n.path = dest;
    n.trashed = true;
  }

  restore(i) {
    const n = this.notes[i];
    if (!n.trashed || !n.path.startsWith(TRASH + "/")) fail("not in the trash");
    this.checkFolder(n.folder);
    let dest = n.folder ? `${n.folder}/${n.title}.md` : `${n.title}.md`;
    for (let k = 2; this.files.has(dest); k++) dest = (n.folder ? `${n.folder}/` : "") + `${n.title} (restored ${k}).md`;
    this.relocate(n.path, dest);
    n.title = baseOf(dest).replace(/\.md$/i, "");
    n.path = dest;
    n.trashed = false;
  }

  setStatus(i, s) {
    if (!(s >= 0 && s <= 4)) fail("invalid status");
    const n = this.notes[i], old = n.front;
    n.front = core.setStatus(n.front, s);
    try { this.save(i); } catch (e) { n.front = old; throw e; }
  }

  updateMeta(i, tags, pinned) {
    const n = this.notes[i], old = n.front;
    try {
      if (pinned != null) n.front = core.frontSet(n.front, "pinned", pinned ? "true" : null);
      if (tags != null) {
        const clean = core.cleanTags(tags);
        if (!clean) fail("invalid tags");
        n.front = core.setTags(n.front, clean);
      }
      this.save(i);
    } catch (e) { n.front = old; throw e; }
  }

  moveTo(i, folder) {
    const n = this.notes[i];
    this.checkFolder(folder);
    if (!this.folderExists(folder)) fail("invalid notebook: it does not exist");
    if (n.trashed) fail("note is in the trash");
    if (n.folder === folder) return;
    const dest = folder ? `${folder}/${n.title}.md` : `${n.title}.md`;
    if (this.files.has(dest)) fail("a note with this title exists there");
    this.relocate(n.path, dest);
    n.path = dest;
    n.folder = folder;
  }

  /** Missing source creates a notebook. Missing destination moves the whole tree to the trash. */
  changeFolder(from, to) {
    if (from === "" || to === "") fail("invalid notebook name");
    if (to != null) this.checkFolder(to);
    if (from == null) {
      if (to == null) fail("invalid notebook name");
      if (this.folders().includes(to)) fail("exists");
      if (!this.folderExists(dirOf(to))) fail("parent missing");
      this.dirs.add(to);
      this.saveDirs();
      return;
    }
    this.checkFolder(from);
    if (!this.folders().includes(from)) fail("missing notebook");
    let dst;
    if (to != null) {
      if (to === from || to.startsWith(from + "/") || !this.folderExists(dirOf(to)) || this.folders().includes(to)) fail("invalid notebook name");
      dst = to;
    } else {
      dst = `${TRASH}/tree-${Math.random().toString(36).slice(2)}/${from}`;
    }
    const inTree = (p) => p === from || p.startsWith(from + "/");
    const moved = (p) => dst + p.slice(from.length);
    for (const p of [...this.files.keys()]) if (!p.startsWith(".") && inTree(dirOf(p))) this.relocate(p, moved(p));
    for (const n of this.notes) {
      if (n.trashed || !inTree(dirOf(n.path))) continue;
      n.path = moved(n.path);
      if (to != null) n.folder = dirOf(n.path); else n.trashed = true;
    }
    this.dirs = new Set([...this.dirs].filter((d) => !inTree(d)).concat(to != null ? [...this.dirs].filter(inTree).map(moved) : []));
    this.saveDirs();
  }

  // ───────────── attachments ─────────────

  async saveBin(name, bytes) {
    const path = `.attachments/${name}`;
    const mtime = Date.now();
    await this.store.putBin(path, bytes, mtime);
    this.bins.set(path, { mtime });
  }
  loadBin(name) { return this.store.getBin(`.attachments/${name}`); }
}
