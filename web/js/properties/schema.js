// Field types, order and select colours of one vault (`.nib/properties.json`), so a field looks the same everywhere.
// The YAML stays plain; without this file the types are guessed from the values.
import { invoke } from "@tauri-apps/api/core";
import { COLORS } from "../colors.js";

export const TYPES = ["text", "number", "date", "checkbox", "select", "multi", "url", "link"];
const BUILTIN = [
  { name: "due", type: "date" },
  { name: "priority", type: "select", options: [{ v: "high", color: "rose" }, { v: "medium", color: "amber" }, { v: "low", color: "blue" }] },
];
/** Keys that have their own controls. */
export const HIDDEN = ["status", "tags", "pinned", "kanban"];

let fields = [], generation = null, extra = {}, pending = Promise.resolve();

/** Read again when a note opens: sync or another window may have changed it. */
export async function load() {
  await pending;
  try {
    const [gen, text] = await invoke("properties_read");
    generation = gen;
    const data = JSON.parse(text || "{}");
    extra = data && typeof data === "object" ? data : {};
    fields = Array.isArray(extra.fields) ? extra.fields.filter((f) => f && typeof f.name === "string" && TYPES.includes(f.type)) : [];
  } catch { fields = []; extra = {}; }
}

function save() {
  const args = { generation, json: JSON.stringify({ ...extra, fields }, null, 1) };
  pending = pending.then(() => invoke("properties_write", args)).catch((e) => console.error(e));
}

export const all = () => [...fields, ...BUILTIN.filter((b) => !fields.some((f) => f.name === b.name))];
export const def = (name) => all().find((f) => f.name === name);

function own(name, type) {
  let f = fields.find((x) => x.name === name);
  if (!f) fields.push((f = structuredClone(def(name) || { name, type })));
  return f;
}
export function setType(name, type) { own(name, type).type = type; save(); }
export function rename(from, to) {
  const old = def(from);
  if (!old || def(to)) return;
  const at = fields.findIndex((f) => f.name === from);
  const next = { ...structuredClone(old), name: to };
  if (at >= 0) fields.splice(at, 1, next); else fields.push(next);
  save();
}
/** Position of a field in the strip; unknown ones keep the order of the note, after the known ones. */
export const rank = (name) => { const i = fields.findIndex((f) => f.name === name); return i < 0 ? fields.length : i; };
/** Moves `name` one step among `names`, the fields the note shows. */
export function move(names, types, name, step) {
  const at = names.indexOf(name), to = at + step;
  if (at < 0 || to < 0 || to >= names.length) return;
  names = [...names];
  names.splice(to, 0, ...names.splice(at, 1));
  const listed = names.map((n) => own(n, types[n]));
  fields = [...listed, ...fields.filter((f) => !names.includes(f.name))];
  save();
}

const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7);
export function color(name, value) {
  const id = def(name)?.options?.find((o) => o.v === value)?.color;
  return COLORS.find((c) => c.id === id)?.css || `var(--tag-${hash(value) % 5})`;
}
export function options(name) { return def(name)?.options?.map((o) => o.v) || []; }
export function addOption(name, type, v, colorId) {
  const f = own(name, type);
  f.options ||= [];
  const o = f.options.find((x) => x.v === v);
  if (!o) f.options.push({ v, color: colorId || COLORS[hash(v) % 5].id });
  else if (colorId) o.color = colorId;
  else return;
  save();
}
export function removeOption(name, type, v) {
  const f = own(name, type);
  f.options = (f.options || []).filter((o) => o.v !== v);
  save();
}

const URL_RE = /^https?:\/\/\S+$/i;
export const LINK_RE = /^\[\[([^\]|]*)(\|[^\]]*)?\]\]$/;

/** The type a parsed field is shown as: the remembered one when the value fits it, else guessed from the value. */
export function typeOf(field) {
  const want = def(field.key)?.type, v = field.value, kind = field.type;
  if (kind === "complex") return "text";
  const fits = {
    checkbox: kind === "bool", number: kind === "number", date: kind === "date",
    multi: kind === "list" || kind === "text",
    text: kind !== "list", select: kind !== "list", url: kind !== "list", link: kind !== "list",
  };
  if (want && (kind === "empty" || fits[want])) return want;
  if (kind === "bool") return "checkbox";
  if (kind === "number" || kind === "date") return kind;
  if (kind === "list") return "multi";
  return URL_RE.test(v) ? "url" : LINK_RE.test(v) ? "link" : "text";
}

/** What front-core writes for a value of this field type; null removes the field. */
export function toFront(type, value) {
  if (type === "checkbox") return { type: "bool", value: value ? "true" : "false" };
  if (type === "multi") return value.length ? { type: "list", value } : null;
  if (value === "" || value == null) return null;
  if (type === "number" || type === "date") return { type, value };
  return { type: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) ? "date" : "text", value: type === "link" && !LINK_RE.test(value) ? `[[${value}]]` : value };
}
