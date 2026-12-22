// node scripts/columns-test.mjs: "::: columns" blocks in the preview's Markdown, the export and the PDF.
import assert from "node:assert/strict";
import { Marked } from "marked";
import { columnBlocks, positions, sharedExtensions, taskChange } from "../web/js/md-ext.js";
import { exportBody } from "../web/js/md-html.js";

const md = "intro\n\n::: columns\n## Left\n- [ ] one\n+++\n```\n:::\n+++\n```\n\n- [x] two\n:::\n\nafter\n";
assert.deepEqual(columnBlocks(md.split("\n")), [{ open: 2, breaks: [5], end: 12 }]);
assert.deepEqual(columnBlocks("::: columns\na".split("\n")), []);

const marked = new Marked({ gfm: true });
marked.use({ extensions: sharedExtensions });
const { blocks } = positions(md, md, md.split("\n").map((_, i) => i), marked);
const cols = blocks.find((b) => b.token.type === "columns");
assert.equal(cols.token.cols.length, 2);
assert.equal(cols.line, 3);
// tasks inside columns point at their own source lines, so ticking them writes the right one
assert.deepEqual(cols.tasks.map((t) => [t.line, t.label]), [[5, "one"], [12, "two"]]);
for (const task of cols.tasks) assert.ok(taskChange(md, task));
assert.equal(blocks.at(-1).token.type, "paragraph");

const html = exportBody(md);
assert.equal(html.split('class="pv-col"').length, 3);
assert.ok(html.includes("--cols:2") && html.includes("<h2") && !html.includes("::: columns"));
assert.ok(exportBody("::: columns\nno end").includes("::: columns"));
console.log("columns ok");
