// Time travel: diff rows, passage restore, day marks, the version cache. Usage: node scripts/time-model-test.mjs
import assert from "node:assert/strict";
import { dayMarks, passages, restorePassage, rows, splitLines, textFromDiff, versionCache } from "../web/js/time-model.js";

const apply = (text, c) => text.slice(0, c.from) + c.insert + text.slice(c.to);

assert.equal(textFromDiff([[" ", "a\n"], ["-", "b\n"], ["+", "c\n"], [" ", "d"]]), "a\nb\nd");
assert.deepEqual(splitLines("a\n\nb"), ["a\n", "\n", "b"]);
assert.deepEqual(passages("a\nb\nc", "a\nx\nc"), [{ a0: 1, a1: 2, b0: 1, b1: 2 }]);
assert.deepEqual(passages("same\n", "same\n"), []);
assert.deepEqual(passages("a", "a\n"), [], "a final newline alone is no change");

const long = Array.from({ length: 40 }, (_, i) => "line " + i).join("\n");
const edited = long.replace("line 20", "changed");
const shown = rows(long, edited);
assert.deepEqual(shown.map((r) => r.type), ["fold", "same", "same", "same", "del", "add", "same", "same", "same", "fold"]);
assert.equal(shown[0].count, 17);
assert.equal(rows(long, edited, new Set([shown[0].key])).filter((r) => r.type === "same").length, 23);
assert.equal(new Set(rows("x\nx\nx", "x\nx\nx").map((r) => r.key)).size, 3, "equal lines keep separate keys");

// every passage of a pair restores on its own, and all of them together give the version back
const cases = [
  ["a\nb\nc\nd\ne", "a\nB\nc\ne\nf"], ["a\nb", "a"], ["a", "a\nb"], ["", "new"], ["old", ""],
  ["a\nb\n", "b\n"], ["x\ny\nz", "z"], ["k\n", "k\nl"], ["one\ntwo", "one\ntwo\nthree\n"],
];
for (const [version, now] of cases) {
  let text = now;
  for (const p of passages(version, now).reverse()) text = apply(text, restorePassage(version, text, p));
  assert.equal(text.replace(/\n$/, ""), version.replace(/\n$/, ""), JSON.stringify([version, now]));
}
const [first] = passages("a\nb\nc\nd\ne", "A\nb\nc\nd\nE");
assert.equal(apply("A\nb\nc\nd\nE", restorePassage("a\nb\nc\nd\ne", "A\nb\nc\nd\nE", first)), "a\nb\nc\nd\nE");

const at = (d, h) => new Date(2026, 0, d, h).getTime();
assert.deepEqual(dayMarks([at(1, 9), at(1, 10), at(2, 8), at(5, 1), at(5, 2)]).map((m) => m.index), [0, 2, 3]);

let reads = 0;
const read = versionCache((d) => (reads++, "v" + d), 2);
assert.equal(await read(1), "v1");
await read(2); await read(1); await read(3);       // 2 was used longest ago and goes
await read(1);
assert.equal(reads, 3);
await read(2);
assert.equal(reads, 4);

// 500 versions of a long note stay cheap to compare
const big = Array.from({ length: 5000 }, (_, i) => "paragraph " + i).join("\n");
const t = performance.now();
for (let i = 0; i < 50; i++) rows(big, big.replace("paragraph 2500", "edit " + i));
assert.ok((performance.now() - t) / 50 < 60, "diff and rows of a 5000-line note");
console.log("time model: ok");
