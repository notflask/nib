// Drawing model: scene validation, geometry and SVG building. Pure DOM-free logic except `picture`, which makes SVG nodes.
// A scene is an array of elements: { id, k, p, c, w, fill?, dash?, rough?, g?, start?, end?, text? }
//   k: r(ectangle) e(llipse) d(iamond) l(ine) a(rrow) p(en) t(ext)   p: points [[x,y],…]   c: palette index   w: 1|2|4|8
import { cardOf, cardText } from "./card-model.js";

export const LIMITS = { bytes: 1048576, elements: 500, points: 20000, text: 512, coord: 1e6 };
export const PALETTE = ["ink", "accent", "tag-0", "tag-1", "tag-2", "tag-3"];
export const WIDTHS = [1, 2, 4, 8];
export const KINDS = ["r", "e", "d", "l", "a", "p", "t"];
const KEYS = new Set(["id", "k", "p", "c", "w", "fill", "dash", "rough", "g", "start", "end", "text"]);
export const FONT = 20;
const isShape = (k) => k === "r" || k === "e" || k === "d" || k === "t";
const posInt = (n) => Number.isSafeInteger(n) && n > 0 && n < 1e10;

/** Validate untrusted JSON text. Returns the element list, or null when anything is off or over the limits. */
export function parseScene(raw) {
  if (typeof raw !== "string" || raw.length > LIMITS.bytes || new TextEncoder().encode(raw).length > LIMITS.bytes) return null;
  let list;
  try { list = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(list) || list.length > LIMITS.elements) return null;
  const ids = new Set();
  let points = 0;
  for (const s of list) {
    if (!s || typeof s !== "object" || Array.isArray(s) || Object.keys(s).some((k) => !KEYS.has(k))) return null;
    if (!posInt(s.id) || ids.has(s.id) || !KINDS.includes(s.k)) return null;
    if (!Number.isInteger(s.c) || s.c < 0 || s.c >= PALETTE.length || !WIDTHS.includes(s.w)) return null;
    for (const k of ["fill", "dash", "rough"]) if (k in s && typeof s[k] !== "boolean") return null;
    for (const k of ["start", "end", "g"]) if (k in s && !posInt(s[k])) return null;
    if ("text" in s || s.k === "t") {
      if (typeof s.text !== "string" || !s.text.length || s.text.length > LIMITS.text || /[\u0000-\u001f\u007f]/.test(s.text)) return null;
    }
    if (!Array.isArray(s.p) || s.p.length < 2 || (s.k !== "p" && s.p.length !== 2)) return null;
    points += s.p.length;
    if (points > LIMITS.points) return null;
    if (s.p.some((q) => !Array.isArray(q) || q.length !== 2 || q.some((v) => typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > LIMITS.coord))) return null;
    ids.add(s.id);
  }
  return list;
}

/** One element per line keeps note diffs readable. */
export function serializeScene(list) {
  const text = list.length ? "[\n" + list.map((s) => JSON.stringify(s)).join(",\n") + "\n]" : "[]";
  return text.length <= LIMITS.bytes && parseScene(text) ? text : null;
}

export function box(points) {
  let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity;
  for (const [u, v] of points) { x = Math.min(x, u); y = Math.min(y, v); r = Math.max(r, u); b = Math.max(b, v); }
  return { x, y, width: r - x, height: b - y };
}
export const center = (s) => { const { x, y, width, height } = box(s.p); return [x + width / 2, y + height / 2]; };

/** Point where a line from the centre of shape `s` towards `to` leaves its outline. */
export function edge(s, [u, v]) {
  const [x, y] = center(s), { width, height } = box(s.p), dx = u - x, dy = v - y;
  const a = Math.abs(dx) / Math.max(0.5, width / 2), b = Math.abs(dy) / Math.max(0.5, height / 2);
  const scale = (s.k === "e" ? Math.hypot(a, b) : s.k === "d" ? a + b : Math.max(a, b)) || 1;
  return [x + dx / scale, y + dy / scale];
}

/** Arrows bound to shapes follow them: endpoints are recomputed from the shapes' current outlines. */
export function geometry(list) {
  const targets = new Map(list.filter((s) => isShape(s.k)).map((s) => [s.id, s]));
  return list.map((s) => {
    if (s.k !== "a" || (!s.start && !s.end)) return s;
    const a = targets.get(s.start), b = targets.get(s.end);
    return { ...s, p: [a ? edge(a, b ? center(b) : s.p[1]) : s.p[0], b ? edge(b, a ? center(a) : s.p[0]) : s.p[1]] };
  });
}

/** Distance from point to segment. */
export function segDist([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Does a click at `pt` (world units, tolerance `tol`) hit element `s`? */
export function hit(s, pt, tol = 6) {
  const { x, y, width, height } = box(s.p);
  const t = tol + (s.w || 1) / 2;
  if (s.k === "t") return pt[0] >= x - t && pt[0] <= x + width + t && pt[1] >= y - t && pt[1] <= y + height + t;
  if (s.k === "l" || s.k === "a" || s.k === "p") {
    for (let i = 1; i < s.p.length; i++) if (segDist(pt, s.p[i - 1], s.p[i]) <= t) return true;
    return false;
  }
  const [cx, cy] = [x + width / 2, y + height / 2], rx = Math.max(1, width / 2), ry = Math.max(1, height / 2);
  const a = Math.abs(pt[0] - cx) / rx, b = Math.abs(pt[1] - cy) / ry;
  const m = s.k === "e" ? Math.hypot(a, b) : s.k === "d" ? a + b : Math.max(a, b);
  const slack = t / Math.min(rx, ry);
  return s.fill || cardOf(s) ? m <= 1 + slack : Math.abs(m - 1) <= slack;
}

// ── SVG ──────────────────────────────────────────────────────────────────────
const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };

/** Deterministic hand-drawn wobble: the same scene always looks the same. */
function jitterFrom(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5) * 7; }

export function render(s, color) {
  const { x, y, width: w, height: h } = box(s.p), cx = x + w / 2, cy = y + h / 2;
  const g = svg("g", { stroke: color, "stroke-width": s.w, "stroke-linejoin": "round", "stroke-linecap": "round", fill: s.fill && isShape(s.k) && s.k !== "t" ? color : "none", "fill-opacity": 0.18 });
  if (s.dash) g.setAttribute("stroke-dasharray", `${s.w * 4} ${s.w * 3}`);
  const card = cardOf(s);
  if (card) {
    // everywhere outside the whiteboard itself (previews, shared pages, exports) a card is its title, nothing else
    const room = Math.max(1, Math.floor((w - 24) / 8.6));
    const name = card.title.length > room ? card.title.slice(0, room - 1) + "…" : card.title;
    const node = svg("text", { x: x + 12, y: y + 26, "font-size": 15, "font-family": "sans-serif", stroke: "none", fill: color, "fill-opacity": 1 });
    node.textContent = name;
    g.append(svg("rect", { x, y, width: w, height: h, rx: 12 }), node);
  } else if (s.k === "t") {
    const node = svg("text", { x, y: y + FONT * 0.85, "font-size": FONT, "font-family": "sans-serif", stroke: "none", fill: color, "fill-opacity": 1 });
    node.textContent = s.text; // text node: never parsed as markup
    g.append(node);
  } else if (s.k === "e" && !s.rough) g.append(svg("ellipse", { cx, cy, rx: w / 2, ry: h / 2 }));
  else if (s.k === "r" && !s.rough) g.append(svg("rect", { x, y, width: w, height: h, rx: 4 }));
  else {
    let pts = s.p;
    if (s.k === "d") pts = [[cx, y], [x + w, cy], [cx, y + h], [x, cy]];
    if (s.k === "r") pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    if (s.k === "e") pts = Array.from({ length: 32 }, (_, i) => [cx + (w / 2) * Math.cos((i * Math.PI) / 16), cy + (h / 2) * Math.sin((i * Math.PI) / 16)]);
    if (isShape(s.k)) pts = [...pts, pts[0]];
    const jit = jitterFrom(s.id * 2654435761);
    const f = (n) => Math.round(n * 100) / 100;
    let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (s.k === "p") d += `Q${f(a[0])} ${f(a[1])} ${f(mid[0])} ${f(mid[1])}`;
      else d += s.rough ? `Q${f(mid[0] + jit())} ${f(mid[1] + jit())} ${f(b[0])} ${f(b[1])}` : `L${f(b[0])} ${f(b[1])}`;
    }
    if (s.k === "p") d += `L${f(pts.at(-1)[0])} ${f(pts.at(-1)[1])}`;
    if (isShape(s.k)) d += "Z";
    g.append(svg("path", { d }));
    if (s.k === "a") {
      const [[u, v], [r, b]] = pts, th = Math.atan2(b - v, r - u), len = 10 + s.w * 1.5;
      const wing = (t) => [r - len * Math.cos(t), b - len * Math.sin(t)].map(f);
      g.append(svg("path", { d: `M${wing(th - 0.5)}L${f(r)} ${f(b)}L${wing(th + 0.5)}`, "stroke-dasharray": "none", fill: "none" }));
    }
  }
  return g;
}

export function bounds(list, pad = 24) {
  if (!list.length) return [0, 0, 640, 360];
  const { x, y, width, height } = box(list.flatMap((s) => s.p));
  return [x - pad, y - pad, Math.max(40, width + pad * 2), Math.max(40, height + pad * 2)];
}

/** Build an SVG. `output` resolves theme colours to values (self-contained file); otherwise colours follow the page via CSS variables. */
export function picture(list, { output = false, maxWidth = 0 } = {}) {
  const scene = geometry(list), rect = bounds(scene);
  const root = svg("svg", { viewBox: rect.map((n) => Math.round(n * 100) / 100).join(" "), xmlns: NS });
  const style = getComputedStyle(document.documentElement);
  const color = (key) => (output ? style.getPropertyValue("--" + key).trim() || "#000" : `var(--${key})`);
  if (output) {
    const scale = Math.min(2, 2400 / Math.max(rect[2], rect[3]));
    root.setAttribute("width", Math.ceil(rect[2] * scale));
    root.setAttribute("height", Math.ceil(rect[3] * scale));
    root.append(svg("rect", { x: rect[0], y: rect[1], width: rect[2], height: rect[3], fill: color("paper-c") }));
  } else {
    root.setAttribute("class", "nd-svg");
    if (maxWidth) root.style.maxWidth = maxWidth + "px";
    root.setAttribute("preserveAspectRatio", "xMidYMid meet");
  }
  for (const s of scene) {
    const node = render(s, color(PALETTE[s.c]));
    if (!output) { node.style.stroke = `var(--${PALETTE[s.c]})`; node.removeAttribute("stroke"); if (node.getAttribute("fill") !== "none") { node.style.fill = `var(--${PALETTE[s.c]})`; node.removeAttribute("fill"); } for (const t of node.querySelectorAll("text")) { t.style.fill = `var(--${PALETTE[s.c]})`; t.removeAttribute("fill"); } }
    root.append(node);
  }
  return root;
}

/** Tags and attributes an exported SVG may contain (the Rust side enforces the same list). */
const TAGS = new Set(["svg", "g", "path", "text", "rect", "ellipse", "polygon"]);
const ATTRS = new Set(["xmlns", "viewBox", "width", "height", "x", "y", "rx", "ry", "cx", "cy", "d", "points", "fill", "fill-opacity", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "font-size", "font-family"]);
export function svgIsClean(root) {
  const bad = (el) => !TAGS.has(el.localName) || [...el.attributes].some((a) => !ATTRS.has(a.name) || /url|javascript|data:/i.test(a.value));
  return ![root, ...root.querySelectorAll("*")].some(bad);
}

// ── Selftest ─────────────────────────────────────────────────────────────────
export function selftestDraw(check) {
  const rect = { id: 1, k: "r", p: [[0, 0], [100, 60]], c: 0, w: 2 };
  const ell = { id: 2, k: "e", p: [[200, 0], [300, 60]], c: 1, w: 2, fill: true };
  const arr = { id: 3, k: "a", p: [[0, 0], [1, 1]], c: 2, w: 2, start: 1, end: 2 };
  const scene = [rect, ell, arr];
  const text = serializeScene(scene);
  check("draw scene round trips through JSON", !!text && JSON.stringify(parseScene(text)) === JSON.stringify(scene));
  const g = geometry(scene)[2].p;
  check("draw bound arrow leaves shape outlines", Math.abs(g[0][0] - 100) < 0.01 && Math.abs(g[1][0] - 200) < 0.01 && Math.abs(g[0][1] - 30) < 0.01);
  const moved = geometry([{ ...rect, p: [[0, 100], [100, 160]] }, ell, arr])[2].p;
  check("draw arrow follows a moved shape", moved[0][1] > 60 && moved[0][1] < 160);
  check("draw hit test: outline, fill, line", hit(rect, [50, 0], 4) && !hit(rect, [50, 30], 4) && hit(ell, [250, 30], 4) && hit({ id: 9, k: "l", p: [[0, 0], [100, 100]], c: 0, w: 2 }, [50, 52], 4));
  check("draw rejects bad input", [
    "{}", "[", "[{\"id\":1}]", JSON.stringify([{ ...rect, extra: 1 }]), JSON.stringify([{ ...rect, c: 9 }]), JSON.stringify([{ ...rect, w: 3 }]),
    JSON.stringify([{ ...rect, p: [[0, 0], [1e9, 0]] }]), JSON.stringify([{ ...rect, p: [[0, 0]] }]), JSON.stringify([rect, rect]),
    JSON.stringify([{ id: 5, k: "t", p: [[0, 0], [5, 5]], c: 0, w: 2, text: "a\u0000b" }]), JSON.stringify([{ id: 5, k: "t", p: [[0, 0], [5, 5]], c: 0, w: 2, text: "x".repeat(600) }]),
  ].every((s) => parseScene(s) === null));
  const many = Array.from({ length: LIMITS.elements + 1 }, (_, i) => ({ ...rect, id: i + 1 }));
  check("draw element cap and size cap", parseScene(JSON.stringify(many)) === null && parseScene(JSON.stringify(many.slice(0, LIMITS.elements))) !== null
    && parseScene(" ".repeat(LIMITS.bytes + 1)) === null && serializeScene(many) === null);
  const pen = { id: 1, k: "p", p: Array.from({ length: LIMITS.points + 1 }, (_, i) => [i % 100, i % 50]), c: 0, w: 2 };
  check("draw point cap", parseScene(JSON.stringify([pen])) === null);
  const evil = { id: 7, k: "t", p: [[0, 0], [100, 24]], c: 0, w: 2, text: "<script>window.__ndXss=1</script><img src=x onerror=alert(1)>" };
  const root = picture([evil, rect], { output: true });
  const t = root.querySelector("text");
  check("draw text is inert in SVG output", !!t && t.textContent.includes("<script>") && !root.querySelector("script") && !root.querySelector("img") && !window.__ndXss && svgIsClean(root));
  const dirty = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script/></svg>', "image/svg+xml").documentElement;
  check("draw svg allow-list rejects scripts and handlers", !svgIsClean(dirty));
  const card = { id: 8, k: "r", p: [[0, 0], [240, 128]], c: 0, w: 1, text: cardText("secret-link-id", "Exam plan") };
  const shown = picture([card], { output: true });
  check("draw note card: only the title leaves the whiteboard", shown.textContent === "Exam plan" && !new XMLSerializer().serializeToString(shown).includes("secret-link-id") && hit(card, [120, 60], 4));
  check("draw rough rendering is deterministic", new XMLSerializer().serializeToString(render({ ...rect, rough: true }, "#000")) === new XMLSerializer().serializeToString(render({ ...rect, rough: true }, "#000")));
}
