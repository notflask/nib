import { N } from "./i18n.js";
// Additional settings categories and rows for Editor and Preview.
// Merged into CATS and ROWS in main.js.

export const EXTRA_CATS = [
  { id: "preview", label: N("Preview"), icon: "eye" },
];

export const EXTRA_ROWS = [
  { cat: "editor", section: N("Layout") },
  {
    cat: "editor",
    key: "editorWidth",
    label: N("Line width"),
    hint: N("Cap the text column to a comfortable reading width."),
    type: "seg",
    options: [["full", N("Full")], ["readable", N("Readable")]],
  },
  {
    cat: "editor",
    key: "scrollPastEnd",
    label: N("Scroll past end"),
    hint: N("Leave extra space after the last line so it can reach the middle of the screen."),
    type: "switch",
  },

  {
    cat: "editor",
    key: "stickyHeading",
    label: N("Sticky heading"),
    hint: N("Show the headings you are inside on top of the text."),
    type: "switch",
  },
  {
    cat: "editor",
    key: "blockHandle",
    label: N("Block handle"),
    hint: N("A + and a grip beside the hovered block, to move blocks or change them."),
    type: "switch",
  },

  { cat: "general", section: N("Home") },
  { cat: "general", key: "startView", label: N("Open at start"), hint: N("What Nib shows when it opens."), type: "seg", options: [["tabs", N("Last tabs")], ["home", N("Home")]] },

  { cat: "general", section: N("Calendar") },
  { cat: "general", key: "calendarNote", label: N("Note for new entries"), hint: N("Where events and tasks you add in the calendar are written."), type: "input", placeholder: "Calendar" },
  { cat: "general", key: "calendarDaily", label: N("Use the daily note instead"), hint: N("Write each entry into the daily note of its day."), type: "switch" },
  { cat: "general", key: "calendarCreated", label: N("Show notes by creation date"), type: "switch" },
  { cat: "general", key: "calendarWeekNumbers", label: N("Week numbers"), type: "switch" },

  { cat: "editor", section: N("Cursor") },
  { cat: "editor", type: "sample", label: N("Cursor preview"), html: "<nib-cursor-preview></nib-cursor-preview>" },
  {
    cat: "editor",
    key: "cursorMotion",
    label: N("Cursor animation"),
    hint: N("Calm glides, Elastic stretches towards a far jump, Trail leaves a streak."),
    type: "seg",
    options: [["calm", N("Calm")], ["elastic", N("Elastic")], ["trail", N("Trail")], ["off", N("Off")]],
  },
  {
    cat: "editor",
    key: "cursorSpeed",
    label: N("Animation speed"),
    type: "seg",
    options: [["slow", N("Slow")], ["normal", N("Normal")], ["fast", N("Fast")]],
    when: (c) => c.cursorMotion !== "off",
  },
  {
    cat: "editor",
    key: "cursorStyle",
    label: N("Cursor shape"),
    hint: N("Shape of the typing cursor. Vim normal mode keeps its block."),
    type: "seg",
    options: [["line", N("Line")], ["block", N("Block")], ["underline", N("Underline")]],
  },
  {
    cat: "editor",
    key: "cursorBlink",
    label: N("Cursor blink"),
    hint: N("How the cursor pulses while waiting."),
    type: "seg",
    options: [["smooth", N("Smooth")], ["classic", N("Classic")], ["off", N("Off")]],
  },
  {
    cat: "editor",
    key: "modeColors",
    label: N("Vim mode colours"),
    hint: N("The cursor takes the colour of the mode badge."),
    type: "switch",
    when: (c) => c.vim,
  },
  {
    cat: "editor",
    key: "landingFlash",
    label: N("Landing flash"),
    hint: N("Light up the line after a search, a jump or a followed link."),
    type: "switch",
  },
  {
    cat: "editor",
    key: "glidingText",
    label: N("Gliding text"),
    hint: N("Lines slide into place after you delete, paste, move or fold."),
    type: "switch",
  },

  { cat: "editor", section: N("Indentation") },
  {
    cat: "editor",
    key: "tabSize",
    label: N("Tab size"),
    hint: N("Width of a tab in spaces."),
    type: "seg",
    options: [[2, "2"], [4, "4"], [8, "8"]],
  },
  {
    cat: "editor",
    key: "indentWithTabs",
    label: N("Indent with tabs"),
    hint: N("Insert a tab character instead of spaces when pressing Tab."),
    type: "switch",
  },

  { cat: "editor", section: N("Typing") },
  {
    cat: "editor",
    key: "autoPair",
    label: N("Auto-close pairs"),
    hint: N("Close brackets, quotes and Markdown markers as you type."),
    type: "switch",
  },
  {
    cat: "editor",
    key: "continueLists",
    label: N("Continue lists"),
    hint: N("Start the next bullet, number or task item when you press Enter."),
    type: "switch",
  },
  {
    cat: "editor",
    key: "pasteUrlAsLink",
    label: N("Paste link over selection"),
    hint: N("Turn selected text into a Markdown link when you paste a web address."),
    type: "switch",
  },

  { cat: "preview", section: N("Layout") },
  {
    cat: "preview",
    key: "previewWidth",
    label: N("Reading width"),
    hint: N("Maximum width of the rendered note."),
    type: "slide",
    min: 560,
    max: 1100,
    step: 20,
    fmt: (v) => v + " px",
  },

  { cat: "preview", section: N("Code blocks") },
  {
    cat: "preview",
    key: "previewCodeNumbers",
    label: N("Code line numbers"),
    hint: N("Show line numbers beside fenced code blocks in preview."),
    type: "switch",
  },
];
