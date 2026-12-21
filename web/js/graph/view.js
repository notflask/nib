// Graph view: the note links drawn on a canvas, global or around the current note. Loaded on first use.
// The layout runs only while it is warm; once settled there is no timer and no animation frame left.
import { icon } from "../icons.js";
import { i18nObject, tx, txn } from "../i18n.js";
import { buildGraph, createSim, filterNotes, fitView, isMouseWheel, neighbourhood, nodeInDirection, radiusOf, zoomAt } from "./model.js";

export const TEXT = i18nObject("graph", {
  title: "Graph view",
  canvas: "Note graph. Arrow keys move between notes, Enter opens, Shift and arrows pan, plus and minus zoom, 0 shows all.",
  scope: "Scope",
  global: "All notes",
  local: "This note",
  depth: "Link depth",
  search: "Filter by text",
  notebook: "Notebook",
  allNotebooks: "All notebooks",
  rootNotebook: "No notebook",
  tag: "Tag",
  allTags: "All tags",
  fit: "Show all",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  close: "Close graph",
  empty: "No notes match these filters.",
  layout: "Arranging…",
  failed: "Couldn’t read the links",
  hint: "Drag to move · scroll or pinch to zoom · click a note to open it",
});

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const positions = { global: new Map(), local: new Map() };   // linkId -> [x, y, settled]; kept while the app runs
let active = null;

export const isOpen = () => !!active;
export const closeGraph = () => active?.close();

/**
 * deps: notes(), current() (note id or null), open(id), edges(), search(text) -> notes,
 * color(note) -> CSS colour or "" for the neutral one.
 */
export async function openGraph(deps, { local = false } = {}) {
  if (active) return;
  active = create(deps, local);
  await active.load();
}

function create(deps, startLocal) {
  const opener = document.activeElement;
  const state = { local: startLocal && deps.current() != null, depth: 1, tag: "", folder: null, matches: null };
  const notes = deps.notes();
  let edges = [];
  const scrim = document.createElement("div");
  // ext-scrim: the app's global shortcuts leave keys inside it alone
  scrim.className = "scrim ext-scrim graph-scrim";
  const folders = new Set();
  for (const n of notes) {
    const parts = n.folder ? n.folder.split("/") : [];
    if (!parts.length) folders.add("");
    parts.forEach((_, i) => folders.add(parts.slice(0, i + 1).join("/")));
  }
  const tagCount = new Map();
  for (const n of notes) for (const t of n.tags) tagCount.set(t, (tagCount.get(t) || 0) + 1);
  const option = (value, label) => `<option value="${esc(value)}">${esc(label)}</option>`;
  const chip = (cls, ic, label, options) => `<label class="graph-chip" data-chip="${cls}">${icon(ic, 15)}<span class="graph-chip-text"></span><span class="graph-chip-chevron">${icon("chevronDown", 13)}</span>
        <select class="${cls}" aria-label="${esc(label)}">${options}</select></label>`;
  scrim.innerHTML = `<div class="graph" role="dialog" aria-modal="true" aria-label="${esc(TEXT.title)}" tabindex="-1">
    <div class="graph-stage">
      <canvas tabindex="0" role="application" aria-label="${esc(TEXT.canvas)}"></canvas>
      <p class="graph-note" hidden></p>
    </div>
    <header class="graph-bar" data-tauri-drag-region>
      <div class="graph-island graph-scopebox">
        <div class="graph-scope" role="group" aria-label="${esc(TEXT.scope)}">
          <button type="button" data-scope="global" aria-label="${esc(TEXT.global)}" title="${esc(TEXT.global)}">${icon("graph", 16)}<span>${esc(TEXT.global)}</span></button><button type="button" data-scope="local" aria-label="${esc(TEXT.local)}" title="${esc(TEXT.local)}">${icon("notes", 16)}<span>${esc(TEXT.local)}</span></button>
        </div>
        <div class="graph-depth" role="group" aria-label="${esc(TEXT.depth)}" hidden>${icon("link", 15)}${[1, 2, 3].map((d) => `<button type="button" data-depth="${d}" aria-label="${esc(TEXT.depth + " " + d)}">${d}</button>`).join("")}</div>
      </div>
      <div class="graph-island graph-filters">
        <label class="graph-searchbox">${icon("search", 16)}<input class="graph-search" type="search" aria-label="${esc(TEXT.search)}" placeholder="${esc(TEXT.search)}" spellcheck="false" autocomplete="off"></label>
        ${chip("graph-folder", "folder", TEXT.notebook, `${option("*", TEXT.allNotebooks)}${[...folders].sort().map((f) => option(f, f ? f.split("/").join(" / ") : TEXT.rootNotebook)).join("")}`)}
        ${chip("graph-tag", "hash", TEXT.tag, `${option("", TEXT.allTags)}${[...tagCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => option(t, "#" + t)).join("")}`)}
      </div>
      <span class="graph-space" data-tauri-drag-region></span>
      <button type="button" class="graph-round graph-close" aria-label="${esc(TEXT.close)}" title="${esc(TEXT.close)}">${icon("close", 18)}</button>
    </header>
    <footer class="graph-foot">
      <span class="graph-island graph-count"></span>
      <span class="graph-hint">${esc(TEXT.hint)}</span>
      <span class="graph-island graph-zoom"><button type="button" data-zoom="out" aria-label="${esc(TEXT.zoomOut)}" title="${esc(TEXT.zoomOut)}">${icon("minus", 16)}</button><button type="button" data-zoom="in" aria-label="${esc(TEXT.zoomIn)}" title="${esc(TEXT.zoomIn)}">${icon("plus", 16)}</button><span class="graph-sep"></span><button type="button" class="graph-fit" aria-label="${esc(TEXT.fit)}" title="${esc(TEXT.fit)}">${icon("focusOut", 16)}</button></span>
    </footer>
    <div class="graph-live" aria-live="polite"></div>
  </div>`;
  document.body.append(scrim);

  const q = (s) => scrim.querySelector(s);
  const root = document.documentElement;
  const dialog = q(".graph"), stage = q(".graph-stage"), canvas = q("canvas"), message = q(".graph-note");
  const ctx = canvas.getContext("2d");
  const probe = document.createElement("span");
  dialog.append(probe);
  probe.hidden = true;

  let graph = { notes: [], adj: [], links: new Int32Array(0) };
  let sim = null, radius = new Float32Array(0), order = [];
  let view = { x: 0, y: 0, k: 1 };
  let width = 0, height = 0, dpr = 1;
  let autoFit = true;
  let raf = 0, timer = 0, searchTimer = 0, searchRun = 0, closed = false;
  let hover = -1, sel = -1, currentIndex = -1;
  let palette = null, groups = null;
  const labelWidth = new Map();
  const stats = { frames: 0, ticks: 0, drawMs: 0, tickMs: 0 };

  const still = () => root.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const setStatus = (s) => { scrim.dataset.state = s; };

  // ── colours: the theme's variables, resolved by the browser ────────────────
  function resolve(css) {
    probe.style.color = "";
    probe.style.color = css;
    return getComputedStyle(probe).color;
  }
  function theme() {
    if (palette) return palette;
    const font = getComputedStyle(root).getPropertyValue("--font-ui").trim() || "system-ui";
    palette = { node: resolve("var(--ink-faint)"), ink: resolve("var(--ink)"), soft: resolve("var(--ink-soft)"), pill: resolve("var(--raised)"), line: resolve("var(--hairline-strong)"), link: resolve("var(--ink-faint)"), accent: resolve("var(--accent)"), halo: resolve("var(--paper-c)"), font };
    labelWidth.clear();
    return palette;
  }
  function colorGroups() {
    if (groups) return groups;
    const cache = new Map();
    groups = new Map();
    graph.notes.forEach((n, i) => {
      const css = deps.color(n);
      let c = css ? cache.get(css) : theme().node;
      if (!c) cache.set(css, c = resolve(css));
      (groups.get(c) || groups.set(c, []).get(c)).push(i);
    });
    return groups;
  }

  // ── drawing ────────────────────────────────────────────────────────────────
  function invalidate() {
    if (!raf && !closed) raf = requestAnimationFrame(frame);
  }
  function frame() {
    raf = 0;
    let again = false;
    if (sim && !sim.settled && !still()) {
      const t = performance.now();
      sim.tick();
      stats.ticks++;
      stats.tickMs += performance.now() - t;
      again = !sim.settled;
      if (!again) settledNow();
    }
    if (autoFit && sim && !timer) {
      const target = framing();
      const ease = still() ? 1 : 0.18;
      const next = { k: view.k + (target.k - view.k) * ease, x: view.x + (target.x - view.x) * ease, y: view.y + (target.y - view.y) * ease };
      const far = Math.abs(next.k - target.k) > target.k * 0.004 || Math.abs(next.x - target.x) > 0.5 || Math.abs(next.y - target.y) > 0.5;
      view = far ? next : target;
      again ||= far;
    }
    draw();
    if (again) invalidate();
  }

  /** Everything in view, in the part of the canvas the floating bars leave free. */
  function framing() {
    const top = q(".graph-bar").offsetHeight + 8, bottom = q(".graph-foot").offsetHeight + 16;
    const v = fitView(sim.x, sim.y, width, Math.max(120, height - top - bottom));
    return { ...v, y: v.y + top };
  }

  const nodeSize = (i) => Math.max(1.6, radius[i] * Math.min(view.k, 2.2));

  function draw() {
    const t0 = performance.now();
    stats.frames++;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!sim || timer) return;
    const colors = theme();
    const { x, y } = sim;
    const n = graph.notes.length;
    const sx = new Float32Array(n), sy = new Float32Array(n);
    for (let i = 0; i < n; i++) { sx[i] = x[i] * view.k + view.x; sy[i] = y[i] * view.k + view.y; }
    const focus = hover >= 0 ? hover : sel;
    const near = focus >= 0 ? new Set([focus, ...graph.adj[focus]]) : null;
    const links = graph.links;

    ctx.lineWidth = Math.max(0.5, Math.min(1.4, view.k));
    ctx.strokeStyle = colors.link;
    ctx.globalAlpha = near ? 0.12 : Math.max(0.2, Math.min(0.5, 0.75 - links.length / 14000));
    ctx.beginPath();
    let batch = 0;
    for (let l = 0; l < links.length; l += 2) {
      const a = links[l], b = links[l + 1];
      if ((sx[a] < 0 && sx[b] < 0) || (sx[a] > width && sx[b] > width) || (sy[a] < 0 && sy[b] < 0) || (sy[a] > height && sy[b] > height)) continue;
      ctx.moveTo(sx[a], sy[a]);
      ctx.lineTo(sx[b], sy[b]);
      if (++batch === 300) { ctx.stroke(); ctx.beginPath(); batch = 0; }   // one huge path is slow to stroke
    }
    ctx.stroke();
    if (near) {
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const j of graph.adj[focus]) { ctx.moveTo(sx[focus], sy[focus]); ctx.lineTo(sx[j], sy[j]); }
      ctx.stroke();
    }

    const visible = (i) => sx[i] > -20 && sx[i] < width + 20 && sy[i] > -20 && sy[i] < height + 20;
    for (const [color, list] of colorGroups()) {
      ctx.fillStyle = color;
      for (const lit of near ? [false, true] : [true]) {
        ctx.globalAlpha = lit ? 1 : 0.2;
        ctx.beginPath();
        for (const i of list) {
          if ((near && near.has(i) !== lit) || !visible(i)) continue;
          const r = nodeSize(i);
          ctx.moveTo(sx[i] + r, sy[i]);
          ctx.arc(sx[i], sy[i], r, 0, 6.2832);
        }
        ctx.fill();
        if (lit && view.k > 0.5) { ctx.strokeStyle = colors.halo; ctx.lineWidth = 1.5; ctx.stroke(); }
      }
    }
    ctx.globalAlpha = 1;
    const ring = (i, gap, wide) => {
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = wide;
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], nodeSize(i) + gap, 0, 6.2832);
      ctx.stroke();
    };
    if (currentIndex >= 0) {
      ctx.fillStyle = colors.accent;
      ctx.beginPath();
      ctx.arc(sx[currentIndex], sy[currentIndex], nodeSize(currentIndex), 0, 6.2832);
      ctx.fill();
      ring(currentIndex, 4, 1.5);
    }
    if (focus >= 0) ring(focus, 3, 2);

    // Labels: the focused note and its neighbours first, then the best linked ones; never on top of each other.
    ctx.font = `500 12px ${colors.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = colors.halo;
    ctx.fillStyle = colors.ink;
    const fade = n <= 40 ? 1 : Math.max(0, Math.min(1, (view.k - 0.35) / 0.3));
    const taken = new Set();
    let count = 0;
    const label = (i, forced, alpha) => {
      if (!visible(i) || (!forced && (near?.has(i) || i === currentIndex))) return;
      let text = graph.notes[i].title;
      if (text.length > 42) text = text.slice(0, 40) + "…";
      let w = labelWidth.get(text);
      if (w === undefined) labelWidth.set(text, w = ctx.measureText(text).width);
      const top = sy[i] + nodeSize(i) + (forced ? 11 : 4);   // a pill clears the ring around its node
      const cells = [];
      for (let cx = Math.floor((sx[i] - w / 2) / 48); cx <= Math.floor((sx[i] + w / 2) / 48); cx++) {
        for (let cy = Math.floor(top / 16); cy <= Math.floor((top + 13) / 16); cy++) cells.push(cx * 4096 + cy);
      }
      if (i !== focus && cells.some((c) => taken.has(c))) return;
      for (const c of cells) taken.add(c);
      ctx.globalAlpha = alpha;
      if (forced) {
        // the focused note, its neighbours and the open note: a small glass pill
        const padX = 8, h = 20, x0 = sx[i] - w / 2 - padX, y0 = top - 3;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x0, y0, w + padX * 2, h, 10); else ctx.rect(x0, y0, w + padX * 2, h);
        ctx.fillStyle = colors.pill; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = i === focus || i === currentIndex ? colors.accent : colors.line; ctx.stroke();
        ctx.fillStyle = colors.ink;
        ctx.fillText(text, sx[i], top + 1);
        ctx.lineWidth = 3; ctx.strokeStyle = colors.halo;
      } else {
        ctx.fillStyle = colors.soft;
        ctx.strokeText(text, sx[i], top);
        ctx.fillText(text, sx[i], top);
        ctx.fillStyle = colors.ink;
      }
      count++;
    };
    if (focus >= 0) { label(focus, true, 1); for (const j of graph.adj[focus]) if (count < 60) label(j, true, 1); }
    if (currentIndex >= 0 && !near?.has(currentIndex)) label(currentIndex, true, near ? 0.3 : 1);
    // Zoomed out, only the biggest hubs keep their name.
    let hubs = 0;
    for (const i of order) {
      if (count > 220) break;
      if (fade > 0) label(i, false, near ? fade * 0.2 : fade);
      else if (hubs++ < 12 && sim.degree[i] >= 6) label(i, false, near ? 0.15 : 0.85);
      else break;
    }
    ctx.globalAlpha = 1;
    stats.drawMs += performance.now() - t0;
  }

  // ── layout ─────────────────────────────────────────────────────────────────
  const store = () => positions[state.local ? "local" : "global"];
  function remember() {
    if (!sim) return;
    graph.notes.forEach((n, i) => store().set(n.linkId, [sim.x[i], sim.y[i], sim.settled]));
  }
  function settledNow() {
    remember();
    setStatus("settled");
  }
  /** Reduced motion: compute the rest of the layout in short slices and show only the result. */
  function settleQuietly() {
    clearTimeout(timer);
    message.textContent = TEXT.layout;
    message.hidden = !sim || sim.settled || graph.notes.length < 400;
    const step = () => {
      const t = performance.now();
      while (!sim.settled && performance.now() - t < 24) { sim.tick(); stats.ticks++; }
      stats.tickMs += performance.now() - t;
      if (!sim.settled) { timer = setTimeout(step, 0); return; }
      timer = 0;
      message.hidden = true;
      settledNow();
      invalidate();
    };
    timer = setTimeout(step, 0);
  }
  function run() {
    if (!sim) return;
    if (sim.settled) settledNow();
    else {
      setStatus("running");
      if (still()) settleQuietly();
    }
    invalidate();
  }

  function rebuild() {
    remember();
    clearTimeout(timer);
    timer = 0;
    const current = deps.current();
    let list = filterNotes(notes, state);
    if (state.local && current != null) {
      const near = neighbourhood(edges, current, state.depth);
      list = list.filter((n) => near.has(n.id));
      const own = notes.find((n) => n.id === current);
      if (own && !list.includes(own)) list.push(own);
    }
    graph = buildGraph(list, edges);
    const count = list.length;
    const x0 = new Float64Array(count), y0 = new Float64Array(count);
    let known = 0, settled = 0;
    list.forEach((n, i) => {
      const p = store().get(n.linkId);
      x0[i] = p ? p[0] : NaN;
      y0[i] = p ? p[1] : NaN;
      if (p) { known++; if (p[2]) settled++; }
    });
    const alpha = count && settled === count ? 0 : known > count * 0.8 ? 0.15 : 1;
    sim = createSim({ count, links: graph.links, x0, y0, alpha });
    radius = Float32Array.from(sim.degree, radiusOf);
    order = [...list.keys()].sort((a, b) => sim.degree[b] - sim.degree[a]);
    groups = null;
    hover = sel = -1;
    currentIndex = list.findIndex((n) => n.id === current);
    autoFit = true;
    scrim.dataset.nodes = count;
    scrim.dataset.links = graph.links.length / 2;
    q(".graph-count").innerHTML = `${icon("graph", 15)}<span>${esc(txn(count, "{n} note", "{n} notes"))}</span><i></i><span>${esc(txn(graph.links.length / 2, "{n} link", "{n} links"))}</span>`;
    message.textContent = TEXT.empty;
    message.hidden = count > 0;
    // start near the final framing, so the first frames don't zoom wildly
    const first = framing();
    view = alpha === 1 ? { ...first, k: Math.min(first.k, 1) } : first;
    run();
  }

  // ── actions ────────────────────────────────────────────────────────────────
  function syncScope() {
    for (const b of scrim.querySelectorAll("[data-scope]")) b.setAttribute("aria-pressed", String((b.dataset.scope === "local") === state.local));
    q('[data-scope="local"]').disabled = deps.current() == null;
    q(".graph-depth").hidden = !state.local;
    for (const b of scrim.querySelectorAll("[data-depth]")) b.setAttribute("aria-pressed", String(Number(b.dataset.depth) === state.depth));
    syncChips();
  }
  function syncChips() {
    for (const c of scrim.querySelectorAll(".graph-chip")) {
      const sel = c.querySelector("select"), text = sel.options[sel.selectedIndex]?.textContent || "";
      c.querySelector(".graph-chip-text").textContent = text;
      c.classList.toggle("on", sel.selectedIndex > 0);
    }
  }
  function scope(local) {
    if (local === state.local || (local && deps.current() == null)) return;
    remember();
    sim = null;
    state.local = local;
    syncScope();
    rebuild();
  }
  function openNote(i) {
    const id = graph.notes[i].id;
    close(false);
    deps.open(id);
  }
  function close(restoreFocus = true) {
    if (closed) return;
    remember();
    closed = true;
    active = null;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    clearTimeout(searchTimer);
    resize.disconnect();
    themeWatch.disconnect();
    if (still()) scrim.remove();
    else { scrim.classList.add("out"); setTimeout(() => scrim.remove(), 130); }
    if (restoreFocus && opener?.isConnected) opener.focus?.({ preventScroll: true });
  }

  function nodeAt(px, py, slack) {
    if (!sim || timer) return -1;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < graph.notes.length; i++) {
      const dx = sim.x[i] * view.k + view.x - px, dy = sim.y[i] * view.k + view.y - py;
      const d = dx * dx + dy * dy, reach = Math.max(nodeSize(i) + 2, slack);
      if (d <= reach * reach && d < bestD) { best = i; bestD = d; }
    }
    return best;
  }
  const point = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const zoom = (factor, px = width / 2, py = height / 2) => { autoFit = false; view = zoomAt(view, factor, px, py); invalidate(); };
  const pan = (dx, dy) => { autoFit = false; view = { ...view, x: view.x + dx, y: view.y + dy }; invalidate(); };
  function setHover(i) {
    canvas.style.cursor = i >= 0 ? "pointer" : "grab";
    if (i === hover) return;
    hover = i;
    invalidate();
  }

  // ── pointer: pan, drag a note, pinch, click ────────────────────────────────
  const pointers = new Map();
  let press = null, pinch = null;
  const pinchState = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
  };
  function endDrag() {
    if (press?.node >= 0 && press.moved) { sim.release(press.node); if (still()) settleQuietly(); }
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, point(e));
    if (pointers.size === 2) { endDrag(); press = null; pinch = pinchState(); return; }
    const [px, py] = point(e);
    press = { px, py, x: px, y: py, node: nodeAt(px, py, e.pointerType === "touch" ? 16 : 6), moved: false, slop: e.pointerType === "touch" ? 9 : 4 };
  });
  canvas.addEventListener("pointermove", (e) => {
    const [px, py] = point(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [px, py]);
    if (pinch && pointers.size === 2) {
      const next = pinchState();
      autoFit = false;
      view = zoomAt({ ...view, x: view.x + next.x - pinch.x, y: view.y + next.y - pinch.y }, next.d / pinch.d, next.x, next.y);
      pinch = next;
      invalidate();
      return;
    }
    if (!press) { if (e.pointerType !== "touch") setHover(nodeAt(px, py, 6)); return; }
    if (!press.moved && Math.hypot(px - press.px, py - press.py) < press.slop) return;
    press.moved = true;
    autoFit = false;
    if (press.node >= 0) {
      sim.drag(press.node, (px - view.x) / view.k, (py - view.y) / view.k);
      hover = press.node;
      if (still()) { sim.alpha = 0; sim.target = 0; settledNow(); } else setStatus("running");
      invalidate();
    } else {
      canvas.style.cursor = "grabbing";
      pan(px - press.x, py - press.y);
    }
    press.x = px;
    press.y = py;
  });
  const up = (e, cancelled) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    const p = press;
    endDrag();
    press = null;
    if (p && !cancelled && !p.moved && p.node >= 0) openNote(p.node);
    else if (e.pointerType === "touch") setHover(-1);
  };
  canvas.addEventListener("pointerup", (e) => up(e, false));
  canvas.addEventListener("pointercancel", (e) => up(e, true));
  canvas.addEventListener("pointerleave", () => { if (!press) setHover(-1); });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [px, py] = point(e);
    if (e.ctrlKey || e.metaKey) zoom(Math.exp(-Math.max(-40, Math.min(40, e.deltaY)) * 0.01), px, py);
    else if (isMouseWheel(e)) zoom(e.deltaY < 0 ? 1.18 : 1 / 1.18, px, py);
    else pan(-e.deltaX, -e.deltaY);
  }, { passive: false });
  // WebKit (the macOS app, Safari) reports a trackpad pinch as gesture events. On touch screens the pointers above do it.
  let scale = 1;
  canvas.addEventListener("gesturestart", (e) => { e.preventDefault(); scale = 1; });
  canvas.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    if (!pointers.size) zoom(e.scale / scale, ...point(e));
    scale = e.scale;
  });

  // ── keyboard ───────────────────────────────────────────────────────────────
  function select(i) {
    sel = i;
    hover = -1;
    const px = sim.x[i] * view.k + view.x, py = sim.y[i] * view.k + view.y;
    if (px < 60 || px > width - 60 || py < 40 || py > height - 60) pan(width / 2 - px, height / 2 - py);
    q(".graph-live").textContent = graph.notes[i].title + ", " + txn(graph.adj[i].length, "{n} link", "{n} links");
    invalidate();
  }
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  canvas.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const arrow = ARROWS[e.key];
    if (arrow && e.shiftKey) pan(-arrow[0] * 80, -arrow[1] * 80);
    else if (arrow && sim && graph.notes.length && !timer) {
      autoFit = false;
      if (sel < 0) select(currentIndex >= 0 ? currentIndex : order[0]);
      else { const next = nodeInDirection(sim.x, sim.y, sel, ...arrow); if (next >= 0) select(next); }
    } else if ((e.key === "Enter" || e.key === " ") && sel >= 0) openNote(sel);
    else if (e.key === "+" || e.key === "=") zoom(1.25);
    else if (e.key === "-") zoom(1 / 1.25);
    else if (e.key === "0") { autoFit = true; invalidate(); }
    else if (e.key === "/") q(".graph-search").focus();
    else return;
    e.preventDefault();
  });
  scrim.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      const search = q(".graph-search");
      if (e.target === search && search.value) { search.value = ""; search.dispatchEvent(new Event("input")); }
      else close();
    } else if (e.key === "Tab") {   // keep the focus inside the dialog
      const all = [...dialog.querySelectorAll("button:enabled, select, input, canvas")].filter((el) => !el.hidden);
      const i = all.indexOf(document.activeElement);
      e.preventDefault();
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
    }
  });

  // ── controls ───────────────────────────────────────────────────────────────
  scrim.addEventListener("mousedown", (e) => { if (e.target === scrim) close(); });
  q(".graph-close").addEventListener("click", () => close());
  q(".graph-fit").addEventListener("click", () => { autoFit = true; invalidate(); });
  q(".graph-scope").addEventListener("click", (e) => { const b = e.target.closest("[data-scope]"); if (b) scope(b.dataset.scope === "local"); });
  q(".graph-depth").addEventListener("click", (e) => { const b = e.target.closest("[data-depth]"); if (!b) return; state.depth = Number(b.dataset.depth); syncScope(); rebuild(); });
  scrim.querySelector(".graph-foot").addEventListener("click", (e) => { const b = e.target.closest("[data-zoom]"); if (b) zoom(b.dataset.zoom === "in" ? 1.25 : 1 / 1.25); });
  q(".graph-folder").addEventListener("change", (e) => { state.folder = e.target.value === "*" ? null : e.target.value; syncChips(); rebuild(); });
  q(".graph-tag").addEventListener("change", (e) => { state.tag = e.target.value; syncChips(); rebuild(); });
  q(".graph-search").addEventListener("input", (e) => {
    const text = e.target.value.trim();
    const mine = ++searchRun;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const matches = text ? new Set((await deps.search(text)).map((n) => n.id)) : null;
      if (closed || mine !== searchRun) return;
      state.matches = matches;
      rebuild();
    }, 140);
  });

  function measure() {
    const w = stage.clientWidth, h = stage.clientHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (w === width && h === height && ratio === dpr) return false;
    view = { ...view, x: view.x + (w - width) / 2, y: view.y + (h - height) / 2 };
    width = w; height = h; dpr = ratio;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    return true;
  }
  const resize = new ResizeObserver(() => { if (measure()) invalidate(); });
  resize.observe(stage);
  const themeWatch = new MutationObserver(() => { palette = null; groups = null; invalidate(); });
  themeWatch.observe(root, { attributes: true, attributeFilter: ["data-theme", "style", "data-glass"] });

  async function load() {
    setStatus("loading");
    syncScope();
    measure();
    canvas.focus({ preventScroll: true });
    try { edges = await deps.edges(); }
    catch { message.textContent = TEXT.failed; message.hidden = false; setStatus("failed"); return; }
    if (!closed) rebuild();
  }

  scrim._graph = {
    stats,
    /** Screen positions (client coordinates) and titles, for tests. */
    nodes: () => { const r = canvas.getBoundingClientRect(); return graph.notes.map((n, i) => ({ id: n.id, title: n.title, x: r.left + sim.x[i] * view.k + view.x, y: r.top + sim.y[i] * view.k + view.y })); },
    view: () => ({ ...view }),
    idle: () => !raf && !timer,
  };

  return { load, close };
}
