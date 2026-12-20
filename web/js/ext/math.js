// Math (extension): $inline$ and $$block$$ TeX rendered with KaTeX, with equation numbering.
// The syntax is registered with the Markdown parser; KaTeX itself is a lazy chunk imported on the first formula.
import { TEXT as PV } from "../preview-power.js";

export const TEXT = { get error() { return PV.mathError; } };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let lib = null;
const load = () => (lib ||= import("katex").then((m) => m.default || m));
const state = (s) => (s.math ||= { items: [], eq: 0 });

export function activate(api) {
  api.registerSyntax({
    level: "block",
    start: (src) => src.indexOf("$$"),
    tokenizer(src) {
      const m = /^\$\$([ \t]*\*?)[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src) || /^\$\$([^\n$]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
      if (!m) return undefined;
      const single = m.length === 2;
      return { raw: m[0], expr: (single ? m[1] : m[2]).trim(), unnumbered: !single && m[1].trim() === "*" };
    },
    renderer(t, s) {
      const st = state(s);
      const tagged = /\\tag\*?\{|\\nonumber\b|\\notag\b/.test(t.expr);
      const num = !t.unnumbered && !tagged ? ++st.eq : 0;
      const idx = st.items.push({ expr: t.expr, display: true, num }) - 1;
      return `<div class="pv-math-block" data-math-idx="${idx}"${num ? ` data-eq-num="${num}"` : ""}><span class="pv-math-src">${esc(t.expr)}</span>${num ? `<span class="pv-eq-num">(${num})</span>` : ""}</div>`;
    },
  });
  api.registerSyntax({
    level: "inline",
    start: (src) => src.indexOf("$"),
    tokenizer(src) {
      if (src.startsWith("$$")) return undefined;
      // Opening $ not followed by whitespace; closing $ not preceded by whitespace and not followed by a digit.
      const m = /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(src);
      return m ? { raw: m[0], expr: m[1].trim() } : undefined;
    },
    renderer(t, s) {
      const idx = state(s).items.push({ expr: t.expr, display: false, num: 0 }) - 1;
      return `<span class="pv-math-inline" data-math-idx="${idx}">${esc(t.expr)}</span>`;
    },
  });
  api.registerPreviewHook({
    async afterRender(host, s, { isCurrent }) {
      const items = s.math?.items;
      if (!items?.length) return;
      const katex = await load();
      if (!isCurrent()) return;
      for (const el of host.querySelectorAll("[data-math-idx]")) {
        const item = items[Number(el.dataset.mathIdx)];
        if (!item) continue;
        try {
          const html = katex.renderToString(item.expr, { displayMode: item.display, throwOnError: false, strict: false, trust: false });
          el.innerHTML = item.display ? `<div class="pv-math-inner">${html}</div>${item.num ? `<span class="pv-eq-num">(${item.num})</span>` : ""}` : html;
          el.dataset.rendered = "1";
        } catch {
          el.innerHTML = `<span class="pv-error">${esc(TEXT.error)}</span>`;
        }
      }
    },
  });
}
