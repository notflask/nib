// Tests for search and replace in the web version. Run: node scripts/web-replace-test.mjs
import assert from "node:assert/strict";
import { Vault, MemStore } from "../web/web/vault.js";
import { compile, replaced, find, plan, apply, undo } from "../web/web/replace-core.js";

const options = (query, replacement, extra = {}) => ({ query, replacement, case: false, word: false, regex: false, folder: "", tag: "", ...extra });
const run = (o, body, skip) => replaced(o, compile(o), body, skip).body;

assert.equal(run(options("a.c", "x"), "a.c abc A.C"), "x abc x");
assert.equal(run(options("a", "x", { case: true }), "aA"), "xA");
assert.equal(run(options("cat", "dog", { word: true }), "cat concat cat_ Cat."), "dog concat cat_ dog.");
assert.equal(run(options("кот", "пёс", { word: true }), "кот который"), "пёс который");
assert.equal(run(options("(\\w+)@(?<host>\\w+)", "${host} at $1 $$ $9 $<host>\\n$&", { regex: true }), "me@here"), "here at me $ $9 here\nme@here");
assert.equal(run(options("a", "$1\\n"), "a"), "$1\\n");
assert.equal(run(options("^- ", "* ", { regex: true }), "- a\r\n- b\n"), "* a\r\n* b\n");
assert.equal(run(options("x*", "y", { regex: true }), "axxb"), "ayb", "empty matches are ignored");
assert.equal(run(options("a", "-"), "aaaa", [0, 2]), "a-a-");
assert.throws(() => compile(options("(", "", { regex: true })));
assert.throws(() => compile(options("a)|(b", "", { regex: true, word: true })));

const v = await Vault.open("T", new MemStore());
const a = v.createWithContent("", "a", "old old", ["x"]);
const b = v.createWithContent("", "b", "old");
const c = v.createWithContent("", "c", "old");
const d = v.createWithContent("", "d", "old");
const gone = v.createWithContent("", "gone", "old");
v.trash(gone);
const o = options("old", "new");
const found = find(v.notes.map((n, id) => ({ id, ...n })), o);
assert.equal(found.total, 5, "trash is excluded");
const items = found.hits.map((h) => ({ id: h.id, rev: h.rev, skip: [] }));
v.writeBody(b, "old, edited");               // edited after the search
const changes = plan(v.notes.map((n, id) => ({ id, ...n })), o, items);
v.writeText("c.md", "synced old");           // replaced underneath, not rescanned yet
const done = apply(v, changes);
assert.deepEqual([done.report.replaced, done.report.notes, done.report.skipped.sort()], [3, 2, ["b", "c"]]);
assert.match(v.readText("a.md"), /tags: x[\s\S]*new new$/);
assert.equal(v.readText("c.md"), "synced old", "no lost write");
v.writeBody(d, "new and more");
const back = undo(v, done.entries);
assert.deepEqual([back.report.notes, back.report.skipped, back.rest], [1, ["d"], []]);
assert.equal(v.notes[a].body, "old old");

const pos = find([{ id: 0, title: "Needle", folder: "Work/Sub", front: "---\ntags: Code\n---\n", body: "first\r\n🦀 ä needle here", modified: 1, trashed: false },
  { id: 1, title: "o", folder: "Workshop", front: "", body: "needle", modified: 2, trashed: false }], options("needle", "pin", { folder: "Work", tag: "code" }));
assert.equal(pos.hits.length, 1);
const m = pos.hits[0].matches[0];
assert.deepEqual([m.line, m.col, m.endCol, m.pre, m.hit, m.post, m.rep, pos.hits[0].titleRanges], [1, 5, 11, "🦀 ä ", "needle", " here", "pin", [[0, 6]]]);

const many = Array.from({ length: 3000 }, (_, id) => ({ id, title: "Memo " + id, folder: "", front: "", body: "Weekly planning and project updates.\n".repeat(80), modified: id, trashed: false }));
for (const q of [options("project", "x"), options("pro\\w+", "x", { regex: true, word: true }), options("nothing", "x")]) {
  const t = performance.now();
  const r = find(many, q);
  console.log(`${q.query}: ${r.total} matches in ${Math.round(performance.now() - t)} ms`);
}
console.log("web replace tests passed");
