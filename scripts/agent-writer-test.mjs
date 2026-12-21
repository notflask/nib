// Tests for the "an agent is writing" playback. Run: node scripts/agent-writer-test.mjs [seed]
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { agentLayer, budget, createWriter, diffText, who } from "../web/js/agent-writer.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };

// ── a tiny seeded generator ──────────────────────────────
let seed = Number(process.argv[2]) || 20261221;
const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; };
const BITS = ["alpha", "beta", "gamma", " ", " ", " ", "\n", "\n", "\n\n", "# ", "- [ ] ", "**", ".", ", ", "😀", "👩‍👩‍👧", "é", "ü", "```js\n", "[[Plan]]", "1", "x"];
const text = (len) => Array.from({ length: len }, () => BITS[rnd(BITS.length)]).join("");
/** A plausible edit: a few local changes, an append, or a whole new text. */
function mutate(s) {
  const kind = rnd(6);
  if (kind === 0) return s + "\n" + text(1 + rnd(20));
  if (kind === 1) return text(rnd(60));
  let out = [...s];
  for (let i = 0, k = 1 + rnd(4); i < k; i++) {
    const at = rnd(out.length + 1), drop = rnd(3) ? rnd(6) : rnd(40), add = rnd(3) ? text(rnd(8)) : "";
    out.splice(at, drop, ...add);
  }
  return out.join("");
}
const apply = (old, changes) => {
  let out = "", pos = 0;
  for (const c of changes) {
    assert.ok(c.from >= pos && c.to >= c.from, "changes are ordered and do not overlap");
    out += old.slice(pos, c.from) + c.insert;
    pos = c.to;
  }
  return out + old.slice(pos);
};

t("diff: applying the changes gives the new text (randomised)", () => {
  for (let i = 0; i < 4000; i++) {
    const a = text(rnd(80)), b = mutate(a);
    assert.equal(apply(a, diffText(a, b)), b, JSON.stringify([a, b]));
  }
});
t("diff: stays small for a small edit, one block for a rewrite", () => {
  const note = Array.from({ length: 2000 }, (_, i) => `Line ${i} of the note`).join("\n");
  const c = diffText(note, note.replace("Line 900 of", "Line 900 inside"));
  assert.deepEqual(c.map((x) => x.insert), ["inside"]);
  assert.deepEqual(diffText("abc", "abc"), []);
  assert.equal(diffText("one two three four five six", "uno dos tres cuatro cinco seis").length, 1);
  const huge = note.replace(/Line/g, "Row");
  assert.equal(apply(note, diffText(note, huge)), huge);
});

// ── a fake editor and clock ──────────────────────────────
function rig(doc, options = {}) {
  let time = 0, ids = 0;
  const timers = new Map();
  const view = {
    state: EditorState.create({ doc, extensions: [history()] }),
    dispatch: (spec) => { view.state = (spec.startState ? spec : view.state.update(spec)).state; },
  };
  const editor = { view };
  const writer = createWriter({ now: () => time, later: (fn, ms) => (timers.set(++ids, { at: time + ms, fn }), ids), cancel: (id) => timers.delete(id) });
  const opts = { agentWrite: true, agentSpeed: "normal", ...options };
  let rows = 0, noteId = 1;
  writer.init({ options: () => opts, views: () => [{ editor, noteId }], onRows: () => rows++ });
  const run = (ms) => {
    const end = time + ms;
    for (;;) {
      const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]);
      time = next[1].at;
      next[1].fn();
    }
    time = end;
  };
  return {
    view, editor, writer, opts, run,
    rows: () => rows,
    switchNote: (id, body) => { noteId = id; view.state = EditorState.create({ doc: body, extensions: [history()] }); },
    agent: (body, agent = "claude-code") => { writer.edited({ agent, noteId, chars: body.length }); writer.patch(editor, noteId, body); },
    doc: () => view.state.doc.toString(),
    layer: () => view.state.field(agentLayer, false),
    /** What the user sees: the document minus hidden text, plus the removed text still on screen. */
    screen() {
      const doc = view.state.doc.toString(), play = view.state.field(agentLayer, false)?.play;
      if (!play) return doc;
      let out = "", pos = 0;
      for (const c = play.iter(); c.value; c.next()) {
        if (c.from > pos) out += doc.slice(pos, c.from), pos = c.from;
        const w = c.value.spec.widget;
        if (!w) pos = Math.max(pos, c.to);
        else if (w.text !== undefined) out += w.text;
      }
      return out + doc.slice(pos);
    },
    undo: () => undo(view),
  };
}

t("the saved text is in the document at once, the screen starts at the old text and ends at the new", () => {
  const before = "# Plan\n\nBuy milk and eggs.\n\nLater: call Sam.\n", after = "# Plan\n\nBuy oat milk and eggs.\n\n## Added\n\n- one\n- two\n";
  const r = rig(before);
  r.agent(after);
  assert.equal(r.doc(), after);
  assert.equal(r.screen(), before);
  assert.ok(r.writer.playing(r.editor));
  r.run(200);
  assert.equal(r.doc(), after, "the document is never half typed");
  r.run(4000);
  assert.equal(r.screen(), after);
  assert.equal(r.writer.playing(r.editor), false);
  assert.equal(r.layer().marks.size > 0, false, "the highlight has faded away");
});

t("one undo step reverts the agent's change and the user's own history stays", () => {
  const r = rig("start\n");
  r.view.dispatch({ changes: { from: 0, insert: "mine " }, userEvent: "input.type" });
  r.agent("mine start\nfirst agent line\nand a second, changed too\n");
  r.run(5000);
  r.undo();
  assert.equal(r.doc(), "mine start\n");
  r.undo();
  assert.equal(r.doc(), "start\n");
});

t("undo during the playback reverts the whole agent change", () => {
  const r = rig("start\n");
  r.agent("start\n" + "words and more words ".repeat(30));
  r.run(300);
  r.undo();
  assert.equal(r.doc(), "start\n");
  assert.equal(r.screen(), "start\n");
  r.run(5000);
  assert.equal(r.writer.playing(r.editor), false);
});

t("typing during the playback shows the rest at once and keeps both", () => {
  const r = rig("alpha\nomega\n");
  r.agent("alpha\nthe agent wrote a whole long sentence here\nomega\n");
  r.run(150);
  assert.notEqual(r.screen(), r.doc());
  r.view.dispatch({ changes: { from: 0, insert: "USER " }, userEvent: "input.type" });
  assert.equal(r.screen(), r.doc(), "nothing stays hidden once the user types");
  assert.equal(r.doc(), "USER alpha\nthe agent wrote a whole long sentence here\nomega\n");
  r.run(100);
  assert.equal(r.writer.playing(r.editor), false);
});

t("a caret or selection moved into text not typed yet shows it", () => {
  const r = rig("a\nz\n");
  r.agent("a\nsomething the user clicks into\nz\n");
  r.view.dispatch({ selection: { anchor: 0 } });
  assert.notEqual(r.screen(), r.doc(), "moving elsewhere keeps the playback");
  r.view.dispatch({ selection: { anchor: 8 } });
  assert.equal(r.screen(), r.doc());
});

t("the user's caret is not moved by the agent", () => {
  const r = rig("one two three\n");
  r.view.dispatch({ selection: { anchor: 4, head: 7 } });
  r.agent("zero one two three\nfour\n");
  const sel = r.view.state.selection.main;
  assert.equal(r.doc().slice(sel.from, sel.to), "two");
});

t("quick appends queue up and read as continuous writing, within the time bound", () => {
  let body = "# Log\n";
  const r = rig(body);
  for (let i = 0; i < 12; i++) {
    const seen = r.screen();
    body += `- entry number ${i} with a little text\n`;
    r.agent(body, i % 2 ? "codex" : "claude-code");
    assert.equal(r.doc(), body);
    assert.ok(r.screen().startsWith(seen), "what was on screen stays, more follows");
    r.run(90);
  }
  r.run(4400);
  assert.equal(r.screen(), body);
  assert.equal(r.writer.playing(r.editor), false);
});

t("playback time is bounded for every size and speed", () => {
  for (const [speed, max] of [["normal", 2800], ["calm", 4000]]) {
    for (const size of [1, 40, 700, 60000]) {
      const r = rig("x\n", { agentSpeed: speed });
      r.agent("x\n" + "word ".repeat(size));
      assert.ok(r.writer.playing(r.editor));
      r.run(max + 70);
      assert.equal(r.writer.playing(r.editor), false, `${speed} ${size}`);
    }
    assert.ok(budget(1, speed) >= 500 && budget(1e6, speed) === max);
  }
});

t("instant speed, switched off, and unannounced changes appear at once", () => {
  for (const options of [{ agentSpeed: "instant" }, { agentWrite: false }]) {
    const r = rig("a\n", options);
    r.agent("a\nb\n");
    assert.equal(r.screen(), "a\nb\n");
    assert.equal(r.writer.playing(r.editor), false);
  }
  const r = rig("a\n");
  r.writer.patch(r.editor, 1, "a\nfrom another program\n"); // no agent event
  assert.equal(r.screen(), "a\nfrom another program\n");
  assert.equal(r.layer(), undefined);
});

t("switching notes drops the playback and leaves the other note alone", () => {
  const r = rig("a\n");
  r.agent("a\n" + "long text ".repeat(50));
  r.run(100);
  r.switchNote(2, "another note\n");
  r.run(3000);
  assert.equal(r.doc(), "another note\n");
  assert.equal(r.screen(), "another note\n");
  assert.equal(r.writer.playing(r.editor), false);
});

t("an unrelated external change during a playback finishes it first", () => {
  const r = rig("a\n");
  r.agent("a\nagent text that takes a while to type\n");
  r.run(100);
  r.writer.patch(r.editor, 2, "replaced by sync\n");
  assert.equal(r.screen(), "replaced by sync\n");
});

t("row marker while writing, gone afterwards", () => {
  const r = rig("a\n");
  r.writer.edited({ agent: "codex", noteId: 7, chars: 100 });
  assert.match(r.writer.rowMark(7), /aw-live.*data-aw="codex"/);
  assert.equal(r.writer.rowMark(8), "");
  r.run(5000);
  assert.equal(r.writer.rowMark(7), "");
  assert.equal(r.rows(), 2);
  assert.deepEqual([who("claude-code").name, who("claude-desktop").name, who("antigravity").name, who("unnamed agent").name], ["Claude", "Claude", "Antigravity", "Agent"]);
});

t("randomised: agent edits, user edits and caret moves always end in the right text", () => {
  for (let round = 0; round < 1500; round++) {
    let body = text(rnd(50));
    const r = rig(body, { agentSpeed: rnd(3) ? "normal" : "calm" });
    for (let step = 0; step < 8; step++) {
      const what = rnd(6), len = r.view.state.doc.length;
      if (what < 3) {
        const next = mutate(r.doc()), seen = r.screen(), idle = !r.writer.playing(r.editor);
        r.agent(next, ["claude-code", "codex", "cursor"][rnd(3)]);
        assert.equal(r.doc(), next, "saved text is complete at once");
        if (idle && r.writer.playing(r.editor)) assert.equal(r.screen(), seen, "starts from what was on screen");
        body = next;
      } else if (what === 3) {
        const from = rnd(len + 1), to = Math.min(len, from + rnd(5)), insert = text(rnd(3));
        const expect = body.slice(0, from) + insert + body.slice(to);
        r.view.dispatch({ changes: { from, to, insert }, userEvent: "input.type" });
        body = expect;
        if (to > from || insert) assert.equal(r.screen(), r.doc(), "nothing hidden after typing");
      } else if (what === 4) {
        r.view.dispatch({ selection: { anchor: rnd(len + 1), head: rnd(len + 1) } });
      }
      assert.equal(r.doc(), body);
      for (const [a, b] of r.layer()?.hidden || []) assert.ok(a >= 0 && b <= r.doc().length && a <= b);
      r.run(rnd(3) ? rnd(200) : rnd(2000));
      assert.equal(r.doc(), body, "ticking never changes the text");
    }
    r.run(12000);
    assert.equal(r.screen(), body);
    assert.equal(r.writer.playing(r.editor), false);
  }
});

console.log(`\n${n} tests passed`);
