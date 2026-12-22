// The start page: greeting, a line to write something down, today and the next days, recent and pinned notes.
import { icon } from "../icons.js";
import { i18nObject, locale, tx } from "../i18n.js";
import { toast } from "../toast.js";
import * as settings from "../settings.js";
import { api } from "../api.js";
import { iso, localDay, toDay, toggleDone } from "../calendar/model.js";
import { createStore, eventsAndTasksBetween } from "../calendar/data.js";
import { dateText, esc, floating, longDate, TEXT as CAL, timeText } from "../calendar/ui.js";
import { pickDate, TEXT as DATE } from "../tasks/date-pop.js";
import { createView } from "./view-shell.js";
import { greetingKey, moved, sections } from "./model.js";

export const TEXT = i18nObject("home", {
  title: "Home", close: "Close home", customize: "Customize", shown: "Show", up: "Move up", down: "Move down",
  morning: "Good morning", day: "Good afternoon", evening: "Good evening", night: "Good night",
  today: "Today", upcoming: "Next days", recent: "Recently edited", pinned: "Pinned",
  allTasks: "All tasks", calendar: "Open calendar", overdue: "Overdue",
  freeToday: "Nothing planned for today", freeDays: "The next seven days are free", noRecent: "Your notes will appear here", noPinned: "Pin a note to keep it at hand", newNote: "New note",
  nothingShown: "All sections are hidden",
  capture: "Write something down…", captureTask: "Task", captureNote: "Note", captureKind: "What to write", add: "Add",
  added: "Task added", created: "Note created", open: "Open", failed: "Could not save",
});
const ICONS = { today: "sun", upcoming: "calendar", recent: "clock", pinned: "pin" };
const RECENT = 6, DAYS = 7, OVERDUE_DAYS = 30, UPCOMING_ROWS = 10;

/** host: the calendar's host plus openAt, openCalendar(), openTasks(), newNote(), relTime(ms), folderLabel(f), noteIcon(folder) */
export function createHome(host) {
  const store = createStore(host);
  let entries = [], signature = "", loading = 0, body, unsub = null, day = localDay(), clock = 0;
  let kind = "task", due = null; // the capture line
  let rows = new Map();

  async function reload(force = false) {
    const seq = ++loading;
    const today = localDay();
    const found = await eventsAndTasksBetween(today - OVERDUE_DAYS, today + DAYS);
    if (seq !== loading || !view.isOpen()) return;
    const live = new Set(host.notes().map((n) => n.id));
    entries = found.filter((o) => live.has(o.note));
    const sig = JSON.stringify([today, entries, host.notes().map((n) => [n.id, n.title, n.modified, n.pinned, n.excerpt, n.folder])]);
    if (sig === signature && !force) return;
    signature = sig;
    day = today;
    draw();
  }

  const dayName = (d) => (d === day + 1 ? DATE.tomorrow : dateText(d, { weekday: "long", day: "numeric", month: "short" }));
  function entry(o) {
    const key = `${o.note}-${o.line}-${o.start}`;
    rows.set(key, o);
    const late = o.kind === "task" && o.start < day && !o.done;
    const lead = o.kind === "task"
      ? `<button type="button" class="cal-check${o.done ? " on" : ""}" role="checkbox" aria-checked="${o.done}" data-toggle="${key}" aria-label="${esc(o.title)}">${icon("check", 12)}</button>`
      : `<span class="home-lead">${icon("calendar", 14)}</span>`;
    const when = late ? dateText(o.start, { day: "numeric", month: "short" }) : o.time ? timeText(o.time) : "";
    return `<li class="home-entry${o.done ? " done" : ""}${late ? " late" : ""}">${lead}<button type="button" class="home-entry-title" data-jump="${key}">${esc(o.title || CAL.untitled)}</button>${when ? `<span class="home-when">${esc(when)}</span>` : ""}</li>`;
  }
  const empty = (ic, text, button = "") => `<div class="view-empty"><i>${icon(ic, 22)}</i><p>${esc(text)}</p>${button}</div>`;
  const action = (act, ic, label) => `<button type="button" class="view-icon" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}">${icon(ic, 16)}</button>`;
  const noteRow = (n) => `<li><button type="button" class="home-note" data-note="${n.id}">${host.noteIcon(n.folder)}<span class="home-note-text"><b>${esc(n.title)}</b>${n.excerpt ? `<small>${esc(n.excerpt)}</small>` : ""}</span><span class="home-when">${esc(host.relTime(n.modified))}</span></button></li>`;

  const SECTION = {
    today() {
      const late = entries.filter((o) => o.kind === "task" && !o.done && o.start < day);
      const now = entries.filter((o) => o.start <= day && o.last >= day);
      const list = [...now, ...late];
      return { count: list.filter((o) => !o.done).length, actions: action("tasks", "tasks", TEXT.allTasks),
        body: list.length ? `<ul>${now.map(entry).join("")}</ul>${late.length ? `<h3>${icon("clock", 13)}${esc(TEXT.overdue)}</h3><ul>${late.map(entry).join("")}</ul>` : ""}` : empty("sun", TEXT.freeToday) };
    },
    upcoming() {
      const list = entries.filter((o) => o.start > day && !o.done);
      let html = "", last = null;
      for (const o of list.slice(0, UPCOMING_ROWS)) {
        if (o.start !== last) html += `${last == null ? "" : "</ul>"}<h3>${esc(dayName(o.start))}</h3><ul>`;
        last = o.start;
        html += entry(o);
      }
      const rest = list.length - UPCOMING_ROWS;
      return { count: list.length, actions: action("calendar", "calendar", TEXT.calendar),
        body: list.length ? html + "</ul>" + (rest > 0 ? `<button type="button" class="view-btn" data-act="calendar">${icon("arrowRight", 14)}+${rest}</button>` : "") : empty("calendar", TEXT.freeDays) };
    },
    recent() {
      const list = [...host.notes()].sort((a, b) => b.modified - a.modified).slice(0, RECENT);
      return { body: list.length ? `<ul>${list.map(noteRow).join("")}</ul>` : empty("notes", TEXT.noRecent, `<button type="button" class="view-btn" data-act="new">${icon("plus", 14)}${esc(TEXT.newNote)}</button>`) };
    },
    pinned() {
      const list = host.notes().filter((n) => n.pinned).sort((a, b) => b.modified - a.modified);
      return { count: list.length, body: list.length ? `<ul>${list.map(noteRow).join("")}</ul>` : empty("pin", TEXT.noPinned) };
    },
  };

  function draw() {
    if (!view.isOpen()) return;
    const focused = body.contains(document.activeElement) ? document.activeElement : null;
    const at = focused && ["toggle", "jump", "note", "act"].map((k) => focused.dataset[k] && `[data-${k}="${focused.dataset[k]}"]`).find(Boolean);
    rows = new Map();
    const { homeOrder, homeHidden } = settings.get();
    body.querySelector(".home-hello h2").textContent = TEXT[greetingKey(new Date().getHours())];
    body.querySelector(".home-hello p").textContent = longDate(day);
    const shown = sections(homeOrder, homeHidden).filter((s) => s.on);
    body.querySelector(".home-grid").innerHTML = shown.length ? shown.map(({ id }) => {
      const s = SECTION[id]();
      return `<section class="view-card home-${id}"><h2>${icon(ICONS[id], 16)}<span>${esc(TEXT[id])}</span>${s.count ? `<i class="view-pill">${s.count}</i>` : ""}<span class="view-space"></span>${s.actions || ""}</h2>${s.body}</section>`;
    }).join("") : empty("eyeOff", TEXT.nothingShown);
    if (at) body.querySelector(".home-grid " + at)?.focus({ preventScroll: true });
  }

  // ── capture ──
  function syncCapture() {
    const form = body.querySelector(".home-capture");
    for (const b of form.querySelectorAll("[data-kind]")) b.setAttribute("aria-checked", String(b.dataset.kind === kind));
    const date = form.querySelector(".home-due");
    date.hidden = kind !== "task";
    date.classList.toggle("on", !!due);
    date.querySelector("span").textContent = !due ? DATE.none : toDay(due) === day ? DATE.today : toDay(due) === day + 1 ? DATE.tomorrow : dateText(toDay(due), { day: "numeric", month: "short" });
    form.querySelector(".home-add").disabled = !form.querySelector("input").value.trim();
  }
  let busy = false;
  async function capture(e) {
    e.preventDefault();
    const input = body.querySelector(".home-capture input");
    const text = input.value.replace(/\s+/g, " ").trim();
    if (!text || busy) return;
    if (host.readOnly()) return toast(TEXT.failed, { kind: "error" });
    busy = true;
    input.value = "";
    try {
      if (kind === "note") {
        await host.flush();
        const id = await api.create("", text);
        await host.refresh();
        toast(TEXT.created, { action: { label: TEXT.open, run: () => host.openAt(id, null) } });
      } else {
        const s = settings.get();
        const target = s.calendarDaily ? { daily: due || iso(day) } : { name: s.calendarNote || "Calendar" };
        if (!(await store.append(target, [`- [ ] ${text}${due ? " @" + due : ""}`]))) throw new Error("not written");
        toast(TEXT.added, { action: { label: tx("Undo"), run: async () => { if (await store.undo()) await reload(true); } } });
      }
      due = null;
    } catch (err) {
      console.error(err);
      input.value = text;
      toast(TEXT.failed, { kind: "error" });
    }
    busy = false;
    await reload(true);
    if (view.isOpen()) { syncCapture(); input.focus({ preventScroll: true }); }
  }

  function customize(anchor) {
    const pop = floating(anchor, { label: TEXT.customize, className: "home-custom", sheet: document.documentElement.dataset.layout === "narrow", onClose: () => pop.close() });
    const paint = (focus) => {
      const { homeOrder, homeHidden } = settings.get();
      const all = sections(homeOrder, homeHidden);
      pop.el.innerHTML = all.map((s, i) => `<div class="home-custom-row" data-id="${s.id}">${icon(ICONS[s.id], 16)}<span>${esc(TEXT[s.id])}</span>
        <button type="button" class="view-icon" data-move="-1" aria-label="${esc(TEXT.up)}" ${i ? "" : "disabled"}>${icon("arrowUp", 14)}</button>
        <button type="button" class="view-icon" data-move="1" aria-label="${esc(TEXT.down)}" ${i < all.length - 1 ? "" : "disabled"}>${icon("arrowDown", 14)}</button>
        <button type="button" class="switch" role="switch" aria-checked="${s.on}" aria-label="${esc(TEXT.shown + ": " + TEXT[s.id])}"></button></div>`).join("");
      pop.place();
      (pop.el.querySelector(focus || "button:not(:disabled)") || pop.el.querySelector("button:not(:disabled)"))?.focus();
    };
    pop.el.onclick = (e) => {
      const b = e.target.closest("button"), id = e.target.closest("[data-id]")?.dataset.id;
      if (!b || !id) return;
      const s = settings.get();
      if (b.dataset.move) settings.set({ homeOrder: moved(s.homeOrder, id, +b.dataset.move) });
      else settings.set({ homeHidden: b.getAttribute("aria-checked") === "true" ? [...s.homeHidden, id] : s.homeHidden.filter((x) => x !== id) });
      paint(`[data-id="${id}"] ${b.dataset.move ? `[data-move="${b.dataset.move}"]:not(:disabled)` : ".switch"}`);
    };
    paint();
  }

  function onClick(e) {
    const b = e.target.closest("button");
    if (!b) return;
    const { toggle, jump, note, act } = b.dataset;
    if (note != null) return host.openAt(+note, null);
    if (jump) { const o = rows.get(jump); return host.openAt(o.note, o.line); }
    if (toggle) {
      const o = rows.get(toggle);
      return store.replace(o, toggleDone(o.raw)).then((ok) => { if (!ok) toast(CAL.changed, { kind: "info" }); }, (err) => { console.error(err); toast(TEXT.failed, { kind: "error" }); }).then(() => reload(true));
    }
    if (act === "tasks") host.openTasks();
    else if (act === "calendar") host.openCalendar();
    else if (act === "new") host.newNote();
  }

  const tick = () => { // greeting and "today" after midnight
    clearTimeout(clock);
    clock = setTimeout(() => { if (view.isOpen()) { reload(true); tick(); } }, 3600000 - (Date.now() % 3600000) + 50);
  };

  const view = createView(host, {
    name: "home",
    title: () => TEXT.title,
    labels: () => ({ sidebar: CAL.sidebar, close: TEXT.close }),
    actions: () => `<button type="button" class="view-btn home-customize" aria-haspopup="dialog">${icon("sliders", 15)}<span>${esc(TEXT.customize)}</span></button>`,
    mount(el, bar) {
      body = el;
      body.innerHTML = `<div class="home-hello"><h2></h2><p></p></div>
        <form class="home-capture" novalidate>
          <div class="home-line">${icon("pen", 18)}<input type="text" placeholder="${esc(TEXT.capture)}" aria-label="${esc(TEXT.capture)}" autocomplete="off" enterkeyhint="done"><button type="submit" class="home-add" aria-label="${esc(TEXT.add)}" title="${esc(TEXT.add)}">${icon("plus", 18)}</button></div>
          <div class="home-options"><div class="view-seg" role="radiogroup" aria-label="${esc(TEXT.captureKind)}"><button type="button" role="radio" data-kind="task">${icon("tasks", 14)}<span>${esc(TEXT.captureTask)}</span></button><button type="button" role="radio" data-kind="note">${icon("notes", 14)}<span>${esc(TEXT.captureNote)}</span></button></div>
          <button type="button" class="task-chip home-due" aria-haspopup="dialog">${icon("calendar", 15)}<span></span>${icon("chevronDown", 13)}</button></div>
        </form>
        <div class="home-grid"></div>`;
      bar.querySelector(".home-customize").onclick = (e) => customize(e.currentTarget);
      const form = body.querySelector("form");
      form.onsubmit = capture;
      form.querySelector("input").oninput = syncCapture;
      form.querySelector(".view-seg").onclick = (e) => { const b = e.target.closest("[data-kind]"); if (b) { kind = b.dataset.kind; syncCapture(); form.querySelector("input").focus(); } };
      form.querySelector(".home-due").onclick = (e) => pickDate(e.currentTarget, due || "", (d) => { due = d; syncCapture(); });
      body.querySelector(".home-grid").onclick = onClick;
      syncCapture();
    },
    draw: () => { draw(); syncCapture(); },
    opened() {
      signature = "";
      due = null;
      day = localDay();
      unsub = settings.subscribe((_, changed) => { if (changed.homeOrder || changed.homeHidden) draw(); });
      tick();
      draw();
      return reload(true);
    },
    closed() { unsub?.(); clearTimeout(clock); },
  });

  return { show: view.show, close: view.close, isOpen: view.isOpen, refresh: () => { if (view.isOpen()) reload(); } };
}
