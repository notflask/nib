// Labels may contain $math$. It is typeset with the shared formula engine (LaTeX or Typst, per the Math settings),
// including the user's own definitions. `prepare` renders the formulas of a block ahead of time; `renderLabel` is synchronous.
import { mathConfig, renderMathHtml } from "../../math-render.js";

const html = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const cache = new Map();
let sig = "";

function sync() {
  const c = mathConfig();
  const now = `${c.mode}\u0000${c.mode === "typst" ? c.preambleTypst : c.preambleLatex}`;
  if (now !== sig) { sig = now; cache.clear(); }
}

export async function prepare(source) {
  sync();
  const exprs = [...new Set([...String(source).matchAll(/\$([^$\n]+)\$/g)].map((m) => m[1]))];
  await Promise.all(exprs.map(async (e) => {
    if (cache.has(e)) return;
    try { cache.set(e, await renderMathHtml(e, false)); } catch { cache.set(e, null); }
  }));
}

export function renderLabel(text) {
  sync();
  return String(text).split(/(\$[^$\n]+\$)/g).map((part, i) => {
    if (i % 2) { const h = cache.get(part.slice(1, -1)); if (h) return h; }
    return html(part);
  }).join("");
}
