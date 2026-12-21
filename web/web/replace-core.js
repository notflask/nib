// Search and replace across the vault, the web port of src-tauri/src/replace.rs. No DOM, no storage: the worker
// runs the matching (a catastrophic pattern only hangs the worker, which is then stopped), the page applies the
// result to the vault. Tested by scripts/web-replace-test.mjs.
import * as core from "./vault-core.js";

const MAX_SHOWN = 1000, PER_NOTE = 100, MAX_BODY = 32 * 1024 * 1024, BUDGET = 4000;
const WORD = "[\\p{L}\\p{M}\\p{N}_]";

export function revision(body) {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) h = Math.imul(h ^ body.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16) + ":" + body.length;
}

export function compile(o) {
  const pattern = o.regex ? o.query : o.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flags = "gmu" + (o.case ? "" : "i");
  const plain = new RegExp(pattern, flags);   // reported as typed, before any wrapping
  return o.word ? new RegExp(`(?<!${WORD})(?:${pattern})(?!${WORD})`, flags) : plain;
}

/** `$1`, `$12`, `${name}`, `$<name>`, `$&`, `$$`, and in the template `\n`, `\t`, `\\`. Unknown references stay as typed. */
export function expand(template, match) {
  const group = (name) => {
    if (/^\d+$/.test(name)) return Number(name) < match.length ? match[Number(name)] ?? "" : null;
    return match.groups && Object.hasOwn(match.groups, name) ? match.groups[name] ?? "" : null;
  };
  return template.replace(/\\([nt\\])|\$(\$|&|\{[^}]*\}|<[^>]*>|\d\d?)/g, (all, slash, ref) => {
    if (slash) return { n: "\n", t: "\t", "\\": "\\" }[slash];
    if (ref === "$") return "$";
    if (ref === "&") return match[0];
    if (ref[0] === "{" || ref[0] === "<") return group(ref.slice(1, -1)) ?? all;
    const two = group(ref);
    if (two != null) return two;
    const one = ref.length === 2 ? group(ref[0]) : null;
    return one != null ? one + ref[1] : all;
  });
}

const replacementFor = (o, match) => (o.regex ? expand(o.replacement, match) : o.replacement);
function* matchesOf(re, text) {
  re.lastIndex = 0;
  for (const m of text.matchAll(re)) if (m[0]) yield m;
}
const clip = (s, max) => (s.length > max ? s.slice(0, max) + "…" : s);

/** `docs`: [{ id, title, folder, front, body, modified, trashed }] */
export function find(docs, o, now = () => Date.now()) {
  const out = { hits: [], total: 0, truncated: false };
  if (!o.query) return out;
  const re = compile(o);
  const started = now();
  const tag = (o.tag || "").toLowerCase();
  const scope = docs.filter((n) => !n.trashed
    && (!o.folder || n.folder === o.folder || n.folder.startsWith(o.folder + "/"))
    && (!tag || core.tags(n.front).some((t) => t.toLowerCase() === tag)))
    .sort((a, b) => b.modified - a.modified);
  let shown = 0;
  for (const n of scope) {
    if (now() - started > BUDGET) { out.truncated = true; break; }
    const body = n.body, room = Math.min(PER_NOTE, MAX_SHOWN - shown);
    const matches = [];
    let count = 0, line = 0, start = 0, at = 0;
    const seek = (to) => {
      for (let i = body.indexOf("\n", at); i >= 0 && i < to; i = body.indexOf("\n", i + 1)) { line++; start = i + 1; }
      at = to;
      return [line, to - start];
    };
    for (const m of matchesOf(re, body)) {
      if (matches.length < room) {
        const end = m.index + m[0].length;
        const [l, col] = seek(m.index);
        const from = Math.max(start, m.index - 40);
        const [endLine, endCol] = seek(end);
        let stop = end;
        while (stop < body.length && body[stop] !== "\n" && body[stop] !== "\r") stop++;
        matches.push({
          n: count, line: l, col, endLine, endCol,
          pre: (from > start && from < m.index ? "…" : "") + body.slice(from, m.index),
          hit: clip(m[0], 200), post: clip(body.slice(end, stop), 80), rep: clip(replacementFor(o, m), 200),
        });
      }
      count++;
    }
    const titleRanges = [...matchesOf(re, n.title)].map((m) => [m.index, m.index + m[0].length]);
    if (!count && !titleRanges.length) continue;
    shown += matches.length;
    out.total += count;
    out.hits.push({ id: n.id, title: n.title, folder: n.folder, rev: revision(body), count, titleRanges, matches });
  }
  return out;
}

/** The body with every match replaced except the ordinals in `skip`. */
export function replaced(o, re, body, skip = []) {
  const skipped = new Set(skip);
  let out = "", last = 0, count = 0, n = 0;
  for (const m of matchesOf(re, body)) {
    if (skipped.has(n++)) continue;
    out += body.slice(last, m.index) + replacementFor(o, m);
    last = m.index + m[0].length;
    count++;
    if (out.length > MAX_BODY) throw new Error("the note would be too large");
  }
  return { body: out + body.slice(last), count };
}

/** What each item ({ id, rev, skip }) would become. Nothing is written here. */
export function plan(docs, o, items) {
  const re = compile(o);
  const byId = new Map(docs.map((d) => [d.id, d]));
  return items.map(({ id, rev, skip }) => {
    const n = byId.get(id);
    if (!n || n.trashed || revision(n.body) !== rev) return { id, skipped: true };
    try {
      const next = replaced(o, re, n.body, skip);
      return { id, before: n.body, after: next.body, count: next.count };
    } catch (e) { return { id, error: e.message }; }
  });
}

const report = () => ({ replaced: 0, notes: 0, skipped: [], failed: [] });
/** The file under a note is what we think it is (a sync may have replaced it before the next rescan). */
const current = (vault, n, body) => !n.trashed && n.body === body && vault.readText(n.path) === n.revision;

/** Writes a plan. Returns { report, entries } with the entries an undo needs. */
export function apply(vault, changes) {
  const out = report(), entries = [];
  for (const c of changes) {
    const n = vault.notes[c.id];
    if (!n) continue;
    if (c.error) { out.failed.push({ title: n.title, error: c.error }); continue; }
    if (c.skipped || !current(vault, n, c.before)) { out.skipped.push(n.title); continue; }
    if (c.after === c.before) continue;
    try {
      vault.writeBody(c.id, c.after);
      out.replaced += c.count;
      out.notes++;
      entries.push({ id: c.id, before: c.before, after: c.after });
    } catch (e) { out.failed.push({ title: n.title, error: e.message }); }
  }
  return { report: out, entries };
}

/** Puts the old text back. A note edited since is left alone. Returns the report and what can be retried. */
export function undo(vault, entries) {
  const out = report(), rest = [];
  for (const e of entries) {
    const n = vault.notes[e.id];
    if (!n) continue;
    if (!current(vault, n, e.after)) { out.skipped.push(n.title); continue; }
    try { vault.writeBody(e.id, e.before); out.notes++; }
    catch (x) { out.failed.push({ title: n.title, error: x.message }); rest.push(e); }
  }
  return { report: out, rest };
}
