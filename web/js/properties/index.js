// The strip of typed fields under the note title. main.js draws folder, status and tags; this adds the note's other
// front matter fields to the same row. Values are changed line by line (web/web/front-core.js) and saved only over
// the front matter they were read from.
import { invoke } from "@tauri-apps/api/core";
import * as core from "../../web/front-core.js";
import * as schema from "./schema.js";
import { popover, closePopover, textEditor, linkEditor, selectEditor, dateEditor, fromIso, item, walk, h } from "./popover.js";
import { icon } from "../icons.js";
import { locale } from "../i18n.js";
import { toast } from "../toast.js";
import { TEXT } from "./text.js";

const ICONS = { text: "type", number: "hash", date: "calendar", checkbox: "tasks", select: "chevronDown", multi: "bullets", url: "globe", link: "link" };
const OPEN_KEY = "props.open";

/**
 * host: meta() -> meta of the shown note | null, notes() -> all notes, flush() -> saves the editor first,
 * saved(meta) -> the note's metadata changed, reload() -> the disk has a newer version, openNote(title), openUrl(url)
 */
export function createProperties(host) {
  const root = h("div", { className: "props" });
  root.setAttribute("role", "group");
  let id = null, front = "", queue = Promise.resolve();
  const undo = [], redo = [];
  const open = () => localStorage.getItem(OPEN_KEY) === "1";

  const label = (key) => (key === "due" ? TEXT.due : key === "priority" ? TEXT.priority : key);
  const optionName = (key, v) => (key === "priority" && ["high", "medium", "low"].includes(v) ? TEXT[v] : v);
  const day = (v) => {
    const d = fromIso(v);
    return d.toLocaleDateString(locale(), { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  };

  /** The fields to show, in the order the vault remembers. */
  function shown() {
    const parsed = core.parse(front);
    const list = parsed.fields.filter((f) => !schema.HIDDEN.includes(f.key))
      .filter((f, i, all) => all.findIndex((x) => x.key === f.key) === i)
      .map((f, i) => ({ ...f, at: i, kind: schema.typeOf(f) }));
    list.sort((a, b) => schema.rank(a.key) - schema.rank(b.key) || a.at - b.at);
    return { ok: parsed.ok, list };
  }

  const back = (key) => () => (key == null ? root.querySelector(".prop-add") : [...root.querySelectorAll("[data-value]")].find((b) => b.dataset.value === key))?.focus();

  // ── saving ──

  /** Saves `change(front)`; queued so that two quick edits build on each other. */
  function apply(change, { record = true } = {}) {
    const note = id;
    return (queue = queue.then(async () => {
      await host.flush();
      const before = await invoke("note_front", { id: note });
      const after = change(before);
      if (after == null) { toast(TEXT.failed, { kind: "error" }); return false; }
      if (after === before) return true;
      let meta;
      try { meta = await invoke("set_front", { id: note, expect: before, front: after }); }
      catch (e) {
        const conflict = /conflict/i.test(String(e));
        toast(conflict ? TEXT.changed : TEXT.failed, { kind: "error" });
        if (conflict) await host.reload();
        return false;
      }
      if (record) { undo.push({ id: note, before, after }); redo.length = 0; }
      if (note === id) { front = after; render(); }
      host.saved(meta);
      return true;
    }).catch((e) => { console.error(e); toast(TEXT.failed, { kind: "error" }); return false; }));
  }

  /** Steps back (or forward) through this note's property changes, only while nobody else changed them. */
  function step(from, to) {
    const i = from.findLastIndex((x) => x.id === id);
    if (i < 0) return false;
    const [entry] = from.splice(i, 1);
    const [expect, value] = from === undo ? [entry.after, entry.before] : [entry.before, entry.after];
    apply((now) => (now === expect ? value : null), { record: false }).then((ok) => { if (ok) to.push(entry); });
    return true;
  }

  const write = (key, kind, value) => apply((f) => core.set(f, key, schema.toFront(kind, value)));

  /** The value rewritten for another type, only when nothing is lost; null leaves the YAML as it is. */
  function converted(type, value) {
    if (type === "multi") return [].concat(value);
    if (Array.isArray(value)) return value.length > 1 ? null : value[0] ?? null;
    if (type === "number" || type === "date") return core.scalar(value)?.[0] === type ? value : null;
    if (type === "checkbox") return value === "true" || value === "false" ? value === "true" : null;
    if (type === "link") return schema.LINK_RE.test(value) ? value : null;
    return value;
  }

  // ── editors ──

  function edit(anchor, field) {
    const { key, kind } = field;
    const value = field.type === "empty" || field.type === "complex" ? "" : field.value;
    if (field.readonly) return;
    if (kind === "checkbox") { write(key, kind, value !== "true").then(() => back(key)()); return; }
    const pop = popover(anchor, { label: label(key), back: back(front.includes(key) ? key : null), className: "prop-pop-" + kind });
    if (kind === "date") dateEditor(pop, { value, commit: (v) => write(key, kind, v) });
    else if (kind === "select" || kind === "multi") selectEditor(pop, {
      label: TEXT.search, multi: kind === "multi", values: [].concat(value || []),
      options: () => schema.options(key), color: (v) => schema.color(key, v), name: (v) => optionName(key, v),
      setColor: (v, c) => { schema.addOption(key, kind, v, c); render(); },
      remove: (v) => schema.removeOption(key, kind, v),
      commit: (picked, changed) => {
        if (picked.includes(changed)) schema.addOption(key, kind, changed);
        write(key, kind, kind === "multi" ? picked : picked[0] ?? "");
      },
    });
    else if (kind === "link") linkEditor(pop, {
      label: label(key), value: schema.LINK_RE.exec(value)?.[1] ?? value, notes: () => host.notes().filter((n) => !n.trashed && n.id !== id),
      commit: (v) => write(key, kind, v), open: (v) => host.openNote(v),
    });
    else textEditor(pop, {
      label: label(key), value, type: kind, commit: (v) => write(key, kind, v), open: kind === "url" ? host.openUrl : null,
      valid: (v) => kind !== "number" || v === "" || core.scalar(v)?.[0] === "number",
    });
  }

  /** Name column of the expanded view: rename, type, order, remove. */
  function fieldMenu(anchor, field) {
    const { key } = field;
    const pop = popover(anchor, { label: label(key), back: () => [...root.querySelectorAll("[data-name]")].find((b) => b.dataset.name === key)?.focus() });
    const main = () => {
      const { list } = shown(), names = list.map((f) => f.key), types = Object.fromEntries(list.map((f) => [f.key, f.kind]));
      const at = names.indexOf(key);
      const name = h("input", { value: key, ariaLabel: TEXT.rename, spellcheck: false, autocomplete: "off" });
      name.addEventListener("keydown", async (e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        const to = name.value.trim();
        pop.close();
        if (!to || to === key) return;
        if (schema.HIDDEN.includes(to) || core.rename(front, key, to) == null) { toast(TEXT.taken, { kind: "error" }); return; }
        schema.setType(key, field.kind);
        schema.rename(key, to);
        await apply((f) => core.rename(f, key, to));
      });
      pop.el.replaceChildren(h("div", { className: "menu-input" }, name), ...[
        !field.readonly && item(TEXT.type + ": " + TEXT[field.kind], { iconHtml: icon(ICONS[field.kind], 16), run: types_ }),
        at > 0 && item(TEXT.up, { iconHtml: icon("chevronDown", 16), className: "prop-flip", run: () => { schema.move(names, types, key, -1); render(); main(); } }),
        at < names.length - 1 && item(TEXT.down, { iconHtml: icon("chevronDown", 16), run: () => { schema.move(names, types, key, 1); render(); main(); } }),
        !field.readonly && item(TEXT.remove, { iconHtml: icon("trash", 16), run: () => remove(key) }),
      ].filter(Boolean));
      pop.place();
    };
    const types_ = () => {
      pop.el.replaceChildren(...schema.TYPES.map((t) => item(TEXT[t], {
        iconHtml: icon(ICONS[t], 16), checked: t === field.kind,
        run: () => {
          pop.close();
          schema.setType(key, t);
          const value = field.type === "empty" ? null : converted(t, field.value);
          if (value != null) write(key, t, value); else render();
        },
      })));
      pop.place();
      pop.el.querySelector("button").focus();
    };
    const remove = async (k) => {
      pop.close(false);
      if (await apply((f) => core.set(f, k, null))) toast(TEXT.removed(label(k)), { icon: "trash", action: { label: TEXT.undo, run: () => step(undo, redo) } });
    };
    main();
    walk(pop.el);
    pop.el.querySelector("input").focus();
  }

  /** "+": a known field, or a new name and then its type. */
  function addMenu(anchor) {
    const pop = popover(anchor, { label: TEXT.add, back: back(null) });
    const field = h("input", { ariaLabel: TEXT.name, placeholder: TEXT.name, spellcheck: false, autocomplete: "off" });
    const list = h("div", { className: "prop-options" });
    const present = new Set(shown().list.map((f) => f.key));
    const create = (key, kind) => {
      pop.close(false);
      schema.setType(key, kind);
      if (kind === "checkbox") { write(key, kind, false).then(() => back(key)()); return; }
      // nothing is written until it has a value
      edit(root.querySelector(".prop-add") || anchor, { key, kind, type: "empty", value: "" });
    };
    const render_ = () => {
      const q = field.value.trim();
      const known = schema.all().filter((f) => !present.has(f.name) && !schema.HIDDEN.includes(f.name) && (!q || label(f.name).toLowerCase().includes(q.toLowerCase())));
      const rows = known.map((f) => item(label(f.name), { iconHtml: icon(ICONS[f.type], 16), run: () => create(f.name, f.type) }));
      if (q && !present.has(q) && !schema.def(q)) {
        const ok = core.keyOk(q) && !schema.HIDDEN.includes(q);
        if (ok) rows.push(h("div", { className: "menu-head", textContent: TEXT.type }), ...schema.TYPES.map((t) => item(TEXT[t], { iconHtml: icon(ICONS[t], 16), run: () => create(q, t) })));
        else rows.push(h("div", { className: "menu-head", textContent: TEXT.taken }));
      }
      list.replaceChildren(...rows);
      pop.place();
    };
    field.addEventListener("input", render_);
    field.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      list.querySelector("button")?.click();
    });
    pop.el.append(h("div", { className: "menu-input" }, field), list);
    walk(pop.el);
    render_();
    field.focus();
  }

  // ── drawing ──

  function valueNodes(field) {
    const { key, kind, value } = field;
    if (field.type === "complex") {
      const s = h("span", { className: "prop-raw", textContent: value.replace(/\s+/g, " ").slice(0, 80) });
      const lock = h("span", { className: "prop-icon" });
      lock.innerHTML = icon("lock", 13);
      return [lock, s];
    }
    if (field.type === "empty" || (Array.isArray(value) && !value.length)) return [h("span", { className: "prop-empty", textContent: TEXT.empty })];
    if (kind === "select" || kind === "multi") return [].concat(value).map((v) => {
      const s = h("span", { className: "prop-pill", textContent: optionName(key, v) });
      s.style.setProperty("--hue", schema.color(key, v));
      return s;
    });
    if (kind === "checkbox") {
      const box = h("span", { className: "prop-check" + (value === "true" ? " on" : "") });
      box.innerHTML = value === "true" ? icon("check", 11) : "";
      return [box];
    }
    let text = [].concat(value).join(", ");
    if (kind === "date") text = day(value);
    if (kind === "url") text = text.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
    if (kind === "link") text = schema.LINK_RE.exec(text)?.[1] ?? text;
    return [h("span", { className: "prop-value-text" + (kind === "link" ? " prop-link" : ""), textContent: text })];
  }

  function valueButton(field, compact) {
    const { key, kind } = field;
    const b = h("button", { type: "button", className: compact ? "prop" : "prop-cell" });
    b.dataset.value = key;
    const text = field.type === "complex" ? field.value : [].concat(field.value).map((v) => optionName(key, v)).join(", ");
    b.setAttribute("aria-label", `${label(key)}: ${kind === "checkbox" ? (field.value === "true" ? TEXT.yes : TEXT.no) : text || TEXT.empty}`);
    if (kind === "checkbox") { b.setAttribute("role", "checkbox"); b.ariaChecked = String(field.value === "true"); }
    if (field.readonly) { b.classList.add("readonly"); b.title = TEXT.readonly; b.ariaDisabled = "true"; }
    else if (compact) b.title = label(key);
    const nodes = valueNodes(field);
    if (compact) {
      if (kind === "date" || kind === "url" || kind === "link") {
        const i = h("span", { className: "prop-icon" });
        i.innerHTML = icon(ICONS[kind], 14);
        b.append(i);
        if (key === "due" && field.value < new Date().toLocaleDateString("sv")) b.classList.add("overdue");
      } else if (key !== "priority") b.append(h("span", { className: "prop-name", textContent: label(key) }));
      else {
        const i = h("span", { className: "prop-icon" });
        i.innerHTML = icon("flag", 14);
        b.append(i);
      }
    }
    b.append(...nodes);
    b.onclick = () => edit(b, field);
    return b;
  }

  function render() {
    const meta = host.meta();
    const had = root.contains(document.activeElement) ? document.activeElement.dataset.value : undefined;
    root.replaceChildren();
    root.classList.remove("open");
    if (!meta || meta.id !== id) return;
    const { ok, list } = shown();
    const editable = !meta.trashed && !host.readOnly?.();
    root.setAttribute("aria-label", TEXT.strip);
    if (!ok) {
      const s = h("span", { className: "prop readonly", title: TEXT.locked });
      s.innerHTML = icon("lock", 13);
      s.append(h("span", { textContent: TEXT.locked }));
      root.append(s);
      return;
    }
    const expanded = open() && list.length > 0;
    root.classList.toggle("open", expanded);
    const bar = h("div", { className: "prop-bar" });
    if (!expanded) bar.append(...list.filter((f) => f.type !== "empty").map((f) => valueButton(editable ? f : { ...f, readonly: true }, true)));
    if (editable) {
      const add = h("button", { type: "button", className: "prop-btn prop-add", ariaLabel: TEXT.add, title: TEXT.add });
      add.innerHTML = icon("plus", 14);
      add.onclick = () => addMenu(add);
      bar.append(add);
    }
    if (list.length) {
      const more = h("button", { type: "button", className: "prop-btn prop-toggle", ariaLabel: expanded ? TEXT.collapse : TEXT.expand, title: expanded ? TEXT.collapse : TEXT.expand, ariaExpanded: String(expanded) });
      more.innerHTML = icon("chevronDown", 14);
      more.onclick = () => { localStorage.setItem(OPEN_KEY, open() ? "0" : "1"); render(); root.querySelector(".prop-toggle")?.focus(); };
      bar.append(more);
    }
    if (expanded) {
      const grid = h("div", { className: "prop-grid" });
      for (const f of list) {
        const name = h("button", { type: "button", className: "prop-label" });
        name.dataset.name = f.key;
        name.innerHTML = icon(f.type === "complex" ? "lock" : ICONS[f.kind], 14);
        name.append(h("span", { textContent: label(f.key) }));
        if (editable) name.onclick = () => fieldMenu(name, f);
        grid.append(name, valueButton(editable ? f : { ...f, readonly: true }, false));
      }
      root.append(grid);
    }
    root.append(bar);
    if (had !== undefined) back(had)();
  }

  addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z" || !root.contains(document.activeElement)) return;
    if (e.shiftKey ? step(redo, undo) : step(undo, redo)) e.preventDefault();
  });

  let seq = 0;
  return {
    el: root,
    /** Called whenever the meta row is drawn: shows what is known at once, then what is on disk. */
    async show(meta) {
      const mine = ++seq;
      if (meta.id !== id) { closePopover(); id = meta.id; front = ""; }
      render();
      const [next] = await Promise.all([invoke("note_front", { id: meta.id }).catch(() => ""), schema.load()]);
      if (mine !== seq) return;
      front = next;
      render();
    },
    /** A vault switch: ids and history belong to the old one. */
    reset() { closePopover(); undo.length = redo.length = 0; id = null; front = ""; render(); },
    settled: () => queue,
  };
}
