// Pure editing operations behind the Vim operators: surround, comments, reflow, numbers and dates,
// substitute preview and jump labels. No editor imports, so node can test them.
import { emphasisPairs, fenceAt, fences, linksIn } from "./markdown.js";

// ── Surround ──────────────────────────────────────────────
const BRACKETS = { "(": "()", ")": "()", b: "()", "[": "[]", "]": "[]", r: "[]", "{": "{}", "}": "{}", B: "{}", "<": "<>", ">": "<>" };
export const SURROUND_CHARS = [...Object.keys(BRACKETS), '"', "'", "`", "*", "_", "~", "$", "w", "l"];

/** What `ys` / `S` puts around text for a typed character: [open, close]. An opening bracket adds spaces. */
export function surroundPair(ch) {
  if (ch === "w") return ["[[", "]]"];
  if (ch === "l") return ["[", "]()"];
  const b = BRACKETS[ch];
  if (b) return "([{<".includes(ch) ? [b[0] + " ", " " + b[1]] : [b[0], b[1]];
  return [ch, ch];
}

/** The delimiters around offset `pos` for `ch`: { open: [a, b], close: [c, d] }, or null. */
export function findSurround(text, pos, ch) {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  let lineEnd = text.indexOf("\n", pos);
  if (lineEnd < 0) lineEnd = text.length;
  const line = text.slice(lineStart, lineEnd), col = pos - lineStart;
  const span = (a, b, n, m = n) => ({ open: [lineStart + a, lineStart + a + n], close: [lineStart + b - m, lineStart + b] });
  if (ch === "w" || ch === "l") {
    const l = linksIn(line).find((x) => col < x.to && (ch === "w") === (x.kind === "wiki"));
    if (!l) return null;
    if (ch === "w") return span(l.from, l.to, l.inner[0] - l.from, 2);
    const head = line.slice(l.from, l.to).indexOf("](");
    return head < 0 ? null : span(l.from, l.to, 1, l.to - l.from - head);
  }
  const b = BRACKETS[ch];
  if (b) {
    const [o, c] = b;
    let open = -1;
    for (let i = text[pos] === c ? pos - 1 : pos, depth = 0; i >= 0; i--) {
      if (text[i] === c) depth++;
      else if (text[i] === o) { if (!depth) { open = i; break; } depth--; }
    }
    if (open < 0) { const at = line.indexOf(o, col); if (at < 0) return null; open = lineStart + at; }
    for (let i = open + 1, depth = 0; i < text.length; i++) {
      if (text[i] === o) depth++;
      else if (text[i] === c) {
        if (depth) { depth--; continue; }
        const pad = "([{<".includes(ch) && ch !== "b";
        const a = pad && text[open + 1] === " " ? 2 : 1, z = pad && text[i - 1] === " " && i - 1 > open + 1 ? 2 : 1;
        return { open: [open, open + a], close: [i + 1 - z, i + 1] };
      }
    }
    return null;
  }
  if (ch === "*" || ch === "_" || ch === "~") {
    const all = emphasisPairs(line, ch);
    const p = all.filter((x) => col >= x.from && col < x.to).sort((a, z) => (a.to - a.from) - (z.to - z.from))[0] || all.find((x) => x.from > col);
    return p ? span(p.from, p.to, p.n) : null;
  }
  const at = [];
  for (let i = 0; i < line.length; i++) { if (line[i] === "\\") i++; else if (line[i] === ch) at.push(i); }
  for (let k = 0; k + 1 < at.length; k += 2) if (col <= at[k + 1]) return span(at[k], at[k + 1] + 1, 1);
  return null;
}

/** Changes that delete (`to` undefined) or replace the surrounding delimiters. */
export function changeSurround(text, pos, from, to) {
  const s = findSurround(text, pos, from);
  if (!s) return null;
  const [open, close] = to === undefined ? ["", ""] : surroundPair(to);
  return [{ from: s.open[0], to: s.open[1], insert: open }, { from: s.close[0], to: s.close[1], insert: close }];
}

/** Changes that wrap [from, to). Linewise ranges are wrapped inside the line's Markdown prefix. */
export function addSurround(text, from, to, ch, linewise) {
  const [open, close] = surroundPair(ch);
  if (linewise) {
    const body = text.slice(from, to).replace(/\n$/, "");
    const lead = /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+|>\s*)?/.exec(body)[0];
    from += lead.length;
    to = from + body.slice(lead.length).trimEnd().length;
  } else to = from + text.slice(from, to).trimEnd().length;
  return [{ from, to: from, insert: open }, { from: to, to, insert: close }];
}

// ── Comments ──────────────────────────────────────────────
const TOKENS = [
  [/^(js|jsx|ts|tsx|javascript|typescript|rust|rs|go|c|h|cpp|c\+\+|cs|csharp|java|kotlin|kt|swift|dart|scala|php|typst|typ|proto|zig|groovy|jsonc|json5)$/, ["//", ""]],
  [/^(py|python|sh|bash|zsh|fish|shell|ruby|rb|yaml|yml|toml|r|perl|pl|makefile|make|dockerfile|docker|conf|nix|powershell|ps1|elixir|ex|julia|cmake|gitignore)$/, ["#", ""]],
  [/^(sql|lua|haskell|hs|elm|ada)$/, ["--", ""]],
  [/^(css|scss|less)$/, ["/*", "*/"]],
  [/^(lisp|clojure|clj|scheme|elisp|asm|ini)$/, [";;", ""]],
  [/^(tex|latex|matlab|erlang|math)$/, ["%", ""]],
  [/^(vim|viml)$/, ['"', ""]],
];
const MARKUP = ["<!--", "-->"];

/** Comment tokens for a line: by the fence's language inside code, `%` in a formula block, else an HTML comment. */
export function commentTokens(doc, line, fenced = fences(doc)) {
  const f = fenceAt(fenced, line);
  if (f && line > f.start && (line < f.end || !f.closed)) return TOKENS.find(([re]) => re.test(f.lang))?.[1] || (/^(html|xml|svg|md|markdown|vue|svelte)$/.test(f.lang) ? MARKUP : ["//", ""]);
  let open = false;
  for (let i = 0; i < line; i++) if (!fenceAt(fenced, i) && /^\s*\$\$\s*$/.test(doc.get(i))) open = !open;
  return open && !/^\s*\$\$/.test(doc.get(line)) ? ["%", ""] : MARKUP;
}

/** New text for lines a..b: uncomment when all of them are commented, else comment. Blank and fence lines stay. */
export function toggleComment(doc, a, b) {
  const fenced = fences(doc);
  const rows = [];
  for (let i = a; i <= b; i++) {
    const text = doc.get(i);
    const skip = !text.trim() || /^\s*(`{3,}|~{3,}|\$\$\s*$)/.test(text);
    rows.push({ text, skip, tokens: skip ? null : commentTokens(doc, i, fenced) });
  }
  const has = (r) => { const t = r.text.trim(); return t.startsWith(r.tokens[0]) && t.endsWith(r.tokens[1]); };
  const off = rows.every((r) => r.skip || has(r)) && rows.some((r) => !r.skip);
  const indent = Math.min(...rows.filter((r) => !r.skip).map((r) => /^\s*/.exec(r.text)[0].length), Infinity);
  return rows.map((r) => {
    if (r.skip) return r.text;
    const [open, close] = r.tokens;
    if (!off) return r.text.slice(0, indent) + open + " " + r.text.slice(indent) + (close ? " " + close : "");
    const lead = /^\s*/.exec(r.text)[0];
    let body = r.text.slice(lead.length + open.length).replace(/^ /, "");
    if (close) body = body.trimEnd().slice(0, -close.length).replace(/ $/, "");
    return lead + body;
  }).join("\n");
}

// ── Reflow (gq) ───────────────────────────────────────────
const PREFIX = /^(\s*(?:>\s*)*)((?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;
const KEEP = /^\s*(#{1,6}(\s|$)|\||(?:[-*_]\s*){3,}$|<|\$\$|!\[|\[[^\]]*\]:\s)|^ {4,}[^\s\-*+>\d]/;
/** Markdown-aware reflow of whole lines: keeps headings, tables, code, hard breaks; hangs list text. */
export function reflow(src, width = 80) {
  const out = [];
  let para = null, fence = null;
  const flush = () => {
    if (!para) return;
    const words = para.words.join(" ").match(/\[\[[^\]]*\]\]\S*|\$[^$\n]+\$\S*|`[^`]*`\S*|\S+/g) || [];
    let line = para.first, empty = true;
    for (const w of words) {
      // a wrapped word must not start a list, heading or quote
      if (!empty && [...line + " " + w].length > width && !/^([-*+>]|#{1,6}|\d+[.)])$/.test(w)) { out.push(line); line = para.rest; empty = true; }
      line += (empty ? "" : " ") + w;
      empty = false;
    }
    out.push(line.replace(/\s+$/, "") + para.tail);
    para = null;
  };
  for (const s of src.split("\n")) {
    const f = /^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(s);
    if (fence || f) { flush(); out.push(s); if (f) fence = fence ? (f[1][0] === fence[0] ? null : fence) : f[1]; continue; }
    const m = PREFIX.exec(s), quote = m[1], marker = m[2] || "", body = s.slice(m[0].length);
    if (!body.trim() || KEEP.test(s.slice(quote.length)) || KEEP.test(s)) { flush(); out.push(s); continue; }
    const depth = (quote.match(/>/g) || []).length;
    if (para && (marker || depth !== para.depth)) flush();
    if (!para) para = { first: m[0], rest: quote + " ".repeat(marker.length), depth, words: [], tail: "" };
    para.words.push(body.trim());
    const hard = /( {2,}|\\)$/.exec(s);
    if (hard) { para.tail = hard[1] === "\\" ? "" : "  "; flush(); }
  }
  flush();
  return out.join("\n");
}

// ── Numbers and dates (Ctrl-a / Ctrl-x) ───────────────────
const pad = (v, n) => String(v).padStart(n, "0");
/** The edit for adding `delta` at or after column `col`: { from, to, insert, cursor }, or null. */
export function increment(line, col, delta) {
  const re = /(?<!\d)(\d{4})-(\d\d)-(\d\d)(?!\d)|(?<![\d.])(\d\d?)\.(\d\d?)\.(\d{4})(?!\d)|(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])|0[xX][0-9a-fA-F]+|\d+/g;
  for (const m of line.matchAll(re)) {
    const end = m.index + m[0].length;
    if (end <= col) continue;
    const at = Math.max(0, col - m.index);
    const done = (insert, from = m.index) => ({ from, to: end, insert, cursor: from + insert.length - 1 });
    if (m[1] || m[4]) {
      const iso = !!m[1];
      let [y, mo, d] = iso ? [+m[1], +m[2], +m[3]] : [+m[6], +m[5], +m[4]];
      const part = iso ? (at < 5 ? "y" : at < 8 ? "m" : "d") : (at <= m[4].length ? "d" : at <= m[4].length + m[5].length + 1 ? "m" : "y");
      if (part === "d") d += delta; else if (part === "m") mo += delta; else y += delta;
      if (part !== "d") d = Math.min(d, new Date(Date.UTC(y, mo, 0)).getUTCDate());   // 31 Jan + 1 month = 28/29 Feb
      const t = new Date(Date.UTC(y, mo - 1, d));
      const [Y, M, D] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
      const insert = iso ? `${pad(Y, 4)}-${pad(M, 2)}-${pad(D, 2)}` : `${pad(D, m[4].length)}.${pad(M, m[5].length)}.${pad(Y, 4)}`;
      return { ...done(insert), cursor: m.index + Math.min(at, insert.length - 1) };
    }
    if (m[7]) {
      const hours = at <= m[7].length;
      const total = (+m[7] * 60 + +m[8] + delta * (hours ? 60 : 1) + 1440 * 100000) % 1440;
      const insert = `${pad(Math.floor(total / 60), m[7].length)}:${pad(total % 60, 2)}`;
      return { ...done(insert), cursor: m.index + Math.min(at, insert.length - 1) };
    }
    if (/^0x/i.test(m[0])) {
      const v = BigInt(m[0]) + BigInt(delta);
      return done(m[0].slice(0, 2) + (v < 0n ? 0n : v).toString(16).padStart(m[0].length - 2, "0"));
    }
    const neg = line[m.index - 1] === "-" && !/[\w.]/.test(line[m.index - 2] || "");
    const from = neg ? m.index - 1 : m.index;
    const v = BigInt((neg ? "-" : "") + m[0]) + BigInt(delta);
    const width = m[0].length > 1 && m[0][0] === "0" ? m[0].length : 0;
    return done((v < 0n ? "-" : "") + String(v < 0n ? -v : v).padStart(width, "0"), from);
  }
  return null;
}

// ── Substitute preview ────────────────────────────────────
const splitOn = (s, sep) => {
  const out = [""];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) { out[out.length - 1] += s[i] + s[i + 1]; i++; }
    else if (s[i] === sep) out.push("");
    else out[out.length - 1] += s[i];
  }
  return out;
};
/** `[range]s/pat/rep/flags` -> { range, query, replace } (replace null until the second slash), or null. */
export function parseSubstitute(input) {
  const m = /^\s*:?\s*(%|'<,'>|(?:\d+|\.|\$)(?:\s*,\s*(?:\d+|\.|\$))?)?\s*s(?:u(?:b(?:s(?:t(?:i(?:t(?:u(?:t(?:e)?)?)?)?)?)?)?)?)?(?=[^\w\s\\"|])(.)(.*)$/.exec(input);
  if (!m) return null;
  const [pat, rep, flags = ""] = splitOn(m[3], m[2]);
  if (!pat) return null;
  try {
    // the same rules as the Vim plugin in its default (pcre) mode: smart case, `i` flag, `$1` groups, `&` for the match
    const source = new RegExp(pat).source;
    const query = new RegExp(source, "gm" + (flags.includes("i") || !/[A-Z]/.test(source) ? "i" : ""));
    const esc = { "\\/": "/", "\\\\": "\\", "\\n": "\n", "\\r": "\r", "\\t": "\t", "\\&": "&" };
    const replace = rep === undefined ? null : rep.replace(/([^\\])&/g, "$1$$&").replace(/\\[\/\\nrt&]/g, (x) => esc[x]);
    return { range: m[1] || "", query, replace, global: flags.includes("g") };
  } catch { return null; }
}
/** Replacements the command would make: [{ line, from, to, insert }]. `ctx` = { cursor, visual: [a, b] }. */
export function previewSubstitute(doc, sub, ctx, limit = 200) {
  const num = (s) => (s === "." ? ctx.cursor : s === "$" ? doc.n - 1 : Number(s) - 1);
  let a = ctx.cursor, b = ctx.cursor;
  if (sub.range === "%") [a, b] = [0, doc.n - 1];
  else if (sub.range === "'<,'>") [a, b] = ctx.visual || [a, b];
  else if (sub.range) { const [x, y] = sub.range.split(",").map((s) => num(s.trim())); a = x; b = y ?? x; }
  const out = [];
  for (let line = Math.max(0, a); line <= Math.min(doc.n - 1, b) && out.length < limit; line++) {
    const text = doc.get(line);
    const re = new RegExp(sub.query.source, sub.query.flags);
    for (let m; (m = re.exec(text)) && out.length < limit;) {
      const insert = sub.replace === null ? null : m[0].replace(new RegExp(sub.query.source, sub.query.flags.replace("g", "")), sub.replace);
      out.push({ line, from: m.index, to: m.index + m[0].length, insert });
      if (!sub.global) break;
      if (!m[0].length) re.lastIndex++;
    }
  }
  return out;
}

// ── Jump labels ───────────────────────────────────────────
export const LABELS = "sfnjklhodweimbuyvrgtaqpcxz";
/** Places where the two characters occur in [from, to), nearest to `head` first, each with a label key. */
export function jumpTargets(text, head, pair, offset = 0) {
  const fold = pair === pair.toLowerCase();
  const hay = fold ? text.toLowerCase() : text;
  const found = [];
  for (let i = hay.indexOf(pair); i >= 0; i = hay.indexOf(pair, i + 1)) if (i + offset !== head) found.push(i + offset);
  found.sort((a, b) => Math.abs(a - head) - Math.abs(b - head));
  return found.slice(0, LABELS.length).map((pos, i) => ({ pos, label: LABELS[i] }));
}

// ── Jump list (Ctrl-o / Ctrl-i, across notes) ─────────────
export function createJumpList(max = 100) {
  const list = [];
  let at = 0;   // list[at] is where Ctrl-i would go; at === list.length means "at the newest position"
  const same = (a, b) => a && b && a.note === b.note && a.line === b.line;
  return {
    push(entry) {
      list.splice(at);
      const i = list.findIndex((x) => same(x, entry));
      if (i >= 0) list.splice(i, 1);
      list.push(entry);
      if (list.length > max) list.shift();
      at = list.length;
    },
    /** `here` is stored on the first step back so Ctrl-i can return to it. */
    back(here) {
      if (!at) return null;
      if (at === list.length && !same(list[at - 1], here)) list.push(here);
      else if (at === list.length) { if (at === 1) return null; at--; }
      at--;
      return list[at];
    },
    forward() {
      if (at + 1 >= list.length) return null;
      return list[++at];
    },
    get size() { return list.length; },
  };
}
