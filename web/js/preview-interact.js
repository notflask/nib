// The preview as something to use: ticking tasks, changing due dates, folding sections, progress per heading,
// heading links, table sorting and copying, double click to the source. preview.js renders; this works on the result.
//
// Only two things ever write to the note (a task's one character, a date), and only when the text on screen is still
// the text in the editor and the line still reads as it did: see taskChange/dateChange in md-ext.js.
import { dateChange, taskChange, svgIcon } from "./md-ext.js";
import { slug, uniqueSlugs } from "./refs.js";
import { icon } from "./icons.js";
import { reveal } from "./smooth-scroll.js";
import { i18nObject, f } from "./i18n.js";

export const TEXT = i18nObject("preview-interact", {
  fold: "Collapse section",
  unfold: "Expand section",
  link: "Copy link to this heading",
  progress: f("{0} of {1} tasks done"),
  task: "Task",
  due: f("Change date {0}"),
  prevMonth: "Previous month",
  nextMonth: "Next month",
  today: "Today",
  pickDate: "Pick a date",
  sort: "Sort by this column",
  copyTsv: "Copy table as TSV",
  copyCsv: "Copy table as CSV",
});

const STORE = "pv.folds.v1";
const readStore = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
const writeStore = (all) => { try { localStorage.setItem(STORE, JSON.stringify(all)); } catch { /* blocked or full */ } };

const two = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const HEADING = /^H[1-6]$/;

const button = (cls, label, html) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.setAttribute("aria-label", label);
  b.title = label;
  b.innerHTML = html;
  return b;
};

/** Copy and show a check mark in place of the icon for a moment. */
function copy(btn, text) {
  navigator.clipboard?.writeText(text).then(() => {
    const before = btn.innerHTML;
    if (btn.classList.contains("is-copied")) return;
    btn.classList.add("is-copied");
    btn.innerHTML = icon("check", 13);
    setTimeout(() => { btn.classList.remove("is-copied"); btn.innerHTML = before; }, 1200);
  }).catch(() => {});
}

/** A cell that a spreadsheet would run as a formula gets a leading quote: notes can come from other people. */
const inert = (s) => (/^[=+@]|^-(?![\d.,\s])/.test(s) ? "'" + s : s);
export const tableText = (rows, csv) => rows.map((r) => r.map((c) => {
  const v = inert(c.replace(/\s+/g, " ").trim());
  return csv && /[",;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}).join(csv ? "," : "\t")).join("\n");

/** "1.234,5 €", "1,234.5", "-3 %" -> a number, else NaN. */
export function cellNumber(s) {
  const m = /^[^\p{L}\d-]{0,3}(-?\d(?:[\d\s.,']*\d)?)[\s]?(?:%|[^\d\s.,]{0,3})$/u.exec(s.trim());
  if (!m) return NaN;
  let v = m[1].replace(/[\s']/g, "");
  const comma = v.lastIndexOf(","), dot = v.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) v = comma > dot ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, "");
  else if (comma >= 0) v = /^-?\d{1,3}(,\d{3})+$/.test(v) ? v.replace(/,/g, "") : v.replace(",", ".");
  else if ((v.match(/\./g) || []).length > 1) v = v.replace(/\./g, "");
  return Number(v);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function compareCells(a, b) {
  if (!a || !b) return a ? -1 : b ? 1 : 0;   // empty cells last
  const x = cellNumber(a), y = cellNumber(b);
  return !Number.isNaN(x) && !Number.isNaN(y) ? x - y : collator.compare(a, b);
}

/**
 * `app` (the open note's preview only; without it everything stays read-only):
 * { canEdit(), source(), change({from,to,insert}), undo(), redo(), previewOnly(), jump(line), noteKey(), noteTitle(),
 *   progress() }. `rendered` = { get, set }: the source text the preview on screen was made from.
 */
export function attachInteract(host, app, rendered, rerender) {
  const level = () => host.closest(".embed-body");
  /** Elements of this preview, not of notes embedded in it. */
  const own = (root, sel) => { const l = level(); return [...root.querySelectorAll(sel)].filter((el) => el.closest(".embed-body") === l); };
  const writable = () => !!app && app.canEdit();
  let hasFolds = false;
  let pop = null;

  const folds = () => readStore()[app.noteKey()] || {};
  const setFold = (key, value) => {
    const all = readStore(), note = app.noteKey(), mine = all[note] || {};
    if (value === undefined) delete mine[key]; else mine[key] = value;
    if (Object.keys(mine).length) all[note] = mine; else delete all[note];
    writeStore(all);
  };

  // ── headings: chevron, link, progress ──
  const headings = () => [...host.children].filter((el) => HEADING.test(el.tagName));
  const names = () => {
    const all = own(host, "h1,h2,h3,h4,h5,h6");
    const list = uniqueSlugs(all.map((h) => h.textContent));
    return new Map(all.map((h, i) => [h, list[i]]));
  };

  function applyFolds(map) {
    const state = folds();
    let hide = 0, any = false;
    for (const el of host.children) {
      const depth = HEADING.test(el.tagName) ? Number(el.tagName[1]) : 0;
      if (hide && ((depth && depth <= hide) || el.classList.contains("pv-footnotes"))) hide = 0;
      el.classList.toggle("pv-folded", !!hide);
      any ||= !!hide;
      if (!depth) continue;
      const closed = state["h:" + map.get(el)] === true;
      const btn = el.querySelector(":scope > .pv-fold");
      if (btn) {
        btn.setAttribute("aria-expanded", String(!closed));
        btn.setAttribute("aria-label", closed ? TEXT.unfold : TEXT.fold);
        btn.title = closed ? TEXT.unfold : TEXT.fold;
      }
      el.classList.toggle("pv-closed", closed && !!btn);
      if (closed && btn && !hide) hide = depth;
    }
    hasFolds = any;
  }

  function decorateHeadings() {
    for (const h of headings()) {
      const next = h.nextElementSibling;
      const foldable = !!next && !next.classList.contains("pv-footnotes") && !(HEADING.test(next.tagName) && next.tagName <= h.tagName);
      let fold = h.querySelector(":scope > .pv-fold");
      if (foldable && !fold) h.prepend(button("pv-fold", TEXT.fold, svgIcon("chevron", "pv-fold-icon", 15)));
      else if (!foldable && fold) fold.remove();
      if (!h.querySelector(":scope > .pv-anchor")) h.append(button("pv-anchor", TEXT.link, icon("link", 14)));
    }
  }

  /** A small ring with "done/total" after every heading whose section has tasks. */
  function progress() {
    const show = app.progress();
    const open = [], totals = new Map();
    for (const el of host.children) {
      if (HEADING.test(el.tagName)) {
        while (open.length && open.at(-1).tagName >= el.tagName) open.pop();
        open.push(el);
        totals.set(el, [0, 0]);
        continue;
      }
      if (el.classList.contains("pv-footnotes") || !show || !open.length) continue;
      const boxes = own(el, "input[data-task]");
      if (!boxes.length) continue;
      const done = boxes.filter((b) => b.checked).length;
      for (const h of open) { const t = totals.get(h); t[0] += done; t[1] += boxes.length; }
    }
    for (const [h, [done, total]] of totals) {
      let badge = h.querySelector(":scope > .pv-progress");
      if (!total) { badge?.remove(); continue; }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "pv-progress";
        badge.setAttribute("role", "img");
        badge.innerHTML = '<svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><circle class="pv-arc" cx="10" cy="10" r="7.5" pathLength="100" transform="rotate(-90 10 10)"/></svg><span></span>';
        h.insertBefore(badge, h.querySelector(":scope > .pv-anchor"));
      }
      // the count is CSS content: the heading's text (outline, section links) stays the heading
      const count = `${done}/${total}`;
      if (badge.lastElementChild.dataset.count === count) continue;
      badge.lastElementChild.dataset.count = count;
      badge.classList.toggle("is-full", done === total);
      badge.querySelector(".pv-arc").style.strokeDasharray = `${(done / total) * 100} 100`;
      badge.setAttribute("aria-label", TEXT.progress(done, total));
      badge.title = TEXT.progress(done, total);
    }
  }

  // ── tasks and dates ──
  function syncTasks() {
    const can = writable();
    for (const box of own(host, "input[data-task]")) {
      box.disabled = !can || !box.task;
      box.parentElement.closest("li")?.classList.toggle("is-done", box.checked);
      if (box.task) box.setAttribute("aria-label", box.task.label || TEXT.task);
    }
  }

  /** Where a date chip is written: the line, and which of how many on it. */
  function datePlace(chip) {
    const block = chip.closest("li") || chip.closest("p, h1, h2, h3, h4, h5, h6");
    if (!block) return null;
    const line = block.tagName === "LI" ? block.srcLine : block.parentElement === host ? Number(block.dataset.line) : 0;
    if (!line) return null;
    const same = [...block.querySelectorAll(`.pv-due[data-date="${chip.dataset.date}"]`)].filter((c) => (c.closest("li") || block) === block);
    return { line, index: same.indexOf(chip), expected: same.length };
  }

  function syncDates() {
    const now = iso(new Date());
    const can = writable();
    for (const chip of own(host, "button.pv-due")) {
      const done = !!chip.closest("li.is-done");
      chip.classList.toggle("is-over", !done && chip.dataset.date < now);
      chip.classList.toggle("is-today", !done && chip.dataset.date === now);
      chip.disabled = !can || !datePlace(chip);
      chip.setAttribute("aria-label", TEXT.due(chip.dataset.date));
    }
  }

  function write(change) {
    app.change(change);
    rendered.set(app.source());   // same lines as before, so the next click may follow before the re-render
  }

  function toggleTask(box) {
    const task = box.task;
    const revert = () => { box.checked = task.checked; rerender(); };
    const src = app.source();
    if (!writable() || src !== rendered.get()) return revert();
    const change = taskChange(src, task);
    if (!change) return revert();
    write(change);
    task.checked = box.checked;
    refresh(false);
  }

  // ── due date popover ──
  function closeCalendar(refocus) {
    if (!pop) return;
    const { el, chip, off } = pop;
    pop = null;
    off();
    el.remove();
    if (refocus && chip.isConnected) chip.focus({ preventScroll: true });
  }

  function openCalendar(chip) {
    closeCalendar();
    const old = chip.dataset.date;
    const place = datePlace(chip);
    const source = rendered.get();
    if (!place) return;
    const el = document.createElement("div");
    el.className = "pv-cal";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", TEXT.pickDate);
    const [y, m, d] = old.split("-").map(Number);
    let focus = new Date(y, m - 1, d);
    const lang = document.documentElement.lang || undefined;
    const month = new Intl.DateTimeFormat(lang, { month: "long", year: "numeric" });
    const weekday = new Intl.DateTimeFormat(lang, { weekday: "narrow" });

    function pick(next) {
      closeCalendar(true);
      if (next === old || !writable() || app.source() !== source) return;
      const change = dateChange(source, { ...place, old, next });
      if (!change) return;
      write(change);
      chip.dataset.date = next;
      rerender();
    }

    function draw(keepFocus) {
      const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
      const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
      const today = iso(new Date());
      el.textContent = "";
      const head = document.createElement("div");
      head.className = "pv-cal-head";
      const title = document.createElement("strong");
      title.setAttribute("aria-live", "polite");
      title.textContent = month.format(first);
      const prev = button("pv-cal-nav", TEXT.prevMonth, svgIcon("chevron", "pv-flip", 15));
      const next = button("pv-cal-nav", TEXT.nextMonth, svgIcon("chevron", "", 15));
      prev.dataset.move = "-1"; next.dataset.move = "1";
      head.append(prev, title, next);
      const grid = document.createElement("div");
      grid.className = "pv-cal-grid";
      for (let i = 0; i < 7; i++) {
        const s = document.createElement("span");
        s.textContent = weekday.format(new Date(2024, 0, 1 + i));   // 1 January 2024 was a Monday
        grid.append(s);
      }
      for (let i = 0, day = new Date(start); i < 42; i++, day.setDate(day.getDate() + 1)) {
        const key = iso(day);
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.day = key;
        b.textContent = day.getDate();
        b.tabIndex = key === iso(focus) ? 0 : -1;
        b.className = [day.getMonth() !== first.getMonth() && "is-out", key === old && "is-picked", key === today && "is-today"].filter(Boolean).join(" ");
        if (key === old) b.setAttribute("aria-pressed", "true");
        grid.append(b);
      }
      const now = document.createElement("button");
      now.type = "button";
      now.className = "pv-cal-today";
      now.innerHTML = `${icon("calendar", 14)}<span></span>`;
      now.lastChild.textContent = TEXT.today;
      now.dataset.day = today;
      el.append(head, grid, now);
      if (keepFocus) grid.querySelector('[tabindex="0"]').focus({ preventScroll: true });
    }

    const shift = (months) => {
      const n = new Date(focus.getFullYear(), focus.getMonth() + months, 1);
      n.setDate(Math.min(focus.getDate(), new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate()));
      focus = n;
    };
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.day) return pick(b.dataset.day);
      shift(Number(b.dataset.move));
      draw();
      el.querySelector(`[data-move="${b.dataset.move}"]`).focus();
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return closeCalendar(true); }
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (!step && e.key !== "PageUp" && e.key !== "PageDown") return;
      e.preventDefault();
      if (step) focus.setDate(focus.getDate() + step); else shift(e.key === "PageUp" ? -1 : 1);
      draw(true);
    });

    document.body.append(el);
    const outside = (e) => { if (!el.contains(e.target)) closeCalendar(); };
    const moved = () => closeCalendar();
    addEventListener("pointerdown", outside, true);
    host.addEventListener("scroll", moved, { passive: true });
    document.getElementById("scroller")?.addEventListener("scroll", moved, { passive: true });
    addEventListener("resize", moved);
    pop = { el, chip, off() {
      removeEventListener("pointerdown", outside, true);
      host.removeEventListener("scroll", moved);
      document.getElementById("scroller")?.removeEventListener("scroll", moved);
      removeEventListener("resize", moved);
    } };
    draw();
    const r = chip.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
    el.style.top = Math.max(8, r.bottom + 6 + h <= innerHeight ? r.bottom + 6 : r.top - 6 - h) + "px";
    el.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  }

  // ── tables ──
  const cellsOf = (row) => [...row.cells].map((c) => c.textContent);

  function decorateTables(fresh) {
    for (const wrap of fresh.flatMap((el) => [...(el.matches(".pv-table") ? [el] : []), ...el.querySelectorAll(".pv-table")])) {
      if (wrap.querySelector(":scope > .pv-table-tools")) continue;
      const table = wrap.querySelector("table");
      const tools = document.createElement("div");
      tools.className = "pv-table-tools";
      for (const [kind, label] of [["tsv", TEXT.copyTsv], ["csv", TEXT.copyCsv]]) {
        const b = button("pv-table-copy", label, `${icon("copy", 13)}<span aria-hidden="true" data-kind="${kind.toUpperCase()}"></span>`);
        b.dataset.kind = kind;
        tools.append(b);
      }
      wrap.prepend(tools);
      if (table.tBodies[0]?.rows.length > 1) for (const th of table.tHead.rows[0].cells) {
        th.tabIndex = 0;
        th.classList.add("pv-sortable");
        th.title = TEXT.sort;
      }
    }
  }

  function sortBy(th) {
    const table = th.closest("table"), body = table.tBodies[0];
    table.pvRows ||= [...body.rows];
    const dir = { ascending: "descending", descending: "none" }[th.getAttribute("aria-sort")] || "ascending";
    for (const other of th.parentElement.cells) other.removeAttribute("aria-sort");
    th.setAttribute("aria-sort", dir);
    const col = th.cellIndex;
    const rows = [...table.pvRows];
    if (dir !== "none") rows.sort((a, b) => {
      const x = a.cells[col]?.textContent.trim() || "", y = b.cells[col]?.textContent.trim() || "";
      return !x || !y || dir === "ascending" ? compareCells(x, y) : compareCells(y, x);
    });
    body.append(...rows);
  }

  // ── details and foldable callouts ──
  const boxKey = (el) => "d:" + slug(el.querySelector(":scope > summary")?.textContent || "");
  function restoreBoxes(fresh) {
    const state = folds();
    for (const el of fresh.flatMap((n) => [...(n.matches("details") ? [n] : []), ...n.querySelectorAll("details")])) {
      el.pvDefault = el.open;
      const saved = state[boxKey(el)];
      if (saved !== undefined) el.open = saved;
    }
  }

  function refresh(structure = true, fresh = []) {
    if (structure) restoreBoxes(fresh);
    syncTasks();
    if (structure) decorateTables(fresh);
    syncDates();
    decorateHeadings();
    progress();
    const state = folds();
    if (hasFolds || Object.keys(state).some((k) => k.startsWith("h:"))) applyFolds(names());
  }

  // ── events ──
  host.addEventListener("change", (e) => {
    if (app && e.target.matches?.("input[data-task]") && e.target.task && e.target.closest(".embed-body") === level()) toggleTask(e.target);
  });

  if (app) {
    host.addEventListener("click", (e) => {
      const t = e.target;
      const chip = t.closest(".pv-due");
      if (chip) { e.preventDefault(); if (!chip.disabled) openCalendar(chip); return; }
      const fold = t.closest(".pv-fold");
      if (fold) {
        const h = fold.parentElement, map = names();
        setFold("h:" + map.get(h), h.classList.contains("pv-closed") ? undefined : true);
        applyFolds(map);
        return;
      }
      const anchor = t.closest(".pv-anchor");
      if (anchor) {
        const h = anchor.parentElement, name = names().get(h), text = h.textContent.trim().replace(/[[\]|]/g, "");
        return copy(anchor, `[[${app.noteTitle()}#${name === slug(text) ? text : name}]]`);
      }
      const table = t.closest(".pv-table-copy");
      if (table) return copy(table, tableText([...table.closest(".pv-table").querySelector("table").rows].map(cellsOf), table.dataset.kind === "csv"));
      const th = t.closest("th.pv-sortable");
      if (th && !t.closest("a")) sortBy(th);
      const toc = t.closest("a[data-toc]");
      if (toc) {
        const h = own(host, "h1,h2,h3,h4,h5,h6")[Number(toc.dataset.toc)];
        if (h) { h.focus({ preventScroll: true }); reveal(h, "center"); }
      }
    });
    host.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("th.pv-sortable")) { e.preventDefault(); sortBy(e.target); }
    });
    // <details> do not bubble their toggle
    host.addEventListener("toggle", (e) => {
      const el = e.target;
      if (el.pvDefault === undefined || el.closest(".embed-body") !== level()) return;
      setFold(boxKey(el), el.open === el.pvDefault ? undefined : el.open);
    }, true);
    // something is about to be scrolled to (find, outline, section link): open what hides it
    host.addEventListener("pv-reveal", (e) => {
      for (let d = e.target.closest("details:not([open])"); d && host.contains(d); d = d.parentElement.closest("details:not([open])")) d.open = true;
      let top = e.target;
      while (top && top.parentElement !== host) top = top.parentElement;
      if (!top?.classList.contains("pv-folded")) return;
      const map = names();
      let depth = HEADING.test(top.tagName) ? Number(top.tagName[1]) : 7;
      for (let el = top.previousElementSibling; el && depth > 1; el = el.previousElementSibling) {
        if (!HEADING.test(el.tagName) || Number(el.tagName[1]) >= depth) continue;
        depth = Number(el.tagName[1]);
        setFold("h:" + map.get(el), undefined);
      }
      applyFolds(map);
    });
    host.addEventListener("dblclick", (e) => {
      if (e.target.closest("a, button, input, summary, img, th, .pv-mermaid, .pv-ext-block, .embed") || !app.canJump()) return;
      const el = e.target.closest("[data-li], [data-line]");
      const line = el && (el.srcLine || Number(el.dataset.line));
      if (!line) return;
      getSelection()?.removeAllRanges();
      app.jump(line);
    });
    // undo while there is no editor on screen to take it
    addEventListener("keydown", (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || !app.previewOnly() || e.defaultPrevented) return;
      if (e.target.closest?.("input:not([type=checkbox]), textarea, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k === "z" || (k === "y" && e.ctrlKey)) {
        e.preventDefault();
        if (k === "y" || e.shiftKey) app.redo(); else app.undo();
      }
    });
  }

  return {
    /** After a render: `fresh` are the elements that were built anew. */
    after(fresh) {
      if (app) refresh(true, fresh);
      if (pop && !pop.chip.isConnected) closeCalendar();
    },
    close: () => closeCalendar(),
  };
}
