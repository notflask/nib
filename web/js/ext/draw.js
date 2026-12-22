// Drawing (extension): ```nib-draw blocks hold a small JSON scene. They render as SVG in the preview and below the block in the editor;
// the whiteboard editor (ext/draw-editor.js) is a separate lazy chunk that opens in a glass overlay.
import { findFences } from "../extensions.js";
import { PALETTE, parseScene, picture } from "./draw-model.js";
import { emptyInk, inkPicture, isInkSource, parseInk } from "./ink-model.js";
import { diffChange } from "../ext-host.js";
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
  insertInk: "Insert handwriting",
  inkSlash: "Handwriting",
  inkSlashHint: "Apple Pencil",
  editInk: "Write",
  editInkCommand: "Edit handwriting",
  invalidInk: "This handwriting page is invalid or too large.",
  noteClosed: "Handwriting could not be saved: the note is no longer open",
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

  // ── handwriting ──
  const blocks = () => findFences(api.note.body(), LANG).map((f) => ({ ...f, source: api.note.body().slice(f.from, f.to) }));
  const append = (text, pos) => {
    const body = api.note.body();
    // after the line with the caret, and never inside another fenced block
    let at = pos == null ? body.length : Math.min(pos, body.length);
    const inside = findFences(body, "").find((f) => at > f.fenceFrom && at <= f.fenceTo);
    if (inside) at = inside.fenceTo;
    else if (at < body.length && at > 0 && body[at - 1] !== "\n") { const n = body.indexOf("\n", at); at = n < 0 ? body.length : n; }
    const lead = at === 0 || body.slice(0, at).endsWith("\n\n") ? "" : body[at - 1] === "\n" ? "\n" : "\n\n";
    const tail = body.slice(at).startsWith("\n") ? "" : "\n";
    api.note.replaceRange(at, at, lead + "```" + LANG + "\n" + text + "\n```" + tail);
  };

  /** Open the page for block `index` (source = what it holds now), or for a new block at `pos` (source = null). */
  const writeInk = async (index, source, pos) => {
    const doc = source == null ? emptyInk() : parseInk(source);
    if (!doc) { api.toast(TEXT.invalidInk); return; }
    const noteId = api.note.id();
    let last = source; // what our block holds in the note; that is how it is found again after other edits
    const m = await import("./ink-editor.js");
    m.openInkEditor(api, doc, (text, strokes) => {
      if (api.note.id() !== noteId) { api.toast(TEXT.noteClosed); return false; }
      const all = blocks();
      // the preview hands a block over without its last line break, the fence finder with it
      const same = (b) => b?.source.trimEnd() === last.trimEnd();
      const block = last == null ? null : same(all[index]) ? all[index] : all.find(same);
      if (block) {
        const change = diffChange(block.source, text + "\n");
        api.note.replaceRange(block.from + change.from, block.from + change.to, change.insert);
      } else {
        if (last == null && !strokes) return true; // nothing written: no block
        append(text, last == null ? pos : null); // or the block vanished (synced away): keep the writing at the end
      }
      last = text + "\n";
      const now = blocks();
      index = now.findIndex((b) => b.source.trimEnd() === text);
      return true;
    });
  };
  const newInk = (pos = api.note.cursor()) => {
    if (api.note.id() == null) return;
    writeInk(-1, null, pos);
  };

  const previews = new WeakMap();
  const view = (source, ctx) => {
    const cache = ctx.host && previews.get(ctx.host);
    const cached = cache?.[ctx.index];
    const ink = isInkSource(source);
    const key = [source, TEXT.invalid, TEXT.empty, TEXT.edit, TEXT.editInk].join("\0");
    if (cached?.key === key && !cached.wrap.isConnected) return cached.wrap;
    const wrap = document.createElement("div");
    wrap.className = "nd-block";
    if (ink) {
      const doc = parseInk(source);
      wrap.classList.add("nd-ink");
      if (!doc) {
        const m = document.createElement("div");
        m.className = "pv-error"; m.textContent = TEXT.invalidInk;
        wrap.append(m);
      } else {
        wrap.append(inkPicture(doc));
        const open = () => { if (!wrap.closest(".pr-slide, .pr-thumb-slide")) writeInk(ctx.index, source); };
        const b = document.createElement("button");
        b.type = "button"; b.className = "nd-edit"; b.textContent = TEXT.editInk;
        b.addEventListener("mousedown", (e) => e.stopPropagation());
        b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); open(); });
        wrap.append(b);
        // a tap with a finger or the pen opens the page; a mouse needs a double click
        let kind = "mouse";
        wrap.addEventListener("pointerdown", (e) => (kind = e.pointerType));
        wrap.addEventListener("click", (e) => { if (kind !== "mouse") { e.stopPropagation(); open(); } });
        wrap.addEventListener("dblclick", open);
      }
      return remember(ctx, cache, key, wrap);
    }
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
    return remember(ctx, cache, key, wrap);
  };
  const remember = (ctx, cache, key, wrap) => {
    if (ctx.host) {
      const entries = cache || [];
      entries[ctx.index] = { key, wrap };
      previews.set(ctx.host, entries);
    }
    return wrap;
  };
  // a handwriting block is unreadable as text, so the editor shows only its picture
  api.registerBlockRenderer(LANG, { preview: view, editorWidget: true, replaces: (source) => isInkSource(source) && source.trimEnd().endsWith("]}") });

  const insertNew = (pos) => {
    let last = null; // once inserted, later autosaves rewrite that block instead of adding another
    openEditor([], (text) => {
      const mine = last != null && blocks().find((b) => b.source.trimEnd() === last);
      if (mine) api.note.replaceRange(mine.from, mine.to, text + "\n");
      else {
        const block = "```" + LANG + "\n" + text + "\n```\n";
        if (pos == null) api.note.insertAtCursor("\n" + block);
        else api.note.replaceRange(pos, pos, block);
      }
      last = text;
    });
  };
  api.registerCommand({ id: "insert", title: TEXT.insert, icon: "pen", run: () => insertNew(null) });
  api.registerSlash({ id: "draw", label: TEXT.slash, detail: TEXT.slashHint, run: (_view, pos) => insertNew(pos) });
  const first = (ink) => blocks().findIndex((b) => isInkSource(b.source) === ink);
  api.registerCommand({
    id: "edit", title: TEXT.edit, icon: "pen",
    when: () => first(false) >= 0,
    run: () => { const i = first(false); if (i >= 0) editBlock(i, blocks()[i].source); },
  });
  const canWrite = () => api.note.id() != null && !api.note.meta()?.trashed;
  api.registerCommand({ id: "ink", title: TEXT.insertInk, icon: "scribble", when: canWrite, run: () => newInk() });
  api.registerCommand({
    id: "ink-edit", title: TEXT.editInkCommand, icon: "scribble",
    when: () => first(true) >= 0,
    run: () => { const i = first(true); if (i >= 0) writeInk(i, blocks()[i].source); },
  });
  api.registerSlash({ id: "ink", label: TEXT.inkSlash, detail: TEXT.inkSlashHint, run: (_view, pos) => newInk(pos) });
  api.registerToolbarButton({ id: "ink", title: TEXT.insertInk, icon: "scribble", when: canWrite, run: () => newInk() });
}
