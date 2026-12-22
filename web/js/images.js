import { tsvGrid } from "./md-table.js";
import { invoke } from "@tauri-apps/api/core";
import { syntaxTree } from "@codemirror/language";
import { Decoration, ViewPlugin, WidgetType } from "@codemirror/view";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("images", {
  setting: "Show images in the editor",
  resize: "Resize image",
  presets: ["Auto", "Small", "Half", "Full"],
  cleanup: "Permanently delete these images? Restoring the note won’t restore them.",
  keep: "Keep images", remove: "Delete images", ok: "OK",
  failed: "Couldn’t save the image. Use PNG, JPEG, GIF, WebP or SVG up to 25 MiB.",
  cleanupFailed: "Couldn’t complete image cleanup.",
  changed: "The note changed during import. Please try again.",
  missing: "Image unavailable",
});

const syntax = /!\[([^\]\n]*)\]\(([^\s()]+)(?:\s+"([^"\n]*)")?\)/g;
const attachment = /^(?:\.\.\/)*\.attachments\/([a-f0-9]{64}\.(?:png|jpg|gif|webp|svg))$/;
const sizes = /^(?:w:(\d{1,5}%?)(?:\s+h:(\d{1,5}))?|h:(\d{1,5}))$/;
const widths = ["", "320", "50%", "100%"];

function parse(raw) {
  const match = raw.matchAll(syntax).next().value;
  if (!match || match[0] !== raw) return;
  const [, label, href, title] = match;
  const altSize = sizes.exec(label);
  const dims = sizes.exec(title) || altSize;
  return { href, name: attachment.exec(href)?.[1], alt: altSize ? "" : label,
    width: dims?.[1], height: dims?.[2] || dims?.[3], title };
}

export function rewriteImage(raw, width) {
  const p = parse(raw);
  if (!p) return raw;
  const title = p.title && !sizes.test(p.title) ? p.title : "";
  const label = p.alt;
  const spec = width ? "w:" + width : title;
  return "![" + label + "](" + p.href + (spec ? ' "' + spec + '"' : "") + ")";
}

let view, currentNote, menu, refresh;
// Keep a bounded working set for split preview rerenders. Discard on note change.
const blobs = new Map();
let cachedBytes = 0;
export function resetImages() {
  blobs.clear();
  cachedBytes = 0;
}
async function imageBlob(name) {
  if (blobs.has(name)) return blobs.get(name);
  const pending = invoke("read_image", { name }).then(bytes => {
    const ext = name.split(".")[1];
    const type = "image/" + ({jpg:"jpeg", svg:"svg+xml"}[ext] || ext);
    const blob = new Blob([bytes], { type });
    if (blobs.get(name) === pending) {
      if (cachedBytes + blob.size > 32 * 1024 * 1024 || blobs.size > 64) resetImages();
      blobs.set(name, blob);
      cachedBytes += blob.size;
    }
    return blob;
  });
  blobs.set(name, pending);
  try { return await pending; }
  catch (error) {
    if (blobs.get(name) === pending) blobs.delete(name);
    throw error;
  }
}
const nearby = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    nearby.unobserve(target);
    target.loadImage();
  }
}, { rootMargin: "400px" });

function makeImage(raw, from, lazy = false) {
  const p = parse(raw);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "note-image";
  button.dataset.image = p.name || "";   // the share renderer reads the file behind the picture
  button.setAttribute("aria-label", [TEXT.resize, p.alt].filter(Boolean).join(" · "));
  const img = document.createElement("img");
  img.alt = p.alt;
  img.draggable = false;
  if (p.width) button.style.width = p.width.endsWith("%") ? p.width : p.width + "px";
  if (p.height) img.style.height = p.height + "px";
  button.append(img);
  button.onmousedown = e => e.stopPropagation();
  button.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    menu(button, widths.map((width, i) => ({
      label: TEXT.presets[i], checked: !p.height && width === (p.width || ""),
      run() {
        const to = from + raw.length;
        if (from < 0 || to > view.state.doc.length || view.state.sliceDoc(from, to) !== raw) return;
        view.dispatch({ changes: { from, to, insert: rewriteImage(raw, width) } });
        refresh();
      },
    })));
  };
  // Only an img element consumes the bytes, including for SVG.
  button.loadImage = () => imageBlob(p.name).then(blob => {
    if (!button.isConnected) return;
    const url = URL.createObjectURL(blob);
    img.onload = img.onerror = e => {
      URL.revokeObjectURL(url);
      if (e.type === "error") img.alt = TEXT.missing;
      view.requestMeasure();
    };
    img.src = url;
  }).catch(() => { img.alt = TEXT.missing; img.src = ""; });
  if (lazy) nearby.observe(button); else button.loadImage();
  return button;
}

export function previewImage(raw, esc) {
  return parse(raw)?.name ? '<span data-note-image="' + esc(raw) + '"></span>' : null;
}

export function hydrateImages(host, md, eager = false) {
  if (!eager) nearby.disconnect();
  const pending = [];
  let offset = 0;
  for (const slot of host.querySelectorAll("[data-note-image]")) {
    const raw = slot.dataset.noteImage;
    const from = md.indexOf(raw, offset);
    const image = makeImage(raw, from, true);
    slot.replaceWith(image);
    if (eager) { nearby.unobserve(image); pending.push(image.loadImage()); }
    offset = from + raw.length;
  }
  return pending;
}

class ImageWidget extends WidgetType {
  constructor(raw, from) { super(); this.raw = raw; this.from = from; }
  eq(other) { return this.raw === other.raw && this.from === other.from; }
  toDOM() { return makeImage(this.raw, this.from); }
}
function widgets(v) {
  const ranges = [];
  for (const { from, to } of v.visibleRanges) {
    syntaxTree(v.state).iterate({ from, to, enter(node) {
      if (node.name !== "Image" || node.from < from || node.from >= to) return;
      const raw = v.state.sliceDoc(node.from, node.to);
      if (parse(raw)?.name) {
        const widget = new ImageWidget(raw, node.from);
        ranges.push(Decoration.widget({ widget, side: 1 }).range(node.to));
      }
      return false;
    } });
  }
  return Decoration.set(ranges);
}
export const imageWidgets = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = widgets(v); }
  update(u) {
    if (u.docChanged || u.viewportChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) this.decorations = widgets(u.view);
  }
}, { decorations: p => p.decorations });

function promptImages(message, names = []) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "image-dialog";
    dialog.textContent = message;
    dialog.setAttribute("aria-label", message);
    const list = document.createElement("ul");
    for (const name of names) {
      const row = document.createElement("li");
      row.textContent = name;
      list.append(row);
    }
    dialog.append(list);
    for (const label of names.length ? [TEXT.keep, TEXT.remove] : [TEXT.ok]) {
      const button = document.createElement("button");
      button.className = "btn";
      button.textContent = label;
      button.onclick = () => dialog.close(label);
      dialog.append(button);
    }
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === TEXT.remove); };
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function offerCleanup(id) {
  try {
    const names = await invoke("image_cleanup", { id, remove: [] });
    if (names.length && await promptImages(TEXT.cleanup, names))
      await invoke("image_cleanup", { id, remove: names });
  } catch { await promptImages(TEXT.cleanupFailed); }
}

async function insertFiles(files, from, to) {
  const note = currentNote();
  const doc = view.state.doc;
  if (!note || note.trashed) return;
  const prefix = "../".repeat(note.folder.split("/").filter(Boolean).length);
  const links = [];
  for (const file of files) {
    const label = file.name.replace(/[\[\]\\\r\n]/g, " ");
    const image = file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name);
    try {
      const name = file.size && file.size <= 25 * 1024 * 1024 &&
        await invoke("save_image", new Uint8Array(await file.arrayBuffer()));
      if (name) links.push("![" + label + "](" + prefix + ".attachments/" + name + ")");
      else if (image) await promptImages(TEXT.failed);
      else links.push("[" + label + "](" + encodeURIComponent(file.name).replaceAll("(", "%28").replaceAll(")", "%29") + ")");
    } catch { await promptImages(TEXT.failed); }
  }
  if (!links.length) return;
  if (currentNote()?.id !== note.id || doc !== view.state.doc) return promptImages(TEXT.changed);
  const insert = links.join("\n");
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
  view.focus();
}

export function initImages(editorView, current, showMenu, refreshPreview) {
  refresh = refreshPreview;
  view = editorView;
  currentNote = current;
  menu = showMenu;
  for (const type of ["paste", "dragover", "drop"]) {
    view.dom.addEventListener(type, e => {
      const data = e.clipboardData || e.dataTransfer;
      if (!data || (!data.files.length && !data.types.includes("Files"))) return;
      if (type === "paste" && tsvGrid(data.getData?.("text/plain"))) return;   // spreadsheet cells come with a picture of themselves
      e.preventDefault();
      e.stopPropagation();
      if (type === "dragover") { data.dropEffect = "copy"; return; }
      const pos = type === "drop" ? view.posAtCoords({ x: e.clientX, y: e.clientY }, false) : null;
      const { from, to } = view.state.selection.main;
      void insertFiles([...data.files], pos ?? from, pos ?? to);
    }, true);
  }
}

export async function imageSelftest(check, preview) {
  check("image title dimensions", parse('![map](x.png "w:320 h:240")').height === "240");
  check("image alt dimensions", parse("![w:320 h:240](x.png)").width === "320");
  check("image auto", rewriteImage('![map](x.png "w:320 h:240")', "") === "![map](x.png)");
  check("image half", rewriteImage("![w:320 h:240](x.png)", "50%") === '![](x.png "w:50%")');
  check("image small", rewriteImage("![map](x.png)", "320") === '![map](x.png "w:320")');

  const original = view.state.doc.toString();
  try {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"><rect width="12" height="8"/></svg>';
    const file = new File([svg], "map.svg", { type: "image/svg+xml" });
    view.dispatch({ selection: { anchor: 0, head: original.length } });
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [file, new File(["hello"], "a b.txt")] } });
    view.contentDOM.dispatchEvent(paste);
    for (let i = 0; i < 80 && view.state.doc.toString() === original; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    check("image paste intercepted", paste.defaultPrevented);
    const md = view.state.doc.toString();
    check("image insert and file link", md.startsWith("![map.svg](") && md.endsWith("[a b.txt](a%20b.txt)"));
    preview.set(md, true);
    const button = document.querySelector("#preview .note-image");
    for (let i = 0; i < 50 && !button?.firstChild.naturalWidth; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    check("image bytes render in preview", button?.firstChild.naturalWidth === 12);
    check("inline image widget", !!view.dom.querySelector(".note-image"));
    view.dispatch({ changes: { from: 0, insert: "`" } });
    view.dispatch({ changes: { from: md.indexOf("\n") + 1, insert: "`" } });
    check("inline code hides the widget", !view.dom.querySelector(".note-image"));
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: md } });
    button?.click();
    document.querySelectorAll("#menu .menu-item")[1]?.click();
    check("resize menu edits source", view.state.doc.toString().includes('"w:320"'));
    const rect = view.contentDOM.getBoundingClientRect();
    const drop = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: rect.left + 2, clientY: rect.top + 2 });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [file] } });
    view.contentDOM.dispatchEvent(drop);
    for (let i = 0; i < 80 && view.state.doc.toString().split(".attachments/").length < 3; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    check("image drop inserts second reference", drop.defaultPrevented && view.state.doc.toString().split(".attachments/").length === 3);
  } finally {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: original } });
    preview.set(original, true);
  }
}
