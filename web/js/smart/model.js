// Smart folders: the saved searches in `.nib/smart.json`. Pure, so Node tests it (scripts/smart-test.mjs).
// The file may come from a newer app or a damaged sync: unknown fields and unreadable entries are kept as they are.

export const ICONS = ["filter", "search", "star", "flag", "inbox", "pin", "tasks", "notes", "notebook", "hash", "clock", "calendar", "sparkle", "sun", "globe", "link", "pen", "code", "chart", "lock"];
export const DAYS = [0, 1, 7, 30];

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const usable = (f) => isObject(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.query === "string";
const empty = () => ({ version: 1, folders: [] });

/** text: the file's content, or null when there is none. `broken` means the text cannot be read and must be kept aside. */
export function parse(text) {
  if (text == null) return { doc: empty(), broken: false };
  try {
    const doc = JSON.parse(text);
    if (isObject(doc) && (doc.folders === undefined || Array.isArray(doc.folders))) return { doc: { ...doc, folders: doc.folders || [] }, broken: false };
  } catch { /* not JSON */ }
  return { doc: empty(), broken: true };
}
export const serialize = (doc) => JSON.stringify(doc, null, 2) + "\n";
export const list = (doc) => doc.folders.filter(usable).map((f) => ({ ...f, icon: ICONS.includes(f.icon) ? f.icon : "filter" }));

/** Changes the folder with this id, or adds it at the end. */
export function upsert(doc, folder) {
  const at = doc.folders.findIndex((f) => usable(f) && f.id === folder.id);
  const folders = [...doc.folders];
  if (at < 0) folders.push(folder); else folders[at] = { ...folders[at], ...folder };
  return { ...doc, folders };
}
export const remove = (doc, id) => ({ ...doc, folders: doc.folders.filter((f) => !(usable(f) && f.id === id)) });
/** Swaps a folder with its neighbour among the readable ones; `delta` is -1 or 1. */
export function move(doc, id, delta) {
  const slots = doc.folders.map((f, i) => (usable(f) ? i : -1)).filter((i) => i >= 0);
  const at = slots.findIndex((i) => doc.folders[i].id === id), other = slots[at + delta];
  if (at < 0 || other == null) return doc;
  const folders = [...doc.folders];
  [folders[slots[at]], folders[other]] = [folders[other], folders[slots[at]]];
  return { ...doc, folders };
}

const MODIFIED = /(^|\s)modified:(\d+)d?(?=\s|$)/i;
/** "tag:a modified:7" -> { query: "tag:a", days: 7 } */
export function splitQuery(q) {
  const m = MODIFIED.exec(q);
  return m && DAYS.includes(+m[2]) ? { query: (q.slice(0, m.index) + " " + q.slice(m.index + m[0].length)).trim().replace(/ {2,}/g, " "), days: +m[2] } : { query: q.trim(), days: 0 };
}
export const joinQuery = (query, days) => [query.trim(), days ? "modified:" + days : ""].filter(Boolean).join(" ");
export const newId = () => "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
