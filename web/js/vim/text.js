// Every string the Vim layer shows.
import { i18nObject, f } from "../i18n.js";

export const TEXT = i18nObject("vim", {
  find: "Find", note: "Note", tab: "Tabs", toggle: "Toggle",
  quick: "Open a note", grep: "Search all notes", tags: "Search tags", list: "Search the list", commands: "Command palette",
  newNote: "New note", save: "Save now", pin: "Pin", move: "Move to notebook", status: "Set status", addTag: "Add tag", template: "Insert template", trash: "Move to Trash",
  nextTab: "Next tab", prevTab: "Previous tab", closeTab: "Close tab", newTab: "New tab", split: "Split right",
  sidebar: "Sidebar", noteList: "Note list", focus: "Focus mode", numbers: "Line numbers", relative: "Relative numbers", wrap: "Word wrap", preview: "Preview", editMode: "Edit", splitMode: "Edit and preview", graph: "Graph view", statusLine: "Status line",
  leader: "Leader keys", back: "Back", close: "Close",
  noLink: "No link under the cursor", noJump: "No other position", noMatch: "Not found: {what}", noPane: "Nib has no second pane here",
  recording: "recording @{reg}", line: "Ln {line}, Col {col}", selected: f("{0} selected"),
  errLine: "Line {line}: {message}",
  errCommand: "“{arg}” is not supported in Nib", errLeader: "Use let mapleader = \",\" with one key", errOption: "Unknown option “{arg}”", errValue: "Wrong value: {arg}",
  errArgs: "A mapping needs a key and a target", errUnsafe: "Shell commands and scripts are never run", errCmd: "Write <Cmd>name<CR>", errUnknown: "No command called “{arg}”", errExpr: "<expr> mappings are not supported",
  rcPlaceholder: "\" Your .vimrc\nlet mapleader = \" \"\nnnoremap <leader>d <Cmd>trash<CR>\ninoremap jk <Esc>\nset clipboard=unnamedplus",
  rcLabel: ".vimrc", rcOk: "No errors",
});
