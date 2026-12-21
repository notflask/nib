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

const directive = /^<!--\s*((?:size|theme|layout|transition|numbers):[^\n]*?)\s*-->\s*/;
const allowed = {
  size: /^(auto|small|medium|large|[1-9]\d?%|100%)$/,
  theme: /^(auto|light|dark)$/,
  layout: /^(top|center)$/,
  transition: /^(none|fade|slide|zoom)$/,
  numbers: /^(true|false)$/,
};
function options(lines) {
  const values = {};
  for (const line of lines) {
    const pair = /^\s*(\w+):\s*["']?([\w%]+)["']?\s*(?:#.*)?$/.exec(line);
    if (!pair) continue;
    const [, key, value] = pair;
    if (Object.hasOwn(allowed, key) && allowed[key].test(value))
      values[key] = key === "numbers" ? value === "true" : value;
  }
  return values;
}

export function splitSlides(md) {
  let text = String(md ?? "").replace(/\r\n?/g, "\n");
  const fm = text.startsWith("---\n") && /^---\n([\s\S]*?)^---(?:\n|$)/m.exec(text);
  let defaults = {};
  if (fm?.index === 0) {
    const block = /^present:[ \t]*(?:#.*)?\n((?:[ \t].*\n|\n)*)/m.exec(fm[1]);
    defaults = { ...options(fm[1].split("\n").filter(l => l.startsWith("layout:"))),
      ...options(block?.[1].split("\n") ?? []) };
    text = text.slice(fm[0].length);
  }
  // The vault strips file metadata before handing the body to the editor.
  const header = /^\s*<!--\s*present:\s*([\s\S]*?)-->\s*/.exec(text);
  if (header) {
    defaults = { ...defaults, ...options(header[1].split(/[;\n]/)) };
    text = text.slice(header[0].length);
  }
  const lines = text.split("\n");
  const marks = { rule: [], head: [] };
  let fence = null;
  lines.forEach((l, i) => {
    const f = FENCE.exec(l);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^\s*$/.test(l.slice(f[0].length))) fence = null; return; }
    if (f) { fence = f[1]; return; }
    if (/^ {0,3}-{3,}\s*$/.test(l)) marks.rule.push(i);
    else if (/^#{1,2}\s/.test(l)) {
      let j = i - 1;
      while (j >= 0 && !lines[j].trim()) j--;
      marks.head.push(j >= 0 && directive.test(lines[j].trim()) ? j : i);
    }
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
  if (!slides.length) slides.push("");
  const overrides = slides.map((slide, i) => {
    const match = directive.exec(slide);
    if (!match) return {};
    slides[i] = slide.slice(match[0].length);
    return options(match[1].split(";"));
  });
  return { slides, defaults, overrides, layout: overrides[0].layout ?? defaults.layout ?? null };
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

// The slide canvas follows the window's shape, so a tall window gets tall slides (text reflows) instead of
// a letterboxed 16:9 strip. The short side is always 720; 16:9 is the familiar 1280×720.
export function canvasSize(width, height) {
  const a = width > 0 && height > 0 ? Math.max(.4, Math.min(2.4, width / height)) : 16 / 9;
  return a >= 1 ? [Math.round(720 * a), 720] : [720, Math.round(720 / a)];
}

// The main window's usual minimum is too large for a narrow or short presentation window.
async function windowMinimum(presenting) {
  try {
    const api = await import("@tauri-apps/api/window");
    if (!api.LogicalSize) return; // web: the browser sizes the window
    const w = api.getCurrentWindow();
    if (presenting) return await w.setMinSize(new api.LogicalSize(320, 320));
    const size = (await w.innerSize()).toLogical(await w.scaleFactor());
    await w.setMinSize(new api.LogicalSize(900, 560));
    if (size.width < 900 || size.height < 560) await w.setSize(new api.LogicalSize(Math.max(900, size.width), Math.max(560, size.height)));
  } catch { /* the window keeps its size */ }
}

export function openPresentation(api, md, { startAt = 0 } = {}) {
  const { slides, defaults, overrides } = splitSlides(md);
  const nav = createNav(slides.length);
  nav.go(startAt);
  const o = api.createOverlay({ title: TEXT.command, className: "pr-overlay", label: TEXT.command });
  o.sticky = true;
  const root = o.body;
  root.classList.add("pr-root");
  const cfg = api.config();
  const settings = overrides.map(local => ({
    layout: cfg.center ? "center" : "top", numbers: cfg.count, theme: cfg.theme ?? "auto",
    size: cfg.size, transition: cfg.transition, ...defaults, ...local,
  }));
  root.classList.toggle("no-progress", !cfg.progress);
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
  let scale = 1, wasFull = false, dir = 1, W = 1280, H = 720;

  const warm = document.createElement("div");
  warm.className = "pr-warm";
  warm.inert = true;
  root.append(warm);
  const contentObserver = new ResizeObserver(entries => {
    for (const { target } of entries) fit(target.parentElement);
  });
  function release(el) {
    contentObserver.unobserve(el.firstElementChild);
    el.remove();
  }
  function build(i, host = null) {
    const el = host || document.createElement("section");
    el.className = "pr-slide preview";
    el.setAttribute("aria-label", TEXT.slide(i + 1));
    const { layout, theme, transition, size } = settings[i];
    Object.assign(el.dataset, { layout, theme, transition });
    const ratio = size?.endsWith("%") ? Math.max(.35, parseInt(size, 10) / 100)
      : ({ s: .84, small: .84, l: 1.2, large: 1.2 })[size] ?? 1;
    el.style.setProperty("--pr-size", String(ratio));
    if (!host) warm.append(el);
    const inner = document.createElement("div");
    inner.className = "pr-content";
    el.append(inner);
    const r = api.renderMarkdown(inner, slides[i]);
    contentObserver.observe(inner);
    el.ready = Promise.resolve(r?.set(slides[i])).then(() => fit(el), () => fit(el));
    return el;
  }
  // Measure untransformed geometry once. Search in memory so fitting never
  // forces repeated layout or changes the observed content's intrinsic size.
  function fit(el) {
    if (!el?.isConnected || !el.clientWidth) return;
    const inner = el.firstElementChild;
    const width = Math.max(inner.offsetWidth, inner.scrollWidth);
    const height = Math.max(inner.offsetHeight, inner.scrollHeight);
    const box = getComputedStyle(el);
    const roomW = el.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
    const roomH = el.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom);
    const fits = k => width * k <= roomW && height * k <= roomH;
    let lo = fits(1) ? 1 : fits(.35) ? .35 : 0, hi = 1;
    // Exceptionally dense pages may need less than 35% to avoid clipping.
    for (let j = 0; j < 20 && lo < hi; j++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid; else hi = mid;
    }
    const center = el.dataset.layout === "center";
    const x = center ? (roomW - width * lo) / 2 : 0;
    const y = center ? (roomH - height * lo) / 2 : 0;
    inner.style.transform = "translate(" + x + "px," + y + "px) scale(" + lo + ")";
    if (el.classList.contains("pr-thumb-slide"))
      el.style.transform = "scale(" + el.parentElement.clientWidth / el.offsetWidth + ")";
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
    if (!root.clientWidth) return;
    [W, H] = canvasSize(root.clientWidth, root.clientHeight - 3);
    root.style.setProperty("--pr-w", String(W));
    root.style.setProperty("--pr-h", String(H));
    root.classList.toggle("narrow", W < 1000);
    fit(holder.firstElementChild);
    grid.querySelectorAll(".pr-slide").forEach(fit);
    if (stage.hidden) return;
    scale = Math.min(stage.clientWidth / W, stage.clientHeight / H);
    holder.style.setProperty("--pr-scale", String(scale));
  }

  function show(i, animate = true) {
    const prev = holder.firstElementChild;
    const el = slideEl(i);
    el.dataset.dir = dir > 0 ? "next" : "prev";
    if (prev !== el) {
      if (prev) {
        if (live(Number(root.dataset.index))) { release(prev); cache.delete(Number(root.dataset.index)); }
        else warm.append(prev);
      }
      holder.replaceChildren(el);
      fit(el);
      el.classList.remove("enter");
      if (animate && !reduced() && settings[i].transition !== "none") { void el.offsetWidth; el.classList.add("enter"); }
    }
    for (const n of [i - 1, i + 1]) if (n >= 0 && n < slides.length && !live(n)) slideEl(n); // prefetch
    for (const k of [...cache.keys()]) if (Math.abs(k - i) > 3) { release(cache.get(k)); cache.delete(k); }
    root.classList.toggle("no-count", !settings[i].numbers);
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
  function closeGrid() { grid._io?.disconnect(); grid.querySelectorAll(".pr-slide").forEach(release); grid.replaceChildren(); grid.hidden = true; stage.hidden = false; layoutScale(); show(nav.index, false); root.focus(); }

  // ── full screen & print ──
  async function setFull(on) {
    try { const { getCurrentWindow } = await import("@tauri-apps/api/window"); const w = getCurrentWindow(); if (on === undefined) on = !(await w.isFullscreen()); await w.setFullscreen(on); return; } catch { /* fall back to the DOM API */ }
    if (on === undefined) on = !document.fullscreenElement;
    try { if (on) await o.scrim.requestFullscreen(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* not allowed */ }
  }
  async function print() {
    if (document.querySelector(".pr-print")) return;
    const host = document.createElement("div");
    host.className = "pr-print";
    document.body.append(host);
    const pages = slides.map((_, i) => {
      const page = document.createElement("section");
      host.append(page);
      return build(i, page);
    });
    await Promise.all(pages.map(page => page.ready));
    for (const img of host.querySelectorAll("img")) img.loading = "eager";
    await Promise.all([...host.querySelectorAll("img")].map(img => img.decode().catch(() => {})));
    await Promise.all([...host.querySelectorAll(".np-slot")].map(slot => slot.plotReady));
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    pages.forEach(fit);
    const done = () => { pages.forEach(release); host.remove(); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    setTimeout(done, 60000);
    window.print();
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
    if (e.target.closest("a, button, .np-root, .pv-mermaid")) return;
    if (e.target.closest(".pr-stage")) { const r = stage.getBoundingClientRect(); go(() => (e.clientX < r.left + r.width * 0.25 ? nav.prev() : nav.next())); }
  });
  root.tabIndex = -1;
  const ro = new ResizeObserver(() => layoutScale());
  ro.observe(stage);
  ro.observe(grid);
  o.onClose = () => { ro.disconnect(); contentObserver.disconnect(); grid._io?.disconnect(); cache.clear(); setFull(false).then(() => windowMinimum(false)); };
  windowMinimum(true);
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
  const settings = splitSlides("---\npresent:\n  size: 85%\n  numbers: false\n  theme: dark\n---\n# First\n<!-- size: large; layout: center -->\n## Second");
  check("present scopes settings to the note and slide", settings.defaults.size === "85%" &&
    settings.defaults.numbers === false && settings.defaults.theme === "dark" &&
    settings.slides[1] === "## Second" && settings.overrides[1].layout === "center" &&
    settings.overrides[1].size === "large" && !settings.overrides[0].size);
  const body = splitSlides("<!-- present: transition: zoom; theme: unknown -->\n# One\n---\n<!-- numbers: false -->\nTwo");
  check("present body defaults and validation", body.defaults.transition === "zoom" &&
    !body.defaults.theme && body.slides.length === 2 && body.overrides[1].numbers === false);
  check("present empty note gives one empty slide", splitSlides("").slides.length === 1 && splitSlides("\n\n").slides[0] === "");
  const sizes = [canvasSize(1920, 1080), canvasSize(900, 1600), canvasSize(800, 800), canvasSize(4000, 500), canvasSize(0, 0)].join(" ");
  check("present canvas follows the window shape", sizes === "1280,720 720,1280 720,720 1728,720 1280,720");
  const n = createNav(5);
  n.next(); n.next(); n.prev(); const at = n.index; n.last(); n.next(); const end = n.index; n.first(); n.prev();
  check("present navigation clamps", at === 1 && end === 4 && n.index === 0);
  n.digit("1"); n.digit("2"); const j = n.commit(); n.digit("2"); n.commit();
  check("present number + Enter jumps (clamped)", j === 4 && n.index === 1 && n.digits === "");
  const big = Array.from({ length: 300 }, (_, i) => `## S${i}\ntext`).join("\n");
  const t0 = performance.now(); const r = splitSlides(big);
  check(`present splits 300 slides fast (${Math.round(performance.now() - t0)}ms)`, r.slides.length === 300 && performance.now() - t0 < 100);
}
