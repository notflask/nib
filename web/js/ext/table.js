// Database table (extension): ```nib-table blocks are a small database inside a note (format: table-model.js).
// The editor shows the block as a live grid (table-view.js); preview, presentations and exports show a static table.
import { findFences, isEnabled } from "../extensions.js";
import { diffChange } from "../ext-host.js";
import { LANG, fromGrid, markdownTableAt, parseDelimited, parseTable, serializeTable, sniffDelimiter, staticTable } from "./table-model.js";
import { i18nObject, f, tx, txn, locale } from "../i18n.js";

export const TEXT = i18nObject("table", {
  insert: "Insert database table",
  slash: "Database table",
  slashHint: "Columns with types, views and totals",
  fromMarkdown: "Turn Markdown table into database table",
  toMarkdown: "Turn into Markdown table",
  importCsv: "Import CSV…",
  exportCsv: "Export CSV",
  noMarkdown: "Put the cursor inside a Markdown table first",
  invalid: "This table can’t be read, so it is left unchanged. Fix its source to edit it.",
  invalidAt: f("Line {0}"),
  tooNew: "This table was written by a newer version of Nib. It is left unchanged.",
  tooLarge: "The table would be over its size limit (1 MiB, 5,000 rows, 40 columns)",
  moved: "The table changed in the note. Nothing was written.",
  csvFailed: "Couldn’t read that CSV file",
  csvSaveFailed: "Couldn’t save the CSV file",
  lost: (n) => txn(n, "{n} value can’t be read as this type and will be removed. Continue?", "{n} values can’t be read as this type and will be removed. Continue?"),
  lostMarkdown: f("A Markdown table can’t keep {0}. Convert anyway?"),
  lostColors: "option colours", lostFormats: "number formats", lostView: "views and hidden columns",
  skipped: (n) => txn(n, "{n} value didn’t fit its column", "{n} values didn’t fit their columns"),
  edit: "Edit table",
  editSource: "Edit source",
  label: "Database table",
  untitled: "Untitled",
  tableName: "Table name",
  columnName: "Column name",
  colName: "Name", colStatus: "Status", colTags: "Tags",
  todo: "To do", doing: "In progress", done: "Done",
  newRow: "New",
  newColumn: "Add column",
  column: f("Column {0}"),
  filter: "Filter", sort: "Sort", group: "Group", search: "Search", more: "More",
  addFilter: "Add filter", addSort: "Add sort", removeRule: "Remove", clearAll: "Clear all",
  and: "All of", or: "Any of", value: "Value",
  asc: "Ascending", desc: "Descending",
  none: "None",
  noValue: "No value",
  noRows: "No rows match",
  type: "Type",
  format: "Format",
  decimals: "Decimals",
  auto: "Auto",
  text: "Text", number: "Number", select: "Select", multi: "Multi-select", status: "Status", date: "Date", checkbox: "Checkbox", url: "URL", link: "Note link", unknown: "Unknown type",
  plain: "Plain", comma: "1,000", percent: "Percent", eur: "Euro", usd: "US dollar", gbp: "Pound", chf: "Franc", uah: "Hryvnia",
  opContains: "contains", opNotContains: "does not contain", opIs: "is", opIsNot: "is not", opEmpty: "is empty", opNotEmpty: "is not empty",
  opGt: "greater than", opLt: "less than", opGte: "at least", opLte: "at most", opBefore: "before", opAfter: "after", opChecked: "is checked", opUnchecked: "is not checked",
  calculate: "Calculate",
  count: "Count", filled: "Filled", sum: "Sum", avg: "Average", min: "Min", max: "Max", checked: "Checked",
  hide: "Hide column", hidden: "Hidden columns", show: "Show",
  makeChart: "Make a chart",
  moveLeft: "Move left", moveRight: "Move right", insertLeft: "Insert left", insertRight: "Insert right",
  duplicate: "Duplicate", delete: "Delete",
  insertAbove: "Insert above", insertBelow: "Insert below", moveUp: "Move up", moveDown: "Move down",
  row: f("Row {0}"),
  rows: (n) => txn(n, "{n} row", "{n} rows"),
  sortedNoDrag: "Remove the sort to move rows by hand",
  searchOrCreate: "Search or create…",
  create: "Create",
  rename: "Rename",
  color: f("Colour {0}"),
  clear: "Clear",
  today: "Today",
  prevMonth: "Previous month",
  nextMonth: "Next month",
  dateHint: "Date",
  noteName: "Note title…",
  open: "Open",
  undo: "Undo",
});

export const calcLabels = () => ({ count: TEXT.count, filled: TEXT.filled, sum: TEXT.sum, avg: TEXT.avg, min: TEXT.min, max: TEXT.max, checked: TEXT.checked });
export const errorText = (r) => (r.error === "version" ? TEXT.tooNew : TEXT.invalid + (r.line ? " (" + TEXT.invalidAt(r.line) + ")" : ""));
export const decimalMark = () => { try { return (1.1).toLocaleString(locale()).charAt(1) || "."; } catch { return "."; } };

export function newTable() {
  return {
    head: { table: 1 }, view: null, viewLine: {},
    cols: [
      { col: "name", name: TEXT.colName, type: "text", w: 240 },
      { col: "status", name: TEXT.colStatus, type: "status", options: [{ n: TEXT.todo, c: 5 }, { n: TEXT.doing, c: 0 }, { n: TEXT.done, c: 1 }] },
      { col: "tags", name: TEXT.colTags, type: "multi", options: [] },
    ],
    rows: [{}, {}, {}],
  };
}
const fence = (model) => "```" + LANG + "\n" + serializeTable(model) + "```\n";

// ── Finding and rewriting a block in the note ────────────────────────────────
const trim = (s) => s.replace(/^[ \t]+/gm, "").replace(/\n+$/, ""); // JSON lines: leading blanks never matter
function blocks(body) {
  return findFences(body, LANG).map((f) => {
    const indent = /^[ \t]*/.exec(body.slice(f.fenceFrom))[0];
    let text = body.slice(f.from, f.to);
    if (indent) text = text.split("\n").map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l)).join("\n");
    return { f, indent, text };
  });
}
/** The block the grid was drawn from: by position, and only if its text is still the one the grid knows. */
export function locate(body, index, expected) {
  const all = blocks(body);
  if (all[index] && trim(all[index].text) === trim(expected)) return all[index];
  const same = all.filter((b) => trim(b.text) === trim(expected));
  return same.length === 1 ? same[0] : null;
}

function io(api, at) {
  return {
    current: () => blocks(api.note.body())[at.index]?.text ?? null,
    write(expected, next) {
      const body = api.note.body(), b = locate(body, at.index, expected);
      if (!b) { api.toast(TEXT.moved); return false; }
      const old = body.slice(b.f.from, b.f.to);
      const content = b.indent ? next.split("\n").map((l) => (l ? b.indent + l : l)).join("\n") : next;
      const c = diffChange(old, content);
      api.note.replaceRange(b.f.from + c.from, b.f.from + c.to, c.insert);
      return api.note.body() !== body; // a read-only editor (another tab has the vault) drops the change
    },
    /** Replace the whole block, fences included, with other Markdown. */
    replaceAll(expected, markdown) {
      const b = locate(api.note.body(), at.index, expected);
      if (!b) { api.toast(TEXT.moved); return false; }
      api.note.replaceRange(b.f.fenceFrom, b.f.fenceTo, markdown);
      return true;
    },
    revealSource(expected) {
      const b = locate(api.note.body(), at.index, expected);
      if (b) api.note.reveal(b.f.from);
    },
    /** "Make a chart" (null while the chart extension is off). */
    chart: isEnabled("chart") ? async (expected, name) => {
      const { makeChart } = await import("./chart-view.js");
      const b = locate(api.note.body(), at.index, expected);
      if (!b) { api.toast(TEXT.moved); return; }
      makeChart(api, b.f.fenceTo, { to: b.f.fenceTo, name });
    } : null,
    undo: () => api.note.undo(),
    redo: () => api.note.redo(),
  };
}

export async function saveCsv(api, name, text) {
  const file = (name || "table").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-") + ".csv";
  try {
    if (typeof __WEB__ !== "undefined" && __WEB__) {
      const blob = new File([text], file, { type: "text/csv" });
      if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [blob] })) { await navigator.share({ files: [blob] }); return; }
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement("a"), { href: url, download: file });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("export_drawing", { kind: "csv", data: text });
    }
  } catch (e) { if (e?.name !== "AbortError") api.toast(TEXT.csvSaveFailed); }
}

/** Ask for a CSV file and turn it into a table model (null when unusable). */
export function pickCsv(api, done) {
  const input = document.createElement("input");
  input.type = "file"; input.accept = ".csv,.tsv,text/csv,text/tab-separated-values";
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    let model = null;
    try {
      if (file.size > 2 << 20) { api.toast(TEXT.tooLarge); return; }
      const text = await file.text();
      const grid = parseDelimited(text, sniffDelimiter(text));
      if (grid.length) model = fromGrid(grid[0], grid.slice(1), decimalMark(), file.name.replace(/\.[^.]+$/, "").slice(0, 200));
    } catch { /* reported below */ }
    if (!model || serializeTable(model) === null) api.toast(model ? TEXT.tooLarge : TEXT.csvFailed);
    else done(model);
  });
  input.click();
}

export function activate(api) {
  let view = null; // the grid is its own chunk, loaded with the first table
  const loadView = () => (view ||= import("./table-view.js"));

  async function grid(el, source, at) {
    const m = await loadView();
    el._nt = m.createGrid(el, { api, source, ...io(api, at) });
    el._ntAt = at;
  }
  const errorBox = (r) => Object.assign(document.createElement("div"), { className: "pv-error", textContent: errorText(r) });

  /** Preview, presentations: a clean static table; "Edit table" turns it into the grid in place. */
  function staticView(source, at) {
    const wrap = document.createElement("div");
    wrap.className = "nt-preview";
    const r = parseTable(source);
    if (r.error) { wrap.append(errorBox(r)); return wrap; }
    const model = r.blank ? newTable() : r.model;
    wrap.innerHTML = `<div class="nt-scroll-static">${staticTable(model, { locale: locale(), labels: { calc: calcLabels(), none: TEXT.noValue } })}</div>`;
    const b = document.createElement("button");
    b.type = "button"; b.className = "nt-editbtn"; b.textContent = TEXT.edit;
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      const el = document.createElement("div");
      wrap.textContent = "";
      wrap.append(el);
      await grid(el, source, at);
    });
    wrap.append(b);
    return wrap;
  }

  const kept = new WeakMap(); // preview host -> grids by block index, so editing survives a re-render
  api.registerBlockRenderer(LANG, {
    preview(source, ctx) {
      const list = (ctx.host && kept.get(ctx.host)) || [];
      const old = list[ctx.index];
      const live = old?.wrap.firstElementChild;
      if (live?._nt && old.noteId === api.note.id()) { live._nt.update(source); return old.wrap; }
      const wrap = staticView(source, { index: ctx.index });
      // an embedded note is another file: its table is read here, not edited
      if (ctx.el?.closest(".embed-body")) wrap.querySelector(".nt-editbtn")?.remove();
      list[ctx.index] = { wrap, noteId: api.note.id() };
      if (ctx.host) kept.set(ctx.host, list);
      return wrap;
    },
    async editorWidget(source, ctx) {
      const el = document.createElement("div");
      el.className = "nt-widget";
      const r = parseTable(source);
      if (r.error) el.append(errorBox(r));
      else await grid(el, source, { index: ctx.index });
      return el;
    },
    /** Keep the grid (scroll position, focus) when only the block's text changed. */
    editorUpdate(dom, source, ctx) {
      const el = dom.firstElementChild;
      if (!el?._nt || parseTable(source).error) return false;
      el._ntAt.index = ctx.index;
      el._nt.update(source);
      return true;
    },
    /** A readable block is replaced by the grid; anything else stays visible as source. */
    replaces: (source) => !parseTable(source).error,
    guarded: true, // one Backspace only selects it; a caret inside shows the source
  });

  /** Put a new block at `pos`, on its own lines and outside other fences. */
  function insert(model, pos) {
    api.note.reveal();
    const body = api.note.body();
    let at = Math.min(pos ?? api.note.cursor() ?? body.length, body.length);
    for (const f of findFences(body, "")) if (at > f.fenceFrom && at < f.fenceTo) at = f.fenceTo;
    if (at > 0 && body[at - 1] !== "\n" && body.slice(body.lastIndexOf("\n", at - 1) + 1, at).trim()) { const n = body.indexOf("\n", at); at = n < 0 ? body.length : n; }
    const before = at === 0 || body.slice(0, at).endsWith("\n\n") ? "" : body[at - 1] === "\n" ? "\n" : "\n\n";
    const after = body[at] === "\n" || at === body.length ? "" : "\n";
    api.note.replaceRange(at, at, before + fence(model) + after);
  }

  api.registerCommand({ id: "insert", title: TEXT.insert, icon: "table", run: () => insert(newTable()) });
  api.registerSlash({ id: "table", label: TEXT.slash, detail: TEXT.slashHint, run: (_view, pos) => insert(newTable(), pos) });
  api.registerCommand({ id: "import", title: TEXT.importCsv, icon: "table", when: () => api.note.id() != null, run: () => pickCsv(api, (m) => insert(m)) });
  const mdTable = () => { const at = api.note.cursor(); return at === null ? null : markdownTableAt(api.note.body(), at); };
  api.registerCommand({
    id: "from-markdown", title: TEXT.fromMarkdown, icon: "table",
    when: () => api.note.id() != null && !!mdTable(),
    run: () => {
      const t = mdTable();
      if (!t) { api.toast(TEXT.noMarkdown); return; }
      const model = fromGrid(t.header, t.rows, decimalMark());
      if (!model || serializeTable(model) === null) { api.toast(TEXT.tooLarge); return; }
      api.note.reveal();
      api.note.replaceRange(t.from, t.to, fence(model).replace(/\n$/, ""));
    },
  });
}
