// Drawing (extension): ```nib-draw blocks hold a small JSON scene. They render as SVG in the preview and below the block in the editor;
// the whiteboard editor (ext/draw-editor.js) is a separate lazy chunk that opens in a glass overlay.
import { findFences } from "../extensions.js";
import { PALETTE, parseScene, picture } from "./draw-model.js";
import { i18nObject, f, tx, txn } from "../i18n.js";

export const TEXT = i18nObject("draw", {
  insert: "Insert drawing",
  slash: "Drawing",
  slashHint: "Whiteboard",
  edit: "Edit drawing",
  empty: "Empty drawing",
  invalid: "This drawing is invalid or over the size limits (1 MiB, 500 elements, 20,000 points).",
  title: "Drawing",
  tooLarge: "Drawing is too large to save",
});
export { PALETTE };

const LANG = "nib-draw";

export function activate(api) {
  const openEditor = async (scene, onSave) => {
    const m = await import("./draw-editor.js");
    m.openDrawEditor(api, scene, onSave);
  };

  const editBlock = (index, source) => {
    const scene = source.trim() ? parseScene(source) : [];
    if (!scene) { api.toast(TEXT.invalid); return; }
    openEditor(scene, (text) => api.note.replaceBlock(LANG, index, text + "\n"));
  };

  const previews = new WeakMap();
  const view = (source, ctx) => {
    const cache = ctx.host && previews.get(ctx.host);
    const cached = cache?.[ctx.index];
    const key = [source, TEXT.invalid, TEXT.empty, TEXT.edit].join("\0");
    if (cached?.key === key && !cached.wrap.isConnected) return cached.wrap;
    const wrap = document.createElement("div");
    wrap.className = "nd-block";
    const scene = source.trim() ? parseScene(source) : [];
    if (!scene) {
      wrap.innerHTML = "";
      const m = document.createElement("div");
      m.className = "pv-error"; m.textContent = TEXT.invalid;
      wrap.append(m);
    } else if (!scene.length) {
      const m = document.createElement("div");
      m.className = "nd-empty"; m.textContent = TEXT.empty;
      wrap.append(m);
    } else wrap.append(picture(scene));
    if (scene) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "nd-edit"; b.textContent = TEXT.edit;
      b.addEventListener("mousedown", (e) => e.stopPropagation());
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); editBlock(ctx.index, source); });
      wrap.append(b);
      wrap.addEventListener("dblclick", () => editBlock(ctx.index, source));
    }
    if (ctx.host) {
      const entries = cache || [];
      entries[ctx.index] = { key, wrap };
      previews.set(ctx.host, entries);
    }
    return wrap;
  };
  api.registerBlockRenderer(LANG, { preview: view, editorWidget: true });

  const insertNew = (pos) => openEditor([], (text) => {
    const block = "```" + LANG + "\n" + text + "\n```\n";
    if (pos == null) api.note.insertAtCursor("\n" + block);
    else api.note.replaceRange(pos, pos, block);
  });
  api.registerCommand({ id: "insert", title: TEXT.insert, icon: "pen", run: () => insertNew(null) });
  api.registerSlash({ id: "draw", label: TEXT.slash, detail: TEXT.slashHint, run: (_view, pos) => insertNew(pos) });
  api.registerCommand({
    id: "edit", title: TEXT.edit, icon: "pen",
    when: () => findFences(api.note.body(), LANG).length > 0,
    run: () => { const f = findFences(api.note.body(), LANG)[0]; if (f) editBlock(0, api.note.body().slice(f.from, f.to)); },
  });
}
