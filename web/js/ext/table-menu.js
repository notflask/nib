// Floating panels of the database table: menus, custom dropdowns, the option picker and the calendar.
import { icon } from "../icons.js";
import { COLORS, escapeHtml as esc, isoDate, optionColor, parseDate } from "./table-model.js";
import { TEXT } from "./table.js";
import { locale } from "../i18n.js";

const stack = []; // open panels, parents first

export function closeAll(from = 0) { while (stack.length > from) stack.pop().close(); }
export const isOpen = () => stack.length > 0;

function outside(e) {
  let keep = stack.length;
  while (keep && !stack[keep - 1].el.contains(e.target)) keep--;
  if (keep < stack.length) closeAll(keep);
}
function onResize() { if (!sheetMode()) closeAll(); }
const sheetMode = () => matchMedia("(max-width: 600px)").matches;

/**
 * A panel next to `anchor` (an element or a rect); a bottom sheet on narrow screens.
 * build(el, close) fills it. A panel opened from inside another one stacks on top of it.
 */
export function popover(anchor, build, { onClose, label, className = "" } = {}) {
  const parent = stack.findIndex((p) => anchor instanceof Node && p.el.contains(anchor));
  closeAll(parent + 1);
  const back = document.activeElement;
  const el = document.createElement("div");
  el.className = `menu nt-pop ${className}`.trim();
  el.setAttribute("role", "dialog");
  if (label) el.setAttribute("aria-label", label);
  const rect = anchor instanceof Node ? anchor.getBoundingClientRect() : anchor;
  let done = false;
  const api = {
    el,
    close() {
      if (done) return;
      done = true;
      const at = stack.indexOf(api);
      if (at >= 0) stack.splice(at, 1);
      const had = el.contains(document.activeElement);
      el.remove();
      if (!stack.length) { document.removeEventListener("pointerdown", outside, true); window.removeEventListener("resize", onResize); }
      onClose?.();
      if (had && back?.isConnected) back.focus({ preventScroll: true });
    },
    place() {
      if (sheetMode()) { el.classList.add("sheet"); return; }
      const w = el.offsetWidth, h = el.offsetHeight;
      el.style.left = Math.max(8, Math.min(rect.left, innerWidth - w - 8)) + "px";
      const below = rect.bottom + 4;
      el.style.top = Math.max(8, below + h > innerHeight - 8 && rect.top - h - 4 > 8 ? rect.top - h - 4 : Math.min(below, innerHeight - h - 8)) + "px";
    },
  };
  el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); api.close(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Tab") return;
    const items = [...el.querySelectorAll("button:not([disabled]), input")].filter((n) => n.offsetParent);
    if (!items.length) return;
    e.preventDefault();
    const step = e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1;
    const at = items.indexOf(document.activeElement);
    items[(at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length)].focus();
  });
  stack.push(api);
  if (stack.length === 1) { document.addEventListener("pointerdown", outside, true); window.addEventListener("resize", onResize); }
  build(el, () => api.close());
  document.body.append(el);
  api.place();
  return api;
}

const make = (tag, className, html) => { const n = document.createElement(tag); if (className) n.className = className; if (html != null) n.innerHTML = html; return n; };

/** items: [{ label, icon, checked, danger, keep, run(button) } | "-" | { head }] */
export function menu(anchor, items, opts) {
  return popover(anchor, (el, close) => fillMenu(el, items, close), opts);
}
export function fillMenu(el, items, close) {
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { el.append(make("div", "menu-sep")); continue; }
    if (it.head !== undefined) { el.append(make("div", "menu-head", esc(it.head))); continue; }
    if (it.node) { el.append(it.node); continue; }
    const b = make("button", "menu-item" + (it.checked ? " checked" : "") + (it.danger ? " danger" : ""),
      `<span class="m-icon">${it.icon ? icon(it.icon, 16) : ""}</span><span class="m-label">${esc(it.label)}</span>${it.sub ? `<span class="nt-sub">${esc(it.sub)}</span>` : ""}${it.checked ? `<span class="m-check">${icon("check", 14)}</span>` : it.more ? `<span class="nt-sub">${icon("chevronRight", 14)}</span>` : ""}`);
    b.type = "button";
    if (it.checked !== undefined) b.setAttribute("aria-pressed", String(!!it.checked));
    b.addEventListener("click", () => { if (!it.keep) close(); it.run?.(b); });
    el.append(b);
  }
  queueMicrotask(() => { if (!el.querySelector("input")) el.querySelector("button")?.focus({ preventScroll: true }); });
}

/** A styled stand-in for <select>: a button that opens a menu. */
export function dropdown(value, options, onPick, label) {
  const b = make("button", "nt-drop", `<span>${esc(options.find(([v]) => v === value)?.[1] ?? "")}</span>${icon("chevronDown", 12)}`);
  b.type = "button";
  if (label) b.setAttribute("aria-label", label);
  b.setAttribute("aria-haspopup", "menu");
  b.addEventListener("click", () => menu(b, options.map(([v, l]) => ({ label: l, checked: v === value, run: () => onPick(v) })), { className: "nt-small" }));
  return b;
}

const chip = (col, name) => `<span class="nt-chip${col.type === "status" ? " status" : ""}" data-c="${optionColor(col, name)}">${esc(name)}</span>`;

/**
 * Choose options for a select, status or multi-select cell, creating them while typing.
 * get() -> { col, picked: string[] }; set(picked); edit(action, name, arg) renames, recolours or deletes an option.
 */
export function optionPicker(anchor, { get, set, edit, onClose }) {
  return popover(anchor, (el, close) => {
    const input = make("input", "nt-input");
    input.placeholder = TEXT.searchOrCreate; input.setAttribute("aria-label", TEXT.searchOrCreate); input.maxLength = 200; input.autocomplete = "off";
    const picked = make("div", "nt-picked"), list = make("div", "nt-options");
    list.setAttribute("role", "listbox");
    el.append(picked, input, list);
    let at = 0, entries = [];
    const multi = () => get().col.type === "multi";
    const choose = (name) => {
      const now = get().picked;
      if (multi()) { set(now.includes(name) ? now.filter((n) => n !== name) : [...now, name]); input.value = ""; draw(); }
      else { set([name]); close(); }
    };
    function draw() {
      const { col, picked: now } = get();
      const q = input.value.trim().toLowerCase();
      const names = (col.options || []).map((o) => o.n);
      entries = names.filter((n) => n.toLowerCase().includes(q)).map((n) => ({ name: n }));
      if (q && !names.some((n) => n.toLowerCase() === q)) entries.push({ name: input.value.trim(), fresh: true });
      at = Math.max(0, Math.min(at, entries.length - 1));
      picked.innerHTML = now.map((n) => `<button type="button" class="nt-pick" data-n="${esc(n)}" aria-label="${esc(TEXT.delete)} ${esc(n)}">${chip(col, n)}${icon("close", 10)}</button>`).join("");
      picked.hidden = !now.length;
      list.textContent = "";
      entries.forEach((e, i) => {
        const row = make("div", "nt-option" + (i === at ? " is-at" : ""));
        const b = make("button", "nt-option-main", `${e.fresh ? `<span class="nt-sub">${esc(TEXT.create)}</span>` : ""}${chip(col, e.name)}${now.includes(e.name) ? `<span class="m-check">${icon("check", 14)}</span>` : ""}`);
        b.type = "button"; b.setAttribute("role", "option"); b.setAttribute("aria-selected", String(now.includes(e.name)));
        b.addEventListener("click", () => choose(e.name));
        row.append(b);
        if (!e.fresh) {
          const more = make("button", "nt-option-more", icon("more", 14));
          more.type = "button"; more.setAttribute("aria-label", `${TEXT.more}: ${e.name}`);
          more.addEventListener("click", () => optionMenu(more, e.name, draw));
          row.append(more);
        }
        list.append(row);
      });
    }
    function optionMenu(anchorEl, name, redraw) {
      popover(anchorEl, (m, shut) => {
        const rename = make("input", "nt-input");
        rename.value = name; rename.maxLength = 200; rename.setAttribute("aria-label", TEXT.rename);
        const commit = () => { const to = rename.value.trim(); if (to && to !== name) { edit("rename", name, to); name = to; redraw(); } };
        rename.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); shut(); } });
        rename.addEventListener("change", commit);
        const swatches = make("div", "nt-swatches");
        for (let c = 0; c < COLORS; c++) {
          const s = make("button", "nt-swatch");
          s.type = "button"; s.dataset.c = c; s.setAttribute("aria-label", TEXT.color(c + 1)); s.setAttribute("aria-pressed", String(optionColor(get().col, name) === c));
          s.addEventListener("click", () => { edit("color", name, c); shut(); redraw(); });
          swatches.append(s);
        }
        fillMenu(m, [{ node: rename }, { node: swatches }, { label: TEXT.delete, icon: "trash", danger: true, run: () => { edit("delete", name); redraw(); } }], shut);
      }, { className: "nt-small" });
    }
    picked.addEventListener("click", (e) => { const b = e.target.closest(".nt-pick"); if (b) { set(get().picked.filter((n) => n !== b.dataset.n)); draw(); input.focus(); } });
    input.addEventListener("input", () => { at = 0; draw(); });
    input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); at = (at + (e.key === "ArrowDown" ? 1 : entries.length - 1)) % Math.max(1, entries.length); draw(); list.children[at]?.scrollIntoView({ block: "nearest" }); }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (entries[at] && (input.value.trim() || !multi() || entries.length)) choose(entries[at].name); }
      else if (e.key === "Backspace" && !input.value && get().picked.length) { set(get().picked.slice(0, -1)); draw(); }
    });
    at = Math.max(0, (get().col.options || []).findIndex((o) => get().picked.includes(o.n)));
    draw();
    queueMicrotask(() => input.focus({ preventScroll: true }));
  }, { onClose, className: "nt-picker" });
}

/** Month grid plus a text field. onPick(iso | "") */
export function calendar(anchor, value, onPick, { onClose } = {}) {
  return popover(anchor, (el, close) => {
    const now = new Date();
    const today = isoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
    let sel = parseDate(value) || "";
    let [y, m] = (sel || today).split("-").map(Number);
    const input = make("input", "nt-input");
    input.value = sel; input.placeholder = "YYYY-MM-DD"; input.setAttribute("aria-label", TEXT.dateHint); input.inputMode = "numeric";
    const head = make("div", "nt-cal-head"), grid = make("div", "nt-cal"), foot = make("div", "nt-cal-foot");
    const pick = (v) => { onPick(v); close(); };
    const nav = (dir, label) => { const b = make("button", "nt-iconbtn", icon(dir < 0 ? "arrowLeft" : "arrowRight", 14)); b.type = "button"; b.setAttribute("aria-label", label); b.addEventListener("click", () => { m += dir; if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; } draw(); }); return b; };
    const title = make("span", "nt-cal-title");
    title.setAttribute("aria-live", "polite");
    head.append(nav(-1, TEXT.prevMonth), title, nav(1, TEXT.nextMonth));
    for (const [label, v] of [[TEXT.today, today], [TEXT.clear, ""]]) { const b = make("button", "nt-textbtn", esc(label)); b.type = "button"; b.addEventListener("click", () => pick(v)); foot.append(b); }
    function draw() {
      const loc = locale();
      title.textContent = new Intl.DateTimeFormat(loc, { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));
      const wd = new Intl.DateTimeFormat(loc, { weekday: "narrow" });
      grid.innerHTML = Array.from({ length: 7 }, (_, i) => `<span class="nt-cal-wd" aria-hidden="true">${esc(wd.format(new Date(2024, 0, 1 + i)))}</span>`).join("");
      const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7, days = new Date(y, m, 0).getDate();
      for (let i = 0; i < lead; i++) grid.append(make("span"));
      for (let d = 1; d <= days; d++) {
        const iso = isoDate(y, m, d);
        const b = make("button", "nt-day" + (iso === today ? " today" : ""), String(d));
        b.type = "button"; b.setAttribute("aria-label", iso); b.setAttribute("aria-pressed", String(iso === sel));
        b.addEventListener("click", () => pick(iso));
        grid.append(b);
      }
    }
    input.addEventListener("keydown", (e) => { if (e.key !== "Enter") return; e.preventDefault(); e.stopPropagation(); const v = parseDate(input.value); if (v || !input.value.trim()) pick(v); });
    el.append(input, head, grid, foot);
    draw();
    queueMicrotask(() => input.focus({ preventScroll: true }));
  }, { onClose, className: "nt-calendar", label: TEXT.dateHint });
}
