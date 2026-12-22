// Start page: section order and visibility, greeting. Run: node scripts/home-test.mjs
import assert from "node:assert/strict";
import { SECTIONS, greetingKey, moved, sections } from "../web/js/home/model.js";

const ids = (order, hidden) => sections(order, hidden).map((s) => (s.on ? s.id : "-" + s.id));
assert.deepEqual(ids(), SECTIONS);
assert.deepEqual(ids(["pinned", "nope", "pinned", "today"], ["recent"]), ["pinned", "today", "upcoming", "-recent"]);
assert.deepEqual(ids("broken", null), SECTIONS);
assert.deepEqual(moved([], "recent", -1), ["today", "recent", "upcoming", "pinned"]);
assert.deepEqual(moved([], "today", -1), SECTIONS);
assert.deepEqual(moved([], "pinned", 1), SECTIONS);
assert.deepEqual([3, 7, 14, 20, 23].map(greetingKey), ["night", "morning", "day", "evening", "night"]);
console.log("home: passed");
