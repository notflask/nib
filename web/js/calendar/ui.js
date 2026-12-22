// Shared pieces of the calendar view: words, date formatting, the small month grid and floating panels.
import { icon } from "../icons.js";
import { i18nObject, locale, tx } from "../i18n.js";
import { dayOf, iso, minutes, monthGrid, partsOf } from "./model.js";

export const TEXT = i18nObject("cal", {
  title: "Calendar", day: "Day", week: "Week", month: "Month", year: "Year", views: "View",
  today: "Today", prev: "Previous", next: "Next", close: "Close calendar", sidebar: "Show sidebar",
  pick: "Choose a date", options: "Calendar options", importIcs: "Import .ics file…", exportIcs: "Export .ics file…",
  showCreated: "Show notes by creation date", weekNumbers: "Week numbers", allDay: "All-day",
  events: "Events", tasks: "Tasks", created: "Created this day", dailyOpen: "Open daily note",
  dailyNew: "Create daily note", nothing: "Nothing planned", newTask: "New task…", newEvent: "New event, e.g. 14:00 Dentist",
  kindTask: "Task", kindEvent: "Event", kind: "What to add", add: "Add", target: "Save to", targetDaily: "Daily note of that day",
  findNote: "Find or name a note…", dayPanel: "Selected day",
  newEventTitle: "New event", editEvent: "Event", editTask: "Task", titleField: "Title", untitled: "(no title)",
  starts: "Starts", ends: "Ends", date: "Date", startTime: "Start time", endTime: "End time", repeat: "Repeat",
  never: "Never", daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly", until: "Until", forever: "Forever",
  calendarField: "Calendar", calendarHint: "Name (optional)", color: "Color", savedIn: "Note", openNote: "Open note",
  save: "Save", cancel: "Cancel", remove: "Delete",
  onlyThis: "Only this one", allEvents: "All events", repeatEdit: "Change a repeating event", repeatDelete: "Delete a repeating event",
  deleted: "Deleted", changed: "The note changed meanwhile. Nothing was written.", failed: "Could not save the change",
  badTime: "Enter a time like 14:30", importFailed: "This file could not be imported", exported: "Calendar exported",
  nothingExport: "There are no events to export",
  grid: "Arrow keys select a day. Type to add a task or event.", complete: "Complete task", resize: "Change length",
  prevMonth: "Previous month", nextMonth: "Next month",
});

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const formats = new Map();
function format(options) {
  const key = locale() + JSON.stringify(options);
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.DateTimeFormat(locale(), { timeZone: "UTC", calendar: "gregory", ...options })));
  return f;
}
const at = (day) => day * 864e5;
export const dateText = (day, options) => format(options).format(at(day));
export const longDate = (day) => dateText(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const shortDate = (day) => dateText(day, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
export const monthName = (y, m, style = "long") => dateText(dayOf(y, m, 1), { month: style });
export const timeText = (time) => format({ hour: "numeric", minute: "2-digit" }).format(minutes(time) * 6e4);
export const hourText = (h) => format({ hour: "numeric" }).format(h * 36e5);
export const rangeText = (o) => (!o.time ? TEXT.allDay : o.endTime ? `${timeText(o.time)} – ${timeText(o.endTime)}` : timeText(o.time));

export const iconButton = (cls, name, label, size = 16) => `<button type="button" class="${cls}" aria-label="${esc(label)}" title="${esc(label)}">${icon(name, size)}</button>`;

/** The small month used by the date picker and the year view. marks(day) -> class names. */
export function miniMonth(y, m, first, { today, selected, has = () => false, tab = -1 }) {
  const weeks = monthGrid(y, m, first);
  const head = weeks[0].map((d) => `<span role="columnheader" aria-label="${esc(dateText(d, { weekday: "long" }))}">${esc(dateText(d, { weekday: "narrow" }))}</span>`).join("");
  const rows = weeks.map((w) => `<div class="cal-mini-row" role="row">${w.map((d) => {
    const p = partsOf(d);
    if (p.m !== m) return `<span role="gridcell"></span>`;
    const cls = [d === today && "today", d === selected && "selected", has(d) && "has"].filter(Boolean).join(" ");
    return `<button type="button" role="gridcell" class="${cls}" data-mini="${d}" tabindex="${d === tab ? 0 : -1}" aria-selected="${d === selected}"${d === today ? ' aria-current="date"' : ""} aria-label="${esc(longDate(d))}">${p.d}</button>`;
  }).join("")}</div>`).join("");
  return `<div class="cal-mini" role="grid" aria-label="${esc(monthName(y, m) + " " + y)}"><div class="cal-mini-row cal-mini-head" role="row">${head}</div>${rows}</div>`;
}

/** A month picker with arrows, mounted into `box`. */
export function monthPicker(box, { day, first, today, onPick }) {
  let { y, m } = partsOf(day), focus = day;
  const draw = (refocus) => {
    box.innerHTML = `<div class="cal-pick-head">${iconButton("cal-pick-btn", "arrowLeft", TEXT.prevMonth, 15)}<span aria-live="polite">${esc(monthName(y, m))} ${y}</span>${iconButton("cal-pick-btn", "arrowRight", TEXT.nextMonth, 15)}</div>`
      + miniMonth(y, m, first, { today, selected: day, tab: partsOf(focus).m === m ? focus : dayOf(y, m, 1) });
    const [prev, next] = box.querySelectorAll(".cal-pick-btn");
    const step = (n) => () => { const t = y * 12 + m - 1 + n; y = Math.floor(t / 12); m = t - y * 12 + 1; draw(); box.querySelectorAll(".cal-pick-btn")[n < 0 ? 0 : 1].focus(); };
    prev.onclick = step(-1); next.onclick = step(1);
    if (refocus) box.querySelector(`[data-mini="${focus}"]`)?.focus();
  };
  box.onclick = (e) => { const b = e.target.closest("[data-mini]"); if (b) onPick(Number(b.dataset.mini)); };
  box.onkeydown = (e) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!delta || !e.target.dataset.mini) return;
    e.preventDefault(); e.stopPropagation();
    focus = Number(e.target.dataset.mini) + delta;
    ({ y, m } = partsOf(focus));
    draw(true);
  };
  draw();
  return { focus: () => box.querySelector(`[data-mini][tabindex="0"]`)?.focus(), iso: () => iso(focus) };
}

/**
 * A floating glass panel beside `anchor` (a sheet on phones). Esc calls onClose("cancel"), a press outside
 * onClose("away"); the owner calls close() itself.
 */
export function floating(anchor, { label, className = "", sheet = false, onClose }) {
  const back = document.activeElement;
  const el = document.createElement("div");
  el.className = `cal-pop ext-view ${className}`; // ext-view: its keys are its own, not app shortcuts
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", label);
  el.tabIndex = -1;
  if (sheet) el.classList.add("sheet-pop");
  document.body.append(el);
  const rect = anchor?.getBoundingClientRect?.() || anchor; // the anchor may be re-rendered while the panel is open
  const place = () => {
    if (sheet || !rect) return;
    const w = el.offsetWidth, h = el.offsetHeight, gap = 8;
    let left = rect.right + gap;
    if (left + w > innerWidth - 12) left = rect.left - w - gap;
    let top = rect.top - 8;
    if (left < 12) { left = Math.max(12, Math.min(rect.left, innerWidth - w - 12)); top = rect.bottom + gap + h > innerHeight ? rect.top - h - gap : rect.bottom + gap; }
    el.style.left = left + "px";
    el.style.top = Math.max(12, Math.min(top, innerHeight - h - 12)) + "px";
  };
  const away = (e) => { if (!el.contains(e.target) && !e.target.closest?.(".cal-pop")) onClose("away"); };
  const armed = setTimeout(() => document.addEventListener("pointerdown", away, true));
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose("cancel"); }
    if (e.key === "Tab") { // keep the focus inside
      const all = [...el.querySelectorAll("button, input")].filter((x) => !x.disabled && x.offsetParent && x.tabIndex >= 0);
      const edge = e.shiftKey ? all[0] : all.at(-1);
      if (edge && (document.activeElement === edge || document.activeElement === el)) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
    }
  });
  return {
    el, place,
    close(refocus = true) {
      clearTimeout(armed);
      document.removeEventListener("pointerdown", away, true);
      const had = el.contains(document.activeElement) || document.activeElement === document.body;
      el.remove();
      if (refocus && had && back?.isConnected) back.focus?.({ preventScroll: true });
    },
  };
}

/** A tiny question with a few answers; resolves to the chosen key or null. */
export function ask(anchor, title, options, sheet) {
  return new Promise((resolve) => {
    const done = (v) => { pop.close(); resolve(v); };
    const pop = floating(anchor, { label: title, className: "cal-ask", sheet, onClose: () => done(null) });
    const button = (k, l, ic, cls = "") => `<button type="button" class="cal-btn${cls}" data-k="${k}">${icon(ic, 16)}<span>${esc(l)}</span></button>`;
    pop.el.innerHTML = `<p><i class="cal-badge">${icon("restore", 18)}</i>${esc(title)}</p>${options.map(([k, l]) => button(k, l, k === "one" ? "calendar" : "layers")).join("")}${button("", TEXT.cancel, "close", " quiet")}`;
    pop.el.onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) done(b.dataset.k || null); };
    pop.place();
    pop.el.querySelector("button").focus();
  });
}

/** Choose the note new entries go to: an existing one, a new name, or the day's daily note. */
export function pickTarget(anchor, { notes, current, sheet, onPick }) {
  const pop = floating(anchor, { label: TEXT.target, className: "cal-targets", sheet, onClose: () => pop.close() });
  pop.el.innerHTML = `<input class="s-input" type="text" aria-label="${esc(TEXT.findNote)}" placeholder="${esc(TEXT.findNote)}" spellcheck="false" autocomplete="off"><div class="cal-target-list"></div>`;
  const input = pop.el.querySelector("input"), list = pop.el.querySelector(".cal-target-list");
  const row = (key, ic, label, on) => `<button type="button" class="menu-item${on ? " checked" : ""}" data-target="${esc(key)}"><span class="m-icon">${icon(ic, 15)}</span><span class="m-label">${esc(label)}</span></button>`;
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const hits = notes.filter((n) => n.title.toLowerCase().includes(q)).sort((a, b) => b.modified - a.modified).slice(0, 7);
    const exact = notes.some((n) => n.title.toLowerCase() === q);
    list.innerHTML = (q ? "" : row("daily", "sun", TEXT.targetDaily, current === null) + row("name:" + (current || "Calendar"), "calendar", current || "Calendar", current !== null))
      + hits.filter((n) => q || n.title !== current).map((n) => row("name:" + n.title, "notes", n.title, false)).join("")
      + (q && !exact ? row("name:" + input.value.trim(), "plus", `${tx("New note")}: ${input.value.trim()}`, false) : "");
    pop.place();
  };
  const choose = (key) => { pop.close(); onPick(key === "daily" ? null : key.slice(5)); };
  input.oninput = draw;
  input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); const b = list.querySelector("[data-target]"); if (b) choose(b.dataset.target); } };
  list.onclick = (e) => { const b = e.target.closest("[data-target]"); if (b) choose(b.dataset.target); };
  draw();
  input.focus();
}
