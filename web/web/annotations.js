// Annotation records of the web vault (desktop: src-tauri/src/annot.rs). See docs/annotations.md.
import { DIR, ID_RE, isPath, merge, serialize } from "../js/ext/annot-core.js";
import { md5 } from "./vault-core.js";

const parse = (text) => { try { const v = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; } };

/** `items` is null when nothing changed since the stamp `since`. */
export function list(vault, since) {
  const paths = [...vault.files.keys()].filter(isPath).sort();
  const stamp = `${vault.name}:${md5(paths.map((p) => p + "\0" + vault.readText(p)).join("\0"))}`;
  const items = stamp === since ? null : paths.map((p) => { const v = parse(vault.readText(p)); return v && p === `${DIR}${v.id}.json` ? v : null; }).filter(Boolean);
  return { root: vault.name, stamp, items };
}

/** Saves a record, merged with what is stored, so an edit made meanwhile (a sync) is kept. */
export function save(vault, item) {
  if (!item || !ID_RE.test(item.id) || typeof item.note !== "string" || typeof item.quote !== "string") throw new Error("invalid annotation");
  const path = `${DIR}${item.id}.json`;
  const text = vault.readText(path);
  const old = text == null ? null : parse(text);
  if (text != null && !old) throw new Error("the stored annotation cannot be read; it was not overwritten");
  const merged = old ? merge(old, item) : item;
  vault.writeText(path, serialize(merged));
  return merged;
}
