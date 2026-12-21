// Math (extension): $inline$ and $$block$$ formulas, written in LaTeX (KaTeX) or Typst, with equation numbering.
// The syntax is registered with the Markdown parser; the engines (math-render.js) are lazy chunks loaded on the first formula.
//
// Placing formulas is done in two passes so a long note never makes the browser lay out once per formula:
// first everything is read (styles, positions), then everything that is ready is written in one go.
// Typst formulas that are not cached yet are typeset in the background, those on screen first.
import { blockStart, blockMath, inlineMath } from "../math-syntax.js";
import { TEXT as PV } from "../preview-power.js";
import { mathConfig, mathError, typstJob, placeTypst, peekTypst, requestTypst, warmUpTypst, loadLatex, latexHtmlNow } from "../math-render.js";

export const TEXT = { get error() { return PV.mathError; } };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const state = (s) => (s.math ||= { items: [], eq: 0 });

export function activate(api) {
  const latex = new Map();
  // The parser asks at nearly every token; settings cannot change in the middle of a (synchronous) parse.
  let memo = null;
  const parseConfig = () => memo || (queueMicrotask(() => { memo = null; }), (memo = mathConfig()));
  api.registerSyntax({
    level: "block",
    start: (src) => blockStart(src, parseConfig().mode === "typst"),
    tokenizer: (src) => blockMath(src, parseConfig().mode === "typst"),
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
    tokenizer: (src) => inlineMath(src, parseConfig().mode === "typst"),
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
