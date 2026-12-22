// A small glass popover anchored to a control, in the look of the app's menus. One at a time.
import { icon } from "../icons.js";
import { COLORS } from "../colors.js";
import { fuzzyMatch } from "../search-ui.js";
import { locale, tx } from "../i18n.js";
import { TEXT } from "./text.js";

let current = null;

export function closePopover(refocus = false) {
  const c = current;
  if (!c) return;
  current = null;
  removeEventListener("pointerdown", c.outside, true);
  c.leave?.();
  c.el.remove();
  if (refocus) c.back();
}
export const popoverOpen = () => !!current;

/**
 * `back` refocuses the control that opened it (the strip is redrawn meanwhile, so it is a function).
 * `leave` runs on every way out: text fields commit there.
 */
export function popover(anchor, { label, className = "", back = () => {} }) {
  closePopover();
  const el = document.createElement("div");
  el.className = "menu prop-pop " + className;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", label);
  const me = current = { el, back, leave: null };
  me.outside = (e) => { if (!el.contains(e.target)) closePopover(); };
  const r = anchor.getBoundingClientRect();
  document.body.append(el);
  const place = () => {
    el.style.left = Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8)) + "px";
    const below = r.bottom + 4;
    el.style.top = Math.max(8, below + el.offsetHeight <= innerHeight - 8 ? below : Math.min(r.top - el.offsetHeight - 4, innerHeight - el.offsetHeight - 8)) + "px";
  };
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); me.leave = null; closePopover(true); }
  });
  setTimeout(() => { if (current === me) addEventListener("pointerdown", me.outside, true); });
  return { el, place, set leave(fn) { me.leave = fn; }, close: (refocus = true) => { if (current === me) closePopover(refocus); } };
}

const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k != null && k !== false));
  return el;
};
export { h };

/** Arrow keys walk the buttons and inputs of a popover. */
export function walk(el, selector = "button, input") {
  el.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...el.querySelectorAll(selector)];
    all[(all.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    e.preventDefault();
  });
}

const input = (label, value = "", type = "text") => h("input", {
  type: "text", value, placeholder: label, spellcheck: false, autocomplete: "off", ariaLabel: label,
  inputMode: type === "number" ? "decimal" : type === "url" ? "url" : "text",
});

const footButton = (glyph, label, run) => {
  const b = h("button", { type: "button", className: "prop-text-btn", onclick: run });
  b.innerHTML = icon(glyph, 14);
  b.append(label);
  return b;
};
export const item = (label, { iconHtml = "", checked = false, run, className = "" } = {}) => {
  const b = h("button", { type: "button", className: "menu-item" + (checked ? " checked" : "") + (className ? " " + className : "") });
  b.innerHTML = `<span class="m-icon">${iconHtml}</span><span class="m-label"></span>${checked ? `<span class="m-check">${icon("check", 14)}</span>` : ""}`;
  b.querySelector(".m-label").textContent = label;
  b.onclick = run;
  return b;
};

/** Text, number or URL. Enter or leaving commits; Escape does not. */
export function textEditor(pop, { label, value, type, valid = () => true, commit, open }) {
  const field = input(label, value, type);
  let done = false;
  const finish = () => {
    const v = field.value.trim();
    if (done || v === value) return true;
    if (!valid(v)) return false;
    done = true;
    commit(v);
    return true;
  };
  field.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    if (finish()) pop.close();
    else field.setAttribute("aria-invalid", "true");
  });
  field.addEventListener("input", () => field.removeAttribute("aria-invalid"));
  pop.el.append(h("div", { className: "menu-input" }, field));
  if (open && value) pop.el.append(item(TEXT.openLink, { iconHtml: icon("arrowRight", 16), run: () => { done = true; pop.close(); open(value); } }));
  if (value) pop.el.append(item(TEXT.clear, { iconHtml: icon("close", 16), run: () => { done = true; pop.close(); commit(""); } }));
  pop.leave = finish;
  walk(pop.el);
  pop.place();
  field.focus();
  field.select();
}

/** A link to a note: free text with the vault's titles under it. */
export function linkEditor(pop, { label, value, notes, commit, open }) {
  const field = input(label, value);
  const list = h("div", { className: "prop-options" });
  const choose = (v) => { pop.close(); commit(v); };
  const render = () => {
    const q = field.value === value ? "" : field.value;
    const found = notes().map((n) => ({ n, m: fuzzyMatch(n.title, q) })).filter((x) => x.m.ok)
      .sort((a, b) => b.m.score - a.m.score || b.n.modified - a.n.modified).slice(0, 7);
    list.replaceChildren(...found.map(({ n }) => item(n.title, { iconHtml: icon("notes", 16), checked: n.title === value, run: () => choose(n.title) })));
    pop.place();
  };
  field.addEventListener("input", render);
  field.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const v = field.value.trim();
    const first = list.querySelector(".m-label")?.textContent;
    if (v && v !== value) choose(first?.toLowerCase().startsWith(v.toLowerCase()) ? first : v);
    else pop.close();
  });
  pop.el.append(h("div", { className: "menu-input" }, field), list);
  if (value) pop.el.append(
    item(TEXT.openNote, { iconHtml: icon("arrowRight", 16), run: () => { pop.close(false); open(value); } }),
    item(TEXT.clear, { iconHtml: icon("close", 16), run: () => choose("") }),
  );
  walk(pop.el);
  render();
  field.focus();
  field.select();
}

/** Select and multi-select: pick, create, colour and delete options. */
export function selectEditor(pop, { label, multi, values, options, color, name = (v) => v, setColor, remove, commit }) {
  let picked = [...values];
  const field = input(label);
  const list = h("div", { className: "prop-options" });
  list.setAttribute("role", "listbox");
  list.ariaMultiSelectable = String(multi);
  let coloring = null;
  const toggle = (v) => {
    if (multi) {
      picked = picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v];
      commit(picked, v);
      field.value = "";
      render(v);
    } else {
      pop.close();
      commit(values[0] === v ? [] : [v], v);
    }
  };
  const render = (focus) => {
    const q = field.value.trim();
    const all = [...new Set([...options(), ...picked])];
    const shown = all.filter((v) => !q || fuzzyMatch(name(v), q).ok || fuzzyMatch(v, q).ok);
    const rows = shown.map((v) => {
      const on = picked.includes(v);
      const b = item(name(v), { iconHtml: `<span class="prop-dot" style="--hue:${color(v)}"></span>`, checked: on, run: () => toggle(v) });
      b.setAttribute("role", "option");
      b.ariaSelected = String(on);
      b.dataset.v = v;
      const more = h("button", { type: "button", className: "prop-more", ariaLabel: TEXT.optionColor(name(v)), ariaExpanded: String(coloring === v) });
      more.innerHTML = icon("more", 14);
      more.onclick = () => { coloring = coloring === v ? null : v; render(); };
      const row = h("div", { className: "prop-option" }, b, more);
      if (coloring !== v) return row;
      const swatches = h("div", { className: "prop-swatches" }, ...COLORS.map((c) => {
        const s = h("button", { type: "button", className: "prop-swatch", ariaLabel: tx(c.name), title: tx(c.name), ariaPressed: String(color(v) === c.css) });
        s.style.setProperty("--hue", c.css);
        s.onclick = () => { setColor(v, c.id); coloring = null; render(v); };
        return s;
      }));
      const del = item(TEXT.removeOption, { iconHtml: icon("trash", 16), run: () => { remove(v); coloring = null; if (on) toggle(v); else render(); } });
      return h("div", {}, row, swatches, del);
    });
    if (q && !all.some((v) => v.toLowerCase() === q.toLowerCase())) rows.push(item(TEXT.create(q), { iconHtml: icon("plus", 16), className: "prop-create", run: () => toggle(q) }));
    list.replaceChildren(...rows);
    pop.place();
    if (focus !== undefined) [...list.querySelectorAll("[data-v]")].find((b) => b.dataset.v === focus)?.focus();
  };
  field.addEventListener("input", () => render());
  field.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const first = list.querySelector(".menu-item:not(.prop-more)");
    if (field.value.trim()) first?.click(); else pop.close();
  });
  pop.el.append(h("div", { className: "menu-input" }, field), list);
  walk(pop.el, "input, .menu-item");
  render();
  field.focus();
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const fromIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

export function dateEditor(pop, { value, commit }) {
  const today = iso(new Date());
  let at = value ? fromIso(value) : new Date();
  const title = h("span", { className: "prop-month" });
  title.setAttribute("aria-live", "polite");
  const grid = h("div", { className: "prop-days" });
  grid.setAttribute("role", "grid");
  const choose = (v) => { pop.close(); commit(v); };
  const shift = (months, days = 0) => {
    const day = at.getDate();
    at = new Date(at.getFullYear(), at.getMonth() + months, 1);
    at.setDate(Math.min(day, new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate()) + days);
  };
  const render = (focus) => {
    title.textContent = at.toLocaleDateString(locale(), { month: "long", year: "numeric" });
    const first = new Date(at.getFullYear(), at.getMonth(), 1);
    const start = 1 - ((first.getDay() + 6) % 7);   // weeks start on Monday
    const cells = [];
    for (let i = 0; i < 7; i++) cells.push(h("span", { className: "prop-dow", textContent: new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: "narrow" }) }));
    for (let i = 0; i < 42; i++) {
      const d = new Date(at.getFullYear(), at.getMonth(), start + i), key = iso(d);
      const b = h("button", { type: "button", textContent: String(d.getDate()), ariaLabel: d.toLocaleDateString(locale(), { dateStyle: "full" }), tabIndex: key === iso(at) ? 0 : -1 });
      b.dataset.d = key;
      if (d.getMonth() !== at.getMonth()) b.classList.add("other");
      if (key === today) b.classList.add("today");
      if (key === value) b.setAttribute("aria-pressed", "true");
      b.onclick = () => choose(key);
      cells.push(b);
    }
    grid.replaceChildren(...cells);
    if (focus) grid.querySelector(`[data-d="${iso(at)}"]`)?.focus();
  };
  const nav = (name, label, step) => {
    const b = h("button", { type: "button", className: "icon-btn", ariaLabel: label });
    b.innerHTML = icon(name, 16);
    b.onclick = () => { shift(step); render(); };
    return b;
  };
  grid.addEventListener("keydown", (e) => {
    const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [0, -7], ArrowDown: [0, 7], PageUp: [-1, 0], PageDown: [1, 0] }[e.key];
    if (!move) return;
    e.preventDefault();
    shift(...move);
    render(true);
  });
  const foot = h("div", { className: "prop-foot" },
    footButton("calendar", TEXT.today, () => choose(today)),
    value && footButton("close", TEXT.clear, () => choose("")));
  pop.el.append(h("div", { className: "prop-cal-head" }, title, nav("arrowLeft", TEXT.prevMonth, -1), nav("arrowRight", TEXT.nextMonth, 1)), grid, foot);
  render();
  pop.place();
  grid.querySelector(`[data-d="${iso(at)}"]`)?.focus();
}
