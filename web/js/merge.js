// Line and word diff, three-way merge of notes, and the naming of conflict copies. Pure: tested by scripts/merge-test.mjs.

const MAX_D = 3000; // beyond this many edits the middle counts as fully replaced

/** Matched index pairs [i, j] (a longest common subsequence, Myers). */
export function matches(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const out = [];
  for (let i = 0; i < head; i++) out.push([i, i]);
  const n = a.length - head - tail, m = b.length - head - tail;
  if (n > 0 && m > 0) for (const [x, y] of myers(a, b, head, n, m)) out.push([x + head, y + head]);
  for (let i = tail; i > 0; i--) out.push([a.length - i, b.length - i]);
  return out;
}

function myers(a, b, off, n, m) {
  const max = Math.min(n + m, MAX_D);
  const v = new Int32Array(2 * max + 3), zero = max + 1;
  const trace = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(zero - d, zero + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[zero + k - 1] < v[zero + k + 1]) ? v[zero + k + 1] : v[zero + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[off + x] === b[off + y]) { x++; y++; }
      v[zero + k] = x;
      if (x >= n && y >= m) return backtrack(trace, d, n, m);
    }
  }
  return [];
}

function backtrack(trace, d, x, y) {
  const out = [];
  for (; d > 0; d--) {
    const v = trace[d], at = (k) => v[k + d], k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const pk = down ? k + 1 : k - 1;
    const px = at(pk), py = px - pk;
    const sx = down ? px : px + 1;
    while (x > sx) out.push([--x, --y]);
    x = px; y = py;
  }
  while (x > 0 && y > 0) out.push([--x, --y]);
  return out.reverse();
}

const splitLines = (s) => (s ? s.match(/[^\n]*\n|[^\n]+/g) : []);
const bare = (l) => l.replace(/\r?\n$/, "");

/** Cuts off a leading front matter block: [front, body], `front + body === text`. */
export function splitFront(text) {
  const m = /^---\r?\n(?:[\s\S]*?\r?\n)??---(?:\r?\n(?:\r?\n)?|$)/.exec(text);
  return m ? [m[0], text.slice(m[0].length)] : ["", text];
}

/** Top-level keys of a front matter block, each with its continuation lines. */
function properties(front) {
  const out = new Map();
  let key = null;
  for (const line of splitLines(front).slice(1)) {
    const l = bare(line);
    if (l === "---") break;
    const m = /^([^\s#-][^:]*):/.exec(l);
    if (m) { key = m[1]; out.set(key, l); }
    else if (l.trim()) {
      if (key === null) key = "";
      out.set(key, out.has(key) ? out.get(key) + "\n" + l : l);
    }
  }
  return out;
}

/** The front matter as per-key decisions. `base` is a Map or null. */
function mergeFront(ours, theirs, base) {
  const a = properties(ours), b = properties(theirs);
  const out = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const o = a.get(key) ?? "", t = b.get(key) ?? "";
    const z = base ? base.get(key) ?? "" : null;
    const p = { key, ours: o, theirs: t, type: "same", pick: "ours" };
    if (o === t) { /* same */ }
    else if (z !== null && o === z) Object.assign(p, { type: "auto", pick: "theirs" });
    else if (z !== null && t === z) p.type = "auto";
    else if (z === null && !t) p.type = "auto";
    else if (z === null && !o) Object.assign(p, { type: "auto", pick: "theirs" });
    else Object.assign(p, { type: "conflict", pick: null });
    out.push(p);
  }
  return out;
}

/** Body hunks. With a base: diff3; without: every difference is a conflict. */
function mergeBody(ours, theirs, base) {
  const o = splitLines(ours), t = splitLines(theirs);
  const ok = o.map(bare), tk = t.map(bare);
  const out = [];
  const same = (line) => {
    const last = out[out.length - 1];
    if (last?.type === "same") last.ours.push(line);
    else out.push({ type: "same", ours: [line] });
  };
  const region = (os, ts, bs) => {
    if (!os.length && !ts.length) return;
    const eq = (x, y) => x.length === y.length && x.every((l, i) => bare(l) === bare(y[i]));
    const h = { type: "conflict", ours: os, theirs: ts, base: bs, pick: null };
    if (eq(os, ts)) return os.forEach(same);
    if (bs && eq(os, bs)) Object.assign(h, { type: "auto", pick: "theirs" });
    else if (bs && eq(ts, bs)) Object.assign(h, { type: "auto", pick: "ours" });
    out.push(h);
  };
  if (base == null) {
    let i = 0, j = 0;
    for (const [x, y] of [...matches(ok, tk), [o.length, t.length]]) {
      region(o.slice(i, x), t.slice(j, y), null);
      if (x < o.length) same(o[x]);
      i = x + 1; j = y + 1;
    }
    return out;
  }
  const z = splitLines(base), zk = z.map(bare);
  const mo = new Map(matches(zk, ok)), mt = new Map(matches(zk, tk));
  let i = 0, j = 0, k = 0;
  for (let b = 0; b <= z.length; b++) {
    const end = b === z.length;
    if (!end && !(mo.has(b) && mt.has(b))) continue;
    const x = end ? o.length : mo.get(b), y = end ? t.length : mt.get(b);
    region(o.slice(j, x), t.slice(k, y), z.slice(i, b));
    if (!end) same(o[x]);
    i = b + 1; j = x + 1; k = y + 1;
  }
  return out;
}

/**
 * Merges two versions of a note file. `base` is the common ancestor when known.
 * `bodyOnly`: theirs and base are bare bodies (the editor's recovery copy), so ours keeps its properties.
 */
export function mergeNote({ ours, theirs, base = null, bodyOnly = false }) {
  const [of_, ob] = splitFront(ours);
  const [tf, tb] = bodyOnly ? [of_, splitFront(theirs)[1]] : splitFront(theirs);
  const [zf, zb] = base == null ? [null, null] : bodyOnly ? [of_, base] : splitFront(base);
  return {
    front: mergeFront(of_, tf, zf == null ? null : properties(zf)),
    fronts: [of_, tf],
    body: mergeBody(ob, tb, zb),
    hasBase: base != null,
    eol: ours.includes("\r\n") ? "\r\n" : "\n",
  };
}

/** Every hunk and property that differs, in the order shown. */
export const hunks = (m) => [...m.front, ...m.body].filter((h) => h.type !== "same");
export const unresolved = (m) => hunks(m).filter((h) => !h.pick).length;
export function pickAll(m, pick) { for (const h of hunks(m)) h.pick = pick; }

/** The merged file. Unresolved places show the current version. */
export function compose(m) {
  const join = (pieces) => pieces.reduce((s, p) => s + (s && !s.endsWith("\n") ? m.eol : "") + p, "");
  const body = join(m.body.flatMap((h) => {
    if (h.type === "same") return h.ours;
    if (h.pick === "theirs") return h.theirs;
    if (h.pick === "both") return [join(h.ours), join(h.theirs)].filter(Boolean);
    return h.ours;
  }));
  let front;
  const chosen = m.front.map((p) => (p.pick === "theirs" ? p.theirs : p.ours));
  // untouched properties keep the original block byte for byte (comments, spacing)
  if (m.front.every((p, i) => chosen[i] === p.ours)) front = m.fronts[0];
  else if (m.front.every((p, i) => chosen[i] === p.theirs)) front = m.fronts[1];
  else {
    // "both" cannot repeat a key: the current value stands, the other stays in the Trash copy
    const lines = chosen.filter(Boolean).join("\n").split("\n").filter(Boolean);
    front = lines.length ? ["---", ...lines, "---", "", ""].join(m.eol) : "";
  }
  if (front && body && !front.endsWith("\n")) front += m.eol;
  return front + body;
}

const TOKEN = /[\p{L}\p{N}_]+|\s+|[^]/gu;

/** Word-level highlights for one hunk: two lists of [text, changed]. */
export function words(ours, theirs) {
  const a = ours.match(TOKEN) || [], b = theirs.match(TOKEN) || [];
  const pairs = matches(a, b);
  const mark = (tokens, hit) => {
    const out = [];
    tokens.forEach((t, i) => {
      const changed = !hit.has(i);
      const last = out[out.length - 1];
      if (last && last[1] === changed) last[0] += t;
      else out.push([t, changed]);
    });
    return out;
  };
  return [mark(a, new Set(pairs.map((p) => p[0]))), mark(b, new Set(pairs.map((p) => p[1])))];
}

// ───────────────────────────── conflict copies ─────────────────────────────

const SYNC = /^(.*) \(Drive conflict (\d{4}-\d\d-\d\d \d{4})(?: \d+)?\)$/;
const EDIT = /^(.*) \(conflict\)(?: \d+)?$/;

/** What a title says about being a conflict copy, or null. */
export function parseConflictTitle(title) {
  let m = SYNC.exec(title);
  if (m) return { original: m[1], kind: "sync", stamp: m[2] };
  m = EDIT.exec(title);
  return m ? { original: m[1], kind: "edit", stamp: "" } : null;
}

export const notePath = (n) => (n.folder ? `${n.folder}/${n.title}.md` : `${n.title}.md`);

/** Conflict copies among the notes, each with the note it came from (null when that one is gone). */
export function findConflicts(notes) {
  const live = notes.filter((n) => !n.trashed);
  const byPath = new Map(live.map((n) => [notePath(n), n]));
  const out = [];
  for (const copy of live) {
    const p = parseConflictTitle(copy.title);
    if (!p) continue;
    let original = byPath.get(notePath({ folder: copy.folder, title: p.original })) || null;
    // the editor's recovery shortens long titles
    if (!original && p.kind === "edit" && p.original.length >= 90) original = live.find((n) => n !== copy && n.folder === copy.folder && n.title.startsWith(p.original) && !parseConflictTitle(n.title)) || null;
    // "(conflict)" without a sibling is just a title somebody chose
    if (!original && p.kind === "edit") continue;
    out.push({ copy, original, kind: p.kind, stamp: p.stamp, title: original?.title ?? p.original, folder: copy.folder });
  }
  return out;
}
