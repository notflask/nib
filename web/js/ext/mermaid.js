// Mermaid diagrams (extension). ```mermaid blocks render as themed SVG with zoom, pan and a full-screen viewer.
// The mermaid library itself is a separate lazy chunk, imported on the first diagram.
import { attachPanZoom, openLightbox, readMermaidTheme, sanitizeSvg, TEXT as PV } from "../preview-power.js";
import { icon } from "../icons.js";

// Live view over the preview-power strings so it follows the language.
export const TEXT = Object.defineProperties({ label: "Mermaid" }, Object.fromEntries(["diagramPreview", "diagramError", "zoomIn", "zoomOut", "zoomReset", "fullscreen"].map((k) => [k, { get: () => PV[k], enumerable: true }])));

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let lib = null;
const load = () => (lib ||= import("mermaid").then((m) => m.default || m));
let counter = 0;

export function activate(api) {
  const previous = new WeakMap();
  const boxes = new Set();   // live diagrams, re-rendered when the theme changes

  async function draw(box) {
    const src = box._src;
    const token = box._token = Symbol();
    const themeVariables = readMermaidTheme();
    const theme = JSON.stringify(themeVariables);
    const canvas = box.querySelector(".pv-mermaid-canvas");
    const stage = box.querySelector(".pv-mermaid-stage");
    const pct = box.querySelector(".pv-m-pct");
    try {
      const mermaid = await load();
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", suppressErrorRendering: true, themeVariables });
      const { svg } = await mermaid.render(`nib-mmd-${++counter}`, src);
      if (token !== box._token) return;
      box._theme = theme;
      canvas.textContent = "";
      canvas.append(sanitizeSvg(svg));
      box.dataset.rendered = "1";
      if (!box._pz) box._pz = attachPanZoom(stage, canvas, (s) => { if (pct) pct.textContent = `${Math.round(s * 100)}%`; });
      else box._pz.reset();
    } catch (err) {
      if (token !== box._token) return;
      canvas.innerHTML = `<div class="pv-error">${esc(TEXT.diagramError)}: ${esc(String(err?.message || err).split("\n")[0].slice(0, 140))}</div>`;
    }
  }

  function build(src) {
    const box = document.createElement("div");
    box.className = "pv-mermaid";
    box.tabIndex = 0;
    box.setAttribute("aria-label", TEXT.diagramPreview);
    box._src = src;
    const btn = (act, label, inner, cls = "") => `<button type="button" class="pv-mini-btn ${cls}" data-m-act="${act}" aria-label="${esc(label)}" title="${esc(label)}">${inner}</button>`;
    box.innerHTML = `<div class="pv-mermaid-bar"><span class="pv-mermaid-label">${esc(TEXT.label)}</span><div class="pv-mermaid-actions">
      ${btn("out", TEXT.zoomOut, "−")}${btn("reset", TEXT.zoomReset, "100%", "pv-m-pct")}${btn("in", TEXT.zoomIn, "+")}${btn("full", TEXT.fullscreen, icon("focusOut", 13))}
      </div></div><div class="pv-mermaid-stage"><div class="pv-mermaid-canvas"></div></div>`;
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m-act]");
      if (!b) return;
      e.preventDefault();
      const act = b.dataset.mAct;
      if (act === "in") box._pz?.zoomIn();
      else if (act === "out") box._pz?.zoomOut();
      else if (act === "reset") box._pz?.reset();
      else if (act === "full") {
        const svg = box.querySelector(".pv-mermaid-canvas svg");
        if (svg) openLightbox({ title: TEXT.diagramPreview, contentEl: svg.cloneNode(true), returnFocus: b });
      }
    });
    box.addEventListener("keydown", (e) => {
      if (!box._pz) return;
      if (e.key === "+" || e.key === "=") { e.preventDefault(); box._pz.zoomIn(); }
      else if (e.key === "-") { e.preventDefault(); box._pz.zoomOut(); }
      else if (e.key === "0") { e.preventDefault(); box._pz.reset(); }
    });
    for (const b of boxes) if (!b.isConnected) boxes.delete(b); // drop diagrams of earlier renders
    boxes.add(box);
    return box;
  }

  api.registerBlockRenderer("mermaid", {
    async preview(source, { host, index, isCurrent }) {
      let slots = previous.get(host);
      if (!slots || index === 0) {
        const old = slots?.current;
        previous.set(host, slots = { old, current: [] });
      }
      const cached = slots.old?.[index];
      const box = cached?._src === source ? cached : build(source);
      slots.current[index] = box;
      boxes.add(box);
      if (box._theme !== JSON.stringify(readMermaidTheme())) {
        if (cached && box !== cached) await new Promise(resolve => setTimeout(resolve, 70));
        if (isCurrent()) await draw(box);
      }
      return box;
    },
  });

  let timer = 0;
  const obs = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const b of boxes) { if (!b.isConnected) boxes.delete(b); else draw(b); }
    }, 80);
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
  api.onDispose(() => { obs.disconnect(); clearTimeout(timer); boxes.clear(); });
}
