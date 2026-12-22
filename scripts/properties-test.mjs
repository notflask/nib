// Front matter properties: hand-written safety cases, a randomised round trip, and the fixtures the Rust port runs
// (scripts/fixtures/front-matter.json). `node scripts/properties-test.mjs --write` regenerates the fixtures.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import * as f from "../web/web/front-core.js";
import { splitFront, serialize, search } from "../web/web/vault-core.js";

let seed = 20261221;
const rand = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rand(a.length)];

const WORDS = ["alpha", "Beta", "two words", "a, b", "x: y", "c#", "d #e", "'quoted'", "say \"hi\"", "back\\slash", "[[Note]]",
  "[[A|b]]", "true", "no", "123", "1.5", "-3", "2026-01-31", "null", "~", "- item", "-x", "#tag", "&a", "*b", "|", ">", "{x}",
  "[y]", "%", "@", "`", "", " lead", "trail ", "line\nbreak", "tab\tx", "ü ß 漢", "🦀", "https://example.com/a?b=c#d", "ends:", "a:b", "yes"];
const randomValue = () => {
  switch (rand(5)) {
    case 0: return { type: "number", value: pick(["0", "-7", "3.25", "1e9"]) };
    case 1: return { type: "bool", value: pick(["true", "false"]) };
    case 2: return { type: "date", value: pick(["2026-01-02", "1999-12-31"]) };
    case 3: return { type: "list", value: Array.from({ length: rand(4) }, () => pick(WORDS)) };
    default: return { type: "text", value: pick(WORDS) };
  }
};

// Entries as people and other programs write them. Read-only ones must survive every change.
const ENTRIES = [
  (k) => `${k}: plain words`, (k) => `${k}: "double \\"q\\""`, (k) => `${k}: 'single ''q'''`, (k) => `${k}: 42`,
  (k) => `${k}: true`, (k) => `${k}: 2026-03-04`, (k) => `${k}: "2026-03-04"`, (k) => `${k}:`, (k) => `${k}: ~`,
  (k) => `${k}: value   # trailing comment`, (k) => `${k}: # only a comment`, (k) => `${k}: [a, "b, c", 'd']`,
  (k) => `${k}: []`, (k) => `${k}:\n  - one\n  - "two"`, (k) => `${k}:\n- flush\n- items`, (k) => `${k}  :  spaced`,
  (k) => `${k}:\n  nested: 1\n  deeper:\n    - x`, (k) => `${k}: |\n  block\n\n  status: not a key`, (k) => `${k}: >-\n  folded`,
  (k) => `${k}: &anchor shared`, (k) => `${k}: *anchor`, (k) => `${k}: !custom tag`, (k) => `${k}: {a: 1, b: 2}`,
  (k) => `${k}: [a, [nested]]`, (k) => `${k}: [\n  multi,\n  line\n]`, (k) => `${k}: "multi\n  line"`, (k) => `${k}:\n  - a # why\n  - b`,
  (k) => `${k}:\n  - name: x\n    id: 2`, (k) => `"${k} quoted": 1`, (k) => `${k}: a: b`,
];
const randomFront = () => {
  const nl = rand(4) ? "\n" : "\r\n";
  const parts = [];
  for (let i = 0, n = rand(6); i < n; i++) {
    if (!rand(4)) parts.push(pick(["# comment", "", "  # indented comment"]));
    parts.push(pick(ENTRIES)("k" + i));
  }
  return ["---", ...parts, "---", "", ""].join("\n").replaceAll("\n", nl).slice(0, rand(5) ? undefined : -nl.length);
};

const HAND = [
  "", "---\n---\n\n", "---\r\ntags: a, b\r\nstatus: active\r\n---\r\n\r\n", "---\n# only\n---\n",
  "---\nunfinished: \"quote\nother: 1\n---\n", "---\nunfinished: [a,\nb]\n---\n", "---\njust text\n---\n", "---\n  indented: 1\n---\n",
  "---\nk:v\n---\n", "---\n- a list\n---\n", "---\ndup: 1\ndup: 2\nother: 3\n---\n", "---\n? complex\n: key\n---\n",
  "---\nlist:\n  - 'open\nnext: 1\n---\n", "---\ndue: 2026-13-40\n---\n", "---\nurl: https://example.com/#x\nn: .5\n---\n",
  "---\nk: ü\n---\n", "---\nk: über alles   # Ünicode\nl: 🦀\nm: Привіт\n---\n\n", "---\nÜ: 1\n🦀 key: [ü, 🦀, Я]\nЯ:\n  - ß\n  - 漢字\n---\n\n", "---\n🦀\n---\n", "---\n-ü: ?🦀\nq: \"Я\"\n---\n",
  "---\nlink: \"[[Old Note]]\"\nmany: [\"[[Old Note|x]]\", other]\n---\n\n",
];

const fields = (front) => f.parse(front).fields;
const opsFor = (front) => {
  const ops = [], keys = fields(front).map((x) => x.key);
  for (let i = 0; i < 4; i++) {
    const key = rand(3) && keys.length ? pick(keys) : pick(["new", "due", "with space", "bad: key", "#no"]);
    if (!rand(6)) { const to = pick(["renamed", "k0", "-bad -"]); ops.push({ key, rename: to, out: f.rename(front, key, to) }); continue; }
    const next = rand(5) ? randomValue() : null;
    ops.push({ key, type: next?.type ?? null, value: next?.value ?? null, out: f.set(front, key, next) });
  }
  return ops;
};

/** The lines of every entry but `key`, plus comments: what a change of `key` may not touch. */
const others = (front, key) => {
  const d = fields(front);
  return d.filter((x) => x.key !== key).map((x) => JSON.stringify(x));
};
const commentsOf = (front) => front.split("\n").filter((l) => /^\s*#/.test(l));

function check(front) {
  const before = f.parse(front);
  for (const field of before.fields) {
    const next = randomValue();
    const out = f.set(front, field.key, next);
    if (field.readonly) { assert.equal(out, null, "read-only changed: " + front); assert.equal(f.set(front, field.key, null), null); continue; }
    if (out === null) continue;   // a value that cannot be written (control characters)
    const got = fields(out).find((x) => x.key === field.key);
    assert.ok(got, `lost ${field.key} in ${JSON.stringify(out)}`);
    assert.deepEqual(got.value, next.value, `${JSON.stringify(front)} -> ${JSON.stringify(out)}`);
    if (next.type !== "text" && !(next.type === "date" && got.type === "date")) assert.equal(got.type, next.type, out);
    assert.deepEqual(others(out, field.key), others(front, field.key), `neighbours changed: ${JSON.stringify(front)} -> ${JSON.stringify(out)}`);
    // every byte outside the entry stays
    let a = 0;
    while (a < front.length && front[a] === out[a]) a++;
    for (const c of commentsOf(front)) assert.ok(commentsOf(out).includes(c), "comment lost: " + JSON.stringify([front, out]));
    assert.equal(f.set(out, field.key, next), out, "writing the same value again changes nothing");
    const body = pick(["", "text\n", "\nstarts blank", "---\nrule"]);
    const [head] = splitFront(serialize(out, body));
    assert.equal(head.trimEnd(), out.trimEnd(), "front matter and body stay apart");
    const removed = f.set(out, field.key, null);
    assert.ok(removed !== null && !fields(removed).some((x) => x.key === field.key));
    assert.deepEqual(others(removed, field.key), others(front, field.key));
  }
  if (before.ok) {
    const added = f.set(front, "zz added", { type: "text", value: pick(WORDS) });
    if (added !== null) {
      const back = f.set(added, "zz added", null);
      // adding and removing is byte for byte the start again (an empty block is dropped altogether)
      if (fields(front).length || commentsOf(front).length) assert.equal(back, front, JSON.stringify([front, added]));
    }
  }
}

// ── hand-written expectations ──
const t = (value) => ({ type: "text", value });
const doc = "---\n# about\ntitle: \"A: b\"   # c\ntags:\n  - x\n  - y\nnested:\n  a: 1\nstatus: active\n---\n\n";
assert.equal(f.set(doc, "title", t("new")), doc.replace("\"A: b\"", "\"new\""), "quoting and comment stay");
assert.equal(f.set(doc, "tags", { type: "list", value: ["y", "z"] }), doc.replace("  - x\n  - y\n", "  - y\n  - z\n"), "block list stays a block list");
assert.equal(f.set(doc, "nested", t("x")), null);
assert.equal(f.set(doc, "due", { type: "date", value: "2026-01-02" }), doc.replace("active\n", "active\ndue: 2026-01-02\n"));
assert.equal(f.rename(doc, "nested", "other"), doc.replace("nested:", "other:"), "renaming keeps even a read-only value");
assert.equal(f.set("", "priority", t("high")), "---\npriority: high\n---\n\n");
assert.equal(f.set("---\npriority: high\n---\n\n", "priority", null), "");
assert.equal(f.set("---\n---\n", "n", t("12")), "---\nn: \"12\"\n---\n", "text that looks like a number is quoted");
assert.equal(f.parse("---\nunfinished: \"quote\nother: 1\n---\n").ok, false);
assert.equal(f.set("---\njust text\n---\n", "a", t("b")), null);
assert.equal(f.mapValues(HAND.at(-1), (v) => (v.startsWith("[[Old Note") ? v.replace("Old Note", "New") : null)), "---\nlink: \"[[New]]\"\nmany: [\"[[New|x]]\", other]\n---\n\n");
assert.ok(f.matches(f.pairs("---\nPriority: High\ndue: 2026-03-04\n---\n"), "priority:high"));
assert.ok(f.matches(f.pairs("---\ndue: 2026-03-04\n---\n"), "due:2026-03"));
assert.ok(!f.matches(f.pairs("---\ndue: 2026-03-04\n---\n"), "due:2026-0"));

// search: a property term matches the property, and still the literal text
const note = (title, front, body = "") => ({ title, front, body, folder: "", modified: 0 });
const found = (q) => search([note("a", "---\npriority: high\n---\n"), note("b", "", "see priority:high here"), note("c", "---\npriority: low\n---\n")], q).map((h) => h.id).sort();
assert.deepEqual(found("priority:high"), [0, 1]);
assert.deepEqual(found("-priority:high"), [2]);

// ── randomised round trip ──
for (const front of HAND) check(front);
for (let i = 0; i < 4000; i++) check(randomFront());
// arbitrary junk must never throw, and what is not understood must not be written
const JUNK = ["a", ":", " ", "-", "\"", "'", "[", "]", "{", "#", "|", "\n", "\n", "x: ", "---\n", "\r", "\t", "&", "é", "ü", "🦀", "Я", ": ü", "- 🦀"];
for (let i = 0; i < 4000; i++) {
  const front = "---\n" + Array.from({ length: rand(24) }, () => pick(JUNK)).join("") + "\n---\n";
  const d = f.parse(front);
  if (!d.ok) assert.equal(f.set(front, "a", t("b")), null);
  check(front);
}

// ── fixtures shared with Rust ──
seed = 7;
const junk = () => "---\n" + Array.from({ length: rand(20) }, () => pick(JUNK)).join("") + "\n---\n";
const cases = [...HAND, doc, ...Array.from({ length: 260 }, randomFront), ...Array.from({ length: 200 }, junk)]
  .map((front) => ({ front, ...f.parse(front), pairs: f.pairs(front), ops: opsFor(front) }));
const path = new URL("./fixtures/front-matter.json", import.meta.url);
const json = "[\n" + cases.map((c) => JSON.stringify(c)).join(",\n") + "\n]\n";
if (process.argv.includes("--write")) writeFileSync(path, json);
else assert.equal(readFileSync(path, "utf8"), json, "fixtures are stale: run with --write and re-run cargo test");
console.log(`properties: ok (${cases.length} shared cases)`);
