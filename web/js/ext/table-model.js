// Database table: the block format, its validation and every edit. Pure and DOM-free (the web export and the tests import it).
//
// A ```nib-table block is JSON Lines, one object per line, so git merges and diffs work row by row:
//   {"table":1,"name":"Tasks"}                      header (first line)
//   {"col":"t","name":"Task","type":"text","w":240} one line per column, in display order
//   {"view":{"sort":[{"col":"t","dir":"asc"}]}}     view settings (optional)
//   {"t":"Buy milk","d":true}                       one line per row: column id -> value
// Unknown fields on any line survive a round trip. Anything invalid makes the whole block read-only (never rewritten).

export const LANG = "nib-table";
export const LIMITS = { bytes: 1048576, rows: 5000, cols: 40, text: 4000, options: 200, picked: 50 };
export const TYPES = ["text", "number", "select", "multi", "status", "date", "checkbox", "url", "link"];
export const COLORS = 6; // option colour index: 0..4 are the tag hues, 5 is grey
export const NUM_FORMATS = ["plain", "comma", "percent", "eur", "usd", "gbp", "chf", "uah"];
export const CALCS = ["count", "filled", "sum", "avg", "min", "max", "checked"];
const CURRENCY = { eur: "EUR", usd: "USD", gbp: "GBP", chf: "CHF", uah: "UAH" };
const RESERVED = new Set(["col", "view", "table", "__proto__", "constructor", "prototype"]);
const ID = /^[A-Za-z0-9_-]{1,24}$/;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const isPicker = (t) => t === "select" || t === "multi" || t === "status";

const bytes = (s) => new TextEncoder().encode(s).length;
const validValue = (v) =>
  v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))
  || (typeof v === "string" && v.length <= LIMITS.text)
  || (Array.isArray(v) && v.length <= LIMITS.picked && v.every((x) => typeof x === "string" && x.length <= LIMITS.text));

function validColumn(c, ids) {
  if (typeof c.col !== "string" || !ID.test(c.col) || RESERVED.has(c.col) || ids.has(c.col)) return false;
  if (typeof c.name !== "string" || c.name.length > 200 || typeof c.type !== "string" || c.type.length > 24) return false;
  if ("w" in c && !(Number.isFinite(c.w) && c.w > 0 && c.w <= 2000)) return false;
  if ("options" in c) {
    if (!Array.isArray(c.options) || c.options.length > LIMITS.options) return false;
    if (!c.options.every((o) => isObj(o) && typeof o.n === "string" && o.n.length > 0 && o.n.length <= 200 && (!("c" in o) || Number.isInteger(o.c)))) return false;
  }
  return true;
}

function validView(v) {
  if (!isObj(v)) return false;
  if ("sort" in v && !(Array.isArray(v.sort) && v.sort.length <= 8 && v.sort.every((s) => isObj(s) && typeof s.col === "string"))) return false;
  if ("filter" in v && !(isObj(v.filter) && Array.isArray(v.filter.rules) && v.filter.rules.length <= 20 && v.filter.rules.every((r) => isObj(r) && typeof r.col === "string" && typeof r.op === "string" && validValue(r.value ?? null)))) return false;
  if ("group" in v && !(v.group === null || typeof v.group === "string")) return false;
  if ("calc" in v && !(isObj(v.calc) && Object.values(v.calc).every((x) => typeof x === "string"))) return false;
  return true;
}

/** Parse untrusted block text. { model } or { error: "size" | "syntax" | "version" | "limit" | "field", line }. */
export function parseTable(source) {
  if (typeof source !== "string" || source.length > LIMITS.bytes || bytes(source) > LIMITS.bytes) return { error: "size" };
  const model = { head: { table: 1 }, cols: [], view: null, viewLine: {}, rows: [] };
  if (!source.trim()) return { model, blank: true };
  const ids = new Set();
  const lines = source.split("\n");
  let first = true;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim();
    if (!text) continue;
    let o;
    try { o = JSON.parse(text); } catch { return { error: "syntax", line: i + 1 }; }
    if (!isObj(o)) return { error: "syntax", line: i + 1 };
    const bad = (error = "field") => ({ error, line: i + 1 });
    if (first) {
      if (!has(o, "table")) return bad("syntax");
      if (o.table !== 1) return bad("version");
      if ("name" in o && (typeof o.name !== "string" || o.name.length > 200)) return bad();
      model.head = o; first = false;
    } else if (has(o, "col")) {
      if (model.rows.length || !validColumn(o, ids)) return bad();
      ids.add(o.col); model.cols.push(o);
      if (model.cols.length > LIMITS.cols) return bad("limit");
    } else if (has(o, "view")) {
      if (model.view || !validView(o.view)) return bad();
      model.view = o.view; model.viewLine = o;
    } else if (has(o, "table")) return bad();
    else {
      for (const k in o) if (ids.has(k) && !validValue(o[k])) return bad();
      model.rows.push(o);
      if (model.rows.length > LIMITS.rows) return bad("limit");
    }
  }
  return { model };
}

/** The block text, or null when the result would be over the limits (the caller keeps the old text). */
export function serializeTable(m) {
  if (m.rows.length > LIMITS.rows || m.cols.length > LIMITS.cols) return null;
  const out = [JSON.stringify(m.head)];
  for (const c of m.cols) out.push(JSON.stringify(c));
  const view = cleanView(m.view);
  const { view: _old, ...extra } = m.viewLine || {};
  if (view || Object.keys(extra).length) out.push(JSON.stringify({ view: view || {}, ...extra }));
  for (const r of m.rows) out.push(JSON.stringify(r));
  const text = out.join("\n") + "\n";
  if (text.length > LIMITS.bytes || bytes(text) > LIMITS.bytes) return null;
  return text;
}
function cleanView(v) {
  if (!v) return null;
  const o = { ...v };
  if (!o.sort?.length) delete o.sort;
  if (!o.filter?.rules?.length) delete o.filter;
  if (!o.group) delete o.group;
  if (o.calc && !Object.keys(o.calc).length) delete o.calc;
  return Object.keys(o).length ? o : null;
}

// ── Values ───────────────────────────────────────────────────────────────────
export const colById = (m, id) => m.cols.find((c) => c.col === id);
export const value = (row, id) => (has(row, id) ? row[id] : undefined);
export const isEmpty = (v) => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length);
export const linkTitle = (v) => /^\[\[([^\]\n|#]+)(?:[|#][^\]\n]*)?\]\]$/.exec(String(v ?? "").trim())?.[1].trim() ?? "";
export const safeUrl = (v) => {
  const s = String(v ?? "").trim();
  if (/[\u0000- "<>\\^`{|}]/.test(s)) return "";
  if (/^(https?:\/\/[^/]|mailto:[^/])/i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(s)) return "https://" + s;
  return "";
};

/** "1.234,5", "1,234.5", "12 %", "€ 3" -> number. `decimal` breaks the tie for a single ambiguous separator. */
export function parseNumber(text, decimal = ".") {
  let s = String(text ?? "").replace(/[\s\u00a0\u202f'€$£₴%]|CHF|EUR|USD|GBP|UAH/gi, "").replace(/−/g, "-");
  if (!s) return null;
  const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? "." : ",";
    const grouped = new RegExp(`^[+-]?[1-9]\\d{0,2}(\\${sep}\\d{3})+$`).test(s);
    s = grouped && (s.split(sep).length > 2 || sep !== decimal) ? s.split(sep).join("") : s.replace(sep, ".");
  }
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const pad = (n) => String(n).padStart(2, "0");
export const isoDate = (y, m, d) => `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
export function parseDate(text) {
  const s = String(text ?? "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s), y, mo, d;
  if (m) [, y, mo, d] = m.map(Number);
  else if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s))) [, d, mo, y] = m.map(Number);
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) [, mo, d, y] = m.map(Number);
  else return "";
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? isoDate(y, mo, d) : "";
}

const YES = /^(true|yes|x|1|✓|✔|☑|\[x\]|ja|так|да)$/i;
const NO = /^(false|no|0|☐|\[ ?\]|nein|ні|нет)$/i;

/** Text typed, pasted or imported -> the stored value for a column. undefined = empty, null = cannot be read. */
export function fromText(col, text, decimal = ".") {
  const s = String(text ?? "").replace(/\r\n?/g, "\n").slice(0, LIMITS.text);
  if (!s.trim()) return undefined;
  switch (col.type) {
    case "number": {
      const n = parseNumber(s, decimal);
      if (n === null) return null;
      return col.fmt === "percent" ? round(n / 100) : n;
    }
    case "checkbox": return YES.test(s.trim()) ? true : NO.test(s.trim()) ? undefined : null;
    case "date": return parseDate(s) || null;
    case "multi": return [...new Set(s.split(/[,;\n]/).map((x) => x.trim().slice(0, 200)).filter(Boolean))].slice(0, LIMITS.picked);
    case "select": case "status": return s.trim().slice(0, 200);
    case "url": return s.trim();
    case "link": {
      const title = linkTitle(s) || s.trim().replace(/[[\]|#\n"\\]/g, "");
      return title ? `[[${title}]]` : undefined;
    }
    default: return s;
  }
}
const round = (n) => Number(n.toPrecision(14));

/** The plain text of a value: what editing, copying, searching and CSV use. */
export function toText(col, v) {
  if (v === undefined || v === null) return "";
  if (col.type === "number" && typeof v === "number") return col.fmt === "percent" ? round(v * 100) + "%" : String(v);
  if (col.type === "checkbox") return v === true ? "true" : v === false ? "" : String(v);
  if (col.type === "link") return linkTitle(v) || String(v);
  return Array.isArray(v) ? v.join(", ") : String(v);
}

export function formatNumber(col, n, locale) {
  if (typeof n !== "number") return String(n ?? "");
  const f = col.fmt || "plain", dec = Number.isInteger(col.dec) && col.dec >= 0 && col.dec <= 6 ? col.dec : null;
  const digits = dec === null ? { maximumFractionDigits: f === "percent" ? 2 : 10 } : { minimumFractionDigits: dec, maximumFractionDigits: dec };
  try {
    if (f === "percent") return new Intl.NumberFormat(locale, { style: "percent", ...digits }).format(n);
    if (CURRENCY[f]) return new Intl.NumberFormat(locale, { style: "currency", currency: CURRENCY[f], ...(dec === null ? {} : digits) }).format(n);
    return new Intl.NumberFormat(locale, { useGrouping: f === "comma", ...digits }).format(n);
  } catch { return String(n); }
}
export function formatDate(v, locale) {
  const iso = parseDate(v);
  if (!iso) return String(v ?? "");
  try { return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso + "T00:00:00Z")); } catch { return iso; }
}

export const optionColor = (col, name) => {
  const o = col.options?.find((x) => x.n === name);
  return o ? ((Number.isInteger(o.c) ? o.c : 5) % COLORS + COLORS) % COLORS : 5;
};

// ── Edits. All return a new model; rows and columns that did not change stay the same objects. ─────────────
export function newId(m, prefix = "c") {
  const used = new Set(m.cols.map((c) => c.col));
  for (const r of m.rows) for (const k in r) used.add(k);
  let id;
  do id = prefix + Math.random().toString(36).slice(2, 6); while (used.has(id) || id.length < 3);
  return id;
}
const setKey = (row, id, v) => {
  const r = { ...row };
  if (v === undefined || v === null || v === false || v === "" || (Array.isArray(v) && !v.length)) delete r[id]; else r[id] = v;
  return r;
};

/** Add option names a column does not know yet (colours cycle). */
export function withOptions(m, id, names) {
  const col = colById(m, id);
  if (!col || !isPicker(col.type)) return m;
  const known = new Set((col.options || []).map((o) => o.n));
  const add = [...new Set(names)].filter((n) => typeof n === "string" && n && !known.has(n));
  if (!add.length) return m;
  const options = [...(col.options || [])];
  for (const n of add) if (options.length < LIMITS.options) options.push({ n, c: options.length % 5 });
  return { ...m, cols: m.cols.map((c) => (c.col === id ? { ...c, options } : c)) };
}

/** Set many cells at once: [{ row, col, value }]. New option names are registered. */
export function setCells(m, cells) {
  const rows = m.rows.slice(), names = new Map();
  for (const { row, col, value: v } of cells) {
    if (!rows[row]) continue;
    rows[row] = setKey(rows[row], col, v);
    const c = colById(m, col);
    if (c && isPicker(c.type) && v !== undefined && v !== null) (names.get(col) || names.set(col, []).get(col)).push(...[].concat(v));
  }
  let out = { ...m, rows };
  for (const [col, list] of names) out = withOptions(out, col, list);
  return out;
}

export function insertRows(m, at, rows) {
  const next = m.rows.slice();
  next.splice(at, 0, ...rows);
  return { ...m, rows: next };
}
export const deleteRows = (m, indices) => { const drop = new Set(indices); return { ...m, rows: m.rows.filter((_, i) => !drop.has(i)) }; };
/** Move row `from` so that it ends up before the row that is at `to` now. */
export function moveRow(m, from, to) {
  if (to === from || to === from + 1 || !m.rows[from]) return m;
  const rows = m.rows.slice();
  const [r] = rows.splice(from, 1);
  rows.splice(to > from ? to - 1 : to, 0, r);
  return { ...m, rows };
}
export function moveCol(m, from, to) {
  if (to === from || to === from + 1 || !m.cols[from]) return m;
  const cols = m.cols.slice();
  const [c] = cols.splice(from, 1);
  cols.splice(to > from ? to - 1 : to, 0, c);
  return { ...m, cols };
}
export function addCol(m, at, col) {
  const cols = m.cols.slice();
  cols.splice(at, 0, { col: col.col || newId(m), name: "", type: "text", ...col });
  return { ...m, cols };
}
export const updateCol = (m, id, patch) => ({ ...m, cols: m.cols.map((c) => {
  if (c.col !== id) return c;
  const n = { ...c, ...patch };
  for (const k in patch) if (patch[k] === undefined) delete n[k];
  return n;
}) });
export function removeCol(m, id) {
  const v = m.view && { ...m.view };
  if (v) {
    if (v.sort) v.sort = v.sort.filter((s) => s.col !== id);
    if (v.filter) v.filter = { ...v.filter, rules: v.filter.rules.filter((r) => r.col !== id) };
    if (v.group === id) delete v.group;
    if (v.calc) { v.calc = { ...v.calc }; delete v.calc[id]; }
  }
  return { ...m, view: v, cols: m.cols.filter((c) => c.col !== id), rows: m.rows.map((r) => (has(r, id) ? setKey(r, id, undefined) : r)) };
}
export function duplicateCol(m, id, name) {
  const at = m.cols.findIndex((c) => c.col === id);
  if (at < 0) return m;
  const nid = newId(m);
  const copy = { ...m.cols[at], col: nid, name };
  if (copy.options) copy.options = copy.options.map((o) => ({ ...o }));
  const out = addCol(m, at + 1, copy);
  return { ...out, rows: out.rows.map((r) => (has(r, id) ? { ...r, [nid]: r[id] } : r)) };
}
export function renameOption(m, id, from, to) {
  const col = colById(m, id);
  if (!col || !to || from === to) return m;
  const merged = col.options.some((o) => o.n === to);
  const options = merged ? col.options.filter((o) => o.n !== from) : col.options.map((o) => (o.n === from ? { ...o, n: to } : o));
  const map = (v) => (Array.isArray(v) ? [...new Set(v.map((x) => (x === from ? to : x)))] : v === from ? to : v);
  return { ...updateCol(m, id, { options }), rows: m.rows.map((r) => (has(r, id) ? { ...r, [id]: map(r[id]) } : r)) };
}
export function removeOption(m, id, name) {
  const col = colById(m, id);
  const map = (v) => (Array.isArray(v) ? v.filter((x) => x !== name) : v === name ? undefined : v);
  return { ...updateCol(m, id, { options: (col.options || []).filter((o) => o.n !== name) }), rows: m.rows.map((r) => (has(r, id) ? setKey(r, id, map(r[id])) : r)) };
}

/** Change a column's type, converting its values. `lost` counts values that cannot be carried over. */
export function retype(m, id, type, decimal = ".") {
  const col = colById(m, id);
  if (!col || col.type === type) return { model: m, lost: 0 };
  const next = { ...col, type };
  if (!isPicker(type)) delete next.options; else next.options = isPicker(col.type) ? col.options : [];
  if (type !== "number") { delete next.fmt; delete next.dec; }
  let lost = 0;
  const names = [];
  const rows = m.rows.map((r) => {
    if (!has(r, id)) return r;
    let v = r[id];
    if (type === "multi" && isPicker(col.type)) v = [].concat(v);
    else if (col.type === "checkbox" && v === true && type !== "number") v = fromText(next, "true", decimal) ?? "true";
    else v = fromText(next, toText(col, v), decimal);
    if (Array.isArray(r[id]) && r[id].length > 1 && !Array.isArray(v) && isPicker(type)) { v = r[id][0]; lost++; }
    if (v === null) { lost++; v = undefined; }
    if (v !== undefined && isPicker(type)) names.push(...[].concat(v));
    return setKey(r, id, v);
  });
  return { model: withOptions({ ...m, cols: m.cols.map((c) => (c.col === id ? next : c)), rows }, id, names), lost };
}

// ── View: filter, search, sort, group, calculate ─────────────────────────────
export function filterOps(type) {
  if (type === "checkbox") return ["checked", "unchecked"];
  if (type === "number") return ["is", "is_not", "gt", "lt", "gte", "lte", "empty", "not_empty"];
  if (type === "date") return ["is", "before", "after", "empty", "not_empty"];
  if (type === "multi") return ["contains", "not_contains", "empty", "not_empty"];
  return ["contains", "not_contains", "is", "is_not", "empty", "not_empty"];
}

export function matches(col, v, rule, decimal = ".") {
  const op = rule.op, want = rule.value;
  if (op === "empty") return isEmpty(v);
  if (op === "not_empty") return !isEmpty(v);
  if (op === "checked") return v === true;
  if (op === "unchecked") return v !== true;
  if (want === undefined || want === null || want === "") return true; // a half-written rule filters nothing
  if (col.type === "number") {
    const b = typeof want === "number" ? want : fromText(col, want, decimal);
    if (typeof b !== "number") return true;
    if (typeof v !== "number") return op === "is_not";
    return op === "is" ? v === b : op === "is_not" ? v !== b : op === "gt" ? v > b : op === "lt" ? v < b : op === "gte" ? v >= b : op === "lte" ? v <= b : true;
  }
  if (col.type === "date") {
    const b = parseDate(want), a = parseDate(v);
    if (!b) return true;
    return !!a && (op === "before" ? a < b : op === "after" ? a > b : a === b);
  }
  const b = String(want).toLowerCase();
  if (col.type === "multi") { const hit = [].concat(v ?? []).some((x) => String(x).toLowerCase() === b); return op === "not_contains" ? !hit : hit; }
  const a = toText(col, v).toLowerCase();
  return op === "contains" ? a.includes(b) : op === "not_contains" ? !a.includes(b) : op === "is" ? a === b : op === "is_not" ? a !== b : true;
}

function sortKey(col) {
  if (col.type === "number") return (v) => (typeof v === "number" ? v : null);
  if (col.type === "checkbox") return (v) => (v === true ? 1 : 0);
  if (isPicker(col.type)) {
    const order = new Map((col.options || []).map((o, i) => [o.n, i]));
    return (v) => { const n = [].concat(v ?? [])[0]; return n === undefined ? null : order.get(n) ?? order.size; };
  }
  return (v) => (isEmpty(v) ? null : toText(col, v));
}

/** Indices of the rows the view shows, filtered and sorted. Empty values sort last in both directions. */
export function viewRows(m, search = "", decimal = ".") {
  const view = m.view || {};
  const rules = (view.filter?.rules || []).map((r) => [colById(m, r.col), r]).filter(([c]) => c);
  const any = view.filter?.mode === "or";
  const q = search.trim().toLowerCase();
  let out = [];
  for (let i = 0; i < m.rows.length; i++) {
    const row = m.rows[i];
    if (rules.length) {
      const test = ([c, r]) => matches(c, value(row, c.col), r, decimal);
      if (!(any ? rules.some(test) : rules.every(test))) continue;
    }
    if (q && !m.cols.some((c) => !c.hidden && toText(c, value(row, c.col)).toLowerCase().includes(q))) continue;
    out.push(i);
  }
  const sorts = (view.sort || []).map((s) => [colById(m, s.col), s.dir === "desc" ? -1 : 1]).filter(([c]) => c);
  if (sorts.length) {
    const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const keys = sorts.map(([c]) => { const k = sortKey(c), a = new Array(m.rows.length); for (const i of out) a[i] = k(value(m.rows[i], c.col)); return a; });
    out = out.sort((x, y) => {
      for (let n = 0; n < sorts.length; n++) {
        const a = keys[n][x], b = keys[n][y];
        if (a === b) continue;
        if (a === null) return 1;
        if (b === null) return -1;
        const d = typeof a === "number" ? a - b : coll.compare(a, b);
        if (d) return d * sorts[n][1];
      }
      return x - y;
    });
  }
  return out;
}

/** [{ key, rows }] in option order; rows without a value last under key "". A multi row appears in each of its groups. */
export function groupRows(m, indices) {
  const col = m.view?.group && colById(m, m.view.group);
  if (!col || !(isPicker(col.type) || col.type === "checkbox")) return null;
  const groups = new Map((col.options || []).map((o) => [o.n, []]));
  if (col.type === "checkbox") { groups.set("false", []); groups.set("true", []); }
  const none = [];
  for (const i of indices) {
    const v = value(m.rows[i], col.col);
    const keys = col.type === "checkbox" ? [String(v === true)] : [].concat(v ?? []).filter((x) => x !== "");
    if (!keys.length) none.push(i);
    for (const k of keys) (groups.get(String(k)) || groups.set(String(k), []).get(String(k))).push(i);
  }
  const out = [...groups].filter(([, rows]) => rows.length).map(([key, rows]) => ({ key, rows }));
  if (none.length) out.push({ key: "", rows: none });
  return out;
}

export function calcOptions(type) {
  if (type === "number") return ["count", "filled", "sum", "avg", "min", "max"];
  if (type === "checkbox") return ["count", "checked"];
  if (type === "date") return ["count", "filled", "min", "max"];
  return ["count", "filled"];
}
/** { kind, value } where value is a number, an ISO date, a fraction (checked) or null when there is nothing to add up. */
export function calculate(m, col, kind, indices) {
  if (kind === "count") return indices.length;
  const vals = indices.map((i) => value(m.rows[i], col.col));
  if (kind === "filled") return vals.filter((v) => !isEmpty(v)).length;
  if (kind === "checked") return indices.length ? vals.filter((v) => v === true).length / indices.length : null;
  if (col.type === "date") {
    const d = vals.map(parseDate).filter(Boolean).sort();
    return !d.length ? null : kind === "min" ? d[0] : kind === "max" ? d[d.length - 1] : null;
  }
  const nums = vals.filter((v) => typeof v === "number");
  if (!nums.length) return null;
  if (kind === "sum" || kind === "avg") { const s = round(nums.reduce((a, b) => a + b, 0)); return kind === "sum" ? s : round(s / nums.length); }
  if (kind === "min") return nums.reduce((a, b) => (b < a ? b : a));
  if (kind === "max") return nums.reduce((a, b) => (b > a ? b : a));
  return null;
}

// ── Data for other extensions (charts, …) ────────────────────────────────────
/** A stored value in its column's type; anything that does not fit is null (false for checkboxes, [] for multi). */
function typed(type, v) {
  if (type === "number") return typeof v === "number" ? v : null;
  if (type === "checkbox") return v === true;
  if (type === "multi") return [].concat(v ?? []).filter((x) => typeof x === "string" && x);
  if (type === "date") return parseDate(v) || null;
  if (type === "link") return linkTitle(v) || null;
  return v === undefined || v === null || v === "" || Array.isArray(v) ? null : String(v);
}

/**
 * The columns and typed rows of a table, after its view's filters and sorting (no DOM involved).
 *   tableData(input, { view = true, search = "", decimal = "." })
 * `input` is the block's text or a parsed model. Returns null for an unreadable block, else
 *   { name, group,                       // table name ("" if none), id of the view's group column or null
 *     columns: [{ id, name, type, hidden, format, decimals, options: [{ name, color }] }],
 *     rows: [{ index, values: { [columnId]: value } }] }   // index = position among the stored rows
 * Values: number -> number|null, checkbox -> boolean, multi -> string[], date -> "YYYY-MM-DD"|null,
 * link -> note title|null, everything else -> string|null. `view: false` keeps every row in stored order.
 */
export function tableData(input, { view = true, search = "", decimal = "." } = {}) {
  let m = input;
  if (typeof input === "string") {
    const r = parseTable(input);
    if (r.error) return null;
    m = r.model;
  }
  if (!m) return null;
  const list = view ? viewRows(m, search, decimal) : m.rows.map((_, i) => i);
  return {
    name: m.head.name || "",
    group: m.view?.group && colById(m, m.view.group) ? m.view.group : null,
    columns: m.cols.map((c) => ({
      id: c.col, name: c.name, type: TYPES.includes(c.type) ? c.type : "text", hidden: !!c.hidden,
      format: c.type === "number" ? c.fmt || "plain" : null, decimals: c.type === "number" && Number.isInteger(c.dec) ? c.dec : null,
      options: isPicker(c.type) ? (c.options || []).map((o) => ({ name: o.n, color: optionColor(c, o.n) })) : [],
    })),
    rows: list.map((i) => ({ index: i, values: Object.fromEntries(m.cols.map((c) => [c.col, typed(c.type, value(m.rows[i], c.col))])) })),
  };
}

// ── TSV and CSV ──────────────────────────────────────────────────────────────
/** RFC 4180 style, any single-character delimiter. Quotes only count at the start of a field. */
export function parseDelimited(text, delim = "\t") {
  const s = String(text).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows = [];
  let row = [], i = 0;
  while (i <= s.length) {
    let cell = "";
    if (s[i] === '"') {
      i++;
      while (i < s.length) {
        if (s[i] === '"') { if (s[i + 1] === '"') { cell += '"'; i += 2; continue; } i++; break; }
        cell += s[i++];
      }
    }
    while (i < s.length && s[i] !== delim && s[i] !== "\n") cell += s[i++];
    row.push(cell);
    if (s[i] === delim) { i++; continue; }
    rows.push(row); row = [];
    if (i >= s.length - 1) break;
    i++;
  }
  return rows;
}
const quote = (v, delim) => (v.includes(delim) || /["\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
export const toDelimited = (rows, delim = "\t") => rows.map((r) => r.map((v) => quote(String(v), delim)).join(delim)).join("\n");

export function sniffDelimiter(text) {
  const line = String(text).split(/\r?\n/)[0].replace(/"[^"]*"/g, "");
  const count = (d) => line.split(d).length - 1;
  return ["\t", ";", ","].reduce((best, d) => (count(d) > count(best) ? d : best), ",");
}

/** Spreadsheet programs run cells that start like a formula; a leading quote keeps them as text. */
const harmless = (v) => (/^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && parseNumber(v) === null) ? "'" + v : v);
export function toCsv(m) {
  const cols = m.cols;
  const rows = [cols.map((c) => harmless(c.name)), ...m.rows.map((r) => cols.map((c) => harmless(toText(c, value(r, c.col)))))];
  return "\uFEFF" + toDelimited(rows, ",").replace(/\n/g, "\r\n") + "\r\n";
}

/** Guess a column type from its texts. */
export function inferType(values) {
  const v = values.map((x) => String(x).trim()).filter(Boolean);
  if (!v.length) return "text";
  const every = (f) => v.every(f);
  if (every((x) => /^(\[[ xX]?\]|true|false|☐|☑|✓|✔)$/i.test(x))) return "checkbox";
  if (every((x) => parseDate(x))) return "date";
  if (every((x) => /^\[\[[^\]\n]+\]\]$/.test(x))) return "link";
  if (every((x) => /^(https?:\/\/|mailto:)\S+$/i.test(x))) return "url";
  if (every((x) => /^[+-]?[\d.,\s]*\d\s*%?$/.test(x) && !/^0\d/.test(x) && parseNumber(x) !== null)) return "number";
  return "text";
}

/** A new table from a header row and text rows (CSV import, Markdown conversion). Over-limit input gives null. */
export function fromGrid(header, grid, decimal = ".", name = "") {
  const width = Math.max(header.length, ...grid.map((r) => r.length), 1);
  if (width > LIMITS.cols || grid.length > LIMITS.rows) return null;
  let m = { head: name ? { table: 1, name } : { table: 1 }, cols: [], view: null, viewLine: {}, rows: [] };
  for (let i = 0; i < width; i++) {
    const texts = grid.map((r) => r[i] ?? "");
    const type = inferType(texts);
    const col = { col: newId(m), name: String(header[i] ?? "").slice(0, 200), type };
    if (type === "number" && texts.some((t) => t.includes("%")) && texts.every((t) => !t.trim() || t.includes("%"))) col.fmt = "percent";
    m = { ...m, cols: [...m.cols, col] };
  }
  m.rows = grid.map((r) => {
    const row = {};
    m.cols.forEach((c, i) => { const v = fromText(c, r[i] ?? "", decimal); if (v !== undefined && v !== null) row[c.col] = v; });
    return row;
  });
  return m;
}

// ── Markdown tables ──────────────────────────────────────────────────────────
export const splitRow = (line) => {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [""];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cells[cells.length - 1] += "|"; i++; }
    else if (s[i] === "|" && !/\[\[[^\]]*$/.test(cells[cells.length - 1])) cells.push("");
    else cells[cells.length - 1] += s[i];
  }
  return cells.map((c) => c.trim().replace(/<br\s*\/?>/gi, "\n"));
};
export const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** The Markdown table around character `pos`: { from, to, header, rows } or null. */
export function markdownTableAt(body, pos) {
  const lines = body.split("\n");
  const starts = [];
  let at = 0;
  for (const l of lines) { starts.push(at); at += l.length + 1; }
  let fence = null;
  for (let i = 0; i + 1 < lines.length; i++) {
    const f = /^\s*(`{3,}|~{3,})/.exec(lines[i]);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null; continue; }
    if (f) { fence = f[1]; continue; }
    if (!lines[i].includes("|") || !lines[i + 1].includes("-") || !DIVIDER.test(lines[i + 1])) continue;
    const header = splitRow(lines[i]);
    if (splitRow(lines[i + 1]).length !== header.length) continue;
    let j = i + 2;
    while (j < lines.length && lines[j].includes("|") && lines[j].trim()) j++;
    const from = starts[i], to = starts[j - 1] + lines[j - 1].length;
    if (pos >= from && pos <= to) return { from, to, header, rows: lines.slice(i + 2, j).map(splitRow) };
    i = j - 1;
  }
  return null;
}

/** The table as Markdown, plus what a plain table cannot keep. */
export function toMarkdown(m) {
  const cols = m.cols;
  const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, "<br>") || " ";
  const show = (c, v) => (c.type === "checkbox" ? (v === true ? "[x]" : "[ ]") : c.type === "link" ? String(v ?? "") : toText(c, v));
  const lines = [
    "| " + (cols.length ? cols.map((c) => cell(c.name)).join(" | ") : " ") + " |",
    "| " + (cols.length ? cols.map((c) => (c.type === "number" ? "--:" : "---")).join(" | ") : "---") + " |",
    ...m.rows.map((r) => "| " + cols.map((c) => cell(show(c, value(r, c.col)))).join(" | ") + " |"),
  ];
  const lost = [];
  if (cols.some((c) => isPicker(c.type))) lost.push("colors");
  if (cols.some((c) => c.type === "number" && c.fmt && c.fmt !== "percent")) lost.push("formats");
  if (cleanView(m.view) || cols.some((c) => c.hidden)) lost.push("view");
  return { text: lines.join("\n"), lost };
}

// ── Static HTML (preview, presentation, web export). Every piece of text is escaped. ──
export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const esc = escapeHtml;

export function cellHtml(col, v, locale) {
  if (col.type === "checkbox") return `<span class="nt-box${v === true ? " on" : ""}" role="img" aria-label="${v === true ? "✓" : "–"}">${v === true ? "✓" : ""}</span>`;
  if (v === undefined || v === null || v === "") return "";
  if (isPicker(col.type)) return [].concat(v).map((n) => `<span class="nt-chip${col.type === "status" ? " status" : ""}" data-c="${optionColor(col, n)}">${esc(n)}</span>`).join("");
  if (col.type === "number") return esc(formatNumber(col, v, locale));
  if (col.type === "date") return esc(formatDate(v, locale));
  if (col.type === "url") {
    const url = safeUrl(v);
    return url ? `<a class="nt-url" href="${esc(url)}" data-url="${esc(url)}" rel="noopener noreferrer">${esc(v)}</a>` : esc(v);
  }
  if (col.type === "link") {
    const title = linkTitle(v);
    return title ? `<a class="nt-wiki" href="#" data-wiki="${esc(title)}">${esc(title)}</a>` : esc(v);
  }
  return esc(toText(col, v));
}

export function calcText(col, kind, result, locale) {
  if (result === null || result === undefined) return "–";
  if (kind === "count" || kind === "filled") return String(result);
  if (kind === "checked") return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(result);
  if (col.type === "date") return formatDate(result, locale);
  return formatNumber(col, result, locale);
}

/**
 * A plain <table>. `view` applies the view's filter, sort, grouping and footer; without it every row is listed in
 * the view's sort order. `labels`: { calc: {sum: "Sum", …}, none: "No value" }.
 */
export function staticTable(m, { view = true, locale, labels = {}, limit = 1000 } = {}) {
  const cols = m.cols.filter((c) => !c.hidden);
  const model = view ? m : { ...m, view: m.view && { sort: m.view.sort } };
  const shown = viewRows(model);
  const groups = view ? groupRows(model, shown) : null;
  const row = (i) => `<tr>${cols.map((c) => `<td${c.type === "number" ? ' class="num"' : ""}>${cellHtml(c, value(m.rows[i], c.col), locale)}</td>`).join("")}</tr>`;
  let left = limit;
  const rows = (list) => { const part = list.slice(0, left); left -= part.length; return part.map(row).join(""); };
  const groupCol = groups && colById(m, m.view.group);
  const body = groups
    ? groups.map((g) => `<tr class="nt-group"><th colspan="${cols.length || 1}">${g.key === "" ? esc(labels.none || "–") : groupCol.type === "checkbox" ? (g.key === "true" ? "✓ " : "☐ ") + esc(groupCol.name) : cellHtml(groupCol, groupCol.type === "multi" ? [g.key] : g.key, locale)} <small>${g.rows.length}</small></th></tr>${rows(g.rows)}`).join("")
    : rows(shown);
  const calc = view ? m.view?.calc || {} : {};
  const foot = cols.some((c) => CALCS.includes(calc[c.col]))
    ? `<tfoot><tr>${cols.map((c) => (CALCS.includes(calc[c.col]) ? `<td${c.type === "number" ? ' class="num"' : ""}><small>${esc(labels.calc?.[calc[c.col]] || calc[c.col])}</small> ${esc(calcText(c, calc[c.col], calculate(m, c, calc[c.col], shown), locale))}</td>` : "<td></td>")).join("")}</tr></tfoot>`
    : "";
  const more = shown.length > limit ? `<p class="nt-more">+ ${shown.length - limit}</p>` : "";
  return `<table class="nt-static">${m.head.name ? `<caption>${esc(m.head.name)}</caption>` : ""}<thead><tr>${cols.map((c) => `<th scope="col">${esc(c.name)}</th>`).join("")}</tr></thead><tbody>${body}</tbody>${foot}</table>${more}`;
}

/** Styles for the standalone HTML exports (the desktop export in src-tauri/src/table.rs uses the same). */
export const EXPORT_CSS = ".nt-static{border-collapse:collapse;width:100%;font-size:14px;margin:1em 0;display:block;overflow-x:auto}.nt-static caption{text-align:left;font-weight:600;padding:0 0 .4em}.nt-static th,.nt-static td{border:1px solid #ddd;padding:.35em .6em;text-align:left;vertical-align:top;white-space:pre-wrap}.nt-static .num{text-align:right}.nt-chip{display:inline-block;background:#eee;border-radius:9px;padding:0 .55em;margin:0 .2em .1em 0}.nt-static small{color:#777}";
