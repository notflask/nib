// Graph view, pure parts: filters, links, neighbourhood, force layout, camera, and the web vault's link edges.
// Usage: node scripts/graph-test.mjs
import assert from "node:assert/strict";
import { buildGraph, createSim, filterNotes, fitView, isMouseWheel, neighbourhood, nodeInDirection, zoomAt, MAX_ZOOM } from "../web/js/graph/model.js";
import { Vault } from "../web/web/vault.js";

const note = (id, folder = "", tags = [], trashed = false) => ({ id, folder, tags, trashed });
const notes = [note(0), note(1, "Work", ["a"]), note(2, "Work/Sub", ["a", "b"]), note(3, "Workshop"), note(4, "", [], true)];

assert.deepEqual(filterNotes(notes).map((n) => n.id), [0, 1, 2, 3], "trashed notes are left out");
assert.deepEqual(filterNotes(notes, { folder: "Work" }).map((n) => n.id), [1, 2], "a notebook includes its sub-notebooks only");
assert.deepEqual(filterNotes(notes, { folder: "" }).map((n) => n.id), [0], "root notebook");
assert.deepEqual(filterNotes(notes, { tag: "b" }).map((n) => n.id), [2]);
assert.deepEqual(filterNotes(notes, { matches: new Set([0, 3, 4]) }).map((n) => n.id), [0, 3]);

const g = buildGraph(filterNotes(notes), [[0, 1], [1, 0], [1, 1], [1, 2], [2, 4], [3, 99]]);
assert.deepEqual([...g.links], [0, 1, 1, 2], "one link per pair; self links and hidden ends dropped");
assert.deepEqual(g.adj, [[1], [0, 2], [1], []]);

const chain = [[0, 1], [1, 2], [2, 3]];
assert.deepEqual([...neighbourhood(chain, 1, 1)].sort(), [0, 1, 2]);
assert.deepEqual([...neighbourhood(chain, 0, 2)].sort(), [0, 1, 2]);
assert.deepEqual([...neighbourhood(chain, 7, 3)], [7]);

// layout: settles, stays finite, keeps linked notes closer than unlinked ones
const links = Int32Array.from([0, 1, 1, 2, 3, 4]);
const sim = createSim({ count: 6, links });
let ticks = 0;
while (sim.tick()) assert.ok(++ticks < 1000, "settles");
assert.ok(sim.settled && ticks > 100);
assert.equal(sim.tick(), false, "no work once settled");
assert.ok([...sim.x, ...sim.y].every(Number.isFinite));
const dist = (a, b) => Math.hypot(sim.x[a] - sim.x[b], sim.y[a] - sim.y[b]);
assert.ok(dist(0, 1) < dist(0, 3) && dist(0, 1) > 10 && dist(0, 1) < 90, "link length is sensible");
for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) assert.ok(dist(a, b) > 8, "nodes keep apart");
sim.drag(0, 500, 500);
for (let i = 0; i < 20; i++) sim.tick();
assert.deepEqual([sim.x[0], sim.y[0]], [500, 500], "a dragged node stays put");
assert.ok(!sim.settled, "warm while dragging");
sim.release(0);
for (ticks = 0; sim.tick(); ) assert.ok(++ticks < 1000);

// coincident start positions separate instead of blowing up
const same = createSim({ count: 40, links: new Int32Array(0), x0: new Float64Array(40), y0: new Float64Array(40) });
while (same.tick());
assert.ok([...same.x, ...same.y].every((v) => Number.isFinite(v) && Math.abs(v) < 2000));
assert.ok(new Set([...same.x].map((v, i) => Math.round(v) + "," + Math.round(same.y[i]))).size > 35);
assert.ok(createSim({ count: 0, links: new Int32Array(0) }).settled);
assert.ok(createSim({ count: 3, links: new Int32Array(0), alpha: 0 }).settled, "a remembered layout starts settled");

// 2000 notes: time per tick (printed, with a generous ceiling)
{
  const n = 2000, l = [];
  for (let i = 1; i < n; i++) l.push(i, Math.floor(((i * 7919) % 997) / 997 * i), i, (i * 31) % n === i ? 0 : (i * 31) % n);
  const big = createSim({ count: n, links: Int32Array.from(l) });
  const t = performance.now();
  let k = 0;
  while (big.tick()) k++;
  const ms = performance.now() - t;
  console.log(`2000 notes, ${l.length / 2} links: ${k} ticks, ${(ms / k).toFixed(2)} ms per tick`);
  assert.ok(ms / k < 60 && k < 300);
}

const view = { x: 10, y: 20, k: 1 };
const z = zoomAt(view, 2, 100, 100);
assert.deepEqual([(100 - z.x) / z.k, (100 - z.y) / z.k], [90, 80], "the point under the pointer stays");
assert.equal(zoomAt(view, 1e9, 0, 0).k, MAX_ZOOM);
const fit = fitView([-100, 100], [-50, 50], 400, 300, 50);
assert.deepEqual(fit, { k: 1.5, x: 200, y: 150 });
assert.ok(isMouseWheel({ deltaX: 0, deltaY: 100, deltaMode: 0, wheelDeltaY: -120 }));
assert.ok(!isMouseWheel({ deltaX: 0, deltaY: 3, deltaMode: 0, wheelDeltaY: -9 }));
assert.ok(!isMouseWheel({ deltaX: 2, deltaY: 40, deltaMode: 0, wheelDeltaY: -120 }));
assert.equal(nodeInDirection([0, 10, -10, 0], [0, 1, 0, 30], 0, 1, 0), 1);
assert.equal(nodeInDirection([0, 10, -10, 0], [0, 1, 0, 30], 0, 0, 1), 3);
assert.equal(nodeInDirection([0, 10], [0, 0], 0, -1, 0), -1);

// web backend: same resolution rules as the desktop vault (src-tauri/src/vault.rs link_edges)
const md = (title, body, trashed = false) => ({ title, body, trashed });
assert.deepEqual(Vault.prototype.linkEdges.call({ notes: [
  md("A", "[[b]] [[B|again]] [[A]] [[Nowhere]]\n```\n[[C]]\n```\n"), md("B", "[[A#part]] [[C]] [[Gone]]"), md("C", "[[A]]"), md("Gone", "[[A]]", true),
] }), [[0, 1], [1, 0], [1, 2], [2, 0]]);

console.log("graph tests passed");
