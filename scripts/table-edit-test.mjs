// node scripts/table-edit-test.mjs: Markdown tables as they are edited in the source editor.
import assert from "node:assert/strict";
import { cellAt, cells, displayWidth, gridTable, tableEdit, tsvGrid } from "../web/js/md-table.js";

assert.deepEqual(cells("| a\\|b | `x|y` | $|z|$ | [[n|m]] |"), ["a\\|b", "`x|y`", "$|z|$", "[[n|m]]"]);
assert.deepEqual(cells("a | b"), ["a", "b"]);
assert.deepEqual(cells("| a |  |"), ["a", ""]);
assert.equal(cellAt("| `a|b` | c |", 10), 1);
assert.equal(displayWidth("漢字"), 4);
assert.equal(displayWidth("é🚀"), 3);

const t = ["| name | 漢 |", "|:--|--:|", "| 🚀 | 1 |", "| b | 2 |"];
assert.equal(tableEdit(t, "format", 2, 0).insert, "| name | 漢   |\n| :--- | ---: |\n| 🚀   | 1    |\n| b    | 2    |");
assert.equal(tableEdit(t, "colRight", 2, 0).insert.split("\n")[0], "| 漢   | name |");
assert.equal(tableEdit(t, "colRight", 2, 0).insert.split("\n")[1], "| ---: | :--- |");
assert.equal(tableEdit(t, "alignCenter", 0, 0).insert.split("\n")[1], "| :---: | ---: |");
assert.equal(tableEdit(t, "alignRight", 0, 1).insert.split("\n")[1], "| :--- | --- |");
assert.equal(tableEdit(t, "fall", 2, 0).insert.split("\n")[3], "| 🚀   | 1    |");
const e = tableEdit(t, "row", 3, 1);
assert.deepEqual([e.insert.split("\n").length, e.r, e.c, e.insert.slice(e.offset, e.offset + 1)], [5, 4, 1, " "]);
assert.equal(tableEdit(["  | a |", "  | --- |"], "row", 0, 0).insert.split("\n")[2], "  |     |");
assert.equal(tableEdit(["| a |", "| b |"], "format", 0, 0), undefined);

assert.equal(tsvGrid("one\ttwo"), null);
assert.equal(tsvGrid("\tindented\n\tcode"), null);
assert.equal(gridTable(tsvGrid("Item\tCost\nTea | milk\t2,50\n")), "| Item        | Cost |\n| ----------- | ---: |\n| Tea \\| milk | 2,50 |");
console.log("table edit ok");
