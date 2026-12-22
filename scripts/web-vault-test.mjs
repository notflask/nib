// Tests for the web vault model. Run: node scripts/web-vault-test.mjs
import assert from "node:assert/strict";
import { Vault, MemStore } from "../web/web/vault.js";

const v = await Vault.open("T", new MemStore());
const a = v.create("");
assert.equal(v.notes[a].title, "Untitled");
assert.equal(v.create(""), 1);
assert.equal(v.notes[1].title, "Untitled 2");
v.writeBody(a, "hello [[Untitled 2]]");
assert.equal(v.readText("Untitled.md"), "hello [[Untitled 2]]");

// folders
v.changeFolder(null, "Work");
assert.deepEqual(v.folders(), ["Work"]);
assert.throws(() => v.changeFolder(null, "A/B"), /parent/);
v.changeFolder(null, "Work/Plans");
const n = v.createWithContent("Work/Plans", "Roadmap", "x", ["a", "b"]);
assert.equal(v.notes[n].path, "Work/Plans/Roadmap.md");
assert.match(v.readText("Work/Plans/Roadmap.md"), /^---\ntags: a, b\n---\n\nx$/);

// rename rewrites backlinks
assert.equal(v.rename(1, "Second"), true);
assert.equal(v.notes[a].body, "hello [[Second]]");
assert.equal(v.rename(1, "Untitled"), false, "name taken");
assert.equal(v.rename(1, ""), false);

// meta
v.updateMeta(n, ["z"], true);
assert.deepEqual([v.notes[n].front.includes("pinned: true")], [true]);
v.setStatus(n, 3);
assert.match(v.readText("Work/Plans/Roadmap.md"), /status: done/);

// move, trash, restore
v.moveTo(n, "Work");
assert.equal(v.notes[n].path, "Work/Roadmap.md");
assert.throws(() => v.moveTo(a, "Work/Nope"), /invalid/);
v.trash(n);
assert.ok(v.notes[n].trashed);
assert.ok(v.files.has(".trash/slot-1/Work/Roadmap.md"));
v.restore(n);
assert.equal(v.notes[n].path, "Work/Roadmap.md");
assert.ok(!v.notes[n].trashed);

// reload from the store: same notes, trash included
v.trash(a);
await v.flush();
const w = await Vault.open("T", v.store);
assert.equal(w.notes.filter((x) => x.trashed).length, 1);
assert.equal(w.notes.find((x) => x.trashed).title, "Untitled");
assert.equal(w.notes.find((x) => x.title === "Roadmap").folder, "Work");

// folder rename and delete
w.changeFolder("Work", "Job");
assert.ok(w.notes.some((x) => x.path === "Job/Roadmap.md" && x.folder === "Job"));
assert.deepEqual(w.folders(), ["Job", "Job/Plans"]);
w.changeFolder("Job", null);
assert.ok(w.notes.filter((x) => x.trashed).length === 2);
assert.deepEqual(w.folders(), []);

// rescan picks up files that arrived from sync, and marks deleted ones
w.stale = true;
w.files.set("Sync.md", { text: "from drive", mtime: 5, created: 5 });
let changed = w.rescan();
assert.ok(changed.some((i) => w.notes[i].title === "Sync"));
w.stale = true;
w.files.delete("Sync.md");
changed = w.rescan();
assert.ok(w.notes.find((x) => x.title === "Sync").trashed);

// search and backlinks keep work between calls: an edit, a rename or a changed file must show at once
{
  const { search } = await import("../web/web/vault-core.js");
  const w = await Vault.open("S", new MemStore());
  const x = w.createWithContent("", "Alpha", "needle"), y = w.createWithContent("", "Beta", "[[Alpha]]");
  const found = (q) => search(w.notes, q).map((h) => h.id);
  assert.deepEqual([found("needle"), w.backlinks(x)], [[x], [y]]);
  w.writeBody(x, "thread");
  w.writeBody(y, "no link");
  assert.deepEqual([found("needle"), found("thread"), w.backlinks(x)], [[], [x], []]);
  w.rename(x, "Gamma");
  assert.deepEqual([found("title:alpha"), found("title:gamma")], [[], [x]]);
  w.updateMeta(x, ["fresh"], null);
  assert.deepEqual(found("#fresh"), [x]);
  w.files.set("Gamma.md", { text: "from sync", mtime: 1, created: 1 });
  w.stale = true;
  assert.deepEqual([w.rescan(), found("sync")], [[x], [x]]);
  w.stale = true;
  assert.deepEqual(w.rescan(), []);
}
console.log("web vault: all tests passed");
