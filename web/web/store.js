// IndexedDB persistence for the web vault. Keys are `<vault>\0<path>`, so several vaults share one database.
const DB = "nib-web";
const sep = "\0";

let dbp;
function db() {
  dbp ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore("files");     // text files: notes, settings, trash
      d.createObjectStore("bins");      // attachment bytes
      d.createObjectStore("binmeta");   // attachment paths + mtimes (small, loaded at start)
      d.createObjectStore("meta");      // everything else: dirs, sync state, google access
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

const wrap = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
async function idb(stores, mode, fn) {
  const d = await db();
  const t = d.transaction(stores, mode);
  const done = new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error); });
  const out = await fn(...[].concat(stores).map((s) => t.objectStore(s)));
  await done;
  return out;
}
const range = (vault) => IDBKeyRange.bound(vault + sep, vault + sep + "\uffff");

export const meta = {
  get: (key) => idb("meta", "readonly", (s) => wrap(s.get(key))),
  set: (key, value) => idb("meta", "readwrite", (s) => wrap(s.put(value, key))),
  del: (key) => idb("meta", "readwrite", (s) => wrap(s.delete(key))),
};

/** Deletes everything this device stored (sign-out on a shared device). */
export async function wipeAll() {
  const d = await db();
  d.close();
  dbp = null;
  await new Promise((resolve) => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
}

export class IdbStore {
  constructor(vault) { this.vault = vault; }
  key(path) { return this.vault + sep + path; }

  async load() {
    const v = this.vault;
    const files = await idb("files", "readonly", async (s) => {
      const keys = await wrap(s.getAllKeys(range(v)));
      const vals = await wrap(s.getAll(range(v)));
      return keys.map((k, i) => ({ path: String(k).slice(v.length + 1), ...vals[i] }));
    });
    const bins = await idb("binmeta", "readonly", async (s) => {
      const keys = await wrap(s.getAllKeys(range(v)));
      const vals = await wrap(s.getAll(range(v)));
      return keys.map((k, i) => ({ path: String(k).slice(v.length + 1), mtime: vals[i] }));
    });
    const dirs = (await meta.get("dirs" + sep + v)) || [];
    return { files, bins, dirs };
  }

  put(path, rec) { return idb("files", "readwrite", (s) => wrap(s.put({ text: rec.text, mtime: rec.mtime, created: rec.created }, this.key(path)))); }
  del(path) {
    return idb(["files", "bins", "binmeta"], "readwrite", (f, b, m) => Promise.all([wrap(f.delete(this.key(path))), wrap(b.delete(this.key(path))), wrap(m.delete(this.key(path)))]));
  }
  putBin(path, bytes, mtime) {
    return idb(["bins", "binmeta"], "readwrite", (b, m) => Promise.all([wrap(b.put(bytes, this.key(path))), wrap(m.put(mtime, this.key(path)))]));
  }
  async getBin(path) {
    const v = await idb("bins", "readonly", (s) => wrap(s.get(this.key(path))));
    return v ? new Uint8Array(v) : null;
  }
  setDirs(dirs) { return meta.set("dirs" + sep + this.vault, dirs); }

  /** Forgets the whole vault on this device. */
  async destroy() {
    const v = this.vault;
    await idb(["files", "bins", "binmeta"], "readwrite", (f, b, m) => Promise.all([f, b, m].map((s) => wrap(s.delete(range(v))))));
    await meta.del("dirs" + sep + v);
  }
}
