// Smart folders: the stored file and the "modified:N" search filter. Run: node scripts/smart-test.mjs
import assert from "node:assert/strict";
import { joinQuery, list, move, parse, remove, serialize, splitQuery, upsert } from "../web/js/smart/model.js";
import { search } from "../web/web/vault-core.js";
import { wanted } from "../web/web/sync.js";

assert.deepEqual(parse(null), { doc: { version: 1, folders: [] }, broken: false });
for (const bad of ["{", "[]", '{"folders":3}', "null"]) assert.equal(parse(bad).broken, true, bad);

const text = JSON.stringify({ version: 7, theirs: true, folders: [{ id: "a", name: "A", query: "tag:x", icon: "nope", extra: 1 }, { future: "entry" }, { id: "b", name: "B", query: "y" }] });
let { doc } = parse(text);
assert.deepEqual(list(doc).map((f) => [f.id, f.icon]), [["a", "filter"], ["b", "filter"]]);
doc = upsert(doc, { id: "a", name: "A2" });
assert.deepEqual(doc.folders[0], { id: "a", name: "A2", query: "tag:x", icon: "nope", extra: 1 }, "unknown fields stay");
doc = move(doc, "b", -1);
assert.deepEqual(doc.folders.map((f) => f.id || "?"), ["b", "?", "a"], "unreadable entries stay in place");
assert.equal(move(doc, "b", -1), doc);
doc = remove(doc, "b");
const saved = JSON.parse(serialize(doc));
assert.deepEqual([saved.version, saved.theirs, saved.folders.length], [7, true, 2]);

assert.deepEqual(splitQuery("tag:a modified:7 x"), { query: "tag:a x", days: 7 });
assert.deepEqual(splitQuery("modified:12"), { query: "modified:12", days: 0 });
assert.equal(joinQuery(" tag:a ", 30), "tag:a modified:30");
assert.equal(joinQuery("", 1), "modified:1");

const note = (title, days) => ({ title, body: "", folder: "", front: "", modified: Date.now() - days * 864e5, trashed: false });
const notes = [note("new", 0), note("week", 5), note("old", 40)];
assert.deepEqual(search(notes, "modified:7").map((h) => h.id).sort(), [0, 1]);
assert.deepEqual(search(notes, "-modified:7d").map((h) => h.id), [2]);
assert.deepEqual(search(notes, "modified:soon"), []);
assert.ok(wanted(".nib/smart.json") && !wanted(".nib/smart-broken-1.json"));
console.log("smart: passed");
