// Graph view, pure part: which notes and links are shown, the force layout, and the camera maths.
// Nothing here touches the DOM (checked by scripts/graph-test.mjs and the app selftest).

/** Notes that pass the filters. `matches` is a Set of note ids for the text search, or null for no search. */
export function filterNotes(notes, { tag = "", folder = null, matches = null } = {}) {
  return notes.filter((n) => !n.trashed
    && (!tag || n.tags.includes(tag))
    && (folder === null || n.folder === folder || (folder !== "" && n.folder.startsWith(folder + "/")))
    && (!matches || matches.has(n.id)));
}

/**
 * Nodes and undirected links of `notes`. `edges` are [fromId, toId] pairs for the whole vault; pairs with an
 * end outside `notes` are dropped, and A→B plus B→A is one link. `links` is a flat list of node indices.
 */
export function buildGraph(notes, edges) {
  const index = new Map(notes.map((n, i) => [n.id, i]));
  const adj = notes.map(() => []);
  const seen = new Set();
  const links = [];
  for (const [from, to] of edges) {
    const a = index.get(from), b = index.get(to);
    if (a === undefined || b === undefined || a === b) continue;
    const key = a < b ? a * notes.length + b : b * notes.length + a;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(a, b);
    adj[a].push(b);
    adj[b].push(a);
  }
  return { notes, adj, links: Int32Array.from(links) };
}

/** Ids reachable from note `start` within `depth` links (the start itself included). */
export function neighbourhood(edges, start, depth) {
  const adj = new Map();
  const add = (a, b) => (adj.get(a) || adj.set(a, []).get(a)).push(b);
  for (const [a, b] of edges) { add(a, b); add(b, a); }
  const found = new Set([start]);
  let front = [start];
  for (let d = 0; d < depth && front.length; d++) {
    const next = [];
    for (const id of front) for (const j of adj.get(id) || []) if (!found.has(j)) { found.add(j); next.push(j); }
    front = next;
  }
  return found;
}

export const radiusOf = (degree) => Math.min(16, 3.5 + Math.sqrt(degree) * 1.7);

// ── Force layout ─────────────────────────────────────────────────────────────
// Repulsion through a Barnes-Hut quadtree, springs along links, a weak pull to the centre. Typed arrays, no
// allocation per tick. `alpha` cools down; below ALPHA_MIN the layout is settled and nothing needs to run.
const ALPHA_MIN = 0.005;
const CHARGE = 260;
const REST = 46;
const GRAVITY = 0.045;
const DAMPING = 0.6;
const MAX_DEPTH = 24;

/** Deterministic sunflower spiral: the start position of a node without a remembered one. */
export function seed(i) {
  const r = 14 * Math.sqrt(i + 0.5), a = i * 2.399963229728653;
  return [r * Math.cos(a), r * Math.sin(a)];
}

export function createSim({ count, links, x0 = null, y0 = null, alpha = 1 }) {
  const x = new Float64Array(count), y = new Float64Array(count);
  const vx = new Float64Array(count), vy = new Float64Array(count);
  const degree = new Int32Array(count);
  const pinned = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const [sx, sy] = seed(i);
    x[i] = x0 && Number.isFinite(x0[i]) ? x0[i] : sx;
    y[i] = y0 && Number.isFinite(y0[i]) ? y0[i] : sy;
  }
  for (const i of links) degree[i]++;
  // Large graphs cool faster: about 200 ticks instead of 300.
  const decay = 1 - Math.pow(ALPHA_MIN, 1 / (count > 600 ? 200 : 300));

  let cap = Math.max(64, count * 4);
  let child, mass, mx, my, body;
  const grow = (n) => {
    const c = new Int32Array(n * 4), m = new Float64Array(n), ax = new Float64Array(n), ay = new Float64Array(n), b = new Int32Array(n);
    if (child) { c.set(child); m.set(mass); ax.set(mx); ay.set(my); b.set(body); }
    child = c; mass = m; mx = ax; my = ay; body = b; cap = n;
  };
  grow(cap);
  let cells = 0;
  const newCell = () => {
    if (cells === cap) grow(cap * 2);
    child.fill(0, cells * 4, cells * 4 + 4);
    mass[cells] = 0; mx[cells] = 0; my[cells] = 0; body[cells] = -1;
    return cells++;
  };

  function buildTree() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      if (x[i] < minX) minX = x[i];
      if (x[i] > maxX) maxX = x[i];
      if (y[i] < minY) minY = y[i];
      if (y[i] > maxY) maxY = y[i];
    }
    const size = Math.max(maxX - minX, maxY - minY, 1);
    cells = 0;
    newCell();
    // mass/mx/my hold sums while inserting; `body` is the single node of a leaf, -2 once a cell has children.
    for (let i = 0; i < count; i++) {
      let cell = 0, left = minX, top = minY, s = size, depth = 0;
      for (;;) {
        const was = mass[cell];
        mass[cell] += 1; mx[cell] += x[i]; my[cell] += y[i];
        if (was === 0) { body[cell] = i; break; }
        if (depth >= MAX_DEPTH) { body[cell] = -3; break; }   // (almost) coincident nodes share a leaf
        if (body[cell] >= 0) {                                 // split the leaf: move its node one level down
          const j = body[cell], h = s / 2;
          const q = (x[j] >= left + h ? 1 : 0) + (y[j] >= top + h ? 2 : 0);
          const c = newCell();
          child[cell * 4 + q] = c;
          mass[c] = 1; mx[c] = x[j]; my[c] = y[j]; body[c] = j;
          body[cell] = -2;
        }
        const h = s / 2;
        const east = x[i] >= left + h, south = y[i] >= top + h;
        const q = (east ? 1 : 0) + (south ? 2 : 0);
        let next = child[cell * 4 + q];
        if (!next) { next = newCell(); child[cell * 4 + q] = next; }
        if (east) left += h;
        if (south) top += h;
        s = h; depth++; cell = next;
      }
    }
    for (let c = 0; c < cells; c++) { mx[c] /= mass[c]; my[c] /= mass[c]; }
    return size;
  }

  const stack = new Int32Array(MAX_DEPTH * 4 + 8), depthOf = new Int32Array(MAX_DEPTH * 4 + 8);
  const width2 = new Float64Array(MAX_DEPTH + 2);
  // Coarser far-field on large graphs: the difference is invisible, the cost per tick is not.
  const theta2 = count > 600 ? 1.5 : 0.8;
  function repel(alphaNow) {
    const size = buildTree();
    for (let d = 0, s = size; d < width2.length; d++, s /= 2) width2[d] = (s * s) / theta2;
    const k = CHARGE * alphaNow;
    const kids = child, weight = mass, cx = mx, cy = my, one = body;   // locals: the hot loop
    for (let i = 0; i < count; i++) {
      const px = x[i], py = y[i];
      let top = 1, fx = 0, fy = 0;
      stack[0] = 0; depthOf[0] = 0;
      while (top) {
        const c = stack[--top], d = depthOf[top];
        let dx = px - cx[c], dy = py - cy[c];
        let l = dx * dx + dy * dy;
        if (one[c] === -2 && width2[d] >= l) {   // too close to stand for its children: open it
          for (let q = c * 4, end = q + 4; q < end; q++) {
            const n = kids[q];
            if (n) { stack[top] = n; depthOf[top] = d + 1; top++; }
          }
          continue;
        }
        if (one[c] === i) continue;
        let m = weight[c];
        if (l < 25) {
          if (l < 1) { const [sx, sy] = seed(i); dx = sx % 1 || 0.5; dy = sy % 1 || 0.5; l = dx * dx + dy * dy; if (one[c] === -3) m -= 1; }
          if (l < 25) l = Math.sqrt(25 * l);
        }
        const w = (k * m) / l;
        fx += dx * w; fy += dy * w;
      }
      vx[i] += fx; vy[i] += fy;
    }
  }

  const sim = {
    x, y, degree,
    alpha,
    target: 0,
    get settled() { return !count || (sim.alpha < ALPHA_MIN && sim.target < ALPHA_MIN); },
    /** One step. Returns false once settled. */
    tick() {
      if (sim.settled) return false;
      sim.alpha += (sim.target - sim.alpha) * decay;
      const a = sim.alpha;
      for (let l = 0; l < links.length; l += 2) {
        const s = links[l], t = links[l + 1];
        const dx = x[t] + vx[t] - x[s] - vx[s], dy = y[t] + vy[t] - y[s] - vy[s];
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = ((dist - REST) / dist) * a / Math.min(degree[s], degree[t]);
        const bias = degree[s] / (degree[s] + degree[t]);
        vx[t] -= dx * f * bias; vy[t] -= dy * f * bias;
        vx[s] += dx * f * (1 - bias); vy[s] += dy * f * (1 - bias);
      }
      repel(a);
      for (let i = 0; i < count; i++) {
        vx[i] = (vx[i] - x[i] * GRAVITY * a) * DAMPING;
        vy[i] = (vy[i] - y[i] * GRAVITY * a) * DAMPING;
        if (pinned[i]) { vx[i] = 0; vy[i] = 0; continue; }
        x[i] += vx[i]; y[i] += vy[i];
      }
      return !sim.settled;
    },
    /** Hold node i at (px, py) while it is dragged; the rest keeps moving. */
    drag(i, px, py) { pinned[i] = 1; x[i] = px; y[i] = py; sim.target = 0.2; if (sim.alpha < 0.1) sim.alpha = 0.1; },
    release(i) { pinned[i] = 0; sim.target = 0; },
  };
  return sim;
}

// ── Camera ───────────────────────────────────────────────────────────────────
// A view is {x, y, k}: screen = world * k + (x, y).
export const MIN_ZOOM = 0.04, MAX_ZOOM = 6;

export function zoomAt(view, factor, px, py) {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k * factor));
  const r = k / view.k;
  return { k, x: px - (px - view.x) * r, y: py - (py - view.y) * r };
}

/** The view that shows every point, with `pad` pixels around them. */
export function fitView(xs, ys, width, height, pad = 48) {
  if (!xs.length) return { x: width / 2, y: height / 2, k: 1 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < xs.length; i++) {
    minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]);
    minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]);
  }
  const k = Math.max(MIN_ZOOM, Math.min(1.6, (width - pad * 2) / Math.max(1, maxX - minX), (height - pad * 2) / Math.max(1, maxY - minY)));
  return { k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k };
}

/** A notched mouse wheel zooms; a trackpad's two-finger scroll pans (pinch arrives as ctrl+wheel). */
export function isMouseWheel(e) {
  if (e.deltaX) return false;
  return e.deltaMode !== 0 || (!!e.wheelDeltaY && Math.abs(e.wheelDeltaY) % 120 === 0);
}

/** Arrow-key navigation: the closest node from `from` in direction (dx, dy), or -1. */
export function nodeInDirection(xs, ys, from, dx, dy) {
  let best = -1, score = Infinity;
  for (let i = 0; i < xs.length; i++) {
    if (i === from) continue;
    const ax = xs[i] - xs[from], ay = ys[i] - ys[from];
    const along = ax * dx + ay * dy;
    if (along <= 0) continue;
    const side = Math.abs(ax * dy - ay * dx);
    if (side > along * 2.5) continue;
    const s = along + side * 2;
    if (s < score) { score = s; best = i; }
  }
  return best;
}
