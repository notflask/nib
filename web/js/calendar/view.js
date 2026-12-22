// The calendar as its own view: month, week, day, year and the selected day's panel. Loaded on first use.
import { invoke } from "@tauri-apps/api/core";
import { icon } from "../icons.js";
import { onLanguageChange, locale, tx, txn } from "../i18n.js";
import { toast } from "../toast.js";
import * as settings from "../settings.js";
import {
  addException, addMonths, byTime, cleanTag, dayOf, firstDayOfWeek, formatEvent, formatTask, hm, iso, isoWeek, itemsBetween, layoutDay, layoutLanes,
  localDay, minutes, monthGrid, parseLine, parseQuick, partsOf, rewrite, shiftSeries, startOfWeek, toDay, toggleDone,
} from "./model.js";
import { createStore, loadItems } from "./data.js";
import { createPanel } from "./panel.js";
import { editEntry } from "./popover.js";
import { TEXT, ask, dateText, esc, floating, hourText, iconButton, longDate, miniMonth, monthName, monthPicker, pickTarget, rangeText, shortDate, timeText } from "./ui.js";

const VIEWS = ["day", "week", "month", "year"];
const HOUR = 48; // px per hour in day and week view (matches --cal-hour)
const LANE = 22, HEAD = 30, MORE = 17;

/**
 * host: flush, unsaved(), current(), editor(), exclusive(fn), upsert(meta), notes(), refresh(), openAt(id, line),
 * tagColor(tag), setTagColor(tag, id), toggleSidebar(), closed()
 */
export function createCalendar(host) {
  const store = createStore(host);
  const app = document.getElementById("app");
  const root = document.createElement("section");
  root.className = "cal";
  let items = [], signature = "", open = false, popup = null, drag = null, clock = 0, resize = null, size = "", loading = 0, unsub = [];
  let view = VIEWS.includes(localStorage.getItem("calendar.view")) ? localStorage.getItem("calendar.view") : "month";
  let today = localDay(), day = today, first = 1, scrollAt = null;
  const entries = new Map(); // DOM key -> occurrence
  let panel, stage, title, live, body;

  // ── data ──
  const color = (o) => (o.kind === "created" ? "var(--ink-faint)" : o.tags[0] ? host.tagColor(o.tags[0]) : o.kind === "task" ? "var(--ink-soft)" : "var(--tag-0)");
  const keyed = (o) => { o.key = o.kind === "created" ? `c${o.note}` : `${o.note}-${o.line}-${o.start}`; o.color = color(o); entries.set(o.key, o); return o; };
  function createdNotes(from, to) {
    if (!settings.get().calendarCreated) return [];
    return host.notes().map((n) => ({ n, d: localDay(n.created) })).filter(({ d }) => d >= from && d <= to)
      .map(({ n, d }) => ({ kind: "created", note: n.id, line: -1, start: d, last: d, time: null, title: n.title, tags: [], repeat: "" }));
  }
  const RANK = { event: 0, task: 1, created: 2 };
  function between(from, to) {
    return [...itemsBetween(items, from, to), ...createdNotes(from, to)]
      .sort((a, b) => a.start - b.start || (a.time ? 1 : 0) - (b.time ? 1 : 0) || RANK[a.kind] - RANK[b.kind] || byTime(a, b)).map(keyed);
  }
  function dailyNotes() {
    const map = new Map();
    for (const n of host.notes()) {
      const d = toDay(n.title);
      if (d != null && (!map.has(d) || n.folder === "daily")) map.set(d, n);
    }
    return map;
  }
  const knownCalendars = () => {
    const count = new Map();
    for (const i of items) if (i.tags[0]) count.set(i.tags[0], (count.get(i.tags[0]) || 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  };
  const noteTitle = (id) => host.notes().find((n) => n.id === id)?.title || "";

  async function reload(force = false) {
    const seq = ++loading;
    const next = await loadItems();
    if (seq !== loading || !open) return;
    const s = JSON.stringify([next, host.notes().map((n) => [n.id, n.title, n.folder])]);
    items = next;
    if (s === signature && !force) return;
    signature = s;
    if (drag) return;
    draw();
  }

  // ── frame ──
  function build() {
    first = firstDayOfWeek(locale());
    root.setAttribute("aria-label", TEXT.title);
    root.innerHTML = `<header class="cal-bar" data-tauri-drag-region>
        ${iconButton("icon-btn cal-sidebar", "sidebar", TEXT.sidebar, 20)}
        <h1><button type="button" class="cal-title" aria-haspopup="dialog"></button></h1>
        <span class="cal-space" data-tauri-drag-region></span>
        <div class="cal-seg" role="tablist" aria-label="${esc(TEXT.views)}">${VIEWS.map((v) => `<button type="button" role="tab" data-view="${v}">${esc(TEXT[v])}</button>`).join("")}</div>
        <div class="cal-nav">${iconButton("cal-prev", "arrowLeft", TEXT.prev)}<button type="button" class="cal-today">${esc(TEXT.today)}</button>${iconButton("cal-next", "arrowRight", TEXT.next)}</div>
        ${iconButton("icon-btn cal-more", "more", TEXT.options, 18)}
        ${iconButton("icon-btn cal-close", "close", TEXT.close, 18)}
      </header>
      <div class="cal-body"><div class="cal-stage"></div><aside class="cal-side" aria-label="${esc(TEXT.dayPanel)}"></aside></div>
      <input class="cal-file" type="file" accept=".ics,text/calendar" hidden>
      <div class="cal-live" aria-live="polite"></div>`;
    const q = (s) => root.querySelector(s);
    stage = q(".cal-stage"); title = q(".cal-title"); live = q(".cal-live"); body = q(".cal-body");
    panel = createPanel(q(".cal-side"), { add: quickAdd, pickTarget: chooseTarget, daily: () => openDaily(day) });
    q(".cal-sidebar").onclick = () => host.toggleSidebar();
    title.onclick = () => pickDate(title);
    q(".cal-seg").onclick = (e) => { const b = e.target.closest("[data-view]"); if (b) setView(b.dataset.view); };
    q(".cal-seg").onkeydown = (e) => {
      const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      setView(VIEWS[(VIEWS.indexOf(view) + d + 4) % 4]);
      q(`[data-view="${view}"]`).focus();
    };
    q(".cal-prev").onclick = () => step(-1);
    q(".cal-next").onclick = () => step(1);
    q(".cal-today").onclick = () => go(today);
    q(".cal-more").onclick = (e) => options(e.currentTarget);
    q(".cal-close").onclick = () => close();
    q(".cal-file").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importFile(f); };
    stage.addEventListener("click", onClick);
    stage.addEventListener("dblclick", onDouble);
    stage.addEventListener("pointerdown", onDown);
    stage.addEventListener("wheel", onWheel, { passive: false });
    stage.addEventListener("touchstart", onTouchStart, { passive: true });
    stage.addEventListener("touchend", onTouchEnd, { passive: true });
    panel.list.addEventListener("click", onPanelClick);
    panel.list.addEventListener("dblclick", onDouble);
    panel.list.addEventListener("pointerdown", onDown);
    root.addEventListener("keydown", onKey);
    root.addEventListener("contextmenu", (e) => { if (!e.target.closest("input")) e.preventDefault(); });
  }

  const gridStart = () => startOfWeek(day, first);
  function titleHtml() {
    const p = partsOf(day);
    if (view === "year") return `<b>${p.y}</b>`;
    if (view === "day") return `<b>${esc(dateText(day, { day: "numeric", month: "long" }))}</b> <span>${p.y}</span>`;
    return `<b>${esc(monthName(p.y, p.m))}</b> <span>${p.y}</span>`;
  }

  function draw(motion) {
    if (!open) return;
    today = localDay();
    entries.clear();
    const hadFocus = stage.contains(document.activeElement);
    const focusKey = hadFocus ? document.activeElement.dataset.key : null;
    const oldScroll = stage.querySelector(".cal-scroll")?.scrollTop;
    if (oldScroll != null) scrollAt = oldScroll;
    root.dataset.view = view;
    title.innerHTML = titleHtml() + icon("chevronDown", 14);
    for (const b of root.querySelectorAll(".cal-seg button")) { const on = b.dataset.view === view; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; }
    const box = document.createElement("div");
    box.className = "cal-page" + (motion ? " in-" + motion : "");
    stage.replaceChildren(box);
    if (view === "month") drawMonth(box);
    else if (view === "year") drawYear(box);
    else drawTime(box, view === "day" ? [day] : Array.from({ length: 7 }, (_, i) => gridStart() + i));
    drawPanel();
    if (hadFocus) (focusKey && box.querySelector(`[data-key="${focusKey}"]`) || focusTarget())?.focus({ preventScroll: true });
  }

  const focusTarget = () => (view === "year" ? stage.querySelector(`[data-mini="${day}"]`) : stage.querySelector(`.cal-cell[data-day="${day}"], .cal-col[data-day="${day}"]`));
  const targetLabel = () => (settings.get().calendarDaily ? TEXT.targetDaily : settings.get().calendarNote || "Calendar");
  const target = (d = day) => (settings.get().calendarDaily ? { daily: iso(d) } : { name: settings.get().calendarNote || "Calendar" });
  function drawPanel() {
    panel.render({ day, today, entries: between(day, day), daily: dailyNotes().get(day), label: targetLabel() });
  }

  // ── month ──
  function drawMonth(box) {
    const p = partsOf(day), weeks = monthGrid(p.y, p.m, first), numbers = settings.get().calendarWeekNumbers;
    const from = weeks[0][0], to = weeks.at(-1)[6];
    const all = between(from, to), daily = dailyNotes();
    const counts = new Map();
    for (const o of all) for (let d = Math.max(o.start, from); d <= Math.min(o.last, to); d++) counts.set(d, (counts.get(d) || 0) + 1);
    box.innerHTML = `<div class="cal-month${numbers ? " numbered" : ""}" role="grid" aria-label="${esc(monthName(p.y, p.m) + " " + p.y)}" aria-description="${esc(TEXT.grid)}">
      <div class="cal-weekdays" role="row">${numbers ? `<span role="columnheader" aria-label="${esc(TEXT.week)}"></span>` : ""}${weeks[0].map((d) => `<span role="columnheader" aria-label="${esc(dateText(d, { weekday: "long" }))}">${esc(dateText(d, { weekday: "short" }))}</span>`).join("")}</div>
      ${weeks.map((w) => `<div class="cal-week" role="row">${numbers ? `<button type="button" role="rowheader" class="cal-wk" data-week="${w[0]}" tabindex="-1" aria-label="${esc(TEXT.week + " " + isoWeek(w[(4 - first + 7) % 7]))}">${isoWeek(w[(4 - first + 7) % 7])}</button>` : ""}${w.map((d) => {
        const q = partsOf(d), n = counts.get(d) || 0, note = daily.get(d);
        return `<div role="gridcell" class="cal-cell${q.m !== p.m ? " other" : ""}${d === today ? " today" : ""}${d === day ? " selected" : ""}${q.wd === 0 || q.wd === 6 ? " weekend" : ""}" data-day="${d}" tabindex="${d === day ? 0 : -1}" aria-selected="${d === day}"${d === today ? ' aria-current="date"' : ""} aria-label="${esc(longDate(d) + (n ? ", " + txn(n, "{n} entry", "{n} entries") : ""))}">
          <div class="cal-cell-head">${note ? `<button type="button" class="cal-daily" tabindex="-1" data-open="${note.id}" aria-label="${esc(TEXT.dailyOpen)}" title="${esc(TEXT.dailyOpen)}">${icon("notes", 12)}</button>` : ""}<span class="cal-num">${q.d === 1 ? `<em>${esc(monthName(q.y, q.m, "short"))}</em> ` : ""}${q.d}</span></div></div>`;
      }).join("")}</div>`).join("")}
    </div>`;
    const rows = [...box.querySelectorAll(".cal-week")];
    const height = rows[0].clientHeight;
    const fit = Math.max(0, Math.floor((height - HEAD - 2) / LANE));
    const compact = root.classList.contains("narrow");
    rows.forEach((row, i) => {
      const w = weeks[i], cells = row.querySelectorAll(".cal-cell");
      const mine = all.filter((o) => o.start <= w[6] && o.last >= w[0]);
      // in the grid a timed event shorter than a day sits on the day it starts, even past midnight
      const shown = mine.filter((o) => isLong(o) || o.start >= w[0]).map((o) => (isLong(o) ? o : { ...o, last: o.start }));
      if (compact) {
        w.forEach((d, c) => {
          const dots = mine.filter((o) => o.start <= d && o.last >= d).slice(0, 3);
          if (dots.length) cells[c].insertAdjacentHTML("beforeend", `<span class="cal-dots" aria-hidden="true">${dots.map((o) => `<i style="--c:${o.color}"></i>`).join("")}</span>`);
        });
        return;
      }
      const bars = bars_(shown, w);
      const total = bars.reduce((m, b) => Math.max(m, b.lane + 1), 0);
      // when something has to be hidden, a line is kept free for "+n more"
      const limit = total <= fit ? fit : Math.max(0, Math.floor((height - HEAD - MORE) / LANE));
      const hidden = Array(7).fill(0), html = Array(7).fill("");
      for (const b of bars) {
        if (b.lane >= limit) { for (let c = b.s; c <= b.e; c++) hidden[c]++; continue; }
        html[b.s] += chip(b.o, { span: b.e - b.s + 1, top: HEAD + b.lane * LANE, more: b.o.last > w[b.e], less: b.o.start < w[b.s] });
      }
      cells.forEach((cell, c) => cell.insertAdjacentHTML("beforeend", html[c] + (hidden[c] ? `<button type="button" class="cal-more-btn" tabindex="${w[c] === day ? 0 : -1}" data-more="${w[c]}">${esc(tx("+{n} more", { n: hidden[c] }))}</button>` : "")));
    });
    tabbable();
  }
  /** Entries of one week as bars in lanes: long ones first, then all-day, tasks, timed. */
  function bars_(list, week) {
    const bars = list.map((o) => ({ o, s: Math.max(o.start, week[0]) - week[0], e: Math.min(o.last, week.at(-1)) - week[0] }));
    bars.sort((a, b) => (b.e > b.s) - (a.e > a.s) || (b.e > b.s ? a.s - b.s || b.e - a.e : 0) || (a.o.time ? 1 : 0) - (b.o.time ? 1 : 0) || RANK[a.o.kind] - RANK[b.o.kind] || byTime(a.o, b.o));
    return layoutLanes(bars);
  }
  function chip(o, { span = 1, top, more, less }) {
    const bar = o.kind === "event" && isLong(o);
    const cls = ["cal-ev", bar ? "bar" : o.kind === "task" ? "task" : o.kind === "created" ? "created" : "timed", o.done && "done", more && "more", less && "less"].filter(Boolean).join(" ");
    const lead = o.kind === "task" ? `<i class="cal-box">${o.done ? icon("check", 9) : ""}</i>` : o.kind === "created" ? icon("notes", 11) : bar ? "" : `<i class="cal-dot"></i>`;
    const label = [o.kind === "task" ? TEXT.editTask : "", o.title || TEXT.untitled, o.kind === "event" ? rangeText(o) : "", o.last > o.start ? shortDate(o.start) + " – " + shortDate(o.last) : ""].filter(Boolean).join(", ");
    return `<button type="button" class="${cls}" data-key="${o.key}" tabindex="-1" style="--c:${o.color};--span:${span};top:${top}px" aria-label="${esc(label)}"${o.done ? ' data-done="true"' : ""}>${lead}<span class="t">${esc(o.title || TEXT.untitled)}</span>${o.time && !(o.last > o.start) ? `<span class="h">${esc(timeText(o.time))}</span>` : ""}${o.kind === "event" && !more ? `<span class="cal-grip side" title="${esc(TEXT.resize)}"></span>` : ""}</button>`;
  }
  /** Only the selected day's entries are in the tab order. */
  function tabbable() {
    for (const b of stage.querySelectorAll(".cal-ev, .cal-block")) b.tabIndex = b.closest("[data-day]")?.dataset.day === String(day) ? 0 : -1;
  }

  // ── day and week ──
  const isLong = (o) => !o.time || (o.last - o.start) * 1440 + minutes(o.endTime || o.time) - minutes(o.time) >= 1440;
  function segment(o, d) {
    const from = d === o.start ? minutes(o.time) : 0;
    let to = d === o.last ? (o.endTime ? minutes(o.endTime) : from + 60) : 1440;
    if (d > o.start && d === o.last && to === 0) return null;
    to = Math.min(1440, Math.max(to, from + 20));
    return { o, from: Math.min(from, 1420), to };
  }
  function drawTime(box, days) {
    const from = days[0], to = days.at(-1);
    const all = between(from, to), daily = dailyNotes(), week = view === "week";
    const long = all.filter((o) => o.kind !== "event" || isLong(o));
    const bars = bars_(long, days);
    const lanes = Math.min(4, bars.reduce((m, b) => Math.max(m, b.lane + 1), 0));
    const hidden = Array(days.length).fill(0), top = Array(days.length).fill("");
    for (const b of bars) {
      if (b.lane >= 4) { for (let c = b.s; c <= b.e; c++) hidden[c]++; continue; }
      top[b.s] += chip(b.o, { span: b.e - b.s + 1, top: 3 + b.lane * LANE, more: b.o.last > days[b.e], less: b.o.start < days[b.s] });
    }
    const more = hidden.some(Boolean);
    const timed = all.filter((o) => o.kind === "event" && !isLong(o));
    const now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
    const columns = days.map((d) => {
      const blocks = layoutDay(timed.filter((o) => o.start <= d && o.last >= d).map((o) => segment(o, d)).filter(Boolean));
      return `<div role="gridcell" class="cal-col${d === today ? " today" : ""}${d === day ? " selected" : ""}" data-day="${d}" data-col tabindex="${d === day ? 0 : -1}" aria-selected="${d === day}" aria-label="${esc(longDate(d) + (blocks.length ? ", " + txn(blocks.length, "{n} event", "{n} events") : ""))}">${blocks.map((b) => block(b.o, b)).join("")}${d === today ? `<div class="cal-now" style="top:${nowMin / 60 * HOUR}px" aria-hidden="true"></div>` : ""}</div>`;
    }).join("");
    box.innerHTML = `<div class="cal-time${week ? " week" : " single"}" role="grid" aria-label="${esc(week ? TEXT.week + " " + isoWeek(days[(4 - first + 7) % 7]) : longDate(from))}" aria-description="${esc(TEXT.grid)}" style="--days:${days.length}">
      <div class="cal-heads" role="row"><span class="cal-gutter">${week && settings.get().calendarWeekNumbers ? `<em>${esc(tx("W{n}", { n: isoWeek(days[(4 - first + 7) % 7]) }))}</em>` : ""}</span>${days.map((d) => `<button type="button" role="columnheader" class="cal-head${d === today ? " today" : ""}${d === day ? " selected" : ""}" data-head="${d}" tabindex="-1" aria-label="${esc(longDate(d))}"><span>${esc(dateText(d, { weekday: week ? "short" : "long" }))}</span><b>${partsOf(d).d}</b>${daily.has(d) ? `<i class="cal-has-daily">${icon("notes", 11)}</i>` : ""}</button>`).join("")}</div>
      <div class="cal-allday" role="row" style="--lanes:${lanes || 1};--more:${more ? MORE : 0}px"><span class="cal-gutter" role="rowheader">${esc(TEXT.allDay)}</span>${days.map((d, c) => `<div role="gridcell" class="cal-cell cal-slot${d === day ? " selected" : ""}" data-day="${d}" tabindex="-1" aria-label="${esc(TEXT.allDay + ", " + longDate(d))}">${top[c]}${hidden[c] ? `<button type="button" class="cal-more-btn" data-more="${d}">${esc(tx("+{n} more", { n: hidden[c] }))}</button>` : ""}</div>`).join("")}</div>
      <div class="cal-scroll"><div class="cal-hours"><div class="cal-gutter" aria-hidden="true">${Array.from({ length: 23 }, (_, i) => `<span style="top:${(i + 1) * HOUR}px">${esc(hourText(i + 1))}</span>`).join("")}${days.includes(today) ? `<b class="cal-now-label" style="top:${nowMin / 60 * HOUR}px">${esc(timeText(hm(nowMin)))}</b>` : ""}</div>${columns}</div></div>
    </div>`;
    const scroll = box.querySelector(".cal-scroll");
    const firstTimed = Math.min(...timed.filter((o) => o.start >= from).map((o) => minutes(o.time)), 8 * 60);
    scroll.scrollTop = scrollAt ?? Math.max(0, (days.includes(today) ? Math.min(nowMin - 90, firstTimed) : firstTimed) / 60 * HOUR - 8);
    tabbable();
  }
  function block(o, b) {
    const height = (b.to - b.from) / 60 * HOUR - 2;
    const place = `--c:${o.color};top:${b.from / 60 * HOUR + 1}px;height:${height}px;left:${(b.col / b.cols) * 100}%;width:calc(${(b.width / b.cols) * 100}% - 3px)`;
    return `<button type="button" class="cal-block${height < 34 ? " tight" : ""}" data-key="${o.key}" tabindex="-1" style="${place}" aria-label="${esc((o.title || TEXT.untitled) + ", " + rangeText(o))}"><span class="t">${esc(o.title || TEXT.untitled)}</span><span class="h">${esc(rangeText(o))}</span><span class="cal-grip" title="${esc(TEXT.resize)}"></span></button>`;
  }

  // ── year ──
  function drawYear(box) {
    const y = partsOf(day).y;
    const busy = new Set();
    for (const o of itemsBetween(items, dayOf(y, 1, 1), dayOf(y, 12, 31))) for (let d = o.start; d <= o.last && d - o.start < 366; d++) busy.add(d);
    box.innerHTML = `<div class="cal-year">${Array.from({ length: 12 }, (_, i) => `<section><button type="button" class="cal-month-name${y === partsOf(today).y && i + 1 === partsOf(today).m ? " today" : ""}" data-month="${dayOf(y, i + 1, 1)}">${esc(monthName(y, i + 1))}</button>${miniMonth(y, i + 1, first, { today, selected: day, has: (d) => busy.has(d), tab: day })}</section>`).join("")}</div>`;
    const year = box.querySelector(".cal-year"), current = year.children[partsOf(day).m - 1];
    year.scrollTop = current.offsetTop + current.offsetHeight > year.clientHeight ? current.offsetTop - 12 : 0;
  }

  // ── navigation ──
  function select(d, focus = false) {
    const p = partsOf(day), q = partsOf(d);
    const inside = view === "month" ? p.m === q.m && p.y === q.y : view === "week" ? startOfWeek(d, first) === gridStart() : view === "year" ? p.y === q.y : d === day;
    if (!inside) { go(d, focus); return; }
    if (d !== day) {
      day = d;
      for (const el of stage.querySelectorAll("[data-day], [data-mini], [data-head]")) {
        const v = Number(el.dataset.day ?? el.dataset.mini ?? el.dataset.head), on = v === d;
        el.classList.toggle("selected", on);
        if (!el.dataset.head) el.setAttribute("aria-selected", String(on));
        if (el.matches(".cal-cell:not(.cal-slot), .cal-col, [data-mini]")) el.tabIndex = on ? 0 : -1;
      }
      for (const b of stage.querySelectorAll(".cal-more-btn")) b.tabIndex = Number(b.dataset.more) === d ? 0 : -1;
      tabbable();
      title.innerHTML = titleHtml() + icon("chevronDown", 14);
      drawPanel();
    }
    if (focus) focusTarget()?.focus({ preventScroll: view !== "year" });
  }
  function go(d, focus = false, motion) {
    if (d === day && !motion) { draw(); if (focus) focusTarget()?.focus(); return; }
    const dir = motion || (d > day ? "next" : "prev");
    day = d;
    draw(dir);
    if (focus) focusTarget()?.focus({ preventScroll: true });
    live.textContent = title.textContent;
  }
  function step(n) {
    const d = view === "month" ? addMonths(day, n) : view === "year" ? addMonths(day, 12 * n) : day + n * (view === "week" ? 7 : 1);
    // moving to the month that holds today lands on today
    const same = view === "month" && partsOf(d).m === partsOf(today).m && partsOf(d).y === partsOf(today).y;
    go(same ? today : view === "month" ? dayOf(partsOf(d).y, partsOf(d).m, 1) : d, false, n > 0 ? "next" : "prev");
  }
  function setView(v, d) {
    if (d != null) day = d;
    else if (v === view) return;
    view = v; scrollAt = null;
    localStorage.setItem("calendar.view", v);
    draw("view");
  }
  function pickDate(anchor) {
    const pop = floating(anchor, { label: TEXT.pick, className: "cal-picker", onClose: () => { pop.close(); popup = null; } });
    popup = { commit: () => pop.close(false), close: () => pop.close(false) };
    const box = document.createElement("div");
    pop.el.append(box);
    const picker = monthPicker(box, { day, first, today, onPick: (d) => { pop.close(false); popup = null; go(d, true); } });
    pop.place();
    picker.focus();
  }

  // ── writing ──
  async function write(action, { quiet = false } = {}) {
    try {
      const ok = await action();
      if (!ok && !quiet) toast(TEXT.changed, { kind: "error" });
      await reload(true);
      return ok;
    } catch (e) {
      console.error(e);
      toast(TEXT.failed, { kind: "error" });
      return false;
    }
  }
  const sheet = () => root.classList.contains("narrow");
  const undoAction = { label: tx("Undo"), run: () => write(() => store.undo()) };

  /** New values for an entry's occurrence; asks "this one or all" for a repeating event. */
  async function change(o, next, anchor) {
    if (o.kind === "task") {
      let raw = rewrite(o.raw, { title: next.title, date: next.date, end: next.date, tags: next.tags ?? o.tags });
      if (next.done != null && next.done !== o.done) raw = toggleDone(raw);
      return raw === o.raw || write(() => store.replace(o, raw));
    }
    const values = { title: next.title ?? o.title, date: next.date, end: next.end, time: next.time, endTime: next.endTime, repeat: next.repeat ?? o.repeat, until: next.until !== undefined ? next.until : o.until, tags: next.tags ?? o.tags };
    let how = "all";
    if (o.repeat && values.repeat === o.repeat && values.until === o.until) {
      how = await ask(anchor, TEXT.repeatEdit, [["one", TEXT.onlyThis], ["all", TEXT.allEvents]], sheet());
      if (!how) { draw(); return false; }
    }
    if (how === "one") {
      const single = rewrite(o.raw, { ...values, repeat: "", until: null, except: [] });
      return write(() => store.replace(o, addException(o.raw, iso(o.start)), single));
    }
    let series = { ...values, except: o.except };
    if (o.repeat && values.repeat) { // the whole series moves as far as this occurrence moved
      const moved = shiftSeries(o, iso(o.start), series);
      series = { ...moved, until: values.until === o.until ? moved.until : values.until };
    }
    const raw = rewrite(o.raw, series);
    return raw === o.raw || write(() => store.replace(o, raw));
  }
  async function remove(o, anchor) {
    if (o.kind === "created") return;
    let how = "all";
    if (o.repeat) {
      how = await ask(anchor, TEXT.repeatDelete, [["one", TEXT.onlyThis], ["all", TEXT.allEvents]], sheet());
      if (!how) return;
    }
    if (await write(() => (how === "one" ? store.replace(o, addException(o.raw, iso(o.start))) : store.remove(o)))) toast(TEXT.deleted, { icon: "trash", action: undoAction });
  }
  const toggle = (o) => write(() => store.replace(o, toggleDone(o.raw)));
  async function add(lines, where) {
    return write(async () => store.append(where, lines));
  }
  async function quickAdd(kind, text) {
    let line;
    if (kind === "task") line = formatTask(text, iso(day));
    else {
      const q = parseQuick(text);
      const next = q.endTime && q.endTime < q.time;
      line = formatEvent({ date: iso(day), end: iso(day + (next ? 1 : 0)), time: q.time, endTime: q.endTime, title: q.title, tags: [] });
    }
    return add([line], target());
  }
  function chooseTarget(anchor) {
    pickTarget(anchor, {
      notes: host.notes(), current: settings.get().calendarDaily ? null : settings.get().calendarNote || "Calendar", sheet: sheet(),
      onPick: (name) => { settings.set(name == null ? { calendarDaily: true } : { calendarDaily: false, calendarNote: name === "Calendar" ? "" : name }); panel.focus(); },
    });
  }
  async function openDaily(d) {
    const note = dailyNotes().get(d);
    if (note) return host.openAt(note.id, null);
    const id = await store.resolve({ daily: iso(d) });
    host.openAt(id, null);
  }

  // ── the editor popover ──
  function closePopup() { popup?.commit(); popup = null; }
  function edit(o, anchor) {
    closePopup();
    if (o.kind === "created") return host.openAt(o.note, null);
    popup = editEntry(anchor, { kind: o.kind, date: iso(o.start), end: iso(o.last), time: o.time, endTime: o.endTime, repeat: o.repeat, until: o.until, tags: o.tags, title: o.title, done: o.done }, {
      isNew: false, sheet: sheet(), first, today, tags: knownCalendars(), noteTitle: noteTitle(o.note),
      open: () => host.openAt(o.note, o.line),
      remove: (a) => remove(o, a),
      save: (v, extra, a) => { if (extra.color !== undefined && v.tags[0]) host.setTagColor(cleanTag(v.tags[0]), extra.color); change(o, v, a).then((ok) => ok && draw()); },
    });
  }
  function create(value, anchor) {
    closePopup();
    const where = target(toDay(value.date));
    popup = editEntry(anchor, { kind: "event", repeat: "", until: null, tags: [], title: "", done: false, time: null, endTime: null, ...value }, {
      isNew: true, sheet: sheet(), first, today, tags: knownCalendars(), notes: host.notes(), target: where.daily ? null : where.name,
      closed: () => stage.querySelector(".cal-new")?.remove(),
      save: (v, extra) => {
        if (extra.color !== undefined && v.tags[0]) host.setTagColor(v.tags[0], extra.color);
        const to = extra.target === (where.daily ? null : where.name) ? target(toDay(v.date)) : extra.target == null ? { daily: v.date } : { name: extra.target };
        add([formatEvent(v)], to);
      },
    });
  }

  // ── pointer and touch ──
  const openOf = (el) => Number(el.dataset.open);
  function onClick(e) {
    const t = e.target;
    if (drag?.moved) return;
    const note = t.closest("[data-open]");
    if (note) return host.openAt(openOf(note), null);
    const box = t.closest(".cal-box");
    if (box) { const o = entries.get(box.closest("[data-key]").dataset.key); return toggle(o); }
    const item = t.closest("[data-key]");
    if (item) {
      const cell = item.closest("[data-day]");
      if (cell) select(Number(cell.dataset.day));
      return edit(entries.get(item.dataset.key), item);
    }
    const more = t.closest("[data-more]");
    if (more) return setView("day", Number(more.dataset.more));
    const week = t.closest("[data-week]");
    if (week) return setView("week", Number(week.dataset.week));
    const month = t.closest("[data-month]");
    if (month) return setView("month", Number(month.dataset.month));
    const head = t.closest("[data-head]");
    if (head) return select(Number(head.dataset.head));
    const mini = t.closest("[data-mini]");
    if (mini) return select(Number(mini.dataset.mini), true);
    const cell = t.closest("[data-day]");
    if (cell) select(Number(cell.dataset.day), true);
  }
  function onDouble(e) {
    const t = e.target;
    const item = t.closest("[data-key]");
    if (item) {
      const o = entries.get(item.dataset.key);
      if (!o || t.closest(".cal-box")) return;
      popup?.close(); popup = null;
      return host.openAt(o.note, o.line < 0 ? null : o.line);
    }
    if (t.closest("button") && !t.closest("[data-mini], [data-head]")) return;
    const d = t.closest("[data-mini], [data-head]");
    if (d) return setView("day", Number(d.dataset.mini ?? d.dataset.head));
    const col = t.closest("[data-col]");
    if (col) {
      const min = Math.min(1380, snap(minuteAt(col, e.clientY), 30, Math.floor));
      return create({ date: iso(Number(col.dataset.day)), end: iso(Number(col.dataset.day)), time: hm(min), endTime: hm(min + 60) }, ghost(col, min, min + 60));
    }
    const cell = t.closest("[data-day]");
    if (cell) {
      if (t.closest(".cal-num")) return setView("day", Number(cell.dataset.day));
      const date = iso(Number(cell.dataset.day));
      create({ date, end: date }, cell);
    }
  }

  const snap = (min, to = 15, round = Math.round) => round(min / to) * to;
  const minuteAt = (col, y) => Math.max(0, Math.min(1440, (y - col.getBoundingClientRect().top) / HOUR * 60));
  const clockText = (min) => timeText(hm(Math.min(1439, min)));
  function ghost(col, from, to) {
    let g = col.querySelector(".cal-new");
    if (!g) { g = document.createElement("div"); g.className = "cal-new"; col.append(g); }
    g.style.top = from / 60 * HOUR + "px";
    g.style.height = Math.max(12, (to - from) / 60 * HOUR - 2) + "px";
    g.textContent = `${clockText(from)} – ${clockText(to)}`;
    return g;
  }

  function onDown(e) {
    if (e.button !== 0 || drag || e.target.closest("input, .cal-box, .cal-check, .cal-row-del, [data-open], [data-more]")) return;
    const item = e.target.closest("[data-key]");
    const o = item && entries.get(item.dataset.key);
    const grip = e.target.closest(".cal-grip");
    const cell = e.target.closest("[data-col], .cal-cell");
    if (item && (!o || o.kind === "created")) return;
    if (!item && (!cell || e.target.closest("button"))) return;
    const touch = e.pointerType === "touch";
    drag = { o, item, mode: grip ? "resize" : item ? "move" : "create", x: e.clientX, y: e.clientY, moved: false, armed: !touch, id: e.pointerId, cell, result: null };
    if (drag.mode === "create") drag.anchor = { day: Number(cell.dataset.day), min: "col" in cell.dataset ? snap(minuteAt(cell, e.clientY), 15, Math.floor) : null };
    else if (item.closest("[data-col]")) drag.offset = minuteAt(item.closest("[data-col]"), e.clientY) - minutes(o.time) - (Number(item.closest("[data-col]").dataset.day) - o.start) * 1440;
    else drag.from = Number(item.closest("[data-day]")?.dataset.day ?? day);
    // touch: a long press starts dragging, anything else stays a tap or a scroll
    if (touch) drag.press = setTimeout(() => { if (!drag) return; drag.armed = true; navigator.vibrate?.(8); (drag.item || drag.cell).classList.add("lifted"); }, 380);
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", cancelDrag);
    addEventListener("touchmove", holdScroll, { passive: false });
  }
  const holdScroll = (e) => { if (drag?.armed) e.preventDefault(); };
  function endDrag() {
    if (!drag) return null;
    const d = drag;
    clearTimeout(d.press);
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", cancelDrag);
    removeEventListener("touchmove", holdScroll);
    d.ghost?.remove();
    for (const el of root.querySelectorAll(".drop, .lifted, .dragged")) el.classList.remove("drop", "lifted", "dragged");
    drag = null;
    if (d.moved) { const stop = (e) => { e.stopPropagation(); e.preventDefault(); }; addEventListener("click", stop, { capture: true, once: true }); setTimeout(() => removeEventListener("click", stop, true), 30); }
    return d;
  }
  function cancelDrag() { const d = endDrag(); if (d?.moved) draw(); }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
    if (!drag.armed) { if (far > 9) endDrag(); return; }
    if (!drag.moved) {
      if (far < 5) return;
      drag.moved = true;
      closePopup();
      if (drag.mode === "move") {
        drag.ghost = drag.item.cloneNode(true);
        drag.ghost.classList.add("cal-drag");
        const r = drag.item.getBoundingClientRect();
        Object.assign(drag.ghost.style, { width: Math.min(r.width, 220) + "px", height: Math.min(r.height, 60) + "px", top: "0", left: "0" });
        drag.ghost.style.setProperty("--span", 1);
        root.append(drag.ghost);
        drag.item.classList.add("dragged");
      }
    }
    if (drag.ghost) drag.ghost.style.transform = `translate(${e.clientX + 8}px, ${e.clientY - 8}px)`;
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-col], .cal-cell");
    for (const el of root.querySelectorAll(".drop")) el.classList.remove("drop");
    drag.result = null;
    const scroll = stage.querySelector(".cal-scroll");
    if (scroll) { const r = scroll.getBoundingClientRect(); if (e.clientY > r.bottom - 24) scroll.scrollTop += 12; else if (e.clientY < r.top + 24 && e.clientY > r.top) scroll.scrollTop -= 12; }
    if (drag.mode === "create") {
      const a = drag.anchor;
      if (a.min != null) {
        const min = snap(minuteAt(drag.cell, e.clientY));
        const from = Math.min(a.min, min), to = Math.max(a.min + 15, min);
        drag.ghost = ghost(drag.cell, from, to);
        drag.result = { date: iso(a.day), end: iso(to >= 1440 ? a.day + 1 : a.day), time: hm(from), endTime: hm(to % 1440) };
      } else if (under && !("col" in under.dataset)) {
        const other = Number(under.dataset.day), from = Math.min(a.day, other), to = Math.max(a.day, other);
        for (const c of stage.querySelectorAll(".cal-cell")) c.classList.toggle("drop", Number(c.dataset.day) >= from && Number(c.dataset.day) <= to);
        drag.result = { date: iso(from), end: iso(to) };
      }
      return;
    }
    if (!under) return;
    const o = drag.o, at = Number(under.dataset.day), inColumn = "col" in under.dataset;
    if (drag.mode === "resize") {
      if (inColumn && o.time) {
        const start = (o.start * 1440) + minutes(o.time);
        const end = Math.max(start + 15, at * 1440 + snap(minuteAt(under, e.clientY)));
        const lastDay = Math.floor(end / 1440);
        drag.result = { date: iso(o.start), end: iso(end % 1440 ? lastDay : Math.max(o.start, lastDay)), time: o.time, endTime: hm(end % 1440) };
        ghost(under, lastDay > o.start ? 0 : minutes(o.time), end - lastDay * 1440 || 1440);
        drag.ghost = under.querySelector(".cal-new");
      } else {
        const end = Math.max(o.start, at);
        for (const c of stage.querySelectorAll(".cal-cell")) c.classList.toggle("drop", Number(c.dataset.day) >= o.start && Number(c.dataset.day) <= end);
        drag.result = { date: iso(o.start), end: iso(end), time: o.time, endTime: o.endTime };
      }
      return;
    }
    under.classList.add("drop");
    const span = o.last - o.start;
    if (inColumn && o.time && drag.offset != null) {
      const length = (span * 1440 + minutes(o.endTime || o.time) - minutes(o.time));
      const start = at * 1440 + Math.max(0, Math.min(1425, snap(minuteAt(under, e.clientY) - drag.offset)));
      const end = start + length;
      drag.result = { date: iso(Math.floor(start / 1440)), end: iso(Math.floor(end / 1440)), time: hm(start % 1440), endTime: o.endTime ? hm(end % 1440) : null };
      if (!o.endTime) drag.result.end = drag.result.date;
    } else {
      const delta = drag.from != null ? at - drag.from : at - o.start;
      drag.result = { date: iso(o.start + delta), end: iso(o.last + delta), time: o.time, endTime: o.endTime };
    }
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = endDrag();
    if (!d.moved) return;
    const r = d.result;
    if (!r) return draw();
    if (d.mode === "create") return create(r, r.time ? ghost(d.cell, minutes(r.time), r.endTime === "00:00" ? 1440 : minutes(r.endTime)) : stage.querySelector(`.cal-cell[data-day="${toDay(r.end)}"]`));
    const o = d.o;
    const next = o.kind === "task" ? { title: o.title, date: r.date } : r;
    change(o, next, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }).then((ok) => {
      if (ok && toDay(r.date) !== o.start) live.textContent = tx("Moved to {date}", { date: longDate(toDay(r.date)) });
      draw();
    });
  }

  // swipe: a horizontal trackpad gesture or finger turns the page once
  let pushed = 0, locked = false, quiet = 0, touchAt = null;
  function onWheel(e) {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || e.ctrlKey) return;
    e.preventDefault();
    clearTimeout(quiet);
    quiet = setTimeout(() => { pushed = 0; locked = false; }, 180);
    if (locked) return;
    pushed += e.deltaX;
    if (Math.abs(pushed) > 70) { locked = true; step(pushed > 0 ? 1 : -1); pushed = 0; }
  }
  const onTouchStart = (e) => { touchAt = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; };
  function onTouchEnd(e) {
    if (!touchAt || drag?.armed) return;
    const dx = e.changedTouches[0].clientX - touchAt.x, dy = e.changedTouches[0].clientY - touchAt.y;
    touchAt = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) { endDrag(); step(dx < 0 ? 1 : -1); }
  }

  // ── the day panel's rows ──
  function onPanelClick(e) {
    if (drag?.moved) return;
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.open) return host.openAt(openOf(t), null);
    if (t.dataset.toggle) return toggle(entries.get(t.dataset.toggle));
    if (t.dataset.del) return remove(entries.get(t.dataset.del), t);
    const o = entries.get(t.dataset.key);
    if (!o) return;
    if (o.kind === "task" && e.detail < 2) return inline(t, o);
    if (o.kind === "event") edit(o, t);
  }
  /** A task's text, edited where it stands. A second click soon after opens the note instead. */
  function inline(button, o) {
    const input = document.createElement("input");
    input.className = "cal-inline";
    input.type = "text";
    input.value = o.title;
    input.setAttribute("aria-label", TEXT.titleField);
    button.replaceWith(input);
    input.focus();
    let over = false;
    const opened = performance.now();
    const finish = async (save, refocus) => {
      if (over) return;
      over = true;
      const value = input.value.trim();
      input.replaceWith(button);
      if (save && value && value !== o.title) await change(o, { title: value, date: iso(o.start) });
      if (refocus) panel.list.querySelector(`[data-key="${o.key}"]`)?.focus();
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true, true); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false, true); }
    };
    input.onblur = () => finish(true, false);
    input.onmousedown = (e) => { if (e.detail === 2 && performance.now() - opened < 500) { e.preventDefault(); finish(false, false); host.openAt(o.note, o.line); } };
  }

  // ── keyboard ──
  function onKey(e) {
    if (popup && e.target.closest(".cal-pop")) return;
    const typing = e.target.matches("input");
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && !e.shiftKey) {
      const v = { 1: "day", 2: "week", 3: "month", 4: "year" }[e.key];
      if (v) { e.preventDefault(); setView(v); focusTarget()?.focus(); return; }
      if (typing) return;
      if (e.key.toLowerCase() === "z") { e.preventDefault(); if (store.canUndo()) write(() => store.undo()); return; }
      if (e.key.toLowerCase() === "t") { e.preventDefault(); go(today, true); return; }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); step(e.key === "ArrowLeft" ? -1 : 1); focusTarget()?.focus(); return; }
    }
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (typing) focusTarget()?.focus(); else close();
      return;
    }
    if (typing || e.defaultPrevented) return;
    const item = e.target.closest("[data-key]");
    const o = item && entries.get(item.dataset.key);
    if (o) {
      if (mod && e.key === "Enter") { e.preventDefault(); return host.openAt(o.note, o.line < 0 ? null : o.line); }
      if (e.key === " " && o.kind === "task" && !item.matches(".cal-row-title")) { e.preventDefault(); return toggle(o); }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); return remove(o, item); }
      if (e.altKey && /^Arrow/.test(e.key) && o.kind !== "created") { e.preventDefault(); return nudge(o, e.key, e.shiftKey, item); }
      if (/^Arrow(Up|Down)$/.test(e.key)) {
        const all = [...(item.closest("[data-day], .cal-day-list")?.querySelectorAll("[data-key]") || [])];
        e.preventDefault();
        return all[(all.indexOf(item) + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      }
    }
    if (mod || e.altKey) return;
    const onGrid = e.target.matches("[data-day], [data-mini]") || e.target === root;
    if (onGrid) {
      const week = view === "month" || view === "year" ? 7 : 0;
      const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -week, ArrowDown: week }[e.key];
      if (delta) { e.preventDefault(); return select(day + delta, true); }
      if (delta === 0 && e.target.matches("[data-col]")) { e.preventDefault(); const s = stage.querySelector(".cal-scroll"); s.scrollTop += e.key === "ArrowUp" ? -HOUR : HOUR; return; }
      if (e.key === "Home" || e.key === "End") { e.preventDefault(); return select(startOfWeek(day, first) + (e.key === "End" ? 6 : 0), true); }
      if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); step(e.key === "PageUp" ? -1 : 1); return focusTarget()?.focus(); }
      if (e.key === "Enter") { e.preventDefault(); return panel.focus(); }
    }
    // just start typing: the character lands in the day's input
    if (e.key.length === 1 && e.key !== " ") panel.focus();
  }
  function nudge(o, key, size, item) {
    const horizontal = key === "ArrowLeft" || key === "ArrowRight", sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
    const inTime = !!item.closest("[data-col]");
    let next = { date: iso(o.start), end: iso(o.last), time: o.time, endTime: o.endTime };
    if (inTime && !horizontal && o.time) {
      let start = o.start * 1440 + minutes(o.time), end = o.last * 1440 + minutes(o.endTime || hm(Math.min(1439, minutes(o.time) + 60)));
      if (size) end = Math.max(start + 15, end + sign * 15); else { start += sign * 15; end += sign * 15; }
      next = { date: iso(Math.floor(start / 1440)), end: iso(Math.floor(end / 1440)), time: hm(start % 1440), endTime: size || o.endTime ? hm(end % 1440) : null };
      if (next.endTime == null) next.end = next.date;
    } else {
      const delta = sign * (horizontal ? 1 : view === "month" ? 7 : 1);
      if (size && o.kind === "event") next.end = iso(Math.max(o.start, o.last + delta));
      else { next.date = iso(o.start + delta); next.end = iso(o.last + delta); }
    }
    change(o, o.kind === "task" ? { title: o.title, date: next.date } : next, item).then((ok) => {
      if (!ok) return;
      const d = toDay(next.date);
      select(d);
      live.textContent = tx("Moved to {date}", { date: longDate(d) });
      stage.querySelector(`[data-key="${o.note}-${o.line}-${d}"]`)?.focus();
    });
  }

  // ── options, import, export ──
  function options(anchor) {
    const pop = floating(anchor, { label: TEXT.options, className: "cal-menu", onClose: () => pop.close() });
    const s = settings.get();
    const row = (k, ic, label, checked) => `<button type="button" class="menu-item${checked ? " checked" : ""}" data-do="${k}"${checked == null ? "" : ` role="menuitemcheckbox" aria-checked="${checked}"`}><span class="m-icon">${icon(ic, 16)}</span><span class="m-label">${esc(label)}</span>${checked ? `<span class="m-check">${icon("check", 15)}</span>` : ""}</button>`;
    pop.el.innerHTML = row("created", "clock", TEXT.showCreated, s.calendarCreated) + row("weeks", "listNum", TEXT.weekNumbers, s.calendarWeekNumbers)
      + `<div class="menu-sep"></div>` + row("import", "folder", TEXT.importIcs) + row("export", "arrowRight", TEXT.exportIcs);
    pop.el.onclick = (e) => {
      const k = e.target.closest("[data-do]")?.dataset.do;
      if (!k) return;
      pop.close(k !== "import");
      if (k === "created") settings.set({ calendarCreated: !s.calendarCreated });
      else if (k === "weeks") settings.set({ calendarWeekNumbers: !s.calendarWeekNumbers });
      else if (k === "import") root.querySelector(".cal-file").click();
      else exportFile();
    };
    pop.place();
    pop.el.querySelector("button").focus();
  }
  async function importFile(file) {
    const ics = await import("./ics.js");
    let result;
    try {
      if (file.size > ics.MAX_BYTES) throw new Error("too large");
      result = ics.parseICS(await file.text());
    } catch (e) { console.warn(e); toast(TEXT.importFailed, { kind: "error" }); return; }
    const have = new Set(items.map((i) => i.raw));
    const lines = result.events.map((ev) => formatEvent(ev)).filter((l) => !have.has(l) && parseLine(l));
    if (lines.length && !(await add(lines, { name: settings.get().calendarNote || "Calendar" }))) return;
    const skipped = result.events.length - lines.length + result.skipped;
    const parts = [txn(lines.length, "{n} event imported", "{n} events imported")];
    if (skipped) parts.push(txn(skipped, "{n} skipped", "{n} skipped"));
    if (result.simplified) parts.push(txn(result.simplified, "{n} repeat rule not supported", "{n} repeat rules not supported"));
    toast(parts.join(" · "), lines.length ? { action: undoAction } : { kind: "info" });
    if (lines.length) { const next = parseLine(lines[0]); go(toDay(next.date)); }
  }
  async function exportFile() {
    if (!items.some((i) => i.kind === "event")) return toast(TEXT.nothingExport, { kind: "info" });
    const { formatICS } = await import("./ics.js");
    try {
      if (await invoke("calendar_export", { text: formatICS(items) })) toast(TEXT.exported);
    } catch (e) { console.error(e); toast(TEXT.failed, { kind: "error" }); }
  }

  // ── open and close ──
  function measure() {
    const w = root.clientWidth, next = w >= 800 ? "wide" : w >= 600 ? "medium" : "narrow";
    root.classList.toggle("wide", next === "wide");
    root.classList.toggle("narrow", next === "narrow");
    root.classList.toggle("tight", w < 900);
    // narrow day columns drop the time beside a title
    root.classList.toggle("slim", (w - (next === "wide" ? 272 : 0)) / 7 < 132);
    const s = `${w}x${root.clientHeight}`;
    if (s === size) return;
    const first = !size;
    size = s;
    if (!first && !drag) draw();
  }
  function tick() { // the time line, and "today" after midnight
    clearTimeout(clock);
    clock = setTimeout(() => {
      if (!open) return;
      if (localDay() !== today) draw();
      const now = new Date(), min = now.getHours() * 60 + now.getMinutes();
      for (const el of stage.querySelectorAll(".cal-now, .cal-now-label")) { el.style.top = min / 60 * HOUR + "px"; if (el.matches("b")) el.textContent = timeText(hm(min)); }
      tick();
    }, 60000 - (Date.now() % 60000) + 50);
  }
  async function show() {
    if (open) return;
    open = true;
    today = localDay(); day = today; scrollAt = null; signature = ""; size = "";
    build();
    app.append(root);
    app.classList.add("calendar-open");
    measure();
    resize = new ResizeObserver(() => measure());
    resize.observe(root);
    unsub = [onLanguageChange(() => { build(); draw(); }), settings.subscribe((_, changed) => { if (Object.keys(changed).some((k) => k.startsWith("calendar"))) draw(); })];
    tick();
    draw("view");
    await reload(true);
    if (open) focusTarget()?.focus({ preventScroll: true });
  }
  function close() {
    if (!open) return;
    endDrag();
    closePopup();
    open = false;
    clearTimeout(clock);
    resize?.disconnect();
    for (const u of unsub) u?.();
    for (const el of document.querySelectorAll(".cal-pop")) el.remove();
    app.classList.remove("calendar-open");
    root.remove();
    host.closed();
  }

  return {
    show, close,
    isOpen: () => open,
    refresh: () => { if (open) reload(); },
    /** For the selftest. */
    peek: () => ({ view, day, items, store, root }),
    go: (d, v) => (v ? setView(v, d) : go(d)),
  };
}
