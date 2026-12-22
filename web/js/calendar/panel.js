// The selected day: what is on it, and one input that is always ready for the next task or event.
import { icon } from "../icons.js";
import { txn } from "../i18n.js";
import { parseQuick } from "./model.js";
import { TEXT, dateText, esc, iconButton, longDate, rangeText, timeText } from "./ui.js";

/**
 * on: { add(kind, text), pickTarget(anchor), daily(anchor), note(id), openSettings }
 * The list is redrawn on every change; the composer is not, so typing is never interrupted.
 */
export function createPanel(box, on) {
  box.innerHTML = `<div class="cal-day-head"></div><div class="cal-day-list" role="list"></div>
    <form class="cal-compose" novalidate>
      <div class="cal-kind" role="radiogroup" aria-label="${esc(TEXT.kind)}"><button type="button" role="radio" data-kind="task">${icon("tasks", 15)}${esc(TEXT.kindTask)}</button><button type="button" role="radio" data-kind="event">${icon("calendar", 15)}${esc(TEXT.kindEvent)}</button></div>
      <div class="cal-entry"><input class="cal-input" type="text" autocomplete="off" enterkeyhint="done">${iconButton("cal-add", "plus", TEXT.add, 17)}</div>
      <button type="button" class="cal-target" aria-haspopup="dialog">${icon("arrowRight", 13)}<span></span></button>
    </form>`;
  const head = box.querySelector(".cal-day-head"), list = box.querySelector(".cal-day-list"), form = box.querySelector("form");
  const input = form.querySelector("input"), add = form.querySelector(".cal-add"), target = form.querySelector(".cal-target");
  let chosen = null, busy = false; // chosen: the user's Task/Event pick for this entry
  let preferred = "task";

  const kind = () => chosen || (parseQuick(input.value).time ? "event" : preferred);
  function sync() {
    const k = kind();
    for (const b of form.querySelectorAll("[data-kind]")) { b.setAttribute("aria-checked", String(b.dataset.kind === k)); b.tabIndex = b.dataset.kind === k ? 0 : -1; }
    input.placeholder = k === "task" ? TEXT.newTask : TEXT.newEvent;
    input.setAttribute("aria-label", input.placeholder);
    add.disabled = !input.value.trim();
  }
  form.querySelector(".cal-kind").addEventListener("click", (e) => { const b = e.target.closest("[data-kind]"); if (!b) return; chosen = preferred = b.dataset.kind; sync(); input.focus(); });
  form.querySelector(".cal-kind").addEventListener("keydown", (e) => {
    if (!/^Arrow/.test(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    chosen = preferred = kind() === "task" ? "event" : "task"; sync();
    form.querySelector(`[data-kind="${chosen}"]`).focus();
  });
  input.addEventListener("input", sync);
  target.addEventListener("click", () => on.pickTarget(target));
  form.addEventListener("submit", submit);
  add.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) submit(e); });

  async function submit(e) {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    const k = kind();
    input.value = ""; chosen = null; sync();
    if (!(await on.add(k, text)) && !input.value) { input.value = text; sync(); } // not written: give the text back
    busy = false;
    input.focus({ preventScroll: true });
  }

  const row = (o) => {
    const k = o.key, color = `style="--c:${o.color}"`;
    if (o.kind === "created") return `<div role="listitem" class="cal-row created">${icon("notes", 14)}<button type="button" class="cal-row-title" data-open="${o.note}">${esc(o.title)}</button></div>`;
    const task = o.kind === "task";
    return `<div role="listitem" class="cal-row ${o.kind}${o.done ? " done" : ""}" ${color}>${task
      ? `<button type="button" class="cal-check${o.done ? " on" : ""}" role="checkbox" aria-checked="${o.done}" data-toggle="${k}" aria-label="${esc(TEXT.complete + ": " + o.title)}">${icon("check", 12)}</button>`
      : `<span class="cal-row-time">${o.time ? esc(timeText(o.time)) + (o.endTime ? `<small>${esc(timeText(o.endTime))}</small>` : "") : `<small>${esc(TEXT.allDay)}</small>`}</span>`}
      <button type="button" class="cal-row-title" data-key="${k}" aria-label="${esc((task ? "" : rangeText(o) + ", ") + (o.title || TEXT.untitled))}">${esc(o.title || TEXT.untitled)}${o.tags[0] ? `<small>${esc(o.tags[0])}</small>` : ""}</button>
      ${iconButton("cal-row-del", "trash", TEXT.remove, 14).replace("<button", `<button data-del="${k}"`)}</div>`;
  };

  return {
    input, list,
    /** info: { day, today, entries, daily: note | null, target: label } */
    render({ day, today, entries, daily, label }) {
      head.innerHTML = `<div><h2>${esc(dateText(day, { weekday: "long" }))}${day === today ? ` <em>${esc(TEXT.today)}</em>` : ""}</h2><p>${esc(dateText(day, { day: "numeric", month: "long", year: "numeric" }))}</p></div>
        ${iconButton("cal-daily-btn" + (daily ? " has" : ""), daily ? "notes" : "compose", daily ? TEXT.dailyOpen : TEXT.dailyNew, 17)}`;
      head.querySelector("button").onclick = () => on.daily();
      const events = entries.filter((o) => o.kind === "event"), tasks = entries.filter((o) => o.kind === "task"), created = entries.filter((o) => o.kind === "created");
      const group = (ic, title, items) => (items.length ? `<h3>${icon(ic, 14)}${esc(title)}</h3>${items.map(row).join("")}` : "");
      // keep an inline edit and the keyboard position across redraws
      const focused = list.contains(document.activeElement) ? document.activeElement.closest("[data-key],[data-toggle]") : null;
      if (!list.querySelector(".cal-inline")) {
        list.innerHTML = entries.length ? group("calendar", TEXT.events, events) + group("tasks", TEXT.tasks, tasks) + group("notes", TEXT.created, created) : `<p class="cal-empty">${esc(TEXT.nothing)}</p>`;
        if (focused) list.querySelector(focused.dataset.key ? `[data-key="${focused.dataset.key}"]` : `[data-toggle="${focused.dataset.toggle}"]`)?.focus();
      }
      list.setAttribute("aria-label", `${longDate(day)}, ${txn(events.length, "{n} event", "{n} events")}, ${txn(tasks.length, "{n} task", "{n} tasks")}`);
      target.querySelector("span").textContent = label;
      target.setAttribute("aria-label", `${TEXT.target}: ${label}`);
      sync();
    },
    focus() { input.focus({ preventScroll: true }); },
  };
}
