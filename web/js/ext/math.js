// Math (extension): $inline$ and $$block$$ formulas, written in LaTeX (KaTeX) or Typst, with equation numbering.
// The syntax is registered with the Markdown parser; the engines (math-render.js) are lazy chunks loaded on the first formula.
import { TEXT as PV } from "../preview-power.js";
import { renderMathInto, mathConfig, warmUpTypst, mathError } from "../math-render.js";

export const TEXT = { get error() { return PV.mathError; } };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const state = (s) => (s.math ||= { items: [], eq: 0 });

export function activate(api) {
  const latex = new Map();
  api.registerSyntax({
    level: "block",
    start: (src) => {
      const a = src.indexOf("$$");
      if (mathConfig().mode !== "typst") return a;
      // Typst writes a display formula as `$ x $` on a line of its own
      const m = /(^|\n)\$ [^\n$]+? \$[ \t]*(?:\n|$)/.exec(src);
      const b = m ? m.index + m[1].length : -1;
      return a < 0 ? b : b < 0 ? a : Math.min(a, b);
    },
    tokenizer(src) {
      if (mathConfig().mode === "typst") {
        const t = /^\$ ([^\n$]+?) \$[ \t]*(?:\n|$)/.exec(src);
        if (t) return { raw: t[0], expr: t[1].trim(), unnumbered: false, typstDisplay: true };
      }
      const m = /^\$\$([ \t]*\*?)[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src) || /^\$\$([^\n$]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
      if (!m) return undefined;
      const single = m.length === 2;
      return { raw: m[0], expr: (single ? m[1] : m[2]).trim(), unnumbered: !single && m[1].trim() === "*" };
    },
    renderer(t, s) {
      const st = state(s);
      const tagged = /\\tag\*?\{|\\nonumber\b|\\notag\b/.test(t.expr);
      const num = mathConfig().numbering && !t.unnumbered && !tagged ? ++st.eq : 0;
      const idx = st.items.push({ expr: t.expr, display: true, num }) - 1;
      return `<div class="pv-math-block" data-math-idx="${idx}"${num ? ` data-eq-num="${num}"` : ""}><span class="pv-math-src">${esc(t.expr)}</span>${num ? `<span class="pv-eq-num">(${num})</span>` : ""}</div>`;
    },
  });
  api.registerSyntax({
    level: "inline",
    start: (src) => src.indexOf("$"),
    tokenizer(src) {
      if (src.startsWith("$$")) return undefined;
      // LaTeX: opening $ not followed by whitespace, closing $ not preceded by whitespace and not followed by a digit.
      // Typst writes `$ x $` with spaces, so spaces are fine there.
      const m = (mathConfig().mode === "typst" ? /^\$((?:\\.|[^$\\\n])+?)\$(?!\d)/ : /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/).exec(src);
      if (m && !m[1].trim()) return undefined;
      return m ? { raw: m[0], expr: m[1].trim() } : undefined;
    },
    renderer(t, s) {
      const idx = state(s).items.push({ expr: t.expr, display: false, num: 0 }) - 1;
      return `<span class="pv-math-inline" data-math-idx="${idx}"><span class="pv-math-src">${esc(t.expr)}</span></span>`;
    },
  });
  api.registerPreviewHook({
    async afterRender(host, s, { isCurrent }) {
      const items = s.math?.items;
      if (!items?.length) return;
      const cfg = mathConfig();
      if (cfg.mode === "typst") warmUpTypst();
      for (const el of host.querySelectorAll("[data-math-idx]")) {
        if (!isCurrent()) return;
        const item = items[Number(el.dataset.mathIdx)];
        if (!item) continue;
        // Measure Typst in place, then swap atomically.
        const out = document.createElement(item.display ? "div" : "span");
        out.className = item.display ? "pv-math-inner" : "pv-math-body";
        el.append(out);
        out.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
        try {
          const key = JSON.stringify([cfg.preambleLatex, item.display, item.expr]);
          if (cfg.mode === "latex" && latex.has(key)) {
            out.append(latex.get(key).cloneNode(true));
            out.dataset.engine = "latex";
          } else {
            await renderMathInto(out, item.expr, item.display);
            if (out.dataset.engine === "latex" && out.childNodes.length === 1) {
              latex.set(key, out.firstChild.cloneNode(true));
              if (latex.size > 96) latex.delete(latex.keys().next().value);
            }
          }
          if (!isCurrent()) { out.remove(); return; }
          for (const name of ["position", "visibility", "pointer-events"]) out.style.removeProperty(name);
          if (item.display) {
            el.replaceChildren(out);
            if (item.num) { const n = document.createElement("span"); n.className = "pv-eq-num"; n.textContent = `(${item.num})`; el.append(n); }
          } else {
            const kids = [...out.childNodes];
            el.replaceChildren(...kids);
            el.dataset.engine = out.dataset.engine || "";
            if (out.style.getPropertyValue("--ty-drop")) el.style.setProperty("--ty-drop", out.style.getPropertyValue("--ty-drop"));
            out.remove();
          }
          el.dataset.rendered = "1";
        } catch (e) {
          out.remove();
          el.innerHTML = mathError((e?.message || TEXT.error).split("\n")[0].slice(0, 160));
        }
      }
    },
  });
}
