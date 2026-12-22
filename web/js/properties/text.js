import { i18nObject, f } from "../i18n.js";

export const TEXT = i18nObject("properties", {
  strip: "Properties", add: "Add property", name: "Property name", expand: "Show all properties", collapse: "Show fewer",
  text: "Text", number: "Number", date: "Date", checkbox: "Checkbox", select: "Select", multi: "Multi-select", url: "URL", link: "Link to note",
  due: "Due date", priority: "Priority", high: "High", medium: "Medium", low: "Low",
  empty: "Empty", yes: "Yes", no: "No", clear: "Clear", today: "Today", prevMonth: "Previous month", nextMonth: "Next month",
  openLink: "Open link", openNote: "Open note", search: "Search or create…", create: f("Create “{0}”"),
  optionColor: f("Edit option {0}"), removeOption: "Delete option",
  rename: "Rename field", type: "Type", up: "Move up", down: "Move down", remove: "Remove from note", removed: f("{0} removed"), undo: "Undo",
  readonly: "Read-only: written in a way Nib can’t edit", locked: "These properties are read-only",
  changed: "The note changed elsewhere. Try again.", failed: "Property not saved", taken: "That name can’t be used",
});
