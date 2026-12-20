// Additional settings categories and rows for Editor and Preview.
// Merged into CATS and ROWS in main.js.

export const EXTRA_CATS = [
  { id: "preview", label: "Preview", icon: "eye" },
];

export const EXTRA_ROWS = [
  { cat: "editor", section: "Layout" },
  {
    cat: "editor",
    key: "editorWidth",
    label: "Line width",
    hint: "Cap the text column to a comfortable reading width.",
    type: "seg",
    options: [["full", "Full"], ["readable", "Readable"]],
  },
  {
    cat: "editor",
    key: "scrollPastEnd",
    label: "Scroll past end",
    hint: "Leave extra space after the last line so it can reach the middle of the screen.",
    type: "switch",
  },

  { cat: "editor", section: "Cursor" },
  {
    cat: "editor",
    key: "cursorStyle",
    label: "Cursor shape",
    hint: "Shape of the typing cursor. Vim normal mode keeps its block.",
    type: "seg",
    options: [["line", "Line"], ["block", "Block"], ["underline", "Underline"]],
  },
  {
    cat: "editor",
    key: "cursorBlink",
    label: "Cursor blink",
    hint: "How the cursor pulses while waiting.",
    type: "seg",
    options: [["smooth", "Smooth"], ["classic", "Classic"], ["off", "Off"]],
  },

  { cat: "editor", section: "Indentation" },
  {
    cat: "editor",
    key: "tabSize",
    label: "Tab size",
    hint: "Width of a tab in spaces.",
    type: "seg",
    options: [[2, "2"], [4, "4"], [8, "8"]],
  },
  {
    cat: "editor",
    key: "indentWithTabs",
    label: "Indent with tabs",
    hint: "Insert a tab character instead of spaces when pressing Tab.",
    type: "switch",
  },

  { cat: "editor", section: "Typing" },
  {
    cat: "editor",
    key: "autoPair",
    label: "Auto-close pairs",
    hint: "Close brackets, quotes and Markdown markers as you type.",
    type: "switch",
  },
  {
    cat: "editor",
    key: "continueLists",
    label: "Continue lists",
    hint: "Start the next bullet, number or task item when you press Enter.",
    type: "switch",
  },
  {
    cat: "editor",
    key: "pasteUrlAsLink",
    label: "Paste link over selection",
    hint: "Turn selected text into a Markdown link when you paste a web address.",
    type: "switch",
  },

  { cat: "preview", section: "Layout" },
  {
    cat: "preview",
    key: "previewWidth",
    label: "Reading width",
    hint: "Maximum width of the rendered note.",
    type: "slide",
    min: 560,
    max: 1100,
    step: 20,
    fmt: (v) => v + " px",
  },

  { cat: "preview", section: "Code blocks" },
  {
    cat: "preview",
    key: "previewCodeNumbers",
    label: "Code line numbers",
    hint: "Show line numbers beside fenced code blocks in preview.",
    type: "switch",
  },
];
