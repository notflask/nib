// Shared formula engine: LaTeX (KaTeX) or Typst (typst.ts, a WebAssembly build of the real Typst compiler).
// Used by the Math extension for $…$ in notes and by anything else that needs a formula (plot labels).
// Mode and the user's own definitions come from the Math extension settings.
import { extConfig } from "./extensions.js";
import { parseLatexMacros } from "./latex-macros.js";
export { parseLatexMacros };

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const mathConfig = () => {
  const c = extConfig("math");
  return { numbering: c.numbering !== false, mode: c.mode === "typst" ? "typst" : "latex", preambleLatex: c.preambleLatex || "", preambleTypst: c.preambleTypst || "" };
};

// ───────────── LaTeX: KaTeX with the user's macros ─────────────

let katexP = null;
const katex = () => (katexP ||= import("katex").then(async (m) => { await import("katex/contrib/mhchem"); return m.default || m; }));

let macroKey = null, macroVal = {};
function latexMacros(pre) {
  if (pre !== macroKey) { macroKey = pre; macroVal = parseLatexMacros(pre); }
  return macroVal;
}

async function renderLatex(expr, display, cfg) {
  const k = await katex();
  const html = k.renderToString(expr, { displayMode: display, throwOnError: false, strict: false, trust: false, maxExpand: 2000, macros: { ...latexMacros(cfg.preambleLatex) } });
  return { html };
}

// ───────────── Typst ─────────────

let typstP = null;
let queue = Promise.resolve();
function typst() {
  return (typstP ||= (async () => {
    const [ts, comp, rend] = await Promise.all([
      import("@myriaddreamin/typst.ts"),
      import("@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm"),
      import("@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm"),
    ]);
    const $t = ts.$typst;
    // Fonts ship with the app: no download from a CDN (the app is offline-first and its CSP forbids it).
    const fonts = await Promise.all([
      import("../fonts/typst/NewCMMath-Regular.otf"), import("../fonts/typst/NewCM10-Regular.otf"), import("../fonts/typst/NewCM10-Italic.otf"),
      import("../fonts/typst/NewCM10-Bold.otf"), import("../fonts/typst/NewCM10-BoldItalic.otf"), import("../fonts/typst/DejaVuSansMono.ttf"),
    ].map(async (m) => new Uint8Array(await (await fetch(new URL((await m).default, import.meta.url))).arrayBuffer())));
    $t.setCompilerInitOptions({ beforeBuild: [ts.loadFonts(fonts, { assets: false })], getModule: () => new URL(comp.default, import.meta.url).href });
    $t.setRendererInitOptions({ getModule: () => new URL(rend.default, import.meta.url).href });
    return $t;
  })().catch((e) => { typstP = null; throw e; }));
}
/** Starts loading the Typst compiler in the background: its first formula takes a few seconds otherwise. */
export function warmUpTypst() {
  typst().then(($t) => $t.svg({ mainContent: "$x$" })).catch(() => {});
}

const MARK = "#010203";
const cache = new Map(); // typst source -> svg
const hex = (css) => {
  const to = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  let m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(css || "");
  if (m) return "#" + [m[1], m[2], m[3]].map((n) => to(Number(n))).join("");
  m = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(css || ""); // WebKit reports mixed colors this way
  return m ? "#" + [m[1], m[2], m[3]].map((n) => to(Number(n) * 255)).join("") : "#000000";
};
const typstSource = (expr, display, cfg, px, color) => {
  const head = `#set page(width: auto, height: auto, margin: 0pt, fill: none)\n#set text(size: ${px}pt, fill: rgb("${color}"))\n#set par(leading: 0pt, spacing: 0pt)\n`;
  const body = display
    ? `$ ${expr} $`
    : `#box(width: 0.2pt, height: 0.2pt, fill: rgb("${MARK}"), baseline: 0pt)#h(-0.2pt)$${expr}$`;
  return head + cfg.preambleTypst + "\n" + body;
};

function typstMessage(e) {
  const first = Array.isArray(e) ? e[0] : e;
  const raw = typeof first === "string" ? first : first?.message || first?.diagnostics?.[0]?.message || String(first ?? "");
  // The compiler reports "[SourceDiagnostic { …, message: "unknown variable: x", … }]": keep only the message.
  const m = /message:\s*"((?:[^"\\]|\\.)*)"/.exec(raw);
  return (m ? m[1].replace(/\\"/g, '"') : raw).split("\n")[0].slice(0, 160) || "Typst error";
}

async function renderTypst(expr, display, cfg, host) {
  const cs = host ? getComputedStyle(host) : null;
  const px = Math.round((parseFloat(cs?.fontSize) || 16) * (display ? 1.1 : 1) * 10) / 10;
  const src = typstSource(expr, display, cfg, px, hex(cs?.color));
  let svg = cache.get(src);
  if (!svg) {
    const $t = await typst();
    const run = queue.then(() => $t.svg({ mainContent: src }));
    queue = run.catch(() => {});
    try { svg = await run; } catch (e) { throw new Error(typstMessage(e)); }
    cache.set(src, svg);
    if (cache.size > 400) cache.delete(cache.keys().next().value);
  }
  return svg;
}

/** Typst output is plain vector shapes. Drop anything active anyway (a note from elsewhere could carry #link("javascript:…")). */
function cleanSvg(el) {
  for (const n of el.querySelectorAll("script, foreignObject, iframe, object, embed")) n.remove();
  for (const n of el.querySelectorAll("*")) {
    for (const a of [...n.attributes]) {
      const name = a.name.toLowerCase(), val = a.value.trim().toLowerCase();
      if (name.startsWith("on") || ((name === "href" || name === "xlink:href") && !val.startsWith("#"))) n.removeAttribute(a.name);
    }
  }
}

/** Once the SVG is in the DOM: hide the baseline marker and align inline formulas with the text baseline. */
function alignTypst(el, display) {
  const svg = el.querySelector("svg");
  if (!svg) return;
  const w = Number(svg.getAttribute("data-width")) || 0, h = Number(svg.getAttribute("data-height")) || 0;
  const mark = svg.querySelector(`[fill="${MARK}"]`);
  if (!display && mark) {
    const drop = svg.getBoundingClientRect().bottom - mark.getBoundingClientRect().bottom;
    el.style.setProperty("--ty-drop", `${Math.max(0, drop).toFixed(2)}px`);
  }
  if (mark) mark.setAttribute("fill", "none");
  if (w && h) { svg.style.width = `${w}px`; svg.style.height = `${h}px`; }
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  svg.classList.add("pv-typst");
}

/**
 * Renders a formula into `el`, replacing its content. Throws on a Typst error (KaTeX shows its own error inline).
 * `el` should already be in the document so font size and colour can be read from it.
 */
export async function renderMathInto(el, expr, display = false) {
  const cfg = mathConfig();
  if (cfg.mode === "typst") {
    el.innerHTML = await renderTypst(expr, display, cfg, el);
    cleanSvg(el);
    el.dataset.engine = "typst";
    alignTypst(el, display);
  } else {
    el.innerHTML = (await renderLatex(expr, display, cfg)).html;
    el.dataset.engine = "latex";
  }
}

/** HTML string for places that cannot hold a live element (labels). */
export async function renderMathHtml(expr, display = false) {
  const cfg = mathConfig();
  if (cfg.mode !== "typst") return (await renderLatex(expr, display, cfg)).html;
  const tmp = document.createElement("span");
  tmp.style.cssText = "position:absolute;visibility:hidden";
  document.body.append(tmp);
  try { await renderMathInto(tmp, expr, display); return tmp.innerHTML; } finally { tmp.remove(); }
}

export const mathError = (msg) => `<span class="pv-error" title="${esc(msg)}">${esc(msg)}</span>`;
