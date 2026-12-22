// Time travel, the pure part: line diffs between versions, what to show of them, restoring one passage, day marks and a
// small cache for lazily read versions. Tested by scripts/time-model-test.mjs.
import { matches } from "./merge.js";

export const splitLines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const bare = (line) => line.replace(/\r?\n$/, "");

/** The older text out of a `history` diff (version → current). */
export const textFromDiff = (diff) => diff.filter(([op]) => op !== "+").map(([, line]) => line).join("");

/** Changed passages: lines [a0, a1) of `a` became lines [b0, b1) of `b`. */
export function passages(a, b) {
  const x = splitLines(a), y = splitLines(b), out = [];
  let i = 0, j = 0;
  for (const [u, v] of [...matches(x.map(bare), y.map(bare)), [x.length, y.length]]) {
    if (u > i || v > j) out.push({ a0: i, a1: u, b0: j, b1: v });
    i = u + 1;
    j = v + 1;
  }
  return out;
}

/**
 * The rows that show the change from `a` to `b`. A row is { type: "same" | "del" | "add" | "fold", text, key }; long
 * unchanged stretches fold into one row unless its key is in `open`. `head` marks the first row of a passage.
 */
export function rows(a, b, open = new Set(), context = 3) {
  const x = splitLines(a), y = splitLines(b), out = [], seen = new Map();
  const push = (type, line, extra) => {
    const text = bare(line), id = type + "\u0000" + text, n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    out.push({ type, text, key: id + "\u0000" + n, ...extra });
  };
  const found = passages(a, b);
  let j = 0;
  const same = (to, first, last) => {
    const from = j, key = "fold:" + out.length + ":" + from;
    const head = first ? 0 : context, tail = last ? 0 : context;
    if (to - from <= head + tail + 2 || open.has(key)) {
      for (; j < to; j++) push("same", y[j]);
      return;
    }
    for (; j < from + head; j++) push("same", y[j]);
    out.push({ type: "fold", text: "", key, count: to - tail - j });
    for (j = to - tail; j < to; j++) push("same", y[j]);
  };
  found.forEach((p, n) => {
    same(p.b0, n === 0, false);
    const start = out.length;
    for (let i = p.a0; i < p.a1; i++) push("del", x[i]);
    for (; j < p.b1; j++) push("add", y[j]);
    out[start].head = p;
  });
  if (found.length) same(y.length, false, true);
  else for (const line of y) push("same", line);
  return out;
}

/** Puts the passage of the version back into the current text: the one editor change that does it. */
export function restorePassage(version, now, p) {
  const x = splitLines(version), y = splitLines(now);
  const from = y.slice(0, p.b0).join("").length;
  const to = from + y.slice(p.b0, p.b1).join("").length;
  let insert = x.slice(p.a0, p.a1).join("");
  if (insert && !insert.endsWith("\n") && to < now.length) insert += "\n";
  if (insert && from === now.length && now && !now.endsWith("\n")) insert = "\n" + insert;
  return { from, to, insert };
}

/** The first version of every calendar day, in a list of dates running from old to new. */
export function dayMarks(dates) {
  const out = [];
  let day = "";
  dates.forEach((date, index) => {
    const d = new Date(date).toDateString();
    if (d !== day) out.push({ index, date });
    day = d;
  });
  return out;
}

/** Reads versions on demand and keeps the most recently used ones. */
export function versionCache(read, size = 16) {
  const kept = new Map();
  return (date) => {
    let hit = kept.get(date);
    if (hit) kept.delete(date);
    else {
      hit = Promise.resolve(read(date));
      hit.catch(() => kept.delete(date));
    }
    kept.set(date, hit);
    if (kept.size > size) kept.delete(kept.keys().next().value);
    return hit;
  };
}
