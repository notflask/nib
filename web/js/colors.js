// User-chosen colors for notebook icons and tags. The palette uses theme tokens, so every color follows the active theme.
// Stored locally like the notebook icons ("nbcolors.v1" / "tagcolors.v1") and synced with the other settings.
import { N } from "./i18n.js";

export const COLORS = [
  { id: "blue", css: "var(--tag-0)", name: N("Blue") },
  { id: "green", css: "var(--tag-1)", name: N("Green") },
  { id: "amber", css: "var(--tag-2)", name: N("Amber") },
  { id: "violet", css: "var(--tag-3)", name: N("Violet") },
  { id: "rose", css: "var(--tag-4)", name: N("Rose") },
  { id: "red", css: "var(--status-4)", name: N("Red") },
  { id: "accent", css: "var(--accent)", name: N("Accent") },
  { id: "gray", css: "var(--ink-soft)", name: N("Gray") },
];
const CSS = Object.fromEntries(COLORS.map((c) => [c.id, c.css]));

function makeStore(key) {
  let data = {};
  try { data = JSON.parse(localStorage.getItem(key) || "{}"); } catch { data = {}; }
  if (!data || typeof data !== "object" || Array.isArray(data)) data = {};
  const save = () => { try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* keep in memory */ } };
  return {
    id: (k) => (CSS[data[k]] ? data[k] : null),
    set(k, id) { if (id && CSS[id]) data[k] = id; else delete data[k]; save(); },
    /** Keep colors when a name changes (`to` null: removed). Prefix matches cover sub-notebooks. */
    rename(from, to, deep) {
      for (const k of Object.keys(data)) {
        if (k !== from && !(deep && k.startsWith(from + "/"))) continue;
        if (to) data[to + k.slice(from.length)] = data[k];
        delete data[k];
      }
      save();
    },
  };
}

const nb = makeStore("nbcolors.v1");
const tags = makeStore("tagcolors.v1");

export const notebookColorId = (folder) => nb.id(folder);
export const notebookColor = (folder) => (nb.id(folder) ? CSS[nb.id(folder)] : null);
export const setNotebookColor = (folder, id) => nb.set(folder, id);
export const renameNotebookColors = (from, to) => nb.rename(from, to, true);

export const tagColorId = (tag) => tags.id(tag);
/** The chosen color, or `fallback` (the automatic one) */
export const tagColor = (tag, fallback) => (tags.id(tag) ? CSS[tags.id(tag)] : fallback);
export const setTagColor = (tag, id) => tags.set(tag, id);
