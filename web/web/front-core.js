// Front matter as typed properties, without rewriting what it does not touch. A port of src-tauri/src/front.rs: both
// run the same cases (scripts/fixtures/front-matter.json). This is deliberately not a YAML library: it cuts the block
// into top-level entries, understands scalars and flat lists, and leaves everything else (nested maps, block scalars,
// anchors, tags, multi-line strings) read-only. A change replaces the lines of one entry and nothing else.
// If a line cannot be placed at all, the whole block is read-only (`ok: false`).

const splitInclusive = (s) => s.match(/[^\n]*\n|[^\n]+/g) || [];
const bare = (line) => line.replace(/\r?\n$/, "");
const trim = (s) => s.replace(/^[ \t]+|[ \t]+$/g, "");
const free = (line) => { const t = trim(bare(line)); return t === "" || t.startsWith("#"); };
const continues = (c) => c.startsWith(" ") || c.startsWith("\t") || c === "-" || c.startsWith("- ") || c.startsWith("]") || c.startsWith("}");
const INDICATOR = "-?:,[]{}#&*!|>'\"%@`";

const NUMBER = /^[-+]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][-+]?[0-9]+)?$/;
const DATE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const control = (s) => /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s);

/** Index of the character that closes the quoted string or bracket opening `s`, or -1. */
function closing(s) {
  let depth = 0, quote = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (quote === '"' && c === "\\") i++;
      else if (c === quote) {
        if (quote === "'" && s[i + 1] === "'") i++;
        else { quote = ""; if (!depth) return i; }
      }
    } else if ((c === '"' || c === "'") && (i === 0 || " \t\n[{,:".includes(s[i - 1]))) quote = c;
    else if (c === "[" || c === "{") depth++;
    else if ((c === "]" || c === "}") && --depth <= 0) return i;
  }
  return -1;
}
const opens = (s) => s !== "" && "\"'[{".includes(s[0]);

/** The text after the colon -> { gap, value, comment }, or null when something else follows the value. */
function splitValue(rest) {
  const gap = /^[ \t]*/.exec(rest)[0], s = rest.slice(gap.length);
  if (s === "" || s.startsWith("#")) return { gap: "", value: "", comment: rest.trim() ? rest : "" };
  let end;
  if (opens(s)) {
    end = closing(s) + 1;
    if (!end || !/^([ \t]*|[ \t]+#.*)$/.test(s.slice(end))) return null;
  } else {
    const hash = /[ \t]+#/.exec(s);
    end = trim(hash ? s.slice(0, hash.index) : s).length;
  }
  const comment = s.slice(end);
  return { gap, value: s.slice(0, end), comment: comment.trim() ? comment : "" };
}

/** One scalar token -> [type, decoded string], or null when it is something Nib does not edit. */
export function scalar(token) {
  if (token === "") return ["empty", ""];
  let text;
  if (token[0] === '"') {
    if (closing(token) !== token.length - 1 || token.length < 2) return null;
    let bad = false;
    text = token.slice(1, -1).replace(/\\(.)/g, (m, c) => {
      const d = { "\\": "\\", '"': '"', "/": "/", n: "\n", t: "\t" }[c];
      if (d === undefined) bad = true;
      return d ?? m;
    });
    if (bad) return null;
  } else if (token[0] === "'") {
    const inner = token.slice(1, -1);
    if (token.length < 2 || !token.endsWith("'") || inner.replaceAll("''", "").includes("'")) return null;
    text = inner.replaceAll("''", "'");
  } else {
    if ("[]{}#&*!|>%@`,".includes(token[0]) || /^[-?:]([ \t]|$)/.test(token) || /:([ \t]|$)/.test(token)) return null;
    if (["~", "null", "Null", "NULL"].includes(token)) return ["empty", ""];
    if (["true", "True", "TRUE"].includes(token)) return ["bool", "true"];
    if (["false", "False", "FALSE"].includes(token)) return ["bool", "false"];
    if (NUMBER.test(token)) return ["number", token];
    return [DATE.test(token) ? "date" : "text", token];
  }
  return [DATE.test(text) ? "date" : "text", text];
}

/** `[a, "b, c"]` -> the item tokens, or null. */
function flowItems(value) {
  const inner = value.slice(1, -1);
  const out = [];
  let start = 0;
  for (let i = 0; i <= inner.length; i++) {
    const c = inner[i];
    if ((c === '"' || c === "'") && trim(inner.slice(start, i)) === "") {
      const end = closing(inner.slice(i));
      if (end < 0) return null;
      i += end;
    } else if (c === "[" || c === "{") return null;
    else if (c === "," || c === undefined) {
      const token = trim(inner.slice(start, i));
      if (token === "") { if (c !== undefined) return null; }
      else if (!scalar(token)) return null;
      else out.push(token);
      start = i + 1;
    }
  }
  return out;
}

function keyOf(c) {
  if (c[0] === '"' || c[0] === "'") {
    const end = closing(c);
    const m = end > 0 && /^[ \t]*:(?=[ \t]|$)/.exec(c.slice(end + 1));
    return m ? { key: c.slice(1, end), colon: end + 1 + m[0].length, quoted: true } : null;
  }
  if (INDICATOR.includes(c[0]) && !/^[-?:][^ \t]/.test(c)) return null;
  const m = /:(?=[ \t]|$)/.exec(c);
  if (!m || /[ \t]#/.test(c.slice(0, m.index))) return null;
  return { key: trim(c.slice(0, m.index)), colon: m.index + 1, quoted: false };
}

/** Whether every quote and bracket opened in this entry is closed inside it. */
function balanced(rest, more) {
  const inline = rest.replace(/^[ \t]+/, "");
  if (opens(inline)) return closing([inline, ...more].join("\n")) >= 0;
  const starts = inline === "" || inline.startsWith("#");
  return more.every((line, i) => {
    let t = trim(line);
    if (t.startsWith("- ")) t = trim(t.slice(2));
    else if (!(starts && i === 0)) return true;
    return !opens(t) || closing([t, ...more.slice(i + 1)].join("\n")) >= 0;
  });
}

/** `front` -> { ok, lines, close, entries: [{ key, from, to, type, value, readonly, … }] }. */
function scan(front) {
  const lines = splitInclusive(front);
  const bad = { ok: false, lines, close: -1, entries: [] };
  if (!front) return { ok: true, lines, close: -1, entries: [] };
  if (lines[0] !== "---\n" && lines[0] !== "---\r\n") return bad;
  if (/\r(?!\n)/.test(front)) return bad;   // a lone CR is a line break to YAML but not to us
  const close = lines.findIndex((l, i) => i > 0 && bare(l) === "---");
  if (close < 0 || lines.slice(close + 1).some((l) => trim(bare(l)) !== "")) return bad;
  const entries = [];
  for (let i = 1; i < close;) {
    if (free(lines[i])) { i++; continue; }
    const c = bare(lines[i]);
    const head = !continues(c) && keyOf(c);
    if (!head) return bad;
    let to = i;
    for (let j = i + 1; j < close; j++) {
      if (free(lines[j])) continue;
      if (!continues(bare(lines[j]))) break;
      to = j;
    }
    const rest = c.slice(head.colon);
    const more = lines.slice(i + 1, to + 1).map(bare);
    if (!balanced(rest, more)) return bad;
    entries.push(read({ ...head, from: i, to, rest }, more));
    i = to + 1;
  }
  const count = new Map();
  for (const e of entries) count.set(e.key, (count.get(e.key) || 0) + 1);
  for (const e of entries) if (e.quoted || count.get(e.key) > 1) e.readonly = true;
  return { ok: true, lines, close, entries };
}

/** Fills in type and value of an entry; `more` are its continuation lines. */
function read(e, more) {
  const complex = () => Object.assign(e, { type: "complex", value: [trim(e.rest), ...more].join("\n").replace(/^\n/, ""), readonly: true });
  const parts = splitValue(e.rest);
  if (!parts) return complex();
  Object.assign(e, { gap: parts.gap, token: parts.value, comment: parts.comment, readonly: false });
  if (more.length) {
    if (parts.value !== "") return complex();
    const items = [];
    let indent = null;
    for (const line of more) {
      const m = /^([ \t]*)- (.*)$/.exec(line);
      if (!m || (indent !== null && m[1] !== indent)) return complex();
      indent = m[1];
      const v = splitValue(m[2]);
      // an item with a comment would lose it on a rewrite
      if (!v || v.comment || v.value === "" || !scalar(v.value) || v.value[0] === "[" || v.value[0] === "{") return complex();
      items.push(v.value);
    }
    return Object.assign(e, { type: "list", style: "block", indent, items, value: items.map((t) => scalar(t)[1]) });
  }
  if (parts.value[0] === "[") {
    const items = flowItems(parts.value);
    if (!items) return complex();
    return Object.assign(e, { type: "list", style: "flow", items, value: items.map((t) => scalar(t)[1]) });
  }
  const s = scalar(parts.value);
  return s ? Object.assign(e, { type: s[0], value: s[1] }) : complex();
}

/** { ok, fields: [{ key, type, value, readonly }] } — `value` is a string, or a list of strings for "list". */
export function parse(front) {
  const d = scan(front);
  return { ok: d.ok, fields: d.entries.map(({ key, type, value, readonly }) => ({ key, type, value, readonly })) };
}

export const keyOk = (key) => key !== "" && key === key.trim() && !control(key) && !/:([ \t]|$)|[ \t]#/.test(key)
  && !(INDICATOR.includes(key[0]) && !/^[-?:][^ \t]/.test(key)) && key.length <= 100;

const quoteDouble = (s) => (control(s.replace(/[\n\t]/g, "")) ? null
  : '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\t", "\\t") + '"');

/** The token for `v` of `type`, keeping the quoting `old` used. null when it cannot be written as that type. */
function emit(type, v, old = "", flow = false) {
  const quote = old[0] === '"' || old[0] === "'" ? old[0] : "";
  const sq = () => "'" + v.replaceAll("'", "''") + "'";
  if (type !== "text") {
    const s = scalar(v);
    if (!s || s[0] !== type || s[1] !== v || control(v)) return null;
    // a quoted number or boolean would read back as text
    return type === "date" && quote ? (quote === "'" ? sq() : quoteDouble(v)) : v;
  }
  if (quote === "'" && !control(v)) return sq();
  if (quote === '"') return quoteDouble(v);
  const s = v === v.trim() && !control(v) && !/[ \t]#/.test(v) && !(flow && /[,[\]{}]/.test(v)) && !/^(yes|no|on|off|y|n)$/i.test(v) && scalar(v);
  return s && s[1] === v && (s[0] === "text" || s[0] === "date") && v[0] !== '"' && v[0] !== "'" ? v : quoteDouble(v);
}

/** Tokens for a list; items that stay keep the spelling they had. */
function listTokens(values, old, flow) {
  const pool = [...old];
  return values.map((v) => {
    const at = pool.findIndex((t) => scalar(t)[1] === v && !(flow && t[0] !== '"' && t[0] !== "'" && /[,[\]{}]/.test(t)));
    return at >= 0 ? pool.splice(at, 1)[0] : emit("text", v, "", flow);
  });
}

const same = (a, b) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]) : a === b);

function dropEntry(d, e) {
  const out = d.lines.filter((_, i) => i < e.from || i > e.to);
  return out.every((l) => bare(l) === "---" || trim(bare(l)) === "") ? "" : out.join("");
}

/**
 * The front matter with `key` set to { type: "text"|"number"|"date"|"bool"|"list", value } or removed (null).
 * Returns null when it must not be changed: unreadable block, read-only or duplicate key, a value that does not fit.
 */
export function set(front, key, next) {
  const d = scan(front);
  if (!d.ok) return null;
  const found = d.entries.filter((e) => e.key === key);
  if (found.length > 1 || found[0]?.readonly) return null;
  const e = found[0];
  if (next == null) return e ? dropEntry(d, e) : front;
  if (e && e.type === next.type && same(e.value, next.value)) return front;
  if (!e && !keyOk(key)) return null;
  const nl = front.startsWith("---\r\n") ? "\r\n" : "\n";
  const head = e ? bare(d.lines[e.from]).slice(0, e.colon) : key + ":";
  const gap = e?.gap || " ", comment = e?.comment || "";
  let text;
  if (next.type === "list") {
    const block = e?.style === "block";
    const tokens = listTokens(next.value, e?.items || [], !block);
    if (tokens.includes(null)) return null;
    if (block && tokens.length) text = d.lines[e.from] + tokens.map((t) => e.indent + "- " + t + nl).join("");
    else text = head + (block ? " " : gap) + "[" + tokens.join(", ") + "]" + comment + nl;
  } else {
    const token = emit(next.type, next.value, e?.token || "");
    if (token == null) return null;
    text = head + gap + token + comment + nl;
  }
  if (!e && !front) return "---" + nl + text + "---" + nl + nl;
  const lines = [...d.lines];
  if (e) lines.splice(e.from, e.to - e.from + 1, text);
  else lines.splice(d.close, 0, text);
  return lines.join("");
}

/** Renames a key in place; the value is not touched. null when not possible. */
export function rename(front, key, to) {
  const d = scan(front);
  const found = d.entries.filter((e) => e.key === key);
  if (!d.ok || found.length !== 1 || found[0].quoted || !keyOk(to) || d.entries.some((e) => e.key === to)) return null;
  const e = found[0], lines = [...d.lines];
  lines[e.from] = to + lines[e.from].slice(key.length);
  return lines.join("");
}

/** Applies `change(string) -> string|null` to every editable text value (links to renamed notes). */
export function mapValues(front, change) {
  let out = front;
  for (const f of parse(front).fields) {
    if (f.readonly || (f.type !== "text" && f.type !== "list")) continue;
    let touched = false;
    const one = (v) => { const r = change(v); if (r != null) touched = true; return r ?? v; };
    const value = f.type === "list" ? f.value.map(one) : one(f.value);
    if (touched) out = set(out, f.key, { type: f.type, value }) ?? out;
  }
  return out;
}

/** [key, value] pairs for search, lowercase; a list gives one pair per item, a link gives its target. */
export function pairs(front) {
  if (!front) return [];
  const out = [];
  for (const f of parse(front).fields) {
    if (f.type === "complex" || f.type === "empty") continue;
    for (const v of [].concat(f.value)) out.push([f.key.toLowerCase(), v.replace(/^\[\[([^\]|]*)(\|[^\]]*)?\]\]$/, "$1").toLowerCase()]);
  }
  return out;
}

/** Whether a property matches the search term `key:value`. Dates also match by prefix (`due:2026-01`). */
export const matches = (list, term) => {
  const at = term.indexOf(":");
  if (at < 1 || at === term.length - 1) return false;
  const key = term.slice(0, at), want = term.slice(at + 1);
  return list.some(([k, v]) => k === key && (v === want || (/^[0-9]{4}(-[0-9]{2})?$/.test(want) && v.startsWith(want + "-"))));
};
