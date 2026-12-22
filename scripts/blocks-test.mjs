// node scripts/blocks-test.mjs — the block model and moving: nothing is lost, and moving back restores the text.
import assert from "node:assert/strict";
import { model, foldables, moveBlocks, deleteBlocks, duplicateBlocks, turnInto, highlight, dropTargets, reach, shape, KINDS, columns } from "../web/js/block-model.js";
import { parser, GFM } from "@lezer/markdown";

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { console.error("FAIL " + name); throw e; } };
const types = (text) => model(text).blocks.map((b) => `${b.type}:${b.line}-${b.end}${b.depth ? "@" + b.depth : ""}`);
const line = (text, s) => { const i = text.split("\n").indexOf(s); assert.ok(i >= 0, "no line " + s); return i; };
const src = (text, s, section = true) => { const m = model(text); const b = m.blocks.find((x) => x.line === line(text, s)); return { line: b.line, end: reach(b, section) }; };
const move = (text, what, before, depth = 0) => moveBlocks(text, [src(text, what)], { line: before == null ? text.split("\n").length : line(text, before), depth })?.text;

test("block kinds", () => {
  assert.deepEqual(types("# A\n\ntext\nmore\n\n- a\n  - b\n- c\n\n```js\n- no\n\n```\n\n> [!TIP]\n> x\n\n| a |\n| - |\n| 1 |\n\n![i](x.png)\n\n---\n"),
    ["heading:0-0", "text:2-3", "item:5-6", "item:6-6@1", "item:7-7", "code:9-12", "callout:14-15", "table:17-19", "image:21-21", "rule:23-23"]);
});
test("lazy continuation and fences in lists", () => {
  assert.deepEqual(types("- a\nlazy\n\n  ```\n  - x\n\n  ```\n- b\n> q\nlazy too\n"), ["item:0-6", "item:7-7", "quote:8-9"]);
});
test("front matter, math and details", () => {
  assert.deepEqual(types("---\ntitle: x\n---\n\n$$\n- a\n= b\n$$\n\n<details>\n<summary>s</summary>\n\nhidden\n\n</details>\n\nend"), ["front:0-2", "math:4-7", "details:9-14", "text:16-16"]);
});
test("sections and foldables", () => {
  const t = "# A\n\n## B\n\ntext\n\n## C\n- x\n  - y\n\n# D\n\n```\nq\n```";
  const m = model(t);
  assert.deepEqual(m.blocks.filter((b) => b.type === "heading").map((b) => [b.line, b.section]), [[0, 8], [2, 4], [6, 8], [10, 14]]);
  assert.deepEqual(foldables(m).map((f) => [f.type, f.line, f.end]), [["heading", 0, 8], ["heading", 2, 4], ["heading", 6, 8], ["item", 7, 8], ["heading", 10, 14], ["code", 12, 14]]);
});

test("paragraph moves with blank lines right", () => {
  const t = "one\n\ntwo\n\nthree\n";
  assert.equal(move(t, "three", "one"), "three\n\none\n\ntwo\n");
  assert.equal(move(t, "one", null), "two\n\nthree\n\none\n");
});
test("list items: order, nesting, numbering", () => {
  const t = "1. a\n2. b\n3. c";
  assert.equal(move(t, "3. c", "1. a"), "1. c\n2. a\n3. b");
  assert.equal(move(t, "3. c", null, 1), "1. a\n2. b\n   1. c");
  const n = "- a\n  - b\n    body\n- c";
  assert.equal(move(n, "  - b", null, 0), "- a\n- c\n- b\n  body");
  assert.equal(move(n, "- c", "  - b", 1), "- a\n  - c\n  - b\n    body");
});
test("a list does not turn loose because another list stands nearby", () => {
  assert.equal(move("- a\n\n1. one\n2. two", "2. two", "1. one"), "- a\n\n1. two\n2. one");
});
test("heading takes its section", () => {
  const t = "# A\n\na\n\n# B\n\nb\n";
  assert.equal(move(t, "# B", "# A"), "# B\n\nb\n\n# A\n\na\n");
});
test("fence inside a list moves with its item", () => {
  const t = "- a\n  ```\n  code\n  ```\n- b";
  assert.equal(move(t, "- a", null), "- b\n- a\n  ```\n  code\n  ```");
});
test("lazy lines follow their item", () => {
  assert.equal(move("- a\nlazy\n- b", "- a", null, 1), "- b\n  - a\n    lazy");
});
test("a paragraph never merges into its neighbour", () => {
  const t = "- a\n- b\n\npara";
  assert.equal(move(t, "para", "- b"), "- a\n\npara\n\n- b");
  assert.equal(move("> q\n\nx\n\ny", "y", "x"), "> q\n\ny\n\nx");
});
test("CRLF stays CRLF", () => {
  const r = moveBlocks("a\r\n\r\nb\r\n", [{ line: 2, end: 2 }], { line: 0 });
  assert.equal(r.text, "b\r\n\r\na\r\n");
});
test("front matter stays first", () => {
  const m = model("---\na: 1\n---\n\nx\n\ny");
  assert.ok(dropTargets(m, [{ line: 6, end: 6 }]).every((t) => t.line > 2));
});
test("delete and duplicate", () => {
  assert.equal(deleteBlocks("1. a\n2. b\n3. c", [{ line: 0, end: 0 }]).text, "1. b\n2. c");
  assert.equal(deleteBlocks("a\n\nb\n\nc", [{ line: 2, end: 2 }]).text, "a\n\nc");
  assert.equal(duplicateBlocks("1. a\n2. b", [{ line: 0, end: 0 }]).text, "1. a\n2. a\n3. b");
  assert.equal(duplicateBlocks("x ^id1\n\ny", [{ line: 0, end: 0 }]).text, "x\n\nx\n\ny".replace("x", "x ^id1"));
});
test("turn into", () => {
  assert.equal(turnInto("a\nb", [{ line: 0, end: 1 }], "h2").text, "## a b");
  assert.equal(turnInto("# a", [{ line: 0, end: 0 }], "task").text, "- [ ] a");
  assert.equal(turnInto("a\n\nb", [{ line: 0, end: 2 }], "ordered").text, "1. a\n\n2. b");
  assert.equal(turnInto("a\nb", [{ line: 0, end: 1 }], "callout").text, "> [!NOTE]\n> a\n> b");
  assert.equal(turnInto("> [!TIP]\n> a", [{ line: 0, end: 1 }], "text").text, "a");
  assert.equal(turnInto("```js\nx\n```", [{ line: 0, end: 2 }], "text").text, "x");
  assert.equal(turnInto("- a\n  - b", [{ line: 0, end: 1 }], "h1").text, "# a\n- b");
  assert.equal(turnInto("- a\n  - b", [{ line: 0, end: 1 }], "ordered").text, "1. a\n   - b");
  assert.equal(highlight("- a\n- b", [{ line: 0, end: 1 }]).text, "- <mark>a</mark>\n- <mark>b</mark>");
  assert.equal(highlight("<mark>a</mark>", [{ line: 0, end: 0 }]).text, "a");
});

// ── Random documents ──────────────────────────────────────
let seed = 1;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
let word = 0;
const w = () => pick(["alpha", "beta", "gamma", "delta", "one", "two", "π", "Ünï"]) + ++word;

function list(depth, lazy) {
  const out = [], ordered = rnd(3) === 0;
  const start = ordered && rnd(4) === 0 ? 3 : 1;
  const count = 1 + rnd(3);
  for (let i = 0; i < count; i++) {
    const marker = ordered ? `${start + i}. ` : "- ";
    const task = !ordered && rnd(5) === 0 ? "[ ] " : "";
    out.push(marker + task + w());
    const pad = " ".repeat(marker.length);
    if (lazy && rnd(5) === 0) out.push(w());
    else if (rnd(6) === 0) out.push(pad + w());
    if (rnd(8) === 0) out.push(pad + "```", pad + "- " + w(), pad + "```");
    if (depth < 2 && rnd(3) === 0) out.push(...list(depth + 1, lazy).map((l) => pad + l));
  }
  return out;
}
function document_(lazy, tight) {
  const parts = [];
  if (rnd(6) === 0) parts.push(["---", "title: " + w(), "---"]);
  const count = 2 + rnd(7);
  let lastList = false;
  for (let i = 0; i < count; i++) {
    const k = rnd(10);
    // two lists in a row would be one list: keep a canonical document canonical
    if (k < 3 && !lastList) { parts.push(list(0, lazy)); lastList = true; continue; }
    lastList = false;
    if (k === 3) parts.push(["#".repeat(1 + rnd(3)) + " " + w()]);
    else if (k === 4) parts.push(["```js", w(), "", "# " + w(), "```"]);
    else if (k === 5) parts.push(["> " + w(), lazy ? w() : "> " + w()]);
    else if (k === 6) parts.push(["| " + w() + " |", "| --- |", "| " + w() + " |"]);
    else if (k === 7) parts.push(["$$", w(), "$$"]);
    else if (k === 8) parts.push(["> [!NOTE]", "> - " + w()]);
    else parts.push(rnd(2) ? [w()] : [w(), w()]);
  }
  let text = parts.map((p) => p.join("\n")).join("\n\n");
  if (tight) text = text.replace(/^(#{1,3} .*)\n\n/gm, "$1\n");
  return text + (rnd(2) ? "\n" : "");
}
const lists = (text) => { let n = 0; parser.configure(GFM).parse(text.replace(/\r\n/g, "\n")).iterate({ enter: (x) => { if (/List$/.test(x.name)) n++; } }); return n; };
const content = (text) => text.split(/\r?\n/).map((l) => l.trim().replace(/^(?:[-+*]|\d+[.)])(\s+|$)/, "").trim()).filter(Boolean).sort();

function randomMove(text) {
  const eol = text.replace(/\r\n/g, "\n");
  const m = model(eol);
  const movable = m.blocks.filter((b) => b.type !== "front");
  if (!movable.length) return null;
  const b = pick(movable);
  const source = { line: b.line, end: reach(b) };
  const targets = dropTargets(m, [source]);
  if (!targets.length) return null;
  const t = pick(targets);
  return { m, b, source, target: { line: t.line, depth: t.min + rnd(t.max - t.min + 1) } };
}

for (const [name, lazy, tight, crlf] of [["canonical", false, false, false], ["canonical CRLF", false, false, true], ["lazy and tight", true, true, false]]) {
  test("random moves, " + name, () => {
    let done = 0, refused = 0, restored = 0, tried = 0;
    for (let i = 0; i < 1500; i++) {
      seed = i * 7919 + 13 + (lazy ? 1 : 0); word = 0;
      let text = document_(lazy, tight);
      if (crlf) text = text.replace(/\n/g, "\r\n");
      const op = randomMove(text);
      if (!op) continue;
      const r = moveBlocks(text, [op.source], op.target);
      if (!r) { refused++; if (process.env.REFUSED) console.log("refused", JSON.stringify(text), JSON.stringify(op.source), JSON.stringify(op.target)); continue; }
      done++;
      const why = () => `seed ${i}: ${JSON.stringify(text)} ${JSON.stringify(op.source)} -> ${JSON.stringify(op.target)} = ${JSON.stringify(r.text)}`;
      assert.deepEqual(content(r.text), content(text), why());
      assert.equal(shape(r.text.replace(/\r\n/g, "\n")), shape(text.replace(/\r\n/g, "\n")), why());
      if (crlf) assert.ok(!/(^|[^\r])\n/.test(r.text), why());
      if (lazy || tight) continue;
      // two lists that only the moved block kept apart become one: their numbers cannot come back
      if (lists(r.text) !== lists(text)) continue;
      // (a number that cannot start a list is a lazy line, which is re-indented with its item)
      const own = text.split(/\r?\n/).slice(op.source.line, op.source.end + 1).filter((l) => l.trim());
      if (own.some((l) => columns(l) < columns(own[0]))) continue;
      // and back: before whatever came after the block, at its old depth
      const lines = text.split(/\r?\n/);
      let next = op.source.end + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const after = next < lines.length ? r.map.get(next) : r.text.split(/\r?\n/).length;
      const m2 = model(r.text.replace(/\r\n/g, "\n"));
      const nb = m2.blocks.find((x) => x.line === r.start);
      if (!nb || after === undefined) continue;
      // a lone "3." moved under another item must start at 1 there, and cannot remember the 3
      const number = (t) => /^\s*(\d+)[.)]/.exec(t)?.[1];
      if (number(own[0]) > 1 && number(r.text.split(/\r?\n/)[r.start]) === "1") continue;
      tried++;
      const back = moveBlocks(r.text, [{ line: r.start, end: r.end }], { line: after, depth: op.b.depth });
      if (back?.text === text) restored++;
      else if (process.env.SHOW) console.log(why(), "back", JSON.stringify(back?.text));
    }
    console.log(`  ${name}: ${done} moved, ${refused} refused` + (tried ? `, ${restored}/${tried} restored exactly` : ""));
    assert.ok(done > 1200, "too few moves happened");
    assert.ok(refused < (done + refused) * 0.05, "too many moves refused");
    if (tried) assert.ok(restored === tried, `moving back failed ${tried - restored} times`);
  });
}

test("random delete, duplicate and turn into keep the words", () => {
  for (let i = 0; i < 800; i++) {
    seed = i * 101 + 5; word = 0;
    const text = document_(false, false);
    const op = randomMove(text);
    if (!op) continue;
    const words = (s) => (s.match(/(alpha|beta|gamma|delta|one|two|π|Ünï)\d+/g) || []).sort();
    const own = words(text.split("\n").slice(op.source.line, op.source.end + 1).join("\n"));
    const rest = words(text).filter((x) => !own.includes(x));
    assert.deepEqual(words(deleteBlocks(text, [op.source]).text), rest, "delete " + i);
    assert.deepEqual(words(duplicateBlocks(text, [op.source]).text), [...words(text), ...own].sort(), "duplicate " + i);
    const kind = pick(KINDS);
    const t = turnInto(text, [op.source], kind);
    if (t) assert.deepEqual(words(t.text), words(text), `turn ${kind} ${i}: ${JSON.stringify(text)} ${JSON.stringify(t.text)}`);
  }
});

test("5,000 lines are quick", () => {
  seed = 99; word = 0;
  let text = "";
  while (text.split("\n").length < 5000) text += document_(false, false).replace(/^---\ntitle: .*\n---\n\n/, "") + "\n\n";
  let t = performance.now();
  const m = model(text);
  foldables(m);
  const parse = performance.now() - t;
  const b = m.blocks[10];
  t = performance.now();
  const r = moveBlocks(text, [{ line: b.line, end: reach(b, false) }], { line: m.blocks[m.blocks.length - 3].line, depth: 0 });
  console.log(`  ${text.split("\n").length} lines, ${m.blocks.length} blocks: model ${parse.toFixed(1)} ms, move ${(performance.now() - t).toFixed(1)} ms${r ? "" : " (refused)"}`);
  assert.ok(parse < 500);
});

console.log(`blocks: ${passed} tests passed`);
