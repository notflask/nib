import { reveal } from "../smooth-scroll.js";
// Presentations (extension): turn the current note into full-screen slides.
// Slides are split at `---` lines (else at H1/H2 headings) and rendered with the app's own Markdown renderer.
import { icon } from "../icons.js";
import { i18nObject, f, tx, txn } from "../i18n.js";

export const TEXT = i18nObject("present", {
  command: "Present note",
  button: "Present note",
  overview: "Overview",
  close: "Exit presentation",
  slideOf: (n, total) => `${n} / ${total}`,
  jump: (s) => `Go to ${s}`,
  fullscreen: "Full screen (F)",
  print: "Print or save as PDF (P)",
  empty: "This note has nothing to present yet.",
  keys: "← → move · O overview · F full screen · P print · Esc exit",
  slide: (n) => `Slide ${n}`,
});

// ── Pure helpers (tested in the selftest) ────────────────────────────────────
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Split Markdown into slides. Returns { slides: string[], layout: string|null }. */
export function splitSlides(md) {
  let text = String(md ?? "").replace(/\r\n?/g, "\n");
  let layout = null;
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    layout = /^layout:\s*(.+)$/m.exec(fm[1])?.[1]?.trim() || null;
    text = text.slice(fm[0].length);
  }
  const com = /<!--\s*layout:\s*([^>]*?)\s*-->\n?/.exec(text);
  if (com) { layout = com[1] || layout; text = text.replace(com[0], ""); }
  const lines = text.split("\n");
  const marks = { rule: [], head: [] };
  let fence = null;
  lines.forEach((l, i) => {
    const f = FENCE.exec(l);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^\s*$/.test(l.slice(f[0].length))) fence = null; return; }
    if (f) { fence = f[1]; return; }
    if (/^ {0,3}-{3,}\s*$/.test(l)) marks.rule.push(i);
    else if (/^#{1,2}\s/.test(l)) marks.head.push(i);
  });
  const cuts = marks.rule.length ? marks.rule : marks.head;
  const bounds = [];
  let from = 0;
  for (const c of cuts) {
    if (marks.rule.length) { bounds.push([from, c]); from = c + 1; }
    else { if (c > from) bounds.push([from, c]); from = c; }
  }
  bounds.push([from, lines.length]);
  const slides = bounds.map(([a, b]) => lines.slice(a, b).join("\n").trim()).filter(Boolean);
  return { slides: slides.length ? slides : [""], layout };
}

/** Slide position logic: clamps, digit buffer for "12 Enter". */
export function createNav(count) {
  let i = 0, digits = "";
  const clamp = (n) => Math.max(0, Math.min(count - 1, n));
  return {
    get index() { return i; },
    get digits() { return digits; },
    go: (n) => (i = clamp(n)),
    next: () => (i = clamp(i + 1)),
    prev: () => (i = clamp(i - 1)),
    first: () => (i = 0),
    last: () => (i = count - 1),
    digit(d) { digits = (digits + d).slice(0, 4); return digits; },
    commit() { if (digits) { i = clamp(Number(digits) - 1); digits = ""; } return i; },
    clearDigits() { digits = ""; },
  };
}

// ── Extension ────────────────────────────────────────────────────────────────
export function activate(api) {
  const run = () => { if (api.note.id() != null) openPresentation(api, api.note.body()); };
  api.registerCommand({ id: "present", title: TEXT.command, icon: "window", when: () => api.note.id() != null, run });
  api.registerToolbarButton({ id: "present", title: TEXT.button, icon: "window", when: () => api.note.id() != null, run });
}

const W = 1280, H = 720;

export function openPresentation(api, md, { startAt = 0 } = {}) {
  const { slides, layout } = splitSlides(md);
  const nav = createNav(slides.length);
  nav.go(startAt);
  const o = api.createOverlay({ title: TEXT.command, className: "pr-overlay", label: TEXT.command });
  o.sticky = true;
  const root = o.body;
  root.classList.add("pr-root");
  const cfg = api.config();
  root.dataset.size = cfg.size; root.dataset.transition = cfg.transition;
  root.classList.toggle("no-progress", !cfg.progress); root.classList.toggle("no-count", !cfg.count);
  if (cfg.center) root.dataset.layout = "center";
  if (layout) root.dataset.layout = layout.toLowerCase().replace(/[^a-z0-9-]/g, "");
  root.innerHTML = `<div class="pr-stage"><div class="pr-slides"></div></div>
    <div class="pr-bar" role="toolbar"><span class="pr-count" aria-live="polite"></span><span class="pr-jump"></span><span class="pr-gap"></span>
      <button type="button" class="pr-btn" data-pr="overview" title="${TEXT.overview} (O)" aria-label="${TEXT.overview}">${icon("split", 15)}</button>
      <button type="button" class="pr-btn" data-pr="fullscreen" title="${TEXT.fullscreen}" aria-label="${TEXT.fullscreen}">${icon("focusIn", 15)}</button>
      <button type="button" class="pr-btn" data-pr="print" title="${TEXT.print}" aria-label="${TEXT.print}">${icon("download", 15)}</button>
      <button type="button" class="pr-btn" data-pr="close" title="${TEXT.close} (Esc)" aria-label="${TEXT.close}">${icon("close", 15)}</button></div>
    <div class="pr-progress"><i></i></div><div class="pr-grid" hidden></div>`;
  const stage = root.querySelector(".pr-stage"), holder = root.querySelector(".pr-slides"), count = root.querySelector(".pr-count");
  const bar = root.querySelector(".pr-progress i"), grid = root.querySelector(".pr-grid"), jump = root.querySelector(".pr-jump");
  const cache = new Map();   // index -> slide element (rendered lazily; neighbours prefetched)
  let scale = 1, wasFull = false, dir = 1;

  function build(i, host = null) {
    const el = host || document.createElement("section");
    el.className = "pr-slide preview";
    el.setAttribute("aria-label", TEXT.slide(i + 1));
    el.innerHTML = "";
    const inner = document.createElement("div");
    inner.className = "pr-content";
    el.append(inner);
    const r = api.renderMarkdown(inner, slides[i]);
    Promise.resolve(r?.set(slides[i])).then(() => fit(el, inner)).catch(() => {});
    return el;
  }
  /** Shrink the content until it fits the slide (never below 55 %). */
  function fit(el, inner) {
    let s = 1;
    el.style.setProperty("--pr-fit", "1");
    while (inner.scrollHeight > el.clientHeight - 2 && s > 0.55) { s = Math.round((s - 0.05) * 100) / 100; el.style.setProperty("--pr-fit", String(s)); }
  }
  // Live plots dispose themselves when their slide sits detached, so slides holding one are built on show, never prefetched.
  const live = (i) => /^\s*(`{3,}|~{3,})\s*plot\b/m.test(slides[i] || "");
  const slideEl = (i) => {
    let el = cache.get(i);
    if (el && live(i) && !el.isConnected) el = null;
    if (!el) { el = build(i); cache.set(i, el); }
    return el;
  };

  function layoutScale() {
    const r = stage.getBoundingClientRect();
    scale = Math.max(0.1, Math.min(r.width / W, r.height / H));
    holder.style.setProperty("--pr-scale", String(scale));
  }

  function show(i, animate = true) {
    const prev = holder.firstElementChild;
    const el = slideEl(i);
    el.dataset.dir = dir > 0 ? "next" : "prev";
    if (prev !== el) {
      holder.replaceChildren(el);
      if (animate && !reduced() && cfg.transition !== "none") { el.classList.remove("enter"); void el.offsetWidth; el.classList.add("enter"); }
    }
    for (const n of [i - 1, i + 1]) if (n >= 0 && n < slides.length && !live(n)) slideEl(n); // prefetch
    for (const k of [...cache.keys()]) if (Math.abs(k - i) > 3) cache.delete(k);
    count.textContent = TEXT.slideOf(i + 1, slides.length);
    bar.style.width = `${slides.length > 1 ? (i / (slides.length - 1)) * 100 : 100}%`;
    jump.textContent = nav.digits ? TEXT.jump(nav.digits) : "";
    root.dataset.index = String(i);
    if (!holder.firstElementChild.querySelector(".pr-content *") && !slides[i]) holder.firstElementChild.firstElementChild.textContent = TEXT.empty;
  }
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
  const go = (fn) => { const before = nav.index; fn(); dir = nav.index >= before ? 1 : -1; if (nav.index !== before) show(nav.index); };

  // ── overview: thumbnails render only when scrolled into view ──
  function openGrid() {
    grid.hidden = false; stage.hidden = true;
    grid.replaceChildren();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { const t = e.target; io.unobserve(t); const i = Number(t.dataset.i); const s = document.createElement("section"); build(i, s); s.classList.add("pr-thumb-slide"); t.firstElementChild.replaceChildren(s); }
    }, { root: grid, rootMargin: "200px" });
    slides.forEach((_, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "pr-thumb" + (i === nav.index ? " is-current" : ""); b.dataset.i = i;
      b.setAttribute("aria-label", TEXT.slide(i + 1));
      b.innerHTML = `<span class="pr-thumb-frame"></span><span class="pr-thumb-n">${i + 1}</span>`;
      b.addEventListener("click", () => { nav.go(i); closeGrid(); });
      grid.append(b); io.observe(b);
    });
    reveal(grid.querySelector(".is-current"), "center");
    grid.querySelector(".is-current")?.focus();
    grid._io = io;
  }
  function closeGrid() { grid._io?.disconnect(); grid.hidden = true; stage.hidden = false; layoutScale(); show(nav.index, false); root.focus(); }

  // ── full screen & print ──
  async function setFull(on) {
    try { const { getCurrentWindow } = await import("@tauri-apps/api/window"); const w = getCurrentWindow(); if (on === undefined) on = !(await w.isFullscreen()); await w.setFullscreen(on); return; } catch { /* fall back to the DOM API */ }
    if (on === undefined) on = !document.fullscreenElement;
    try { if (on) await o.scrim.requestFullscreen(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* not allowed */ }
  }
  async function print() {
    const host = document.createElement("div");
    host.className = "pr-print";
    document.body.append(host);
    const renders = slides.map((_, i) => { const s = document.createElement("section"); host.append(s); return new Promise((res) => { build(i, s); setTimeout(res, 0); }); });
    await Promise.all(renders);
    await new Promise((r) => setTimeout(r, 400));
    const done = () => { host.remove(); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
    setTimeout(done, 60000);
  }

  // ── input ──
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (!grid.hidden) { if (k === "Escape" || k.toLowerCase() === "o") { e.preventDefault(); e.stopPropagation(); closeGrid(); } return; }
    if (/^[0-9]$/.test(k)) { e.preventDefault(); nav.digit(k); show(nav.index, false); return; }
    if (k === "Enter" && nav.digits) { e.preventDefault(); go(() => nav.commit()); return; }
    let used = true;
    if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || k === " " || k === "Enter") go(() => (e.shiftKey && k === " " ? nav.prev() : nav.next()));
    else if (k === "ArrowLeft" || k === "ArrowUp" || k === "PageUp" || k === "Backspace") go(() => nav.prev());
    else if (k === "Home") go(() => nav.first());
    else if (k === "End") go(() => nav.last());
    else if (k.toLowerCase() === "o") openGrid();
    else if (k.toLowerCase() === "f") setFull();
    else if (k.toLowerCase() === "p") print();
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  };
  o.keepEsc = () => nav.digits !== "" || !grid.hidden;
  o.el.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && nav.digits) { nav.clearDigits(); show(nav.index, false); e.stopPropagation(); return; }
    onKey(e);
  });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pr]");
    if (b) { const a = b.dataset.pr; if (a === "close") o.close(); else if (a === "overview") (grid.hidden ? openGrid() : closeGrid()); else if (a === "fullscreen") setFull(); else if (a === "print") print(); return; }
    if (e.target.closest("a")) return;
    if (e.target.closest(".pr-stage")) { const r = stage.getBoundingClientRect(); go(() => (e.clientX < r.left + r.width * 0.25 ? nav.prev() : nav.next())); }
  });
  root.tabIndex = -1;
  const ro = new ResizeObserver(() => layoutScale());
  ro.observe(stage);
  o.onClose = () => { ro.disconnect(); grid._io?.disconnect(); cache.clear(); setFull(false); };
  layoutScale();
  show(nav.index, false);
  root.focus();
  o.api = { nav, slides, show, go, openGrid, closeGrid };
  return o;
}

// ── Selftest ─────────────────────────────────────────────────────────────────
export function selftestPresent(check) {
  const a = splitSlides("# One\ntext\n\n---\n\n## Two\n\n```\n---\n# not a heading\n```\n\n---\nThree");
  check("present splits at --- and ignores fenced rules", a.slides.length === 3 && a.slides[1].includes("# not a heading") && a.slides[2] === "Three");
  const b = splitSlides("intro\n\n# A\nx\n\n## B\ny\n\n```\n# code\n```\n\n### C\nz");
  check("present splits at H1/H2 when there is no ---", b.slides.length === 3 && b.slides[0] === "intro" && b.slides[1].startsWith("# A") && b.slides[2].includes("### C") && b.slides[2].includes("# code"));
  const c = splitSlides("---\nlayout: wide\ntitle: x\n---\n<!-- layout: center -->\n# Solo");
  check("present reads layout and front matter", c.slides.length === 1 && c.slides[0] === "# Solo" && c.layout === "center");
  check("present empty note gives one empty slide", splitSlides("").slides.length === 1 && splitSlides("\n\n").slides[0] === "");
  const n = createNav(5);
  n.next(); n.next(); n.prev(); const at = n.index; n.last(); n.next(); const end = n.index; n.first(); n.prev();
  check("present navigation clamps", at === 1 && end === 4 && n.index === 0);
  n.digit("1"); n.digit("2"); const j = n.commit(); n.digit("2"); n.commit();
  check("present number + Enter jumps (clamped)", j === 4 && n.index === 1 && n.digits === "");
  const big = Array.from({ length: 300 }, (_, i) => `## S${i}\ntext`).join("\n");
  const t0 = performance.now(); const r = splitSlides(big);
  check(`present splits 300 slides fast (${Math.round(performance.now() - t0)}ms)`, r.slides.length === 300 && performance.now() - t0 < 100);
}
