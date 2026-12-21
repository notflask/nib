// Web side of the conflict view (desktop: src-tauri/src/conflicts.rs): the common ancestors the sync engine keeps,
// reading and applying a conflict, and the list of changes still waiting to be uploaded.
import { md5 } from "./vault-core.js";

const DIR = ".nib/merge-base/";

/** Before a sync pass resolves a conflict: the ancestor moves next to the Drive version that becomes the copy. */
export function keepAncestor(vault, baseMd5, theirsMd5) {
  const text = vault.readText(DIR + baseMd5);
  if (text != null) vault.writeText(DIR + "c-" + theirsMd5, text);
}

/** After a sync pass: remember the text of every note that now equals the other side. */
export function settle(vault, base) {
  const wantedSums = new Set();
  for (const [path, b] of Object.entries(base)) {
    if (!path.endsWith(".md")) continue;
    wantedSums.add(b.md5);
    if (vault.files.has(DIR + b.md5)) continue;
    const text = vault.readText(path);
    if (text != null && md5(text) === b.md5) vault.writeText(DIR + b.md5, text);
  }
  for (const p of [...vault.files.keys()]) {
    const name = p.slice(DIR.length);
    if (p.startsWith(DIR) && !name.startsWith("c-") && !wantedSums.has(name)) vault.remove(p);
  }
}

const checkPath = (p) => {
  if (typeof p !== "string" || !p.endsWith(".md") || p.split("/").some((c) => !c || c.startsWith("."))) throw new Error("invalid note path");
  return p;
};

export function readConflict(vault, { copy, original }) {
  const theirs = vault.readText(checkPath(copy));
  if (theirs == null) throw new Error("conflict copy is gone");
  return { ours: vault.readText(checkPath(original)), theirs, base: vault.readText(DIR + "c-" + md5(theirs)) };
}

/**
 * Writes the merged text to the original and moves the copy to the Trash. Both previous versions stay restorable.
 * Refuses when either file changed since it was read.
 */
export function applyConflict(vault, { copy, original, result, ours, theirs }, now = Date.now()) {
  checkPath(copy); checkPath(original);
  if (vault.readText(copy) !== theirs || vault.readText(original) !== (ours ?? null)) throw new Error("changed");
  const at = vault.notes.findIndex((n) => !n.trashed && n.path === copy);
  if (at < 0) throw new Error("conflict copy is gone");
  if (ours != null && ours !== result) {
    let slot = `.trash/conflict-${Math.floor(now / 1000)}`;
    for (let i = 2; vault.files.has(`${slot}/${original}`); i++) slot = `.trash/conflict-${Math.floor(now / 1000)}-${i}`;
    const kept = `${slot}/${original}`;
    vault.writeText(kept, ours);
    vault.notes.push(vault.makeNote(kept, true));
  }
  if (ours !== result) {
    vault.writeText(original, result);
    vault.stale = true;
    vault.rescan();
  }
  vault.trash(at);
  vault.remove(DIR + "c-" + md5(theirs));
}

/** Differences between this device and the last sync: [{ path, kind: "new" | "changed" | "deleted" }]. */
export function pendingChanges(local, base) {
  const out = [];
  for (const [path, sum] of Object.entries(local)) {
    if (!base[path]) out.push({ path, kind: "new" });
    else if (base[path].md5 !== sum) out.push({ path, kind: "changed" });
  }
  for (const path of Object.keys(base)) if (!(path in local)) out.push({ path, kind: "deleted" });
  return out.filter((c) => !c.path.startsWith(".nib/")).sort((a, b) => a.path.localeCompare(b.path));
}
