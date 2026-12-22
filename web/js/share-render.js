// Turns a note into the content of a shared page, on this device: rendered with the app's own preview (so math, code,
// tables, drawings and diagrams need no engine on the reading page), pictures embedded without their metadata, then
// run through the allow-list. Whatever cannot be included is counted, so the share dialog can say so before anything
// leaves the device.
import { invoke } from "@tauri-apps/api/core";
import { highlightTree, classHighlighter } from "@lezer/highlight";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { createPreview } from "./preview.js";
import { findFences } from "./extensions.js";
import { parseScene, picture } from "./ext/draw-model.js";
import { inkPicture, isInkSource, parseInk } from "./ext/ink-model.js";
import { parseRef } from "./refs.js";
import { redactCards } from "./ext/card-model.js";
import { sanitize, safeHref } from "./share-sanitize.js";
import { leftOut } from "./share-leftout.js";

const MAX_IMAGE_SIDE = 2400;
// Diagrams and plots have their colours fixed now: always make the light ones, the page puts them on a light card.
const LIGHT = { "--paper-c": "#FDFCFA", "--ink": "#1D1B18", "--ink-soft": "#5E594F", "--ink-faint": "#787268", "--hairline": "#1D1B1812", "--hairline-strong": "#1D1B1824", "--raised": "#FFFFFF", "--accent": "#D6451F" };

const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const MIME = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };

/** The picture as a data URL. Photos are drawn again, which drops what the camera wrote into them (place, device). */
async function dataUrl(name) {
  const bytes = new Uint8Array(await invoke("read_image", { name }));
  const ext = name.split(".").pop();
  const type = MIME[ext];
  if (ext !== "png" && ext !== "jpg" && ext !== "webp") return `data:${type};base64,${b64(bytes)}`;
  const bitmap = await createImageBitmap(new Blob([bytes], { type }), { imageOrientation: "from-image" });
  const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(bitmap.width * k)), height: Math.max(1, Math.round(bitmap.height * k)) });
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL(type, 0.88);   // a browser that cannot write WebP writes PNG
}

const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

async function highlight(code, lang) {
  const d = lang && LanguageDescription.matchLanguageName(languages, lang, true);
  if (!d) return;
  const support = await d.load();
  const text = code.textContent;
  let pos = 0;
  code.textContent = "";
  highlightTree(support.language.parser.parse(text), classHighlighter, (from, to, cls) => {
    if (from > pos) code.append(text.slice(pos, from));
    code.append(make("span", cls, text.slice(from, to)));
    pos = to;
  });
  code.append(text.slice(pos));
}

let mermaidSeq = 0;
async function mermaidSvg(source) {
  const mermaid = (await import("mermaid")).default;
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "neutral", suppressErrorRendering: true, htmlLabels: false, flowchart: { htmlLabels: false } });
  const { svg } = await mermaid.render(`nib-share-mmd-${++mermaidSeq}`, source);
  return new DOMParser().parseFromString(svg, "text/html").body.firstElementChild;
}

/** Drawings and diagrams are made here; their fences are swapped for a marker paragraph first. */
async function figures(body, skipped) {
  const fences = [...findFences(body, "nib-draw"), ...findFences(body, "mermaid")].sort((a, b) => b.fenceFrom - a.fenceFrom);
  const made = new Map();
  const tag = "nibfigure" + Math.random().toString(36).slice(2, 8);
  for (const [i, f] of fences.entries()) {
    const source = body.slice(f.from, f.to);
    const figure = make("figure", f.lang === "mermaid" ? "diagram" : "drawing");
    try {
      if (f.lang === "mermaid") figure.append(await mermaidSvg(source));
      else if (isInkSource(source)) {   // handwriting
        const ink = parseInk(source);
        if (!ink) throw new Error("invalid handwriting");
        if (!ink.strokes.length) { body = body.slice(0, f.fenceFrom) + body.slice(f.fenceTo); continue; }
        figure.append(inkPicture(ink));
      } else {
        const scene = source.trim() ? parseScene(source) : [];
        if (!scene) throw new Error("invalid drawing");
        if (!scene.length) { body = body.slice(0, f.fenceFrom) + body.slice(f.fenceTo); continue; }
        figure.append(picture(scene));
      }
    } catch { skipped.figures++; body = body.slice(0, f.fenceFrom) + body.slice(f.fenceTo); continue; }
    made.set(tag + i, figure);
    body = body.slice(0, f.fenceFrom) + "\n" + tag + i + "\n" + body.slice(f.fenceTo);
  }
  return { body, made };
}

function plots(host, skipped) {
  for (const slot of host.querySelectorAll(".np-slot")) {
    const svg = slot.querySelector(".np-stage svg");
    const block = slot.closest(".pv-ext-block") || slot;
    const w = Number(svg?.getAttribute("width")), h = Number(svg?.getAttribute("height"));
    if (!svg || !w || !h) { skipped.figures++; block.remove(); continue; }
    for (const label of svg.querySelectorAll("foreignObject")) {
      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      for (const [k, v] of [["x", label.getAttribute("x")], ["y", Number(label.getAttribute("y")) + 16], ["font-size", 12], ["font-family", "sans-serif"]]) text.setAttribute(k, v);
      text.textContent = (label.dataset.raw || "").replace(/\$/g, "");
      label.replaceWith(text);
    }
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const figure = make("figure", "diagram");
    const title = slot.querySelector(".np-title")?.textContent;
    if (title) figure.append(make("figcaption", "", title));
    figure.append(svg);
    block.replaceWith(figure);
  }
}

/** Rewrites the preview's DOM (buttons, app-internal links, toolbars) into plain reading markup. */
async function tidy(host, made, skipped, origin, exists) {
  // Embedded notes are never part of the page (they are counted as left out), and `^block` ids are not shown.
  for (const span of host.querySelectorAll("span.embed")) span.remove();
  for (const a of host.querySelectorAll("a.wikilink")) {
    const target = a.dataset.wiki || "";
    if (a.textContent !== target) { a.replaceWith(...a.childNodes); continue; }   // written with its own label
    const ref = parseRef(target, exists);
    a.replaceWith([ref.name, ref.heading].filter(Boolean).join(" › "));
  }
  for (const p of host.querySelectorAll("p")) { const f = made.get(p.textContent.trim()); if (f) p.replaceWith(f); }
  plots(host, skipped);
  // the app shows its own readout; a shared page has the browser's
  for (const mark of host.querySelectorAll(".nib-chart [data-tip]")) {
    const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
    title.textContent = mark.dataset.tip;
    mark.append(title);
  }
  // the preview's due chips are buttons and its contents list jumps by script: both become plain text here
  for (const chip of host.querySelectorAll("button.pv-due")) chip.replaceWith(make("span", "pv-due", chip.textContent));
  for (const nav of host.querySelectorAll("nav.pv-toc")) { const box = make("div", "pv-toc"); box.append(...nav.childNodes); nav.replaceWith(box); }
  for (const block of host.querySelectorAll(".pv-ext-block")) if (block.querySelector("iframe, canvas")) { skipped.embeds++; block.remove(); }
  for (const card of host.querySelectorAll(".pv-gh-card")) {
    const p = make("p"), a = make("a", "", card.dataset.ghPath);
    a.setAttribute("href", card.dataset.ghUrl);
    p.append(a);
    card.replaceWith(p);
  }
  for (const n of host.querySelectorAll(".pv-fn-back")) n.remove();
  for (const a of host.querySelectorAll("a")) {
    const href = safeHref(a.dataset.url || a.getAttribute("href"), origin);
    if (href) a.setAttribute("href", href); else a.replaceWith(...a.childNodes);
  }
  for (const button of host.querySelectorAll(".note-image")) {
    const name = button.dataset.image;
    try {
      const img = make("img");
      img.alt = button.querySelector("img")?.alt || "";
      img.src = await dataUrl(name);
      if (button.style.width) img.style.width = button.style.width;
      button.replaceWith(img);
    } catch { skipped.localFiles++; button.remove(); }
  }
  for (const wrap of host.querySelectorAll(".pv-code-wrap")) {
    const figure = make("figure", "code");
    const code = wrap.querySelector("code");
    const caption = [wrap.dataset.lang && wrap.querySelector(".pv-code-lang span")?.textContent, wrap.querySelector(".pv-code-file")?.textContent, wrap.querySelector(".pv-code-title")?.textContent].filter(Boolean).join(" · ");
    if (caption) figure.append(make("figcaption", "", caption));
    const pre = make("pre");
    const fresh = make("code", "", code.textContent);
    await highlight(fresh, wrap.dataset.lang).catch(() => {});
    pre.append(fresh);
    figure.append(pre);
    wrap.replaceWith(figure);
  }
  for (const table of host.querySelectorAll("table")) { const box = make("div", "table"); table.replaceWith(box); box.append(table); }
  for (const n of host.querySelectorAll(".pv-swatch")) n.remove();
  for (const n of host.querySelectorAll("[data-line]")) n.removeAttribute("data-line");
  for (const p of host.querySelectorAll("p")) if (!p.textContent.trim() && !p.querySelector("img, svg, input, math, br")) p.remove();
}

/** { title, body } of a note -> { html, skipped }. */
export async function renderShare(body, { origin = "", exists = () => false } = {}) {
  const skipped = { ...leftOut(body), figures: 0 };
  const stage = make("div", "pr-slide share-stage");   // "pr-slide": plots and formulas draw although nothing is on screen
  stage.setAttribute("aria-hidden", "true");
  stage.inert = true;
  stage.style.cssText = "position:fixed;left:-20000px;top:0;width:680px;height:auto;pointer-events:none;color:#1D1B18";
  for (const [k, v] of Object.entries(LIGHT)) stage.style.setProperty(k, v);
  const host = make("div", "preview");
  stage.append(host);
  document.body.append(stage);
  try {
    const clean = redactCards(body).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    const { body: md, made } = await figures(clean, skipped);
    const preview = createPreview(host, { hasNote: () => true, staticView: true });
    const slow = new Promise((_, reject) => setTimeout(() => reject(new Error("render timeout")), 45000));
    await Promise.race([preview.set(md, true), slow]);
    await Promise.race([Promise.all([...host.querySelectorAll(".np-slot")].map((s) => s.plotReady)), slow]);
    await tidy(host, made, skipped, origin, exists);
    const box = document.createElement("div");
    box.append(sanitize(host, document, { origin }));
    return { html: box.innerHTML, skipped };
  } finally {
    stage.remove();
  }
}
