// Note cards: stored form, resolving, and that shared pages and exports only ever get the title.
// Usage: node scripts/note-cards-test.mjs
import assert from "node:assert/strict";
import { cardOf, cardText, redactCards, resolveCard } from "../web/js/ext/card-model.js";
import { parseScene, serializeScene } from "../web/js/ext/draw-model.js";
import { exportBody } from "../web/js/md-html.js";

const id = "Uni/Secret \"book\"/Exam.md";   // the web build's link ids are paths
const card = { id: 1, k: "r", p: [[0, 0], [240, 128]], c: 0, w: 1, text: cardText(id, "Exam \"plan\"") };
assert.deepEqual(cardOf(card), { note: id, title: "Exam \"plan\"" });
assert.equal(cardOf({ ...card, text: "note:nonsense" }), null);
assert.equal(cardOf({ ...card, k: "t" }), null);
assert.ok(cardText("x".repeat(600), "t").length <= 512);
assert.deepEqual(cardOf({ k: "r", text: cardText("a", "two\nlines") }), { note: "a", title: "two lines" });

// the format: the drawing stays valid for the parser every version has, and old drawings are untouched
const old = [{ id: 1, k: "r", p: [[0, 0], [10, 10]], c: 0, w: 2 }];
assert.equal(serializeScene(parseScene(serializeScene(old))), serializeScene(old));
const source = serializeScene([...old.map((s) => ({ ...s, id: 2 })), card]);
assert.deepEqual(cardOf(parseScene(source)[1]), cardOf(card));

const notes = [{ linkId: "a", title: "One" }, { linkId: "b", title: "Two" }, { linkId: "c", title: "two" }, { linkId: "d", title: "Gone", trashed: true }];
assert.equal(resolveCard({ note: "b", title: "old name" }, notes).linkId, "b");
assert.equal(resolveCard({ note: "moved", title: "one" }, notes).linkId, "a");
assert.equal(resolveCard({ note: "moved", title: "Two" }, notes), null, "two notes of that title: no guess");
assert.equal(resolveCard({ note: "d", title: "Gone" }, notes), null);

// sharing and exporting: the title and nothing else of the card
const md = "Before\n\n```nib-draw\n" + source + "\n```\n\n> ```nib-draw\n> " + JSON.stringify([card]) + "\n> ```\n";
for (const out of [redactCards(md), exportBody(md)]) {
  assert.ok(out.includes("Exam"));
  assert.ok(!out.includes("Secret"), "no notebook or path of another note leaves the device");
  assert.ok(!out.includes("Exam.md"));
}
assert.deepEqual(cardOf(parseScene(redactCards(source))[1]), { note: "", title: "Exam \"plan\"" });
console.log("note cards: ok");
