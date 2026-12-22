import { TEXT as EMOJI } from "./editor-emoji.js";
import { slashComplete } from "./slash.js";
import { alignOf, cellAt, cells, gridTable, tableEdit, tsvGrid } from "./md-table.js";
import { commands as commandList, isEnabled } from "./extensions.js";
import { mathAt } from "./math-context.js";
import { isolateHistory } from "@codemirror/commands";
import { icon } from "./icons.js";
import { CALLOUTS, CALLOUT_LINE, calloutType, columnBlocks } from "./md-ext.js";
import { mathComplete } from "./math-snippets.js";
import { EditorSelection, Prec, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, showTooltip } from "@codemirror/view";
import * as commands from "@codemirror/commands";
import { selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { indentUnit, syntaxTree } from "@codemirror/language";
import { acceptCompletion, closeCompletion, completionStatus, selectedCompletion } from "@codemirror/autocomplete";
import { getCM } from "@replit/codemirror-vim";
import { languages } from "@codemirror/language-data";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("editor-power", {
  bold: "Bold",
  italic: "Italic",
  strike: "Strikethrough",
  code: "Inline code",
  link: "Insert link",
  mark: "Highlight",
  comment: "Toggle comment",
  quote: "Block quote",
  bullet: "Bullet list",
  ordered: "Numbered list",
  task: "Task list",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  h4: "Heading 4",
  duplicate: "Duplicate lines",
  up: "Move lines up",
  down: "Move lines down",
  remove: "Delete lines",
  join: "Join lines",
  sort: "Sort lines ascending",
  reverse: "Sort lines descending",
  upper: "Uppercase",
  lower: "Lowercase",
  title: "Title case",
  above: "Add cursor above",
  below: "Add cursor below",
  next: "Select next occurrence",
  all: "Select all occurrences",
  expand: "Expand selection",
  left: "Previous subword",
  right: "Next subword",
  indent: "Indent list",
  outdent: "Outdent list",
  number: "Renumber list",
  format: "Format table",
  row: "Table · Add row below",
  dropRow: "Table · Delete row",
  col: "Table · Add column right",
  dropCol: "Table · Delete column",
  rise: "Table · Move row up",
  fall: "Table · Move row down",
  colLeft: "Table · Move column left",
  colRight: "Table · Move column right",
  alignLeft: "Table · Align column left",
  alignCenter: "Table · Align column centre",
  alignRight: "Table · Align column right",
  chart: "Table · Make a chart",
  block: "Code block",
  rule: "Horizontal rule",
  table: "Table",
  image: "Image",
  alert: "GitHub alert",
  wiki: "Note link",
  copy: "Copy code",
  copied: "Copied",
  failed: "Copy failed",
  toolbar: "Formatting",
  header: "Header",
  value: "Value",
  hints: "↑ ↓  ↵",
  symbols: Object.freeze({
    bold: "B",
    italic: "I",
    strike: "S",
    code: "<>",
    link: "↗",
    h2: "H2",
    bullet: "• ≡",
    ordered: "1 ≡",
    task: "☑",
    quote: "❝",
    mark: "A̲",
  }),
});

const prefixes = {
  h1: "# ",
  h2: "## ",
  h3: "### ",
  h4: "#### ",
  bullet: "- ",
  ordered: "1. ",
  task: "- [ ] ",
  quote: "> ",
};
const pairs = {
  bold: ["**"],
  italic: ["*"],
  strike: ["~~"],
  code: ["`"],
  link: ["[", "](https://)"],
  mark: ["<mark>", "</mark>"],
  comment: ["<!-- ", " -->"],
};
const cases = {
  upper: (s) => s.toUpperCase(),
  lower: (s) => s.toLowerCase(),
  title: (s) => s.toLowerCase().replace(/\p{L}[\p{L}\p{M}’']*/gu, (w) => w.charAt(0).toUpperCase() + w.slice(1)),
};

function inline(view, id) {
  const { state } = view;
  view.dispatch(
    state.changeByRange((range) => {
      let { from, to } = range;
      if (range.empty && (cases[id] || id === "comment")) {
        const target = cases[id] ? state.wordAt(from) : state.doc.lineAt(from);
        if (!target) return { range };
        ({ from, to } = target);
      }
      const source = state.sliceDoc(from, to);
      const [a = "", b = a] = pairs[id] || [];
      const unwrap =
        !(
          id === "italic" &&
          state.sliceDoc(Math.max(0, from - 2), from) === "**" &&
          state.sliceDoc(to, to + 2) === "**"
        ) &&
        a &&
        from >= a.length &&
        state.sliceDoc(from - a.length, from) === a &&
        state.sliceDoc(to, to + b.length) === b;
      const insert = cases[id] ? cases[id](source) : unwrap ? source : a + source + b;
      if (unwrap) {
        from -= a.length;
        to += b.length;
      }
      const start = from + (unwrap ? 0 : a.length);
      const selection =
        id === "link" && source && !unwrap
          ? EditorSelection.range(start + source.length + 2, from + insert.length - 1)
          : EditorSelection.range(start, start + (cases[id] ? insert.length : source.length));
      return { changes: { from, to, insert }, range: selection };
    }),
  );
}

const list = /^([ \t]*)([-+*]|\d+[.)])\s+/;
// keepStart: the list at the first line's depth goes on counting from its own first number.
function renumber(lines, keepStart = false) {
  const counts = new Map();
  let root = keepStart ? list.exec(lines[0] || "")?.[1].length : undefined;
  return lines.map((line) => {
    const m = list.exec(line);
    if (!m) return line;
    const depth = m[1].length;
    for (const d of counts.keys()) if (d > depth) counts.delete(d);
    if (!/^\d/.test(m[2])) {
      counts.delete(depth);
      return line;
    }
    let n = (counts.get(depth) || 0) + 1;
    if (depth === root) { n = parseInt(m[2], 10); root = undefined; }
    counts.set(depth, n);
    return line.replace(/\d+/, String(n));
  });
}

function transform(lines, id) {
  if (id === "join") return [lines.join("\n").replace(/[ \t]*\n[ \t]*/g, " ")];
  if (id === "sort" || id === "reverse")
    return [...lines].sort((a, b) => a.localeCompare(b) * (id === "sort" ? 1 : -1));
  const prefix = prefixes[id];
  const strip = lines.every((s) => (id === "ordered" ? /^\d+\. /.test(s) : s.startsWith(prefix)));
  return lines.map((s, i) =>
    strip ? s.replace(id === "ordered" ? /^\d+\. / : prefix, "") : (id === "ordered" ? i + 1 + ". " : prefix) + s,
  );
}

function editLines(view, id) {
  const { doc, selection } = view.state;
  const { from, to, empty } = selection.main;
  let first = doc.lineAt(from).number,
    last = doc.lineAt(empty ? to : to - 1).number;
  const begin = first;
  let end = last;
  const nesting = ["indent", "outdent", "number"].includes(id);
  if (nesting) {
    if (!list.test(doc.line(first).text) || inFence(view.state, from)) return false;
    // Keep descendants attached to the last selected list item.
    const parent = list.exec(doc.line(end).text);
    while (parent && end < doc.lines) {
      const child = list.exec(doc.line(end + 1).text);
      if (!child || child[1].length <= parent[1].length) break;
      end++;
    }
    while (first > 1 && list.test(doc.line(first - 1).text)) first--;
    while (last < doc.lines && list.test(doc.line(last + 1).text)) last++;
  } else if (id === "join" && first === last && last < doc.lines) last++;
  const a = doc.line(first).from,
    b = doc.line(last).to;
  const lines = doc.sliceString(a, b).split("\n");
  let unit = view.state.facet(indentUnit), back = unit.length;
  // With spaces, nesting follows the parent's text column: under "1. " that is three spaces, however small the tab size.
  if (nesting && unit !== "\t") {
    const own = list.exec(doc.line(begin).text)[1].length;
    for (let n = begin - 1; n >= first; n--) {
      const m = list.exec(doc.line(n).text);
      if (m[1].length > own) continue;
      if (id === "indent" && m[1].length === own) unit = " ".repeat(Math.max(unit.length, m[0].length - own));
      if (id === "outdent" && m[1].length < own) back = own - m[1].length;
      if (id === "indent" || m[1].length < own) break;
    }
  }
  const result = nesting
    ? renumber(
        lines.map((s, i) => {
          if (i + first < begin || i + first > end) return s;
          if (id === "indent") return unit + s;
          if (id === "outdent") return unit === "\t" && s.startsWith(unit) ? s.slice(1) : s.replace(new RegExp("^[ \t]{0," + back + "}"), "");
          return s;
        }),
        id !== "number",
      )
    : transform(lines, id);
  const insert = result.join("\n");
  const map = (pos) => {
    const l = doc.lineAt(pos),
      i = l.number - first;
    if (id === "join" && i === 0) return pos;
    if (i >= result.length) return a + insert.length;
    return a + result.slice(0, i).reduce((n, s) => n + s.length + 1, 0) + Math.max(0, result[i].length - (l.to - pos));
  };
  view.dispatch({
    changes: { from: a, to: b, insert },
    selection: empty
      ? { anchor: map(from) }
      : nesting
        ? { anchor: map(from), head: map(to) }
        : { anchor: a, head: a + insert.length },
    scrollIntoView: true,
  });
  return true;
}

// ── Markdown tables ──
/** The table around the caret line: { from, to, lines, r, c }. Not in code, formulas or a quote. */
function tableAt(state, pos = state.selection.main.head) {
  const { doc } = state, line = doc.lineAt(pos);
  const row = (n) => doc.line(n).text.trimStart().startsWith("|");
  if (!row(line.number) || inFence(state, line.from) || mathAt(state, line.from + line.text.indexOf("|"))) return null;
  let a = line.number, b = a;
  while (a > 1 && row(a - 1)) a--;
  while (b < doc.lines && row(b + 1)) b++;
  if (b === a) return null;
  const from = doc.line(a).from, to = doc.line(b).to;
  const lines = doc.sliceString(from, to).split("\n");
  const sep = cells(lines[1]);
  if (!sep.every((x) => /^:?-+:?$/.test(x)) || cells(lines[0]).length !== sep.length) return null;
  return { from, to, lines, r: line.number - a, c: Math.min(sep.length - 1, cellAt(line.text, pos - line.from)) };
}

/** Writes an edited table as one undo step, with the caret's cell selected. */
function writeTable(view, t, edit, userEvent = "input.format") {
  const at = t.from + edit.offset;
  const same = edit.insert === view.state.sliceDoc(t.from, t.to);
  view.dispatch({
    changes: same ? [] : { from: t.from, to: t.to, insert: edit.insert },
    selection: { anchor: at, head: at + edit.text.length },
    scrollIntoView: true,
    userEvent,
    annotations: isolateHistory.of("full"),
  });
}

function tableCommand(view, id) {
  if (view.state.readOnly) return;
  const t = tableAt(view.state);
  const edit = t && tableEdit(t.lines, id, t.r, t.c);
  if (edit) writeTable(view, t, edit);
}

// Tab, Shift-Tab and Enter inside a table move between cells; a row is added at the end, an empty last row leaves the table.
function tableKey(view, key) {
  const { state } = view, sel = state.selection.main, { doc } = state;
  const line = doc.lineAt(sel.head);
  if (state.readOnly || doc.lineAt(sel.anchor).number !== line.number) return false;
  if (key === "enter" && (!sel.empty || sel.head === line.from)) return false;
  const vim = getCM(view)?.state.vim;
  if (vim && !vim.insertMode) return false;
  const t = tableAt(state);
  if (!t) return false;
  const lines = t.lines, width = cells(lines[0]).length;
  let { r, c } = t;
  if (key === "enter") {
    if (r >= 2 && r === lines.length - 1 && cells(line.text).every((x) => !x)) {
      view.dispatch({ changes: { from: line.from - 1, to: line.to, insert: "\n" }, selection: { anchor: line.from }, scrollIntoView: true, userEvent: "delete" });
      return true;
    }
    r = Math.max(2, r + 1);
  } else {
    const step = key === "tab" ? 1 : -1;
    c += step;
    if (c >= width) { c = 0; r++; }
    if (c < 0) { c = width - 1; r--; }
    if (r === 1) r += step;
    if (r < 0) { r = 0; c = 0; }
  }
  if (r >= lines.length) lines.push(/^[ \t]*/.exec(lines[0])[0] + "|" + "  |".repeat(width));
  const edit = tableEdit(lines, "format", r, c);
  if (!edit) return false;
  writeTable(view, t, edit, "input");
  return true;
}

// A table that was typed in lines its columns up once the caret has left it.
const tableTidy = ViewPlugin.fromClass(class {
  constructor() { this.dirty = null; }   // a position in the edited table
  update(u) {
    if (u.docChanged && this.dirty !== null) this.dirty = u.changes.mapPos(this.dirty);
    if (u.transactions.some((tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"))) { this.dirty = null; return; }
    if (u.docChanged && u.transactions.some((tr) => tr.isUserEvent("input.type") || tr.isUserEvent("delete"))) {
      const head = u.state.selection.main.head;
      if (u.state.doc.lineAt(head).text.trimStart().startsWith("|")) this.dirty = head;
    }
    if (this.dirty === null || !u.selectionSet) return;
    const { doc } = u.state;
    const here = doc.lineAt(u.state.selection.main.head).number, there = doc.lineAt(Math.min(this.dirty, doc.length)).number;
    for (let n = Math.min(here, there); n <= Math.max(here, there); n++) {
      if (doc.line(n).text.trimStart().startsWith("|")) continue;
      // another block lies between: the caret is outside the table
      const pos = this.dirty;
      this.dirty = null;
      queueMicrotask(() => {
        const { view } = u;
        if (view.state.readOnly || !view.dom.isConnected || view.state.doc !== doc) return;
        const t = tableAt(view.state, pos);
        const edit = t && tableEdit(t.lines, "format", t.r, t.c);
        if (edit && edit.insert !== view.state.sliceDoc(t.from, t.to)) view.dispatch({ changes: { from: t.from, to: t.to, insert: edit.insert }, userEvent: "input.format", annotations: isolateHistory.of("full") });
      });
      return;
    }
  }
});

// The buttons of the table the caret is in.
const TABLE_TOOLS = [["row", "rowAdd"], ["dropRow", "rowRemove"], ["rise", "arrowUp"], ["fall", "arrowDown"], null, ["col", "colAdd"], ["dropCol", "colRemove"], ["colLeft", "arrowLeft"], ["colRight", "arrowRight"], null, ["alignLeft", "textLeft"], ["alignCenter", "textCenter"], ["alignRight", "textRight"], null, ["chart", "barChart"]];
function tableBar(view) {
  const dom = document.createElement("div");
  dom.className = "power-bar table-bar";
  dom.setAttribute("role", "toolbar");
  dom.setAttribute("aria-label", TEXT.table);
  for (const tool of TABLE_TOOLS) {
    if (!tool) { dom.append(Object.assign(document.createElement("i"), { className: "table-sep" })); continue; }
    const [id, glyph] = tool;
    if (id === "chart" && !isEnabled("chart")) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.title = id === "chart" ? TEXT.chart : TEXT[id];
    button.setAttribute("aria-label", button.title);
    button.innerHTML = icon(glyph, 16);
    button.dataset.id = id;
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = () => {
      if (id !== "chart") return run(view, id);
      const t = tableAt(view.state);
      if (t) commandList().find((c) => c.id === "chart:insert")?.run();
    };
    dom.append(button);
  }
  dom.onkeydown = (e) => {
    const all = [...dom.querySelectorAll("button")], at = all.indexOf(e.target);
    if (e.key === "Escape") view.focus();
    if (e.key === "ArrowRight") all[(at + 1) % all.length].focus();
    if (e.key === "ArrowLeft") all[(at + all.length - 1) % all.length].focus();
  };
  const press = (state) => {
    const t = tableAt(state);
    const on = t && alignOf(cells(t.lines[1])[t.c]);
    for (const b of dom.querySelectorAll("[data-id^=align]")) b.setAttribute("aria-pressed", String(b.dataset.id.toLowerCase() === "align" + on));
  };
  press(view.state);
  return { dom, update: (u) => { if (u.docChanged || u.selectionSet) press(u.state); } };
}
const tableTools = StateField.define({
  create: (state) => tableTip(state),
  update: (value, tr) => (tr.docChanged || tr.selection ? tableTip(tr.state) : value),
  provide: (f) => showTooltip.from(f),
});
const tips = new Map();   // start of table -> tooltip, so that moving inside a table keeps its bar
function tableTip(state) {
  const sel = state.selection.main;
  if (state.readOnly || state.selection.ranges.length > 1 || state.doc.lineAt(sel.anchor).number !== state.doc.lineAt(sel.head).number) return null;
  const t = tableAt(state);
  if (!t) return null;
  let tip = tips.get(t.from);
  if (!tip) { if (tips.size > 50) tips.clear(); tips.set(t.from, (tip = { pos: t.from, above: true, create: tableBar })); }
  return tip;
}

// Cells copied from a spreadsheet become a table (or fill the cells from the caret on).
function pasteTable(e, view) {
  const grid = tsvGrid(e.clipboardData?.getData("text/plain"));
  const { state } = view, sel = state.selection.main;
  if (!grid || state.readOnly || state.selection.ranges.length > 1 || inFence(state, sel.from) || mathAt(state, sel.from)) return false;
  e.preventDefault();
  const t = tableAt(state);
  if (t) {
    const rows = t.lines.map(cells);
    const at = t.r < 2 ? (t.r === 0 ? 0 : 2) : t.r;
    const width = Math.max(rows[0].length, t.c + grid[0].length);
    grid.forEach((values, i) => {
      // the header row is followed by the separator
      const r = at === 0 && i > 0 ? i + 1 : at + i;
      while (rows.length <= r) rows.push([]);
      values.forEach((v, j) => { while (rows[r].length < t.c + j) rows[r].push(""); rows[r][t.c + j] = v; });
    });
    for (const [i, row] of rows.entries()) while (row.length < width) row.push(i === 1 ? "---" : "");
    const indent = /^[ \t]*/.exec(t.lines[0])[0];
    const edit = tableEdit(rows.map((row) => indent + "| " + row.join(" | ") + " |"), "format", t.r, t.c);
    if (edit) writeTable(view, t, edit, "input.paste");
    return true;
  }
  const line = state.doc.lineAt(sel.from);
  const before = state.sliceDoc(line.from, sel.from).trim() ? "\n\n" : line.number > 1 && state.doc.line(line.number - 1).text.trim() ? "\n" : "";
  const rest = state.sliceDoc(sel.to, state.doc.lineAt(sel.to).to).trim();
  const next = state.doc.lineAt(sel.to).number < state.doc.lines ? state.doc.line(state.doc.lineAt(sel.to).number + 1).text.trim() : "";
  const insert = before + gridTable(grid) + (rest || next ? "\n\n" : "\n");
  view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: "input.paste", scrollIntoView: true });
  return true;
}

// Enter on a suggestion that is already typed out in full (```js) goes to the next line instead of "accepting" nothing.
function acceptOrPass(view) {
  const c = selectedCompletion(view.state), head = view.state.selection.main.head;
  if (c?.type === "language" && view.state.sliceDoc(Math.max(0, head - c.label.length), head) === c.label) {
    closeCompletion(view);
    return false;
  }
  return acceptCompletion(view);
}

const native = {
  duplicate: commands.copyLineDown,
  up: commands.moveLineUp,
  down: commands.moveLineDown,
  remove: commands.deleteLine,
  above: commands.addCursorAbove,
  below: commands.addCursorBelow,
  next: selectNextOccurrence,
  all: (v) => {
    // selectSelectionMatches only starts from a single selection
    if (v.state.selection.ranges.length > 1) v.dispatch({ selection: v.state.selection.asSingle() });
    if (v.state.selection.main.empty) selectNextOccurrence(v);
    selectSelectionMatches(v);
  },
  expand: commands.selectParentSyntax,
  left: commands.cursorSubwordBackward,
  right: commands.cursorSubwordForward,
};
const defaults = { bold: "Mod+B", italic: "Mod+I", link: "Mod+K", quote: "Mod+'", next: "Mod+D", all: "Mod+Shift+D", above: "Mod+Alt+Shift+ArrowUp", below: "Mod+Alt+Shift+ArrowDown", comment: "Mod+/" };
const tables = ["format", "row", "dropRow", "col", "dropCol", "rise", "fall", "colLeft", "colRight", "alignLeft", "alignCenter", "alignRight"];
function run(view, id) {
  view.focus();
  if (native[id]) native[id](view);
  else if (pairs[id] || cases[id]) inline(view, id);
  else if (tables.includes(id)) tableCommand(view, id);
  else editLines(view, id);
}
export function powerActions(getView) {
  return [
    ...Object.keys({ ...pairs, ...prefixes, ...cases, ...native }),
    "join",
    "sort",
    "reverse",
    "indent",
    "outdent",
    "number",
    ...tables,
  ].map((id) => ({
    id: "power-" + id,
    get label() { return TEXT[id]; },
    keys: defaults[id] || "",
    editorOnly: true,
    run: () => run(getView(), id),
  }));
}

function inFence(state, pos) {
  for (let n = syntaxTree(state).resolve(pos, 1); n; n = n.parent) if (n.name === "FencedCode") return n;
  return null;
}

export function powerTests(check) {
  check("power · join", transform(["one ", " two"], "join")[0] === "one two");
  check("power · sort", transform(["b", "a"], "sort").join("") === "ab");
  check("power · title", cases.title("élan TEST") === "Élan Test");
  check("power · task toggle", transform(["- [ ] test"], "task")[0] === "test");
  check("power · indent keeps the start number", renumber(["9. a", "10. b", "   11. c"], true).join("|") === "9. a|10. b|   1. c");
  check("power · nested lists", renumber(["4. a", "  3. b", "7. c"]).join("|") === "1. a|  1. b|2. c");
  const t = ["a|b", ":--|--:", "c|d", "e|f"];
  check("power · table alignment", tableEdit(t, "format", 2, 0).insert.includes("| :--- | ---: |"));
  check("power · move row", tableEdit(t, "rise", 3, 0).insert.split("\n")[2].startsWith("| e"));
  check("power · delete row", tableEdit(t, "dropRow", 2, 0).insert.split("\n").length === 3);
  check("power · add row", tableEdit(t, "row", 2, 0).insert.split("\n").length === 5);
  check("power · delete column", tableEdit(t, "dropCol", 2, 1).insert.split("\n")[0] === "| a    |");
  check("power · escaped pipe", cells("| a\\|b | c |").length === 2);
  check("power · add column", cells(tableEdit(t, "col", 2, 0).insert.split("\n")[0]).length === 3);
  check("power · move column", tableEdit(t, "colRight", 0, 0).insert.startsWith("| b"));
}

const emojiOptions = EMOJI.emoji.split("\n").map((entry) => {
  const [label, detail] = entry.split(" ");
  return {
    label,
    detail,
    apply(view, _, from, to) {
      if (view.state.sliceDoc(to, to + 1) === ":") to++;
      view.dispatch({
        changes: { from: from - 1, to, insert: detail },
        selection: { anchor: from - 1 + detail.length },
      });
    },
  };
});
const languageOptions = [
  ...new Set(
    languages
      .flatMap((l) => [l.name, ...l.alias])
      .filter((s) => /^[\w#+.-]+$/.test(s))
      .map((s) => s.toLowerCase()),
  ),
].map((label) => ({ label, type: "language" }));
// Markdown syntax keywords, not translated: GitHub writes its five in capitals, Obsidian the rest in lower case
const alerts = CALLOUTS.map((type, i) => (i < 5 ? type.toUpperCase() : type)).map((label) => ({
  label,
  apply(view, _, from, to) {
    if (view.state.sliceDoc(to, to + 1) === "]") to++;
    view.dispatch({ changes: { from, to, insert: label + "]" }, selection: { anchor: from + label.length + 1 } });
  },
}));

export function powerComplete({ state, pos, explicit }) {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  const fence = inFence(state, line.from + before.search(/\S|$/));
  // No list right after a bare ``` : Enter there must open the block, not pick the first language.
  if (/^\s*`{3,}[\w+#.-]*$/.test(before) && (explicit || !before.endsWith("`")) && (!fence || fence.from >= line.from)) {
    return { from: line.from + before.lastIndexOf("`") + 1, options: languageOptions };
  }
  if (fence) return null;
  const menu = slashComplete({ state, pos }) || mathComplete({ state, pos });
  if (menu) return menu;
  if (/^\s*(?:>\s*)+\[![a-z]*$/i.test(before)) return { from: line.from + before.indexOf("!") + 1, options: alerts };
  if (/(?:^|[^\w]):[\w+-]{2,}$/.test(before))
    return { from: line.from + before.lastIndexOf(":") + 1, options: emojiOptions };
  return null;
}

function toolbar(view) {
  const dom = document.createElement("div");
  dom.className = "power-bar";
  dom.setAttribute("role", "toolbar");
  dom.setAttribute("aria-label", TEXT.toolbar);
  for (const [id, symbol] of Object.entries(TEXT.symbols)) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = TEXT[id];
    button.setAttribute("aria-label", TEXT[id]);
    button.textContent = symbol;
    button.className = "power-" + id;
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = () => run(view, id);
    dom.append(button);
  }
  dom.onkeydown = (e) => {
    if (e.key === "Escape") view.focus();
    if (e.key === "ArrowRight") (e.target.nextElementSibling || dom.firstChild).focus();
    if (e.key === "ArrowLeft") (e.target.previousElementSibling || dom.lastChild).focus();
  };
  return { dom };
}
const isCell = (state, r) => {
  const line = state.doc.lineAt(r.from);
  return r.to <= line.to && line.text.trimStart().startsWith("|") && cells(line.text)[cellAt(line.text, r.from - line.from)] === state.sliceDoc(r.from, r.to);
};
const selectionTools = showTooltip.compute(["selection"], (state) => {
  const r = state.selection.main;
  // not for the cell that Tab selects: that is where the table's own bar is
  return r.empty || state.selection.ranges.length > 1 || isCell(state, r) ? null : { pos: r.head, above: true, create: toolbar };
});

function codeText(state, block) {
  const line = state.doc.lineAt(block.from);
  const end =
    block.lastChild.name === "CodeMark" && block.lastChild.from > line.to
      ? state.doc.lineAt(block.lastChild.from).from
      : block.to;
  return state.sliceDoc(Math.min(end, line.to + 1), end);
}

class CopyCode extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view) {
    const button = document.createElement("button");
    button.className = "power-copy";
    button.textContent = TEXT.copy;
    button.type = "button";
    button.onkeydown = (e) => {
      if (e.key === "Escape") view.focus();
    };
    button.onclick = async () => {
      const { state } = view;
      const pos = view.posAtDOM(button);
      const line = state.doc.lineAt(pos);
      const block = inFence(state, line.to - 1);
      if (!block) return;
      try {
        await navigator.clipboard.writeText(codeText(state, block));
        button.textContent = TEXT.copied;
      } catch {
        button.textContent = TEXT.failed;
      }
      setTimeout(() => (button.textContent = TEXT.copy), 1500);
    };
    // The caret at the end of the fence line is measured against this widget: keep it zero-width so the caret stays next to the text.
    const anchor = document.createElement("span");
    anchor.className = "power-copy-anchor";
    anchor.append(button);
    return anchor;
  }
}
/** The type of the innermost callout around a line, and whether the line is its first. */
function calloutAt(state, line) {
  const at = line.from + Math.max(0, line.text.search(/\S/));
  for (let n = syntaxTree(state).resolveInner(at, 1); n; n = n.parent) {
    if (n.name !== "Blockquote") continue;
    const first = state.doc.lineAt(n.from);
    const m = CALLOUT_LINE.exec(first.text.slice(n.from - first.from));
    const type = m && calloutType(m[2]);
    if (type) return { type, head: first.number === line.number };
  }
  return null;
}

// Where the column blocks are. The note is only read again when a change touches a line that could open, part or
// close one (or a code fence around it).
const MARKERS = /:::|\+\+\+|```|~~~/;
const findColumns = (doc) => {
  const lines = doc.toString().split("\n");
  return columnBlocks(lines).map((b) => ({ from: b.open + 1, to: b.end + 1 }));   // line numbers
};
const columnLines = StateField.define({
  create: (state) => findColumns(state.doc),
  update(value, tr) {
    if (!tr.docChanged) return value;
    let again = tr.startState.doc.lines !== tr.state.doc.lines && value.length > 0;
    const near = (doc, from, to) => MARKERS.test(doc.sliceString(doc.lineAt(from).from, doc.lineAt(to).to));
    tr.changes.iterChangedRanges((a, b, c, d) => { again ||= near(tr.startState.doc, a, b) || near(tr.state.doc, c, d); });
    return again ? findColumns(tr.state.doc) : value;
  },
});

const highlighted = /(?<![\p{L}\p{N}_=])==(?![\s=])(?:(?!==)[^\n])+?(?<![\s=])==(?![=\p{L}\p{N}_])/gu;
const isCode = (state, pos) => {
  for (let n = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) if (/Code/.test(n.name)) return true;
  return false;
};

function decorate(view) {
  const ranges = [];
  const { state } = view;
  let previous = -1;
  for (const { from, to } of view.visibleRanges) {
    for (let p = from; p <= to;) {
      const line = state.doc.lineAt(p);
      p = line.to + 1;
      if (line.from === previous) continue;
      previous = line.from;
      const text = line.text;
      const cols = state.field(columnLines, false)?.find((b) => line.number >= b.from && line.number <= b.to);
      if (cols) {
        const edge = line.number === cols.from || line.number === cols.to || /^ {0,3}\+\+\+[ \t]*$/.test(text);
        ranges.push(Decoration.line({ class: "power-cols" + (edge ? " power-cols-edge" : "") }).range(line.from));
      }
      const callout = calloutAt(state, line);
      if (callout)
        ranges.push(Decoration.line({ class: "power-alert power-" + callout.type.toUpperCase() + (callout.head ? " power-alert-head" : "") }).range(line.from));
      if (text.includes("=="))
        for (const h of text.matchAll(highlighted))
          if (!isCode(state, line.from + h.index)) ranges.push(Decoration.mark({ class: "power-mark-text" }).range(line.from + h.index, line.from + h.index + h[0].length));
      const fence = inFence(state, line.from + text.search(/\S|$/));
      if (fence) {
        if (fence.from >= line.from && fence.from <= line.to)
          ranges.push(
            Decoration.line({ class: "power-fence-head" }).range(line.from),
            Decoration.widget({ widget: new CopyCode(), side: 1 }).range(line.to),
          );
        continue;
      }
      const m = list.exec(text);
      if (!m) continue;
      const start = line.from + m[1].length;
      const level = Math.floor(m[1].replace(/\t/g, " ".repeat(state.tabSize)).length / state.tabSize) % 5;
      ranges.push(
        Decoration.mark({ class: "power-marker", attributes: { style: "--marker:var(--tag-" + level + ")" } }).range(
          start,
          start + m[2].length,
        ),
      );
      if (/^\[x\](?:\s|$)/i.test(text.slice(m[0].length)))
        ranges.push(Decoration.mark({ class: "power-done" }).range(line.from + m[0].length, line.to));
    }
  }
  return Decoration.set(ranges, true);
}
const powerMarks = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = decorate(view);
    }
    update(u) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        u.startState.tabSize !== u.state.tabSize
      )
        this.decorations = decorate(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

export const powerExtensions = [
  selectionTools,
  columnLines,
  powerMarks,
  tableTools,
  tableTidy,
  EditorView.domEventHandlers({ paste: pasteTable }),
  Prec.highest(
    keymap.of([
      {
        key: "Tab",
        // tables and list indent work on the main selection: with several cursors CodeMirror's indent takes every line
        run: (v) => (completionStatus(v.state) === "active" ? acceptCompletion(v) : v.state.selection.ranges.length === 1 && (tableKey(v, "tab") || editLines(v, "indent"))),
        shift: (v) => v.state.selection.ranges.length === 1 && (tableKey(v, "back") || editLines(v, "outdent")),
      },
      { key: "Enter", run: (v) => acceptOrPass(v) || tableKey(v, "enter") },
      {
        key: "Alt-F10",
        run: (v) => {
          const pos = v.state.selection.main.head;
          const block = inFence(v.state, pos) || (pos > 0 && inFence(v.state, pos - 1));
          const button =
            v.dom.querySelector(".power-bar button") ||
            (block &&
              Array.from(v.dom.querySelectorAll(".power-copy")).find(
                (b) => v.posAtDOM(b) === v.state.doc.lineAt(block.from).to,
              ));
          button?.focus();
          return !!button;
        },
      },
    ]),
  ),
];

// Exercise the same extensions as the app without dispatching changes into a note.
export async function powerViewTests(check, createEditor, settings) {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;top:0;width:500px;opacity:0;pointer-events:none";
  document.body.append(host);
  const ed = createEditor(host, {
    settings: { ...settings, vim: false },
    onChange() {},
    titles: () => [],
    hasNote: () => false,
  });
  const v = ed.view;
  const wait = () => new Promise((resolve) => setTimeout(resolve, 200));
  try {
    ed.setDoc("one two");
    v.focus();
    v.dispatch({ selection: { anchor: 0, head: 3 } });
    check("power · toolbar", host.querySelectorAll(".power-bar button").length === 11);
    run(v, "bold");
    check("power · bold", ed.getDoc() === "**one** two");
    run(v, "bold");
    check("power · unwrap", ed.getDoc() === "one two");
    run(v, "link");
    check(
      "power · link selects URL",
      ed.getDoc() === "[one](https://) two" &&
        v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) === "https://",
    );
    ed.setDoc("1. item\n2. next\n3. last");
    v.dispatch({ selection: { anchor: 10 } });
    editLines(v, "indent");
    check("power · indent renumbers", ed.getDoc().endsWith("1. next\n2. last"));
    editLines(v, "outdent");
    check("power · outdent renumbers", ed.getDoc() === "1. item\n2. next\n3. last");
    const put = (text, at = text.length) => { ed.setDoc(text); v.dispatch({ selection: { anchor: at } }); };
    put("1. a\n2. b");
    editLines(v, "indent");
    check("power · ordered indent nests", ed.getDoc() === "1. a\n   1. b");
    put("| a | b |\n| --- | --- |\n| 1 | 2 |", 2);
    tableKey(v, "tab");
    check("power · table tab selects next cell", v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) === "b");
    v.dispatch({ selection: { anchor: v.state.doc.length } });
    tableKey(v, "enter");
    check("power · table enter adds a row", v.state.doc.lines === 4);
    tableKey(v, "enter");
    check("power · table enter on empty row leaves", v.state.doc.lines === 4 && v.state.doc.line(4).text === "");
    const press = (key) => v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    put("- a\n- ");
    press("Enter");
    check("power · enter leaves an empty item", ed.getDoc() === "- a\n");
    ed.setDoc("**");
    v.dispatch({ selection: { anchor: 1 } });
    v.state.facet(EditorView.inputHandler).some((h) => h(v, 1, 1, " ", () => v.state.update({})));
    check("power · space drops the paired star", ed.getDoc() === "* ");
    ed.setDoc("::: columns\na\n+++\nb\n:::\nafter");
    await wait();
    check("power · column lines are tinted", host.querySelectorAll(".cm-line.power-cols").length === 5);
    ed.setDoc("> [!TIP]\n- [x] done\n```js\nlet n=1\n```");
    await wait();
    check("power · alert and checked task", host.querySelector(".power-TIP") && host.querySelector(".power-done"));
    check("power · copy only on opening fence", host.querySelectorAll(".power-copy").length === 1);
    const button = host.querySelector(".power-copy");
    const block = button && inFence(v.state, v.posAtDOM(button) - 1);
    check("power · copy excludes fences", block && codeText(v.state, block) === "let n=1\n");
    for (const [input, expected] of [
      ["/task", "- [ ] "],
      [":smile", "😄"],
      ["> [!war", "> [!WARNING]"],
      ["```rust", "```rust"],
    ]) {
      ed.setDoc("");
      v.focus();
      v.dispatch({ changes: { from: 0, insert: input }, selection: { anchor: input.length }, userEvent: "input.type" });
      await wait();
      const accepted = acceptCompletion(v);
      check("power · complete " + input, accepted && ed.getDoc() === expected);
    }
  } finally {
    v.destroy();
    host.remove();
  }
}
