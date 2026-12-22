// Markdown tables as text: cells, column widths as they look, and the edits. Pure (node can test it).
// A pipe that is escaped, or inside a code span, a formula or a [[link]], belongs to its cell and is never touched.

const PROTECTED = /\\.|(`+)(?:(?!\1)[^])*?\1|\$\$[^]*?\$\$|\$(?![\s$])(?:\\.|[^$\\])*?(?<![\s\\])\$(?!\d)|\[\[[^\]\n]*\]\]|\|/g;

/** The raw text between the pipes of a line: [{ from, to }]. The outer pipes are not cells. */
export function cellSpans(line) {
  const pipes = [];
  for (const m of line.matchAll(PROTECTED)) if (m[0] === "|") pipes.push(m.index);
  const start = line.length - line.trimStart().length, end = line.trimEnd().length;
  const edges = [...pipes];
  if (edges[0] !== start) edges.unshift(start - 1);
  if (edges.length < 2 || edges.at(-1) !== end - 1) edges.push(end);
  return edges.slice(1).map((to, i) => ({ from: edges[i] + 1, to }));
}
export const cells = (line) => cellSpans(line).map((s) => line.slice(s.from, s.to).trim());

/** Which cell the offset in the line is in. */
export function cellAt(line, offset) {
  const spans = cellSpans(line);
  const i = spans.findIndex((s) => offset <= s.to);
  return i < 0 ? spans.length - 1 : i;
}

const WIDE = /[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|\ufe0f/u;
let segmenter;
/** Columns a text takes in a fixed-width font: CJK and emoji count twice, combining marks not at all. */
export function displayWidth(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return s.length;
  segmenter ||= new Intl.Segmenter();
  let n = 0;
  for (const { segment } of segmenter.segment(s)) n += WIDE.test(segment) ? 2 : /^[\p{M}\p{Cf}]+$/u.test(segment) ? 0 : 1;
  return n;
}

const SEPARATOR = /^:?-+:?$/;
const pad = (s, width) => s + " ".repeat(Math.max(0, width - displayWidth(s)));
export const alignOf = (sep) => (sep.startsWith(":") ? (sep.endsWith(":") ? "center" : "left") : sep.endsWith(":") ? "right" : "");
const SEPS = { left: ":---", center: ":---:", right: "---:", "": "---" };

/**
 * One edit of the table written in `lines` with the caret in row `r`, column `c`. Returns the new text with all
 * columns aligned, the caret's new cell and its offset; undefined when `lines` is not a table. `id`: format, row,
 * dropRow, col, dropCol, rise, fall, colLeft, colRight, alignLeft, alignCenter, alignRight.
 */
export function tableEdit(lines, id, r, c) {
  const indent = /^[ \t]*/.exec(lines[0])[0];
  const rows = lines.map(cells);
  if (!rows[1]?.every((x) => SEPARATOR.test(x)) || rows[0].length !== rows[1].length) return undefined;
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  for (const [i, row] of rows.entries()) while (row.length < width) row.push(i === 1 ? "---" : "");
  c = Math.max(0, Math.min(c, width - 1));
  if (id === "row") { r = Math.max(2, r + 1); rows.splice(r, 0, Array(width).fill("")); }
  if (id === "dropRow" && r >= 2) { rows.splice(r, 1); r = Math.min(r, rows.length - 1); }
  if (id === "col") { c++; rows.forEach((row, i) => row.splice(c, 0, i === 1 ? "---" : "")); }
  if (id === "dropCol" && width > 1) { rows.forEach((row) => row.splice(c, 1)); c = Math.min(c, width - 2); }
  const down = id === "rise" ? -1 : id === "fall" ? 1 : 0;
  if (down && r >= 2 && r + down >= 2 && r + down < rows.length) { [rows[r], rows[r + down]] = [rows[r + down], rows[r]]; r += down; }
  const across = id === "colLeft" ? -1 : id === "colRight" ? 1 : 0;
  if (across && c + across >= 0 && c + across < rows[0].length) { for (const row of rows) [row[c], row[c + across]] = [row[c + across], row[c]]; c += across; }
  const align = { alignLeft: "left", alignCenter: "center", alignRight: "right" }[id];
  if (align) rows[1][c] = SEPS[alignOf(rows[1][c]) === align ? "" : align];
  const sizes = rows[1].map((s, j) => rows.reduce((n, row, i) => (i === 1 ? n : Math.max(n, displayWidth(row[j]))), 3 + s.replace(/-/g, "").length));
  const rendered = rows.map((row, i) => row.map((s, j) => (i === 1 ? s.replace(/-+/, "-".repeat(sizes[j] - s.replace(/-/g, "").length)) : pad(s, sizes[j]))));
  const output = rendered.map((row) => indent + "| " + row.join(" | ") + " |");
  const offset = output.slice(0, r).reduce((n, s) => n + s.length + 1, 0) + indent.length + 2 + rendered[r].slice(0, c).reduce((n, s) => n + s.length + 3, 0);
  return { insert: output.join("\n"), offset, r, c, text: rows[r][c] };
}

/** Rows of a spreadsheet copy (tab separated, at least two rows and two columns), else null. */
export function tsvGrid(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines.length < 2 || lines.length > 2000 || lines.some((l) => l.startsWith("\t"))) return null;
  const grid = lines.map((l) => l.split("\t"));
  const width = grid[0].length;
  if (width < 2 || width > 40 || grid.some((r) => r.length !== width)) return null;
  return grid.map((r) => r.map((v) => v.trim().replace(/^"([^]*)"$/, "$1").replace(/\|/g, "\\|")));
}

/** A grid (first row = header) as an aligned table; columns of numbers are set right. */
export function gridTable(grid) {
  const numbers = grid[0].map((_, j) => grid.slice(1).some((r) => r[j]) && grid.slice(1).every((r) => !r[j] || /^[+-]?[€$£]?\s?\d[\d.,\s']*\s?[%€$£]?$/.test(r[j])));
  const line = (r) => "| " + r.join(" | ") + " |";
  return tableEdit([line(grid[0]), line(numbers.map((n) => (n ? "---:" : "---"))), ...grid.slice(1).map(line)], "format", 0, 0).insert;
}
