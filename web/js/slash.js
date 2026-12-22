// The slash menu: "/" at the start of a line or after a space offers blocks to insert.
// Entries of an extension are listed only while it is on. Not offered in code or formulas.
import { startCompletion } from "@codemirror/autocomplete";
import { i18nObject, f } from "./i18n.js";
import { isEnabled, commands } from "./extensions.js";
import { extSlashOptions } from "./ext-editor.js";
import { mathConfig } from "./math-render.js";
import { inCode, mathAt } from "./math-context.js";
import { CALLOUTS, TEXT as CALLOUT } from "./md-ext.js";

export const TEXT = i18nObject("slash", {
  h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", h4: "Heading 4",
  bullet: "Bullet list", ordered: "Numbered list", task: "Task list", quote: "Block quote", alert: "Callout",
  code: "Code block", math: "Math block", inline: "Inline formula", table: "Table", rule: "Horizontal rule",
  image: "Image", wiki: "Note link", date: "Today’s date", time: "Current time", template: "Template",
  plot: "Plot", mermaid: "Mermaid diagram", chart: "Chart", cols2: "2 columns", cols3: "3 columns", kanban: "New kanban board", header: "Header", value: "Value",
  callout: f("Callout: {0}"), fold: "Foldable callout", details: "Collapsible section", deflist: "Definition list",
  footnote: "Footnote", toc: "Table of contents", highlight: "Highlight", kbd: "Keyboard key", due: "Due date",
  summary: "Summary", term: "Term", definition: "Definition", dictate: "Dictate",
});

let host = {};   // { openTemplates } — set by main.js
export const setSlashHost = (h) => { host = h; };

const two = (n) => String(n).padStart(2, "0");
const today = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const now = (d = new Date()) => `${two(d.getHours())}:${two(d.getMinutes())}`;

// kind: "line" changes the start of the current line, "block" goes on lines of its own, "text" is inserted in place.
// `words` are extra search terms; the English id and the translated label always match.
function entries() {
  const typst = mathConfig().mode === "typst";
  const list = [
    ...[1, 2, 3, 4].map((n) => ({ id: "h" + n, kind: "line", text: "#".repeat(n) + " ", words: "heading title h" + n })),
    { id: "bullet", kind: "line", text: "- ", words: "bullet list unordered ul" },
    { id: "ordered", kind: "line", text: "1. ", words: "numbered ordered list ol" },
    { id: "task", kind: "line", text: "- [ ] ", words: "task todo checkbox list" },
    { id: "quote", kind: "line", text: "> ", words: "block quote citation" },
    { id: "alert", kind: "block", text: "> [!NOTE]\n> ¦", hint: "> [!", words: "callout alert note tip warning" },
    // one per type, offered once something is typed; "Callout" alone stands for Note
    ...CALLOUTS.slice(1).map((type, i) => {
      const word = i < 4 ? type.toUpperCase() : type;
      return { id: "callout-" + type, label: TEXT.callout(CALLOUT[type]), kind: "block", text: `> [!${word}]\n> ¦`, hint: `> [!${word}]`, words: "callout " + type, quiet: true };
    }),
    { id: "fold", kind: "block", text: "> [!tip]- ¦\n> ", hint: "> [!tip]-", words: "foldable collapsible callout toggle spoiler" },
    { id: "details", kind: "block", text: `<details>\n<summary>¦${TEXT.summary}</summary>\n\n\n\n</details>`, hint: "<details>", words: "details collapsible toggle spoiler" },
    ...[2, 3].map((n) => ({ id: "cols" + n, kind: "block", text: "::: columns\n¦\n" + "+++\n\n".repeat(n - 1) + ":::", hint: "::: columns", words: "columns layout side by side multi " + n })),
    { id: "deflist", kind: "block", text: `¦${TEXT.term}\n: ${TEXT.definition}`, hint: ": …", words: "definition list term glossary" },
    { id: "toc", kind: "block", text: "[toc]\n¦", hint: "[toc]", words: "toc contents outline headings" },
    { id: "footnote", kind: "text", text: "^[¦]", hint: "^[ ]", words: "footnote reference note" },
    { id: "highlight", kind: "text", text: "==¦==", hint: "== ==", words: "highlight mark marker" },
    { id: "kbd", kind: "text", text: "<kbd>¦</kbd>", hint: "<kbd>", words: "kbd key keyboard shortcut" },
    { id: "due", kind: "text", text: "@" + today(), hint: "@" + today(), words: "due date deadline" },
    { id: "code", kind: "block", text: "```¦\n\n```", hint: "```", words: "code block fence", complete: true },
    isEnabled("math") && { id: "math", kind: "block", text: typst ? "$\n¦\n$" : "$$\n¦\n$$", hint: typst ? "$" : "$$", words: "math block formula equation latex typst" },
    isEnabled("math") && { id: "inline", kind: "text", text: "$¦$", hint: "$x$", words: "inline math formula" },
    { id: "table", kind: "block", text: `| ¦${TEXT.header} | ${TEXT.value} |\n| --- | --- |\n|     |     |`, hint: "| |", words: "table grid" },
    { id: "rule", kind: "block", text: "---\n¦", hint: "---", words: "horizontal rule divider separator line slide" },
    { id: "image", kind: "text", text: "![¦]()", hint: "![]()", words: "image picture" },
    { id: "wiki", kind: "text", text: "[[¦]]", hint: "[[ ]]", words: "note link wiki", complete: true },
    { id: "date", kind: "text", text: today(), hint: today(), words: "date today day" },
    { id: "time", kind: "text", text: now(), hint: now(), words: "time now clock" },
    host.dictate && { id: "dictate", kind: "run", run: () => host.dictate(), words: "dictate voice speech microphone" },
    host.openTemplates && { id: "template", kind: "run", run: () => host.openTemplates(), words: "template snippet" },
    isEnabled("plot") && { id: "plot", kind: "block", text: "```plot\nx: -2pi..2pi\n¦sin(x)\n```", words: "plot graph chart function" },
    isEnabled("chart") && { id: "chart", kind: "run", run: () => commands().find((c) => c.id === "chart:insert")?.run(), words: "chart diagram graph bar line pie donut scatter" },
    isEnabled("mermaid") && { id: "mermaid", kind: "block", text: "```mermaid\nflowchart LR\n  ¦A --> B\n```", words: "mermaid diagram flowchart" },
  ];
  const board = isEnabled("kanban") && commands().find((c) => c.id === "kanban:new");
  if (board) list.push({ id: "kanban", kind: "run", run: () => board.run(), words: "kanban board cards" });
  return list.filter(Boolean);
}

const PREFIX = /^([ \t]*)(?:#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s+)?/;

/** Replace the typed `/query` (slash at `from`) according to the entry. */
function insert(view, e, from, to) {
  const { state } = view, line = state.doc.lineAt(from);
  const head = state.sliceDoc(line.from, from), tail = state.sliceDoc(to, line.to);
  const dispatch = (changes, anchor) => view.dispatch({ changes, selection: { anchor }, scrollIntoView: true, userEvent: "input.complete" });
  if (e.kind === "run") { dispatch({ from, to }, from); e.run(); return; }
  if (e.kind === "line") {   // turn the current line into this: an existing marker is replaced
    const rest = head + tail, m = PREFIX.exec(rest);
    const next = m[1] + e.text + rest.slice(m[0].length);
    const caret = Math.max(head.length, m[0].length) - m[0].length + m[1].length + e.text.length;
    dispatch({ from: line.from, to: line.to, insert: next }, line.from + caret);
    return;
  }
  let text = e.text, start = from, end = to;
  if (e.kind === "block") {
    const indent = /^[ \t]*/.exec(line.text)[0];
    const before = head.trim(), above = line.number > 1 ? state.doc.line(line.number - 1).text.trim() : "";
    text = text.replace(/\n/g, "\n" + indent);
    // `---` or a table directly under a paragraph would change that paragraph
    if (before) { start = from - (head.length - head.trimEnd().length); text = "\n\n" + indent + text; }
    else if (above && (e.id === "rule" || e.id === "table")) text = "\n" + indent + text;
    if (tail.trim()) { end = to + (tail.length - tail.trimStart().length); text += "\n" + indent; }
  }
  const caret = text.indexOf("¦");
  text = text.replace("¦", "");
  dispatch({ from: start, to: end, insert: text }, start + (caret < 0 ? text.length : caret));
  if (e.complete) startCompletion(view);
}

/** 0: does not match, else higher is better. */
export function score(query, names) {
  if (!query) return 1;
  let best = 0;
  for (const n of names) {
    const s = n.toLowerCase();
    if (s.startsWith(query)) return 3;
    if ((" " + s).includes(" " + query)) best = Math.max(best, 2);
    else if (query.length > 2 && s.includes(query)) best = Math.max(best, 1);
  }
  return best;
}

/** Completion source (CodeMirror CompletionContext). */
export function slashComplete({ state, pos }) {
  const line = state.doc.lineAt(pos);
  const m = /(?:^|\s)\/((?:[\p{L}\p{N}][\p{L}\p{N}’' _-]{0,30})?)$/u.exec(state.sliceDoc(line.from, pos));
  if (!m || /^\S/.test(state.sliceDoc(pos, line.to))) return null;
  const slash = pos - m[1].length - 1;
  if (inCode(state, slash) || mathAt(state, slash)) return null;
  const query = m[1].toLowerCase();
  const options = [];
  for (const e of entries()) {
    if (e.quiet && !query) continue;
    const label = e.label ?? TEXT[e.id];
    const rank = score(query, [e.id, label, ...e.words.split(" "), e.words]);
    if (rank) options.push({ rank, label, detail: e.hint ?? e.text?.trim(), apply: (view, _, from, to) => insert(view, e, from - 1, to) });
  }
  for (const o of extSlashOptions()) {
    const rank = score(query, [o.label, o.detail || ""]);
    if (rank) options.push({ ...o, rank, apply: (view, c, from, to) => {
      // an extension inserts a block: give it a line of its own
      if (!o.inline && state.sliceDoc(line.from, from - 1).trim()) { view.dispatch({ changes: { from: from - 1, insert: "\n" } }); from++; to++; }
      o.apply(view, c, from, to);
    } });
  }
  if (!options.length) return null;
  options.sort((a, b) => b.rank - a.rank);   // stable: equal ranks keep the order above
  return { from: slash + 1, filter: false, options: options.map(({ rank, ...o }) => o) };
}
