// Annotations: node scripts/annot-test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EditorState } from "@codemirror/state";
import { history, isolateHistory, redo, undo } from "@codemirror/commands";
import * as core from "../web/js/ext/annot-core.js";
import { editorExtension, marks, setMarks } from "../web/js/ext/annot-editor.js";
import * as store from "../web/web/annotations.js";
import { LocalFiles, runCycle, wanted } from "../web/web/sync.js";
import { Vault } from "../web/web/vault.js";
import { md5 } from "../web/web/vault-core.js";

let passed = 0;
const test = async (name, fn) => { try { await fn(); passed++; } catch (e) { console.error("FAIL " + name); throw e; } };
let seed = 7;
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;

await test("merge fixtures (shared with Rust)", () => {
  for (const c of JSON.parse(readFileSync(new URL("fixtures/annot-merge.json", import.meta.url)))) {
    assert.equal(core.canon(core.merge(c.a, c.b)), core.canon(c.want), c.name);
    assert.equal(core.canon(core.merge(c.b, c.a)), core.canon(c.want), c.name + " reversed");
    assert.equal(core.canon(core.merge(c.want, c.a)), core.canon(c.want), c.name + " repeated");
  }
});

const DOC = "# Plan\n\nThe **quick** brown fox jumps over the lazy dog.\n\n- first item with a [[Link]] in it\n- the second item\n\nA closing paragraph that says the end.\n";
const anchorOf = (doc, q) => { const i = doc.indexOf(q); assert.ok(i >= 0, q); return { ...core.makeAnchor(doc, i, i + q.length), orig: q }; };

await test("anchors survive random edits around the passage", () => {
  for (const q of ["quick** brown", "fox", "the second item", "lazy dog."]) {
    let doc = DOC, a = anchorOf(doc, q), at = doc.indexOf(q);
    for (let i = 0; i < 300; i++) {
      const pos = rnd(doc.length + 1), del = rnd(3) ? 0 : rnd(6), ins = ["", "x", "new words ", "\n\n", "fox ", "item"][rnd(6)];
      // edits never touch the passage itself
      if (pos < at + q.length && pos + del > at) continue;
      if (pos > at && pos < at + q.length) continue;
      doc = doc.slice(0, pos) + ins + doc.slice(pos + del);
      if (pos + del <= at) at += ins.length - del;
      const got = core.resolve(doc, a);
      assert.ok(got, `lost ${q} after ${i}: ${JSON.stringify(doc)}`);
      assert.equal(doc.slice(got.from, got.to), q);
      // stored again after each change, as the app does
      a = { ...core.makeAnchor(doc, got.from, got.to), orig: q };
      at = got.from;
    }
  }
});

await test("edited passage is found by its surroundings, deleted one is detached", () => {
  const a = anchorOf(DOC, "jumps over the lazy dog");
  const edited = DOC.replace("jumps over the lazy dog", "jumps right over a lazy dog");
  const got = core.resolve(edited, a);
  assert.equal(edited.slice(got.from, got.to), "jumps right over a lazy dog");
  assert.equal(core.resolve(DOC.replace("jumps over the lazy dog", ""), a), null);
  assert.equal(core.resolve("", a), null);
  // a short word is not moved to any other occurrence of it
  const the = anchorOf("aaaa the cat. bbbb the dog.", "the");
  assert.equal(core.resolve("zzz the end of it all", the), null);
  // moved by cut and paste, a long passage is found at its new place
  const long = anchorOf(DOC, "A closing paragraph that says the end.");
  const moved = "A closing paragraph that says the end.\n\n" + DOC.replace("A closing paragraph that says the end.\n", "");
  assert.deepEqual(core.resolve(moved, long), { from: 0, to: long.quote.length });
  assert.equal(core.keepsAnchor("T", "A closing paragraph"), false);
});

await test("surrogate pairs are never split", () => {
  const doc = "😀".repeat(40) + "mark" + "😀".repeat(40);
  const a = core.makeAnchor(doc, doc.indexOf("mark") - 1, doc.indexOf("mark") + 5);
  for (const s of [a.quote, a.prefix, a.suffix]) assert.ok(s.isWellFormed(), s);
});

await test("typing, deleting, undo, redo and outside changes in the editor", () => {
  const control = { addView() {}, selected() {}, moved() {} };
  let state = EditorState.create({ doc: DOC, extensions: [history(), editorExtension(control)] });
  const a = anchorOf(DOC, "brown fox");
  const run = (spec) => { state = state.update(spec).state; };
  run({ effects: setMarks.of([{ id: "a", at: core.resolve(DOC, a), ver: 1, anchor: a, color: 0 }]) });
  const at = () => { const m = state.field(marks)[0]; return m.at && state.sliceDoc(m.at.from, m.at.to); };
  assert.equal(at(), "brown fox");
  run({ changes: { from: 0, insert: "typed " }, userEvent: "input.type" });
  assert.equal(at(), "brown fox");
  run({ changes: { from: state.doc.toString().indexOf("brown") + 5, insert: " red" }, userEvent: "input.type" });
  assert.equal(at(), "brown red fox");
  const from = state.doc.toString().indexOf("brown") - 3;
  run({ changes: { from, to: from + 25 }, userEvent: "delete.selection", annotations: isolateHistory.of("before") });
  assert.equal(at(), null);
  const cmd = (c) => c({ state, dispatch: (tr) => { state = tr.state; } });
  cmd(undo);
  assert.equal(at(), "brown red fox");
  cmd(redo);
  assert.equal(at(), null);
  cmd(undo);
  // the whole text replaced from outside (sync): searched again, no userEvent
  run({ changes: { from: 0, to: state.doc.length, insert: "A new first line.\n\n" + DOC } });
  assert.equal(at(), "brown fox");
  run({ changes: { from: 0, to: state.doc.length, insert: "nothing here" } });
  assert.equal(at(), null);
  assert.equal(state.field(marks).length, 1);
});

await test("hostile records", () => {
  for (const bad of [null, 5, [], {}, { id: "../etc", note: "a", quote: "q" }, { id: "abcd", quote: "q" }, { id: "abcd", note: "a", quote: 1 }]) assert.equal(core.view(bad), null);
  const v = core.view({ id: "abcd", note: "a.md", quote: "q".repeat(9000), comment: 7, color: "red", replies: [null, "x", { id: "r", text: "<img src=x onerror=alert(1)>" }], pos: "1", created: NaN });
  assert.equal(v.color, core.AMBER);
  assert.equal(v.comment, "");
  assert.equal(v.quote.length, core.MAX_QUOTE);
  assert.equal(v.replies.length, 1);
  assert.equal(core.isPath(".nib/annotations/abcd.json"), true);
  for (const p of [".nib/annotations/a b.json", ".nib/annotations/x/abcd.json", ".nib/annotations/../config.json", "abcd.json"]) assert.equal(core.isPath(p), false, p);
  assert.equal(core.mergeBytes(new TextEncoder().encode("{"), new TextEncoder().encode("{}")), null);
  assert.doesNotThrow(() => core.merge({ id: "a", replies: "no" }, { id: "a", replies: [1, 1, { x: 1 }] }));
});

await test("which annotations a note shows, and adoption after an outside rename", () => {
  const rec = (id, q, extra = {}) => ({ id, note: "A.md", quote: q, ...anchorOf(DOC, q), created: 1, ...extra });
  const items = [rec("a-one1", "the second item"), rec("a-two2", "brown", { deleted: true }), rec("a-thr3", "lazy dog", { shelved: true }), { ...rec("a-fou4", "fox"), quote: "gone words", orig: "gone words", prefix: "q", suffix: "q" }];
  const shown = core.forNote(items, "A.md", DOC);
  assert.deepEqual(shown.map((a) => [a.id, !!a.at]), [["a-thr3", true], ["a-one1", true], ["a-fou4", false]].sort((x, y) => shown.findIndex((s) => s.id === x[0]) - shown.findIndex((s) => s.id === y[0])));
  assert.equal(shown.at(-1).id, "a-fou4");
  assert.equal(core.forNote(items, "A.md", "another text").some((a) => a.id === "a-thr3"), false, "shelved and not found: hidden");
  assert.deepEqual(core.orphansFor(items, new Set(["B.md"]), "B.md", DOC).map((a) => a.id).sort(), ["a-one1", "a-thr3"]);
  assert.equal(core.orphansFor(items, new Set(["A.md", "B.md"]), "B.md", DOC).length, 0);
});

await test("preview selections map back to the source", () => {
  const src = "## A **bold** move\n\n- [ ] see [the docs](http://x) and [[Note|that note]] now ^ab\n\n```js\nlet x = 1;\n```\n";
  for (const [shown, want] of [["bold move", "bold** move"], ["docs and that", "docs](http://x) and [[Note|that"], ["let x", "let x"]]) {
    const r = core.sourceRange(src, shown);
    assert.equal(src.slice(r.from, r.to), want, shown);
  }
  assert.equal(core.sourceRange(src, "not there"), null);
});

await test("export text", () => {
  const body = "# Title\n\nA **bold claim** here ^id\n\n- item one\n- item two\n\n```\ncode line\n```\n";
  const list = (q, extra) => ({ id: q, at: core.resolve(body, anchorOf(body, q)), quote: q, comment: "", replies: [], author: "", ...extra });
  const all = [list("bold", { comment: "**not bold** <script>x</script>\n$1$" }), list("one\n- item", {}), list("code", { comment: "in code" })];
  assert.equal(core.annotate(body, all, {}), body, "nothing without a choice");
  const hi = core.annotate(body, all, { highlights: true });
  assert.ok(hi.includes("**<nib-annot>bold</nib-annot> claim**"), hi);
  assert.ok(hi.includes("- item <nib-annot>one</nib-annot>\n- <nib-annot>item</nib-annot> two"), hi);
  assert.ok(!hi.includes("<nib-annot>code"), "code blocks are left alone");
  const notes = core.annotate(body, all, { comments: true, label: () => "Me" });
  assert.ok(notes.includes("[^nib-c1]: **Me:** \\*\\*not bold\\*\\* \\<script\\>x\\</script\\> \\$1\\$"), notes);
  assert.ok(notes.includes("```\n\n[^nib-c2]"), notes);
  const resolved = core.annotate(body, [{ ...all[0], resolved: true }], { highlights: true, comments: true });
  assert.equal(resolved, body);
});

await test("margin cards never overlap", () => {
  for (let round = 0; round < 200; round++) {
    const cards = Array.from({ length: 1 + rnd(12) }, (_, i) => ({ id: i, top: rnd(600), height: 30 + rnd(120) }));
    const active = rnd(2) ? cards[rnd(cards.length)].id : null;
    const y = core.stack(cards, active);
    const placed = cards.map((c) => [y.get(c.id), c.height]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < placed.length; i++) assert.ok(placed[i][0] >= placed[i - 1][0] + placed[i - 1][1] + 8 - 1e-9);
    if (active != null) assert.equal(y.get(active), cards.find((c) => c.id === active).top);
  }
});

await test("two devices: records sync and merge without conflict copies", async () => {
  const memory = () => new Vault("v", { put: async () => {}, del: async () => {}, setDirs: async () => {}, getBin: async () => null });
  const files = new Map();
  let n = 0;
  const remote = {
    list: async () => Object.fromEntries([...files].map(([p, f]) => [p, { id: f.id, md5: md5(f.data) }])),
    create: async (p, data) => { const f = { id: "i" + ++n, data }; files.set(p, f); return { id: f.id, md5: md5(data) }; },
    update: async (id, data) => { const f = [...files.values()].find((x) => x.id === id); f.data = data; return { id, md5: md5(data) }; },
    download: async (id) => [...files.values()].find((x) => x.id === id).data,
    trash: async () => { throw new Error("nothing is deleted"); },
  };
  const a = { vault: memory(), base: {} }, b = { vault: memory(), base: {} };
  const sync = async (d) => { const r = await runCycle(new LocalFiles(d.vault), remote, d.base, 1000); assert.deepEqual(r.errors, []); assert.equal(r.conflicts, 0); };
  assert.ok(wanted(".nib/annotations/abcd.json"));
  const item = { id: "a-sync", note: "n.md", quote: "q", comment: "first", edited: 1, replies: [] };
  store.save(a.vault, item);
  await sync(a); await sync(b);
  assert.equal(store.list(b.vault, "").items[0].comment, "first");
  store.save(a.vault, { ...item, replies: [{ id: "r-a", text: "from a", created: 2, edited: 2 }] });
  store.save(b.vault, { ...item, comment: "changed on b", edited: 5, replies: [{ id: "r-b", text: "from b", created: 3, edited: 3 }] });
  await sync(a); await sync(b); await sync(a);
  for (const d of [a, b]) {
    const got = store.list(d.vault, "").items;
    assert.equal(got.length, 1);
    assert.equal(got[0].comment, "changed on b");
    assert.deepEqual(got[0].replies.map((r) => r.text), ["from a", "from b"]);
  }
  assert.equal(a.vault.readText(".nib/annotations/a-sync.json"), b.vault.readText(".nib/annotations/a-sync.json"));
  // an unreadable record is never overwritten
  a.vault.writeText(".nib/annotations/a-sync.json", "{broken");
  assert.throws(() => store.save(a.vault, item));
  const { stamp } = store.list(a.vault, "");
  assert.equal(store.list(a.vault, stamp).items, null);
  assert.equal(a.vault.notes.length, 0);
});

console.log(`annot-test: ${passed} passed`);

// sharing and exporting go through these: none of them may know the annotation store
{
  const fs = await import("node:fs");
  const root = new URL("../", import.meta.url);
  for (const file of ["web/js/share-render.js", "web/js/share-ui.js", "web/js/share-api.js", "web/js/share-view.js", "web/js/md-html.js", "web/web/export.js"]) {
    assert.ok(!/\bannot(?!\w)|annot_|\/annot|annotation/i.test(fs.readFileSync(new URL(file, root), "utf8")), `${file} must not read annotations`);
  }
}
