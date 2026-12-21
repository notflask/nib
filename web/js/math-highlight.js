// Syntax highlighting inside $…$ and $$…$$ in the note editor, in the language the Math extension is set to (LaTeX or Typst).
import { Decoration, ViewPlugin } from "@codemirror/view";
import { RangeSetBuilder } from "@codemirror/state";
import { highlightTree } from "@lezer/highlight";
import { mathConfig } from "./math-render.js";
import { latexMath, typstMath } from "./math-langs.js";

const delim = Decoration.mark({ class: "cm-math-delim" });
const MAX = 400_000;   // very large notes keep their plain look

/** Formula spans [open, close) for the whole document, outside code fences and inline code. */
function spans(text, typst) {
  const out = [];
  const lines = text.split("\n");
  let pos = 0, fence = null, open = -1;
  for (const line of lines) {
    const start = pos;
    pos += line.length + 1;
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (open < 0 && f) {
      if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    if (!line.includes("$")) {
      if (open >= 0 && text[open + 1] !== "$" && !typst) open = -1;
      continue;
    }
    // inline code regions on this line are off limits
    const code = [];
    for (const m of line.matchAll(/(`+)(?:(?!\1).)+?\1/g)) code.push([m.index, m.index + m[0].length]);
    const inCode = (i) => code.some(([a, b]) => i >= a && i < b);
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "\\") { i++; continue; }
      if (ch !== "$" || inCode(i)) continue;
      const abs = start + i;
      if (open >= 0) {
        // closing delimiter: `$$` closes a `$$`, `$` closes a `$` (display when the opener was `$$`)
        const dbl = text[open + 1] === "$";
        if (dbl && line[i + 1] === "$") { out.push([open, abs + 2]); open = -1; i++; continue; }
        if (!dbl) {
          if (!typst && (/\s/.test(line[i - 1] || "") || /[\w]/.test(line[i + 1] || ""))) continue;   // "$5 and $" is money, not math
          out.push([open, abs + 1]); open = -1; continue;
        }
        continue;
      }
      if (line[i + 1] === "$" && !typst) { open = abs; i++; continue; }
      if (!typst && (/\s/.test(line[i + 1] || "") || /[\w$]/.test(line[i - 1] || ""))) continue;
      open = abs;
    }
    // an inline `$…$` never continues on the next line (Typst `$ … $` and LaTeX `$$…$$` can)
    if (open >= 0 && text[open + 1] !== "$" && !typst) open = -1;
  }
  return out;
}

const MARGIN = 3000;   // characters highlighted beyond what is on screen, so scrolling never shows plain formulas

export function mathHighlight(style) {
  // The formula spans are found once per edit (a quick scan); the highlighting itself, which parses each formula,
  // is done only for formulas near the visible part of the editor and is cached per formula.
  const marksOf = new Map();   // mode + formula text -> [[from, to, class]] relative to the formula
  const parsed = (mode, lang, inner) => {
    const key = mode + "\u0000" + inner;
    let m = marksOf.get(key);
    if (!m) {
      m = [];
      highlightTree(lang.parser.parse(inner), style, (a, z, cls) => { if (cls) m.push([a, z, cls]); });
      marksOf.set(key, m);
      if (marksOf.size > 3000) marksOf.delete(marksOf.keys().next().value);
    }
    return m;
  };
  const marks = new Map();   // class -> Decoration
  const mark = (cls) => { let d = marks.get(cls); if (!d) marks.set(cls, (d = Decoration.mark({ class: cls }))); return d; };

  return ViewPlugin.fromClass(class {
    constructor(view) { this.mode = ""; this.spans = []; this.scan(view); this.decorations = this.build(view); }
    update(u) {
      const mode = mathConfig().mode;
      if (u.docChanged || mode !== this.mode) { this.scan(u.view); this.decorations = this.build(u.view); }
      else if (u.viewportChanged) this.decorations = this.build(u.view);
    }
    scan(view) {
      this.mode = mathConfig().mode;
      const doc = view.state.doc;
      this.spans = [];
      if (doc.length > MAX) return;
      const text = doc.toString();
      if (!text.includes("$")) return;
      this.spans = spans(text, this.mode === "typst");
    }
    build(view) {
      const b = new RangeSetBuilder();
      const mode = this.mode, doc = view.state.doc;
      if (!this.spans.length) return b.finish();
      const lang = mode === "typst" ? typstMath : latexMath;
      const lo = Math.max(0, view.viewport.from - MARGIN), hi = Math.min(doc.length, view.viewport.to + MARGIN);
      for (const [from, to] of this.spans) {
        if (to < lo) continue;
        if (from > hi) break;
        const dbl = mode !== "typst" && doc.sliceString(from, from + 2) === "$$";
        const d = dbl ? 2 : 1;
        b.add(from, from + d, delim);
        const inner = doc.sliceString(from + d, to - d);
        for (const [a, z, cls] of parsed(mode, lang, inner)) b.add(from + d + a, from + d + z, mark(cls));
        b.add(to - d, to, delim);
      }
      return b.finish();
    }
  }, { decorations: (v) => v.decorations });
}
