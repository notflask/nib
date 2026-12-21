// Where is the caret: inside a formula ($…$, $$…$$) or inside code? Used by the slash menu and the math snippets.
import { syntaxTree } from "@codemirror/language";
import { mathConfig } from "./math-render.js";

const MAX = 400_000;

/** Formula spans { from, to, contentFrom, contentTo, display } of the whole text, outside code fences and inline code. */
export function formulaSpans(text, typst) {
  const out = [];
  let fence = null, open = null, pos = 0;
  const close = (end, contentTo) => { out.push({ from: open.from, to: end, contentFrom: open.from + open.width, contentTo, display: open.display }); open = null; };
  for (const line of text.split("\n")) {
    const start = pos;
    pos += line.length + 1;
    const f = !open && /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) { if (!fence) fence = f[1]; else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null; continue; }
    if (fence) continue;
    // a display formula cannot hold a blank line: a stray `$$` must not turn the rest of the note into math
    if (open && !line.trim()) close(start, start);
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === "\\") { i++; continue; }
      if (c === "`" && !open) {
        const run = /^`+/.exec(line.slice(i))[0];
        const end = line.indexOf(run, i + run.length);
        i = (end < 0 ? i : end) + run.length - 1;
        continue;
      }
      if (c !== "$") continue;
      const at = start + i, double = line[i + 1] === "$";
      if (open) {
        if (open.width === 2) { if (double) { close(at + 2, at); i++; } continue; }
        // "$5 and $" is money, not a formula
        if (!typst && /\d/.test(text[open.from + 1] || "") && /\s/.test(line[i - 1] || "")) { open = { from: at, width: 1, display: false }; continue; }
        close(at + 1, at);
        continue;
      }
      if (double) { open = { from: at, width: 2, display: true }; i++; continue; }
      if (!typst && (/\s/.test(line[i + 1] || "") || /[\w]/.test(line[i - 1] || ""))) continue;
      const multiline = typst && /^(\s|$)/.test(line.slice(i + 1));
      open = { from: at, width: 1, display: multiline };
    }
    // an inline `$…$` ends with its line; Typst `$ … $` and `$$…$$` run on
    if (open && !open.display) open = null;
  }
  if (open) close(text.length, text.length);
  return out;
}

const cache = new WeakMap();   // doc -> { typst, spans }

/** The formula the position is in (between its delimiters), or null. */
export function mathAt(state, pos) {
  const { doc } = state;
  if (doc.length > MAX) return null;
  const typst = mathConfig().mode === "typst";
  let hit = cache.get(doc);
  if (!hit || hit.typst !== typst) {
    const text = doc.toString();
    hit = { typst, spans: text.includes("$") ? formulaSpans(text, typst) : [] };
    cache.set(doc, hit);
  }
  return hit.spans.find((s) => pos >= s.contentFrom && pos <= s.contentTo) || null;
}

/** Inside fenced, indented or inline code, or raw HTML. */
export function inCode(state, pos) {
  for (const side of [-1, 1]) {
    for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
      if (/^(FencedCode|CodeBlock|InlineCode|HTMLBlock|CommentBlock)$/.test(n.name) && n.from < pos && (pos < n.to || /Block|Fenced/.test(n.name))) return true;
    }
  }
  return false;
}
