// Shared formula engine: LaTeX (KaTeX) or Typst (typst.ts, the real Typst compiler as WebAssembly, run in a worker).
// Used by the Math extension for $…$ in notes and by anything else that needs a formula (plot labels).
// Mode and the user's own definitions come from the Math extension settings.
import { extConfig } from "./extensions.js";
import { parseLatexMacros } from "./latex-macros.js";
import { requestTypst as compile, peekTypst as cached, warmUpTypst, typstImage } from "./typst/engine.js";
import { typstMathProblem } from "./typst/check.js";
import { i18nObject } from "./i18n.js";
export { parseLatexMacros, warmUpTypst };

export const TEXT = i18nObject("math", { blocked: "Blocked: code in a formula ({0})" });

// A formula that would run code (typstJob marks it) never reaches the compiler: it has its error right away.
export const peekTypst = (job) => (job.blocked ? { error: job.blocked } : cached(job));
export function requestTypst(jobs, opts) {
  const allowed = compile(jobs.filter((j) => !j.blocked), opts);
  let i = 0;
  return jobs.map((j) => (j.blocked ? Promise.resolve({ error: j.blocked }) : allowed[i++]));
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const mathConfig = () => {
  const c = extConfig("math");
  return { numbering: c.numbering !== false, mode: c.mode === "typst" ? "typst" : "latex", preambleLatex: c.preambleLatex || "", preambleTypst: c.preambleTypst || "" };
};

// ───────────── LaTeX: KaTeX with the user's macros ─────────────

let katexP = null, katexM = null;
const katex = () => (katexP ||= import("katex").then(async (m) => { await import("katex/contrib/mhchem"); return (katexM = m.default || m); }));

let macroKey = null, macroVal = {};
function latexMacros(pre) {
  if (pre !== macroKey) { macroKey = pre; macroVal = parseLatexMacros(pre); }
  return macroVal;
}

const latexHtml = (k, expr, display, cfg) =>
  k.renderToString(expr, { displayMode: display, throwOnError: false, strict: false, trust: false, maxExpand: 2000, macros: { ...latexMacros(cfg.preambleLatex) } });

async function renderLatex(expr, display, cfg) {
  return { html: latexHtml(await katex(), expr, display, cfg) };
}

export const loadLatex = () => katex().then(() => true);

/** KaTeX HTML right away once KaTeX has loaded (see loadLatex); null before that. */
export function latexHtmlNow(expr, display, cfg = mathConfig()) {
  return katexM ? latexHtml(katexM, expr, display, cfg) : null;
}

// ───────────── Typst: see typst/engine.js (batched, cached, off the main thread) ─────────────

const hex = (css) => {
  const to = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  let m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(css || "");
  if (m) return "#" + [m[1], m[2], m[3]].map((n) => to(Number(n))).join("");
  m = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(css || ""); // WebKit reports mixed colors this way
  return m ? "#" + [m[1], m[2], m[3]].map((n) => to(Number(n) * 255)).join("") : "#000000";
};

/** A Typst job for a formula placed in `host`: its text size and colour come from the page, definitions from the settings. */
export function typstJob(host, expr, display, cfg = mathConfig()) {
  const cs = host ? getComputedStyle(host) : null;
  const px = Math.round((parseFloat(cs?.fontSize) || 16) * (display ? 1.1 : 1) * 10) / 10;
  const problem = typstMathProblem(expr, cfg.preambleTypst);
  return { expr, display: !!display, px, color: hex(cs?.color), preamble: cfg.preambleTypst, blocked: problem && TEXT.blocked.replace("{0}", problem) };
}

/** Puts a Typst result into `el` as an <img>; throws the compiler's message for a formula that failed. */
export function placeTypst(el, r, expr, display, opts) {
  if (r.error) throw new Error(r.error);
  el.replaceChildren(typstImage(r, expr, display, opts));
  el.dataset.engine = "typst";
}

/**
 * Renders a formula into `el`, replacing its content. Throws on a Typst error (KaTeX shows its own error inline).
 * `el` should already be in the document so font size and colour can be read from it.
 */
export async function renderMathInto(el, expr, display = false) {
  const cfg = mathConfig();
  if (cfg.mode === "typst") {
    const job = typstJob(el, expr, display, cfg);
    const r = peekTypst(job) || await requestTypst([job], { urgent: false })[0];
    placeTypst(el, r, expr, display, { px: job.px });
  } else {
    el.innerHTML = (await renderLatex(expr, display, cfg)).html;
    el.dataset.engine = "latex";
  }
}

/** HTML string for places that cannot hold a live element (labels). */
export async function renderMathHtml(expr, display = false) {
  const cfg = mathConfig();
  if (cfg.mode !== "typst") return (await renderLatex(expr, display, cfg)).html;
  const job = typstJob(document.body, expr, display, cfg);
  const r = await requestTypst([job], { urgent: false })[0];
  if (r.error) throw new Error(r.error);
  return typstImage(r, expr, display, { px: job.px }).outerHTML;
}

export const mathError = (msg) => `<span class="pv-error" title="${esc(msg)}">${esc(msg)}</span>`;
