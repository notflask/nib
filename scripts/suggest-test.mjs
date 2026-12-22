// Tests for suggestion mode. Run: node scripts/suggest-test.mjs [seed]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EditorState, StateEffect } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import { accept, acceptAll, activate, load, locate, reject, suggestField, decorations, undoable } from "../web/js/suggest.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };
let seed = Number(process.argv[2]) || 20261222;
const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; };
const BITS = ["alpha", "beta", " ", " ", "\n", "\n", "# ", "- [ ] ", "**", ". ", "😀", "é", "x"];
const text = (len) => Array.from({ length: len }, () => BITS[rnd(BITS.length)]).join("");

t("places match the cases shared with the Rust side", () => {
  for (const c of JSON.parse(readFileSync(new URL("fixtures/suggest-places.json", import.meta.url))))
    assert.equal(locate(c.body, c.s), c.at, c.name);
});

/** The suggestion an agent would make for body[from..to] → neu (as `make` in suggest.rs). */
let ids = 0;
function make(body, from, to, neu) {
  let size = 64, before, after;
  for (;; size *= 2) {
    before = body.slice(Math.max(0, from - size), from);
    after = body.slice(to, to + size);
    const needle = before + body.slice(from, to) + after;
    if (body.indexOf(needle) === body.lastIndexOf(needle) || size >= 512) break;
  }
  return { id: String(++ids), agent: "claude-code", reason: "", created: ids, old: body.slice(from, to), new: neu, before, after, end: false, base: "" };
}

function editor(doc) {
  const view = {
    state: EditorState.create({ doc, extensions: [history(), suggestField, undoable] }),
    dispatch: (spec) => { view.state = (spec.startState ? spec : view.state.update(spec)).state; },
  };
  return view;
}
const items = (v) => v.state.field(suggestField).items;
const put = (v, list) => v.dispatch({ effects: load.of({ noteId: 1, items: list }) });
const type = (v, from, to, insert) => v.dispatch({ changes: { from, to, insert }, userEvent: "input.type" });

t("accept applies exactly the change, anywhere the user typed around it (randomised)", () => {
  let applied = 0, outdated = 0;
  for (let round = 0; round < 1500; round++) {
    const body = text(10 + rnd(60)) + " UNIQUE" + round + " words here " + text(10 + rnd(60));
    const from = body.indexOf("UNIQUE"), to = from + ("UNIQUE" + round + " words").length;
    const neu = rnd(4) ? text(rnd(6)) + "new" : "";
    const v = editor(body);
    put(v, [make(body, from, to, neu)]);
    assert.equal(items(v)[0].at, from);
    let start = from;
    for (let k = rnd(5); k >= 0; k--) {
      // edits strictly before or after the passage, sometimes right against it
      const before = rnd(2), lo = before ? 0 : start + (to - from), hi = before ? start : v.state.doc.length;
      const a = rnd(4) ? lo + rnd(hi - lo + 1) : before ? hi : lo, b = Math.min(hi, a + (rnd(3) ? 0 : rnd(5)));
      const ins = text(rnd(4));
      type(v, a, b, ins);
      if (before) start += ins.length - (b - a);
    }
    const was = v.state.doc.toString();
    assert.equal(was.slice(start, start + (to - from)), body.slice(from, to));
    const it = items(v)[0];
    assert.equal(it.at, start, "the passage is followed, never another one");
    assert.ok(accept(v, it.s.id));
    applied++;
    assert.equal(v.state.doc.toString(), was.slice(0, start) + neu + was.slice(start + to - from));
    assert.equal(items(v).length, 0);
  }
  assert.ok(applied === 1500 && outdated === 0);
});

t("a passage that was edited is outdated and never applied (randomised)", () => {
  for (let round = 0; round < 500; round++) {
    const body = text(rnd(30)) + "\nthe target sentence " + round + "\n" + text(rnd(30));
    const from = body.indexOf("the target"), to = body.indexOf("\n", from);
    const v = editor(body);
    put(v, [make(body, from, to, "replaced")]);
    type(v, from + 1 + rnd(to - from - 2), from + to - from - 1, "~");
    const now = v.state.doc.toString();
    assert.equal(items(v)[0].at, null, JSON.stringify(now));
    assert.equal(accept(v, items(v)[0].s.id), false);
    assert.equal(v.state.doc.toString(), now);
    assert.equal(decorations(v.state).size, 0);
    undo(v);
    assert.equal(items(v)[0].at, from, "undoing the edit finds it again");
  }
});

t("several suggestions: accept all, one undo step each; reject leaves the text", () => {
  const body = "one\ntwo\nthree\n";
  const v = editor(body);
  const list = [make(body, 0, 3, "1"), make(body, 4, 7, "2"), make(body, 8, 13, "3")];
  put(v, list);
  acceptAll(v);
  assert.equal(v.state.doc.toString(), "1\n2\n3\n");
  undo(v);
  assert.equal(v.state.doc.toString(), "1\n2\nthree\n");
  assert.deepEqual(items(v).map((i) => i.s.id), [list[2].id], "undo brings the suggestion back");
  undo(v); undo(v);
  assert.equal(items(v).length, 3);
  assert.equal(v.state.doc.toString(), body);
  redo(v);
  assert.equal(v.state.doc.toString(), "1\ntwo\nthree\n");
  const w = editor(body);
  put(w, list);
  w.dispatch({ effects: activate.of(list[1].id) });
  assert.ok(reject(w, list[1].id));
  assert.equal(w.state.doc.toString(), body);
  assert.deepEqual(items(w).map((i) => i.s.id), [list[0].id, list[2].id]);
});

t("appends go to the end; read-only editors refuse", () => {
  const v = editor("abc");
  put(v, [{ ...make("abc", 3, 3, "\nmore"), end: true }]);
  type(v, 3, 3, " typed");
  accept(v, items(v)[0].s.id);
  assert.equal(v.state.doc.toString(), "abc typed\nmore");
  const ro = editor("abc");
  ro.state = EditorState.create({ doc: "abc", extensions: [suggestField, EditorState.readOnly.of(true)] });
  put(ro, [make("abc", 0, 1, "x")]);
  assert.equal(accept(ro, items(ro)[0].s.id), false);
  assert.equal(reject(ro, items(ro)[0].s.id), false);
});

console.log(`${n} tests passed`);
