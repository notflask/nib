// Smart folders in the sidebar: loading, live contents, and their menu. The dialog is in editor.js (loaded on first use).
import { invoke } from "@tauri-apps/api/core";
import { icon } from "../icons.js";
import { i18nObject, tx } from "../i18n.js";
import { toast } from "../toast.js";
import { joinQuery, list, move, newId, parse, remove, serialize, splitQuery, upsert } from "./model.js";

export const TEXT = i18nObject("smart", {
  title: "Smart folders", create: "New smart folder", save: "Save search as smart folder", edit: "Edit smart folder",
  change: "Edit…", up: "Move up", down: "Move down", remove: "Delete", removed: "Smart folder deleted",
  failed: "Could not save the smart folders", readOnly: "This vault is read-only here",
});

/** host: { showMenu, changed(), selected(), pick(key), includes(noteId), readOnly() } */
export function createSmart(host) {
  let text = null, doc = parse(null).doc, timer = 0, seq = 0, shown = "";
  const hits = new Map(); // folder id -> Set of note ids

  const folders = () => list(doc);
  const find = (id) => folders().find((f) => f.id === id);
  const ids = (id) => [...(hits.get(id) || [])].filter((n) => host.includes(n));
  const signature = () => JSON.stringify(folders().map((f) => [f, ids(f.id)]));

  async function load() {
    const run = ++seq;
    const next = await invoke("smart_read");
    const parsed = parse(next);
    const found = await Promise.all(list(parsed.doc).map(async (f) => [f.id, new Set(f.query.trim() ? (await invoke("search", { query: f.query })).map((h) => h.id) : [])]));
    if (run !== seq) return;
    text = next;
    doc = parsed.doc;
    hits.clear();
    for (const [id, set] of found) hits.set(id, set);
    const sig = signature();
    if (sig === shown) return;
    shown = sig;
    if (host.selected().startsWith("smart:") && !find(host.selected().slice(6))) host.pick("all");
    else host.changed();
  }

  /** change(doc) -> doc. Applied again to the newest file when it moved on since it was read. */
  async function save(change) {
    if (host.readOnly()) { toast(TEXT.readOnly, { kind: "error" }); return false; }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await invoke("smart_write", { json: serialize(change(doc)), base: text });
        await load();
        return true;
      } catch (e) {
        if (!/conflict/i.test(String(e))) { console.error(e); break; }
        await load();
      }
    }
    toast(TEXT.failed, { kind: "error" });
    return false;
  }

  async function edit(folder, query = "") {
    const { openEditor } = await import("./editor.js");
    openEditor({
      folder, ...splitQuery(folder?.query ?? query),
      count: async (q) => (q.trim() ? (await invoke("search", { query: q })).filter((h) => host.includes(h.id)).length : 0),
      onSave: async ({ name, icon: glyph, query: q, days }) => {
        const id = folder?.id || newId();
        if (!(await save((d) => upsert(d, { id, name, icon: glyph, query: joinQuery(q, days) })))) return false;
        if (!folder) host.pick("smart:" + id);
        return true;
      },
      onDelete: folder && (() => drop(folder.id)),
    });
  }

  async function drop(id) {
    const at = doc.folders.findIndex((f) => f?.id === id), old = doc.folders[at];
    if (!old || !(await save((d) => remove(d, id)))) return;
    toast(TEXT.removed, {
      icon: "trash",
      action: { label: tx("Undo"), run: () => save((d) => { const all = d.folders.filter((f) => f?.id !== id); all.splice(at, 0, old); return { ...d, folders: all }; }) },
    });
  }

  return {
    load,
    /** Coalesces the refreshes that follow saves and rescans. */
    refresh() { clearTimeout(timer); timer = setTimeout(() => load().catch((e) => console.error(e)), 300); },
    edit,
    has: (id, noteId) => !!hits.get(id)?.has(noteId),
    name: (id) => find(id)?.name || "",
    rows: () => folders().map((f) => ({ key: "smart:" + f.id, label: f.name, glyph: icon(f.icon), count: ids(f.id).length })),
    menu(anchor, id) {
      const all = folders(), at = all.findIndex((f) => f.id === id);
      if (at < 0) return;
      host.showMenu(anchor, [
        { label: TEXT.change, icon: icon("sliders", 15), run: () => edit(all[at]) },
        at > 0 && { label: TEXT.up, icon: icon("arrowUp", 15), run: () => save((d) => move(d, id, -1)) },
        at < all.length - 1 && { label: TEXT.down, icon: icon("arrowDown", 15), run: () => save((d) => move(d, id, 1)) },
        { sep: true },
        { label: TEXT.remove, icon: icon("trash", 15), run: () => drop(id) },
      ].filter(Boolean));
    },
  };
}
