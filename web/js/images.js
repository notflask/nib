import { invoke } from "@tauri-apps/api/core";
import { Decoration, ViewPlugin, WidgetType } from "@codemirror/view";

export const TEXT = {
  setting: "Show images in the editor",
  resize: "Resize image",
  presets: ["Auto", "Small", "Half", "Full"],
  cleanup: "Permanently delete these images? Restoring the note won’t restore them.",
  keep: "Keep images", remove: "Delete images", ok: "OK",
  failed: "Couldn’t save the image. Use PNG, JPEG, GIF, WebP or SVG up to 25 MiB.",
  cleanupFailed: "Couldn’t complete image cleanup.",
  changed: "The note changed during import. Please try again.",
  missing: "Image unavailable",
};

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
  const label = title && width ? "w:" + width : p.alt;
  const spec = title || (width && "w:" + width);
  return "![" + label + "](" + p.href + (spec ? ' "' + spec + '"' : "") + ")";
}

let view, currentNote, menu, refresh;
function makeImage(raw, from) {
  const p = parse(raw);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "note-image";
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
  invoke("read_image", { name: p.name }).then(bytes => {
    if (!button.isConnected) return;
    const type = "image/" + ({jpg:"jpeg", svg:"svg+xml"}[p.name.split(".")[1]] || p.name.split(".")[1]);
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    img.onload = img.onerror = e => {
      URL.revokeObjectURL(url);
      if (e.type === "error") img.alt = TEXT.missing;
      view.requestMeasure();
    };
    img.src = url;
  }).catch(() => { img.alt = TEXT.missing; img.src = ""; });
  return button;
}

export function previewImage(raw, esc) {
  return parse(raw)?.name ? '<span data-note-image="' + esc(raw) + '"></span>' : null;
}

export function hydrateImages(host, md) {
  let offset = 0;
  for (const slot of host.querySelectorAll("[data-note-image]")) {
    const raw = slot.dataset.noteImage;
    const from = md.indexOf(raw, offset);
    slot.replaceWith(makeImage(raw, from));
    offset = from + raw.length;
  }
}

class ImageWidget extends WidgetType {
  constructor(raw, from) { super(); this.raw = raw; this.from = from; }
  eq(other) { return this.raw === other.raw && this.from === other.from; }
  toDOM() { return makeImage(this.raw, this.from); }
}
function widgets(v) {
  const ranges = [];
  for (const { from, to } of v.visibleRanges) {
    for (const m of v.state.sliceDoc(from, to).matchAll(syntax)) {
      if (!attachment.test(m[2])) continue;
      const start = from + m.index;
      ranges.push(Decoration.widget({ widget: new ImageWidget(m[0], start), side: 1 }).range(start + m[0].length));
    }
  }
  return Decoration.set(ranges);
}
export const imageWidgets = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = widgets(v); }
  update(u) {
    if (u.docChanged || u.viewportChanged) this.decorations = widgets(u.view);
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
    await insertFiles([file, new File(["hello"], "a b.txt")], 0, original.length);
    const md = view.state.doc.toString();
    check("image insert and file link", md.startsWith("![map.svg](") && md.endsWith("[a b.txt](a%20b.txt)"));
    preview.set(md, true);
    const button = document.querySelector("#preview .note-image");
    for (let i = 0; i < 50 && !button?.firstChild.naturalWidth; i++)
      await new Promise(resolve => setTimeout(resolve, 20));
    check("image bytes render in preview", button?.firstChild.naturalWidth === 12);
    check("inline image widget", !!view.dom.querySelector(".note-image"));
    button?.click();
    document.querySelectorAll("#menu .menu-item")[1]?.click();
    check("resize menu edits source", view.state.doc.toString().includes('"w:320"'));
  } finally {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: original } });
    preview.set(original, true);
  }
}
