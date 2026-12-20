const density = [["comfortable", "Comfortable"], ["compact", "Compact"]];
export const sorts = [["modified", "Date updated"], ["created", "Date created"], ["title", "Title"]];
export const directions = [["desc", "Descending"], ["asc", "Ascending"]];
const toggle = (key, label, glyph) => ({ key, label, glyph, type: "switch", initial: true });
const select = (key, label, options, glyph, type = "dd") => ({ key, label, options, glyph, type, initial: options[0][0] });

export const appearanceRows = [
  { section: "Sidebar" },
  toggle("showTemplates", "Templates", "template"),
  toggle("showPinned", "Pinned", "pin"),
  toggle("showNotebooks", "Notebooks", "notebook"),
  toggle("showStatus", "Status", "tasks"),
  toggle("showTags", "Tags", "hash"),
  toggle("showTrash", "Trash", "trash"),
  toggle("showCounts", "Show counts", "hash"),
  toggle("showIcons", "Show notebook icons", "notebook"),
  select("sidebarDensity", "Sidebar density", density, "sidebar"),
  select("tagDisplay", "Tag display", [["dot", "Dot"], ["pill", "Pill"]], "hash", "seg"),
  { section: "Note list" },
  select("listDensity", "List density", [...density, ["minimal", "Minimal"]], "notes"),
  toggle("rowPath", "Notebook path", "folder"),
  toggle("rowStatus", "Status icon", "tasks"),
  select("rowTime", "Time", [["relative", "Relative time"], ["absolute", "Absolute date"], ["hidden", "Hidden"]], "clock"),
  toggle("rowTasks", "Task progress", "tasks"),
  toggle("rowTags", "Note tags", "hash"),
  toggle("rowExcerpt", "Excerpt", "notes"),
  select("excerptLines", "Excerpt lines", [["1", "1"], ["2", "2"], ["3", "3"]], "notes", "seg"),
  { ...select("titleLines", "Title lines", [["1", "1"], ["2", "2"]], "type", "seg"), initial: "2" },
  select("sortBy", "Sort by", sorts, "notes"),
  select("sortDirection", "Sort direction", directions, "sliders"),
  toggle("groupPinned", "Group pinned on top", "pin"),
  { section: "Editor header" },
  toggle("showMeta", "Notebook, status and tags", "edit"),
  { type: "resetAppearance", label: "Reset appearance", glyph: "restore" },
].map((r) => ({ ...r, cat: "appearance" }));

export const appearanceDefaults = Object.fromEntries(appearanceRows.filter(r => r.key).map(r => [r.key, r.initial]));
