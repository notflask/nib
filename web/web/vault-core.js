// Pure note logic for the web version: a port of the Rust vault (front matter, tags, links, titles, excerpts, tasks, search).
// No DOM, no storage: everything here is testable in Node (see scripts/web-core-test.mjs).

import { pairs, matches } from "./front-core.js";

const enc = new TextEncoder();

/** Rust `str::split_inclusive('\n')`. */
export const splitInclusive = (s) => s.match(/[^\n]*\n|[^\n]+/g) || [];
/** Rust `str::lines()`: split on \n, strip a trailing \r, no empty last element. */
export const lines = (s) => {
  const l = s.split("\n").map((x) => (x.endsWith("\r") ? x.slice(0, -1) : x));
  if (l.length && l[l.length - 1] === "") l.pop();
  return l;
};
const chars = (s) => Array.from(s);

// ───────────────────────────── front matter ─────────────────────────────

const closesFlow = (item) => item.startsWith("]") && (item.slice(1) === "" || item.slice(1).trimStart().startsWith("#"));
const continuesValue = (line) => {
  const item = line.trim();
  return line.startsWith(" ") || line.startsWith("\t") || item === "-" || item.startsWith("- ") || closesFlow(item);
};

export function splitFront(text) {
  const ls = splitInclusive(text);
  if (ls.length && (ls[0] === "---\n" || ls[0] === "---\r\n")) {
    let end = ls[0].length;
    for (let i = 1; i < ls.length; i++) {
      end += ls[i].length;
      if (ls[i] === "---" || ls[i] === "---\n" || ls[i] === "---\r\n") {
        const rest = text.slice(end);
        const body = rest.startsWith("\r\n") ? rest.slice(2) : rest.startsWith("\n") ? rest.slice(1) : rest;
        return [text.slice(0, text.length - body.length), body];
      }
    }
  }
  return ["", text];
}

export function frontGet(front, key) {
  for (const line of lines(front)) {
    const i = line.indexOf(":");
    if (i >= 0 && line.slice(0, i) === key) return line.slice(i + 1).trim();
  }
  return null;
}

/** Sets (or, with `value` null, removes) a top-level key. Returns the new front matter. */
export function frontSet(front, key, value) {
  const newline = front.startsWith("---\r\n") ? "\r\n" : "\n";
  if (front === "" && value != null) front = "---\n---\n\n";
  const ls = splitInclusive(front);
  if (!ls.length) return front;
  let out = ls[0];
  let pending = value;
  let skipping = false;
  for (const line of ls.slice(1)) {
    const item = line.trim();
    if (item === "" || item.startsWith("#")) { out += line; continue; }
    if (skipping && continuesValue(line)) continue;
    const i = line.indexOf(":");
    const own = i >= 0 && line.slice(0, i) === key;
    skipping = own;
    if (own || line.trimEnd() === "---") {
      if (pending != null) { out += `${key}: ${pending}${newline}`; pending = null; }
    }
    if (!own) out += line;
  }
  if (lines(out).every((l) => l === "---" || l.trim() === "")) out = "";
  return out;
}

/** 0 none · 1 active · 2 on hold · 3 completed · 4 dropped */
export function status(front) {
  switch (frontGet(front, "status") ?? "") {
    case "active": return 1;
    case "hold": case "on-hold": return 2;
    case "done": case "completed": return 3;
    case "dropped": return 4;
    default: return 0;
  }
}
export const setStatus = (front, s) => frontSet(front, "status", { 1: "active", 2: "hold", 3: "done", 4: "dropped" }[s] ?? null);
export const pinned = (front) => ["true", "yes"].includes(frontGet(front, "pinned"));

export function tags(front) {
  const ls = lines(front);
  let first = null, at = -1;
  for (let i = 0; i < ls.length; i++) if (ls[i].startsWith("tags:")) { first = ls[i].slice(5); at = i; break; }
  if (first == null) return [];
  const rest = [];
  for (const line of ls.slice(at + 1)) {
    const item = line.trim();
    if (item === "" || item.startsWith("#")) continue;
    if (!continuesValue(line)) break;
    rest.push(item);
  }
  const parts = [first.trim(), ...rest];
  const last = parts[parts.length - 1] ?? "";
  const open = parts.findIndex((p) => p !== "");
  const flow = open >= 0 && parts[open].startsWith("[") && (last.endsWith("]") || closesFlow(last));
  if (flow) parts[open] = parts[open].slice(1);
  const out = [];
  for (const item of parts) {
    let value;
    if (item.startsWith("- ")) value = item.slice(2);
    else if (flow && closesFlow(item)) value = "";
    else if (flow) value = item.endsWith("]") ? item.slice(0, -1) : item;
    else value = item;
    for (const t of value.split(",")) {
      const c = t.trim().replace(/^(["'])([^"'\\]*)\1$/, "$2").trim().replace(/^#+/, "");   // "two words" is the tag two words
      if (c) out.push(c);
    }
  }
  return out;
}

/** Normalised tag list written to the front matter, or null when the tags are invalid. */
export function cleanTags(list) {
  if (list.some((t) => /[\r\n]/.test(t))) return null;
  return list.map((t) => t.trim().replace(/^#+/, "").replaceAll(",", " ").trim()).filter(Boolean);
}
export const setTags = (front, clean) => frontSet(front, "tags", clean.length ? clean.join(", ") : null);

export function serialize(front, body) {
  const gap = front && !front.endsWith("\n") && body ? "\n" : "";
  return front + gap + body;
}

// ───────────────────────────── titles, folders ─────────────────────────────

/** A title that is safe as a file name (same rules as the desktop app). */
export function cleanTitle(raw) {
  let t = chars(raw.trim()).map((c) => ("/\\:*?\"<>|".includes(c) || /\p{Cc}/u.test(c) ? "-" : c)).join("");
  t = t.trim().replace(/^\.+/, "").trim();
  let title = chars(t).slice(0, 120);
  while (enc.encode(title.join("")).length > 224) title.pop();
  return title.join("").trim();
}

/** Windows-safe path component (the web vault syncs with Windows machines). */
export function component(s) {
  if (!s || /[. ]$/.test(s) || /[\p{Cc}<>:"/\\|?*]/u.test(s)) return false;
  const stem = s.split(".")[0].trimEnd().toUpperCase();
  if (["CON", "NUL", "AUX", "PRN", "CONIN$", "CONOUT$"].includes(stem)) return false;
  return !/^(COM|LPT)[0-9¹²³]$/.test(stem);
}

/** Whether `folder` ("A/B", "" = root) is a notebook name we accept. */
export function validFolder(folder, exists = () => false) {
  if (folder === "") return true;
  let path = "";
  for (const part of folder.split("/")) {
    const never = !part || part.startsWith(".") || part.includes("\\") || part.includes("\0") || /\p{Cc}/u.test(part);
    // names Windows rejects (or that are easy to type by accident) are refused for new notebooks but keep working when they exist
    const odd = !component(part) || part.includes(":") || part.endsWith(".") || part.trim() !== part;
    path = path ? `${path}/${part}` : part;
    if (never || (odd && !exists(path))) return false;
  }
  return true;
}

// ───────────────────────────── links ─────────────────────────────

/**
 * Code fences hide their links, except ```nib-table: the cells of a database table link to notes.
 * Feed every line; true when the line holds no links.
 */
function fenceSkipper() {
  let skip = false, table = false;
  return (line) => {
    const t = line.trimStart();
    if (t.startsWith("```")) {
      if (skip || table) skip = table = false;
      else if (/^```+[ \t]*nib-table(\s|$)/i.test(t)) table = true;
      else skip = true;
      return true;
    }
    return skip;
  };
}

/** `Title^block` without the block id, for a link target that ends in one (`^` is also legal in a title). */
export function blockBase(target) {
  const m = /^(.*[^\s^])\s*\^[A-Za-z0-9-]+$/.exec(target) || /^(.*\^.*?)\s*\^[A-Za-z0-9-]+$/.exec(target);
  return m ? m[1] : null;
}

/** Whether a link target means `title` (lowercase). A note carrying the whole target wins over a block id in it. */
export function pointsTo(target, title, isTitle = () => false) {
  target = target.trim();
  return target.toLowerCase() === title || (blockBase(target)?.toLowerCase() === title && !isTitle(target));
}

/** `[[Target]]`, `[[Target|alias]]`, `[[Target#heading]]`, `[[Target^block]]` (returned with its `^block`). Skips fenced code. */
export function wikilinks(body) {
  const out = [], seen = new Set();
  const code = fenceSkipper();
  for (const line of lines(body)) {
    if (code(line)) continue;
    let rest = line;
    for (;;) {
      const a = rest.indexOf("[[");
      if (a < 0) break;
      const after = rest.slice(a + 2);
      const b = after.indexOf("]]");
      if (b < 0) break;
      const target = after.slice(0, b).split(/[|#]/)[0].trim();
      if (target && !seen.has(target.toLowerCase())) { seen.add(target.toLowerCase()); out.push(target); }
      rest = after.slice(b + 2);
    }
  }
  return out;
}

/** Rewrites links to `old` so they point to `neu`. null when nothing changed. */
export function rewriteLinks(body, old, neu, isTitle) {
  let out = "", changed = false;
  const code = fenceSkipper();
  old = old.toLowerCase();
  for (const line of splitInclusive(body)) {
    if (code(line)) { out += line; continue; }
    let rest = line;
    for (;;) {
      const a = rest.indexOf("[[");
      if (a < 0) break;
      out += rest.slice(0, a + 2);
      const after = rest.slice(a + 2);
      const b = after.indexOf("]]");
      if (b < 0) { rest = after; break; }
      const inner = after.slice(0, b);
      const m = inner.search(/[|#]/);
      const [target, tail] = m >= 0 ? [inner.slice(0, m), inner.slice(m)] : [inner, ""];
      if (pointsTo(target, old, isTitle)) {
        const t = target.trim(), block = t.toLowerCase() === old ? "" : target.slice(target.length - target.trimStart().length + blockBase(t).length);
        out += neu + block + tail; changed = true;
      } else out += inner;
      out += "]]";
      rest = after.slice(b + 2);
    }
    out += rest;
  }
  return changed ? out : null;
}

/** The line of `body` that links to `title`, with some context before it (for backlink previews). */
export function snippet(body, title) {
  const target = title.toLowerCase();
  const code = fenceSkipper();
  for (const line of lines(body)) {
    if (code(line)) continue;
    let from = 0;
    for (;;) {
      const i = line.indexOf("[[", from);
      if (i < 0) break;
      const name = line.slice(i + 2).split(/[|#\]]/)[0].trim().toLowerCase();
      if (name === target || blockBase(name) === target) {
        const before = chars(line.slice(0, i));
        const start = Math.max(0, before.length - 40);
        return chars(line).slice(start).slice(0, 140).join("");
      }
      from = i + 2;
    }
  }
  return "";
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordy = (c) => /[\p{L}\p{N}]/u.test(c);

/** How often other notes mention `title` outside links and code (unlinked mentions). */
export function mentions(notes, id) {
  const title = notes[id].title;
  const cs = chars(title);
  const re = new RegExp((wordy(cs[0]) ? "\\b" : "") + escapeRe(title) + (wordy(cs[cs.length - 1]) ? "\\b" : ""), "giu");
  const probe = new RegExp(re.source, "iu");   // most notes never mention the title: skip them without splitting into lines
  const count = (body) => {
    if (!probe.test(body)) return 0;
    let fenced = false, total = 0;
    for (const line of lines(body)) {
      if (line.trimStart().startsWith("```")) { fenced = !fenced; continue; }
      if (fenced) continue;
      let rest = line;
      for (;;) {
        const a = rest.indexOf("[[");
        if (a < 0) break;
        const after = rest.slice(a + 2);
        const b = after.indexOf("]]");
        if (b < 0) break;
        total += (rest.slice(0, a).match(re) || []).length;
        rest = after.slice(b + 2);
      }
      total += (rest.match(re) || []).length;
    }
    return total;
  };
  return notes.reduce((n, x, i) => (i === id || x.trashed ? n : n + count(x.body)), 0);
}

// ───────────────────────────── excerpt, tasks ─────────────────────────────

export function excerpt(body) {
  let data = false; // drawings, handwriting and database tables are data, not text
  for (const line of lines(body)) {
    if (data) { if (/^\s*```+\s*$/.test(line)) data = false; continue; }
    if (/^\s*```+\s*(nib-draw|nib-table)\s*$/.test(line)) { data = true; continue; }
    if (line.trimStart().startsWith("#")) continue;
    let t = line.trim().replace(/^[#>\-* ]+/, "").trim();
    t = t.replace(/^\[ \]/, "").replace(/^\[x\]/, "").trim();
    t = t.replace(/^\[![A-Za-z]+\][+-]*/, "").trim();   // a callout marker is not text, its title is
    if (!t || t.startsWith("```") || /^(\[toc\]|:::.*|\+\+\+)$/i.test(t)) continue;
    return chars(t).filter((c) => !"`*_".includes(c)).slice(0, 160).join("");
  }
  return "";
}

export function tasks(body) {
  let done = 0, total = 0, fence = null;
  for (const line of lines(body)) {
    const indent = line.length - line.replace(/^ +/, "").length;
    let t = line.trimStart();
    const run = (c) => { let n = 0; while (t[n] === c) n++; return n; };
    if (fence) {
      if (indent < 4 && run(fence.c) >= fence.n && t.replace(new RegExp(`^${escapeRe(fence.c)}+`), "").trim() === "") fence = null;
      continue;
    }
    if (indent < 4) {
      for (const c of ["`", "~"]) if (run(c) >= 3) fence = { c, n: run(c) };
      if (fence) continue;
    }
    if (indent >= 4) continue;
    while (t.startsWith(">")) t = t.slice(1).trimStart();
    let rest;
    if (/^[-*+]/.test(t)) rest = t.slice(1);
    else {
      const m = /^(\d+)([.)])/.exec(t);
      if (!m || m[1].length > 9) continue;
      rest = t.slice(m[0].length);
    }
    if (!rest.startsWith(" ")) continue;
    rest = rest.trimStart();
    const boxed = rest.slice(0, 3), after = rest[3];
    if (after === undefined || !/\s/.test(after)) continue;
    if (boxed === "[ ]") total++;
    else if (boxed === "[x]" || boxed === "[X]") { total++; done++; }
  }
  return [done, total];
}

/** Fields of a note in the "Templates" notebook (name, category, description). */
export function templateFields(folder, front) {
  if (folder !== "Templates") return null;
  const out = {};
  for (const line of lines(front)) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i);
    if (!["name", "category", "description"].includes(key)) continue;
    let v = line.slice(i + 1).trim();
    for (const q of ['"', "'"]) if (v.length >= 2 && v.startsWith(q) && v.endsWith(q)) { v = v.slice(1, -1); break; }
    if (v) out[key] = v;
  }
  return out;
}

/** Removes agent instruction blocks from a template body. */
export const templateBody = (body) =>
  body.replace(/^[ \t]*```agent-instructions[ \t]*\r?\n[\s\S]*?^[ \t]*```[ \t]*\r?(?:\n|$)|<!--[ \t]*agent:[\s\S]*?-->/gm, "");

// ───────────────────────────── search ─────────────────────────────

const STATUS_NAMES = ["no status", "active", "on hold", "completed", "dropped"];

export function parseQuery(q) {
  const tokens = [];
  let word = "", quoted = false;
  for (const c of q.trim()) {
    if (c === '"') {
      if (!quoted && (word === "" || word === "-")) word += "any:";
      quoted = !quoted;
    } else if (/\s/.test(c) && !quoted) {
      if (word) { tokens.push(word); word = ""; }
    } else word += c;
  }
  tokens.push(word);
  const out = [];
  for (const raw of tokens) {
    const lower = raw.toLowerCase();
    const negative = lower.startsWith("-");
    const s = negative ? lower.slice(1) : lower;
    let field, value;
    if (s.startsWith("#")) { field = "tag"; value = s.slice(1); }
    else {
      const f = ["book", "tag", "status", "title", "body", "modified", "any"].find((k) => s.startsWith(k + ":"));
      if (f) { field = f; value = s.slice(f.length + 1); } else { field = "any"; value = s; }
    }
    if (value) out.push({ field, value, negative });
  }
  return out;
}

// What search needs of a note, lowercased once and kept until the note changes: search runs on every keystroke.
const folded = new WeakMap();
function fold(n) {
  let c = folded.get(n);
  if (c?.body !== n.body || c.front !== n.front || c.title !== n.title || c.folder !== n.folder) {
    folded.set(n, (c = {
      body: n.body, front: n.front, title: n.title, folder: n.folder,
      lbody: n.body.toLowerCase(), ltitle: n.title.toLowerCase(), book: n.folder.toLowerCase(),
      status: status(n.front), tags: tags(n.front).map((t) => t.toLowerCase()),
    }));
  }
  return c;
}

/** Ranges are UTF-16 offsets (what the editor and the result list use). */
function ranges(hay, lower, needle) {
  // case-insensitive find of the first occurrence; lowercase may change the length, so search in the original
  const i = lower.indexOf(needle);
  if (i < 0) return null;
  if (hay.length === lower.length) return [i, i + needle.length];
  const re = new RegExp(escapeRe(needle), "iu");
  const m = re.exec(hay);
  return m ? [m.index, m.index + m[0].length] : [i, i + needle.length];
}

function evaluate(id, n, terms) {
  const h = { id, title: [], body: [], excerpt: null, score: 0 };
  const c = fold(n);
  const { book, status: st, tags: ts, ltitle, lbody } = c;
  for (const t of terms) {
    const v = t.value;
    let weight = 1, found;
    if (t.field === "book") found = book === v || book.startsWith(v + "/");
    else if (t.field === "status") found = STATUS_NAMES[st] === v || (st === 0 && v === "none") || (st === 2 && (v === "hold" || v === "on-hold")) || (st === 3 && v === "done") || String(parseInt(v, 10)) === String(st) && /^-?\d+$/.test(v);
    else if (t.field === "tag") found = ts.includes(v);
    else if (t.field === "modified") found = /^\d+d?$/.test(v) && Date.now() - n.modified <= parseInt(v, 10) * 86400000; // changed in the last N days
    else if (t.field === "any" && v.indexOf(":") > 0 && matches((c.props ??= pairs(n.front)), v)) { found = true; weight = 3; }
    else {
      const title = t.field !== "body" ? ranges(n.title, ltitle, v) : null;
      const body = t.field !== "title" ? ranges(n.body, lbody, v) : null;
      weight = title ? 9 : t.field === "any" && ts.some((x) => x.includes(v)) ? 3 : 1;
      if (!t.negative) {
        if (title) h.title.push(title);
        if (body) h.body.push(body);
      }
      found = weight > 1 || !!body;
    }
    if (found === t.negative) return null;
    if (found) h.score += weight;
  }
  if (h.body.length) {
    const [i, last] = h.body.reduce((a, b) => (b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? b : a));
    const start = Math.max(0, i - 36);
    const end = Math.min(n.body.length, Math.max(i + 200, last));
    h.excerpt = n.body.slice(start, end);
    h.body = h.body.filter((r) => r[1] <= end).map((r) => [r[0] - start, r[1] - start]);
  }
  return h;
}

export function search(notes, q) {
  const terms = parseQuery(q);
  const hits = [];
  notes.forEach((n, i) => { const h = evaluate(i, n, terms); if (h) hits.push(h); });
  hits.sort((a, b) => b.score - a.score || notes[b.id].modified - notes[a.id].modified);
  return hits.map(({ score, ...h }) => h);
}

// ───────────────────────────── hashing ─────────────────────────────

/** MD5 of bytes as lowercase hex (Google Drive reports md5Checksum, the sync engine compares against it). */
export function md5(data) {
  const bytes = typeof data === "string" ? enc.encode(data) : data;
  const K = new Int32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const len = bytes.length, padded = new Uint8Array(((len + 8) >> 6 << 6) + 64);
  padded.set(bytes);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, (len << 3) >>> 0, true);
  dv.setUint32(padded.length - 4, Math.floor(len / 536870912), true);
  let a0 = 0x67452301 | 0, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476 | 0;
  const M = new Int32Array(16);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) | 0;
      A = D; D = C; C = B;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const out = new Uint8Array(16), o = new DataView(out.buffer);
  o.setInt32(0, a0, true); o.setInt32(4, b0, true); o.setInt32(8, c0, true); o.setInt32(12, d0, true);
  return Array.from(out, (b) => b.toString(16).padStart(2, "0")).join("");
}
