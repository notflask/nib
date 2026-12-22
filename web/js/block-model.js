// What a "block" is, and how blocks move. Pure string work on the Lezer Markdown tree (no DOM, no editor),
// so it runs under node (scripts/blocks-test.mjs). Folding (editor-fold.js) and the block handle (editor-blocks.js)
// both read this one model. Lines are numbered from 0; `end` is the last line of a block, trailing blank lines excluded.
import { parser as markdownParser, GFM } from "@lezer/markdown";

const md = markdownParser.configure(GFM);

export const ITEM = /^([ \t]*)([-+*]|\d{1,9}[.)])(?:([ \t]+)|$)/;
const FRONT = /^---[ \t]*$/;
const ID_LINE = /^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/;
const blank = (s) => !s.trim();

/** Columns taken by the leading whitespace (a tab goes to the next multiple of 4). */
export function columns(s) {
  let n = 0;
  for (const c of s) { if (c === " ") n++; else if (c === "\t") n += 4 - (n % 4); else break; }
  return n;
}

/** The column where the text of a list item starts, or -1. */
export function contentColumn(line) {
  const m = ITEM.exec(line);
  if (!m) return -1;
  const pad = (m[3] || " ").length;
  return columns(m[1]) + m[2].length + (pad > 4 ? 1 : pad);
}

function lineFinder(starts) {
  return (pos) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  };
}

const COUNTED = /^(Paragraph|FencedCode|CodeBlock|Table|ListItem|ATXHeading\d|SetextHeading\d|Blockquote|HorizontalRule|HTMLBlock|Task)$/;

/** How many of each structural node a text has: a move must not change these. */
export function shape(text, tree = md.parse(text)) {
  const n = {};
  tree.iterate({ enter: (node) => { if (COUNTED.test(node.name)) n[node.name] = (n[node.name] || 0) + 1; } });
  return Object.keys(n).sort().map((k) => k + ":" + n[k]).join(" ");
}

/**
 * The blocks of a document. `text` uses "\n" line ends; `tree` is its syntax tree (the editor passes its own).
 * { blocks, extras, lines }: blocks in document order, each { type, line, end, depth }, plus level/section on
 * headings, ordered/task on items. `extras` are quotes and fences that sit inside another block (they fold too).
 */
export function model(text, tree) {
  const lines = text.split("\n");
  const starts = [0];
  for (let i = 0; i < lines.length - 1; i++) starts.push(starts[i] + lines[i].length + 1);
  const lineOf = lineFinder(starts);
  let front = -1;
  if (FRONT.test(lines[0] || "")) for (let i = 1; i < lines.length; i++) if (FRONT.test(lines[i])) { front = i; break; }
  if (front > 0) {
    // front matter is not Markdown: if it confused the parser past its end, parse again with it blanked
    let straddles = !tree;
    if (tree) for (let n = tree.topNode.firstChild; n && n.from < starts[front] + 3; n = n.nextSibling) if (lineOf(n.to - 1) > front) straddles = true;
    if (straddles) {
      const clean = lines.map((l, i) => (i <= front ? " ".repeat(l.length) : l)).join("\n");
      tree = md.parse(clean);
    }
  }
  tree ||= md.parse(text);

  const blocks = [], extras = [];
  const endOf = (from, to) => { let e = lineOf(Math.max(from, to - 1)); const s = lineOf(from); while (e > s && blank(lines[e])) e--; return e; };
  const add = (b) => { blocks.push(b); return b; };
  const inner = (node) => {   // quotes and code inside another block
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.name === "FencedCode" || c.name === "CodeBlock") extras.push({ type: "code", line: lineOf(c.from), end: endOf(c.from, c.to) });
      else {
        if (c.name === "Blockquote") extras.push({ type: "quote", line: lineOf(c.from), end: endOf(c.from, c.to) });
        inner(c);
      }
    }
  };
  const list = (node, depth) => {
    for (let item = node.firstChild; item; item = item.nextSibling) {
      if (item.name !== "ListItem") continue;
      const line = lineOf(item.from);
      if (line <= front) continue;
      if (blocks.length && blocks[blocks.length - 1].line === line) continue;   // "- - a": one block
      add({ type: "item", line, end: endOf(item.from, item.to), depth, ordered: node.name === "OrderedList", task: !!item.getChild("Task") });
      for (let c = item.firstChild; c; c = c.nextSibling) {
        if (c.name === "BulletList" || c.name === "OrderedList") list(c, depth + 1);
        else if (c.name === "FencedCode" || c.name === "CodeBlock") extras.push({ type: "code", line: lineOf(c.from), end: endOf(c.from, c.to) });
        else { if (c.name === "Blockquote") extras.push({ type: "quote", line: lineOf(c.from), end: endOf(c.from, c.to) }); inner(c); }
      }
    }
  };
  if (front > 0) add({ type: "front", line: 0, end: front, depth: 0 });
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    if (lineOf(n.from) <= front) continue;
    const name = n.name;
    if (name === "BulletList" || name === "OrderedList") { list(n, 0); continue; }
    const line = lineOf(n.from), end = endOf(n.from, n.to), h = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
    let type = "text";
    if (h) type = "heading";
    else if (name === "FencedCode" || name === "CodeBlock") type = "code";
    else if (name === "Blockquote") type = /^\s*>\s*\[!\w+\]/.test(lines[line]) ? "callout" : "quote";
    else if (name === "Table") type = "table";
    else if (name === "HorizontalRule") type = "rule";
    else if (name === "HTMLBlock") type = "html";
    else if (/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(lines[line]) && line === end) type = "image";
    const b = add({ type, line, end, depth: 0 });
    if (h) b.level = +h[1];
    else if (type === "quote" || type === "callout") inner(n);
  }

  // Display formulas and <details> are one block, whatever the parser made of their lines; a lone ^id stays with its block.
  const inCode = new Uint8Array(lines.length);
  for (const b of blocks.concat(extras)) if (b.type === "code") inCode.fill(1, b.line, b.end + 1);
  const merge = (from, to, type) => {
    let a = 0;
    while (a < blocks.length && blocks[a].end < from) a++;
    let z = a;
    while (z < blocks.length && blocks[z].line <= to) z++;
    if (z === a || blocks[a].type === "item" || blocks[a].depth) return;
    let line = from, end = to;
    for (let i = a; i < z; i++) { line = Math.min(line, blocks[i].line); end = Math.max(end, blocks[i].end); }
    blocks.splice(a, z - a, { type, line, end, depth: 0 });
  };
  for (let i = front + 1; i < lines.length; i++) {
    const s = lines[i];
    if (inCode[i] || (s.indexOf("$$") < 0 && s.indexOf("<details") < 0)) continue;
    const t = s.trim();
    if (t.startsWith("$$") && columns(s) < 4 && !(t.length > 4 && t.endsWith("$$"))) {
      for (let j = i + 1; j < lines.length && !blank(lines[j]); j++) if (lines[j].trim().endsWith("$$")) { merge(i, j, "math"); i = j; break; }
    } else if (/^<details\b/i.test(t) && columns(s) < 4) {
      let open = 0;
      for (let j = i; j < lines.length; j++) {
        if (inCode[j]) continue;
        open += (lines[j].match(/<details\b/gi)?.length || 0) - (lines[j].match(/<\/details\s*>/gi)?.length || 0);
        if (open <= 0) { merge(i, j, "details"); i = j; break; }
      }
    }
  }
  for (let i = blocks.length - 1; i > 0; i--) {
    const b = blocks[i];
    if (b.line === b.end && b.type === "text" && ID_LINE.test(lines[b.line]) && blocks[i - 1].type !== "item") { blocks[i - 1].end = b.end; blocks.splice(i, 1); }
  }

  // Heading sections: up to the next heading of the same or a higher level.
  let last = lines.length - 1;
  while (last > 0 && blank(lines[last])) last--;
  const open = [];
  for (const b of blocks) {
    if (b.type !== "heading") continue;
    while (open.length && open[open.length - 1].level >= b.level) {
      const o = open.pop();
      let e = b.line - 1;
      while (e > o.end && blank(lines[e])) e--;
      o.section = e;
    }
    open.push(b);
  }
  for (const o of open) o.section = Math.max(o.end, last);
  return { blocks, extras, lines, front };
}

/** The last line of a block as the user sees it move: a heading takes its section. */
export const reach = (b, section = true) => (b.type === "heading" && section ? b.section : b.end);

/** Everything that can fold: { type, line, end, level? } sorted by line; only the outermost candidate per line. */
export function foldables(m) {
  const out = [];
  for (const b of m.blocks) {
    const end = reach(b);
    if (end > b.line && b.type !== "table" && b.type !== "text" && b.type !== "html" && b.type !== "rule" && b.type !== "image" && b.type !== "math")
      out.push({ type: b.type, line: b.line, end, level: b.level, depth: b.depth });
  }
  for (const b of m.extras) if (b.end > b.line) out.push({ type: b.type, line: b.line, end: b.end, depth: 1 });
  out.sort((a, b) => a.line - b.line || b.end - a.end);
  return out.filter((f, i) => !i || out[i - 1].line !== f.line);
}

// ── Moving ────────────────────────────────────────────────
const indentTo = (s, n) => " ".repeat(Math.max(0, n)) + s.replace(/^[ \t]+/, "");

/** Source ranges, sorted, contained ones dropped. */
function normalize(sources) {
  const out = [];
  for (const s of [...sources].sort((a, b) => a.line - b.line || b.end - a.end))
    if (!out.length || s.line > out[out.length - 1].end) out.push({ line: s.line, end: s.end });
  return out;
}

/** Ordered sibling lists of a model: arrays of item blocks. */
function orderedLists(m) {
  const lists = [], at = [];
  let prevTop = null;
  for (const b of m.blocks) {
    if (b.type !== "item") { at.length = 0; prevTop = b; continue; }
    at.length = b.depth + 1;
    const l = at[b.depth];
    const same = l && l.ordered === b.ordered && delim(m.lines[l.items[0].line]) === delim(m.lines[b.line]);
    if (same) l.items.push(b);
    else { at[b.depth] = { ordered: b.ordered, items: [b] }; if (b.ordered) lists.push(at[b.depth]); }
    prevTop = b;
  }
  return lists.map((l) => l.items);
}
const delim = (s) => { const m = ITEM.exec(s); return m ? (/\d/.test(m[2]) ? m[2].slice(-1) : "-") : ""; };
const numberOf = (s) => parseInt(ITEM.exec(s)?.[2], 10) || 0;

const SAFE_ABOVE = /^ {0,3}#{1,6}(\s|$)/;
/** May `lower` follow `upper` with no blank line between them without changing either? */
function mayTouch(upper, lower) { return SAFE_ABOVE.test(upper) || SAFE_ABOVE.test(lower); }

/** Body lines of a document as { t, o } (o: original line), with leading and trailing blank lines set aside. */
function open(text) {
  const eol = /\r\n/.test(text) ? "\r\n" : /\r(?!\n)/.test(text) ? "\r" : "\n";
  const all = text.split(/\r\n?|\n/);
  let a = 0, z = all.length;
  while (a < all.length && blank(all[a])) a++;
  while (z > a && blank(all[z - 1])) z--;
  const lf = all.join("\n");
  const m = model(lf);
  const starts = new Map();
  for (const items of orderedLists(m)) {
    const nums = items.map((b) => numberOf(all[b.line]));
    const lazy = nums.length > 1 && nums.every((n) => n === nums[0]);
    for (const b of items) starts.set(b.line, { start: nums[0], lazy, list: items });
  }
  return { eol, head: all.slice(0, a), tail: all.slice(z), body: all.slice(a, z).map((t, i) => ({ t, o: i + a })), m, lf, starts };
}

/** Take the sources out; the gap where each was closes to one gap. Returns their lines as chunks. */
function cut(body, sources) {
  const chunks = [];
  for (let i = sources.length - 1; i >= 0; i--) {
    const s = sources[i];
    const a = body.findIndex((l) => l.o === s.line);
    if (a < 0) continue;
    let z = a;
    while (z + 1 < body.length && body[z + 1].o <= s.end) z++;
    let end = z;
    while (end > a && blank(body[end].t)) end--;
    chunks.unshift(body.slice(a, end + 1));
    let p = a - 1, n = z + 1;
    while (p >= 0 && blank(body[p].t)) p--;
    while (n < body.length && blank(body[n].t)) n++;
    let gap = [];
    if (p >= 0 && n < body.length) {
      const before = body.slice(p + 1, a), after = body.slice(end + 1, n);
      gap = after.length >= before.length ? after : before;
      if (!gap.length && !mayTouch(body[p].t, body[n].t) && !ITEM.test(body[n].t)) gap = [{ t: "", o: -1 }];
      // something that stood between two items of a list: the list closes up again, as tight as it was
      else if (gap.length && ITEM.test(body[n].t) && !ITEM.test(body[a].t) && inList(body, p) && !spread(body, p, n)) gap = [];
    }
    body.splice(p + 1, n - p - 1, ...gap);
  }
  return chunks;
}

/** Is line `p` a list item or indented under one? */
function inList(body, p) {
  for (let i = p; i >= 0; i--) {
    if (ITEM.test(body[i].t)) return true;
    if (!blank(body[i].t) && !columns(body[i].t)) return i > 0 && !blank(body[i - 1].t) && inList(body, i - 1);
  }
  return false;
}
/** Does the list around lines `p` and `n` keep blank lines between its items? */
function spread(body, p, n) {
  for (let i = p; i > 0; i--) if (ITEM.test(body[i].t) && !columns(body[i].t)) { if (blank(body[i - 1].t) && inList(body, i - 2)) return true; break; }
  for (let i = n + 1; i < body.length; i++) if (ITEM.test(body[i].t) && !columns(body[i].t)) return blank(body[i - 1].t);
  return false;
}

/** The items containing line index `i` of a model, outermost first. */
function chain(m, i) {
  const out = [];
  for (const b of m.blocks) {
    if (b.line > i) break;
    if (b.type === "item") { out.length = b.depth; out[b.depth] = b; } else out.length = 0;
  }
  return out;
}

const shift = (lines, delta, head, content) => lines.map((l, i) => {
  if (!delta || blank(l.t)) return l;
  const c = columns(l.t);
  if (i === 0) return { t: indentTo(l.t, head + delta), o: l.o };
  // a lazy continuation line sits left of the item's text: after a move it lines up with it
  return { t: indentTo(l.t, content >= 0 && c < content ? content + delta : c + delta), o: l.o };
});

/**
 * Put chunks in before the original line `at` (Infinity: at the end) at list depth `depth`.
 * Returns the index range of what was inserted within `body`.
 */
function paste(body, chunks, at, depth) {
  let idx = body.findIndex((l) => l.o >= at && !blank(l.t));
  if (idx < 0) idx = body.length;
  let p = idx - 1;
  while (p >= 0 && blank(body[p].t)) p--;
  let gap = body.slice(p + 1, idx);
  const rest = model(body.map((l) => l.t).join("\n"));
  const above = p >= 0 ? chain(rest, p) : [];
  const next = idx < body.length ? rest.blocks.find((b) => b.line === idx) : null;
  const d = Math.max(0, Math.min(depth, above.length));
  const parent = d > 0 ? above[d - 1] : null;
  const sibling = next?.type === "item" && next.depth === d ? next : above[d] || null;
  const base = sibling ? columns(body[sibling.line].t) : parent ? contentColumn(body[parent.line].t) : null;

  const out = [];
  for (const raw of chunks) {
    const head = columns(raw[0].t), item = ITEM.exec(raw[0].t);
    const wasTop = head < 4 && !raw.from;
    const target = base ?? (wasTop && !item ? head : 0);
    let lines = shift(raw, target - head, head, item ? contentColumn(raw[0].t) : -1);
    const twin = sibling && item && !/\d/.test(item[2]) && ITEM.exec(body[sibling.line].t);
    if (twin && !/\d/.test(twin[2]) && twin[2] !== item[2]) lines = [{ t: lines[0].t.replace(/^([ \t]*)[-+*]/, "$1" + twin[2]), o: lines[0].o }, ...lines.slice(1)];
    // "2." cannot start a list right under its parent's text: it takes the number of the place it goes to
    if (parent && !out.length && !above[d] && item && /\d/.test(item[2])) {
      const n = sibling && /\d/.test(ITEM.exec(body[sibling.line].t)[2]) ? numberOf(body[sibling.line].t) : 1;
      lines = [{ t: lines[0].t.replace(/\d+/, String(n)), o: lines[0].o }, ...lines.slice(1)];
    }
    if (out.length && !(item && ITEM.test(out[out.length - 1].t) || item && ITEM.test(out.head || ""))) out.push({ t: "", o: -1 });
    out.head = lines[0].t;
    out.push(...lines);
  }

  // Blank lines around: between list items the list's own spacing, elsewhere one line (or what was there).
  const loose = () => {
    const sibs = rest.blocks.filter((b) => b.type === "item" && b.depth === d);
    return sibs.some((b, i) => i && sibs[i - 1].end === b.line - 2 && delim(body[sibs[i - 1].line].t) === delim(body[b.line].t) && blank(body[b.line - 1].t) && Math.abs(b.line - idx) < 40);
  };
  const edge = p < 0 || idx >= body.length;   // no gap to take after from: the start or the end of the text
  const space = (upper, lower, have, listy) => {
    if (upper === null || lower === null) return [];
    // an ordered list not starting at 1 cannot follow another kind of item without a blank line
    if (listy && !(delim(lower) !== "-" && numberOf(lower) !== 1 && delim(upper) !== delim(lower) && columns(upper) === columns(lower))) return loose() ? [{ t: "", o: -1 }] : [];
    if (have.length) return have.map(() => ({ t: "", o: -1 }));
    return !edge && mayTouch(upper, lower) ? [] : [{ t: "", o: -1 }];
  };
  const upperLine = p >= 0 ? body[p].t : null, lowerLine = idx < body.length ? body[idx].t : null;
  const first = out[0]?.t ?? "", last = out[out.length - 1]?.t ?? "";
  const headItem = ITEM.test(first);
  const lastIsItem = () => chunks.length && ITEM.test(chunks[chunks.length - 1][0].t);
  const before = space(upperLine, first, gap, headItem && (above.length > 0));
  const after = space(last, lowerLine, gap, lastIsItem() && next?.type === "item");
  body.splice(p + 1, idx - p - 1, ...before, ...out, ...after);
  return [p + 1 + before.length, p + before.length + out.length];
}

/** The lists that lost items count on without the gap, before anything reads the text again. */
function closeUp(body, starts, moved) {
  const seen = new Set();
  for (const { list, start, lazy } of starts.values()) {
    if (lazy || seen.has(list)) continue;
    seen.add(list);
    if (!list.some((b) => moved.has(b.line))) continue;
    let n = start;
    for (const b of list) {
      if (moved.has(b.line)) continue;
      const line = body.findIndex((l) => l.o === b.line);
      if (line < 0) continue;
      let end = line;
      while (end + 1 < body.length && body[end + 1].o > b.line && body[end + 1].o <= b.end || end + 1 < body.length && body[end + 1].o === -1) end++;
      setNumber(body, { line, end }, n++);
    }
  }
}

/** Renumber the ordered lists that gained, lost or reordered items. */
function renumber(body, starts, moved) {
  const m = model(body.map((l) => l.t).join("\n"));
  for (const items of orderedLists(m)) {
    const origins = items.map((b) => body[b.line].o);
    const known = origins.map((o) => starts.get(o));
    const same = known[0] && known[0].list.length === items.length && known[0].list.every((b, i) => b.line === origins[i] && !moved.has(origins[i]));
    if (same) continue;
    const anchor = known.find((k, i) => k && !moved.has(origins[i]));
    if (anchor ? anchor.lazy : known.every((k) => k?.lazy) && known.length > 0) {
      const n = anchor ? anchor.start : known[0].start;
      items.forEach((b) => setNumber(body, b, n));
      continue;
    }
    let n = anchor ? anchor.start : numberOf(body[items[0].line].t);
    for (const b of items) setNumber(body, b, n++);
  }
}
function setNumber(body, b, n) {
  const l = body[b.line], m = ITEM.exec(l.t);
  if (!m || parseInt(m[2], 10) === n) return;
  const content = contentColumn(l.t), delta = String(n).length - (m[2].length - 1);
  body[b.line] = { t: l.t.replace(/\d+/, String(n)), o: l.o };
  if (!delta) return;
  for (let i = b.line + 1; i <= b.end; i++) {
    const c = columns(body[i].t);
    if (!blank(body[i].t) && c >= content) body[i] = { t: indentTo(body[i].t, c + delta), o: body[i].o };
  }
}

function close(doc, body, range) {
  const lines = [...doc.head, ...body.map((l) => l.t), ...doc.tail];
  const map = new Map();
  body.forEach((l, i) => { if (l.o >= 0) map.set(l.o, i + doc.head.length); });
  return { text: lines.join(doc.eol), map, start: range ? range[0] + doc.head.length : -1, end: range ? range[1] + doc.head.length : -1 };
}

const countMove = (sources) => new Set(sources.flatMap((s) => Array.from({ length: s.end - s.line + 1 }, (_, i) => s.line + i)));

/**
 * Move blocks. `sources`: [{ line, end }] whole blocks; `target`: { line, depth }, meaning "before this line of the
 * original text" (line count: the end). Returns { text, map (old line -> new), start, end } or null when the result
 * would not hold the same structure (nothing is ever changed then).
 */
export function moveBlocks(text, sources, target) {
  sources = normalize(sources);
  if (!sources.length || sources.some((s) => target.line > s.line && target.line <= s.end)) return null;
  const doc = open(text);
  // "before one of the moved blocks" means: before whatever follows it
  let at = target.line;
  for (const s of sources) if (at >= s.line && at <= s.end) at = s.end + 1;
  const body = doc.body.slice();
  const chunks = cut(body, sources);
  if (!chunks.length) return null;
  chunks.forEach((c, i) => { c.from = chain(doc.m, sources[i].line).length > 1 ? 1 : 0; });
  const moved = countMove(sources);
  closeUp(body, doc.starts, moved);
  const range = paste(body, chunks, at, target.depth ?? 0);
  renumber(body, doc.starts, moved);
  const out = close(doc, body, range);
  if (shape(out.text.replace(/\r\n?/g, "\n")) !== shape(doc.lf)) return null;
  return out;
}

export function deleteBlocks(text, sources) {
  sources = normalize(sources);
  const doc = open(text);
  const body = doc.body.slice();
  cut(body, sources);
  closeUp(body, doc.starts, countMove(sources));
  renumber(body, doc.starts, countMove(sources));
  if (!body.length) return { text: "", map: new Map(), start: 0, end: 0 };
  const out = close(doc, body);
  out.start = Math.max(0, Math.min(sources[0].line, out.text.split(/\r\n?|\n/).length - 1));
  out.end = out.start;
  return out;
}

/** A copy of the blocks right after them (block ids are not copied: they must stay unique). */
export function duplicateBlocks(text, sources) {
  sources = normalize(sources);
  const doc = open(text);
  const body = doc.body.slice();
  const chunks = sources.map((s) => doc.body.filter((l) => l.o >= s.line && l.o <= s.end)
    .map((l) => ({ t: ID_LINE.test(l.t) ? "" : l.t.replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/, ""), o: -1 })));
  for (const c of chunks) while (c.length && blank(c[c.length - 1].t)) c.pop();
  const last = sources[sources.length - 1];
  const depth = chain(doc.m, sources[0].line).length - 1;
  chunks.forEach((c) => { c.from = depth > 0 ? 1 : 0; });
  const range = paste(body, chunks, last.end + 1, Math.max(0, depth));
  renumber(body, doc.starts, new Set());
  return close(doc, body, range);
}

/**
 * Where the sources may be dropped: [{ line, min, max }] — before that line, at a list depth between min and max.
 * `hidden(line)` leaves out places inside folded text.
 */
export function dropTargets(m, sources, hidden = () => false) {
  sources = normalize(sources);
  const moving = (line) => sources.some((s) => line >= s.line && line <= s.end);
  const flat = sources.every((s) => !m.blocks.some((b) => b.type === "heading" && b.line === s.line));
  const out = [];
  let above = [];   // item chain of the text before the boundary, moved blocks left out
  const push = (line, next) => {
    if (hidden(line) || (next && moving(line) && !sources.some((s) => s.line === line))) return;
    const min = next?.type === "item" ? next.depth : 0;
    const max = flat ? Math.max(min, above.length) : 0;
    if (!flat && next && next.depth) return;
    out.push({ line, min: flat ? min : 0, max });
  };
  let skip = -1;
  for (const b of m.blocks) {
    if (b.type === "front") { above = []; continue; }
    const src = sources.find((s) => b.line >= s.line && b.line <= s.end);
    if (src) {
      // the place where the source is now: it can still change depth there
      if (b.line === src.line && b.line > skip) { const nextAfter = m.blocks.find((x) => x.line > src.end); push(b.line, nextAfter); skip = src.end; }
      continue;
    }
    push(b.line, b);
    if (b.type === "item") { above = above.slice(0, b.depth); above[b.depth] = b; } else above = [];
  }
  if (!sources.some((s) => s.end >= m.lines.length - 1)) push(m.lines.length, null);
  return out;
}

/** A new block right after `block` (a heading: right under its title line). `chunk` is its single line. */
export function insertBlock(text, block, chunk) {
  const doc = open(text);
  const body = doc.body.slice();
  const lines = [{ t: chunk, o: -1 }];
  lines.from = block.depth ? 1 : 0;
  const range = paste(body, [lines], block.end + 1, block.depth || 0);
  renumber(body, doc.starts, new Set());
  return close(doc, body, range);
}

// ── Turn into ─────────────────────────────────────────────
export const KINDS = ["text", "h1", "h2", "h3", "bullet", "ordered", "task", "quote", "callout", "code"];

/** The lines of one block without their block syntax. */
function bare(lines, type) {
  if (type === "code") {
    const f = /^[ \t]*(`{3,}|~{3,})/.exec(lines[0]);
    if (!f) return lines.map((l) => l.replace(/^(?: {4}|\t)/, ""));
    const closed = lines.length > 1 && new RegExp("^[ \\t]*" + f[1][0] + "{" + f[1].length + ",}[ \\t]*$").test(lines[lines.length - 1]);
    return lines.slice(1, closed ? -1 : undefined);
  }
  if (type === "quote" || type === "callout") {
    const out = lines.map((l) => l.replace(/^[ \t]{0,3}>[ \t]?/, ""));
    const head = /^\[!\w+\][+-]?[ \t]*(.*)$/.exec(out[0] || "");
    if (head) { if (head[1]) out[0] = head[1]; else out.shift(); }
    return out;
  }
  if (type === "heading") {
    if (lines.length > 1 && /^[ \t]{0,3}(=+|-+)[ \t]*$/.test(lines[lines.length - 1])) return lines.slice(0, -1);
    return [lines[0].replace(/^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/, "").replace(/[ \t]+#+[ \t]*$/, "")];
  }
  if (type === "item") {
    const col = contentColumn(lines[0]);
    return lines.map((l, i) => (i === 0 ? l.replace(ITEM, "").replace(/^\[[ xX]\](?:[ \t]+|$)/, "") : indentTo(l, columns(l) - col)));
  }
  return lines;
}

function dress(body, kind, n) {
  while (body.length > 1 && blank(body[body.length - 1])) body.pop();
  if (!body.length) body = [""];
  if (kind === "text") return body;
  if (/^h\d$/.test(kind)) return ["#".repeat(+kind[1]) + " " + body.map((l) => l.trim()).filter(Boolean).join(" ")];
  if (kind === "quote") return body.map((l) => (l ? "> " + l : ">"));
  if (kind === "callout") return ["> [!NOTE]", ...body.map((l) => (l ? "> " + l : ">"))];
  if (kind === "code") {
    let ticks = "```";
    while (body.some((l) => l.trimStart().startsWith(ticks))) ticks += "`";
    return [ticks, ...body, ticks];
  }
  const marker = kind === "bullet" ? "- " : kind === "task" ? "- [ ] " : n + ". ";
  const pad = " ".repeat(kind === "task" ? 2 : marker.length);
  return body.map((l, i) => (i === 0 ? marker + l : l ? pad + l : ""));
}

/**
 * Turn blocks into another kind. Several paragraphs becoming a list become one item each, numbered in a row.
 * A heading changes its own line only; a list item keeps its children under it.
 */
export function turnInto(text, sources, kind) {
  const doc = open(text), m = doc.m, lines = doc.lf.split("\n");
  const picked = normalize(sources);
  const heads = m.blocks.filter((b) => picked.some((s) => b.line >= s.line && b.line <= s.end) && b.type !== "front");
  const targets = [];
  let covered = -1;
  for (const b of heads) {
    if (b.line <= covered) continue;
    const src = picked.find((s) => b.line >= s.line && b.line <= s.end);
    // a section picked as a whole is turned at its heading only
    if (src && b.line !== src.line && m.blocks.some((h) => h.type === "heading" && h.line === src.line)) continue;
    targets.push(b);
    covered = b.end;
  }
  const out = lines.slice();
  let number = targets.filter((b) => b.type !== "rule" && b.type !== "table").length;
  let first = -1, lastLine = -1, grew = 0;
  for (let i = targets.length - 1; i >= 0; i--) {
    const b = targets[i];
    if (b.type === "rule" || b.type === "table" && kind !== "code" && kind !== "quote" && kind !== "callout") continue;
    const own = lines.slice(b.line, b.end + 1);
    const lead = /^[ \t]*/.exec(own[0])[0];
    let next;
    if (b.type === "item" && (kind === "bullet" || kind === "ordered" || kind === "task")) {
      const col = contentColumn(own[0]);
      const marker = kind === "bullet" ? "- " : kind === "task" ? "- [ ] " : number + ". ";
      const width = kind === "task" ? 2 : marker.length;
      next = own.map((l, j) => (j === 0 ? lead + marker + l.replace(ITEM, "").replace(/^\[[ xX]\](?:[ \t]+|$)/, "")
        : blank(l) ? l : indentTo(l, columns(l) - col + lead.length + width)));
    } else if (b.type === "item") {
      // its children stay a list; they just stop being nested under a bullet
      const kids = m.blocks.filter((k) => k.type === "item" && k.line > b.line && k.line <= b.end);
      const split = kids.length ? kids[0].line - b.line : own.length;
      const col = contentColumn(own[0]);
      const top = dress(bare(own.slice(0, split), "item"), kind, number).map((l) => (l ? lead + l : l));
      const rest = own.slice(split).map((l) => (blank(l) ? l : indentTo(l, columns(l) - col + lead.length)));
      next = rest.length ? [...top, ...(kind === "text" || kind === "quote" || kind === "callout" ? [""] : []), ...rest] : top;
    } else {
      next = dress(bare(own.map((l) => l.slice(Math.min(lead.length, /^[ \t]*/.exec(l)[0].length))), b.type), kind, number).map((l) => (l ? lead + l : l));
    }
    number--;
    // keep it apart from neighbours it could run into
    const above = b.line > 0 ? out[b.line - 1] : "", below = out[b.end + 1] ?? "";
    const list = kind === "bullet" || kind === "ordered" || kind === "task";
    let pre = 0;
    if (!blank(above) && !mayTouch(above, next[0]) && !(list && ITEM.test(above)) && m.front !== b.line - 1) { next.unshift(""); pre = 1; }
    if (!blank(below) && !mayTouch(next[next.length - 1], below) && !(list && ITEM.test(below))) next.push("");
    out.splice(b.line, b.end - b.line + 1, ...next);
    grew += next.length - own.length;
    first = b.line + pre;
    if (lastLine < 0) lastLine = b.end;
  }
  if (first < 0) return null;
  const res = out.join(doc.eol);
  return { text: res, start: first, end: Math.min(out.length - 1, lastLine + grew) };
}

/** `<mark>` around the text of each line of the blocks (again to take it off). */
export function highlight(text, sources) {
  const doc = open(text), lines = doc.lf.split("\n");
  const idx = [];
  for (const s of normalize(sources)) for (let i = s.line; i <= s.end; i++) idx.push(i);
  const code = new Set();
  for (const b of doc.m.blocks.concat(doc.m.extras)) if (b.type === "code" || b.type === "table" || b.type === "front" || b.type === "math") for (let i = b.line; i <= b.end; i++) code.add(i);
  const PARTS = /^([ \t]*(?:>[ \t]?)*(?:\[!\w+\][ \t]*)?(?:#{1,6}[ \t]+|(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?)(.*?)([ \t]+\^[A-Za-z0-9-]+)?([ \t]*)$/;
  const parts = idx.filter((i) => !code.has(i)).map((i) => [i, PARTS.exec(lines[i])]).filter(([, p]) => p && p[2] && !/^(-{3,}|\*{3,})$/.test(p[2]));
  if (!parts.length) return null;
  const off = parts.every(([, p]) => /^<mark>[\s\S]*<\/mark>$/.test(p[2]));
  for (const [i, p] of parts) lines[i] = p[1] + (off ? p[2].slice(6, -7) : /^<mark>[\s\S]*<\/mark>$/.test(p[2]) ? p[2] : "<mark>" + p[2] + "</mark>") + (p[3] || "") + p[4];
  return { text: lines.join(doc.eol), start: idx[0], end: idx[idx.length - 1] };
}
