// Typst math from a note is checked before the compiler sees it: a formula must not be able to run code (the compiler
// downloads and runs @preview packages). In math, code starts with `#`; `$` would end the formula; `std.` and `image(`
// reach the standard library. Only a few uses of # pass: a length (#h(1em)), a symbol (#sym.arrow), plain styling
// (#text(red)[x]), and what the user's own definitions (settings) provide, with plain values as arguments. Pure string work, no DOM.

const MAX_LENGTH = 20000, MAX_DEPTH = 20;
const NAME = /[\p{ID_Start}_][\p{ID_Continue}_-]*/uy;
const SPACE = /\s*/y;
const NUMBER = /-?\d+(?:\.\d+)?(?:%|pt|mm|cm|in|em|fr|deg|rad)?/y;
const STRING = /"[^"\\#$]*"/y;
const WORDS = new Set("true false none auto black gray silver white navy blue aqua teal eastern purple fuchsia maroon red orange yellow olive green lime left right center top bottom horizon".split(" "));
// never callable from a note, even if the definitions reuse the name
const NEVER = new Set("std eval read image plugin csv json yaml toml xml cbor".split(" "));

// Typst's own functions that only style their content; like the user's, they get plain values only
const STYLE = new Set("text box strong emph underline overline strike highlight smallcaps sub super upper lower".split(" "));

const at = (re, s, i) => { re.lastIndex = i; return re.exec(s)?.[0] ?? null; };
const skip = (s, i) => i + at(SPACE, s, i).length;

let lastPreamble = null, lastNames = new Set();
/** Names the definitions introduce: `#let name`, and `#import …: a, b as c`. */
export function preambleNames(preamble = "") {
  if (preamble === lastPreamble) return lastNames;
  const src = preamble.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, " ");
  const names = new Set();
  for (const m of src.matchAll(/^\s*#let\s+([\p{ID_Start}_][\p{ID_Continue}_-]*)/gmu)) names.add(m[1]);
  for (const m of src.matchAll(/^\s*#import\s+(?:"[^"\n]*"|[^\s":]+)\s*:\s*\(?([^)\n]+)/gmu)) for (const part of m[1].split(",")) names.add(part.trim().split(/\s+as\s+/).pop());
  for (const n of NEVER) names.delete(n);
  lastPreamble = preamble;
  return (lastNames = names);
}

// Each returns the index after what it accepts, or -1.

/** `[…]`: markup. Nothing that could hide a bracket (raw text, comments), and any # in it has to pass as well. */
function content(s, i, names, depth) {
  if (depth > MAX_DEPTH) return -1;
  for (let open = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === "`" || c === "$" || (c === "/" && (s[i + 1] === "/" || s[i + 1] === "*"))) return -1;
    else if (c === "#") { const end = code(s, i, names, depth + 1); if (end < 0) return -1; i = end - 1; }
    else if (c === "[") open++;
    else if (c === "]" && --open === 0) return i + 1;
  }
  return -1;
}

/** `(…)` of a call to one of the user's functions: literal values only, so nothing is evaluated. */
function args(s, i, names, depth) {
  for (i = skip(s, i + 1); s[i] !== ")"; ) {
    const key = at(NAME, s, i);
    if (key && s[skip(s, i + key.length)] === ":") i = skip(s, skip(s, i + key.length) + 1);
    const plain = at(NUMBER, s, i) ?? at(STRING, s, i);
    const word = plain == null ? at(NAME, s, i) : null;
    if (plain != null) i += plain.length;
    else if (word && (WORDS.has(word) || names.has(word))) i += word.length;
    else if (s[i] === "[") i = content(s, i, names, depth + 1);
    else return -1;
    if (i < 0) return -1;
    i = skip(s, i);
    if (s[i] === ",") i = skip(s, i + 1);
    else if (s[i] !== ")") return -1;
  }
  return i + 1;
}

/** The code starting at the `#` at `i`, with everything Typst would attach to it: calls, content, field access. */
function code(s, i, names, depth) {
  const length = /#[hv]\(\s*-?[\d.]+(?:em|pt|mm|cm)\s*\)|#sym(?:\.[a-z]+)+/y;
  let end, callable = false;
  const fixed = at(length, s, i);
  if (fixed) end = i + fixed.length;
  else {
    const name = at(NAME, s, i + 1);
    if (!name || !(names.has(name) || STYLE.has(name))) return -1;
    end = i + 1 + name.length;
    callable = true;
  }
  for (;;) {
    if (s[end] === "(") end = callable ? args(s, end, names, depth) : -1;
    else if (s[end] === "[") end = content(s, end, names, depth);
    else return s[end] === "." && at(NAME, s, end + 1) ? -1 : end;
    if (end < 0) return -1;
  }
}

/** The reason a formula is refused, or null. `preamble`: the user's own Typst definitions. */
export function typstMathProblem(expr, preamble = "") {
  if (expr.length > MAX_LENGTH) return "too long";
  const names = preambleNames(preamble);
  // every # and $ is judged where it stands, so nothing (a string, a comment) can hide one from the check
  for (const m of expr.matchAll(/(\\*)([#$])/g)) {
    if (m[1].length % 2) continue;
    if (m[2] === "$" || code(expr, m.index + m[1].length, names, 0) < 0) return m[2];
  }
  const call = /(?<!\p{L})std\s*\.|(?<!\p{L})image\s*\(/u.exec(expr);
  if (call) return call[0];
  if (/(?<!\\)(?:\\\\)*\\$/.test(expr)) return "\\";
  return null;
}
