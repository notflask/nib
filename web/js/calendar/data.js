// Reading and writing the calendar's lines through the app's backend. No view here: a home page can use
// eventsAndTasksBetween() on its own.
import { invoke } from "@tauri-apps/api/core";
import { api } from "../api.js";
import { applyPatch, itemsBetween, splice } from "./model.js";

export const loadItems = () => invoke("calendar_scan");
/** Every checkbox task, dated or not. */
export const loadTasks = () => invoke("tasks_scan");
/** Events and dated tasks between two dates ("YYYY-MM-DD", inclusive), one entry per occurrence. See itemsBetween. */
export const eventsAndTasksBetween = async (from, to) => itemsBetween(await loadItems(), from, to);

/**
 * Writer over the app's save path. host: { flush, unsaved(), current() -> open note id, editor, exclusive(fn),
 * upsert(meta), notes(), refresh(), readOnly() }.
 */
export function createStore(host) {
  const undo = [];

  // change(body) -> patch from splice(), or null when the lines are not what was shown: then nothing is written.
  async function edit(id, change) {
    if (host.readOnly()) return null;
    await host.flush();
    if (host.unsaved()) throw new Error("unsaved");
    if (id === host.current()) { // the open note: a normal editor change, so undo and autosave work
      const patch = change(host.editor().getDoc());
      if (!patch) return null;
      host.editor().replaceRange(patch.from, patch.to, patch.text);
      await host.flush();
      if (host.unsaved()) throw new Error("unsaved");
      return patch;
    }
    return host.exclusive(async () => {
      await api.rescan(host.current()); // see changes from outside first
      const { body } = await api.read(id);
      const patch = change(body);
      if (!patch) return null;
      try {
        host.upsert(await api.write(id, applyPatch(body, patch), body)); // refused if the file moved on since we read it
      } catch (e) {
        if (/conflict/i.test(String(e))) return null;
        throw e;
      }
      return patch;
    });
  }

  /** ops: [[noteId, spliceSpec]]. Returns false (and changes nothing further) when a line has changed meanwhile. */
  async function apply(ops, remember = true) {
    const done = [];
    for (const [id, spec] of ops) {
      const patch = await edit(id, (body) => splice(body, spec));
      if (!patch) return false;
      done.unshift([id, patch.undo]);
    }
    if (remember) { undo.push(done); if (undo.length > 50) undo.shift(); }
    return true;
  }

  const lines = (item, add) => [item.note, { at: item.line, old: [item.raw], add }];

  /** The note new entries go to; created only now, at the first entry. target: { id } | { name } | { daily: date } */
  async function resolve(target) {
    const live = host.notes();
    if (target.id != null && live.some((n) => n.id === target.id)) return target.id;
    const title = target.daily || target.name;
    const folder = target.daily ? "daily" : "";
    const same = live.filter((n) => n.title === title);
    const found = same.find((n) => n.folder === folder) || (!target.daily && same[0]);
    if (found) return found.id;
    // the same shape the daily-note plugin creates
    const id = await api.create(folder, title);
    if (target.daily) {
      await api.write(id, `# ${title}\n\n`, (await api.read(id)).body);
      await api.setTags(id, ["daily"]);
    }
    await host.refresh();
    return id;
  }

  return {
    edit, apply, resolve,
    replace: (item, ...add) => apply([lines(item, add)]),
    remove: (item) => apply([lines(item, [])]),
    append: async (target, add) => apply([[await resolve(target), { add }]]),
    canUndo: () => undo.length > 0,
    async undo() {
      const ops = undo.pop();
      return ops ? apply(ops, false) : false;
    },
  };
}
