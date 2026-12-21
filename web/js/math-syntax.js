// The math delimiters of a note, shared by the preview (ext/math.js) and the PDF export (pdf/markdown.js).

// Typst: `$ x $` alone on its line is a display formula, and so is a `$ … $` that runs over several lines.
// The content may not hold an unescaped `$` or a blank line (that ends the paragraph in Markdown).
const TYPST_BLOCK = /^\$(\s(?:\\[\s\S]|(?!\n[ \t]*\n)[^$\\])*?\s)\$[ \t]*(?:\n|$)/;
const TYPST_BLOCK_START = /(^|\n)\$(?=\s)/g;

export function blockStart(src, typst) {
  const a = src.indexOf("$$");
  if (!typst) return a;
  let b = -1;
  TYPST_BLOCK_START.lastIndex = 0;
  for (let m; (m = TYPST_BLOCK_START.exec(src)); ) {
    const at = m.index + m[1].length;
    if (TYPST_BLOCK.test(src.slice(at))) { b = at; break; }
    TYPST_BLOCK_START.lastIndex = at + 1;
  }
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

export function blockMath(src, typst) {
  if (typst && !src.startsWith("$$")) {
    const t = TYPST_BLOCK.exec(src);
    if (t && t[1].trim()) return { raw: t[0], expr: t[1].trim(), unnumbered: false, typstDisplay: true };
  }
  const m = /^\$\$([ \t]*\*?)[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src) || /^\$\$([^\n$]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
  if (!m) return undefined;
  const single = m.length === 2;
  return { raw: m[0], expr: (single ? m[1] : m[2]).trim(), unnumbered: !single && m[1].trim() === "*" };
}

export function inlineMath(src, typst) {
  if (src.startsWith("$$")) return undefined;
  // LaTeX: opening $ not followed by whitespace, closing $ not preceded by whitespace and not followed by a digit.
  // Typst writes `$ x $` with spaces, so spaces are fine there.
  const m = (typst ? /^\$((?:\\.|[^$\\\n])+?)\$(?!\d)/ : /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/).exec(src);
  if (m && !m[1].trim()) return undefined;
  return m ? { raw: m[0], expr: m[1].trim() } : undefined;
}
