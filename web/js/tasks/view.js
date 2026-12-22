// All tasks of the vault. Loaded on first use; reads through the calendar's scan and writes through its store.
import { icon } from "../icons.js";
import { i18nObject, f, tx, txn } from "../i18n.js";
import { toast } from "../toast.js";
import { localDay, setDue, toDay, toggleDone } from "../calendar/model.js";
import { createStore, loadTasks } from "../calendar/data.js";
import { dateText, esc, TEXT as CAL } from "../calendar/ui.js";
import { createView } from "../home/view-shell.js";
import { filterTasks, groupTasks, keyOf } from "./model.js";
import { pickDate, TEXT as DATE } from "./date-pop.js";

const TEXT = i18nObject("tasks", {
  title: "Tasks", byDate: "By date", byNote: "By note", group: "Group by", notebook: "Notebook", tag: "Tag",
  allNotebooks: "All notebooks", allTags: "All tags", search: "Filter tasks", showDone: "Completed",
  overdue: "Overdue", today: "Today", upcoming: "Upcoming", none: "No date", done: "Completed",
  empty: "No open tasks", emptyHint: "Write - [ ] in any note and it shows up here.", noMatch: "Nothing matches these filters",
  clear: "Clear filters", more: f("Show {0} more"), setDate: "Set date", complete: "Complete task", openNote: "Open note",
  ticked: "Task completed", close: "Close tasks",
});
const GROUP_ICON = { overdue: "clock", today: "sun", upcoming: "calendar", none: "inbox", done: "check" };
const PAGE = 100;

/** host: the calendar's host (see calendar/view.js) plus folders(), showMenu() */
export function createTasks(host) {
  const store = createStore(host);
  const filter = { book: "", tag: "", text: "", done: false };
  const keep = new Set(); // just ticked: stays visible for a moment
  const shown = new Map(); // group id -> rows shown
  let items = [], signature = "", loading = 0, by = localStorage.getItem("tasks.group") === "note" ? "note" : "date";
  let list, head, rows = new Map(), timer = 0, today = localDay();

  const notes = () => new Map(host.notes().map((n) => [n.id, n]));
  const dateLabel = (date) => {
    const day = toDay(date);
    if (day === today) return DATE.today;
    if (day === today + 1) return DATE.tomorrow;
    return dateText(day, { day: "numeric", month: "short", ...(date.slice(0, 4) !== String(new Date().getFullYear()) && { year: "numeric" }) });
  };

  async function reload(force = false) {
    const seq = ++loading;
    const next = await loadTasks();
    if (seq !== loading || !view.isOpen()) return;
    const sig = JSON.stringify([next, host.notes().map((n) => [n.id, n.title, n.folder, n.tags])]);
    items = next;
    if (sig === signature && !force) return;
    signature = sig;
    draw();
  }

  const chip = (id, ic, label, active) => `<button type="button" class="task-chip${active ? " on" : ""}" data-chip="${id}" aria-haspopup="menu">${icon(ic, 15)}<span>${esc(label)}</span>${icon("chevronDown", 13)}</button>`;
  function drawFilters() {
    head.querySelector(".task-chips").innerHTML = chip("book", "notebook", filter.book ? filter.book.split("/").join(" / ") : TEXT.notebook, !!filter.book)
      + chip("tag", "hash", filter.tag || TEXT.tag, !!filter.tag)
      + `<button type="button" class="task-chip${filter.done ? " on" : ""}" data-chip="done" aria-pressed="${filter.done}">${icon("check", 15)}<span>${esc(TEXT.showDone)}</span></button>`;
  }

  function row(t, note) {
    const key = keyOf(t);
    const late = t.date && !t.done && toDay(t.date) < today;
    const tags = t.tags.map((x) => `<span class="pill" style="--hue:${host.tagColor(x)}">${esc(x)}</span>`).join("");
    return `<div role="listitem" class="task-row${t.done ? " done" : ""}${keep.has(key) ? " ticked" : ""}" data-key="${key}">
      <button type="button" class="cal-check${t.done ? " on" : ""}" role="checkbox" aria-checked="${t.done}" data-act="toggle" aria-label="${esc(TEXT.complete + ": " + t.title)}">${icon("check", 12)}</button>
      <button type="button" class="task-title" data-act="jump"><span>${esc(t.title || CAL.untitled)}</span>${tags}</button>
      ${by === "note" ? "" : `<button type="button" class="task-note" data-act="jump" aria-label="${esc(TEXT.openNote + ": " + note.title)}">${icon("notes", 13)}<span>${esc(note.title)}</span></button>`}
      <button type="button" class="task-date${late ? " late" : ""}${t.date ? "" : " unset"}" data-act="date" aria-haspopup="dialog" aria-label="${esc(TEXT.setDate)}">${icon("calendar", 14)}<span>${t.date ? esc(dateLabel(t.date)) : ""}</span></button>
    </div>`;
  }

  function draw() {
    if (!view.isOpen()) return;
    today = localDay();
    drawFilters();
    const byId = notes(), noteOf = (id) => byId.get(id);
    const visible = filterTasks(items, filter, noteOf, keep);
    const open = visible.filter((t) => !t.done).length;
    head.querySelector(".task-count").textContent = txn(open, "{n} open task", "{n} open tasks");
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const at = focused && [focused.closest(".task-row")?.dataset.key, focused.dataset.act];
    rows = new Map(visible.map((t) => [keyOf(t), t]));
    if (!visible.length) {
      const filtered = filter.book || filter.tag || filter.text;
      list.innerHTML = `<div class="view-empty big"><i>${icon(filtered ? "filter" : "tasks", 28)}</i><p>${esc(filtered ? TEXT.noMatch : TEXT.empty)}</p>${filtered ? `<button type="button" class="view-btn" data-act="clear">${icon("close", 14)}${esc(TEXT.clear)}</button>` : `<small>${esc(TEXT.emptyHint)}</small>`}</div>`;
      return;
    }
    list.innerHTML = groupTasks(visible, by, today, noteOf, keep).map((g) => {
      const id = String(g.id), limit = shown.get(id) || PAGE;
      const title = g.note
        ? `${icon("notes", 16)}<button type="button" class="view-link" data-act="note" data-note="${g.id}">${esc(g.note.title)}</button>${g.note.folder ? `<small>${esc(g.note.folder.split("/").join(" / "))}</small>` : ""}`
        : `${icon(GROUP_ICON[g.id], 16)}<span>${esc(TEXT[g.id])}</span>`;
      return `<section class="view-card task-group ${g.note ? "" : id}" data-group="${esc(id)}"><h2>${title}<i class="view-pill">${g.items.length}</i></h2>
        <div role="list">${g.items.slice(0, limit).map((t) => row(t, byId.get(t.note))).join("")}</div>
        ${g.items.length > limit ? `<button type="button" class="view-btn" data-act="more">${icon("chevronDown", 14)}${esc(TEXT.more(Math.min(PAGE, g.items.length - limit)))}</button>` : ""}</section>`;
    }).join("");
    if (at) list.querySelector(`[data-key="${at[0]}"] [data-act="${at[1]}"]`)?.focus({ preventScroll: true });
  }

  async function write(t, next) {
    if (next == null) return false;
    try {
      if (await store.replace(t, next)) return true;
      toast(CAL.changed, { kind: "info" });
    } catch (e) { console.error(e); toast(CAL.failed, { kind: "error" }); }
    return false;
  }
  async function toggle(t) {
    const key = keyOf(t);
    if (!t.done) keep.add(key); // before the write: a refresh in between must not drop the row
    if (!(await write(t, toggleDone(t.raw)))) { keep.delete(key); return reload(true); }
    await reload(true);
    if (t.done) return;
    toast(TEXT.ticked, { action: { label: tx("Undo"), run: async () => { keep.delete(key); if (await store.undo()) await reload(true); } } });
    clearTimeout(timer);
    timer = setTimeout(() => { keep.clear(); draw(); }, 1400);
  }

  async function onClick(e) {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const t = rows.get(b.closest(".task-row")?.dataset.key);
    const act = b.dataset.act;
    if (act === "clear") { Object.assign(filter, { book: "", tag: "", text: "" }); head.querySelector("input").value = ""; return draw(); }
    if (act === "note") return host.openAt(+b.dataset.note, null);
    if (act === "more") { const id = b.closest("[data-group]").dataset.group; shown.set(id, (shown.get(id) || PAGE) + PAGE); return draw(); }
    if (!t) return;
    if (act === "jump") return host.openAt(t.note, t.line);
    if (act === "toggle") return toggle(t);
    pickDate(b, t.date, async (date) => {
      if ((date || "") === t.date) return;
      await write(t, setDue(t.raw, date));
      await reload(true);
    });
  }

  function chipMenu(button) {
    const id = button.dataset.chip;
    if (id === "done") { filter.done = !filter.done; keep.clear(); return draw(); }
    const byId = notes();
    const pick = (value) => () => { filter[id] = value; draw(); };
    const values = id === "book"
      ? host.folders().filter(Boolean)
      : [...new Set(items.flatMap((t) => [...t.tags, ...(byId.get(t.note)?.tags || [])]))].sort((a, b) => a.localeCompare(b));
    host.showMenu(button, [
      { label: id === "book" ? TEXT.allNotebooks : TEXT.allTags, icon: icon("layers", 15), checked: !filter[id], run: pick("") },
      ...values.map((v) => ({ label: v, icon: icon(id === "book" ? "notebook" : "hash", 15), checked: filter[id] === v, run: pick(v) })),
    ]);
  }

  const view = createView(host, {
    name: "tasks",
    title: () => TEXT.title,
    labels: () => ({ sidebar: CAL.sidebar, close: TEXT.close }),
    actions: () => `<div class="view-seg" role="radiogroup" aria-label="${esc(TEXT.group)}">${[["date", "calendar", TEXT.byDate], ["note", "notes", TEXT.byNote]].map(([k, ic, l]) => `<button type="button" role="radio" data-by="${k}" aria-checked="${by === k}">${icon(ic, 14)}<span>${esc(l)}</span></button>`).join("")}</div>`,
    mount(body, bar) {
      body.innerHTML = `<div class="task-filters"><div class="task-chips"></div>
          <label class="task-search">${icon("search", 15)}<input type="text" value="${esc(filter.text)}" placeholder="${esc(TEXT.search)}" aria-label="${esc(TEXT.search)}" spellcheck="false" autocomplete="off"></label>
          <span class="task-count" aria-live="polite"></span></div><div class="task-list"></div>`;
      head = body.querySelector(".task-filters");
      list = body.querySelector(".task-list");
      head.querySelector("input").oninput = (e) => { filter.text = e.target.value; draw(); };
      head.querySelector(".task-chips").onclick = (e) => { const b = e.target.closest("[data-chip]"); if (b) chipMenu(b); };
      list.onclick = onClick;
      bar.querySelector(".view-seg").onclick = (e) => {
        const b = e.target.closest("[data-by]");
        if (!b) return;
        by = b.dataset.by;
        localStorage.setItem("tasks.group", by);
        for (const x of bar.querySelectorAll("[data-by]")) x.setAttribute("aria-checked", String(x === b));
        draw();
      };
    },
    draw: () => draw(),
    opened() { signature = ""; keep.clear(); shown.clear(); return reload(true); },
    closed() { clearTimeout(timer); },
  });

  return { show: view.show, close: view.close, isOpen: view.isOpen, refresh: () => { if (view.isOpen()) reload(); }, peek: () => ({ items, store }) };
}
