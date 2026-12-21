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

// ── two tabs on one vault: two copies of the backend sharing the database, Web Locks and BroadcastChannel of Node ──
const stored = new Map();
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
localStorage.setItem("nib.session.v1", "{}");

/** A tab: its own backend module, and an editor that may hold unsaved text of one note. */
async function tab(file) {
  const backend = await import(pathToFileURL(file) + "?" + Math.random());
  const t = { backend, id: null, typed: null, ro: false, reloads: 0 };
  const flush = async () => {
    if (t.typed != null && !t.ro) { await backend.invoke("write", { id: t.id, body: t.typed }); t.typed = null; }
  };
  t.app = {
    save: async () => { await flush(); return true; },
    capture: () => { const out = t.typed == null ? null : { path: backend.internals.vault.notes[t.id].path, text: t.typed }; t.typed = null; return out; },
    setReadOnly: (on) => { t.ro = on; },
    reload: async () => { t.reloads++; },
  };
  t.open = async (name) => { await backend.openVault(name); backend.setApp(t.app); };
  t.text = (path) => backend.internals.vault.readText(path);
  t.close = () => backend.internals.tab.close();
  return t;
}
/** What is on the device now. */
const device_ = async (t, name, path) => (await new (t.backend.internals.vault.store.constructor)(name).load()).files.find((f) => f.path === path)?.text ?? null;
const until = async (ok) => { for (let i = 0; i < 200 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(await ok(), "timed out"); };

const tabsDir = await mkdtemp(join(tmpdir(), "nib-test-"));
const bundle = join(tabsDir, "backend.mjs");
fakeIndexedDB();
await build({ entryPoints: [fileURLToPath(new URL("../web/web/backend.js", import.meta.url))], bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], loader: { ".md": "text" }, outfile: bundle, logLevel: "silent" });

/** Tab A with a note, then tab B on the same vault. */
async function pair(name) {
  const A = await tab(bundle), B = await tab(bundle);
  await A.open(name);
  A.id = await A.backend.invoke("create", { folder: "", title: "Plan" });
  await A.backend.invoke("write", { id: A.id, body: "v1" });
  await B.open(name);
  B.id = 0;
  return [A, B];
}

await test("a second tab on the same vault is read-only", async () => {
  const [A, B] = await pair("ro");
  assert.equal(B.ro, true);
  assert.equal(A.ro, false);
  await assert.rejects(B.backend.invoke("write", { id: 0, body: "from B" }), /another tab/);
  await assert.rejects(B.backend.invoke("trash", { id: 0 }), /another tab/);
  B.backend.internals.vault.writeText("Plan.md", "around the guard");
  await assert.rejects(B.backend.internals.vault.flush());
  assert.equal(await device_(A, "ro", "Plan.md"), "v1");
  A.close(); B.close();
});

await test("handing over saves the pending text first, and the new owner sees it", async () => {
  const [A, B] = await pair("hand");
  A.typed = "typed in A, not saved yet";
  assert.equal(await B.backend.useHere(), true);
  assert.equal(B.text("Plan.md"), "typed in A, not saved yet");
  assert.equal(B.ro, false);
  assert.equal(B.reloads, 1);
  assert.equal(A.ro, true);
  await assert.rejects(A.backend.invoke("write", { id: A.id, body: "late" }), /another tab/);
  await B.backend.invoke("write", { id: 0, body: "typed in B" });
  assert.equal(await device_(A, "hand", "Plan.md"), "typed in B");
  await A.backend.wake();   // the old tab, brought to the front, shows the new state
  assert.equal(A.text("Plan.md"), "typed in B");
  A.close(); B.close();
});

await test("a tab that does not answer is taken over; its unsaved text becomes a conflict copy", async () => {
  const [A, B] = await pair("frozen");
  A.typed = "only in the frozen tab";
  A.backend.internals.tab.receive = () => {};
  const old = A.backend.internals.vault;
  assert.equal(await B.backend.useHere(), true);
  await B.backend.invoke("write", { id: 0, body: "typed in B" });
  old.writeText("Plan.md", "written after waking up");
  await assert.rejects(old.flush());
  const copy = () => [...B.backend.internals.vault.files].find(([p]) => /^Plan \(Drive conflict .*\)\.md$/.test(p));
  await until(() => copy());
  assert.equal(copy()[1].text, "only in the frozen tab");
  assert.equal(await device_(B, "frozen", "Plan.md"), "typed in B");
  assert.equal(A.ro, true);
  A.close(); B.close();
});

await test("a tab that lost the vault without hearing of it cannot write, and keeps its text", async () => {
  const [A, B] = await pair("silent");
  const vault = A.backend.internals.vault;
  await vault.store.constructor.prototype.write.call({ vault: "silent", fence: undefined }, [], (m) => { m.put("someone else", "owner\0silent"); });
  A.typed = "typed while asleep";
  await assert.rejects(A.backend.invoke("write", { id: A.id, body: "typed while asleep" }));
  assert.equal(A.ro, true);
  assert.equal(await device_(B, "silent", "Plan.md"), "v1");
  A.close();
  await B.backend.useHere();
  assert.ok([...B.backend.internals.vault.files.values()].some((r) => r.text === "typed while asleep"), "text lost");
  B.close();
});

await test("a closed tab frees the vault, and different vaults do not block each other", async () => {
  const [A, B] = await pair("closed");
  const C = await tab(bundle);
  await C.open("other vault");
  assert.equal(C.ro, false);
  A.close();
  assert.equal(await B.backend.useHere(), true);
  assert.equal(B.ro, false);
  B.close(); C.close();
});

await test("without Web Locks the tabs ask each other", async () => {
  const { TabOwner } = await import("../web/web/tabs.js");
  const log = [];
  const make = (n) => new TabOwner("no locks", { release: async () => { log.push(n + " released"); return true; }, lost: () => log.push(n + " lost") }, null);
  const a = make("a"), b = make("b");
  assert.equal(await a.claim(), true);
  assert.equal(await b.claim(), false);
  assert.equal(await b.claim(true), true);
  assert.deepEqual(log, ["a released"]);
  assert.equal(a.owner, false);
  a.receive = () => {};
  b.receive = () => {};   // b freezes
  const c = make("c");
  assert.equal(await c.claim(), true);
  a.close(); b.close(); c.close();
});

await test("an edit that started from outdated text is refused, not written over a newer one", async () => {
  const A = await tab(bundle);
  await A.open("stale base");
  const id = await A.backend.invoke("create", { folder: "", title: "Shared" });
  await A.backend.invoke("write", { id, body: "one" });
  await A.backend.invoke("write", { id, body: "one, by an agent" });   // the editor still shows "one"
  await assert.rejects(A.backend.invoke("write", { id, body: "one, typed", base: "one" }), /conflict/);
  assert.equal((await A.backend.invoke("read", { id })).body, "one, by an agent");
  await A.backend.invoke("write", { id, body: "both", base: "one, by an agent" });
  assert.equal((await A.backend.invoke("read", { id })).body, "both");
  A.close();
});

await rm(tabsDir, { recursive: true, force: true });

console.error = quiet;
drive.close?.();
if (failures.length) { console.log(`${failures.length} failed`); process.exit(1); }
console.log("web safety: all tests passed");
process.exit(0);
