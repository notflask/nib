// Math (extension): $inline$ and $$block$$ formulas, written in LaTeX (KaTeX) or Typst, with equation numbering.
// The syntax is registered with the Markdown parser; the engines (math-render.js) are lazy chunks loaded on the first formula.
//
// Placing formulas is done in two passes so a long note never makes the browser lay out once per formula:
// first everything is read (styles, positions), then everything that is ready is written in one go.
// Typst formulas that are not cached yet are typeset in the background, those on screen first.
import { TEXT as PV } from "../preview-power.js";
import { mathConfig, mathError, typstJob, placeTypst, peekTypst, requestTypst, warmUpTypst, loadLatex, latexHtmlNow } from "../math-render.js";

export const TEXT = { get error() { return PV.mathError; } };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const state = (s) => (s.math ||= { items: [], eq: 0 });

// Typst: `$ x $` alone on its line is a display formula, and so is a `$ … $` that runs over several lines:
//   $
//     f(x) &= x^2 \
//          &= x dot x
//   $
// The content may not hold an unescaped `$` or a blank line (that ends the paragraph in Markdown).
const TYPST_BLOCK = /^\$(\s(?:\\[\s\S]|(?!\n[ \t]*\n)[^$\\])*?\s)\$[ \t]*(?:\n|$)/;
const TYPST_BLOCK_START = /(^|\n)\$(?=\s)/g;

export function activate(api) {
  const latex = new Map();
  // The parser asks at nearly every token; settings cannot change in the middle of a (synchronous) parse.
  let memo = null;
  const parseConfig = () => memo || (queueMicrotask(() => { memo = null; }), (memo = mathConfig()));
  api.registerSyntax({
    level: "block",
    start: (src) => {
      const a = src.indexOf("$$");
      if (parseConfig().mode !== "typst") return a;
      let b = -1;
      TYPST_BLOCK_START.lastIndex = 0;
      for (let m; (m = TYPST_BLOCK_START.exec(src)); ) {
        const at = m.index + m[1].length;
        if (TYPST_BLOCK.test(src.slice(at))) { b = at; break; }
        TYPST_BLOCK_START.lastIndex = at + 1;
      }
      return a < 0 ? b : b < 0 ? a : Math.min(a, b);
    },
    tokenizer(src) {
      if (parseConfig().mode === "typst" && !src.startsWith("$$")) {
        const t = TYPST_BLOCK.exec(src);
        if (t && t[1].trim()) return { raw: t[0], expr: t[1].trim(), unnumbered: false, typstDisplay: true };
      }
      const m = /^\$\$([ \t]*\*?)[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src) || /^\$\$([^\n$]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
      if (!m) return undefined;
      const single = m.length === 2;
      return { raw: m[0], expr: (single ? m[1] : m[2]).trim(), unnumbered: !single && m[1].trim() === "*" };
    },
    renderer(t, s) {
      const st = state(s);
      const tagged = /\\tag\*?\{|\\nonumber\b|\\notag\b/.test(t.expr);
      const num = parseConfig().numbering && !t.unnumbered && !tagged ? ++st.eq : 0;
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
      const m = (parseConfig().mode === "typst" ? /^\$((?:\\.|[^$\\\n])+?)\$(?!\d)/ : /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/).exec(src);
      if (m && !m[1].trim()) return undefined;
      return m ? { raw: m[0], expr: m[1].trim() } : undefined;
    },
    renderer(t, s) {
      const idx = state(s).items.push({ expr: t.expr, display: false, num: 0 }) - 1;
      return `<span class="pv-math-inline" data-math-idx="${idx}"><span class="pv-math-src">${esc(t.expr)}</span></span>`;
    },
  });

  /** Writes a finished formula (a node, or an error message) into its placeholder. */
  function put(el, item, node, engine) {
    if (item.display) {
      const inner = document.createElement("div");
      inner.className = "pv-math-inner";
      inner.dataset.engine = engine;
      inner.append(...(node ? [node] : []));
      el.replaceChildren(inner);
      if (item.num) { const n = document.createElement("span"); n.className = "pv-eq-num"; n.textContent = `(${item.num})`; el.append(n); }
    } else {
      el.replaceChildren(...(node ? [node] : []));
    }
    el.dataset.engine = engine;
    el.dataset.rendered = "1";
  }
  const fail = (el, msg) => { el.innerHTML = mathError(String(msg || TEXT.error).split("\n")[0].slice(0, 160)); el.dataset.rendered = "1"; };

  function placeTypstResult(el, item, r, px) {
    try {
      const box = document.createElement("span");
      placeTypst(box, r, item.expr, item.display, { px, lazy: !el.closest(".pr-slide, .pr-print") });
      put(el, item, box.firstChild, "typst");
    } catch (e) { fail(el, e?.message); }
  }

  async function typstPass(els, items, cfg, isCurrent) {
    warmUpTypst();
    // read: style of every formula, and where the missing ones are
    const todo = [];
    const ready = [];
    for (const el of els) {
      const item = items[Number(el.dataset.mathIdx)];
      if (!item) continue;
      const job = typstJob(el, item.expr, item.display, cfg);
      const hit = peekTypst(job);
      if (hit) ready.push([el, item, hit, job.px]); else todo.push({ el, item, job });
    }
    const vh = window.innerHeight || 800;
    for (const t of todo) {
      const r = t.el.getBoundingClientRect();
      t.rank = r.bottom < -vh * 0.5 ? 2 : r.top > vh * 1.5 ? 1 : 0;   // on screen (with a margin), below, above
    }
    // write: everything cached, at once
    for (const [el, item, r, px] of ready) placeTypstResult(el, item, r, px);
    if (!todo.length) return;
    todo.sort((a, b) => a.rank - b.rank);   // stable: document order within each band
    const promises = requestTypst(todo.map((t) => t.job), { alive: isCurrent });
    await Promise.all(promises.map((p, i) => p.then((r) => {
      const { el, item, job } = todo[i];
      if (r && isCurrent() && el.isConnected) placeTypstResult(el, item, r, job.px);
    })));
  }

  async function latexPass(els, items, cfg, isCurrent) {
    await loadLatex();
    if (!isCurrent()) return;
    for (const el of els) {
      const item = items[Number(el.dataset.mathIdx)];
      if (!item) continue;
      const key = JSON.stringify([cfg.preambleLatex, item.display, item.expr]);
      let node = latex.get(key)?.cloneNode(true);
      if (!node) {
        const box = document.createElement("span");
        box.innerHTML = latexHtmlNow(item.expr, item.display, cfg) || "";
        node = box.childNodes.length === 1 ? box.firstChild : box;
        latex.set(key, node.cloneNode(true));
        if (latex.size > 600) latex.delete(latex.keys().next().value);
      }
      put(el, item, node, "latex");
    }
  }

  api.registerPreviewHook({
    async afterRender(host, s, { isCurrent }) {
      const items = s.math?.items;
      if (!items?.length) return;
      const cfg = mathConfig();
      const els = [...host.querySelectorAll("[data-math-idx]:not([data-rendered])")];   // kept blocks are done
      if (!els.length) return;
      try {
        await (cfg.mode === "typst" ? typstPass : latexPass)(els, items, cfg, isCurrent);
      } catch (e) {
        for (const el of els) if (!el.dataset.rendered) fail(el, e?.message);
      }
    },
  });
}
