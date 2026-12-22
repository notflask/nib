// The tab model: node scripts/tabs-test.mjs
import assert from "node:assert/strict";
import { createModel } from "../web/js/tabs-model.js";

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok  " + name); };
const ids = (M) => M.list.map((t) => t.id);
const make = (...list) => { const M = createModel(); M.enter(list[0]); for (const id of list.slice(1)) M.enter(id, { fresh: true }); return M; };
/** No note twice, the second pane is never the edited tab. */
const sound = (M) => {
  const got = ids(M).filter((i) => i != null);
  assert.equal(new Set(got).size, got.length, "a note is in two tabs: " + got);
  assert.ok(!M.active || M.list.includes(M.active));
  assert.ok(!M.peer || (M.peer !== M.active && M.list.includes(M.peer)));
};

test("a plain open replaces the note in the active tab", () => {
  const M = make(1); M.active.state = "s";
  const r = M.enter(2);
  assert.deepEqual([ids(M), r.switched, r.replaced, M.active.state], [[2], false, true, null]);
});
test("a new tab goes next to the active one", () => {
  const M = make(1, 2, 3); M.enter(1); M.enter(4, { fresh: true });
  assert.deepEqual([ids(M), M.active.id], [[1, 4, 2, 3], 4]);
});
test("an open note is shown in its tab, not twice", () => {
  const M = make(1, 2);
  for (const how of [{}, { fresh: true }]) { M.enter(1, how); assert.deepEqual([ids(M), M.active.id], [[1, 2], 1]); M.enter(2); }
  assert.ok(M.elsewhere(1) && !M.elsewhere(2));
});
test("side by side: the current note stays left, the new one is edited on the right", () => {
  const M = make(1); M.enter(2, { split: true });
  assert.deepEqual([ids(M), M.active.id, M.peer.id, M.side], [[1, 2], 2, 1, "right"]);
  M.enter(M.peer.id);
  assert.deepEqual([M.active.id, M.peer.id, M.side], [1, 2, "left"]);
  M.enter(3);   // not open: the focused pane takes it
  assert.deepEqual([ids(M), M.active.id, M.peer.id], [[3, 2], 3, 2]);
  sound(M);
});
test("closing remembers the tab, reopening brings it back in place", () => {
  const M = make(1, 2, 3);
  const t = M.find(2); t.history = [2];
  assert.equal(M.close(M.active), false);
  assert.ok(M.close(t));
  assert.deepEqual(ids(M), [1, 3]);
  const back = M.takeClosed(() => true);
  M.enter(back.id, { tab: back });
  assert.deepEqual([ids(M), M.active, back.history], [[1, 2, 3], t, [2]]);
  M.enter(1); M.close(M.find(3));
  assert.equal(M.takeClosed(() => false), null);
});
test("neighbour, step and move", () => {
  const M = make(1, 2, 3);
  assert.equal(M.neighbour(M.active).id, 2);
  assert.equal(M.step(1).id, 1);
  assert.equal(M.step(-1).id, 2);
  M.move(M.find(3), 0);
  assert.deepEqual(ids(M), [3, 1, 2]);
});
test("gone notes close background tabs, never the active one", () => {
  const M = make(1, 2, 3); M.peer = M.find(1);
  assert.ok(M.reconcile((t) => t.id !== 2));
  assert.deepEqual([ids(M), M.peer, M.active.id], [[2, 3], null, 3]);
});
test("an emptied tab is reused", () => {
  const M = make(1, 2); M.empty(); M.enter(5);
  assert.deepEqual(ids(M), [1, 5]);
  M.empty(); M.enter(1);
  assert.deepEqual([ids(M), M.active.id], [[1], 1]);
});
test("save and restore by folder and title", () => {
  const M = make(1, 2, 3); for (const t of M.list) t.key = ["", "n" + t.id];
  M.enter(1); M.peer = M.find(3); M.side = "right";
  const data = JSON.parse(JSON.stringify(M.serialize()));
  const N = createModel();
  const active = N.restore(data, ([, title]) => ({ n1: 11, n3: 33 }[title] ?? null));
  assert.deepEqual([ids(N), active.id, N.peer.id, N.side], [[11, 33], 11, 33, "right"]);
  assert.equal(N.restore(null, () => 1), null);
  assert.equal(N.restore({ t: "junk" }, () => 1), null);
});
test("random use never puts a note in two tabs", () => {
  let seed = 7;
  const rnd = (k) => (seed = (seed * 48271) % 2147483647) % k;
  const M = createModel();
  for (let i = 0; i < 20000; i++) {
    const id = rnd(6);
    const what = rnd(8);
    const some = M.list[rnd(M.list.length || 1)];
    if (what === 0) M.enter(id);
    else if (what === 1) M.enter(id, { fresh: true });
    else if (what === 2) M.enter(id, { split: true });
    else if (what === 3 && some) M.enter(some.id ?? id, { tab: some });
    else if (what === 4 && some) M.close(some);
    else if (what === 5) { const t = M.takeClosed(() => true); if (t) M.enter(t.id, { tab: t }); }
    else if (what === 6) M.reconcile((t) => t.id === id);
    else if (what === 7 && rnd(3) === 0) M.empty();
    sound(M);
  }
});
console.log(n + " tab tests passed");
