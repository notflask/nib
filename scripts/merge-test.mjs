// Tests for the diff, the three-way merge and the conflict view's sync scenarios against the mock Drive.
// Run: node scripts/merge-test.mjs
import assert from "node:assert/strict";
import { matches, mergeNote, hunks, unresolved, pickAll, compose, words, splitFront, parseConflictTitle, findConflicts } from "../web/js/merge.js";
import { readConflict, applyConflict, pendingChanges } from "../web/web/conflicts.js";
import { runCycle, LocalFiles, Drive, GoogleAuth } from "../web/web/sync.js";
import { Vault, MemStore } from "../web/web/vault.js";
import { startMockDrive } from "./mock-drive.mjs";

// ── diff: a longest common subsequence, checked against the textbook table on random input ──
const lcs = (a, b) => {
  const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  return t[0][0];
};
let seed = 7;
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
const word = () => ["a", "b", "c", "d"][rnd(4)];
for (let round = 0; round < 3000; round++) {
  const a = Array.from({ length: rnd(12) }, word), b = Array.from({ length: rnd(12) }, word);
  const m = matches(a, b);
  assert.equal(m.length, lcs(a, b), `${a} / ${b}`);
  m.forEach(([i, j], n) => { assert.equal(a[i], b[j]); if (n) assert.ok(i > m[n - 1][0] && j > m[n - 1][1]); });
}
// a huge rewrite gives up on matching instead of hanging
const big = Array.from({ length: 20000 }, (_, i) => "a" + i), other = Array.from({ length: 20000 }, (_, i) => "b" + i);
assert.deepEqual(matches(["x", ...big, "y"], ["x", ...other, "y"]), [[0, 0], [20001, 20001]]);

// ── merge: taking one side everywhere reproduces that side byte for byte ──
const doc = () => Array.from({ length: rnd(8) }, word).join("\n") + (rnd(2) ? "\n" : "");
for (let round = 0; round < 3000; round++) {
  const ours = doc(), theirs = doc();
  for (const base of [null, doc()]) {
    const m = mergeNote({ ours, theirs, base });
    const lines = (s) => s.split("\n").filter((l, i, a) => i < a.length - 1 || l).join("\n");
    pickAll(m, "ours");
    assert.equal(lines(compose(m)), lines(ours));
    pickAll(m, "theirs");
    assert.equal(lines(compose(m)), lines(theirs), JSON.stringify({ ours, theirs, base }));
    // "both" loses no line of either side
    pickAll(m, "both");
    const got = compose(m).split("\n");
    for (const l of [...ours.split("\n"), ...theirs.split("\n")]) if (l) assert.ok(got.includes(l));
  }
}

const merge = (base, ours, theirs, extra) => mergeNote({ base, ours, theirs, ...extra });
let m = merge("a\nb\nc\nd\ne\n", "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n");
assert.equal(unresolved(m), 0);
assert.equal(compose(m), "A\nb\nc\nd\nE\n");
assert.deepEqual(hunks(m).map((h) => [h.type, h.pick]), [["auto", "ours"], ["auto", "theirs"]]);
m = merge("a\nb\nc\n", "a\nmine\nc\n", "a\nyours\nc\n");
assert.equal(unresolved(m), 1);
assert.equal(compose(m), "a\nmine\nc\n");            // unresolved shows the current text
hunks(m)[0].pick = "both";
assert.equal(compose(m), "a\nmine\nyours\nc\n");
m = merge("a\nb\n", "a\nsame\n", "a\nsame\n");
assert.equal(hunks(m).length, 0);
// appending on both sides, deleting on one, no newline at the end, CRLF
assert.equal(compose(merge("a\nb", "a\nb", "a\nb\nc")), "a\nb\nc");
assert.equal(compose(merge("a\nb\nc\n", "a\nc\n", "a\nb\nc\nd\n")), "a\nc\nd\n");
m = merge(null, "a\r\nb", "a\r\nc"); pickAll(m, "both");
assert.equal(compose(m), "a\r\nb\r\nc");
// without a base nothing is decided silently
assert.equal(unresolved(merge(null, "a\nb\n", "a\n")), 1);

// front matter: per key, comments and order kept when nothing changes
assert.deepEqual(splitFront("---\ntags: a\n---\n\nbody"), ["---\ntags: a\n---\n\n", "body"]);
assert.deepEqual(splitFront("---\n---\nx"), ["---\n---\n", "x"]);
assert.deepEqual(splitFront("--- not front"), ["", "--- not front"]);
const F = (props, body = "t\n") => `---\n${props}\n---\n\n${body}`;
m = merge(F("status: active\ntags: a"), F("status: done\ntags: a"), F("status: active\ntags: a, b"));
assert.equal(unresolved(m), 0);
assert.equal(compose(m), F("status: done\ntags: a, b"));
m = merge(F("status: active"), F("status: done"), F("status: hold"));
assert.equal(unresolved(m), 1);
pickAll(m, "theirs");
assert.equal(compose(m), F("status: hold"));
m = merge(null, F("# mine\ntags: a"), "t\n");
assert.equal(compose(m), F("# mine\ntags: a"));
m = merge(F("pinned: true\ntags:\n  - a"), F("pinned: true\ntags:\n  - a"), F("tags:\n  - a"));
assert.equal(compose(m), F("tags:\n  - a"));
// the editor's copy has no front matter: the note keeps its own
m = merge("one\n", F("tags: keep", "one\n"), "one\ntyped\n", { bodyOnly: true });
assert.equal(compose(m), F("tags: keep", "one\ntyped\n"));

// word highlights
assert.deepEqual(words("the quick fox", "the slow fox"), [
  [["the ", false], ["quick", true], [" fox", false]],
  [["the ", false], ["slow", true], [" fox", false]],
]);

// ── conflict copies by title ──
assert.equal(parseConflictTitle("Plan (Drive conflict 2026-12-20 1805 2)").original, "Plan");
assert.equal(parseConflictTitle("Plan (conflict) 2").kind, "edit");
assert.equal(parseConflictTitle("Plan"), null);
const N = (id, folder, title, trashed = false) => ({ id, folder, title, trashed });
const found = findConflicts([N(1, "W", "Plan"), N(2, "W", "Plan (conflict)"), N(3, "", "Merge (conflict)"), N(4, "", "Gone (Drive conflict 2026-01-01 1200)"), N(5, "W", "Plan (Drive conflict 2026-01-01 1200)", true)]);
assert.deepEqual(found.map((c) => [c.copy.id, c.original?.id ?? null]), [[2, 1], [4, null]]);

// ── sync scenarios against the mock Drive ──
const drive = await startMockDrive();
globalThis.__NIB_DRIVE__ = { api: drive.url + "/drive/v3", upload: drive.url + "/upload/drive/v3", token: drive.url + "/token" };
const device = async () => ({ v: await Vault.open("Merge", new MemStore()), base: {}, remote: await new Drive(new GoogleAuth({ clientId: "i", refreshToken: "r" })).open("Merge") });
const sync = async (d) => { const rep = await runCycle(new LocalFiles(d.v), d.remote, d.base); d.v.stale = true; d.v.rescan(); assert.deepEqual(rep.errors, []); return rep; };
const pending = async (d) => pendingChanges(await new LocalFiles(d.v).scan(), d.base);
const copyOf = (d) => [...d.v.files.keys()].find((p) => p.includes("Drive conflict") && !p.startsWith("."));
const trashed = (d) => d.v.notes.filter((n) => n.trashed).map((n) => d.v.readText(n.path));

const A = await device(), B = await device();
const original = "---\ntags: x\n---\n\none\ntwo\nthree\nfour\nfive\n";
A.v.writeText("W/Plan.md", original); A.v.stale = true; A.v.rescan();
assert.deepEqual(await pending(A), [{ path: "W/Plan.md", kind: "new" }]);
await sync(A); await sync(B);
assert.deepEqual(await pending(A), []);

const edit = (d, text) => { d.v.writeText("W/Plan.md", text); d.v.stale = true; d.v.rescan(); };
edit(A, original.replace("one", "ONE"));
edit(B, original.replace("five", "FIVE"));          // B was offline
assert.deepEqual(await pending(B), [{ path: "W/Plan.md", kind: "changed" }]);
await sync(A);
assert.equal((await sync(B)).conflicts, 1);
let copy = copyOf(B);
let sides = readConflict(B.v, { copy, original: "W/Plan.md" });
assert.equal(sides.base, original, "the common ancestor survived the sync");
m = mergeNote(sides);
assert.equal(unresolved(m), 0);
const merged = compose(m);
assert.equal(merged, original.replace("one", "ONE").replace("five", "FIVE"));

// a change between reading and applying is refused and nothing moves
const stale = { copy, original: "W/Plan.md", result: merged, ours: sides.ours, theirs: sides.theirs };
edit(B, sides.ours + "late\n");
assert.throws(() => applyConflict(B.v, stale), /changed/);
assert.equal(B.v.readText(copy), sides.theirs);
edit(B, sides.ours);
assert.throws(() => applyConflict(B.v, { ...stale, copy: "../x.md" }), /invalid/);

applyConflict(B.v, stale);
assert.equal(B.v.readText("W/Plan.md"), merged);
assert.equal(B.v.readText(copy), null);
assert.ok(trashed(B).includes(sides.ours) && trashed(B).includes(sides.theirs), "both earlier versions are restorable");
assert.ok(![...B.v.files.keys()].some((p) => p.includes("merge-base/c-")));
await sync(B); await sync(A);
assert.equal(drive.text("W/Plan.md"), merged);
assert.equal(A.v.readText("W/Plan.md"), merged);
assert.equal(copyOf(A), undefined);
assert.equal(copyOf(B), undefined);
// merge-base files are never uploaded, and only the current ones are kept
assert.equal([...B.v.files.keys()].filter((p) => p.startsWith(".nib/merge-base/")).length, 1);

// same line on both sides: the person decides, the result syncs
edit(A, merged.replace("two", "from A")); edit(B, merged.replace("two", "from B"));
await sync(A); await sync(B);
copy = copyOf(B);
sides = readConflict(B.v, { copy, original: "W/Plan.md" });
m = mergeNote(sides);
assert.equal(unresolved(m), 1);
pickAll(m, "both");
assert.ok(compose(m).includes("from B\nfrom A\n"));
applyConflict(B.v, { copy, original: "W/Plan.md", result: compose(m), ours: sides.ours, theirs: sides.theirs });
await sync(B); await sync(A);
assert.equal(A.v.readText("W/Plan.md"), compose(m));

// the original disappears after the conflict: applying brings the copy back under its name
edit(A, "A2\n"); edit(B, "B2\n");
await sync(A); await sync(B);
copy = copyOf(B);
B.v.trash(B.v.notes.findIndex((n) => !n.trashed && n.path === "W/Plan.md"));
sides = readConflict(B.v, { copy, original: "W/Plan.md" });
assert.equal(sides.ours, null);
applyConflict(B.v, { copy, original: "W/Plan.md", result: sides.theirs, ours: null, theirs: sides.theirs });
assert.equal(B.v.readText("W/Plan.md"), "A2\n");
await sync(B); await sync(A);
assert.equal(A.v.readText("W/Plan.md"), "A2\n");
assert.deepEqual(await pending(B), []);

drive.close();
console.log("merge tests passed");
