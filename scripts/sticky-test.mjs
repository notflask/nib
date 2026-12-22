// node scripts/sticky-test.mjs: which headings the sticky bar shows.
import assert from "node:assert/strict";

const { headingsOf, pathAt } = await import("../web/js/sticky-heading.js");
const md = "---\ntitle: # no\n---\n# A\ntext\n## B *b* ##\n```\n# not one\n```\n### C\n#### D\n## E\n#tag\n";
const list = headingsOf(md);
assert.deepEqual(list.map((h) => h.depth + h.text), ["1A", "2B b", "3C", "4D", "2E"]);
assert.ok(list.every((h) => md.slice(h.from).startsWith("#".repeat(h.depth) + " ")));
const names = (pos) => pathAt(list, "from", pos).map((h) => h.text);
assert.deepEqual(names(0), []);
assert.deepEqual(names(list[1].from), ["A", "B b"]);
assert.deepEqual(names(list[3].from), ["B b", "C", "D"]);   // at most three, the closest
assert.deepEqual(names(md.length), ["A", "E"]);
console.log("sticky ok");
