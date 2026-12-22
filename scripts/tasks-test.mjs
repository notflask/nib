// Task view: filtering, grouping and the line edits it makes. Run: node scripts/tasks-test.mjs
import assert from "node:assert/strict";
import { parseLine, scanNotes, scanTaskBody, setDue, toDay } from "../web/js/calendar/model.js";
import { filterTasks, groupTasks, keyOf } from "../web/js/tasks/model.js";

const notes = [
  { body: "- [ ] late @2026-03-01\n- [ ] now @2026-03-05 #x\n- [ ] later @2026-03-09\n- [ ] someday\n- [x] old @2026-03-01\n", folder: "Uni/Math", title: "B", tags: [] },
  { body: "- [ ] work item\n", folder: "Work", title: "A", tags: ["job"] },
  { body: "- [ ] template\n", folder: "Templates", title: "T", tags: [] },
];
const items = scanNotes(notes, new Map(), scanTaskBody);
assert.equal(items.length, 6);
const noteOf = (id) => notes[id];
const titles = (list) => list.map((t) => t.title);
const today = toDay("2026-03-05");

assert.deepEqual(groupTasks(filterTasks(items, {}, noteOf), "date", today, noteOf).map((g) => [g.id, titles(g.items)]),
  [["overdue", ["late"]], ["today", ["now"]], ["upcoming", ["later"]], ["none", ["work item", "someday"]]]);
assert.deepEqual(groupTasks(filterTasks(items, { done: true }, noteOf), "date", today, noteOf).at(-1).id, "done");
const old = items.find((t) => t.title === "old"), keep = new Set([keyOf(old)]);
assert.equal(groupTasks(filterTasks(items, {}, noteOf, keep), "date", today, noteOf, keep)[0].items.length, 2, "a just ticked task stays put");
assert.deepEqual(groupTasks(filterTasks(items, {}, noteOf), "note", today, noteOf).map((g) => g.note.title), ["B", "A"], "by notebook, then title");
assert.deepEqual(titles(filterTasks(items, { book: "Uni" }, noteOf)).length, 4);
assert.deepEqual(titles(filterTasks(items, { tag: "x" }, noteOf)), ["now"]);
assert.deepEqual(titles(filterTasks(items, { tag: "job" }, noteOf)), ["work item"]);
assert.deepEqual(titles(filterTasks(items, { text: "SOME" }, noteOf)), ["someday"]);
assert.deepEqual(filterTasks(items, {}, () => undefined), [], "notes out of scope are left out");

assert.equal(setDue("- [ ] a", "2026-03-05"), "- [ ] a @2026-03-05");
assert.equal(setDue("- [ ] a @2026-03-01 #t", "2026-03-05"), "- [ ] a @2026-03-05 #t");
assert.equal(setDue("- [ ] a @2026-03-01 #t", null), "- [ ] a #t");
assert.equal(setDue("  * [x] due 1.3.2026 taxes", null), "  * [x] taxes");
assert.equal(setDue("- [ ] due 1.3.2026 taxes", "2026-12-05"), "- [ ] due 5.12.2026 taxes");
assert.equal(setDue("- [ ] a", null), "- [ ] a");
assert.equal(setDue("- plain", "2026-03-05"), null);
assert.equal(parseLine("- [ ] a"), null, "the calendar still ignores undated tasks");
console.log("tasks: passed");
