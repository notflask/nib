// ```nib-chart blocks: what to draw and from which numbers. Pure (node can test it); chart-svg.js draws.
//
//   type: bar            bar, line, area, scatter, pie, donut
//   data: Sales          a database table or a captioned Markdown table by name, or "table 2"; without it the
//   x: Month             nearest table above the block
//   y: Income, Costs
//   group: sum           sum, avg, count or none
//   title: …   legend: off   labels: on   colors: 3, 1
//   ---                  values written in the block itself: a header row (optional), then one row per line
//   Jan, 12
import { DIVIDER, parseDelimited, parseNumber, parseTable, sniffDelimiter, splitRow, tableData, toText } from "./table-model.js";

export const LANG = "nib-chart";
export const TYPES = ["bar", "line", "area", "scatter", "pie", "donut"];
export const GROUPS = ["none", "sum", "avg", "count"];
export const MAX_SERIES = 8;
const KEYS = ["type", "data", "x", "y", "group", "title", "legend", "labels", "colors"];
const OPTION = /^[ \t]*([a-z]+)[ \t]*:[ \t]*(.*?)[ \t]*$/i;

const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
const on = (s, dflt) => (/^(on|yes|true)$/i.test(s) ? true : /^(off|no|false)$/i.test(s) ? false : dflt);

export function parseChart(text) {
  const opts = {}, data = [];
  let inline = false;
  for (const line of String(text).replace(/\r\n?/g, "\n").split("\n")) {
    if (/^[ \t]*---[ \t]*$/.test(line)) { inline = true; continue; }
    if (!line.trim()) continue;
    const m = !inline && OPTION.exec(line);
    if (m && KEYS.includes(m[1].toLowerCase())) opts[m[1].toLowerCase()] = m[2];
    else {
      const pair = !inline && /^(.+?):[ \t]+([^:]+)$/.exec(line.trim());   // "Rent: 900"
      data.push(pair && parseNumber(pair[2]) !== null ? pair[1] + "\t" + pair[2] : line.trim());
    }
  }
  const type = String(opts.type || "").toLowerCase();
  return {
    type: TYPES.includes(type) ? type : "bar",
    data: opts.data || "", x: opts.x || "", y: list(opts.y),
    group: GROUPS.includes(String(opts.group).toLowerCase()) ? opts.group.toLowerCase() : "",
    title: opts.title || "", legend: on(opts.legend, true), labels: on(opts.labels, false),
    colors: list(opts.colors).map(Number).map((n) => (Number.isInteger(n) && n >= 1 && n <= MAX_SERIES ? n : 0)),
    inline: data.length ? inlineGrid(data) : null,
  };
}

function inlineGrid(lines) {
  const text = lines.join("\n");
  const delim = text.includes("\t") ? "\t" : text.includes("|") ? "|" : sniffDelimiter(text);
  const rows = parseDelimited(text, delim).map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
  const header = rows.length > 1 && rows[0].slice(1).every((c) => parseNumber(c) === null) && rows[0].length > 1 ? rows.shift() : null;
  const width = Math.max(header?.length || 0, ...rows.map((r) => r.length));
  return { columns: header || Array.from({ length: width }, (_, i) => (i ? "Value" + (width > 2 ? " " + i : "") : "Label")), rows };
}

/** The block's text with one option changed (an empty value removes the line). Inline rows stay as they are. */
export function setOption(text, key, value) {
  const lines = String(text).replace(/\n+$/, "").split("\n").filter((l, i, all) => l !== "" || all.length > 1);
  let end = lines.findIndex((l) => /^[ \t]*---[ \t]*$/.test(l));
  if (end < 0) end = lines.length;
  const at = lines.findIndex((l, i) => i < end && OPTION.exec(l)?.[1].toLowerCase() === key);
  const v = Array.isArray(value) ? value.join(", ") : String(value ?? "");
  if (at >= 0) { if (v) lines[at] = key + ": " + v; else lines.splice(at, 1); }
  else if (v) {
    // options stay above the values
    let to = 0;
    while (to < end && KEYS.includes(OPTION.exec(lines[to])?.[1].toLowerCase())) to++;
    lines.splice(to, 0, key + ": " + v);
  }
  return lines.join("\n") + "\n";
}

// ── Tables of a note ──
const CAPTION = /^(?:Table)?:[ \t]+(\S.*)$/;

/** Every table of the note in order: { kind: "db"|"md", name, from, to, columns, rows } with cells as text. */
export function noteTables(body) {
  const lines = String(body).replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let at = 0;
  const starts = lines.map((l) => { const s = at; at += l.length + 1; return s; });
  const end = (i) => starts[i] + lines[i].length;
  for (let i = 0; i < lines.length; i++) {
    const f = /^[ \t]*(`{3,}|~{3,})[ \t]*([\w-]*)/.exec(lines[i]);
    if (f) {
      let j = i + 1;
      for (; j < lines.length; j++) { const c = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(lines[j]); if (c && c[1][0] === f[1][0] && c[1].length >= f[1].length) break; }
      if (f[2] === "nib-table") {
        const t = dbTable(lines.slice(i + 1, j).join("\n"));
        if (t) out.push({ ...t, from: starts[i], to: end(Math.min(j, lines.length - 1)) });
      }
      i = j;
      continue;
    }
    if (!lines[i].includes("|") || !lines[i + 1]?.includes("-") || !DIVIDER.test(lines[i + 1])) continue;
    const columns = splitRow(lines[i]);
    if (splitRow(lines[i + 1]).length !== columns.length) continue;
    let j = i + 2;
    while (j < lines.length && lines[j].includes("|") && lines[j].trim()) j++;
    let k = j;
    while (k < lines.length && !lines[k].trim()) k++;
    out.push({ kind: "md", name: CAPTION.exec(lines[k] || "")?.[1].trim() || "", from: starts[i], to: end(j - 1), columns, rows: lines.slice(i + 2, j).map((l) => splitRow(l).map(plain)) });
    i = j - 1;
  }
  return out;
}

const plain = (s) => s.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|~~|==|`)/g, "").replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, "$1$2");

function dbTable(text) {
  const r = parseTable(text);
  const d = r.error ? null : tableData(r.model);
  if (!d) return null;
  const cols = d.columns.filter((c) => !c.hidden);
  return {
    kind: "db", name: d.name, columns: cols.map((c) => c.name),
    rows: d.rows.map((row) => cols.map((c) => {
      const v = row.values[c.id];
      if (c.type === "checkbox") return v ? "✓" : "–";
      if (c.type === "number") return v === null ? "" : String(v);
      return v === null ? "" : toText({ type: c.type }, v);
    })),
    numbers: cols.map((c) => c.type === "number"),
  };
}

/**
 * The columns and rows a chart reads: { columns, rows, numbers, name, table } or { error: "none"|"missing" }.
 * `pos` is where the block starts in `body`.
 */
export function sourceOf(spec, body, pos = body.length) {
  if (spec.inline) return { columns: spec.inline.columns, rows: spec.inline.rows, name: "" };
  const tables = noteTables(body);
  if (spec.data) {
    const want = spec.data.toLowerCase();
    const nth = /^table[ \t]+(\d+)$/.exec(want);
    const t = tables.find((x) => x.name.toLowerCase() === want) || (nth && tables[Number(nth[1]) - 1]);
    return t ? { ...t, table: t } : { error: "missing" };
  }
  const t = tables.filter((x) => x.to <= pos).at(-1) || tables[0];
  return t ? { ...t, table: t } : { error: "none" };
}

/**
 * What is drawn: { columns, x, y, group, labels, series: [{ name, values }], xs (numbers, scatter only) } or
 * { error: "none"|"missing"|"values" }. `decimal` settles "1,5".
 */
export function chartData(spec, source, { decimal = ".", other = "Other", countName = "Count" } = {}) {
  if (source.error) return source;
  const { columns, rows } = source;
  const num = (s) => parseNumber(s, decimal);
  const find = (name) => { const n = name.toLowerCase(); return columns.findIndex((c) => c.toLowerCase() === n); };
  const numeric = columns.map((_, i) => source.numbers?.[i] ?? (rows.some((r) => num(r[i]) !== null) && rows.every((r) => !String(r[i] ?? "").trim() || num(r[i]) !== null)));
  let x = spec.x ? find(spec.x) : -1;
  if (x < 0) x = Math.max(0, spec.type === "scatter" ? numeric.indexOf(true) : numeric.indexOf(false));
  let ys = spec.y.map(find).filter((i) => i >= 0);
  if (!ys.length) ys = numeric.map((n, i) => (n && i !== x ? i : -1)).filter((i) => i >= 0);
  if (spec.type === "pie" || spec.type === "donut") ys = ys.slice(0, 1);
  ys = ys.slice(0, MAX_SERIES);
  const base = { columns, numeric, x: columns[x] ?? "", y: ys.map((i) => columns[i]) };

  if (spec.type === "scatter") {
    const pts = rows.filter((r) => num(r[x]) !== null);
    const series = ys.map((i) => ({ name: columns[i], values: pts.map((r) => num(r[i])) }));
    if (!pts.length || !series.some((s) => s.values.some((v) => v !== null))) return { ...base, error: "values" };
    return { ...base, group: "none", labels: pts.map((r) => String(r[x])), xs: pts.map((r) => num(r[x])), series };
  }

  const keys = rows.map((r) => String(r[x] ?? "").trim());
  let group = spec.group || (new Set(keys).size < keys.length ? "sum" : "none");
  if (!ys.length) group = "count";
  let labels = keys, series;
  if (group === "none") series = ys.map((i) => ({ name: columns[i], values: rows.map((r) => num(r[i])) }));
  else {
    labels = [...new Set(keys)];
    const members = new Map(labels.map((k) => [k, []]));
    keys.forEach((k, i) => members.get(k).push(rows[i]));
    const reduce = (i, group_) => {
      const v = group_.map((r) => num(r[i])).filter((n) => n !== null);
      if (!v.length) return null;
      const sum = v.reduce((a, b) => a + b, 0);
      return Number((group === "avg" ? sum / v.length : sum).toPrecision(12));
    };
    series = group === "count"
      ? [{ name: countName, values: labels.map((k) => members.get(k).length) }]
      : ys.map((i) => ({ name: columns[i], values: labels.map((k) => reduce(i, members.get(k))) }));
  }
  if (spec.type === "pie" || spec.type === "donut") {
    let parts = labels.map((label, i) => ({ label, v: series[0]?.values[i] })).filter((p) => p.v > 0);
    if (parts.length > MAX_SERIES) {
      const big = new Set([...parts].sort((a, b) => b.v - a.v).slice(0, MAX_SERIES - 1));
      parts = [...parts.filter((p) => big.has(p)), { label: other, v: parts.filter((p) => !big.has(p)).reduce((a, p) => a + p.v, 0) }];
    }
    labels = parts.map((p) => p.label);
    series = parts.length ? [{ name: series[0].name, values: parts.map((p) => p.v) }] : [];
  }
  if (!series.some((s) => s.values.some((v) => v !== null))) return { ...base, group, error: "values" };
  return { ...base, group, labels, series };
}
