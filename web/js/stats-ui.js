import { invoke } from "@tauri-apps/api/core";
import { el } from "./history-ui.js";
import { i18nObject, f, tx, txn, locale } from "./i18n.js";

export const TEXT = i18nObject("stats-ui", {
  title:"Activity", notes:"Notes created", tasks:"Tasks completed", current:"Current streak",
  best:"Longest streak", day:"day", days:"days", year:"52 weeks", hint:"Weeks start on Monday. Create a note or complete a task to continue your daily streak.",
});
const DAY = 86400000;
function localDay(time) {
  const d = new Date(time);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
}
function aggregate(notes, log, now) {
  const today = localDay(now);
  const start = today - (today + 3) % 7 - 51 * 7;
  const weeks = Array.from({length:52}, (_, i) => ({day:start + i * 7, notes:0, tasks:0}));
  const days = new Set();
  function add(time, kind, n) {
    const day = localDay(time);
    if (!time || day > today || !n) return;
    days.add(day);
    if (day >= start) weeks[Math.floor((day - start) / 7)][kind] += n;
  }
  for (const n of notes) add(n.created, "notes", 1);
  for (const [hour, count] of Object.entries(log)) add(Number(hour)*3600000, "tasks", count);
  let prev, run = 0, best = 0;
  for (const day of [...days].sort((a,b) => a-b)) {
    run = day === prev + 1 ? run + 1 : 1;
    prev = day;
    best = Math.max(run, best);
  }
  return {weeks, best, current:prev >= today - 1 ? run : 0};
}
function draw(host, {weeks, current, best}) {
  const T = TEXT;
  for (const [label, value] of [[T.current,current],[T.best,best]]) {
    const row = el(host, "div", label, "s-row");
    el(row, "strong", value + " " + (value === 1 ? T.day : T.days));
  }
  el(host, "p", T.hint);
  for (const kind of ["notes","tasks"]) {
    const total = weeks.reduce((a,w) => a+w[kind],0);
    el(host, "h3", [T[kind],total,T.year].join(" · "));
    const bars = el(host, "div", "", "rev-bars " + kind);
    const caption = el(host, "p");
    const high = Math.max(1,...weeks.map(w => w[kind]));
    weeks.forEach((week,i) => {
      const label = new Date(week.day*DAY).toLocaleDateString(locale(),{timeZone:"UTC"}) + " · " + T[kind] + " " + week[kind];
      const b = el(bars, "button");
      b.title = label;
      b.setAttribute("aria-label", label);
      b.tabIndex = i === 51 ? 0 : -1;
      b.onfocus = b.onmouseenter = b.onclick = () => { caption.textContent = label; };
      b.onkeydown = e => {
        if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        const next = bars.children[i + (e.key === "ArrowRight" ? 1 : -1)];
        if (next) { b.tabIndex = -1; next.tabIndex = 0; next.focus(); }
      };
      if (week[kind]) el(b, "i").style.height = week[kind]/high*100 + "%";
      if (i === 51) caption.textContent = label;
    });
  }
}
export async function statsPage(body, notes) {
  const host = el(body, "section", "", "rev-settings");
  try { draw(host, aggregate(notes, await invoke("activity_log"), Date.now())); }
  catch(e) { host.textContent = String(e); }
}
export function statsTest(check) {
  const now = new Date(2026,1,16,12).getTime();
  const data = aggregate([{created:now-DAY}], {[now/3600000]:2}, now);
  const host = document.createElement("section");
  draw(host,data);
  check("weekly counts and daily streaks", data.current === 2 && data.best === 2 && data.weeks[51].tasks === 2 && data.weeks[50].notes === 1 && host.querySelectorAll("button").length === 104);
}
