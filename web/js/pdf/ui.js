// "Export as PDF": the dialog, and the work behind it — read the notes, convert them (markdown.js), let the bundled
// Typst compiler check every formula and build the PDF, then hand it to the save dialog (desktop) or the share
// sheet (web). Everything happens on this device.
import { invoke } from "@tauri-apps/api/core";
import { api } from "../api.js";
import { i18nObject, getLanguage, locale } from "../i18n.js";
import { mathConfig } from "../math-render.js";
import { parseLatexMacros } from "../latex-macros.js";
import { requestTypst, typstPdf } from "../typst/engine.js";
import { parseScene, picture, PALETTE } from "../ext/draw-model.js";
import { convert, assemble } from "./markdown.js";
import { exportOptions } from "../extensions.js";
import { prelude, front, PAPERS, SIZES } from "./style.js";

export const TEXT = i18nObject("pdf-export", {
  title: "Export as PDF", close: "Close",
  theme: "Colours", light: "Light", dark: "Dark",
  paper: "Paper", size: "Font size",
  toc: "Table of contents", numbered: "Numbered headings", boxes: "Boxes from headings such as “Theorem” or “Proof”",
  create: "Create PDF", working: "Typesetting…", save: "Save PDF", saved: "Saved", ready: "The PDF is ready.",
  formulas: "These formulas could not be converted. The PDF shows their source instead:",
  unrendered: "Diagrams and plots are included as their source:",
  images: "Some pictures could not be included.",
  preamble: "Your Typst definitions have an error and were left out:",
  empty: "There is nothing to export.",
  failed: "Could not create the PDF",
});

const WEB = typeof __WEB__ !== "undefined" && __WEB__;
const KEY = "pdf.options";
const DEFAULTS = { dark: false, paper: "a4", size: 11, toc: true, numbered: true, boxes: true };
const loadOptions = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { ...DEFAULTS }; } };

/** A nib-draw block as a standalone SVG in the PDF's colours. */
function drawingSvg(code, dark) {
  const list = parseScene(code);
  if (!list) return null;
  const root = picture(list);
  const [, , w, h] = root.getAttribute("viewBox").split(" ").map(Number);
  root.setAttribute("width", Math.round(w * 0.75));
  root.setAttribute("height", Math.round(h * 0.75));
  const css = getComputedStyle(document.documentElement);
  const colour = Object.fromEntries(PALETTE.map((key) => [key, key === "ink" ? (dark ? "#e4e1da" : "#111111") : css.getPropertyValue("--" + key).trim() || "#888888"]));
  return new XMLSerializer().serializeToString(root)
    .replace(/var\(--([\w-]+)\)/g, (all, key) => colour[key] || "#888888")
    .replace(/font-family="sans-serif"/g, 'font-family="New Computer Modern"');
}

/** scope: { id } for one note, { folder } for a notebook. */
export async function collect({ id = null, folder = null }) {
  const metas = (await api.list()).filter((n) => !n.trashed && (id == null ? n.folder === folder || n.folder.startsWith(folder + "/") : n.id === id));
  metas.sort((a, b) => a.folder.localeCompare(b.folder) || a.title.localeCompare(b.title, undefined, { numeric: true }));
  const notes = [];
  for (const m of metas) notes.push({ title: m.title, folder: m.folder, body: (await api.read(m.id)).body });
  return notes;
}

/**
 * notes + dialog options -> { pdf: Uint8Array, problems, unrendered, lostImages, preambleError }.
 * `math` defaults to the Math settings.
 */
export async function buildPdf(notes, options, title, math = mathConfig()) {
  let preamble = math.preambleTypst || "", preambleError = "";
  const head = () => prelude({ dark: options.dark, paper: options.paper, size: options.size, lang: getLanguage(), preamble });
  if (preamble.trim()) {
    try { await typstPdf(head(), {}); } catch (e) { preambleError = e.message; preamble = ""; }
  }
  const doc = convert(notes, {
    mathMode: math.mode, macros: parseLatexMacros(math.preambleLatex), numberedEquations: math.numbering, preamble,
    boxHeadings: options.boxes, title, dark: options.dark, drawing: (lang, code) => drawingSvg(code, options.dark),
  });
  // every formula is compiled on its own first: one that Typst rejects must not stop the document
  const jobs = doc.formulas.map((f, i) => ({ f, i })).filter(({ f }) => !f.problem);
  const results = await Promise.all(requestTypst(jobs.map(({ f }) => ({ expr: f.typ.trim(), display: f.display, color: "#000000", preamble }))));
  const failed = new Map();
  results.forEach((r, k) => { if (r?.error) failed.set(jobs[k].i, r.error); });
  const { body, problems } = assemble(doc, failed);

  const files = {};
  let lostImages = false;
  for (const name of doc.images) {
    try { files["/img/" + name] = new Uint8Array(await invoke("read_image", { name })); }
    catch { lostImages = true; }
  }
  for (const name of doc.images) if (!files["/img/" + name]) files["/img/" + name] = new Uint8Array(0);   // framed as missing
  for (const [path, svg] of doc.drawings) files[path] = new TextEncoder().encode(svg);
  const date = new Date().toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });
  const source = head() + front({ title: doc.title, date, toc: options.toc, numbered: options.numbered }) + "\n" + body;
  const out = await typstPdf(source, files);
  return { pdf: out.pdf, problems, unrendered: [...doc.unrendered], lostImages: lostImages || out.dropped.length > 0, preambleError, source };
}

/** Desktop: the native save dialog. Web: the share sheet, or a download. Resolves to where it went, or null. */
const savePdf = (pdf, name) => invoke("save_pdf", pdf, { headers: { name: btoa(String.fromCharCode(...new TextEncoder().encode(name))) } });

function el(parent, tag, text = "", cls = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}

export function openPdfExport(scope, { flush } = {}) {
  const o = loadOptions();
  const d = el(document.body, "dialog", "", "rev-panel pdf-panel");
  d.setAttribute("aria-label", TEXT.title);
  const top = el(d, "header", "", "sheet-head");
  el(top, "strong", TEXT.title);
  el(top, "button", TEXT.close, "rev-action").onclick = () => d.close();
  d.onkeydown = (e) => e.stopPropagation();
  d.onclose = () => d.remove();

  const form = el(d, "div", "", "pdf-form");
  const controls = {};
  const choice = (key, label, values) => {
    const row = el(form, "label", "", "pdf-row");
    el(row, "span", label);
    const s = el(row, "select");
    for (const [value, text] of values) el(s, "option", text).value = String(value);
    s.value = String(o[key]);
    controls[key] = () => (key === "dark" ? s.value === "true" : key === "size" ? Number(s.value) : s.value);
  };
  choice("dark", TEXT.theme, [[false, TEXT.light], [true, TEXT.dark]]);
  choice("paper", TEXT.paper, PAPERS.map((p) => [p, p === "us-letter" ? "US Letter" : p.toUpperCase()]));
  choice("size", TEXT.size, SIZES.map((s) => [s, s + " pt"]));
  for (const key of ["toc", "numbered", "boxes"]) {
    const row = el(form, "label", "", "pdf-check");
    const box = el(row, "input");
    box.type = "checkbox";
    box.checked = !!o[key];
    el(row, "span", TEXT[key]);
    controls[key] = () => box.checked;
  }

  // what extensions can add to the text (annotations): asked for every time, never remembered
  const extras = exportOptions().map((x) => ({ x, boxes: x.options.map((opt) => {
    const line = el(form, "label", "", "pdf-check");
    const box = el(line, "input");
    box.type = "checkbox";
    el(line, "span", opt.label);
    return [opt.key, box];
  }) }));
  const withExtras = (note) => extras.reduce((n, { x, boxes }) => {
    const flags = Object.fromEntries(boxes.map(([k, box]) => [k, box.checked]));
    return Object.values(flags).some(Boolean) ? { ...n, body: x.apply(n, flags) } : n;
  }, note);

  const row = el(d, "div", "", "rev-row");
  const create = el(row, "button", TEXT.create, "rev-action pdf-create");
  const save = el(row, "button", TEXT.save, "rev-action pdf-save");
  save.hidden = true;
  const out = el(d, "div", "", "pdf-status");
  out.setAttribute("role", "status");

  let made = null, name = "", stale = 0;
  form.onchange = () => { stale++; made = null; save.hidden = true; create.hidden = false; out.replaceChildren(); };
  const fail = (e) => { out.replaceChildren(); el(out, "p", TEXT.failed); el(out, "p", String(e?.message || e), "pdf-detail"); };
  const store = async () => {
    const where = await savePdf(made, name);
    if (!where) return;
    if (!out.querySelector(".pdf-saved")) el(out, "p", "", "pdf-saved");
    out.querySelector(".pdf-saved").textContent = `${TEXT.saved}: ${where}`;
  };
  create.onclick = async () => {
    const options = Object.fromEntries(Object.entries(controls).map(([k, read]) => [k, read()]));
    localStorage.setItem(KEY, JSON.stringify(options));
    const mine = ++stale;
    create.disabled = true;
    out.replaceChildren();
    el(out, "p", TEXT.working);
    try {
      await flush?.();
      const notes = await collect(scope);
      if (!notes.length) throw new Error(TEXT.empty);
      name = scope.folder?.split("/").pop() || notes[0].title;
      const result = await buildPdf(notes.map(withExtras), options, scope.folder?.split("/").pop());
      if (mine !== stale || !d.open) return;
      made = result.pdf;
      out.replaceChildren();
      el(out, "p", TEXT.ready);
      if (result.problems.length) {
        el(out, "p", TEXT.formulas);
        const list = el(out, "ul");
        for (const p of result.problems.slice(0, 30)) {
          const item = el(list, "li");
          el(item, "code", p.formula.slice(0, 120));
          el(item, "span", " — " + p.reason);
        }
      }
      if (result.unrendered.length) el(out, "p", `${TEXT.unrendered} ${result.unrendered.join(", ")}`);
      if (result.lostImages) el(out, "p", TEXT.images);
      if (result.preambleError) el(out, "p", `${TEXT.preamble} ${result.preambleError}`);
      create.hidden = true;
      save.hidden = false;
      // the desktop save dialog opens at once; a browser only allows sharing from a click, so there it is the button
      if (!WEB) await store();
    } catch (e) { if (mine === stale) fail(e); }
    finally { create.disabled = false; }
  };
  save.onclick = () => store().catch(fail);
  d.showModal();
  return d;
}

export async function pdfSelftest(check) {
  const png = "![gone](.attachments/" + "0".repeat(64) + ".png)";
  const body = `# T\n\n## Definition (x)\n\nText $a^2$ #panic()\n\n## Proof\n\n$$\n\\sum_{k=1}^n k\n$$\n\n$\\ce{H2O}$\n\n${png}`;
  const r = await buildPdf([{ title: "T", body }], { ...DEFAULTS }, undefined, { mode: "latex", preambleLatex: "", preambleTypst: "", numbering: true });
  check("pdf export makes a PDF", new TextDecoder().decode(r.pdf.subarray(0, 5)) === "%PDF-" && r.pdf.length > 2000);
  check("pdf export reports what LaTeX cannot convert", r.problems.length === 1 && r.problems[0].reason === "\\ce");
  check("pdf export survives a missing picture", r.lostImages);
}
