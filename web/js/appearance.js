import { N } from "./i18n.js";
const density = [["comfortable", N("Comfortable")], ["compact", N("Compact")]];
export const sorts = [["modified", N("Date updated")], ["created", N("Date created")], ["title", N("Title")]];
export const directions = [["desc", N("Descending")], ["asc", N("Ascending")]];
const toggle = (key, label, glyph) => ({ key, label, glyph, type: "switch", initial: true });
const select = (key, label, options, glyph, type = "dd") => ({ key, label, options, glyph, type, initial: options[0][0] });

export const appearanceRows = [
  { section: N("Display") },
  { ...select("uiScale", N("Interface scale"), [["compact", N("Compact")], ["dense", N("Dense")], ["standard", N("Standard")]], "sliders", "seg"), initial: "standard", hint: N("Scales the whole app. Compact fits the most on screen.") },
  toggle("smoothScroll", N("Smooth scrolling"), "sliders"),
  { ...select("scrollbars", N("Scrollbars"), [["hidden", N("Hidden")], ["auto", N("Automatic")]], "sliders", "seg"), initial: "hidden" },
  { section: N("Sidebar") },
  toggle("showTemplates", N("Templates"), "template"),
  toggle("showPinned", N("Pinned"), "pin"),
  toggle("showNotebooks", N("Notebooks"), "notebook"),
  toggle("showStatus", N("Status"), "tasks"),
  toggle("showTags", N("Tags"), "hash"),
  toggle("showTrash", N("Trash"), "trash"),
  toggle("showCounts", N("Show counts"), "hash"),
  toggle("showIcons", N("Show notebook icons"), "notebook"),
  select("sidebarDensity", N("Sidebar density"), density, "sidebar"),
  select("tagDisplay", N("Tag display"), [["dot", N("Dot")], ["pill", N("Pill")]], "hash", "seg"),
  { section: N("Note list") },
  select("listDensity", N("List density"), [...density, ["minimal", N("Minimal")]], "notes"),
  toggle("rowPath", N("Notebook path"), "folder"),
  toggle("rowStatus", N("Status icon"), "tasks"),
  select("rowTime", N("Time"), [["relative", N("Relative time")], ["absolute", N("Absolute date")], ["hidden", N("Hidden")]], "clock"),
  toggle("rowTasks", N("Task progress"), "tasks"),
  toggle("rowTags", N("Note tags"), "hash"),
  toggle("rowExcerpt", N("Excerpt"), "notes"),
  select("excerptLines", N("Excerpt lines"), [["1", "1"], ["2", "2"], ["3", "3"]], "notes", "seg"),
  { ...select("titleLines", N("Title lines"), [["1", "1"], ["2", "2"]], "type", "seg"), initial: "2" },
  select("sortBy", N("Sort by"), sorts, "notes"),
  select("sortDirection", N("Sort direction"), directions, "sliders"),
  toggle("groupPinned", N("Group pinned on top"), "pin"),
  { section: N("Editor header") },
  toggle("showMeta", N("Notebook, status and tags"), "edit"),
  { type: "resetAppearance", label: N("Reset appearance"), glyph: "restore" },
].map((r) => ({ ...r, cat: "appearance" }));

export const appearanceDefaults = Object.fromEntries(appearanceRows.filter(r => r.key).map(r => [r.key, r.initial]));
