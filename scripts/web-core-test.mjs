// Tests for the web version's note logic (port of the Rust vault). Run: node scripts/web-core-test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as c from "../web/web/vault-core.js";

// md5 against Node's implementation, around the block boundaries
for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100000]) {
  const data = Buffer.alloc(n, 97 + (n % 7));
  assert.equal(c.md5(new Uint8Array(data)), createHash("md5").update(data).digest("hex"), "md5 " + n);
}
assert.equal(c.md5("héllo ✓"), createHash("md5").update("héllo ✓").digest("hex"));

// split / serialize round trip
const text = "---\ntags: a, b\nstatus: active\n---\n\n# Hi\n";
const [front, body] = c.splitFront(text);
assert.equal(front, "---\ntags: a, b\nstatus: active\n---\n\n");
assert.equal(body, "# Hi\n");
assert.equal(c.serialize(front, body), text);
assert.deepEqual(c.splitFront("no front"), ["", "no front"]);
assert.deepEqual(c.splitFront("---\r\na: 1\r\n---\r\nbody"), ["---\r\na: 1\r\n---\r\n", "body"]);

// status, pinned, tags
assert.equal(c.status(front), 1);
assert.deepEqual(c.tags(front), ["a", "b"]);
assert.deepEqual(c.tags("---\ntags:\n  - x\n  - '#y'\n---\n"), ["x", "y"]);
assert.deepEqual(c.tags("---\ntags: [\"two words\", b, \"it's\"]\n---\n"), ["two words", "b", "\"it's\""]);
assert.deepEqual(c.tags("---\ntags: [one, two]\n---\n"), ["one", "two"]);
assert.deepEqual(c.tags("---\ntags: [\n  one,\n  two\n]\n---\n"), ["one", "two"]);
assert.deepEqual(c.tags("---\ntitle: x\n---\n"), []);

// set status / pinned / tags
let f = c.setStatus("", 3);
assert.equal(f, "---\nstatus: done\n---\n\n");
assert.equal(c.status(f), 3);
assert.equal(c.setStatus(f, 0), "", "clearing the last key restores a plain note");
f = c.frontSet("", "pinned", "true");
assert.ok(c.pinned(f));
f = c.setTags(f, ["x", "y z"]);
assert.deepEqual(c.tags(f), ["x", "y z"]);
assert.ok(c.pinned(f));
f = c.setTags(f, ["x", "w"]);
assert.deepEqual(c.tags(f), ["x", "w"]);
assert.equal(c.frontSet("---\ntags:\n  - a\n  - b\nstatus: done\n---\n", "tags", "c"), "---\ntags: c\nstatus: done\n---\n");
assert.deepEqual(c.cleanTags(["#a", " b,c ", ""]), ["a", "b c"]);
assert.equal(c.cleanTags(["a\nb"]), null);

// titles and folders
assert.equal(c.cleanTitle("  a/b:c*d  "), "a-b-c-d");
assert.equal(c.cleanTitle("...hidden"), "hidden");
assert.equal(c.cleanTitle("x".repeat(300)).length, 120);
assert.equal(c.cleanTitle("///"), "---");
assert.ok(c.validFolder("Work/Plans"));
assert.ok(!c.validFolder("Work/.hidden"));
assert.ok(!c.validFolder("CON"));
assert.ok(!c.validFolder("a:b"));
assert.ok(c.validFolder("a:b", (p) => p === "a:b"));

// links
assert.deepEqual(c.wikilinks("See [[One]] and [[Two|alias]], [[One#h]]\n```\n[[Code]]\n```"), ["One", "Two"]);
assert.equal(c.rewriteLinks("a [[Old|x]] b [[old#h]]\n```\n[[Old]]\n```", "Old", "New"), "a [[New|x]] b [[New#h]]\n```\n[[Old]]\n```");
assert.equal(c.rewriteLinks("nothing", "Old", "New"), null);
const longLine = "x".repeat(50) + " [[Cat#L2|Cat]] " + "y".repeat(200);
assert.equal(c.snippet(longLine, "cat").length, 140);
assert.equal(c.snippet("Cat cats [[Cat#L2|Cat]] cat\n```\nCat\n```", "cat"), "Cat cats [[Cat#L2|Cat]] cat");
assert.equal(c.mentions([{ title: "Cat", body: "", trashed: false }, { title: "x", body: "Cat cats [[Cat#L2|Cat]] cat\n```\nCat\n```", trashed: false }], 0), 2);

// excerpt, tasks
assert.equal(c.excerpt("## Goals\n\n- [x] Ship it\n"), "Ship it");
assert.equal(c.excerpt("é".repeat(200)), "é".repeat(160));
assert.deepEqual(c.tasks("- [x] a\n- [ ] b\n  * [X] c\n```\n- [ ] no\n```\n-[ ] no\n"), [2, 3]);
assert.deepEqual(c.tasks("~~~\n```\n- [x] example\n~~~\n- [ ] real"), [0, 1]);
assert.deepEqual(c.tasks("- [x](url)\n    - [x] code\n"), [0, 0]);
assert.deepEqual(c.tasks("1. [x] ordered\n> - [ ] quoted\n- [x]\n- [x] done"), [2, 3]);
assert.deepEqual(c.tasks("plain"), [0, 0]);

// templates
const tf = c.templateFields("Templates", "---\r\nname: 'Test'\r\ncategory: Work\ndescription: Phase: two\ntags: secret\n---");
assert.deepEqual(tf, { name: "Test", category: "Work", description: "Phase: two" });
assert.equal(c.templateFields("Work", "---\nname: x\n---"), null);
assert.equal(c.templateBody("a\n```agent-instructions\nsecret\n```\nb <!-- agent: x --> c"), "a\nb  c");

// search
const notes = [
  { title: "Plan", body: "Ship the editor next week", folder: "Work", front: "---\ntags: rust\nstatus: active\n---\n", modified: 2 },
  { title: "Groceries", body: "milk, eggs, editor?", folder: "", front: "", modified: 1 },
];
let hits = c.search(notes, "editor");
assert.deepEqual(hits.map((h) => h.id), [0, 1]);
assert.equal(hits[0].excerpt, "Ship the editor next week");
assert.deepEqual(hits[0].body, [[9, 15]]);
assert.deepEqual(c.search(notes, "title:plan").map((h) => h.id), [0]);
assert.deepEqual(c.search(notes, "#rust").map((h) => h.id), [0]);
assert.deepEqual(c.search(notes, "-#rust editor").map((h) => h.id), [1]);
assert.deepEqual(c.search(notes, "status:active").map((h) => h.id), [0]);
assert.deepEqual(c.search(notes, "book:work").map((h) => h.id), [0]);
assert.deepEqual(c.search(notes, '"next week"').map((h) => h.id), [0]);
assert.deepEqual(c.search(notes, "plan editor")[0].title, [[0, 4]]);
console.log("web core: all tests passed");
