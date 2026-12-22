// The small panel that sets a task's date: three quick choices and the calendar's month.
import { icon } from "../icons.js";
import { i18nObject, locale } from "../i18n.js";
import { firstDayOfWeek, iso, localDay, toDay } from "../calendar/model.js";
import { esc, floating, monthPicker } from "../calendar/ui.js";

export const TEXT = i18nObject("datePop", { title: "Due date", today: "Today", tomorrow: "Tomorrow", nextWeek: "Next week", none: "No date" });

/** onPick("YYYY-MM-DD" | null). */
export function pickDate(anchor, current, onPick) {
  const today = localDay();
  const pop = floating(anchor, { label: TEXT.title, className: "task-date-pop", sheet: document.documentElement.dataset.layout === "narrow", onClose: () => pop.close() });
  const quick = (value, ic, label) => `<button type="button" class="menu-item" data-date="${value}"><span class="m-icon">${icon(ic, 16)}</span><span class="m-label">${esc(label)}</span></button>`;
  pop.el.innerHTML = quick(iso(today), "sun", TEXT.today) + quick(iso(today + 1), "arrowRight", TEXT.tomorrow) + quick(iso(today + 7), "calendar", TEXT.nextWeek) + quick("", "close", TEXT.none)
    + `<div class="menu-sep"></div><div class="task-month"></div>`;
  const choose = (value) => { pop.close(); onPick(value || null); };
  pop.el.onclick = (e) => { const b = e.target.closest("[data-date]"); if (b) choose(b.dataset.date); };
  monthPicker(pop.el.querySelector(".task-month"), { day: toDay(current) ?? today, first: firstDayOfWeek(locale()), today, onPick: (d) => choose(iso(d)) });
  pop.place();
  pop.el.querySelector("button").focus();
}
