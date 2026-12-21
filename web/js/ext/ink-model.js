// Handwriting model: the second form of a ```nib-draw block. A drawing is a JSON array (draw-model.js); a handwriting page is
//   {"ink":1,"paper":"r"|"g"|"b","h":height,"s":[ {"c":colour,"w":width,"m":1?,"p":"…"}, … one stroke per line ]}
// The page is always PAGE units wide, so the same note looks the same on a phone and on an iPad.
// "p" is a compact point string: per point (x, y, thickness) as deltas in half units, zig-zag coded, 5 bits per character.
// Everything here is DOM-free except `inkPicture` (SVG) and `traceStroke` (any canvas-like path).
import { LIMITS, PALETTE } from "./draw-model.js";

export const PAGE = 1000;
export const INK_LIMITS = { bytes: LIMITS.bytes, strokes: 5000, points: 150000, minHeight: 360, maxHeight: 60000 };
export const PAPERS = ["r", "g", "b"];
export const LINE = 36;                       // rule / grid spacing in page units
export const PEN_WIDTHS = [1.6, 2.6, 4, 6.5];
export const MARKER_WIDTHS = [16, 26, 40];
/** A point's thickness is 1…63; UNIT means "exactly the stroke's width". */
export const UNIT = 20;

export const isInkSource = (source) => /^\s*\{/.test(source);

// ── Point codec ──────────────────────────────────────────────────────────────
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const VAL = new Map([...ABC].map((c, i) => [c, i]));

/** [[x, y, f], …] (page units, f 1…63) -> string. Coordinates are kept to half a unit. */
export function encodePoints(pts) {
  let out = "", px = 0, py = 0, pf = 0;
  const put = (d) => {
    let v = d < 0 ? -d * 2 - 1 : d * 2;
    while (v > 31) { out += ABC[32 | (v & 31)]; v >>>= 5; }
    out += ABC[v];
  };
  for (const [x, y, f] of pts) {
    const ix = Math.round(x * 2), iy = Math.round(y * 2), iff = Math.round(f);
    put(ix - px); put(iy - py); put(iff - pf);
    px = ix; py = iy; pf = iff;
  }
  return out;
}

/** The inverse. Returns null for anything that is not a well-formed, in-range point string. */
export function decodePoints(s) {
  if (typeof s !== "string" || !s.length) return null;
  const out = [];
  let i = 0, x = 0, y = 0, f = 0;
  const get = () => {
    let v = 0, shift = 0;
    for (;;) {
      const c = VAL.get(s[i++]);
      if (c === undefined || shift > 20) return NaN;
      v |= (c & 31) << shift;
      if (!(c & 32)) return v & 1 ? -(v >>> 1) - 1 : v >>> 1;
      shift += 5;
    }
  };
  while (i < s.length) {
    x += get(); y += get(); f += get();
    if (!(Math.abs(x) <= 4 * PAGE && y >= -2 * PAGE && y <= 2 * INK_LIMITS.maxHeight && f >= 1 && f <= 63)) return null;
    out.push([x / 2, y / 2, f]);
  }
  return out;
}

// ── Document ─────────────────────────────────────────────────────────────────
export const emptyInk = (paper = "r") => ({ paper, h: INK_LIMITS.minHeight, strokes: [] });

/** Validate untrusted text. Returns {paper, h, strokes:[{c,w,m,pts}]} or null. */
export function parseInk(raw) {
  if (typeof raw !== "string" || raw.length > INK_LIMITS.bytes) return null;
  let d;
  try { d = JSON.parse(raw); } catch { return null; }
  if (!d || typeof d !== "object" || Array.isArray(d) || d.ink !== 1 || Object.keys(d).some((k) => !["ink", "paper", "h", "s"].includes(k))) return null;
  if (!PAPERS.includes(d.paper) || !Number.isInteger(d.h) || d.h < 1 || d.h > INK_LIMITS.maxHeight || !Array.isArray(d.s) || d.s.length > INK_LIMITS.strokes) return null;
  const strokes = [];
  let total = 0;
  for (const s of d.s) {
    if (!s || typeof s !== "object" || Object.keys(s).some((k) => !["c", "w", "m", "p"].includes(k))) return null;
    if (!Number.isInteger(s.c) || s.c < 0 || s.c >= PALETTE.length || !(typeof s.w === "number" && s.w >= 0.5 && s.w <= 80)) return null;
    if ("m" in s && s.m !== 1) return null;
    const pts = decodePoints(s.p);
    if (!pts || (total += pts.length) > INK_LIMITS.points) return null;
    strokes.push({ c: s.c, w: s.w, m: !!s.m, pts, p: s.p });
  }
  return { paper: d.paper, h: d.h, strokes };
}

export const strokeLine = (s) => `{"c":${s.c},"w":${s.w}${s.m ? ',"m":1' : ""},"p":"${s.p || (s.p = encodePoints(s.pts))}"}`;

/** One stroke per line: readable diffs, and adding a stroke changes only the end of the block. Null when over the limits. */
export function serializeInk(doc) {
  if (doc.strokes.length > INK_LIMITS.strokes) return null;
  let points = 0;
  for (const s of doc.strokes) points += s.pts.length;
  const h = Math.min(INK_LIMITS.maxHeight, Math.max(INK_LIMITS.minHeight, Math.ceil(contentBottom(doc) + 2 * LINE)));
  const text = `{"ink":1,"paper":"${doc.paper}","h":${h},"s":[${doc.strokes.length ? "\n" + doc.strokes.map(strokeLine).join(",\n") + "\n" : ""}]}`;
  return text.length <= INK_LIMITS.bytes && points <= INK_LIMITS.points ? text : null;
}

// ── Geometry ─────────────────────────────────────────────────────────────────
/** Bounding box [x0, y0, x1, y1] including the stroke's thickness; cached on the stroke. */
export function strokeBox(s) {
  if (s.box) return s.box;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, r = 0;
  for (const [x, y, f] of s.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); r = Math.max(r, radius(s, f)); }
  return (s.box = [x0 - r, y0 - r, x1 + r, y1 + r]);
}
export const contentBottom = (doc) => doc.strokes.reduce((m, s) => Math.max(m, strokeBox(s)[3]), 0);
export const radius = (s, f) => (s.m ? s.w / 2 : (s.w * f) / (2 * UNIT));

/** Pressure and tilt of a pen -> thickness factor 6…63. `tilt` is the lean away from upright, in degrees. */
export function thickness(pressure, tilt = 0) {
  const p = Math.min(1, Math.max(0, pressure));
  const lean = 1 + (Math.max(0, Math.min(90, tilt) - 35) / 55) * 0.9; // a flat pencil draws broader
  return Math.min(63, Math.max(6, Math.round((0.35 + 1.5 * p ** 0.65) * lean * UNIT)));
}

/** Drop points that a straight line between their neighbours already describes (Ramer–Douglas–Peucker on x, y, thickness). */
export function simplify(pts, tol = 0.35) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const todo = [[0, pts.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    const [ax, ay, af] = pts[a], [bx, by, bf] = pts[b], dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    let worst = 0, at = 0;
    for (let i = a + 1; i < b; i++) {
      const [x, y, f] = pts[i];
      const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
      const d = Math.max(Math.hypot(x - ax - t * dx, y - ay - t * dy), Math.abs(f - af - t * (bf - af)) / 8);
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tol) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Smooth centre line with radii: quadratic curves through the midpoints of the recorded points. */
export function samples(s) {
  const p = s.pts, out = [];
  const push = (x, y, f) => out.push([x, y, radius(s, f)]);
  if (p.length < 3) { for (const q of p) push(...q); return out; }
  push(...p[0]);
  let a = p[0];
  for (let i = 1; i < p.length - 1; i++) {
    const c = p[i], n = p[i + 1];
    const b = i === p.length - 2 ? n : [(c[0] + n[0]) / 2, (c[1] + n[1]) / 2, (c[2] + n[2]) / 2];
    const steps = Math.max(1, Math.min(12, Math.ceil((Math.hypot(c[0] - a[0], c[1] - a[1]) + Math.hypot(b[0] - c[0], b[1] - c[1])) / 3)));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, u = 1 - t;
      push(u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1], u * u * a[2] + 2 * u * t * c[2] + t * t * b[2]);
    }
    a = b;
  }
  return out;
}

/** The ink as a union of discs and trapezoids, all wound the same way so a nonzero fill never leaves holes. */
export function outline(s, { dot, quad }) {
  const q = samples(s);
  let px = 0, py = 0;
  for (let i = 0; i < q.length; i++) {
    const [x, y, r] = q[i], n = q[i + 1];
    let dx = 0, dy = 0, len = 0;
    if (n) { dx = n[0] - x; dy = n[1] - y; len = Math.hypot(dx, dy); if (len) { dx /= len; dy /= len; } }
    // a disc only where the line ends or turns enough to open a visible wedge (r × angle); straight runs are covered by the trapezoids
    if (!i || !n || !len || 2 * (1 - dx * px - dy * py) * r * r > 0.02) dot(x, y, r);
    if (len) {
      const ax = -dy * r, ay = dx * r, bx = -dy * n[2], by = dx * n[2];
      quad(x - ax, y - ay, n[0] - bx, n[1] - by, n[0] + bx, n[1] + by, x + ax, y + ay);
      px = dx; py = dy;
    }
  }
}

/** Add a stroke to a canvas path (CanvasRenderingContext2D or Path2D). Markers are a centre line to be stroked, pens an area to be filled. */
export function traceStroke(path, s) {
  if (s.m) {
    const q = samples(s);
    path.moveTo(q[0][0], q[0][1]);
    if (q.length === 1) path.lineTo(q[0][0] + 0.01, q[0][1]);
    else for (let i = 1; i < q.length; i++) path.lineTo(q[i][0], q[i][1]);
    return path;
  }
  outline(s, {
    dot: (x, y, r) => { path.moveTo(x + r, y); path.arc(x, y, r, 0, Math.PI * 2); },
    quad: (a, b, c, d, e, f, g, h) => { path.moveTo(a, b); path.lineTo(c, d); path.lineTo(e, f); path.lineTo(g, h); path.closePath(); },
  });
  return path;
}

const n1 = (v) => Math.round(v * 10) / 10;

/** A pen stroke as round-capped polylines of (nearly) equal width: [[width, "M…L…"], …]. Far shorter in SVG than its outline. */
export function runs(s) {
  const q = samples(s), step = Math.max(0.35, s.w * 0.12);
  const width = (a, b) => n1(Math.max(1, Math.round((a[2] + b[2]) / step)) * step);
  if (q.length === 1) return [[width(q[0], q[0]), `M${n1(q[0][0])} ${n1(q[0][1])}h0.1`]];
  const out = [];
  let w = 0, d = "";
  for (let i = 1; i < q.length; i++) {
    const next = width(q[i - 1], q[i]);
    if (next !== w) { if (d) out.push([w, d]); w = next; d = `M${n1(q[i - 1][0])} ${n1(q[i - 1][1])}L`; } else d += " ";
    d += `${n1(q[i][0])} ${n1(q[i][1])}`;
  }
  out.push([w, d]);
  return out;
}

/** Does a disc at (x, y) with radius `r` touch the stroke? */
export function strokeHit(s, x, y, r) {
  const b = strokeBox(s);
  if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) return false;
  const p = s.pts;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], c = p[i + 1] || a, dx = c[0] - a[0], dy = c[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
    if (Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) <= r + radius(s, a[2] + t * (c[2] - a[2]))) return true;
  }
  return false;
}

/** Horizontal rules or a grid as [x0, y0, x1, y1] segments for the part of the page between `top` and `bottom`. */
export function paperLines(paper, top, bottom) {
  const out = [];
  if (paper === "b") return out;
  for (let y = Math.max(1, Math.ceil(top / LINE)) * LINE; y < bottom; y += LINE) out.push([0, y, PAGE, y]);
  if (paper === "g") for (let x = LINE; x < PAGE; x += LINE) out.push([x, top, x, bottom]);
  return out;
}

// ── SVG (inline view) ────────────────────────────────────────────────────────
export function inkPicture(doc) {
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const h = Math.max(doc.h, Math.ceil(contentBottom(doc)));
  const root = el("svg", { viewBox: `0 0 ${PAGE} ${h}`, xmlns: NS, class: "nd-ink-svg" });
  const lines = paperLines(doc.paper, 0, h);
  if (lines.length) root.append(el("path", { d: lines.map(([a, b, c, d]) => `M${a} ${b}L${c} ${d}`).join(""), class: "nd-ink-rule" }));
  // one path per colour and width: a page is a few dozen nodes, markers underneath
  const paths = new Map();
  const add = (marker, colour, width, d) => {
    const key = `${marker} ${colour} ${width}`;
    if (!paths.has(key)) paths.set(key, { marker, colour, width, d: [] });
    paths.get(key).d.push(d);
  };
  for (const s of doc.strokes) {
    if (!s.m) { for (const [w, d] of runs(s)) add(0, s.c, w, d); continue; }
    const q = samples(s); // a marker stroke stays one element, so that crossing strokes darken and it never darkens itself
    add(`m${paths.size}`, s.c, s.w, `M${n1(q[0][0])} ${n1(q[0][1])}` + (q.length === 1 ? "h0.1" : "L" + q.slice(1).map(([x, y]) => `${n1(x)} ${n1(y)}`).join(" ")));
  }
  for (const { marker, colour, width, d } of [...paths.values()].sort((a, b) => !a.marker - !b.marker)) {
    const p = el("path", { d: d.join(""), class: marker ? "nd-ink-marker" : "nd-ink-pen", "stroke-width": width });
    p.style.stroke = `var(--${PALETTE[colour]})`;
    root.append(p);
  }
  return root;
}

// ── Selftest ─────────────────────────────────────────────────────────────────
export function selftestInk(check) {
  const pts = [[10, 20, 20], [11.5, 22, 24], [400, 23.5, 63], [2, 5000, 6]];
  check("ink points round trip", JSON.stringify(decodePoints(encodePoints(pts))) === JSON.stringify(pts));
  const doc = { paper: "g", h: 360, strokes: [{ c: 0, w: 2.6, m: false, pts }, { c: 4, w: 26, m: true, pts: [[5, 5, 20]] }] };
  const text = serializeInk(doc), back = text && parseInk(text);
  check("ink page round trips and grows to its content", !!back && back.paper === "g" && back.h > 5000 && back.strokes.length === 2 && back.strokes[1].m && serializeInk(back) === text);
  check("ink rejects bad input", ["[]", "{}", "{\"ink\":1}", "{\"ink\":1,\"paper\":\"x\",\"h\":400,\"s\":[]}", "{\"ink\":1,\"paper\":\"r\",\"h\":400,\"s\":[{\"c\":0,\"w\":2,\"p\":\"!\"}]}", "{\"ink\":1,\"paper\":\"r\",\"h\":400,\"s\":[{\"c\":9,\"w\":2,\"p\":\"AAC\"}]}", "{\"ink\":1,\"paper\":\"r\",\"h\":400,\"s\":[{\"c\":0,\"w\":2,\"p\":\"g\"}]}"].every((s) => parseInk(s) === null));
  check("ink: an old drawing is not a handwriting page", !isInkSource("[\n]") && isInkSource(text) && parseInk("[]") === null);
  check("ink: pressure and tilt make the line broader", thickness(0.1) < thickness(0.5) && thickness(0.5) < thickness(1) && thickness(0.4, 70) > thickness(0.4, 20));
  const line = Array.from({ length: 101 }, (_, i) => [i, 0, 20]);
  check("ink: straight runs are thinned, corners stay", simplify(line).length === 2 && simplify([[0, 0, 20], [50, 0, 20], [50, 50, 20]]).length === 3);
  check("ink: the eraser finds a stroke by its area", strokeHit(doc.strokes[0], 10, 21, 2) && !strokeHit(doc.strokes[0], 200, 800, 4));
  check("ink: a page of writing stays small", serializeInk({ paper: "r", h: 400, strokes: Array.from({ length: 1000 }, (_, i) => ({ c: 0, w: 2.6, m: false, pts: Array.from({ length: 20 }, (_, j) => [(i % 40) * 24 + j, Math.floor(i / 40) * 36 + (j % 5), 20 + (j % 3)]) })) }).length < 110000);
}
