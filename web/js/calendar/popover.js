// The small editor for one event or task. It only collects values; the view writes them.
import { icon } from "../icons.js";
import { COLORS, tagColorId } from "../colors.js";
import { tx } from "../i18n.js";
import { cleanTag, hm, iso, minutes, parseTime, toDay } from "./model.js";
import { TEXT, esc, floating, monthPicker, pickTarget, shortDate, timeText } from "./ui.js";

/**
 * value: { kind, date, end, time, endTime, repeat, until, tags, title, done }
 * opts: { isNew, sheet, first, today, tags: [known calendar names], noteTitle, notes, target (note title | null = daily),
 *         save(value, extra), remove(), open(), cancelled() }
 */
export function editEntry(anchor, value, opts) {
  const v = { ...value, tags: [...value.tags] };
  const task = v.kind === "task";
  const extra = { color: undefined, target: opts.target };
  const start = JSON.stringify(v);
  let pick = null, closed = false;
  const label = opts.isNew ? TEXT.newEventTitle : task ? TEXT.editTask : TEXT.editEvent;
  const pop = floating(anchor, { label, className: "cal-edit", sheet: opts.sheet, onClose: (why) => (why === "away" ? commit(false) : close()) });
  const q = (s) => pop.el.querySelector(s);

  const close = (refocus = true) => { if (closed) return; closed = true; pop.close(refocus); opts.closed?.(); };
  const changed = () => JSON.stringify(v) !== start || extra.color !== undefined;
  function commit(refocus = true) {
    if (closed) return;
    if (!readInputs()) { if (!refocus) close(false); return; }
    // a new event without a title is thrown away when you click elsewhere; Save keeps it
    const worth = opts.isNew ? refocus || !!v.title.trim() : changed();
    close(refocus);
    if (worth) opts.save(v, extra, anchor);
  }
  function readInputs() {
    v.title = q(".cal-f-title").value;
    const name = q(".cal-f-cal");
    const tag = cleanTag(name.value);
    v.tags = tag ? [tag, ...v.tags.slice(1)] : v.tags.slice(1);
    if (!v.time) return true;
    const from = parseTime(q(".cal-f-from").value);
    const raw = q(".cal-f-to").value.trim();
    const to = raw ? parseTime(raw) : null;
    if (!from || (raw && !to)) { const bad = q(from ? ".cal-f-to" : ".cal-f-from"); bad.setAttribute("aria-invalid", "true"); q(".cal-err").textContent = TEXT.badTime; bad.focus(); return false; }
    v.time = from; v.endTime = to;
    // an end before the start on the same day means "until tomorrow"
    if (to && v.end === v.date && to < from) v.end = iso(toDay(v.date) + 1);
    else if (to && toDay(v.end) === toDay(v.date) + 1 && to >= from && value.endTime < value.time) v.end = v.date;
    return true;
  }

  const seg = [["", TEXT.never], ["daily", TEXT.daily], ["weekly", TEXT.weekly], ["monthly", TEXT.monthly], ["yearly", TEXT.yearly]];
  const dateButton = (key, date, name) => `<button type="button" class="cal-field" data-date="${key}" aria-haspopup="true" aria-expanded="${pick === key}" aria-label="${esc(name + ": " + (date ? shortDate(toDay(date)) : TEXT.forever))}">${esc(date ? shortDate(toDay(date)) : TEXT.forever)}</button>`;
  const lab = (ic, text, id) => `<span class="cal-lab"${id ? ` id="${id}"` : ""}>${icon(ic, 16)}${esc(text)}</span>`;
  function draw(focus) {
    const color = extra.color !== undefined ? extra.color : v.tags[0] ? tagColorId(v.tags[0]) : null;
    pop.el.innerHTML = `<div class="cal-pop-title"><i class="cal-badge">${icon(task ? "tasks" : "calendar", 18)}</i>${task ? `<button type="button" class="cal-check${v.done ? " on" : ""}" role="checkbox" aria-checked="${v.done}" aria-label="${esc(TEXT.complete)}">${icon("check", 12)}</button>` : ""}<input class="cal-f-title" type="text" aria-label="${esc(TEXT.titleField)}" placeholder="${esc(task ? TEXT.editTask : TEXT.newEventTitle)}" value="${esc(v.title)}" autocomplete="off"></div>
      ${task ? `<div class="cal-line">${lab("calendar", TEXT.date)}<span class="cal-when">${dateButton("date", v.date, TEXT.date)}</span></div>` : `
      <div class="cal-line">${lab("sun", TEXT.allDay, "cal-allday")}<button type="button" class="switch" role="switch" aria-checked="${!v.time}" aria-labelledby="cal-allday"></button></div>
      <div class="cal-line">${lab("clock", TEXT.starts)}<span class="cal-when">${dateButton("date", v.date, TEXT.starts)}${v.time ? `<input class="cal-field cal-time cal-f-from" type="text" inputmode="numeric" aria-label="${esc(TEXT.startTime)}" value="${esc(timeText(v.time))}">` : ""}</span></div>
      <div class="cal-line">${lab("clock", TEXT.ends)}<span class="cal-when">${dateButton("end", v.end, TEXT.ends)}${v.time ? `<input class="cal-field cal-time cal-f-to" type="text" inputmode="numeric" aria-label="${esc(TEXT.endTime)}" value="${esc(v.endTime ? timeText(v.endTime) : "")}">` : ""}</span></div>`}
      <p class="cal-err" role="alert"></p>
      <div class="cal-datebox" hidden></div>
      ${task ? "" : `<div class="cal-line cal-stack">${lab("restore", TEXT.repeat)}<div class="cal-chips" role="radiogroup" aria-label="${esc(TEXT.repeat)}">${seg.map(([k, l]) => `<button type="button" role="radio" aria-checked="${v.repeat === k}" data-repeat="${k}">${esc(l)}</button>`).join("")}</div></div>
      ${v.repeat ? `<div class="cal-line">${lab("arrowRight", TEXT.until)}<span class="cal-when">${v.until ? `<button type="button" class="cal-field cal-forever">${esc(TEXT.forever)}</button>` : ""}${dateButton("until", v.until, TEXT.until)}</span></div>` : ""}`}
      <div class="cal-line">${lab("palette", TEXT.calendarField)}<input class="cal-field cal-f-cal" type="text" aria-label="${esc(TEXT.calendarField)}" placeholder="${esc(TEXT.calendarHint)}" value="${esc(v.tags[0] || "")}" autocomplete="off" spellcheck="false"></div>
      ${opts.tags.length ? `<div class="cal-chips cal-known">${opts.tags.slice(0, 6).map((t) => `<button type="button" data-tag="${esc(t)}" aria-pressed="${t === v.tags[0]}">${esc(t)}</button>`).join("")}</div>` : ""}
      <div class="cal-swatches" role="group" aria-label="${esc(TEXT.color)}"${v.tags[0] ? "" : " hidden"}>${COLORS.map((c) => `<button type="button" data-color="${c.id}" aria-pressed="${color === c.id}" aria-label="${esc(tx(c.name))}" style="--c:${c.css}"><span></span></button>`).join("")}</div>
      <div class="cal-line">${lab("notes", TEXT.savedIn)}${opts.isNew ? `<button type="button" class="cal-field cal-note">${esc(extra.target ?? TEXT.targetDaily)}</button>` : `<button type="button" class="cal-field cal-open" title="${esc(TEXT.openNote)}">${icon("notes", 14)}<span>${esc(opts.noteTitle)}</span></button>`}</div>
      <div class="cal-pop-foot">${opts.isNew ? "<span></span>" : `<button type="button" class="cal-btn danger cal-del">${esc(TEXT.remove)}</button>`}<span><button type="button" class="cal-btn quiet cal-cancel">${esc(TEXT.cancel)}</button><button type="button" class="cal-btn primary cal-save">${esc(TEXT.save)}</button></span></div>`;
    q(".cal-f-cal").addEventListener("input", (e) => {
      const has = !!cleanTag(e.target.value);
      q(".cal-swatches").hidden = !has;
      pop.place();
    });
    if (pick) {
      const box = q(".cal-datebox");
      box.hidden = false;
      monthPicker(box, {
        day: toDay(v[pick] || v.date), first: opts.first, today: opts.today,
        onPick: (day) => {
          const key = pick;
          pick = null;
          if (key === "date") { const len = toDay(v.end) - toDay(v.date); v.date = iso(day); v.end = iso(day + len); }
          else if (key === "end") { v.end = iso(Math.max(day, toDay(v.date))); if (v.time && v.end === v.date && v.endTime && v.endTime < v.time) v.endTime = hm(Math.min(1439, minutes(v.time) + 60)); }
          else v.until = iso(day);
          draw(`[data-date="${key}"]`);
        },
      }).focus();
    }
    pop.place();
    if (focus) q(focus)?.focus();
  }

  pop.el.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.closest(".cal-datebox")) return;
    const keep = () => readInputs();
    if (b.matches(".cal-check")) { keep(); v.done = !v.done; draw(".cal-check"); }
    else if (b.matches(".switch")) {
      if (!keep()) return;
      if (v.time) { v.time = v.endTime = null; } else { v.time = "09:00"; v.endTime = "10:00"; }
      draw(".switch");
    } else if (b.dataset.date) { keep(); pick = pick === b.dataset.date ? null : b.dataset.date; draw(pick ? null : `[data-date="${b.dataset.date}"]`); }
    else if (b.dataset.repeat != null) { keep(); v.repeat = b.dataset.repeat; if (!v.repeat) v.until = null; draw(`[data-repeat="${b.dataset.repeat}"]`); }
    else if (b.matches(".cal-forever")) { keep(); v.until = null; draw('[data-date="until"]'); }
    else if (b.dataset.tag != null) { keep(); v.tags = v.tags[0] === b.dataset.tag ? v.tags.slice(1) : [b.dataset.tag, ...v.tags.slice(1)]; extra.color = undefined; draw(`[data-tag="${CSS.escape(b.dataset.tag)}"]`); }
    else if (b.dataset.color) { keep(); extra.color = b.dataset.color; draw(`[data-color="${b.dataset.color}"]`); }
    else if (b.matches(".cal-note")) { keep(); pickTarget(b, { notes: opts.notes, current: extra.target, sheet: opts.sheet, onPick: (name) => { extra.target = name; draw(".cal-note"); } }); }
    else if (b.matches(".cal-open")) { close(false); opts.open(); }
    else if (b.matches(".cal-del")) { close(); opts.remove(anchor); }
    else if (b.matches(".cal-cancel")) close();
    else if (b.matches(".cal-save")) commit();
  });
  pop.el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); commit(); } });
  draw();
  if (!opts.sheet || opts.isNew) { const t = q(".cal-f-title"); t.focus(); t.select(); }
  else pop.el.focus();
  return { commit: () => commit(false), close: () => close(false) };
}
