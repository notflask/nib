// Annotations without a DOM: the sidecar record, merging two copies of it, finding its passage again, and the
// text transforms for preview and export. Runs under node (scripts/annot-test.mjs). The Rust twin of the merge and
// the anchor search is src-tauri/src/annot.rs; docs/annotations.md describes the format.

export const DIR = ".nib/annotations/";
export const ID_RE = /^[a-z0-9-]{4,64}$/;
export const COLORS = 5;           // indexes into the tag hues (--tag-0 … --tag-4)
export const AMBER = 2;
export const MAX_QUOTE = 5000, MAX_TEXT = 10000, CONTEXT = 32;

const enc36 = (n) => n.toString(36);
export function newId(prefix = "a") {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return prefix + enc36(Date.now()) + "-" + Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}
/** A stamp later than the one it replaces, even when this device's clock is behind the one that wrote it. */
export const stamp = (previous = 0, now = Date.now()) => Math.max(now, (Number(previous) || 0) + 1);
export const notePath = (meta) => (meta ? `${meta.folder ? meta.folder + "/" : ""}${meta.title}.md` : "");

const str = (v) => (typeof v === "string" ? v : "");
const num = (v) => (Number.isFinite(v) ? v : 0);

/** A record from disk -> a record that is safe to draw, or null. The input is not changed: what is on disk stays. */
export function view(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || typeof raw.id !== "string" || !ID_RE.test(raw.id)) return null;
  if (typeof raw.note !== "string" || typeof raw.quote !== "string") return null;
  const replies = (Array.isArray(raw.replies) ? raw.replies : []).filter((r) => r && typeof r === "object" && typeof r.id === "string").slice(0, 500)
    .map((r) => ({ id: r.id, author: str(r.author).slice(0, 80), agent: r.agent === true, text: str(r.text).slice(0, MAX_TEXT), created: num(r.created), edited: num(r.edited), deleted: r.deleted === true }));
  return {
    id: raw.id, note: raw.note, quote: raw.quote.slice(0, MAX_QUOTE), orig: str(raw.orig).slice(0, MAX_QUOTE) || raw.quote.slice(0, MAX_QUOTE),
    prefix: str(raw.prefix).slice(-CONTEXT * 2), suffix: str(raw.suffix).slice(0, CONTEXT * 2), pos: Math.max(0, num(raw.pos)),
    color: Number.isInteger(raw.color) && raw.color >= 0 && raw.color < COLORS ? raw.color : AMBER,
    comment: str(raw.comment).slice(0, MAX_TEXT), author: str(raw.author).slice(0, 80), agent: raw.agent === true,
    created: num(raw.created), edited: num(raw.edited), resolved: raw.resolved === true, deleted: raw.deleted === true,
    shelved: raw.shelved === true, noteAt: num(raw.noteAt), anchorAt: num(raw.anchorAt), resolvedAt: num(raw.resolvedAt),
    deletedAt: num(raw.deletedAt), shelvedAt: num(raw.shelvedAt), replies: replies.filter((r) => !r.deleted),
  };
}

// ── merge ────────────────────────────────────────────────
// Fields travel in groups, each with the time it was last set: the later one wins, whichever side it is on.
const GROUPS = [
  ["noteAt", ["note"]],
  ["anchorAt", ["quote", "prefix", "suffix", "pos", "orig"]],
  ["edited", ["color", "comment"]],
  ["resolvedAt", ["resolved"]],
  ["deletedAt", ["deleted"]],
  ["shelvedAt", ["shelved"]],
];

/** JSON with sorted keys: the same record is the same bytes on every device. */
export function canon(v) {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v ?? null);
}
export const serialize = (item) => canon(item) + "\n";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function replyList(a, b) {
  const byId = new Map(), loose = [];
  for (const r of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (!isObj(r) || typeof r.id !== "string") { if (!loose.some((x) => canon(x) === canon(r))) loose.push(r); continue; }
    const have = byId.get(r.id);
    if (!have || num(r.edited) > num(have.edited) || (num(r.edited) === num(have.edited) && canon(r) > canon(have))) byId.set(r.id, r);
  }
  const list = [...byId.values()].sort((x, y) => num(x.created) - num(y.created) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return list.concat(loose);
}

/** Two copies of one annotation -> one that keeps every reply and the latest change of everything else. */
export function merge(a, b) {
  const [lo, hi] = canon(a) <= canon(b) ? [a, b] : [b, a];
  const out = { ...lo, ...hi };     // unknown fields (a newer version) survive
  for (const [at, fields] of GROUPS) {
    const ta = num(lo[at]), tb = num(hi[at]);
    const pick = (x) => canon(fields.map((f) => x[f] ?? null));
    const win = ta > tb || (ta === tb && pick(lo) > pick(hi)) ? lo : hi;
    for (const f of fields) { if (win[f] !== undefined) out[f] = win[f]; else delete out[f]; }
    if (win[at] !== undefined) out[at] = win[at];
  }
  if (lo.replies || hi.replies) out.replies = replyList(lo.replies, hi.replies);
  return out;
}

/** `.nib/annotations/<id>.json`: the paths sync treats as records. */
export const isPath = (rel) => rel.startsWith(DIR) && rel.endsWith(".json") && ID_RE.test(rel.slice(DIR.length, -5));
const record = (bytes) => { try { const v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); return isObj(v) ? v : null; } catch { return null; } };
/** For sync: both sides of a record changed. null when one of them is not a record (then both files are kept). */
export function mergeBytes(a, b) {
  const x = record(a), y = record(b);
  return x && y ? new TextEncoder().encode(serialize(merge(x, y))) : null;
}

// ── anchors ──────────────────────────────────────────────
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;
/** A cut that never splits a surrogate pair. */
const cut = (s, i) => (i > 0 && i < s.length && isLow(s.charCodeAt(i)) ? i - 1 : i);

export function makeAnchor(text, from, to) {
  from = cut(text, Math.max(0, from)); to = cut(text, Math.min(text.length, to));
  return { quote: text.slice(from, to), prefix: text.slice(cut(text, Math.max(0, from - CONTEXT)), from), suffix: text.slice(to, cut(text, Math.min(text.length, to + CONTEXT))), pos: from };
}

/** A selection without the white space around it, or null when nothing is left. */
export function trimRange(text, from, to) {
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  return to > from && to - from <= MAX_QUOTE ? { from, to } : null;
}

const commonEnd = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
const commonStart = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };
function positions(text, q, max = 2000, from = 0) {
  const out = [];
  for (let i = text.indexOf(q, from); i >= 0 && out.length < max; i = text.indexOf(q, i + 1)) out.push(i);
  return out;
}
/** Dice coefficient over character pairs: 1 = same text. */
export function similarity(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const pairs = new Map();
  for (let i = 0; i < a.length - 1; i++) { const p = a.slice(i, i + 2); pairs.set(p, (pairs.get(p) || 0) + 1); }
  let hit = 0;
  for (let i = 0; i < b.length - 1; i++) { const p = b.slice(i, i + 2), n = pairs.get(p); if (n) { hit++; pairs.set(p, n - 1); } }
  return (2 * hit) / (a.length + b.length - 2);
}

function exact(text, q, a) {
  if (!q) return null;
  const prefix = str(a.prefix), suffix = str(a.suffix), pos = num(a.pos);
  // a short passage is only itself where its surroundings are: otherwise "the" would jump to any other "the"
  const need = q.length >= 24 ? 0 : Math.min(prefix.length + suffix.length, q.length >= 8 ? 3 : 8);
  let best = null;
  for (const i of positions(text, q)) {
    const score = commonEnd(text.slice(Math.max(0, i - prefix.length), i), prefix) + commonStart(text.slice(i + q.length, i + q.length + suffix.length), suffix);
    if (score < need) continue;
    if (!best || score > best.score || (score === best.score && Math.abs(i - pos) < Math.abs(best.from - pos))) best = { from: i, to: i + q.length, score };
  }
  return best && { from: best.from, to: best.to };
}

/** The passage was edited: find what now stands between its old surroundings (or between its two ends). */
function fuzzy(text, a) {
  const q = str(a.quote), before = str(a.prefix).slice(-24), after = str(a.suffix).slice(0, 24), pos = num(a.pos);
  let best = null;
  const offer = (from, to, min) => {
    const mid = text.slice(from, to);
    if (!mid.trim()) return;
    const sim = similarity(mid, q);
    if (sim >= min && (!best || sim > best.sim || (sim === best.sim && Math.abs(from - pos) < Math.abs(best.from - pos)))) best = { from, to, sim };
  };
  const room = q.length * 2 + 80;
  if (before.length >= 8 || after.length >= 8) {
    const starts = before.length >= 8 ? positions(text, before, 50).map((p) => p + before.length) : !before ? [0] : [];
    for (const s of starts) {
      if (after.length >= 8) for (const e of positions(text.slice(0, s + room + after.length), after, 20, s)) offer(s, e, 0.5);
      else if (!after) offer(s, text.length, 0.5);
    }
  }
  if (!best && q.length >= 40) {
    for (const s of positions(text, q.slice(0, 16), 50)) {
      const e = text.indexOf(q.slice(-16), s + 1);
      if (e >= 0 && e + 16 - s <= room) offer(s, e + 16, 0.6);
    }
  }
  return best && { from: best.from, to: best.to };
}

/** Where the annotation's passage is in `text`, or null: it is then "detached". */
export function resolve(text, a) {
  const orig = str(a.orig);
  return exact(text, a.quote, a) || (orig && orig !== a.quote ? exact(text, orig, a) : null) || fuzzy(text, a);
}

/** Whether a changed passage is still a fair description of what was annotated (not the stub left by deleting it). */
export const keepsAnchor = (quote, orig) => quote.trim().length >= Math.min(3, orig.length) && quote.length >= orig.length * 0.3;

// ── which annotations belong to a note ───────────────────
/** The live annotations of the note at `path`, in the order of their passages; detached ones (at: null) last. */
export function forNote(items, path, text) {
  const out = [];
  for (const raw of items) {
    const a = view(raw);
    if (!a || a.deleted || a.note !== path) continue;
    const at = resolve(text, a);
    if (a.shelved && !at) continue;     // left behind by a note that went to the Trash; this is another one
    out.push({ ...a, at });
  }
  return out.sort((a, b) => (a.at ? a.at.from : Infinity) - (b.at ? b.at.from : Infinity) || a.created - b.created);
}

/**
 * A note renamed or moved by another program: annotations whose note is gone, and whose passage stands here with
 * enough of its surroundings, belong to this note. `live` is the set of paths that exist.
 */
export function orphansFor(items, live, path, text) {
  return items.map(view).filter((a) => {
    if (!a || a.deleted || a.note === path || live.has(a.note)) return false;
    const at = exact(text, a.quote, a);
    if (!at) return false;
    const have = commonEnd(text.slice(Math.max(0, at.from - a.prefix.length), at.from), a.prefix) + commonStart(text.slice(at.to, at.to + a.suffix.length), a.suffix);
    return a.quote.length >= 40 || have >= Math.min(24, a.prefix.length + a.suffix.length);
  });
}

// ── Markdown <-> the words the preview shows ─────────────
/** Appends the characters of `s` without white space, remembering where each came from. */
function push(out, s, base) {
  for (let i = 0; i < s.length; i++) if (!/\s/.test(s[i])) { out.text += s[i]; out.map.push(base + i); }
}
const LINE_MARK = /^[ \t]*(?:(?:>[ \t]*)+(?:\[![a-z]+\][+-]?)?)?[ \t]*(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/i;
// what stands for itself in the source but not on screen
const INLINE = /!\[[^\]\n]*\]\([^)\n]*\)|!\[\[[^\]\n]*\]\]|\[\[(?:[^\]|\n]*\|)?([^\]\n]*)\]\]|\[([^\]\n]*)\]\([^)\n]*\)|\[\^[^\]\n]+\]|<!--[\s\S]*?-->|<\/?[a-z][^<>\n]*>|\\([\\`*_{}[\]()#+\-.!~=$>|])|\*+|~~|==|`+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])|\|/giu;

/** Source Markdown -> { text, map }: the words of the rendered note without white space; map[i] is the source offset. */
export function plainMap(src) {
  const out = { text: "", map: [] };
  let base = 0, fence = null;
  for (const line of src.split("\n")) {
    const f = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (f && (!fence || (f[1][0] === fence[0] && f[1].length >= fence.length))) fence = fence ? null : f[1];
    else if (fence) push(out, line, base);
    else if (!/^[ \t]*(?:\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-*:?[ \t]*)*|={3,})$/.test(line)) {
      const start = LINE_MARK.exec(line)[0].length;
      const rest = line.slice(start).replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/, "");
      let last = 0;
      for (const m of rest.matchAll(INLINE)) {
        push(out, rest.slice(last, m.index), base + start + last);
        const inner = m[1] ?? m[2] ?? m[3];
        if (inner) push(out, inner, base + start + m.index + m[0].indexOf(inner, m[1] != null && m[0].includes("|") ? m[0].indexOf("|") : 0));
        last = m.index + m[0].length;
      }
      push(out, rest.slice(last), base + start + last);
    }
    base += line.length + 1;
  }
  return out;
}

/** The best occurrence of `needle` in `hay` given the characters expected around it and a position hint. */
export function findIn(hay, needle, before = "", after = "", hint = 0) {
  if (!needle) return -1;
  let best = -1, bestScore = -1;
  for (const i of positions(hay, needle)) {
    const score = commonEnd(hay.slice(Math.max(0, i - before.length), i), before) + commonStart(hay.slice(i + needle.length, i + needle.length + after.length), after);
    if (score > bestScore || (score === bestScore && Math.abs(i - hint) < Math.abs(best - hint))) { best = i; bestScore = score; }
  }
  return best;
}
export const squash = (s) => s.replace(/\s+/g, "");

/** A passage selected in the preview (given as shown text) -> its range in the source, or null. */
export function sourceRange(src, selected, before = "", hint = 0) {
  const p = plainMap(src), q = squash(selected);
  const i = findIn(p.text, q, squash(before).slice(-24), "", hint);
  return i < 0 ? null : { from: p.map[i], to: p.map[i + q.length - 1] + 1 };
}

// ── margin layout ────────────────────────────────────────
/** cards: [{ id, top, height }] wanted positions -> Map id -> y with no overlap; `active` sits exactly at its line. */
export function stack(cards, active = null, gap = 8) {
  const list = [...cards].sort((a, b) => a.top - b.top);
  const y = new Map();
  const k = list.findIndex((c) => c.id === active);
  let bottom = -Infinity;
  for (let i = Math.max(0, k); i < list.length; i++) {
    const at = i === k ? list[i].top : Math.max(list[i].top, bottom + gap);
    y.set(list[i].id, at);
    bottom = at + list[i].height;
  }
  let above = k >= 0 ? list[k].top : 0;
  for (let i = k - 1; i >= 0; i--) {
    const at = Math.min(list[i].top, above - gap - list[i].height);
    y.set(list[i].id, at);
    above = at;
  }
  return y;
}

// ── export ───────────────────────────────────────────────
/** Untrusted words inside Markdown: everything that could mean something is escaped, one line. */
export const mdEscape = (s) => String(s).replace(/\s+/g, " ").trim().replace(/[\\`*_{}[\]()<>#+\-.!|~=$^&:@]/g, "\\$&");

const PAIRS = ["**", "__", "~~", "==", "`", "$"];
/** Grows [a,b) inside one line until it does not cut a marker pair or a link in half. */
function whole(line, a, b) {
  for (let again = 0; again < 4; again++) {
    for (const m of line.matchAll(/!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|<[^<>\n]*>/g)) {
      const end = m.index + m[0].length;
      if (m.index < a && a < end) a = m.index;
      if (m.index < b && b < end) b = end;
    }
    for (const mark of PAIRS) {
      if ((line.slice(a, b).split(mark).length - 1) % 2 === 0) continue;
      const next = line.indexOf(mark, b), prev = line.lastIndexOf(mark, a - 1);
      if (next >= 0 && (line.slice(0, a).split(mark).length - 1) % 2 === 1) b = next + mark.length;
      else if (prev >= 0) a = prev;
      else if (next >= 0) b = next + mark.length;
    }
  }
  return [a, b];
}

/**
 * The note with its open annotations written into the text, for PDF and HTML export only.
 * `list` comes from forNote(); `label(a)` names the author. Highlights become <mark>, comments numbered footnotes.
 * The note's own text is what every other export gets: annotations are never in it.
 */
export function annotate(body, list, { highlights = false, comments = false, tags = ["<nib-annot>", "</nib-annot>"], label = (a) => a.author } = {}) {
  const lines = body.split("\n");
  const starts = [];
  for (let i = 0, at = 0; i < lines.length; i++) { starts.push(at); at += lines[i].length + 1; }
  const code = lines.map(() => -1);   // line -> last line of its fenced or $$ block
  for (let i = 0; i < lines.length; i++) {
    const f = /^[ \t]*(`{3,}|~{3,}|\$\$[ \t]*$)/.exec(lines[i]);
    if (!f) continue;
    let j = i + 1;
    while (j < lines.length && !lines[j].trim().startsWith(f[1].trim())) j++;
    for (let k = i; k <= Math.min(j, lines.length - 1); k++) code[k] = Math.min(j, lines.length - 1);
    i = j;
  }
  const marks = lines.map(() => []), refs = lines.map(() => []), after = lines.map(() => []), defs = [];
  let n = 0;
  for (const a of list) {
    if (!a.at || a.resolved) continue;
    const last = (() => { let i = starts.length - 1; while (starts[i] > a.at.to - 1) i--; return i; })();
    let end = null;
    for (let i = 0; i <= last; i++) {
      if (starts[i] + lines[i].length <= a.at.from || code[i] >= 0) continue;
      const lead = LINE_MARK.exec(lines[i])[0].length;
      let x = Math.max(lead, a.at.from - starts[i]), y = Math.min(lines[i].length, a.at.to - starts[i]);
      const id = /[ \t]+\^[A-Za-z0-9-]+[ \t]*$/.exec(lines[i]);
      if (id) y = Math.min(y, id.index);
      if (y <= x || lines[i].trim().startsWith("|")) { if (y > x) end = { i, at: lines[i].lastIndexOf("|", lines[i].length - 2) }; continue; }
      [x, y] = whole(lines[i], x, y);
      if (highlights) marks[i].push([x, y]);
      end = { i, at: y };
    }
    const words = [a.comment, ...a.replies.map((r) => "↳ " + label(r) + ": " + r.text)];
    if (!comments || !words.some((w) => w.trim())) continue;
    const key = `nib-c${++n}`;
    defs.push(`[^${key}]: **${mdEscape(label(a))}:** ${words.filter((w) => w.trim()).map(mdEscape).join(" ")}`);
    if (end) refs[end.i].push([end.at, `[^${key}]`]);
    else after[code[last] >= 0 ? code[last] : last].push(`[^${key}]`);
  }
  const out = lines.map((line, i) => {
    // overlapping highlights become one: tags must nest
    const spans = [];
    for (const [a, b] of marks[i].sort((p, q) => p[0] - q[0])) {
      const prev = spans[spans.length - 1];
      if (prev && a <= prev[1]) prev[1] = Math.max(prev[1], b); else spans.push([a, b]);
    }
    const inserts = [...spans.flatMap(([a, b]) => [[a, tags[0], 2], [b, tags[1], 0]]), ...refs[i].map(([at, s]) => [at, s, 1])]
      .sort((p, q) => q[0] - p[0] || q[2] - p[2]);
    for (const [at, s] of inserts) line = line.slice(0, at) + s + line.slice(at);
    return after[i].length ? line + "\n\n" + after[i].join(" ") : line;
  }).join("\n");
  return defs.length ? out.replace(/\n*$/, "\n\n") + defs.join("\n") + "\n" : out;
}
