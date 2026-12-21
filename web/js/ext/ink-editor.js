// Handwriting editor: a full-screen page for Apple Pencil (or any pen, or a mouse). Plain canvas, no dependencies.
// The pen writes; fingers scroll and pinch; a resting palm is ignored. Changes are written back into the note as you go.
import { icon } from "../icons.js";
import { PALETTE } from "./draw-model.js";
import { INK_LIMITS, LINE, MARKER_WIDTHS, PAGE, PAPERS, PEN_WIDTHS, UNIT, contentBottom, paperLines, serializeInk, simplify, strokeBox, strokeHit, thickness, traceStroke } from "./ink-model.js";
import { i18nObject, f } from "../i18n.js";

export const TEXT = i18nObject("ink-editor", {
  title: "Handwriting",
  done: "Done",
  pen: "Pen", marker: "Highlighter", eraser: "Eraser",
  colors: ["Ink", "Accent", "Blue", "Green", "Amber", "Violet"],
  width: f("Stroke {0}"),
  paperR: "Ruled paper", paperG: "Grid paper", paperB: "Blank paper",
  undo: "Undo", redo: "Redo",
  finger: "Draw with a finger",
  canvas: "Handwriting page",
  full: "This page is full. Add another handwriting block.",
  notSaved: "Could not save: the note was closed",
});

const FINGER_KEY = "ink.finger.v1", STYLE_KEY = "ink.style.v1";
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };

/** `doc` from parseInk/emptyInk. `onSave(text, strokeCount)` writes it into the note and returns false when it cannot. */
export function openInkEditor(api, doc, onSave) {
  document.activeElement?.blur?.(); // no on-screen keyboard under (or after) the page
  const o = api.createOverlay({ title: TEXT.title, className: "nd-ink-overlay", label: TEXT.title });
  o.sticky = true;
  const saved = load(STYLE_KEY, {});
  const S = {
    strokes: doc.strokes, paper: doc.paper, tool: "pen",
    pen: { c: saved.pen?.c ?? 0, w: saved.pen?.w ?? PEN_WIDTHS[1] },
    marker: { c: saved.marker?.c ?? 4, w: saved.marker?.w ?? MARKER_WIDTHS[1] },
    finger: load(FINGER_KEY, Math.min(screen.width, screen.height) < 500), // phones have no Pencil
    view: { k: 0, x: 0, y: 0 }, undo: [], redo: [], dirty: false,
  };

  // ── layout ──
  const bar = document.createElement("div");
  bar.className = "nd-bar nd-ink-bar";
  const stage = document.createElement("div");
  stage.className = "nd-ink-stage"; stage.tabIndex = 0; stage.setAttribute("role", "application"); stage.setAttribute("aria-label", TEXT.canvas);
  const base = document.createElement("canvas"), live = document.createElement("canvas");
  base.className = "nd-ink-base"; live.className = "nd-ink-live";
  const msg = document.createElement("div");
  msg.className = "nd-ink-msg"; msg.setAttribute("role", "status");
  stage.append(base, live, msg);
  o.body.append(bar, stage);
  const ctx = base.getContext("2d"), top = live.getContext("2d", { desynchronized: true });

  const btn = (cls, label, inner, data) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "nd-btn " + cls; b.title = label; b.setAttribute("aria-label", label); b.innerHTML = inner;
    Object.assign(b.dataset, data);
    return b;
  };
  const group = (...items) => { const g = document.createElement("div"); g.className = "nd-group"; g.append(...items); return g; };
  const tools = [btn("tool", TEXT.pen, icon("pen", 18), { tool: "pen" }), btn("tool", TEXT.marker, icon("marker", 18), { tool: "marker" }), btn("tool", TEXT.eraser, icon("eraser", 18), { tool: "eraser" })];
  const colors = PALETTE.map((p, i) => { const b = btn("color", TEXT.colors[i], "", { c: i }); b.style.setProperty("--sw", `var(--${p})`); return b; });
  const widths = [0, 1, 2, 3].map((i) => btn("width", TEXT.width(i + 1), `<i style="height:${[1.5, 3, 5, 8][i]}px"></i>`, { wi: i }));
  const papers = PAPERS.map((p) => btn("paper", { r: TEXT.paperR, g: TEXT.paperG, b: TEXT.paperB }[p], icon({ r: "paperRuled", g: "paperGrid", b: "square" }[p], 18), { paper: p }));
  const undoB = btn("act", TEXT.undo, icon("undo", 18), { act: "undo" });
  const redoB = btn("act", TEXT.redo, `<span style="display:inline-block;transform:scaleX(-1)">${icon("undo", 18)}</span>`, { act: "redo" });
  const fingerB = btn("flag", TEXT.finger, icon("hand", 18), { act: "finger" });
  bar.append(group(...tools), group(undoB, redoB), group(...colors), group(...widths), group(...papers), group(fingerB));
  const done = Object.assign(document.createElement("button"), { type: "button", className: "btn primary nd-ink-done", textContent: TEXT.done });
  o.actions.append(done);
  o.el.querySelector(".ext-ov-x").hidden = true; // "Done" is the way out; everything is saved anyway

  const style = () => (S.tool === "marker" ? S.marker : S.pen);
  const widthSet = () => (S.tool === "marker" ? MARKER_WIDTHS : PEN_WIDTHS);
  function syncBar() {
    for (const b of tools) b.setAttribute("aria-pressed", String(b.dataset.tool === S.tool));
    for (const b of colors) { b.setAttribute("aria-pressed", String(S.tool !== "eraser" && Number(b.dataset.c) === style().c)); b.disabled = S.tool === "eraser"; }
    widths.forEach((b, i) => { b.hidden = i >= widthSet().length; b.disabled = S.tool === "eraser"; b.setAttribute("aria-pressed", String(S.tool !== "eraser" && widthSet()[i] === style().w)); });
    for (const b of papers) b.setAttribute("aria-pressed", String(b.dataset.paper === S.paper));
    undoB.disabled = !S.undo.length; redoB.disabled = !S.redo.length;
    fingerB.setAttribute("aria-pressed", String(S.finger));
    stage.dataset.tool = S.tool;
  }

  // ── view & painting ──
  let W = 1, H = 1, dpr = 1, colorsNow = [], rule = "";
  const minK = () => W / PAGE, maxK = () => (W / PAGE) * 5;
  // it only grows while the page is open: erasing the lowest line must not make the view jump
  let grown = doc.h;
  const pageHeight = () => (grown = Math.max(grown, contentBottom({ strokes: S.strokes }) + H / S.view.k * 0.8, H / S.view.k));
  function clampView() {
    const v = S.view;
    v.k = Math.min(maxK(), Math.max(minK(), v.k));
    v.x = Math.min(0, Math.max(W - PAGE * v.k, v.x));
    v.y = Math.min(0, Math.max(H - pageHeight() * v.k, v.y));
  }
  function resize() {
    // the layout size, not the rect: the overlay is still scaled by its opening animation the first time
    const width = stage.clientWidth, height = stage.clientHeight;
    if (!width || !height) return;
    const old = W > 1 ? S.view.k / minK() : 1, topY = W > 1 ? -S.view.y / S.view.k : 0;
    W = width; H = height; dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const c of [base, live]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    S.view.k = minK() * old; S.view.y = -topY * S.view.k;
    paint();
  }
  const paths = new WeakMap();
  const pathOf = (s) => { let p = paths.get(s); if (!p) paths.set(s, (p = traceStroke(new Path2D(), s))); return p; };
  function place(c) { c.setTransform(dpr * S.view.k, 0, 0, dpr * S.view.k, dpr * S.view.x, dpr * S.view.y); }
  function drawStroke(c, s, path = pathOf(s)) {
    c.fillStyle = c.strokeStyle = colorsNow[s.c];
    if (s.m) {
      c.globalAlpha = 0.32; c.lineWidth = s.w; c.lineCap = "round"; c.lineJoin = "round"; c.stroke(path); c.globalAlpha = 1;
    } else c.fill(path);
  }
  function paint() {
    const css = getComputedStyle(document.documentElement);
    colorsNow = PALETTE.map((p) => css.getPropertyValue("--" + p).trim() || "#000");
    rule = css.getPropertyValue("--hairline-strong").trim() || "#8884";
    clampView();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, base.width, base.height);
    place(ctx);
    const t = -S.view.y / S.view.k, b = t + H / S.view.k;
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of paperLines(S.paper, t, b)) { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
    ctx.strokeStyle = rule; ctx.lineWidth = 1 / S.view.k; ctx.stroke();
    const seen = S.strokes.filter((s) => { const bb = strokeBox(s); return bb[3] >= t && bb[1] <= b; });
    for (const s of seen) if (s.m) drawStroke(ctx, s);
    for (const s of seen) if (!s.m) drawStroke(ctx, s);
    paintLive();
  }
  let frame = 0, full = false;
  function invalidate(all) {
    full ||= all;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; const a = full; full = false; if (!stage.isConnected) return; a ? paint() : paintLive(); });
  }

  // ── the stroke under the pen ──
  let cur = null; // { id, type: "draw"|"erase", stroke, ahead, removed }
  function paintLive() {
    top.setTransform(1, 0, 0, 1, 0, 0); top.clearRect(0, 0, live.width, live.height);
    if (!cur) return;
    place(top);
    if (cur.type === "draw") {
      const s = { ...cur.stroke, pts: cur.ahead.length ? [...cur.stroke.pts, ...cur.ahead] : cur.stroke.pts };
      drawStroke(top, s, traceStroke(new Path2D(), s));
    } else {
      top.beginPath(); top.arc(cur.x, cur.y, cur.r, 0, Math.PI * 2);
      top.strokeStyle = colorsNow[0]; top.lineWidth = 1 / S.view.k; top.stroke();
    }
  }
  const at = (e) => { const r = cur?.rect || stage.getBoundingClientRect(); return [(e.clientX - r.left - S.view.x) / S.view.k, (e.clientY - r.top - S.view.y) / S.view.k]; };
  const tiltOf = (e) => {
    if (typeof e.altitudeAngle === "number" && e.altitudeAngle > 0 && e.altitudeAngle < Math.PI / 2 - 0.001) return 90 - (e.altitudeAngle * 180) / Math.PI;
    return Math.min(90, Math.hypot(e.tiltX || 0, e.tiltY || 0));
  };
  const factor = (e) => (e.pointerType === "pen" && !cur.stroke.m ? thickness(e.pressure || 0.05, tiltOf(e)) : UNIT);
  function point(e) {
    const [x, y] = at(e);
    return [Math.min(PAGE + 40, Math.max(-40, x)), Math.min(INK_LIMITS.maxHeight - 100, Math.max(0, y)), factor(e)];
  }
  function begin(e) {
    const erasing = S.tool === "eraser" || (e.pointerType === "pen" && (e.buttons & 32 || e.button === 5));
    cur = { id: e.pointerId, pointerType: e.pointerType, rect: stage.getBoundingClientRect(), type: erasing ? "erase" : "draw", ahead: [], removed: [], x: 0, y: 0, r: 12 / S.view.k, started: performance.now() };
    if (erasing) { erase(e); return; }
    const st = style();
    cur.stroke = { c: st.c, w: st.w, m: S.tool === "marker", pts: [] };
    cur.stroke.pts.push(point(e));
    cur.last = cur.stroke.pts[0];
    invalidate(false);
  }
  function add(e) {
    const raw = point(e), pts = cur.stroke.pts, a = pts[pts.length - 1];
    // a little low-pass takes the jitter out of the position and the pressure without visible lag
    const q = [a[0] + (raw[0] - a[0]) * 0.75, a[1] + (raw[1] - a[1]) * 0.75, a[2] + (raw[2] - a[2]) * 0.5];
    cur.last = raw;
    if (Math.hypot(q[0] - a[0], q[1] - a[1]) >= Math.min(1.2, 1 / S.view.k) && pts.length < 4000) pts.push(q);
  }
  function erase(e) {
    const [x, y] = at(e);
    cur.x = x; cur.y = y;
    let hit = false;
    for (let i = S.strokes.length - 1; i >= 0; i--) if (strokeHit(S.strokes[i], x, y, cur.r)) { cur.removed.push([i, S.strokes[i]]); S.strokes.splice(i, 1); hit = true; }
    invalidate(hit);
  }
  function move(e) {
    const list = e.getCoalescedEvents?.();
    const events = list?.length ? list : [e];
    if (cur.type === "erase") { for (const ev of events) erase(ev); return; }
    for (const ev of events) add(ev);
    cur.ahead = (e.getPredictedEvents?.() || []).slice(0, 3).map(point);
    invalidate(false);
  }
  function commit() {
    const c = cur;
    cur = null;
    if (!c) return;
    if (c.type === "erase") {
      if (c.removed.length) push({ type: "remove", items: c.removed });
    } else {
      const pts = c.stroke.pts, a = pts[pts.length - 1];
      if (c.last && Math.hypot(c.last[0] - a[0], c.last[1] - a[1]) > 0.5) pts.push([c.last[0], c.last[1], a[2]]); // where the pen really left
      c.stroke.pts = simplify(pts).map(([x, y, fw]) => [Math.round(x * 2) / 2, Math.round(y * 2) / 2, Math.round(fw)]);
      S.strokes.push(c.stroke);
      if (serializeInk({ paper: S.paper, strokes: S.strokes }) == null) { S.strokes.pop(); say(TEXT.full); }
      else {
        push({ type: "add", stroke: c.stroke });
        if (!c.stroke.m) { place(ctx); drawStroke(ctx, c.stroke); paintLive(); syncBar(); return; } // no full repaint per letter
      }
    }
    syncBar(); paint();
  }
  /** Throw away the stroke in progress (it turned out to be the first finger of a pinch). */
  function abort() {
    if (!cur) return;
    for (const [i, s] of cur.removed.reverse()) S.strokes.splice(i, 0, s);
    cur = null; paint();
  }

  // ── history ──
  function push(op) { S.undo.push(op); if (S.undo.length > 200) S.undo.shift(); S.redo.length = 0; changed(); }
  function apply(op, back) {
    if (op.type === "add") { if (back) S.strokes.splice(S.strokes.lastIndexOf(op.stroke), 1); else S.strokes.push(op.stroke); }
    else if (back) for (let i = op.items.length - 1; i >= 0; i--) S.strokes.splice(op.items[i][0], 0, op.items[i][1]);
    else for (const [, s] of op.items) S.strokes.splice(S.strokes.indexOf(s), 1);
  }
  function step(from, to, back) { if (!from.length || cur) return; const op = from.pop(); apply(op, back); to.push(op); changed(); syncBar(); paint(); }
  const undo = () => step(S.undo, S.redo, true);
  const redo = () => step(S.redo, S.undo, false);

  // ── saving ──
  let timer = 0, sayTimer = 0;
  const say = (t) => { msg.textContent = t; clearTimeout(sayTimer); sayTimer = setTimeout(() => (msg.textContent = ""), 3000); };
  function changed() { S.dirty = true; clearTimeout(timer); timer = setTimeout(flush, 1500); }
  function flush() {
    clearTimeout(timer);
    if (cur) { timer = setTimeout(flush, 500); return true; } // never stall the pen
    if (!S.dirty) return true;
    const text = serializeInk({ paper: S.paper, strokes: S.strokes });
    if (text == null || onSave(text, S.strokes.length) === false) { say(TEXT.notSaved); return false; }
    S.dirty = false;
    return true;
  }
  const hidden = () => { if (document.visibilityState === "hidden") { commit(); flush(); } };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", hidden);

  // ── pointers: the pen draws, fingers move the page ──
  const touches = new Map(); // pointerId -> {x, y, sx, sy}
  let gesture = null;        // { t, most, moved, view0, dead }
  let penAt = -1e9, penDown = false, fling = 0, vel = { x: 0, y: 0, t: 0 };
  const stopFling = () => { cancelAnimationFrame(fling); fling = 0; };
  const local = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const centre = () => {
    const p = [...touches.values()];
    const x = p.reduce((s, q) => s + q.x, 0) / p.length, y = p.reduce((s, q) => s + q.y, 0) / p.length;
    return { x, y, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
  };
  const cap = (e) => { try { stage.setPointerCapture(e.pointerId); } catch { /* synthetic or finished pointer */ } };

  stage.addEventListener("pointerdown", (e) => {
    stopFling();
    const now = performance.now();
    if (e.pointerType === "touch") {
      if (penDown || now - penAt < 300) return; // the palm, while writing
      if (S.finger && !touches.size && !cur) { cap(e); touches.set(e.pointerId, { ...local(e), palm: false }); gesture = { t: now, most: 1, moved: false, view0: { ...S.view }, dead: false, draw: e.pointerId }; begin(e); return; }
      cap(e);
      const p = local(e);
      touches.set(e.pointerId, { ...p, sx: p.x, sy: p.y });
      if (!gesture) gesture = { t: now, most: 0, moved: false, view0: { ...S.view }, dead: false };
      gesture.most = Math.max(gesture.most, touches.size);
      if (gesture.draw != null) { // a second finger: this was a pinch, not a line
        if (now - gesture.t < 400) abort(); else commit();
        gesture.draw = null;
      }
      for (const q of touches.values()) { q.sx = q.x; q.sy = q.y; }
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    if (e.pointerType === "pen") {
      penDown = true; penAt = now;
      // whatever the hand did just before the pen landed was the palm: undo its scrolling
      if (gesture) {
        if (gesture.draw != null) abort();
        else if (now - gesture.t < 600) { S.view = { ...gesture.view0 }; paint(); }
        gesture = null; touches.clear();
      }
    }
    if (cur) commit();
    cap(e);
    begin(e);
  });
  stage.addEventListener("pointermove", (e) => {
    if (e.pointerType === "pen") penAt = performance.now(); // also while hovering
    if (cur && e.pointerId === cur.id) { e.preventDefault(); move(e); return; }
    const q = touches.get(e.pointerId);
    if (!q || !gesture) return;
    const before = centre();
    Object.assign(q, local(e));
    if (!gesture.moved) {
      if (Math.hypot(q.x - q.sx, q.y - q.sy) < 9) return;
      gesture.moved = true; vel = { x: 0, y: 0, t: performance.now() };
      return;
    }
    const after = centre(), v = S.view;
    if (before.d && after.d) {
      const k = Math.min(maxK(), Math.max(minK(), v.k * (after.d / before.d))), z = k / v.k;
      v.x = after.x - (before.x - v.x) * z; v.y = after.y - (before.y - v.y) * z; v.k = k;
    } else { v.x += after.x - before.x; v.y += after.y - before.y; }
    const now = performance.now(), dt = Math.max(8, now - vel.t);
    vel = { x: (after.x - before.x) / dt, y: (after.y - before.y) / dt, t: now };
    clampView(); invalidate(true);
  });
  function end(e) {
    if (e.pointerType === "pen") { penAt = performance.now(); penDown = false; }
    if (cur && e.pointerId === cur.id) {
      if (e.type === "pointerup" && cur.type === "draw") cur.ahead = [];
      commit();
    }
    if (!touches.delete(e.pointerId) || !gesture) return;
    for (const q of touches.values()) { q.sx = q.x; q.sy = q.y; }
    if (touches.size) return;
    const g = gesture;
    gesture = null;
    if (g.draw != null) return;
    if (!g.moved && e.type === "pointerup" && performance.now() - g.t < 350 && performance.now() - penAt > 300) {
      if (g.most === 2) undo(); else if (g.most === 3) redo();
    } else if (g.moved && g.most === 1 && performance.now() - vel.t < 80) glide();
  }
  function glide() {
    let { x, y } = vel, last = performance.now();
    const tick = (now) => {
      const dt = Math.min(40, now - last); last = now;
      const bx = S.view.x, by = S.view.y;
      S.view.x += x * dt; S.view.y += y * dt;
      clampView();
      x *= 0.996 ** dt; y *= 0.996 ** dt;
      paint();
      if ((Math.hypot(x, y) > 0.03) && (S.view.x !== bx || S.view.y !== by) && stage.isConnected) fling = requestAnimationFrame(tick);
    };
    fling = requestAnimationFrame(tick);
  }
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
  stage.addEventListener("wheel", (e) => {
    e.preventDefault(); stopFling();
    const v = S.view;
    if (e.ctrlKey || e.metaKey) {
      const p = local(e), k = Math.min(maxK(), Math.max(minK(), v.k * Math.exp(-e.deltaY * 0.01))), z = k / v.k;
      v.x = p.x - (p.x - v.x) * z; v.y = p.y - (p.y - v.y) * z; v.k = k;
    } else { v.x -= e.deltaX; v.y -= e.deltaY; }
    invalidate(true);
  }, { passive: false });
  // iOS Safari: no scrolling, rubber band, magnifier, selection or callout while the pen is on the page.
  for (const type of ["touchstart", "touchmove", "touchend", "contextmenu", "selectstart", "gesturestart", "dblclick"]) o.el.addEventListener(type, (e) => {
    if (type.startsWith("touch") && !stage.contains(e.target)) return; // buttons still need their taps
    e.preventDefault();
  }, { passive: false });

  // ── toolbar, keyboard ──
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.tool) S.tool = d.tool;
    else if (d.c != null) style().c = Number(d.c);
    else if (d.wi != null) style().w = widthSet()[Number(d.wi)];
    else if (d.paper) { S.paper = d.paper; changed(); paint(); }
    else if (d.act === "undo") undo();
    else if (d.act === "redo") redo();
    else if (d.act === "finger") { S.finger = !S.finger; store(FINGER_KEY, S.finger); }
    store(STYLE_KEY, { pen: S.pen, marker: S.marker });
    syncBar();
  });
  o.el.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k === "y") { e.preventDefault(); redo(); }
    else if (mod && k === "s") { e.preventDefault(); flush(); }
    else if (!mod && (k === "p" || k === "h" || k === "e")) { S.tool = { p: "pen", h: "marker", e: "eraser" }[k]; syncBar(); }
    e.stopPropagation();
    if (e.key === "Escape") o.close();
  });
  o.beforeClose = () => { commit(); flush(); return true; };
  const observer = new ResizeObserver(resize);
  o.onDismiss = () => {
    stopFling(); observer.disconnect(); clearTimeout(timer);
    document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", hidden);
  };
  done.addEventListener("click", () => o.close());

  observer.observe(stage);
  syncBar(); resize();
  stage.focus({ preventScroll: true });
  o.api = { state: S, undo, redo, flush };
  return o;
}
