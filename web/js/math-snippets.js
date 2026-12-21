// Math snippets inside formulas, LaTeX and Typst: `//` makes a fraction of the preceding term, a trigger word followed
// by Tab expands (sum, int, lim, matrix …), Tab / Shift-Tab move through the fields and past closing brackets.
// Settings (switch and your own snippets) live with the Math extension.
import { completionStatus, nextSnippetField, prevSnippetField, snippet } from "@codemirror/autocomplete";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";
import { extConfig, isEnabled, setExtConfig } from "./extensions.js";
import { mathConfig } from "./math-render.js";
import { inCode, mathAt } from "./math-context.js";

export const snippetsOn = () => isEnabled("math") && extConfig("math").snippets !== false;

// ── Built-in snippets: trigger -> [LaTeX, Typst]. `$1`… are fields, `$0` the end, `\t`/newline only in display formulas.
const R = String.raw;
const env = (name, rows) => [R`\begin{${name}} ${rows} \end{${name}}$0`, "\\begin{" + name + "}\n\t" + rows + "\n\\end{" + name + "}$0"];
const matrix = (name) => env(name, R`$1 & $2 \\ $3 & $4`);
const BUILTIN = {
  sum: [R`\sum_{${"${1:i=1}"}}^{${"${2:n}"}} $0`, "sum_(${1:i=1})^(${2:n}) $0"],
  prod: [R`\prod_{${"${1:i=1}"}}^{${"${2:n}"}} $0`, "product_(${1:i=1})^(${2:n}) $0"],
  int: [R`\int_{${"${1:a}"}}^{${"${2:b}"}} $3 \,d${"${4:x}"}$0`, "integral_(${1:a})^(${2:b}) $3 dif ${4:x}$0"],
  iint: [R`\iint_{${"${1:D}"}} $2 \,dA$0`, "integral.double_(${1:D}) $2 dif A$0"],
  oint: [R`\oint_{${"${1:C}"}} $2 \,d${"${3:s}"}$0`, "integral.cont_(${1:C}) $2 dif ${3:s}$0"],
  lim: [R`\lim_{${"${1:x}"} \to ${"${2:\\infty}"}} $0`, "lim_(${1:x} -> ${2:oo}) $0"],
  sqrt: [R`\sqrt{$1}$0`, "sqrt($1)$0"],
  root: [R`\sqrt[${"${1:n}"}]{$2}$0`, "root(${1:n}, $2)$0"],
  frac: [R`\frac{$1}{$2}$0`, "frac($1, $2)$0"],
  binom: [R`\binom{${"${1:n}"}}{${"${2:k}"}}$0`, "binom(${1:n}, ${2:k})$0"],
  dv: [R`\frac{d ${"${1:y}"}}{d ${"${2:x}"}}$0`, "frac(dif ${1:y}, dif ${2:x})$0"],
  pd: [R`\frac{\partial ${"${1:f}"}}{\partial ${"${2:x}"}}$0`, "frac(partial ${1:f}, partial ${2:x})$0"],
  matrix: [matrix("pmatrix"), "mat($1, $2; $3, $4)$0"],
  pmat: [matrix("pmatrix"), "mat($1, $2; $3, $4)$0"],
  bmat: [matrix("bmatrix"), "mat(delim: \"[\", $1, $2; $3, $4)$0"],
  vmat: [matrix("vmatrix"), "mat(delim: \"|\", $1, $2; $3, $4)$0"],
  cases: [env("cases", R`$1 & $2 \\ $3 & $4`), "cases($1 &\"if\" $2, $3 &\"otherwise\")$0"],
  align: [env("aligned", R`$1 &= $2`), "$1 &= $2 \\\n&= $3$0"],
  vec: [R`\vec{$1}$0`, "arrow($1)$0"],
  hat: [R`\hat{$1}$0`, "hat($1)$0"],
  bar: [R`\overline{$1}$0`, "overline($1)$0"],
  dot: [R`\dot{$1}$0`, "dot($1)$0"],
  abs: [R`\left| $1 \right|$0`, "abs($1)$0"],
  norm: [R`\left\| $1 \right\|$0`, "norm($1)$0"],
  lr: [R`\left( $1 \right)$0`, "lr(($1))$0"],
  set: [R`\{ $1 \mid $2 \}$0`, "{ $1 mid(|) $2 }$0"],
  text: [R`\text{$1}$0`, "\"$1\"$0"],
};

/** Snippet text -> CodeMirror template: every `$n` / `${n:name}` is a field, every other brace is literal. */
export function toTemplate(body) {
  let t = body.replace(/\\([{}])/g, "\\\\$1").replace(/#\{/g, "#\\{").replace(/\$(\d+)/g, "$${$1}");
  if (!/\$\{0(:[^{}]*)?\}/.test(t)) t += "${0}";
  return t;
}
const literal = (s) => s.replace(/\\([{}])/g, "\\\\$1").replace(/([#$])\{/g, "$1\\{");

/** Own snippets, one per line: `trigger -> text` (expands on Tab) or `trigger => text` (as you type). `%` starts a comment. */
export function parseSnippets(source) {
  const out = [];
  for (const line of String(source || "").split("\n")) {
    if (line.trim().startsWith("%")) continue;
    const m = /^\s*(\S+?)\s*(->|=>)\s*(.+?)\s*$/.exec(line);
    if (m) out.push({ trigger: m[1], auto: m[2] === "=>", body: m[3].replace(/\\n(?![A-Za-z])/g, "\n") });
  }
  return out;
}

let parsedFrom = null, parsed = [];
const own = () => {
  const src = extConfig("math").snippetList || "";
  if (src !== parsedFrom) { parsedFrom = src; parsed = parseSnippets(src).sort((a, b) => b.trigger.length - a.trigger.length); }
  return parsed;
};

/** The snippet whose trigger ends `before`: { len (characters to replace), body } or null. */
export function findTrigger(before, typst, display, extra = []) {
  const starts = (trigger) => {   // a word trigger must not be the tail of a longer word
    if (!before.endsWith(trigger)) return false;
    const prev = before[before.length - trigger.length - 1] || "";
    return !(/^[A-Za-z]/.test(trigger) && /[A-Za-z]/.test(prev));
  };
  for (const s of extra) if (starts(s.trigger)) return { len: s.trigger.length, body: s.body };
  const word = /[A-Za-z]+$/.exec(before)?.[0];
  if (!word || !Object.hasOwn(BUILTIN, word)) return null;
  const prev = before[before.length - word.length - 1] || "";
  if (typst && (prev === "." || prev === "#")) return null;   // arrow.bar, #text
  let body = BUILTIN[word][typst ? 1 : 0];
  if (Array.isArray(body)) body = body[display ? 1 : 0];
  return { len: word.length + (!typst && prev === "\\" ? 1 : 0), body };
}

/** Start of the term that ends `s` (what `//` puts over the line): letters, digits, commands, ^ _ and bracket groups. */
export function termStart(s) {
  let i = s.length;
  while (i > 0) {
    const c = s[i - 1];
    if (c === ")" || c === "]" || c === "}") {
      let depth = 0, j = i - 1;
      for (; j >= 0; j--) {
        if (")]}".includes(s[j])) depth++;
        else if ("([{".includes(s[j]) && --depth === 0) break;
      }
      if (j < 0) break;
      i = j;
    } else if (/[\p{L}\p{N}.'^_\\!|]/u.test(c) && !(c === "|" && s[i - 2] !== "\\")) i--;
    else break;
  }
  return i;
}

/** `(a+b)` -> `a+b`, unless that would change the meaning. */
function unwrap(term) {
  if (term[0] !== "(" || term[term.length - 1] !== ")") return term;
  let depth = 0;
  for (let i = 0; i < term.length; i++) {
    if ("([{".includes(term[i])) depth++;
    else if (")]}".includes(term[i])) { if (--depth === 0 && i < term.length - 1) return term; }
    else if (term[i] === "," && depth === 1) return term;
  }
  return term.slice(1, -1);
}

/** Template for `numerator//`: the numerator is taken over, the caret goes to the denominator. */
export function fraction(term, typst) {
  const num = literal(unwrap(term));
  if (typst) return num ? "frac(" + num + ", ${1})${0}" : "frac(${1}, ${2})${0}";
  return num ? "\\frac{" + num + "}{${1}}${0}" : "\\frac{${1}}{${2}}${0}";
}

// `label` makes the edit its own undo step (userEvent input.complete).
const expand = (view, from, to, template) => snippet(template)(view, { label: "math" }, from, to);

const plain = (view) => {
  const sel = view.state.selection;
  return sel.ranges.length === 1 && sel.main.empty ? sel.main.head : null;
};

/** Where the formula text before `pos` starts on this line. */
const lineStart = (state, m, pos) => Math.max(m.contentFrom, state.doc.lineAt(pos).from);

function onTab(view) {
  if (!snippetsOn() || completionStatus(view.state) === "active") return false;
  const vim = getCM(view)?.state.vim;
  if (vim && !vim.insertMode) return false;
  const { state } = view, pos = plain(view);
  const m = pos == null || inCode(state, pos) ? null : mathAt(state, pos);
  if (m) {
    const hit = findTrigger(state.sliceDoc(lineStart(state, m, pos), pos), mathConfig().mode === "typst", m.display, own().filter((s) => !s.auto));
    if (hit) { expand(view, pos - hit.len, pos, toTemplate(hit.body)); return true; }
  }
  if (nextSnippetField(view)) return true;
  if (m) {   // step over the next closing bracket or delimiter
    const out = /^ *(\\right[)\]|.]|\\right\\[}|]|\\[}|]|[)\]}]|\$\$?)/.exec(state.sliceDoc(pos, state.doc.lineAt(pos).to));
    if (out && state.sliceDoc(state.doc.lineAt(pos).from, pos).trim()) { view.dispatch({ selection: { anchor: pos + out[0].length }, scrollIntoView: true, userEvent: "select" }); return true; }
  }
  return false;
}

const autoInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (text.length !== 1 || from !== to || plain(view) !== from || !snippetsOn()) return false;
  const { state } = view;
  const autos = own().filter((s) => s.auto && s.trigger.endsWith(text));
  if (text !== "/" && !autos.length) return false;
  const m = mathAt(state, from);
  if (!m || inCode(state, from)) return false;
  const start = lineStart(state, m, from), before = state.sliceDoc(start, from) + text;
  const typst = mathConfig().mode === "typst";
  let plan = null;
  const hit = autos.length && findTrigger(before, typst, m.display, autos);
  if (hit && autos.some((s) => s.body === hit.body)) plan = { from: from + 1 - hit.len, template: toTemplate(hit.body) };
  else if (before.endsWith("//") && !before.endsWith(":/" + "/") && !before.endsWith("///")) {
    const head = before.slice(0, -2), at = termStart(head);
    plan = { from: start + at, template: fraction(head.slice(at), typst) };
  }
  if (!plan) return false;
  view.dispatch({ changes: { from, insert: text }, selection: { anchor: from + 1 }, userEvent: "input.type" });   // Undo gives back what was typed
  expand(view, plan.from, from + 1, plan.template);
  return true;
});

/** Touch screens have no Tab key: a complete trigger word is offered in the completion list, to be tapped. */
export function mathComplete({ state, pos }) {
  if (!snippetsOn() || !window.matchMedia("(pointer: coarse)").matches) return null;
  const m = mathAt(state, pos);
  if (!m || inCode(state, pos)) return null;
  const hit = findTrigger(state.sliceDoc(lineStart(state, m, pos), pos), mathConfig().mode === "typst", m.display, own().filter((s) => !s.auto));
  if (!hit) return null;
  const from = pos - hit.len;
  return { from, filter: false, options: [{ label: state.sliceDoc(from, pos), detail: hit.body.replace(/\$\{\d+:?([^}]*)\}|\$\d+/g, "$1").replace(/\s+/g, " "), apply: (view, _, f, t) => expand(view, f, t, toTemplate(hit.body)) }] };
}

export const mathSnippets = [
  autoInput,
  Prec.highest(keymap.of([{ key: "Tab", run: onTab, shift: (view) => snippetsOn() && prevSnippetField(view) }])),
];

// Selftest: the pure parts, then typing into a real editor.
export async function mathSnippetTests(check, createEditor, settings) {
  check("snippets · fraction term", ["x^2", "a+(b+c)", "\\alpha_{i}", "= 2\\pi"].map((s) => s.slice(termStart(s))).join(" ") === "x^2 (b+c) \\alpha_{i} 2\\pi");
  check("snippets · fraction strips parens", fraction("(a+b)", false).startsWith("\\frac{a+b}{") && fraction("x", true).startsWith("frac(x, "));
  check("snippets · trigger boundary", !findTrigger("xsum", false) && findTrigger("\\sum", false).len === 4 && findTrigger("2sum", true).len === 3);
  check("snippets · own", parseSnippets("% c\nRR -> \\mathbb{R}\n;a => \\alpha").map((s) => s.trigger + s.auto).join() === "RRfalse,;atrue");
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;top:0;width:500px;opacity:0;pointer-events:none";
  document.body.append(host);
  const ed = createEditor(host, { settings: { ...settings, vim: false }, onChange() {}, titles: () => [], hasNote: () => false });
  const v = ed.view, saved = { mode: extConfig("math").mode, snippets: extConfig("math").snippets };
  const type = (s) => {
    for (const c of s) {
      const { from, to } = v.state.selection.main;
      const insert = () => v.state.update({ changes: { from, to, insert: c }, selection: { anchor: from + 1 }, userEvent: "input.type" });
      if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, c, insert))) v.dispatch(insert());
    }
  };
  const tab = () => v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", keyCode: 9, bubbles: true, cancelable: true }));
  const at = (doc, pos) => { ed.setDoc(doc); v.dispatch({ selection: { anchor: pos } }); };
  try {
    setExtConfig("math", "mode", "latex"); setExtConfig("math", "snippets", true);
    at("$$", 1); type("a//b"); tab(); type("+");
    check("snippets · // fraction and tab", ed.getDoc() === "$\\frac{a}{b}+$");
    at("$$", 1); type("sum"); tab(); type("k=0"); tab(); type("N"); tab(); type("k");
    check("snippets · sum fields", ed.getDoc() === "$\\sum_{k=0}^{N} k$");
    at("", 0); type("a//");
    check("snippets · plain text untouched", ed.getDoc() === "a//");
    setExtConfig("math", "mode", "typst");
    at("$$", 1); type("(a+1)//2");
    check("snippets · typst fraction", ed.getDoc() === "$frac(a+1, 2)$");
  } finally {
    setExtConfig("math", "mode", saved.mode); setExtConfig("math", "snippets", saved.snippets);
    v.destroy();
    host.remove();
  }
}
