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

export function mathHighlight(style) {
  return ViewPlugin.fromClass(class {
    constructor(view) { this.mode = ""; this.decorations = this.build(view); }
    update(u) {
      const mode = mathConfig().mode;
      if (u.docChanged || mode !== this.mode) this.decorations = this.build(u.view);
    }
    build(view) {
      const b = new RangeSetBuilder();
      const mode = (this.mode = mathConfig().mode);
      const doc = view.state.doc;
      if (doc.length > MAX) return b.finish();
      const text = doc.toString();
      const lang = mode === "typst" ? typstMath : latexMath;
      for (const [from, to] of spans(text, mode === "typst")) {
        const dbl = text[from] === "$" && text[from + 1] === "$" && mode !== "typst";
        const d = dbl ? 2 : 1;
        b.add(from, from + d, delim);
        const inner = text.slice(from + d, to - d);
        const marks = [];
        highlightTree(lang.parser.parse(inner), style, (a, z, cls) => { if (cls) marks.push([from + d + a, from + d + z, cls]); });
        for (const [a, z, cls] of marks) b.add(a, z, Decoration.mark({ class: cls }));
        b.add(to - d, to, delim);
      }
      return b.finish();
    }
  }, { decorations: (v) => v.decorations });
}
