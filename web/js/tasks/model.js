// Pure parts of the task view: filtering and grouping what `tasks_scan` returns. Tested by scripts/tasks-test.mjs.
import { toDay } from "../calendar/model.js";

export const keyOf = (t) => `${t.note}:${t.line}`;

/** noteOf(id) -> { title, folder, tags } or undefined (the note is out of scope). keep: keys shown although done. */
export function filterTasks(items, { book = "", tag = "", text = "", done = false }, noteOf, keep = new Set()) {
  const needle = text.trim().toLowerCase();
  return items.filter((t) => {
    const n = noteOf(t.note);
    if (!n || (t.done && !done && !keep.has(keyOf(t)))) return false;
    if (book && n.folder !== book && !n.folder.startsWith(book + "/")) return false;
    if (tag && !t.tags.includes(tag) && !n.tags.includes(tag)) return false;
    return !needle || t.title.toLowerCase().includes(needle) || n.title.toLowerCase().includes(needle) || t.tags.some((x) => x.toLowerCase().includes(needle));
  });
}

const DATE_GROUPS = ["overdue", "today", "upcoming", "none", "done"];
const place = (t, today) => {
  if (!t.date) return t.done ? "done" : "none";
  const day = toDay(t.date);
  return day === today ? "today" : day > today ? "upcoming" : t.done ? "done" : "overdue";
};

/** by: "date" -> [{ id, items }] in the order of DATE_GROUPS; "note" -> [{ id, note, items }] by notebook and title. */
export function groupTasks(items, by, today, noteOf, keep = new Set()) {
  const title = (t) => noteOf(t.note)?.title || "";
  const inNote = (a, b) => a.note - b.note || a.line - b.line;
  const groups = new Map();
  for (const t of items) {
    const id = by === "note" ? t.note : place(keep.has(keyOf(t)) ? { ...t, done: false } : t, today); // a just ticked task stays put
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(t);
  }
  if (by === "note") {
    return [...groups].map(([id, list]) => ({ id, note: noteOf(id), items: list.sort(inNote) }))
      .sort((a, b) => a.note.folder.localeCompare(b.note.folder) || a.note.title.localeCompare(b.note.title));
  }
  return DATE_GROUPS.filter((id) => groups.has(id)).map((id) => ({
    id, items: groups.get(id).sort((a, b) => a.date.localeCompare(b.date) || title(a).localeCompare(title(b)) || inNote(a, b)),
  }));
}
