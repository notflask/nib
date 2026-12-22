// Markdown structure for Vim text objects and motions. Pure: works on `doc` = { n, get(i) } (lines, 0-based),
// so scripts/vim-test.mjs runs it in node. Positions are {line, ch}; `to` is exclusive, linewise ranges name whole lines.

export const docOf = (text) => { const l = text.split("\n"); return { n: l.length, get: (i) => l[i] }; };
const P = (line, ch) => ({ line, ch });
const lines = (a, b) => ({ from: P(a, 0), to: P(b, 0), linewise: true });
const chars = (line, a, b) => ({ from: P(line, a), to: P(line, b), linewise: false });

const FENCE = /^\s*(?:>\s*)*(`{3,}|~{3,})\s*([^`\s]*)/;
/** Fenced blocks: { start, end, lang, closed }. An unclosed block runs to the end. */
export function fences(doc) {
  const out = [];
  let open = null;
  for (let i = 0; i < doc.n; i++) {
    const m = FENCE.exec(doc.get(i));
    if (!m) continue;
    if (!open) open = { start: i, mark: m[1], lang: m[2].replace(/[{}.]/g, "").toLowerCase() };
    else if (m[1][0] === open.mark[0] && m[1].length >= open.mark.length && !m[2]) { out.push({ start: open.start, end: i, lang: open.lang, closed: true }); open = null; }
  }
  if (open) out.push({ start: open.start, end: doc.n - 1, lang: open.lang, closed: false });
  return out;
}
export const fenceAt = (list, line) => list.find((f) => line >= f.start && line <= f.end) || null;

export function headings(doc) {
  const code = fences(doc), out = [];
  for (let i = 0; i < doc.n; i++) {
    const m = /^(#{1,6})(\s|$)/.exec(doc.get(i));
    if (m && !fenceAt(code, i)) out.push({ line: i, level: m[1].length });
  }
  return out;
}

// ── Text objects ──────────────────────────────────────────
function section(doc, pos, inner) {
  const all = headings(doc);
  let k = -1;
  while (k + 1 < all.length && all[k + 1].line <= pos.line) k++;
  const head = all[k];
  const next = all.slice(k + 1).find((h) => !head || h.level <= head.level);
  const start = head ? head.line : 0, end = (next ? next.line : doc.n) - 1;
  if (!inner) return lines(start, end);
  const a = head ? start + 1 : start;
  let b = end;
  while (b > a && !doc.get(b).trim()) b--;   // the blank line before the next heading stays
  return a > end ? null : lines(a, b);
}

function code(doc, pos, inner) {
  const f = fenceAt(fences(doc), pos.line);
  if (!f) return null;
  if (!inner) return lines(f.start, f.end);
  const b = f.closed ? f.end - 1 : f.end;
  return b > f.start ? lines(f.start + 1, b) : null;
}

/** `$…$` and `$$…$$` on one line, or a `$$` block over several lines. */
function formula(doc, pos, inner) {
  const skip = fences(doc);
  if (fenceAt(skip, pos.line)) return null;
  let open = -1;
  for (let i = 0; i < doc.n; i++) {
    if (fenceAt(skip, i) || !/^\s*\$\$\s*$/.test(doc.get(i))) continue;
    if (open < 0) open = i;
    else {
      if (pos.line >= open && pos.line <= i) return inner ? (i - open > 1 ? lines(open + 1, i - 1) : null) : lines(open, i);
      open = -1;
    }
  }
  const found = [...doc.get(pos.line).matchAll(/(?<!\\)(\$\$?)((?:\\.|[^$\\])*?)\1/g)];
  const m = found.find((x) => pos.ch < x.index + x[0].length);
  if (!m) return null;
  const d = m[1].length;
  return inner ? chars(pos.line, m.index + d, m.index + m[0].length - d) : chars(pos.line, m.index, m.index + m[0].length);
}

const ITEM = /^(\s*)((?:>\s*)*)([-*+]|\d+[.)])(\s+)(\[[^\]]\](?:\s+|$))?/;
const indentOf = (s) => /^\s*/.exec(s)[0].length;
/** The list item around a line: `il` its own text, `al` the item with everything nested under it. */
function listItem(doc, pos, inner) {
  let start = pos.line;
  while (start >= 0 && !ITEM.test(doc.get(start))) {
    const s = doc.get(start);
    if (!s.trim() || !indentOf(s)) return null;
    start--;
  }
  if (start < 0) return null;
  const m = ITEM.exec(doc.get(start)), depth = m[1].length;
  let end = start;
  for (let i = start + 1; i < doc.n; i++) {
    const s = doc.get(i);
    if (!s.trim()) continue;
    if (indentOf(s) <= depth) break;
    end = i;
  }
  if (!inner) return lines(start, end);
  let last = start;
  while (last + 1 <= end && doc.get(last + 1).trim() && !ITEM.test(doc.get(last + 1))) last++;
  return { from: P(start, m[0].length), to: P(last, doc.get(last).length), linewise: false };
}

export const LINK = /!?\[\[([^\[\]\n]+)\]\]|!?\[((?:\\.|\[[^\]]*\]|[^\[\]\n])*)\]\(\s*<?([^)\n]*?)>?(?:\s+"[^"]*")?\s*\)|<((?:https?|mailto|nib):[^>\s]+)>|(?:https?:\/\/|mailto:|nib:\/\/)[^\s<>()\[\]"'`]+[^\s<>()\[\]"'`.,;:!?]/g;
/** Links on a line: { from, to, kind: "wiki" | "url", target, inner: [a, b] }. */
export function linksIn(text) {
  return [...text.matchAll(LINK)].map((m) => {
    const from = m.index, to = from + m[0].length;
    if (m[1] !== undefined) {
      const a = from + m[0].indexOf("[[") + 2;
      return { from, to, kind: "wiki", target: m[1].split("|")[0].trim(), inner: [a, to - 2] };
    }
    if (m[3] !== undefined) {
      const url = m[3], a = from + m[0].lastIndexOf(url);
      return { from, to, kind: "url", target: url, inner: [a, a + url.length] };
    }
    if (m[4] !== undefined) return { from, to, kind: "url", target: m[4], inner: [from + 1, to - 1] };
    return { from, to, kind: "url", target: m[0], inner: [from, to] };
  });
}
/** The link under the caret, else the next one on the line. */
export const linkAt = (text, ch) => linksIn(text).find((l) => ch < l.to) || null;
function link(doc, pos, inner) {
  const l = linkAt(doc.get(pos.line), pos.ch);
  if (!l) return null;
  return inner ? chars(pos.line, ...l.inner) : chars(pos.line, l.from, l.to);
}

function cell(doc, pos, inner) {
  const s = doc.get(pos.line);
  if (!/^\s*\|/.test(s)) return null;
  const bars = [...s.matchAll(/(?<!\\)\|/g)].map((m) => m.index);
  let k = 0;
  while (k + 2 < bars.length && bars[k + 1] < pos.ch) k++;
  if (bars.length < 2) return null;
  let a = bars[k] + 1, b = bars[k + 1];
  if (!inner) return chars(pos.line, a, b + 1);
  const t = s.slice(a, b);
  if (!t.trim()) return chars(pos.line, a + Math.min(1, t.length), a + Math.min(1, t.length));
  a += t.length - t.trimStart().length; b -= t.length - t.trimEnd().length;
  return chars(pos.line, a, b);
}

/** Pairs of equal runs of `mark` on one line: *a*, **a**, __a__ … */
export function emphasisPairs(text, mark) {
  const runs = [];
  for (let i = 0; i < text.length;) {
    if (text[i] === "\\") { i += 2; continue; }
    if (text[i] !== mark) { i++; continue; }
    let j = i;
    while (text[j] === mark) j++;
    const open = j < text.length && !/\s/.test(text[j]), close = i > 0 && !/\s/.test(text[i - 1]);
    if (open || close) runs.push({ i, n: j - i, open, close });
    i = j;
  }
  const out = [], stack = [];
  for (const r of runs) {
    const k = r.close ? stack.findLastIndex((o) => o.n === r.n) : -1;
    if (k >= 0) { out.push({ from: stack[k].i, to: r.i + r.n, n: r.n }); stack.length = k; }
    else if (r.open) stack.push(r);
  }
  return out.sort((a, b) => a.from - b.from);
}
const emphasis = (mark) => (doc, pos, inner) => {
  const all = emphasisPairs(doc.get(pos.line), mark);
  const around = all.filter((p) => pos.ch >= p.from && pos.ch < p.to).sort((a, b) => (a.to - a.from) - (b.to - b.from));
  const p = around[0] || all.find((x) => x.from > pos.ch);
  if (!p) return null;
  return inner ? chars(pos.line, p.from + p.n, p.to - p.n) : chars(pos.line, p.from, p.to);
};

const QUOTE = /^\s*>/;
/** A callout or block quote; `iq` leaves out the `> [!note]` title line. */
function callout(doc, pos, inner) {
  if (!QUOTE.test(doc.get(pos.line))) return null;
  let a = pos.line, b = pos.line;
  while (a > 0 && QUOTE.test(doc.get(a - 1))) a--;
  while (b + 1 < doc.n && QUOTE.test(doc.get(b + 1))) b++;
  if (inner && /^\s*>\s*\[![\w-]+\]/.test(doc.get(a))) a++;
  return a > b ? null : lines(a, b);
}

/** Letter after `i` / `a` -> finder. None of these is a stock Vim object. */
export const OBJECTS = { h: section, c: code, $: formula, l: listItem, u: link, "|": cell, "*": emphasis("*"), _: emphasis("_"), "~": emphasis("~"), q: callout };
export const textObject = (doc, pos, name, inner) => OBJECTS[name]?.(doc, pos, inner) ?? null;

// ── Motions ───────────────────────────────────────────────
export const OPEN_TASK = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[ \](\s|$)/;
function stops(doc, kind) {
  if (kind === "heading") return headings(doc).map((h) => h.line);
  if (kind === "code") return fences(doc).map((f) => f.start);
  const code = fences(doc), out = [];
  for (let i = 0; i < doc.n; i++) if (OPEN_TASK.test(doc.get(i)) && !fenceAt(code, i)) out.push(i);
  return out;
}
/** Line of the `count`-th heading / code block / open task after (dir 1) or before (dir -1) `line`, or null. */
export function jumpTo(doc, line, kind, dir, count = 1) {
  const all = stops(doc, kind).filter((l) => (dir > 0 ? l > line : l < line));
  if (dir < 0) all.reverse();
  return all.length ? all[Math.min(count, all.length) - 1] : null;
}

/** `- [ ]` <-> `- [x]` on a line: { from, to, insert } in columns, or null. */
export function toggleTaskEdit(text) {
  const m = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](?=\s|$)/.exec(text);
  return m ? { from: m[1].length + 1, to: m[1].length + 2, insert: m[2] === " " ? "x" : " " } : null;
}
