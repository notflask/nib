// Data-loss regressions of the web version: sync running under the editor, a full device, renames, vault switches.
// Run: node scripts/web-safety-test.mjs   (all against in-memory fakes and the local mock Drive)
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { Vault, MemStore } from "../web/web/vault.js";
import { LocalFiles, Drive, GoogleAuth, runCycle } from "../web/web/sync.js";
import { startMockDrive } from "./mock-drive.mjs";

const failures = [];
const test = async (name, fn) => {
  try { await fn(); console.log("ok ", name); } catch (e) { failures.push(name); console.log("FAIL", name, "\n    ", String(e.message || e).split("\n")[0]); }
};
const open = async (store = new MemStore()) => Vault.open("T", store);
const quiet = console.error; console.error = () => {};   // failed store writes are logged on purpose

const drive = await startMockDrive();
globalThis.__NIB_DRIVE__ = { api: drive.url + "/drive/v3", upload: drive.url + "/upload/drive/v3", token: drive.url + "/token" };
const auth = () => new GoogleAuth({ clientId: "id", clientSecret: "s", refreshToken: "r" });
const device = async (name) => ({ v: await Vault.open(name, new MemStore()), base: {}, remote: await new Drive(auth()).open(name) });
const sync = (d) => runCycle(new LocalFiles(d.v), d.remote, d.base);

await test("a save does not overwrite text that sync wrote underneath", async () => {
  const v = await open();
  const i = v.createWithContent("", "Plan", "v1");
  await new LocalFiles(v).write("Plan.md", new TextEncoder().encode("from the other device"));
  assert.throws(() => v.writeBody(i, "v1 plus typing"), /conflict/);
  assert.equal(v.readText("Plan.md"), "from the other device");
});

await test("the protected note is reloaded by the next rescan", async () => {
  const v = await open();
  const i = v.createWithContent("", "Plan", "v1");
  await new LocalFiles(v).write("Plan.md", new TextEncoder().encode("theirs"));
  v.rescan(i);          // unsaved edits: left alone for now
  v.rescan(null);       // what conflict recovery does next
  assert.equal(v.notes[i].body, "theirs");
});

await test("rename rewrites links in the current text of other notes, not a stale copy", async () => {
  const v = await open();
  const a = v.createWithContent("", "Target", "");
  v.createWithContent("", "Linker", "[[Target]]");
  await new LocalFiles(v).write("Linker.md", new TextEncoder().encode("[[Target]] and a new line"));
  v.rename(a, "Renamed");
  assert.equal(v.readText("Linker.md"), "[[Renamed]] and a new line");
});

await test("renaming to a title that differs only in case does not replace another note", async () => {
  const store = new MemStore();
  await store.put("Plan.md", { text: "first", mtime: 1 }); await store.put("plan.md", { text: "second", mtime: 1 });
  const v = await open(store);
  v.rename(v.notes.findIndex((n) => n.title === "plan"), "Plan");
  assert.deepEqual([...v.files.values()].map((r) => r.text).sort(), ["first", "second"]);
});

await test("titles that differ only in case stay apart, as they must on a desktop disk", async () => {
  const v = await open();
  v.createWithContent("", "Plan", "first");
  const b = v.createWithContent("", "plan", "second");
  assert.equal(v.notes[b].title, "plan 2");
  assert.equal(v.rename(b, "PLAN"), false);
  assert.equal(v.rename(b, "Plan 2"), true, "changing only the case of its own title still works");
});

/** A store whose writes can be made to fail, like a full disk. Deletes still work, as they do with a full quota. */
class FullStore extends MemStore {
  full = false;
  async put(p, r) { if (this.full) throw new Error("QuotaExceededError"); return super.put(p, r); }
}

await test("a failed device write is reported by flush and retried", async () => {
  const store = new FullStore(), v = await open(store);
  const i = v.createWithContent("", "Plan", "v1");
  await v.flush();
  store.full = true;
  v.writeBody(i, "v2");
  await assert.rejects(v.flush(), /save/);
  store.full = false;
  await v.flush();
  assert.equal((await open(store)).readText("Plan.md"), "v2");
});

await test("moving a note on a full device keeps the only stored copy", async () => {
  const store = new FullStore(), v = await open(store);
  const i = v.createWithContent("", "Plan", "precious");
  await v.flush();
  store.full = true;
  v.trash(i);
  await v.flush().catch(() => {});
  const after = await open(store);   // the tab is reloaded
  assert.ok([...after.files.values()].some((r) => r.text === "precious"), "note vanished from the store");
});

/** Runs `edit` while the file is being downloaded, as typing during a sync does. */
const during = (remote, edit) => new Proxy(remote, { get: (t, k) => (k === "download" ? async (id) => { const bytes = await t.download(id); edit(); return bytes; } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });

await test("sync does not overwrite an edit made while it was downloading", async () => {
  const A = await device("race"), B = await device("race");
  A.v.createWithContent("", "Plan", "v1");
  await sync(A); await sync(B);
  A.v.writeBody(0, "from A"); await sync(A);
  const rep = await runCycle(new LocalFiles(B.v), during(B.remote, () => B.v.writeText("Plan.md", "typed on B")), B.base);
  assert.equal(B.v.readText("Plan.md"), "typed on B");
  assert.equal(rep.downloaded, 0);
  assert.equal((await sync(B)).conflicts, 1, "the next pass keeps both");
});

await test("sync does not move a note to the trash that changed while it was running", async () => {
  const A = await device("del"), B = await device("del");
  A.v.createWithContent("", "Changed", "v1"); A.v.createWithContent("", "Gone", "v1");
  await sync(A); await sync(B);
  A.v.writeBody(0, "v2"); A.v.trash(1); await sync(A);
  // "Changed" downloads first; the edit to "Gone" lands meanwhile
  await runCycle(new LocalFiles(B.v), during(B.remote, () => B.v.writeText("Gone.md", "typed on B")), B.base);
  assert.equal(B.v.readText("Gone.md"), "typed on B");
});

// ── the backend (bundled so its text imports load), with a minimal IndexedDB ──
function fakeIndexedDB() {
  const stores = new Map();
  const req = (result) => { const r = { result }; queueMicrotask(() => r.onsuccess?.()); return r; };
  const inRange = (range) => (k) => !range || (typeof range === "string" ? k === range : k >= range.lo && k <= range.hi);
  const objectStore = (name) => {
    const m = stores.get(name) || stores.set(name, new Map()).get(name);
    const keys = (r) => [...m.keys()].filter(inRange(r)).sort();
    return {
      get: (k) => req(structuredClone(m.get(k))), put: (v, k) => { m.set(k, structuredClone(v)); return req(k); },
      delete: (r) => { for (const k of keys(r)) m.delete(k); return req(); },
      getAllKeys: (r) => req(keys(r)), getAll: (r) => req(keys(r).map((k) => structuredClone(m.get(k)))),
    };
  };
  globalThis.IDBKeyRange = { bound: (lo, hi) => ({ lo, hi }) };
  globalThis.indexedDB = { open: () => req({ transaction: () => { const t = { objectStore }; setTimeout(() => t.oncomplete?.()); return t; } }) };
}

await test("switching vaults during a sync does not mix the two vaults", async () => {
  fakeIndexedDB();
  const dir = await mkdtemp(join(tmpdir(), "nib-test-"));
  try {
    await build({ entryPoints: [fileURLToPath(new URL("../web/web/backend.js", import.meta.url))], bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], loader: { ".md": "text" }, outfile: join(dir, "backend.mjs"), logLevel: "silent" });
    const backend = await import(pathToFileURL(join(dir, "backend.mjs")));
    await backend.setGoogle({ clientId: "id", clientSecret: "s", refreshToken: "r", email: "a@b.c" });
    (await backend.openVault("One")).createWithContent("", "OnlyInOne", "1");
    await backend.openVault("Two").then((v) => v.createWithContent("", "OnlyInTwo", "2"));
    await backend.openVault("One");
    const real = globalThis.fetch;   // a network slower than the local database, as in real life
    globalThis.fetch = async (...a) => { await new Promise((r) => setTimeout(r, 40)); return real(...a); };
    const running = backend.syncNow();
    await backend.openVault("Two");     // while "One" is still syncing
    await running;
    globalThis.fetch = real;
    assert.ok(drive.text("OnlyInOne.md") === "1", "vault One was not uploaded");
    assert.equal(drive.text("OnlyInTwo.md"), null, "a note of vault Two went into vault One's Drive folder");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

console.error = quiet;
drive.close?.();
if (failures.length) { console.log(`${failures.length} failed`); process.exit(1); }
console.log("web safety: all tests passed");
process.exit(0);
