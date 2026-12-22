// Pure calendar logic: the line format (docs/calendar.md), dates, recurrence, layout and line-level edits.
// No DOM, no Tauri, no i18n: Node tests it (scripts/calendar-test.mjs), the web backend scans with it, and
// src-tauri/src/calendar.rs mirrors the parser (shared fixtures: scripts/fixtures/calendar.json).

// ── Dates. A day is an integer (days since 1970-01-01) computed in UTC, so no daylight saving can touch it.
//    Times are wall-clock strings "HH:MM". ──
const pad = (n, w = 2) => String(n).padStart(w, "0");
export const dayOf = (y, m, d) => { const t = new Date(0); t.setUTCFullYear(y, m - 1, d); return Math.round(t.getTime() / 864e5); };
export const partsOf = (day) => { const t = new Date(day * 864e5); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() }; };
export const iso = (day) => { const p = partsOf(day); return `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}`; };
export const monthLength = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const validDate = (y, m, d) => y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= monthLength(y, m);
/** "YYYY-MM-DD" -> day number, or null. */
export function toDay(s) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(s || "");
  return m && validDate(+m[1], +m[2], +m[3]) ? dayOf(+m[1], +m[2], +m[3]) : null;
}
/** The user's local date of a Date / timestamp, as a day number. */
export const localDay = (t = new Date()) => { const d = new Date(t); return dayOf(d.getFullYear(), d.getMonth() + 1, d.getDate()); };
export const minutes = (hm) => (hm ? +hm.slice(0, -3) * 60 + +hm.slice(-2) : 0);
export const hm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** The same day `n` months later, clamped to the month's end (for navigation, not for recurrence). */
export function addMonths(day, n) {
  const p = partsOf(day), total = p.y * 12 + p.m - 1 + n;
  const y = Math.floor(total / 12), m = total - y * 12 + 1;
  return dayOf(y, m, Math.min(p.d, monthLength(y, m)));
}

/** First day of the week for a locale, 0 = Sunday. */
export function firstDayOfWeek(locale) {
  try {
    const l = new Intl.Locale(locale);
    const info = l.getWeekInfo?.() ?? l.weekInfo;
    if (info?.firstDay) return info.firstDay % 7;
    const region = l.maximize().region;
    if (["US", "CA", "JP", "BR", "IL", "IN", "CN", "HK", "TW", "MX", "PH", "ZA", "KR", "PT", "SA"].includes(region)) return region === "PT" || region === "CN" ? 1 : 0;
  } catch { /* unknown locale */ }
  return 1;
}
export const startOfWeek = (day, first) => day - ((partsOf(day).wd - first + 7) % 7);
/** ISO 8601 week number: the week belongs to the year of its Thursday. */
export function isoWeek(day) {
  const thursday = day - ((partsOf(day).wd + 6) % 7) + 3;
  return Math.floor((thursday - dayOf(partsOf(thursday).y, 1, 1)) / 7) + 1;
}
/** Weeks (arrays of 7 day numbers) that cover a month. */
export function monthGrid(y, m, first) {
  const weeks = [], end = dayOf(y, m, monthLength(y, m));
  for (let w = startOfWeek(dayOf(y, m, 1), first); w <= end; w += 7) weeks.push(Array.from({ length: 7 }, (_, i) => w + i));
  return weeks;
}

// ── Parser ──
const LIST = /^([ \t]*(?:>[ \t]*)*(?:[-*+]|[0-9]{1,9}[.)])[ \t]+)(\[([ xX])\][ \t]+)?(.*)$/;
const DATE_TOKEN = /^@([0-9]{4}-[0-9]{2}-[0-9]{2})(?:\.\.([0-9]{4}-[0-9]{2}-[0-9]{2}))?$/;
const T = "(?:[01]?[0-9]|2[0-3]):[0-5][0-9]";
const TIME_TOKEN = new RegExp(`^(${T})(?:(?:-|–)(${T})|\\.\\.([0-9]{4}-[0-9]{2}-[0-9]{2}))?$`);
const TIME_ONLY = new RegExp(`^${T}$`);
const TAG_TOKEN = /^#([\p{L}_][\p{L}\p{N}_/-]*)$/u;
const REPEAT_TOKEN = /^!(daily|weekly|monthly|yearly)$/;
const normTime = (s) => (s.length === 4 ? "0" + s : s);
export const unescapeText = (s) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");

function tokens(s) {
  const out = [];
  for (const m of s.matchAll(/[^ \t]+/g)) out.push({ s: m[0], at: m.index, end: m.index + m[0].length });
  return out;
}

function parseEvent(rest) {
  const tk = tokens(rest);
  const d = DATE_TOKEN.exec(tk[0]?.s || "");
  if (!d) return null;
  const start = toDay(d[1]);
  let end = d[2] ? toDay(d[2]) : start;
  if (start == null || end == null || end < start) return null;
  let time = null, endTime = null, next = 1;
  const t = !d[2] && TIME_TOKEN.exec(tk[1]?.s || "");
  if (t && !t[3]) {
    time = normTime(t[1]); endTime = t[2] ? normTime(t[2]) : null; next = 2;
    if (endTime && endTime < time) end = start + 1; // past midnight
  } else if (t && TIME_ONLY.test(tk[2]?.s || "")) {
    time = normTime(t[1]); end = toDay(t[3]); endTime = normTime(tk[2].s); next = 3;
    if (end == null || end < start || (end === start && endTime < time)) return null;
  }
  const specEnd = tk[next - 1].end;
  let repeat = "", until = null;
  const except = [], tags = [], words = [];
  for (let i = next; i < tk.length; i++) {
    const word = tk[i].s;
    const tag = TAG_TOKEN.exec(word);
    if (tag) { tags.push(tag[1]); continue; }
    const r = !repeat && REPEAT_TOKEN.exec(word);
    if (!r) { words.push(word); continue; }
    repeat = r[1];
    for (;;) {
      const key = tk[i + 1]?.s, value = tk[i + 2]?.s || "";
      if (key === "until" && toDay(value) != null) until = value;
      else if (key === "except" && value.split(",").every((x) => toDay(x) != null)) except.push(...value.split(","));
      else break;
      i += 2;
    }
  }
  const rawTitle = words.join(" ");
  return { kind: "event", date: d[1], end: iso(end), time, endTime, repeat, until, except, tags, title: unescapeText(rawTitle), rawTitle, done: false, specEnd };
}

const ISO_AT = /(^|[ \t])@([0-9]{4}-[0-9]{2}-[0-9]{2})(?=[ \t]|$)/g;
const ISO_BARE = /\b([0-9]{4}-[0-9]{2}-[0-9]{2})\b/g;
const GERMAN = /(\bbis|\bdue:?|@|📅)[ \t]*(([0-9]{1,2})\.([0-9]{1,2})\.([0-9]{4}))/giu;
const MARKER = /(?:@|📅|\bdue:?|\bbis)[ \t]*$/iu;

/** The due date of a task text: `@2026-01-31` first, then any ISO date, then `due 31.1.2026` (the open-tasks forms). */
function findDue(text) {
  for (const re of [ISO_AT, ISO_BARE]) {
    for (const m of text.matchAll(re)) {
      const value = m[m.length - 1];
      if (toDay(value) == null) continue;
      const at = m.index + m[0].length - value.length;
      const marker = MARKER.exec(text.slice(0, at));
      return { date: value, at, end: at + value.length, cut: marker ? marker.index : at, german: false };
    }
  }
  for (const m of text.matchAll(GERMAN)) {
    if (!validDate(+m[5], +m[4], +m[3])) continue;
    const end = m.index + m[0].length;
    return { date: iso(dayOf(+m[5], +m[4], +m[3])), at: end - m[2].length, end, cut: m.index, german: true };
  }
  return null;
}

function parseTask(text, done, undated = false) {
  const due = findDue(text);
  if (!due && !undated) return null;
  const tags = [], words = [];
  for (const t of tokens(due ? text.slice(0, due.cut) + " " + text.slice(due.end) : text)) {
    const tag = TAG_TOKEN.exec(t.s);
    if (tag) tags.push(tag[1]); else words.push(t.s);
  }
  const rawTitle = words.join(" "), date = due?.date || "";
  return { kind: "task", date, end: date, time: null, endTime: null, repeat: "", until: null, except: [], tags, title: unescapeText(rawTitle), rawTitle, done };
}

/** One Markdown line -> event, task with a due date, or null. */
export function parseLine(line) {
  const m = LIST.exec(line.replace(/\r?\n?$/, ""));
  if (!m) return null;
  const item = m[2] ? parseTask(m[4], m[3] !== " ") : m[4].startsWith("@") ? parseEvent(m[4]) : null;
  if (!item) return null;
  delete item.specEnd;
  return item;
}

export const splitLines = (body) => body.match(/[^\n]*\n|[^\n]+$/g) || [];
const bare = (s) => s.replace(/\r?\n$/, "");

/** Calls visit(line without its newline, index) for every line outside code fences and HTML comments. */
function eachProseLine(body, visit) {
  let fence = null, comment = false;
  const lines = splitLines(body);
  for (let i = 0; i < lines.length; i++) {
    const s = bare(lines[i]), t = s.trimStart();
    if (fence) { if (fence.test(t)) fence = null; continue; }
    if (comment) { comment = !s.includes("-->"); continue; }
    if (t.startsWith("<!--")) { comment = !s.includes("-->"); continue; }
    const f = /^(`{3,}|~{3,})/.exec(t)?.[1];
    if (f) { fence = new RegExp("^" + f[0] + "{" + f.length + ",}[ \\t]*$"); continue; }
    visit(s, i);
  }
}

/** Every event and dated task of a note body, with its line index. Code fences and HTML comments are skipped. */
export function scanBody(body) {
  const out = [];
  eachProseLine(body, (s, i) => {
    if (!s.includes("-") && !s.includes(".")) return; // every date has one
    const item = parseLine(s);
    if (item) out.push({ ...item, line: i, raw: s });
  });
  return out;
}

/** Every checkbox task of a note body; `date` is "" for a task without one. */
export function scanTaskBody(body) {
  const out = [];
  eachProseLine(body, (s, i) => {
    if (!s.includes("[")) return;
    const m = LIST.exec(s);
    if (!m?.[2]) return;
    const item = parseTask(m[4], m[3] !== " ", true);
    if (item.title || item.date) out.push({ ...item, line: i, raw: s });
  });
  return out;
}

export const isTemplate = (folder) => folder === "Templates" || folder.startsWith("Templates/");

/** notes: [{ body, folder, trashed }] in id order. The web twin of the Rust `calendar_scan`. */
export function scanNotes(notes, cache, scan = scanBody) {
  const out = [], used = new Map();
  notes.forEach((n, id) => {
    if (n.trashed || isTemplate(n.folder)) return;
    const items = used.get(n.body) || cache?.get(n.body) || scan(n.body);
    used.set(n.body, items);
    for (const item of items) out.push({ ...item, note: id });
  });
  if (cache) { cache.clear(); for (const [body, items] of used) cache.set(body, items); }   // texts that are gone are let go
  return out;
}

// ── Recurrence and ranges ──
/** Start days of `item` whose span touches [from, to]. Months and years that lack the day (31st, 29 Feb) are skipped. */
export function occurrences(item, from, to) {
  const start = toDay(item.date), span = toDay(item.end) - start;
  if (!item.repeat) return start <= to && start + span >= from ? [start] : [];
  const last = Math.min(to, item.until ? toDay(item.until) : to);
  const lo = from - span, out = [], skip = item.except.length ? new Set(item.except.map(toDay)) : null;
  const add = (d) => { if (d >= start && d >= lo && d <= last && !skip?.has(d)) out.push(d); };
  if (item.repeat === "daily" || item.repeat === "weekly") {
    const step = item.repeat === "daily" ? 1 : 7;
    for (let d = start + Math.max(0, Math.ceil((lo - start) / step)) * step; d <= last; d += step) add(d);
  } else {
    const s = partsOf(start), step = item.repeat === "monthly" ? 1 : 12;
    const a = partsOf(Math.max(start, lo));
    let k = Math.max(0, Math.floor(((a.y - s.y) * 12 + a.m - s.m) / step));
    for (; ; k++) {
      const total = s.y * 12 + s.m - 1 + k * step, y = Math.floor(total / 12), m = total - y * 12 + 1;
      if (y > 9999 || dayOf(y, m, 1) > last) break;
      if (s.d <= monthLength(y, m)) add(dayOf(y, m, s.d));
    }
  }
  return out;
}

export const byTime = (a, b) => a.start - b.start || (a.time || "").localeCompare(b.time || "") || a.title.localeCompare(b.title) || a.note - b.note || a.line - b.line;

/**
 * Events and dated tasks between two dates, both inclusive. This is the calendar's public query (no view needed).
 * @param items  scan result (`calendar_scan` or scanNotes)
 * @param from   "YYYY-MM-DD" or day number
 * @param to     "YYYY-MM-DD" or day number
 * @returns one entry per occurrence: the item plus `start` and `last` (day numbers of this occurrence) and
 *          `on` (its start date as "YYYY-MM-DD"); sorted by start, time (all-day first), title.
 */
export function itemsBetween(items, from, to) {
  const a = typeof from === "number" ? from : toDay(from), b = typeof to === "number" ? to : toDay(to);
  const out = [];
  for (const item of items) {
    let span;
    for (const start of occurrences(item, a, b)) {
      span ??= toDay(item.end) - toDay(item.date);
      out.push({ ...item, start, last: start + span, on: iso(start) });
    }
  }
  return out.sort(byTime);
}

// ── Layout ──
/** Overlapping timed blocks side by side. blocks: [{ from, to }] in minutes; adds col, cols, width (columns it may use). */
export function layoutDay(blocks) {
  const list = [...blocks].sort((a, b) => a.from - b.from || b.to - a.to);
  let cluster = [], ends = [], reach = -1;
  const close = () => {
    for (const b of cluster) {
      b.cols = ends.length;
      let w = 1;
      while (b.col + w < ends.length && !cluster.some((o) => o.col === b.col + w && o.from < b.to && o.to > b.from)) w++;
      b.width = w;
    }
    cluster = []; ends = [];
  };
  for (const b of list) {
    if (b.from >= reach) close();
    let col = ends.findIndex((e) => e <= b.from);
    if (col < 0) col = ends.length;
    ends[col] = b.to; b.col = col; cluster.push(b);
    reach = Math.max(reach, b.to);
  }
  close();
  return list;
}
/** Bars of one week in lanes. bars: [{ s, e }] column indexes (inclusive), already in display order. */
export function layoutLanes(bars) {
  const lanes = [];
  for (const b of bars) {
    let i = 0;
    while (lanes[i]?.slice(b.s, b.e + 1).some(Boolean)) i++;
    const lane = (lanes[i] ||= []);
    for (let c = b.s; c <= b.e; c++) lane[c] = true;
    b.lane = i;
  }
  return bars;
}

// ── Writing lines ──
/** `@date[ time[-end]][..date time]` */
export function formatSpec({ date, end = date, time = null, endTime = null }) {
  if (!time) return end !== date ? `@${date}..${end}` : `@${date}`;
  if (end === date) return `@${date} ${time}${endTime ? "-" + endTime : ""}`;
  if (toDay(end) === toDay(date) + 1 && (endTime || time) < time) return `@${date} ${time}-${endTime}`;
  return `@${date} ${time}..${end} ${endTime || time}`;
}
const clean = (s) => String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
export const cleanTag = (s) => clean(s).replace(/^#+/, "").replace(/ +/g, "-").replace(/[^\p{L}\p{N}_/-]/gu, "").replace(/^[^\p{L}_]+/u, "").slice(0, 48);
/** A complete event line. `prefix` keeps the indent and bullet of an existing line. */
export function formatEvent(ev, prefix = "- ") {
  const out = [formatSpec(ev)];
  const title = clean(ev.title);
  if (title) out.push(title);
  if (ev.repeat) {
    out.push("!" + ev.repeat);
    if (ev.until) out.push("until " + ev.until);
    if (ev.except?.length) out.push("except " + [...new Set(ev.except)].sort().join(","));
  }
  for (const t of ev.tags || []) if (cleanTag(t)) out.push("#" + cleanTag(t));
  return prefix + out.join(" ");
}
export const formatTask = (title, date, tags = []) => `- [ ] ${[clean(title), ...tags.map((t) => "#" + cleanTag(t)), "@" + date].filter(Boolean).join(" ")}`;

/** New date/time for a line, touching only the date part. Null when the line is not what it claims to be. */
export function reschedule(raw, next) {
  const m = LIST.exec(raw);
  if (!m) return null;
  const head = m[1] + (m[2] || ""), rest = m[4];
  if (m[2]) {
    const due = findDue(rest);
    if (!due) return null;
    let value = next.date;
    if (due.german) {
      const [y, mo, d] = next.date.split("-"), old = rest.slice(due.at, due.end);
      value = /^0|\.0/.test(old) ? `${d}.${mo}.${y}` : `${+d}.${+mo}.${y}`;
    }
    return head + rest.slice(0, due.at) + value + rest.slice(due.end);
  }
  const ev = parseEvent(rest);
  return ev ? head + formatSpec(next) + rest.slice(ev.specEnd) : null;
}
/** Change an event or task line: title, date, time, repeat, calendar. Untouched parts keep their spelling. */
export function rewrite(raw, patch) {
  const m = LIST.exec(raw), old = parseLine(raw);
  if (!m || !old) return null;
  const next = { ...old, ...patch };
  const title = patch.title == null || patch.title === old.title ? old.rawTitle : patch.title;
  if (old.kind === "task") {
    const same = title === old.rawTitle && (!patch.tags || patch.tags.join() === old.tags.join());
    if (same) return next.date === old.date ? raw : reschedule(raw, next);
    const due = findDue(m[4]);
    const words = [clean(title), ...next.tags.map((t) => "#" + cleanTag(t))].filter(Boolean).join(" ");
    return reschedule(m[1] + m[2] + [words, m[4].slice(due.cut, due.end)].filter(Boolean).join(" "), next);
  }
  return formatEvent({ ...next, title }, m[1]);
}
/** A task line with its due date set to `date`, or without one when `date` is null. */
export function setDue(raw, date) {
  const m = LIST.exec(raw);
  if (!m?.[2]) return null;
  const rest = m[4], due = findDue(rest), head = m[1] + m[2];
  if (date) return due ? reschedule(raw, { date }) : `${head}${rest.trimEnd()} @${date}`;
  if (!due) return raw;
  const before = rest.slice(0, due.cut).trimEnd(), after = rest.slice(due.end).trimStart();
  return head + [before, after].filter(Boolean).join(" ");
}
export function toggleDone(raw) {
  const m = LIST.exec(raw);
  return m?.[2] ? m[1] + m[2].replace(/\[[ xX]\]/, m[3] === " " ? "[x]" : "[ ]") + m[4] : null;
}
export const addException = (raw, date) => {
  const old = parseLine(raw);
  return old && rewrite(raw, { except: [...old.except, date] });
};
/** Edits to a whole series made on one occurrence: the series moves by the same number of days. */
export function shiftSeries(item, on, next) {
  const delta = toDay(next.date) - toDay(on);
  const move = (s) => (s ? iso(toDay(s) + delta) : s);
  const date = move(item.date);
  return { ...next, date, end: iso(toDay(date) + toDay(next.end) - toDay(next.date)), until: move(next.until), except: (next.except || []).map(move) };
}

/**
 * The only way a note changes: replace the lines `old` (expected at index `at`) with `add`.
 * Returns { from, to, text, undo } for `body`, or null when the lines are no longer there (nothing is written then).
 * A pure insertion (`old` empty) goes after the line `after` if that is still found, else to the end.
 */
export function splice(body, { at = null, old = [], add = [], after = null }) {
  const lines = splitLines(body), text = lines.map(bare);
  const matches = (i) => old.every((s, k) => text[i + k] === s);
  let i = at;
  if (old.length) {
    if (i == null || !matches(i)) {
      const found = text.map((_, k) => k).filter(matches);
      if (found.length !== 1) return null;
      i = found[0];
    }
  } else if (after == null) i = at === 0 ? 0 : lines.length;
  else if (text[at - 1] !== after) {
    const found = text.lastIndexOf(after);
    i = found < 0 ? lines.length : found + 1;
  }
  const from = lines.slice(0, i).join("").length, to = from + lines.slice(i, i + old.length).join("").length;
  const nl = /\r\n/.test(body) ? "\r\n" : "\n";
  const atEnd = i + old.length >= lines.length;
  const open = i === lines.length && body !== "" && !body.endsWith("\n"); // appending after an unterminated line
  const terminated = old.length ? /\n$/.test(lines[i + old.length - 1]) : !atEnd || !open;
  let out = add.join(nl) + (add.length && terminated ? nl : "");
  if (open && add.length) out = nl + out;
  return { from, to, text: out, undo: { at: i, old: add, add: old, after: i ? text[i - 1] : null } };
}
export const applyPatch = (body, p) => body.slice(0, p.from) + p.text + body.slice(p.to);

// ── Quick input ──
const Q = "([0-9]{1,2})(?::([0-9]{2}))?[ ]?(am|pm|a\\.m\\.|p\\.m\\.)?";
const QUICK = new RegExp(`^${Q}(?:[ ]?(?:-|–)[ ]?${Q})?(?:[ ]?(uhr))?[ ]+(?=\\S)`, "i");
/** "14:00 Dentist", "14-15:30 Review", "2-3pm Call" -> { time, endTime, title }; anything else -> no time. */
export function parseQuick(text) {
  const s = clean(text), m = QUICK.exec(s);
  const none = { time: null, endTime: null, title: s };
  if (!m) return none;
  const [, h1, m1, a1, h2, m2, a2, uhr] = m;
  if (!(m1 || a1 || m2 || a2 || uhr)) return none; // a bare number is not a time
  const read = (h, min, ap) => {
    let n = +h;
    if (ap) { if (n < 1 || n > 12) return null; n = (n % 12) + (ap[0].toLowerCase() === "p" ? 12 : 0); }
    return n > 23 || +(min || 0) > 59 ? null : n * 60 + +(min || 0);
  };
  let start = read(h1, m1, a1), end = h2 ? read(h2, m2, a2) : null;
  if (h2 && !a1 && a2) { // "2-3pm" is afternoon, "11-1pm" starts in the morning
    const same = read(h1, m1, a2);
    start = same != null && same <= end ? same : read(h1, m1, "am");
  }
  if (start == null || (h2 && end == null)) return none;
  return { time: hm(start), endTime: end == null ? null : hm(end), title: s.slice(m[0].length) };
}
/** "14", "1430", "14:30", "2pm" -> "HH:MM" or null. */
export function parseTime(s) {
  const m = /^\s*([0-9]{1,2}?)[:.h]?([0-9]{2})?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:uhr)?\s*$/i.exec(s || "");
  if (!m) return null;
  let h = +m[1];
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3][0].toLowerCase() === "p" ? 12 : 0); }
  const min = +(m[2] || 0);
  return h < 24 && min < 60 ? hm(h * 60 + min) : null;
}
