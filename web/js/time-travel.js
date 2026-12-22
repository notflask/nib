// Time travel: a slider over all versions of a note. The text morphs from version to version; passages can be put back
// one at a time, or the whole version. Versions are read when the slider reaches them and a few are kept.
import { icon } from "./icons.js";
import { i18nObject, f, txn, locale } from "./i18n.js";
import { lazyStyle } from "./lazy-style.js";
import { dayMarks, restorePassage, rows, versionCache } from "./time-model.js";
import { diffChange } from "./ext-host.js";

export const TEXT = i18nObject("time-travel", {
  title: "History", close: "Close", now: "Now", play: "Play", pause: "Pause", restore: "Restore version",
  passage: "Restore this passage", step: "This version", against: "Against now", slider: "Version", mode: "Highlight",
  lines: (n) => txn(n, "{n} unchanged line", "{n} unchanged lines"),
  position: f("{0} of {1}"),
  failed: "Could not complete the operation",
});

const STEP_MS = 650, MAX_ROWS = 1500;
const calm = () => document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const node = (parent, tag, cls = "", text = "") => {
  const n = parent.appendChild(document.createElement(tag));
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
const button = (parent, cls, glyph, label, run, text = false) => {
  const b = node(parent, "button", cls);
  b.type = "button";
  b.innerHTML = icon(glyph, 16);
  if (text) node(b, "span", "", label);
  else b.title = label;
  b.setAttribute("aria-label", label);
  b.onclick = run;
  return b;
};

/**
 * { title, dates (old to new), read(date), now(), target(), canRestore() } → the open dialog, with `go(position)` and
 * `restore()` (the whole version).
 */
export async function openTimeTravel(source) {
  await lazyStyle("time-travel");
  const { dates } = source;
  const last = dates.length;                       // the positions are the versions and then "now"
  const read = versionCache(source.read);
  let current = await source.now();
  let position = last, mode = "step", open = new Set(), limit = MAX_ROWS;
  let timer = 0, painting = null, painted = "";

  const d = node(document.body, "dialog", "rev-panel tt");
  d.setAttribute("aria-label", TEXT.title + " · " + source.title);
  const head = node(d, "header", "tt-head");
  node(head, "span", "tt-badge").innerHTML = icon("clock", 18);
  node(head, "strong", "", source.title);
  button(head, "icon-btn", "close", TEXT.close, () => d.close());
  const page = node(d, "div", "tt-page");
  page.tabIndex = 0;
  const failed = node(d, "p", "tt-error");
  failed.setAttribute("role", "alert");

  const dock = node(d, "div", "tt-dock");
  const track = node(dock, "div", "tt-track");
  const marks = node(track, "div", "tt-marks");
  const slider = node(track, "input", "tt-slider");
  Object.assign(slider, { type: "range", min: 0, max: last, step: 1, value: last });
  slider.setAttribute("aria-label", TEXT.slider);

  const bar = node(dock, "div", "tt-bar");
  const play = button(bar, "tt-play", "play", TEXT.play, () => (timer ? stop() : start()));
  const when = node(bar, "div", "tt-when");
  const date = node(when, "strong");
  const count = node(when, "span", "tt-pill");
  const modes = node(bar, "div", "tt-modes");
  modes.setAttribute("role", "radiogroup");
  modes.setAttribute("aria-label", TEXT.mode);
  const modeButtons = [["step", "oneStep", TEXT.step], ["against", "compare", TEXT.against]].map(([id, glyph, label]) => {
    const b = button(modes, "", glyph, label, () => { mode = id; show(); }, true);
    b.setAttribute("role", "radio");
    b.dataset.mode = id;
    return b;
  });
  const restore = button(bar, "tt-restore", "restore", TEXT.restore, () => d.restore(), true);

  const textAt = (i) => (i >= last ? Promise.resolve(current) : read(dates[i]));
  const stamp = (i) => (i >= last ? TEXT.now : new Date(dates[i]).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }));

  function chrome() {
    slider.value = position;
    slider.style.setProperty("--at", position / last);
    slider.setAttribute("aria-valuetext", stamp(position));
    date.textContent = stamp(position);
    count.textContent = TEXT.position(position + 1, last + 1);
    for (const b of modeButtons) b.setAttribute("aria-checked", String(b.dataset.mode === mode));
    restore.hidden = !source.canRestore();
    restore.disabled = position >= last;
    play.innerHTML = icon(timer ? "pause" : "play", 16);
    play.title = timer ? TEXT.pause : TEXT.play;
    play.setAttribute("aria-label", play.title);
  }

  function paint(list) {
    const animate = !calm() && list.length < 600;
    const before = new Map();
    if (animate) {
      const top = page.scrollTop, bottom = top + page.clientHeight;
      for (const n of page.children) if (n.offsetTop + n.offsetHeight > top - 200 && n.offsetTop < bottom + 200) before.set(n.dataset.key, n.offsetTop);
    }
    const had = new Set(Array.from(page.children, (n) => n.dataset.key));
    const seen = new Map();
    const fresh = document.createDocumentFragment();
    for (const row of list.slice(0, limit)) {
      const n = node(fresh, "div", "tt-row " + row.type);
      if (row.type === "fold") {
        n.dataset.key = row.key;
        const b = button(n, "tt-fold", "more", TEXT.lines(row.count), () => { open.add(row.key); show(true); }, true);
        b.title = TEXT.lines(row.count);
        continue;
      }
      const time = seen.get(row.text) ?? 0;
      seen.set(row.text, time + 1);
      n.dataset.key = row.type + "\u0000" + row.text + "\u0000" + time;
      node(n, "span", "tt-text", row.text || "\u00a0");
      if (row.head && mode === "against" && position < last && source.canRestore()) {
        button(n, "tt-passage", "restore", TEXT.passage, () => restorePart(row.head));
      }
    }
    if (list.length > limit) {
      const n = node(fresh, "div", "tt-row fold");
      button(n, "tt-fold", "more", TEXT.lines(list.length - limit), () => { limit += MAX_ROWS; show(true); }, true);
    }
    page.replaceChildren(fresh);
    if (!animate || !had.size) return;
    const timing = { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" };
    for (const n of page.children) {
      const was = before.get(n.dataset.key);
      if (was !== undefined) {
        const dy = was - n.offsetTop;
        if (dy) n.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], timing);
      } else if (!had.has(n.dataset.key)) n.animate([{ opacity: 0, transform: "translateX(-6px)" }, { opacity: 1, transform: "none" }], timing);
    }
  }

  /** Draws the newest position; while a version is still being read, later moves only replace the target. */
  function show(again = false) {
    chrome();
    if (again) painted = "";
    painting ??= (async () => {
      try {
        for (let key; (key = position + mode) !== painted && d.isConnected; ) {
          const at = position, how = mode;
          const shown = await textAt(at);
          const list = how === "against" ? rows(shown, current, open) : rows(at ? await textAt(at - 1) : shown, shown, open);
          if (!d.isConnected) return;
          paint(list);
          painted = key;
          failed.textContent = "";
        }
      } catch (e) {
        failed.textContent = TEXT.failed + ": " + e;
      } finally {
        painting = null;
      }
    })();
    return painting;
  }

  function go(to) {
    const next = Math.max(0, Math.min(last, to));
    if (next !== position) { position = next; open = new Set(); limit = MAX_ROWS; }
    return show();
  }
  function stop() {
    clearTimeout(timer);
    timer = 0;
    chrome();
  }
  function start() {
    if (position >= last) go(0);
    const tick = async () => {
      await go(position + 1);
      if (!timer) return;
      if (position >= last) return stop();
      timer = setTimeout(tick, STEP_MS);
    };
    timer = setTimeout(tick, STEP_MS);
    chrome();
  }

  async function edit(change) {
    try {
      const editor = await source.target();
      if (editor) change(editor);
      return editor;
    } catch (e) {
      failed.textContent = TEXT.failed + ": " + e;
      return null;
    }
  }
  async function restorePart(passage) {
    stop();
    const version = await textAt(position), basis = current;
    const editor = await edit((ed) => { if (ed.getDoc() === basis) ed.change(restorePassage(version, basis, passage)); });
    if (!editor) return;
    current = editor.getDoc();   // also when it had moved on underneath: then nothing was changed, and this shows it
    open = new Set();
    await show(true);
  }

  d.go = go;
  d.restore = async () => {
    stop();
    if (position >= last) return;
    const version = await textAt(position);
    if (await edit((ed) => ed.change(diffChange(ed.getDoc(), version)))) d.close();
  };

  slider.oninput = () => { stop(); go(Number(slider.value)); };
  d.onkeydown = (e) => {
    e.stopPropagation();
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -last, End: last }[e.key];
    if (step !== undefined && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest(".tt-modes")) { e.preventDefault(); stop(); go(position + step); }
  };

  const days = dayMarks(dates);
  function placeMarks() {
    const width = track.clientWidth;
    let free = 0;
    marks.replaceChildren();
    for (const { index, date: day } of days) {
      const mark = node(marks, "i");
      mark.style.setProperty("--at", index / last);
      const x = (index / last) * width;
      if (x < free || x > width - 40) continue;
      node(mark, "span", "", new Date(day).toLocaleDateString(locale(), { day: "numeric", month: "short" }));
      free = x + 64;
    }
  }
  const watch = new ResizeObserver(placeMarks);
  d.onclose = () => { stop(); watch.disconnect(); d.remove(); };
  d.showModal();
  watch.observe(track);
  placeMarks();
  slider.focus();
  await show();
  return d;
}
