// node scripts/refs-test.mjs — block and section references: parsing, extraction, rename rules, export.
import assert from "node:assert/strict";
import { blocks, degrade, extract, headings, parseRef, refContext } from "../web/js/refs.js";
import { blockBase, rewriteLinks, snippet } from "../web/web/vault-core.js";

const titles = new Set(["note", "x^2", "x"]);
const exists = (t) => titles.has(t.trim().toLowerCase());
assert.deepEqual(parseRef("Note#A heading|alias", exists), { name: "Note", heading: "A heading" });
assert.deepEqual(parseRef("Note#^b1", exists), { name: "Note", block: "b1" });
assert.deepEqual(parseRef("Note^b1", exists), { name: "Note", block: "b1" });
assert.deepEqual(parseRef("x^2", exists), { name: "x^2" });            // a title wins
assert.deepEqual(parseRef("y^2", exists), { name: "y^2" });            // nothing to hang a block on
assert.deepEqual(parseRef("^b1", exists), { name: "", block: "b1" });
assert.deepEqual(parseRef("#Top", exists), { name: "", heading: "Top" });
assert.deepEqual(refContext("Note#Hea", exists), { name: "Note", sep: "#", query: "Hea" });
assert.deepEqual(refContext("Note^ab", exists), { name: "Note", sep: "^", query: "ab" });
assert.deepEqual(refContext("#^", exists), { name: "", sep: "#^", query: "" });
assert.equal(refContext("Not", exists), null);
assert.equal(refContext("e=mc^", exists), null);

const doc = `---
tags: a
---
# Top

intro line ^p1

## Sub *one*

- item a ^li
  - child
- item b

\`\`\`
## not a heading ^no
\`\`\`

## Sub one

last[^f]

| a |
| - |

^tab

# Next

[^f]: note
`;
assert.deepEqual(headings(doc).map((h) => h.name), ["top", "sub-one", "sub-one-1", "next"]);
assert.equal(extract(doc, { block: "p1" }), "intro line ^p1");
assert.equal(extract(doc, { block: "li" }), "- item a ^li\n  - child");
assert.match(extract(doc, { block: "tab" }), /^\| a \|/);
assert.equal(extract(doc, { block: "no" }), null);
assert.match(extract(doc, { heading: "Sub one" }), /^## Sub \*one\*[\s\S]*not a heading/);
assert.ok(!extract(doc, { heading: "Sub one" }).includes("## Sub one"));
assert.match(extract(doc, { heading: "sub-one-1" }), /last\[\^f\][\s\S]*\[\^f\]: note$/);
assert.equal(extract(doc, { heading: "nope" }), null);
assert.equal(extract("a\nb\nc", { heading: "L2-L3" }), "b\nc");
assert.ok(blocks(doc).some((b) => b.kind === "item" && b.text === "  - child"));
assert.equal(degrade("a ^x1\n^y\n![[N#H|z]] x^2\n```\nb ^no\n```"), "a\n\n↪ N#H x^2\n```\nb ^no\n```");

assert.equal(blockBase("Note^abc"), "Note");
assert.equal(blockBase("^abc"), null);
assert.equal(rewriteLinks("![[Alpha#Part|a]] [[alpha^b1]] [[ Alpha ^b-2 |x]] [[x^2]]", "Alpha", "Beta"), "![[Beta#Part|a]] [[Beta^b1]] [[Beta ^b-2 |x]] [[x^2]]");
assert.equal(rewriteLinks("[[x^2]]", "x", "y", (t) => t === "x^2"), null);
assert.match(snippet("see [[Cat^b1]] now", "cat"), /Cat\^b1/);
console.log("refs: ok");
