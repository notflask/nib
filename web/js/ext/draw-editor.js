// Drawing editor: a lightweight SVG whiteboard in a glass overlay. Plain JS, no dependencies.
import { icon } from "../icons.js";
import { invoke } from "@tauri-apps/api/core";
import { FONT, LIMITS, PALETTE, WIDTHS, bounds, box, geometry, hit, picture, render, serializeScene, svgIsClean } from "./draw-model.js";
import { i18nObject, f, tx, txn } from "../i18n.js";
import { createCards } from "./draw-cards.js";
import { CARD, cardOf } from "./card-model.js";

export const TEXT = i18nObject("draw-editor", {
  title: "Drawing",
  cancel: "Cancel",
  discard: "Too large to save. Close again to discard the last changes.",
  toolV: "Select", toolR: "Rectangle", toolE: "Ellipse", toolD: "Diamond", toolL: "Line", toolA: "Arrow", toolP: "Pen", toolT: "Text", toolX: "Eraser", toolH: "Hand",
  colors: ["Ink", "Accent", "Blue", "Green", "Amber", "Violet"],
  width: f("Stroke {0}"),
  fill: "Fill",
  dash: "Dashed",
  rough: "Sketch",
  grid: "Snap to grid",
  undo: "Undo", redo: "Redo", front: "Bring to front", back: "Send to back", group: "Group", ungroup: "Ungroup",
  duplicate: "Duplicate", alignLeft: "Align left", alignTop: "Align top", delete: "Delete", fit: "Fit to content",
  svg: "SVG", png: "PNG", exportFailed: "Could not export the drawing",
  textPlaceholder: "Type text, Enter to place",
  hint: "Drag to draw · Shift-click adds to selection · ⌘/Ctrl + scroll zooms · scroll pans · Space drags the canvas",
  canvas: "Drawing canvas",
  tooLarge: "Over the size limits: simplify the drawing to save.",
  zoom: (k) => `${Math.round(k * 100)}%`,
  count: (n) => txn(n, "{n} selected", "{n} selected"),
  menu: "Menu", close: "Close", stroke: "Stroke", strokeWidth: "Stroke width", styles: "Style", layers: "Layers", actions: "Actions",
  zoomIn: "Zoom in", zoomOut: "Zoom out", zoomReset: "Reset zoom",
  exportAs: f("Export as {0}"),
});
const tools = () => ({ v: TEXT.toolV, r: TEXT.toolR, e: TEXT.toolE, d: TEXT.toolD, l: TEXT.toolL, a: TEXT.toolA, p: TEXT.toolP, t: TEXT.toolT, x: TEXT.toolX, h: TEXT.toolH });

const TOOL_ICON = { v: "pointer", r: "square", e: "circle", d: "diamond", l: "minus", a: "arrowRight", p: "pen", t: "type", x: "eraser", h: "hand" };
const NS = "http://www.w3.org/2000/svg";
const GRID = 16;

export function openDrawEditor(api, initial, onSave) {
  const o = api.createOverlay({ title: TEXT.title, wide: true, className: "nd-overlay", label: TEXT.title });
  o.sticky = true;
  const S = {
    els: initial.map((e) => ({ ...e, p: e.p.map((q) => [...q]) })),
    sel: new Set(), tool: "v",
    style: { c: 0, w: 2, fill: false, dash: false, rough: false },
    view: { x: 0, y: 0, k: 1 }, grid: !!api.config?.().grid, undo: [], redo: [], clip: null, dirty: false, armed: false, space: false,
  };
  let drag = null, textInput = null, lastPress = {};

  // ── layout: a full-screen whiteboard with floating islands, in the manner of Excalidraw ──
  const bar = document.createElement("div");           // top island: the tools
  bar.className = "nd-bar nd-island";
  const stage = document.createElement("div");
  stage.className = "nd-stage";
  const root = document.createElementNS(NS, "svg");
  root.setAttribute("class", "nd-canvas"); root.setAttribute("role", "application"); root.setAttribute("aria-label", TEXT.canvas); root.tabIndex = 0;
  const world = document.createElementNS(NS, "g");
  const scene = document.createElementNS(NS, "g");
  const ui = document.createElementNS(NS, "g");
  world.append(scene, ui); root.append(world); stage.append(root);
  const props = document.createElement("div");         // left island: style of the selection or of the next shape
  props.className = "nd-props nd-island";
  const corner = document.createElement("div");        // bottom-left: zoom, undo, redo
  corner.className = "nd-corner";
  const zoomBar = document.createElement("div");
  zoomBar.className = "nd-island nd-zoombar";
  const histBar = document.createElement("div");
  histBar.className = "nd-island nd-histbar";
  corner.append(zoomBar, histBar);
  const foot = document.createElement("div");
  foot.className = "nd-foot";
  foot.innerHTML = `<span class="nd-hint"></span><span class="nd-msg" role="status"></span>`;
  foot.querySelector(".nd-hint").textContent = TEXT.hint;
  const msg = foot.querySelector(".nd-msg");
  const topLeft = document.createElement("div");
  topLeft.className = "nd-topleft";
  const topRight = document.createElement("div");
  topRight.className = "nd-topright";
  o.body.classList.add("nd-whiteboard");
  o.body.append(stage, topLeft, bar, topRight, props, corner, foot);

  const btn = (cls, label, inner, extra = {}) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "nd-btn " + cls; b.title = label; b.setAttribute("aria-label", label); b.innerHTML = inner;
    Object.assign(b.dataset, extra);
    return b;
  };
  const art = (inner, size = 17) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  const G = {
    front: art('<path d="M9.5 9.5h9v9h-9z" fill="currentColor" fill-opacity=".28"/><path d="M6.5 14.5v-8h8"/>'),
    back: art('<path d="M5.5 5.5h9v9h-9z" fill="currentColor" fill-opacity=".28"/><path d="M9.5 18.5h9v-9"/>'),
    group: art('<path d="M4 8V5.5A1.5 1.5 0 015.5 4H8 M16 4h2.5A1.5 1.5 0 0120 5.5V8 M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16 M8 20H5.5A1.5 1.5 0 014 18.5V16"/><path d="M9 9h6v6H9z"/>'),
    ungroup: art('<path d="M5 5h6v6H5z M13 13h6v6h-6z"/>'),
    duplicate: art('<path d="M9 9h10v10H9z M5.5 15V5.5H15"/>'),
    alignLeft: art('<path d="M4.5 4v16 M8.5 8h11 M8.5 14h7"/>'),
    alignTop: art('<path d="M4 4.5h16 M8 8.5v11 M14 8.5v7"/>'),
    fill: art('<rect x="5.5" y="5.5" width="13" height="13" rx="2.5" fill="currentColor" fill-opacity=".4"/>'),
    outline: art('<rect x="5.5" y="5.5" width="13" height="13" rx="2.5"/>'),
    dash: art('<path d="M3.5 12h3 M10.5 12h3 M17.5 12h3"/>'),
    sketch: art('<path d="M3.5 14.5c1.7-5 3-5 4.6-1.5s3 3.5 4.7-.5 3-5 4.4-1 2 3 3.3 1"/>'),
    grid: art('<path d="M5 5h14v14H5z M5 12h14 M12 5v14"/>'),
    plus: art('<path d="M12 5.5v13 M5.5 12h13"/>'),
    minus: art('<path d="M5.5 12h13"/>'),
    palette: art('<path d="M12 3.5a8.5 8.5 0 100 17c1.2 0 1.8-.8 1.8-1.6 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-.9.7-1.6 1.6-1.6H17a3.5 3.5 0 003.5-3.5C20.5 6.7 16.8 3.5 12 3.5z"/><path d="M7.5 11.5h.01 M10 7.8h.01 M14.5 7.8h.01"/>', 18),
    menu: art('<path d="M4.5 7h15 M4.5 12h15 M4.5 17h15"/>', 20),
  };
  const sep = () => Object.assign(document.createElement("span"), { className: "nd-sep" });
  const group = (...items) => { const g = document.createElement("div"); g.className = "nd-group"; g.append(...items); return g; };
  const section = (title, ...items) => { const d = document.createElement("div"); d.className = "nd-section"; const h = document.createElement("span"); h.className = "nd-section-title"; h.textContent = title; const g = group(...items); d.append(h, g); return d; };

  // Excalidraw's order; each tool shows its key as a small index.
  const ORDER = ["h", "v", "r", "d", "e", "a", "l", "p", "t", "x"];
  const toolBtns = ORDER.map((k) => btn("tool", `${tools()[k]} (${k.toUpperCase()})`, icon(TOOL_ICON[k], 18) + `<sub>${k.toUpperCase()}</sub>`, { tool: k }));
  const colorBtns = PALETTE.map((p, i) => { const b = btn("color", TEXT.colors[i], "", { c: i }); b.style.setProperty("--sw", `var(--${p})`); return b; });
  const widthBtns = WIDTHS.map((w) => btn("width", TEXT.width(w), `<i style="height:${Math.max(1, w)}px"></i>`, { w }));
  const toggle = (key, label, inner) => btn("flag", label, inner, { flag: key });
  const flagBtns = [toggle("fill", TEXT.fill, G.fill), toggle("dash", TEXT.dash, G.dash), toggle("rough", TEXT.rough, G.sketch), toggle("grid", TEXT.grid, G.grid)];
  const act = (id, label, inner) => btn("act", label, inner, { act: id });
  const undoBtn = act("undo", TEXT.undo, icon("undo", 16));
  const redoBtn = act("redo", TEXT.redo, `<span style="display:inline-block;transform:scaleX(-1)">${icon("undo", 16)}</span>`);
  const arrange = [act("front", TEXT.front, G.front), act("back", TEXT.back, G.back), act("group", TEXT.group, G.group), act("ungroup", TEXT.ungroup, G.ungroup)];
  const edit = [act("duplicate", TEXT.duplicate, G.duplicate), act("alignLeft", TEXT.alignLeft, G.alignLeft), act("alignTop", TEXT.alignTop, G.alignTop), act("delete", TEXT.delete, icon("trash", 16))];
  const fitBtn = act("fit", TEXT.fit, icon("focusOut", 16));
  const actions = [undoBtn, redoBtn, ...arrange, ...edit, fitBtn];
  const toolBy = (keys) => group(...keys.map((k) => toolBtns[ORDER.indexOf(k)]));
  bar.append(toolBy(["h", "v"]), sep(), toolBy(["r", "d", "e", "a", "l"]), sep(), toolBy(["p", "t", "x"]), sep());
  props.append(section(TEXT.stroke, ...colorBtns), section(TEXT.strokeWidth, ...widthBtns), section(TEXT.styles, ...flagBtns), section(TEXT.layers, ...arrange), section(TEXT.actions, ...edit));
  const zoomOut = btn("zoom", TEXT.zoomOut, G.minus, { zoom: "out" });
  const zoomIn = btn("zoom", TEXT.zoomIn, G.plus, { zoom: "in" });
  const zoomEl = btn("zoom nd-zoom", TEXT.zoomReset, "100%", { zoom: "reset" });
  zoomBar.append(zoomOut, zoomEl, zoomIn, sep(), fitBtn);
  histBar.append(undoBtn, redoBtn);

  // Menu (top left): save, export, grid, close. Mirrors the menu of a whiteboard app.
  const menuBtn = btn("menu-btn", TEXT.menu, G.menu);
  menuBtn.setAttribute("aria-haspopup", "menu"); menuBtn.setAttribute("aria-expanded", "false");
  const menu = document.createElement("div");
  menu.className = "nd-menu nd-island"; menu.setAttribute("role", "menu"); menu.hidden = true;
  const item = (label, inner, extra = {}) => { const b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "menuitem"); b.className = "nd-menu-item"; b.innerHTML = `<span class="nd-menu-ic">${inner}</span><span>${label}</span>`; Object.assign(b.dataset, extra); return b; };
  const svgItem = item(TEXT.exportAs(TEXT.svg), icon("download", 16), { exp: "svg" });
  const pngItem = item(TEXT.exportAs(TEXT.png), icon("download", 16), { exp: "png" });
  const gridItem = item(TEXT.grid, G.grid, { menu: "grid" });
  const closeItem = item(TEXT.close, icon("close", 16), { menu: "close" });
  menu.append(svgItem, pngItem, gridItem, sep(), closeItem);
  topLeft.append(menuBtn, menu);
  const propsBtn = btn("props-btn", TEXT.styles, G.palette);
  topLeft.append(propsBtn);

  const closeBtn = btn("close-btn", TEXT.close, icon("close", 18));
  topRight.append(closeBtn);
  const cancel = closeBtn;
  const exp = [svgItem, pngItem];

  const cards = createCards({ api, stage, canvas: root, toScene: (e) => toScene(e), add: (text, at) => addCard(text, at), open: (id) => openCard(id), elements: () => S.els, redraw: () => { if (!drag) draw(); } });
  bar.append(cards.button);

  // ── helpers ──
  const nextId = () => S.els.reduce((m, e) => Math.max(m, e.id), 0) + 1;
  const clone = (e) => ({ ...e, p: e.p.map((q) => [...q]) });
  const byId = (id) => S.els.find((e) => e.id === id);
  const snapV = (v) => (S.grid ? Math.round(v / GRID) * GRID : v);
  const say = (t) => { msg.textContent = t || ""; };
  const picked = () => S.els.filter((e) => S.sel.has(e.id));
  let saveTimer = 0;
  const mark = () => { S.dirty = true; S.armed = false; say(""); clearTimeout(saveTimer); saveTimer = setTimeout(doSave, 700); };

  function snapshot() { S.undo.push(JSON.stringify(S.els)); if (S.undo.length > 100) S.undo.shift(); S.redo.length = 0; }
  function restore(json) { S.els = JSON.parse(json); S.sel = new Set([...S.sel].filter((id) => byId(id))); }
  function undo() { if (!S.undo.length) return; S.redo.push(JSON.stringify(S.els)); restore(S.undo.pop()); mark(); draw(); }
  function redo() { if (!S.redo.length) return; S.undo.push(JSON.stringify(S.els)); restore(S.redo.pop()); mark(); draw(); }

  const toScene = (e) => { const r = root.getBoundingClientRect(); return [(e.clientX - r.left - S.view.x) / S.view.k, (e.clientY - r.top - S.view.y) / S.view.k]; };
  const geo = () => geometry(S.els);
  function pick(pt) {
    const g = geo();
    for (let i = g.length - 1; i >= 0; i--) if (hit(g[i], pt, 6 / S.view.k)) return S.els[i];
    return null;
  }
  const inside = (s, [x, y]) => { const b = box(s.p); return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height; };
  function shapeAt(pt) { for (let i = S.els.length - 1; i >= 0; i--) { const s = S.els[i]; if ((s.k === "r" || s.k === "e" || s.k === "d") && inside(s, pt)) return s; } return null; }
  function selectWithGroup(e) { if (!e.g) return [e.id]; return S.els.filter((x) => x.g === e.g).map((x) => x.id); }

  // ── drawing ──
  function applyView() {
    world.setAttribute("transform", `translate(${S.view.x} ${S.view.y}) scale(${S.view.k})`);
    const s = GRID * S.view.k;
    root.style.backgroundSize = `${s}px ${s}px`;
    root.style.backgroundPosition = `${S.view.x}px ${S.view.y}px`;
    root.classList.toggle("grid", S.grid || S.view.k > 0.5);
    zoomEl.textContent = TEXT.zoom(S.view.k);
  }
  function draw() {
    scene.replaceChildren();
    const g = geo();
    for (const e of g) {
      if (cardOf(e)) { scene.append(cards.node(e, `var(--${PALETTE[e.c]})`)); continue; }
      const node = render(e, `var(--${PALETTE[e.c]})`);
      node.style.stroke = `var(--${PALETTE[e.c]})`; node.removeAttribute("stroke");
      if (node.getAttribute("fill") !== "none") { node.style.fill = `var(--${PALETTE[e.c]})`; node.removeAttribute("fill"); }
      for (const t of node.querySelectorAll("text")) { t.style.fill = `var(--${PALETTE[e.c]})`; t.removeAttribute("fill"); }
      node.dataset.id = e.id;
      scene.append(node);
    }
    drawUi(g);
    applyView();
    syncBar();
  }
  const el = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  function selBox(g) {
    const items = g.filter((e) => S.sel.has(e.id));
    if (!items.length) return null;
    const b = box(items.flatMap((e) => e.p));
    return b;
  }
  function drawUi(g) {
    ui.replaceChildren();
    const k = S.view.k;
    for (const e of g.filter((x) => S.sel.has(x.id))) {
      const b = box(e.p), pad = 3 / k;
      ui.append(el("rect", { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2, class: "nd-sel", "stroke-width": 1.2 / k, "stroke-dasharray": `${4 / k} ${3 / k}`, rx: 2 / k }));
    }
    const b = selBox(g);
    if (b && S.tool === "v" && picked().some((e) => e.k !== "t")) {
      const h = 5 / k;
      for (const [cx, cy, id] of [[b.x, b.y, "nw"], [b.x + b.width, b.y, "ne"], [b.x, b.y + b.height, "sw"], [b.x + b.width, b.y + b.height, "se"]]) {
        const r = el("rect", { x: cx - h, y: cy - h, width: h * 2, height: h * 2, class: "nd-handle", "stroke-width": 1.2 / k, rx: 2 / k });
        r.dataset.handle = id; ui.append(r);
      }
    }
    if (drag?.marquee) ui.append(el("rect", { x: drag.marquee.x, y: drag.marquee.y, width: drag.marquee.w, height: drag.marquee.h, class: "nd-marquee", "stroke-width": 1 / k }));
  }
  function syncBar() {
    for (const b of toolBtns) b.setAttribute("aria-pressed", String(b.dataset.tool === S.tool));
    const sel = picked(), first = sel[0];
    const cur = first ? { c: first.c, w: first.w, fill: !!first.fill, dash: !!first.dash, rough: !!first.rough } : S.style;
    for (const b of colorBtns) b.setAttribute("aria-pressed", String(Number(b.dataset.c) === cur.c));
    for (const b of widthBtns) b.setAttribute("aria-pressed", String(Number(b.dataset.w) === cur.w));
    for (const b of flagBtns) b.setAttribute("aria-pressed", String(b.dataset.flag === "grid" ? S.grid : cur[b.dataset.flag]));
    const none = !S.sel.size;
    for (const b of actions) {
      const a = b.dataset.act;
      b.disabled = (a === "undo" && !S.undo.length) || (a === "redo" && !S.redo.length) || (["front", "back", "duplicate", "alignLeft", "alignTop", "delete"].includes(a) && none)
        || (a === "group" && S.sel.size < 2) || (a === "ungroup" && !sel.some((e) => e.g));
    }
    root.dataset.tool = S.tool;
    // like Excalidraw: the style panel shows for a selection or a drawing tool, not for the hand, pointer or eraser alone
    o.body.classList.toggle("has-props", S.sel.size > 0 || !["h", "v", "x"].includes(S.tool));
    root.style.cursor = S.tool === "h" || S.space ? "grab" : S.tool === "v" ? "default" : S.tool === "t" ? "text" : "crosshair";
  }

  // ── commands on the scene ──
  function setSelection(ids) { S.sel = new Set(ids); draw(); }
  function mutate(fn) { snapshot(); fn(); mark(); draw(); }
  function removeIds(ids) {
    const set = new Set(ids), g = geo();
    S.els = S.els.filter((e) => !set.has(e.id)).map((e) => {
      if (e.k !== "a" || (!set.has(e.start) && !set.has(e.end))) return e;
      const n = clone(g.find((x) => x.id === e.id));
      if (set.has(e.start)) delete n.start; if (set.has(e.end)) delete n.end;
      return n;
    });
  }
  function translate(items, dx, dy) { for (const e of items) for (const q of e.p) { q[0] += dx; q[1] += dy; } }
  function styleSel(patch) {
    Object.assign(S.style, patch);
    if (S.sel.size) mutate(() => { for (const e of picked()) Object.assign(e, patch); }); else syncBar();
  }
  function copy() { S.clip = picked().map(clone); }
  function pasteItems(items, offset = GRID) {
    if (!items.length) return;
    mutate(() => {
      const map = new Map(), gmap = new Map();
      let id = nextId(), g = S.els.reduce((m, e) => Math.max(m, e.g || 0), 0) + 1;
      for (const e of items) map.set(e.id, id++);
      const added = items.map((e) => {
        const n = clone(e); n.id = map.get(e.id);
        if (e.g) { if (!gmap.has(e.g)) gmap.set(e.g, g++); n.g = gmap.get(e.g); }
        if (e.start) { if (map.has(e.start)) n.start = map.get(e.start); else delete n.start; }
        if (e.end) { if (map.has(e.end)) n.end = map.get(e.end); else delete n.end; }
        for (const q of n.p) { q[0] += offset; q[1] += offset; }
        return n;
      });
      S.els.push(...added);
      S.sel = new Set(added.map((e) => e.id));
    });
  }
  function doAct(a) {
    const sel = picked();
    if (a === "undo") undo();
    else if (a === "redo") redo();
    else if (a === "front") mutate(() => { S.els = [...S.els.filter((e) => !S.sel.has(e.id)), ...sel]; });
    else if (a === "back") mutate(() => { S.els = [...sel, ...S.els.filter((e) => !S.sel.has(e.id))]; });
    else if (a === "group") mutate(() => { const g = S.els.reduce((m, e) => Math.max(m, e.g || 0), 0) + 1; for (const e of sel) e.g = g; });
    else if (a === "ungroup") mutate(() => { for (const e of sel) delete e.g; });
    else if (a === "duplicate") pasteItems(sel.map(clone));
    else if (a === "alignLeft") mutate(() => { const x = Math.min(...sel.map((e) => box(e.p).x)); for (const e of sel) translate([e], x - box(e.p).x, 0); });
    else if (a === "alignTop") mutate(() => { const y = Math.min(...sel.map((e) => box(e.p).y)); for (const e of sel) translate([e], 0, y - box(e.p).y); });
    else if (a === "delete") { if (sel.length) mutate(() => { removeIds(sel.map((e) => e.id)); S.sel.clear(); }); }
    else if (a === "fit") fit();
  }
  const centre = () => { const r = root.getBoundingClientRect(); return [(r.width / 2 - S.view.x) / S.view.k, (r.height / 2 - S.view.y) / S.view.k]; };
  /** A card for a note, its middle at `at` (or a step further each time when the middle is taken). */
  function addCard(text, at) {
    let [x, y] = at || centre();
    x -= CARD.width / 2; y -= CARD.height / 2;
    while (!at && S.els.some((e) => Math.abs(e.p[0][0] - x) < 4 && Math.abs(e.p[0][1] - y) < 4)) { x += GRID; y += GRID; }
    if (S.els.length >= LIMITS.elements) { say(TEXT.tooLarge); return; }
    mutate(() => {
      const card = { id: nextId(), k: "r", p: [[snapV(x), snapV(y)], [snapV(x) + CARD.width, snapV(y) + CARD.height]], c: S.style.c, w: 1, text };
      S.els.push(card); S.sel = new Set([card.id]); S.tool = "v";
    });
  }
  async function openCard(id) {
    if (!doSave()) return;
    o.close();
    await api.openNote(id);
  }
  function fit() {
    const r = root.getBoundingClientRect(), b = bounds(geo(), 40);
    const k = Math.min(2, Math.max(0.1, Math.min(r.width / b[2], r.height / b[3])));
    S.view = { k, x: (r.width - b[2] * k) / 2 - b[0] * k, y: (r.height - b[3] * k) / 2 - b[1] * k };
    draw();
  }
  function zoomAt(cx, cy, factor) {
    const k = Math.min(8, Math.max(0.1, S.view.k * factor)), f = k / S.view.k;
    S.view = { k, x: cx - (cx - S.view.x) * f, y: cy - (cy - S.view.y) * f };
    applyView(); syncBar();
  }

  // ── text ──
  function measure(text) {
    const c = measure.c || (measure.c = document.createElement("canvas").getContext("2d"));
    c.font = `${FONT}px sans-serif`;
    return Math.ceil(c.measureText(text).width) + 2;
  }
  function editText(pt, existing) {
    textInput?.remove();
    const r = root.getBoundingClientRect();
    const input = document.createElement("input");
    input.className = "nd-text-input"; input.placeholder = TEXT.textPlaceholder; input.maxLength = LIMITS.text; input.spellcheck = false;
    input.value = existing?.text || "";
    input.style.left = r.left - stage.getBoundingClientRect().left + S.view.x + pt[0] * S.view.k + "px";
    input.style.top = r.top - stage.getBoundingClientRect().top + S.view.y + pt[1] * S.view.k + "px";
    input.style.fontSize = FONT * S.view.k + "px";
    stage.append(input); textInput = input; input.focus();
    let done = false;
    const finish = (ok) => {
      if (done) return; done = true;
      const v = input.value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, LIMITS.text);
      input.remove(); textInput = null; root.focus();
      if (!ok || !v) return;
      mutate(() => {
        if (existing) { const e = byId(existing.id); const w = measure(v); e.text = v; e.p = [[e.p[0][0], e.p[0][1]], [e.p[0][0] + w, e.p[0][1] + FONT * 1.2]]; }
        else {
          const w = measure(v), x = snapV(pt[0]), y = snapV(pt[1]);
          const e = { id: nextId(), k: "t", p: [[x, y], [x + w, y + FONT * 1.2]], c: S.style.c, w: 2, text: v };
          S.els.push(e); S.sel = new Set([e.id]); S.tool = "v";
        }
      });
    };
    input.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); finish(true); } else if (e.key === "Escape") { e.preventDefault(); finish(false); } });
    input.addEventListener("blur", () => finish(true));
  }

  // ── pointer ──
  const cap = (e) => { try { root.setPointerCapture(e.pointerId); } catch { /* synthetic or finished pointer */ } };
  root.addEventListener("pointerdown", (e) => {
    if (e.button === 1 || (e.button === 0 && (S.tool === "h" || S.space))) { drag = { type: "pan", x: e.clientX, y: e.clientY, v: { ...S.view } }; cap(e); return; }
    if (e.button !== 0) return;
    root.focus();
    const pt = toScene(e);
    cap(e);
    const tool = S.tool;
    if (tool === "v") {
      const h = e.target.closest?.("[data-handle]");
      if (h) { snapshot(); drag = { type: "resize", handle: h.dataset.handle, b: selBox(geo()), orig: picked().map(clone) }; return; }
      const e0 = pick(pt);
      // a second press on a card opens its note (the scene is redrawn between the two, so no dblclick event arrives)
      const twice = !!e0 && lastPress.id === e0.id && e.timeStamp - lastPress.at < 400 && !e.shiftKey;
      lastPress = { id: e0?.id, at: e.timeStamp };
      if (twice && cardOf(e0)) { drag = null; cards.open(e0); return; }
      if (e0) {
        if (e.shiftKey) { const ids = selectWithGroup(e0); const all = ids.every((i) => S.sel.has(i)); for (const i of ids) all ? S.sel.delete(i) : S.sel.add(i); }
        else if (!S.sel.has(e0.id)) S.sel = new Set(selectWithGroup(e0));
        snapshot(); drag = { type: "move", start: pt, moved: false, orig: picked().map(clone) }; draw(); return;
      }
      if (!e.shiftKey) S.sel.clear();
      drag = { type: "marquee", start: pt, marquee: { x: pt[0], y: pt[1], w: 0, h: 0 }, base: new Set(S.sel) }; draw(); return;
    }
    if (tool === "x") { snapshot(); drag = { type: "erase", n: 0 }; erase(pt); return; }
    if (tool === "t") { editText(pt); return; }
    const st = S.style, x = snapV(pt[0]), y = snapV(pt[1]);
    const el0 = { id: nextId(), k: tool, p: tool === "p" ? [[pt[0], pt[1]], [pt[0], pt[1]]] : [[x, y], [x, y]], c: st.c, w: st.w };
    if (st.dash) el0.dash = true; if (st.rough) el0.rough = true;
    if (st.fill && (tool === "r" || tool === "e" || tool === "d")) el0.fill = true;
    if (tool === "a") { const s = shapeAt(pt); if (s) el0.start = s.id; }
    snapshot(); S.els.push(el0); drag = { type: "create", el: el0, pts: tool === "p" ? 1 : 0 }; S.sel = new Set(); draw();
  });
  function erase(pt) {
    const hitEl = pick(pt);
    if (hitEl) { removeIds([hitEl.id]); S.sel.delete(hitEl.id); drag.n++; mark(); draw(); }
  }
  let frame = 0;
  function invalidate() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (root.isConnected) draw(); });
  }
  root.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (drag.type === "pan") { S.view = { ...drag.v, x: drag.v.x + e.clientX - drag.x, y: drag.v.y + e.clientY - drag.y }; applyView(); return; }
    const pt = toScene(e);
    if (drag.type === "erase") { erase(pt); return; }
    if (drag.type === "move") {
      let dx = pt[0] - drag.start[0], dy = pt[1] - drag.start[1];
      if (!drag.moved && Math.hypot(dx, dy) * S.view.k < 3) return;
      drag.moved = true;
      if (S.grid) { const b = box(drag.orig.flatMap((o) => o.p)); dx = snapV(b.x + dx) - b.x; dy = snapV(b.y + dy) - b.y; }
      for (const o of drag.orig) { const t = byId(o.id); t.p = o.p.map(([a, b]) => [a + dx, b + dy]); }
      invalidate(); return;
    }
    if (drag.type === "marquee") {
      const x = Math.min(pt[0], drag.start[0]), y = Math.min(pt[1], drag.start[1]);
      drag.marquee = { x, y, w: Math.abs(pt[0] - drag.start[0]), h: Math.abs(pt[1] - drag.start[1]) };
      const m = drag.marquee, g = geo();
      S.sel = new Set(drag.base);
      for (const el1 of g) { const b = box(el1.p); if (b.x >= m.x && b.y >= m.y && b.x + b.width <= m.x + m.w && b.y + b.height <= m.y + m.h) for (const id of selectWithGroup(el1)) S.sel.add(id); }
      invalidate(); return;
    }
    if (drag.type === "resize") {
      const b = drag.b, h = drag.handle;
      const ox = h.includes("w") ? b.x + b.width : b.x, oy = h.includes("n") ? b.y + b.height : b.y;
      const nx = snapV(pt[0]), ny = snapV(pt[1]);
      const sx = b.width ? (nx - ox) / ((h.includes("w") ? b.x : b.x + b.width) - ox) : 1, sy = b.height ? (ny - oy) / ((h.includes("n") ? b.y : b.y + b.height) - oy) : 1;
      for (const o of drag.orig) { if (o.k === "t") continue; const t = byId(o.id); t.p = o.p.map(([a, c]) => [ox + (a - ox) * sx, oy + (c - oy) * sy]); }
      invalidate(); return;
    }
    if (drag.type === "create") {
      const t = drag.el;
      if (t.k === "p") { const last = t.p.at(-1); if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) * S.view.k >= 2 && t.p.length < 2000) t.p.push([pt[0], pt[1]]); }
      else {
        let x = snapV(pt[0]), y = snapV(pt[1]);
        if (e.shiftKey && t.k !== "l" && t.k !== "a") { const d = Math.max(Math.abs(x - t.p[0][0]), Math.abs(y - t.p[0][1])); x = t.p[0][0] + Math.sign(x - t.p[0][0] || 1) * d; y = t.p[0][1] + Math.sign(y - t.p[0][1] || 1) * d; }
        t.p[1] = [x, y];
      }
      invalidate();
    }
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    try { root.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (d.type === "pan") return;
    if (d.type === "move") { if (!d.moved) S.undo.pop(); else mark(); draw(); return; }
    if (d.type === "resize") {
      for (const e1 of picked()) if (cardOf(e1)) { const b = box(e1.p); e1.p = [[b.x, b.y], [b.x + Math.max(CARD.minWidth, b.width), b.y + Math.max(CARD.minHeight, b.height)]]; }
      mark(); draw(); return;
    }
    if (d.type === "marquee") { drag = null; draw(); return; }
    if (d.type === "erase") { if (!d.n) S.undo.pop(); return; }
    if (d.type === "create") {
      const t = d.el, pt = toScene(e);
      const size = t.k === "p" ? 1 : Math.hypot(t.p[1][0] - t.p[0][0], t.p[1][1] - t.p[0][1]);
      if (size * S.view.k < 4 || (t.k === "p" && t.p.length < 2)) { S.els = S.els.filter((x) => x !== t); S.undo.pop(); draw(); return; }
      if (t.k === "a") { const s = shapeAt(pt); if (s && s.id !== t.start) t.end = s.id; }
      if (S.els.length > LIMITS.elements) { S.els = S.els.filter((x) => x !== t); S.undo.pop(); say(TEXT.tooLarge); draw(); return; }
      if (t.k !== "p") { S.sel = new Set([t.id]); S.tool = "v"; }
      mark(); draw();
    }
  };
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
  root.addEventListener("dblclick", (e) => { const t = pick(toScene(e)); if (t && cardOf(t)) return; if (t?.k === "t") editText([t.p[0][0], t.p[0][1]], t); else if (!t && S.tool === "v") editText(toScene(e)); });
  root.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = root.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.01));
    else { S.view = { ...S.view, x: S.view.x - e.deltaX, y: S.view.y - e.deltaY }; applyView(); }
  }, { passive: false });

  // ── toolbar ──
  const onToolbar = (e) => {
    const t = e.target.closest("button");
    if (!t || t.disabled) return;
    if (t.dataset.zoom) { const r = root.getBoundingClientRect(); if (t.dataset.zoom === "reset") { zoomAt(r.width / 2, r.height / 2, 1 / S.view.k); } else zoomAt(r.width / 2, r.height / 2, t.dataset.zoom === "in" ? 1.25 : 0.8); return; }
    if (t.dataset.tool) { S.tool = t.dataset.tool; if (S.tool !== "v") S.sel.clear(); draw(); }
    else if (t.dataset.c != null) styleSel({ c: Number(t.dataset.c) });
    else if (t.dataset.w != null) styleSel({ w: Number(t.dataset.w) });
    else if (t.dataset.flag) {
      const f = t.dataset.flag;
      if (f === "grid") { S.grid = !S.grid; draw(); } else styleSel({ [f]: !(picked()[0] ? !!picked()[0][f] : S.style[f]) });
    } else if (t.dataset.act) doAct(t.dataset.act);
  };
  for (const part of [bar, props, corner]) part.addEventListener("click", onToolbar);
  const setMenu = (open) => { menu.hidden = !open; menuBtn.setAttribute("aria-expanded", String(open)); if (open) svgItem.focus(); };
  menuBtn.addEventListener("click", () => setMenu(menu.hidden));
  propsBtn.addEventListener("click", () => { const on = !o.body.classList.contains("show-props"); o.body.classList.toggle("show-props", on); propsBtn.setAttribute("aria-pressed", String(on)); });
  menu.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    setMenu(false);
    if (b.dataset.exp) await exportAs(b.dataset.exp);
    else if (b.dataset.menu === "grid") { S.grid = !S.grid; draw(); }
    else if (b.dataset.menu === "close") o.close();
    root.focus();
  });
  const outside = (e) => { if (!menu.hidden && !topLeft.contains(e.target)) setMenu(false); };
  document.addEventListener("pointerdown", outside, true);
  const chained = o.onClose;
  o.onClose = () => { document.removeEventListener("pointerdown", outside, true); clearTimeout(saveTimer); cards.destroy(); chained?.(); };
  o.el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { e.preventDefault(); e.stopPropagation(); setMenu(false); menuBtn.focus(); } }, true);

  async function exportAs(kind) {
    try {
      if (!S.els.length) return;
      const svg = picture(S.els, { output: true });
      if (!svgIsClean(svg)) throw new Error("unsafe");
      let data = new XMLSerializer().serializeToString(svg);
      if (kind === "png") {
        const img = new Image();
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(data);
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext("2d").drawImage(img, 0, 0);
        data = c.toDataURL("image/png").split(",")[1];
      }
      await invoke("export_drawing", { kind, data });
    } catch { say(TEXT.exportFailed); }
  }

  // ── keyboard ──
  const TOOL_KEYS = new Set(Object.keys(tools()));
  o.keepEsc = () => !!textInput || cards.isOpen() || S.sel.size > 0 || !!drag || !menu.hidden;
  o.beforeClose = () => {
    if (doSave() || S.armed) return true; // only a drawing over the size limits can fail: the second Close discards it
    S.armed = true; say(TEXT.discard); return false;
  };
  o.el.addEventListener("keydown", (e) => {
    if (e.target.matches?.("input, select, textarea")) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (e.key === " ") { S.space = true; syncBar(); e.preventDefault(); return; }
    if (e.key === "Escape" && cards.isOpen()) { cards.toggle(false); return; }
    if (e.key === "Escape") { if (drag) { drag = null; } S.sel.clear(); draw(); return; }
    if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k === "y") { e.preventDefault(); redo(); }
    else if (mod && k === "c") { e.preventDefault(); copy(); }
    else if (mod && k === "v") { e.preventDefault(); if (S.clip) pasteItems(S.clip.map(clone)); }
    else if (mod && k === "d") { e.preventDefault(); doAct("duplicate"); }
    else if (mod && k === "a") { e.preventDefault(); setSelection(S.els.map((x) => x.id)); }
    else if (mod && k === "g") { e.preventDefault(); doAct(e.shiftKey ? "ungroup" : "group"); }
    else if (mod && k === "s") { e.preventDefault(); doSave(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); doAct("delete"); }
    else if (e.key === "]") doAct("front");
    else if (e.key === "[") doAct("back");
    else if (e.key.startsWith("Arrow") && S.sel.size) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1, dx = { ArrowLeft: -step, ArrowRight: step }[e.key] || 0, dy = { ArrowUp: -step, ArrowDown: step }[e.key] || 0;
      mutate(() => translate(picked(), dx, dy));
    } else if (!mod && !e.altKey && TOOL_KEYS.has(k)) { S.tool = k; if (k !== "v") S.sel.clear(); draw(); }
    else if (!mod && k === "g") { S.grid = !S.grid; draw(); }
    else if (!mod && k === "f") fit();
    else if (!mod && k === "n") { e.preventDefault(); cards.toggle(true); }
  });
  o.el.addEventListener("keyup", (e) => { if (e.key === " ") { S.space = false; syncBar(); } });

  /** Autosave: writes the scene into the note (through the editor, so note autosave and undo just work). */
  function doSave() {
    clearTimeout(saveTimer);
    if (!S.dirty) return true;
    const text = serializeScene(S.els);
    if (!text) { say(TEXT.tooLarge); return false; }
    S.dirty = false;
    onSave(text);
    return true;
  }
  cancel.addEventListener("click", () => o.close());

  // ── start ──
  requestAnimationFrame(() => { if (S.els.length) fit(); else { const r = root.getBoundingClientRect(); S.view = { k: 1, x: r.width / 2 - 200, y: r.height / 2 - 120 }; draw(); } root.focus(); });
  draw();
  o.api = { state: S, doAct, exportSvg: () => picture(S.els, { output: true }), save: doSave };
  return o;
}
