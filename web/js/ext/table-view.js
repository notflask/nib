// The live grid of a database table. It draws only the rows in view, keeps focus on the grid itself (the active cell is
// announced through aria-activedescendant) and writes every change back through the note, so autosave and undo apply.
import { icon } from "../icons.js";
import * as T from "./table-model.js";
import { calendar, closeAll, dropdown, fillMenu, menu, optionPicker, popover } from "./table-menu.js";
import { TEXT, calcLabels, decimalMark, errorText, newTable, pickCsv, saveCsv } from "./table.js";
import { locale } from "../i18n.js";

const esc = T.escapeHtml;
const WIDTH = { text: 220, number: 120, select: 150, multi: 200, status: 140, date: 140, checkbox: 96, url: 200, link: 180 };
const TYPE_ICON = { text: "type", number: "hash", select: "chevronDown", multi: "bullets", status: "circle", date: "calendar", checkbox: "tasks", url: "globe", link: "link" };
const OPS = { contains: "opContains", not_contains: "opNotContains", is: "opIs", is_not: "opIsNot", empty: "opEmpty", not_empty: "opNotEmpty", gt: "opGt", lt: "opLt", gte: "opGte", lte: "opLte", before: "opBefore", after: "opAfter", checked: "opChecked", unchecked: "opUnchecked" };
const norm = (s) => String(s).replace(/^[ \t]+/gm, "").replace(/\n+$/, "");
const colWidth = (c) => Math.max(60, c.w || WIDTH[c.type] || 180);
const isMod = (e) => e.metaKey || e.ctrlKey;
let serial = 0;

export function createGrid(root, ctx) {
  const id = "nt" + ++serial;
  let source = "", model = null;
  let search = "", searching = false;
  let cols = [], items = [], rows = []; // visible columns, lines of the body, positions of the row lines in `items`
  let sel = null;                       // { ar, ac, r, c }: anchor and active cell, in view coordinates
  let editing = null, drag = null, shown = [0, 0], raf = 0, justDragged = false;
  const closed = new Set();             // collapsed groups
  const pinned = new Set();             // rows added while a filter is on stay visible

  root.classList.add("nt");
  root.innerHTML = `<div class="nt-bar"></div>
    <div class="nt-scroll" role="grid" tabindex="0" aria-multiselectable="true"><div class="nt-canvas"><div class="nt-head" role="rowgroup"></div><div class="nt-body" role="rowgroup"></div><div class="nt-foot" role="rowgroup"></div><div class="nt-mark" hidden></div></div></div>
    <textarea class="nt-sink" aria-hidden="true" tabindex="-1"></textarea>`;
  const $ = (s) => root.querySelector(s);
  const bar = $(".nt-bar"), scroll = $(".nt-scroll"), canvas = $(".nt-canvas"), head = $(".nt-head"), body = $(".nt-body"), foot = $(".nt-foot"), mark = $(".nt-mark"), sink = $(".nt-sink");
  scroll.setAttribute("aria-label", TEXT.label);

  const rowHeight = () => parseFloat(getComputedStyle(root).getPropertyValue("--nt-rh")) || 34;
  const colById = (cid) => T.colById(model, cid);
  const rowAt = (r) => items[rows[r]];
  const activeCol = () => cols[sel?.c];
  const nameOf = (c) => c.name || TEXT.column(model.cols.indexOf(c) + 1);
  const sorted = () => !!model.view?.sort?.some((s) => colById(s.col));
  const setView = (patch) => { pinned.clear(); return apply({ ...model, view: { ...(model.view || {}), ...patch } }); };

  // ── Reading and writing the block ──────────────────────────────────────────
  function load(text) {
    const r = T.parseTable(text);
    source = text;
    if (r.error) { model = null; return r; }
    model = r.blank ? newTable() : r.model;
    return r;
  }
  function apply(next) {
    const text = T.serializeTable(next);
    if (text === null) { ctx.api.toast(TEXT.tooLarge); return false; }
    if (norm(text) === norm(source)) { model = next; render(); return true; }
    const before = [source, model];
    source = text; model = next; // the editor calls update() while it writes: it must already know the new text
    if (!ctx.write(before[0], text)) { [source, model] = before; render(); return false; }
    render();
    return true;
  }
  const patch = (cells) => {
    const next = T.setCells(model, cells);
    for (const { row } of cells) if (pinned.delete(model.rows[row])) pinned.add(next.rows[row]);
    return apply(next);
  };
  function history(redo) {
    finishEdit(false);
    closeAll();
    redo ? ctx.redo() : ctx.undo();
    const now = ctx.current();
    if (now !== null) update(now);
  }

  function update(text) {
    if (norm(text) === norm(source)) return;
    const row = editing && model.rows[editing.row], keep = row && JSON.stringify(row);
    const r = load(text);
    if (r.error) { finishEdit(false); closeAll(); root.textContent = errorText(r); root.classList.add("pv-error"); return; }
    pinned.clear();
    if (editing) {
      const at = model.rows.findIndex((x) => JSON.stringify(x) === keep);
      if (at < 0 || !colById(editing.col)) finishEdit(false); else editing.row = at;
    }
    render();
  }

  // ── Layout ─────────────────────────────────────────────────────────────────
  function layout() {
    cols = model.cols.filter((c) => !c.hidden);
    const list = T.viewRows(model, search, decimalMark());
    if (pinned.size) model.rows.forEach((r, i) => { if (pinned.has(r) && !list.includes(i)) list.push(i); });
    const groups = T.groupRows(model, list);
    items = []; rows = [];
    const push = (i) => { rows.push(items.length); items.push({ t: "row", i, r: rows.length - 1 }); };
    if (groups) for (const g of groups) {
      const open = !closed.has(g.key);
      items.push({ t: "group", key: g.key, n: g.rows.length, open });
      for (const i of open ? g.rows : []) push(i);
    } else for (const i of list) { push(i); }
    if (!list.length && model.rows.length) items.push({ t: "none" });
    items.push({ t: "add" });
    for (let k = 0; k < rows.length; k++) items[rows[k]].r = k;
    if (sel) {
      if (!rows.length || !cols.length) sel = null;
      else for (const [k, max] of [["r", rows.length], ["ar", rows.length], ["c", cols.length], ["ac", cols.length]]) sel[k] = Math.min(sel[k], max - 1);
    }
    const touch = matchMedia("(pointer: coarse)").matches;
    const widths = cols.map(colWidth);
    const room = root.clientWidth;
    if (room && room < 560 && widths.length > 1) widths[0] = Math.min(widths[0], Math.round(room * 0.42)); // the sticky column leaves room to scroll
    const gut = touch ? 40 : 52, end = 44;
    root.style.setProperty("--nt-gut", gut + "px");
    root.style.setProperty("--nt-cols", `${gut}px ${widths.map((w) => w + "px").join(" ")} ${end}px`);
    canvas.style.width = gut + widths.reduce((a, b) => a + b, 0) + end + "px";
  }

  function render() {
    if (!model) return;
    layout();
    root.classList.toggle("is-narrow", root.clientWidth > 0 && root.clientWidth < 420);
    renderBar();
    renderHead();
    renderBody(true);
    renderFoot();
    scroll.setAttribute("aria-rowcount", rows.length + 1);
    scroll.setAttribute("aria-colcount", cols.length);
  }

  function renderHead() {
    const sort = new Map((model.view?.sort || []).map((s) => [s.col, s.dir]));
    head.innerHTML = `<div class="nt-row" role="row"><div class="nt-gut"></div>${cols.map((c, i) => `<div class="nt-th${i ? "" : " nt-first"}" role="columnheader" data-col="${esc(c.col)}"${sort.has(c.col) ? ` aria-sort="${sort.get(c.col) === "desc" ? "descending" : "ascending"}"` : ""}>
      <button type="button" class="nt-thb" data-act="col" aria-haspopup="menu">${icon(TYPE_ICON[c.type] || "info", 14)}<span>${esc(nameOf(c))}</span>${sort.has(c.col) ? `<i class="nt-dir">${icon(sort.get(c.col) === "desc" ? "arrowDown" : "arrowUp", 12)}</i>` : ""}</button>
      <span class="nt-resize" data-act="resize" aria-hidden="true"></span></div>`).join("")}<div class="nt-end"><button type="button" class="nt-iconbtn" data-act="addcol" aria-label="${esc(TEXT.newColumn)}">${icon("plus", 14)}</button></div></div>`;
  }

  const cellId = (r, c) => `${id}-${r}-${c}`;
  const selected = (r, c) => !!sel && r >= Math.min(sel.r, sel.ar) && r <= Math.max(sel.r, sel.ar) && c >= Math.min(sel.c, sel.ac) && c <= Math.max(sel.c, sel.ac);

  function itemHtml(it) {
    if (it.t === "none") return `<div class="nt-line nt-none" role="row"><span role="gridcell">${esc(TEXT.noRows)}</span></div>`;
    if (it.t === "add") return `<div class="nt-line" role="row"><button type="button" class="nt-add" data-act="new">${icon("plus", 14)}<span>${esc(TEXT.newRow)}</span></button></div>`;
    if (it.t === "group") {
      const g = colById(model.view.group);
      const label = it.key === "" ? `<span class="nt-faint">${esc(TEXT.noValue)}</span>` : g.type === "checkbox" ? `${T.cellHtml(g, it.key === "true")} ${esc(nameOf(g))}` : T.cellHtml(g, g.type === "multi" ? [it.key] : it.key, locale());
      return `<div class="nt-line nt-grouprow" role="row"><button type="button" class="nt-groupbtn" data-act="group" data-key="${esc(it.key)}" aria-expanded="${it.open}">${icon(it.open ? "chevronDown" : "chevronRight", 12)}${label}<small>${it.n}</small></button></div>`;
    }
    const row = model.rows[it.i], r = it.r;
    return `<div class="nt-row" role="row" aria-rowindex="${r + 2}" data-r="${r}"><div class="nt-gut"><button type="button" class="nt-rowbtn" data-act="row" tabindex="-1" aria-label="${esc(TEXT.row(r + 1))}"><span class="nt-num">${r + 1}</span>${icon("grip", 14)}</button></div>${cols.map((c, k) => `<div class="nt-cell t-${T.TYPES.includes(c.type) ? c.type : "text"}${k ? "" : " nt-first"}${selected(r, k) ? " sel" : ""}${sel && sel.r === r && sel.c === k ? " act" : ""}" role="gridcell" id="${cellId(r, k)}" data-r="${r}" data-c="${k}" aria-selected="${selected(r, k)}"><span class="nt-v">${T.cellHtml(c, T.value(row, c.col), locale())}</span></div>`).join("")}<div class="nt-end"></div></div>`;
  }

  function visibleRange() {
    const rh = rowHeight(), n = items.length;
    if (n <= 80) return [0, n];
    const height = scroll.clientHeight || 640;
    const from = Math.max(0, Math.min(n - 1, Math.floor(scroll.scrollTop / rh) - 10));
    return [from, Math.min(n, from + Math.ceil(height / rh) + 20)];
  }
  function renderBody(force) {
    const [from, to] = visibleRange();
    if (!force && from === shown[0] && to === shown[1]) return;
    shown = [from, to];
    const rh = rowHeight();
    body.innerHTML = `<div style="height:${from * rh}px"></div>${items.slice(from, to).map(itemHtml).join("")}<div style="height:${(items.length - to) * rh}px"></div>`;
    paintActive();
  }
  function renderFoot() {
    const calc = model.view?.calc || {}, list = rows.map((k) => items[k].i);
    const unique = [...new Set(list)];
    foot.innerHTML = `<div class="nt-row" role="row"><div class="nt-gut"></div>${cols.map((c, i) => {
      const kind = T.calcOptions(c.type).includes(calc[c.col]) ? calc[c.col] : "";
      const text = kind ? `<small>${esc(TEXT[kind])}</small> <b>${esc(T.calcText(c, kind, T.calculate(model, c, kind, unique), locale()))}</b>` : `<span class="nt-calc-hint">${esc(TEXT.calculate)}</span>`;
      return `<div class="nt-td${i ? "" : " nt-first"}" role="gridcell"><button type="button" class="nt-calc" data-act="calc" data-col="${esc(c.col)}" aria-haspopup="menu">${text}</button></div>`;
    }).join("")}<div class="nt-end"></div></div>`;
  }

  function renderBar() {
    if (!bar.firstChild) {
      bar.innerHTML = `<input class="nt-title" maxlength="200" spellcheck="false">
        <div class="nt-tools">
          <span class="nt-searchbox" hidden>${icon("search", 14)}<input class="nt-search" type="search"></span>
          ${[["filter", "filter"], ["sort", "sort"], ["groupby", "layers"], ["search", "search"], ["more", "more"]].map(([a, i]) => `<button type="button" class="nt-tool" data-act="${a}">${icon(i, 15)}<span class="nt-badge" hidden></span></button>`).join("")}
          <button type="button" class="nt-new" data-act="new">${icon("plus", 13)}<span></span></button>
        </div>`;
    }
    const title = bar.querySelector(".nt-title");
    title.placeholder = TEXT.untitled; title.setAttribute("aria-label", TEXT.tableName);
    if (document.activeElement !== title) title.value = model.head.name || "";
    const label = { filter: TEXT.filter, sort: TEXT.sort, groupby: TEXT.group, search: TEXT.search, more: TEXT.more };
    const count = { filter: model.view?.filter?.rules.length, sort: model.view?.sort?.length, groupby: model.view?.group ? 1 : 0 };
    for (const b of bar.querySelectorAll(".nt-tool")) {
      const a = b.dataset.act, n = count[a] || 0, badge = b.querySelector(".nt-badge");
      b.setAttribute("aria-label", label[a]); b.title = label[a];
      b.classList.toggle("on", n > 0 || (a === "search" && searching));
      badge.hidden = !n || a === "groupby"; badge.textContent = n;
    }
    bar.querySelector(".nt-new span").textContent = TEXT.newRow;
    bar.querySelector(".nt-new").setAttribute("aria-label", TEXT.newRow);
    const box = bar.querySelector(".nt-searchbox");
    box.hidden = !searching;
    bar.querySelector(".nt-search").placeholder = TEXT.search;
    bar.querySelector(".nt-search").setAttribute("aria-label", TEXT.search);
  }

  // ── Selection ──────────────────────────────────────────────────────────────
  function paintActive() {
    for (const n of body.querySelectorAll(".nt-cell")) {
      const r = +n.dataset.r, c = +n.dataset.c, on = selected(r, c);
      n.classList.toggle("sel", on); n.classList.toggle("act", !!sel && sel.r === r && sel.c === c);
      n.setAttribute("aria-selected", on);
    }
    root.classList.toggle("is-range", !!sel && (sel.r !== sel.ar || sel.c !== sel.ac));
    const a = sel && document.getElementById(cellId(sel.r, sel.c));
    if (a) scroll.setAttribute("aria-activedescendant", a.id); else scroll.removeAttribute("aria-activedescendant");
  }
  function ensureVisible(r, c) {
    const rh = rowHeight(), top = head.offsetHeight + rows[r] * rh;
    if (top < scroll.scrollTop + head.offsetHeight) scroll.scrollTop = top - head.offsetHeight;
    else if (top + rh > scroll.scrollTop + scroll.clientHeight - foot.offsetHeight) scroll.scrollTop = top + rh - scroll.clientHeight + foot.offsetHeight;
    const th = head.querySelectorAll(".nt-th")[c];
    if (th && c > 0) {
      const sr = scroll.getBoundingClientRect(), r2 = th.getBoundingClientRect();
      const left = head.querySelector(".nt-first").getBoundingClientRect().right;
      if (r2.left < left) scroll.scrollLeft -= left - r2.left;
      else if (r2.right > sr.right) scroll.scrollLeft += Math.min(r2.right - sr.right, r2.left - left);
    } else if (c === 0) scroll.scrollLeft = 0;
    renderBody(false);
  }
  function select(r, c, extend = false) {
    if (!rows.length || !cols.length) return;
    r = Math.max(0, Math.min(r, rows.length - 1)); c = Math.max(0, Math.min(c, cols.length - 1));
    sel = extend && sel ? { ...sel, r, c } : { r, c, ar: r, ac: c };
    ensureVisible(r, c);
    paintActive();
  }
  const range = () => {
    if (!sel) return { r: [], c: [] };
    const span = (a, b) => Array.from({ length: Math.abs(a - b) + 1 }, (_, i) => Math.min(a, b) + i);
    return { r: span(sel.r, sel.ar), c: span(sel.c, sel.ac) };
  };
  const focusGrid = () => scroll.focus({ preventScroll: true });
  const cellEl = (r, c) => document.getElementById(cellId(r, c));

  // ── Editing a cell ─────────────────────────────────────────────────────────
  function open(r, c) {
    const col = cols[c], v = T.value(model.rows[rowAt(r).i], col.col);
    if (col.type === "url") { const u = T.safeUrl(v); if (u) ctx.api.openUrl(u); }
    if (col.type === "link") { const t = T.linkTitle(v); if (t) ctx.api.openWiki(t); }
  }

  function startEdit(initial) {
    if (!sel) return;
    finishEdit(true);
    const { r, c } = sel;
    ensureVisible(r, c);
    const col = cols[c], cell = cellEl(r, c), at = rowAt(r).i, v = T.value(model.rows[at], col.col);
    if (!cell || !T.TYPES.includes(col.type)) return;
    if (col.type === "checkbox") { if (initial === undefined || initial === " ") patch([{ row: at, col: col.col, value: v !== true }]); return; }
    const target = { row: at, col: col.col };
    const back = () => { editing = null; if (root.isConnected) { focusGrid(); paintActive(); } };
    if (T.isPicker(col.type)) {
      const get = () => ({ col: colById(target.col), picked: [].concat(T.value(model.rows[target.row], target.col) ?? []) });
      const pop = optionPicker(cell, {
        get,
        set: (names) => patch([{ ...target, value: colById(target.col).type === "multi" ? names : names[0] }]),
        edit(action, name, arg) {
          if (action === "rename") apply(T.renameOption(model, target.col, name, arg));
          else if (action === "delete") apply(T.removeOption(model, target.col, name));
          else apply(T.updateCol(model, target.col, { options: get().col.options.map((o) => (o.n === name ? { ...o, c: arg } : o)) }));
        },
        onClose: back,
      });
      if (initial?.trim()) queueMicrotask(() => { const i = pop.el.querySelector("input"); i.value = initial; i.dispatchEvent(new Event("input")); });
      return;
    }
    if (col.type === "date") { calendar(cell, v, (iso) => patch([{ ...target, value: iso || undefined }]), { onClose: back }); return; }

    const input = document.createElement("textarea");
    input.className = "nt-edit" + (col.type === "number" ? " num" : "");
    const start = col.type === "link" ? T.linkTitle(v) || T.toText(col, v) : T.toText(col, v);
    input.value = initial ?? start;
    input.rows = 1; input.spellcheck = col.type === "text";
    input.setAttribute("aria-label", nameOf(col));
    if (col.type === "number") input.inputMode = "decimal";
    if (col.type === "url") input.inputMode = "url";
    const cr = cell.getBoundingClientRect(), pr = canvas.getBoundingClientRect();
    const width = Math.max(cr.width, Math.min(240, scroll.clientWidth - 16));
    input.style.left = Math.max(0, Math.min(cr.left - pr.left, canvas.offsetWidth - width)) + "px";
    input.style.top = cr.top - pr.top + "px";
    input.style.width = width + "px";
    input.style.minHeight = cr.height + "px";
    canvas.append(input);
    const grow = () => { input.style.height = "0"; input.style.height = Math.min(220, input.scrollHeight) + "px"; };
    const suggest = col.type === "link" ? linkSuggestions(input) : null;
    editing = { ...target, input, start, typed: initial !== undefined, suggest };
    input.addEventListener("input", grow);
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (suggest?.key(e)) return;
      if (e.key === "Escape") { e.preventDefault(); finishEdit(false); focusGrid(); }
      else if (e.key === "Enter" && !(e.shiftKey && col.type === "text")) { e.preventDefault(); finishEdit(true); focusGrid(); select(sel.r + (e.shiftKey ? -1 : 1), sel.c); }
      else if (e.key === "Tab") { e.preventDefault(); finishEdit(true); focusGrid(); step(e.shiftKey ? -1 : 1); }
    });
    input.addEventListener("blur", () => { if (editing?.input === input) finishEdit(true); });
    grow();
    input.focus({ preventScroll: true });
    if (initial === undefined) input.select(); else input.setSelectionRange(input.value.length, input.value.length);
    suggest?.draw();
  }

  function finishEdit(keep) {
    const e = editing;
    if (!e) return;
    editing = null;
    const text = e.input.value;
    e.suggest?.remove();
    e.input.remove();
    if (!keep || (text === e.start && !e.typed)) return;
    const col = colById(e.col);
    if (!col || !model.rows[e.row]) return;
    const v = T.fromText(col, text, decimalMark());
    if (v === null) { ctx.api.toast(TEXT.skipped(1)); return; }
    patch([{ row: e.row, col: e.col, value: v }]);
  }

  /** Note titles under a link cell while typing. */
  function linkSuggestions(input) {
    const box = document.createElement("div");
    box.className = "menu nt-pop nt-suggest";
    box.setAttribute("role", "listbox");
    let list = [], at = -1;
    const pick = (t) => { input.value = t; finishEdit(true); focusGrid(); };
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      list = (ctx.api.noteTitles?.() || []).filter((t) => t.toLowerCase().includes(q) && t.toLowerCase() !== q).slice(0, 6);
      at = Math.min(at, list.length - 1);
      box.textContent = "";
      fillMenu(box, list.map((t, i) => ({ label: t, icon: "notes", keep: true, checked: i === at ? true : undefined, run: () => pick(t) })), () => {});
      if (!list.length) { box.remove(); return; }
      const r = input.getBoundingClientRect();
      box.style.left = Math.min(r.left, innerWidth - 260) + "px";
      box.style.top = r.bottom + 4 + "px";
      document.body.append(box);
    };
    box.addEventListener("pointerdown", (e) => e.preventDefault()); // the field keeps focus
    input.addEventListener("input", () => { at = -1; draw(); });
    return {
      draw,
      remove: () => box.remove(),
      key(e) {
        if (!list.length || !box.isConnected) return false;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : list.length)) % (list.length + (at < 0 && e.key === "ArrowUp" ? 1 : 0)); draw(); return true; }
        if (e.key === "Enter" && at >= 0) { e.preventDefault(); pick(list[at]); return true; }
        return false;
      },
    };
  }

  /** Tab: next or previous cell, wrapping over rows. False at the ends, so focus can leave the table. */
  function step(dir) {
    if (!sel) return false;
    let c = sel.c + dir, r = sel.r;
    if (c >= cols.length) { c = 0; r++; } else if (c < 0) { c = cols.length - 1; r--; }
    if (r < 0 || r >= rows.length) return false;
    select(r, c);
    return true;
  }

  // ── Rows ───────────────────────────────────────────────────────────────────
  /** A new row that already matches the simple filters and the group it was added from. */
  function blankRow() {
    const row = {};
    if (model.view?.filter?.mode !== "or") for (const rule of model.view?.filter?.rules || []) {
      const col = colById(rule.col);
      if (!col) continue;
      if (rule.op === "checked") row[col.col] = true;
      else if (rule.op === "is" || (rule.op === "contains" && col.type === "multi")) { const v = T.fromText(col, rule.value, decimalMark()); if (v !== undefined && v !== null) row[col.col] = v; }
    }
    return row;
  }
  function addRows(at, list) {
    for (const r of list) pinned.add(r);
    return apply(T.insertRows(model, at, list));
  }
  function newRow(at = model.rows.length, from = null) {
    finishEdit(true);
    const row = from ? { ...from } : blankRow();
    if (!addRows(at, [row])) return;
    const i = model.rows.indexOf(row);
    const r = rows.findIndex((k) => items[k].i === i);
    if (r >= 0) { focusGrid(); select(r, 0); }
    if (r >= 0 && !from && !T.isPicker(cols[0].type) && cols[0].type !== "date" && cols[0].type !== "checkbox") startEdit();
  }
  const rowsInSelection = (r) => (sel && range().r.includes(r) ? range().r : [r]).map((k) => rowAt(k).i);
  function rowMenu(r, anchor) {
    const at = rowAt(r).i, list = rowsInSelection(r);
    const by = (dir) => {
      const other = rowAt(r + dir)?.i;
      if (sorted()) { ctx.api.toast(TEXT.sortedNoDrag); return; }
      if (other !== undefined && apply(T.moveRow(model, at, dir < 0 ? other : other + 1))) select(r + dir, sel?.c ?? 0);
    };
    menu(anchor, [
      { head: list.length > 1 ? TEXT.rows(list.length) : TEXT.row(r + 1) },
      { label: TEXT.insertAbove, icon: "arrowUp", run: () => newRow(at) },
      { label: TEXT.insertBelow, icon: "arrowDown", run: () => newRow(at + 1) },
      { label: TEXT.duplicate, icon: "copy", run: () => addRows(Math.max(...list) + 1, [...new Set(list)].sort((a, b) => a - b).map((i) => ({ ...model.rows[i] }))) },
      r > 0 && { label: TEXT.moveUp, icon: "arrowUp", run: () => by(-1) },
      r < rows.length - 1 && { label: TEXT.moveDown, icon: "arrowDown", run: () => by(1) },
      "-",
      { label: TEXT.delete, icon: "trash", danger: true, run: () => { apply(T.deleteRows(model, list)); if (sel) select(Math.min(sel.r, sel.ar), sel.c); focusGrid(); } },
    ]);
  }

  // ── Columns ────────────────────────────────────────────────────────────────
  function addColumn(at) {
    const n = model.cols.length + 1;
    const next = T.addCol(model, at, { name: TEXT.column(n) });
    if (next.cols.length > T.LIMITS.cols) { ctx.api.toast(TEXT.tooLarge); return; }
    const cid = next.cols[at].col;
    if (apply(next)) { const th = head.querySelector(`[data-col="${cid}"] .nt-thb`); th?.scrollIntoView({ block: "nearest", inline: "nearest" }); if (th) columnMenu(cid, th, true); }
  }
  async function changeType(cid, type) {
    const { model: next, lost } = T.retype(model, cid, type, decimalMark());
    if (lost && !(await window.confirm(TEXT.lost(lost)))) return;
    const view = next.view && { ...next.view };
    if (view) { // rules, grouping and totals that no longer fit the type go
      if (view.filter) view.filter = { ...view.filter, rules: view.filter.rules.filter((r) => r.col !== cid || T.filterOps(type).includes(r.op)) };
      if (view.group === cid && !(T.isPicker(type) || type === "checkbox")) delete view.group;
      if (view.calc?.[cid] && !T.calcOptions(type).includes(view.calc[cid])) { view.calc = { ...view.calc }; delete view.calc[cid]; }
    }
    apply({ ...next, view });
  }
  function columnMenu(cid, anchor, fresh = false) {
    const col = colById(cid), at = model.cols.indexOf(col), vis = cols.indexOf(col);
    const name = document.createElement("input");
    name.className = "nt-input"; name.value = col.name; name.maxLength = 200; name.setAttribute("aria-label", TEXT.columnName); name.placeholder = TEXT.columnName;
    const rename = () => { if (colById(cid) && name.value !== colById(cid).name) apply(T.updateCol(model, cid, { name: name.value })); };
    const sortBy = (dir) => setView({ sort: [{ col: cid, dir }] });
    const move = (to) => { const target = cols[to]; apply(T.moveCol(model, at, model.cols.indexOf(target) + (to > vis ? 1 : 0))); };
    const sub = (b, list) => menu(b, list, { className: "nt-small" });
    const pop = popover(anchor, (el, close) => {
      name.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); rename(); close(); } });
      fillMenu(el, [
        { node: name },
        { label: TEXT.type, icon: TYPE_ICON[col.type] || "info", sub: TEXT[col.type] || TEXT.unknown, more: true, keep: true, run: (b) => sub(b, T.TYPES.map((t) => ({ label: TEXT[t], icon: TYPE_ICON[t], checked: t === col.type, run: () => { close(); changeType(cid, t); } }))) },
        col.type === "number" && { label: TEXT.format, icon: "hash", sub: TEXT[col.fmt || "plain"], more: true, keep: true, run: (b) => sub(b, T.NUM_FORMATS.map((f) => ({ label: TEXT[f], checked: f === (col.fmt || "plain"), run: () => { close(); apply(T.updateCol(model, cid, { fmt: f === "plain" ? undefined : f })); } }))) },
        col.type === "number" && { label: TEXT.decimals, icon: "ruler", sub: col.dec == null ? TEXT.auto : String(col.dec), more: true, keep: true, run: (b) => sub(b, [undefined, 0, 1, 2, 3, 4].map((d) => ({ label: d === undefined ? TEXT.auto : String(d), checked: d === col.dec, run: () => { close(); apply(T.updateCol(model, cid, { dec: d })); } }))) },
        "-",
        { label: TEXT.asc, icon: "arrowUp", run: () => sortBy("asc") },
        { label: TEXT.desc, icon: "arrowDown", run: () => sortBy("desc") },
        { label: TEXT.filter, icon: "filter", run: () => { addRule(cid); filterPanel(bar.querySelector('[data-act="filter"]')); } },
        (T.isPicker(col.type) || col.type === "checkbox") && { label: TEXT.group, icon: "layers", checked: model.view?.group === cid, run: () => { closed.clear(); setView({ group: model.view?.group === cid ? null : cid }); } },
        "-",
        { label: TEXT.insertLeft, icon: "arrowLeft", run: () => addColumn(at) },
        { label: TEXT.insertRight, icon: "arrowRight", run: () => addColumn(at + 1) },
        vis > 0 && { label: TEXT.moveLeft, icon: "arrowLeft", run: () => move(vis - 1) },
        vis < cols.length - 1 && { label: TEXT.moveRight, icon: "arrowRight", run: () => move(vis + 1) },
        cols.length > 1 && { label: TEXT.hide, icon: "eyeOff", run: () => apply(T.updateCol(model, cid, { hidden: true })) },
        { label: TEXT.duplicate, icon: "copy", run: () => apply(T.duplicateCol(model, cid, nameOf(col))) },
        { label: TEXT.delete, icon: "trash", danger: true, run: () => apply(T.removeCol(model, cid)) },
      ], close);
    }, { label: nameOf(col), onClose: rename });
    if (fresh) queueMicrotask(() => { name.focus(); name.select(); });
    return pop;
  }

  // ── View panels ────────────────────────────────────────────────────────────
  const rules = () => model.view?.filter?.rules || [];
  const setRules = (list, mode = model.view?.filter?.mode) => setView({ filter: { ...(model.view?.filter || {}), mode: mode || "and", rules: list } });
  function addRule(cid = cols[0]?.col) {
    const col = colById(cid);
    if (col && rules().length < 20) setRules([...rules(), { col: cid, op: T.filterOps(col.type)[0] }]);
  }
  const columnOptions = () => model.cols.map((c) => [c.col, nameOf(c)]);
  const iconButton = (name, label, run) => { const b = document.createElement("button"); b.type = "button"; b.className = "nt-iconbtn"; b.innerHTML = icon(name, 14); b.setAttribute("aria-label", label); b.addEventListener("click", run); return b; };
  const textButton = (name, label, run) => { const b = document.createElement("button"); b.type = "button"; b.className = "nt-textbtn"; b.innerHTML = `${icon(name, 13)}<span>${esc(label)}</span>`; b.addEventListener("click", run); return b; };
  const line = (...nodes) => { const d = document.createElement("div"); d.className = "nt-rule"; d.append(...nodes); return d; };

  function panel(anchor, label, build) {
    if (!anchor) return;
    popover(anchor, (el) => {
      el.classList.add("nt-panel");
      const draw = () => { el.textContent = ""; build(el, draw); };
      draw();
    }, { label });
  }
  const filterPanel = (anchor) => panel(anchor, TEXT.filter, (el, draw) => {
    const list = rules();
    const change = (i, next) => { setRules(list.map((r, k) => (k === i ? next : r))); draw(); };
    if (list.length > 1) el.append(line(dropdown(model.view.filter.mode === "or" ? "or" : "and", [["and", TEXT.and], ["or", TEXT.or]], (m) => { setRules(list, m); draw(); })));
    list.forEach((rule, i) => {
      const col = colById(rule.col);
      if (!col) return;
      const nodes = [
        dropdown(rule.col, columnOptions(), (cid) => change(i, { col: cid, op: T.filterOps(colById(cid).type)[0] }), TEXT.filter),
        dropdown(rule.op, T.filterOps(col.type).map((o) => [o, TEXT[OPS[o]]]), (op) => change(i, { ...rule, op })),
      ];
      if (!["empty", "not_empty", "checked", "unchecked"].includes(rule.op)) {
        if (T.isPicker(col.type) && col.options?.length) nodes.push(dropdown(rule.value ?? "", [["", "…"], ...col.options.map((o) => [o.n, o.n])], (v) => change(i, { ...rule, value: v }), TEXT.value));
        else {
          const input = document.createElement("input");
          input.className = "nt-input"; input.value = rule.value ?? ""; input.placeholder = col.type === "date" ? "YYYY-MM-DD" : TEXT.value; input.setAttribute("aria-label", TEXT.value);
          const save = () => { if (input.value !== (rule.value ?? "")) { rule = { ...rule, value: input.value }; setRules(rules().map((r, k) => (k === i ? rule : r))); } };
          input.addEventListener("change", save);
          input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
          nodes.push(input);
        }
      }
      nodes.push(iconButton("close", TEXT.removeRule, () => { setRules(list.filter((_, k) => k !== i)); draw(); }));
      el.append(line(...nodes));
    });
    el.append(line(textButton("plus", TEXT.addFilter, () => { addRule(); draw(); }), ...(list.length ? [textButton("trash", TEXT.clearAll, () => { setRules([]); draw(); })] : [])));
  });
  const sortPanel = (anchor) => panel(anchor, TEXT.sort, (el, draw) => {
    const list = model.view?.sort || [];
    const set = (next) => { setView({ sort: next }); draw(); };
    list.forEach((s, i) => el.append(line(
      dropdown(s.col, columnOptions(), (col) => set(list.map((x, k) => (k === i ? { ...x, col } : x))), TEXT.sort),
      dropdown(s.dir === "desc" ? "desc" : "asc", [["asc", TEXT.asc], ["desc", TEXT.desc]], (dir) => set(list.map((x, k) => (k === i ? { ...x, dir } : x)))),
      iconButton("close", TEXT.removeRule, () => set(list.filter((_, k) => k !== i))),
    )));
    const free = model.cols.find((c) => !list.some((s) => s.col === c.col));
    el.append(line(...(free && list.length < 8 ? [textButton("plus", TEXT.addSort, () => set([...list, { col: free.col, dir: "asc" }]))] : []), ...(list.length ? [textButton("trash", TEXT.clearAll, () => set([]))] : [])));
  });
  function groupMenu(anchor) {
    const set = (group) => { closed.clear(); setView({ group }); };
    menu(anchor, [{ label: TEXT.none, checked: !model.view?.group, run: () => set(null) },
      ...model.cols.filter((c) => T.isPicker(c.type) || c.type === "checkbox").map((c) => ({ label: nameOf(c), icon: TYPE_ICON[c.type], checked: model.view?.group === c.col, run: () => set(c.col) }))]);
  }
  function moreMenu(anchor) {
    const hidden = model.cols.filter((c) => c.hidden);
    menu(anchor, [
      { label: TEXT.undo, icon: "undo", run: () => history(false) },
      hidden.length && { head: TEXT.hidden },
      ...hidden.map((c) => ({ label: nameOf(c), icon: "eye", run: () => apply(T.updateCol(model, c.col, { hidden: undefined })) })),
      "-",
      { label: TEXT.importCsv, icon: "download", run: () => pickCsv(ctx.api, importModel) },
      { label: TEXT.exportCsv, icon: "share", run: () => saveCsv(ctx.api, model.head.name, T.toCsv(model)) },
      ctx.chart && { label: TEXT.makeChart, icon: "barChart", run: () => ctx.chart(source, model.head.name) },
      { label: TEXT.toMarkdown, icon: "table", run: toMarkdown },
      { label: TEXT.editSource, icon: "code", run: () => ctx.revealSource(source) },
    ]);
  }
  /** An empty table takes the file as it is; otherwise its rows are appended, matched to columns by name. */
  function importModel(data) {
    if (model.rows.every((r) => !Object.keys(r).length)) { apply({ ...data, head: { ...model.head, name: model.head.name || data.head.name } }); return; }
    let next = model;
    const map = data.cols.map((c) => {
      let own = next.cols.find((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase());
      if (!own) { next = T.addCol(next, next.cols.length, { ...c, col: T.newId(next) }); own = next.cols[next.cols.length - 1]; }
      return [c, own];
    });
    let skipped = 0;
    const added = data.rows.map((row) => {
      const out = {};
      for (const [from, to] of map) {
        const v = T.fromText(to, T.toText(from, T.value(row, from.col)), decimalMark());
        if (v === null) skipped++; else if (v !== undefined) out[to.col] = v;
      }
      return out;
    });
    const start = next.rows.length;
    next = T.insertRows(next, start, added);
    next = T.setCells(next, added.flatMap((r, k) => Object.entries(r).map(([col, value]) => ({ row: start + k, col, value }))));
    if (apply(next) && skipped) ctx.api.toast(TEXT.skipped(skipped));
  }
  async function toMarkdown() {
    const { text, lost } = T.toMarkdown(model);
    const what = lost.map((l) => TEXT["lost" + l[0].toUpperCase() + l.slice(1)]).join(", ");
    if (lost.length && !(await window.confirm(TEXT.lostMarkdown(what)))) return;
    ctx.replaceAll(source, text);
  }

  // ── Clipboard ──────────────────────────────────────────────────────────────
  const rangeText = () => {
    const { r, c } = range();
    return T.toDelimited(r.map((k) => c.map((j) => T.toText(cols[j], T.value(model.rows[rowAt(k).i], cols[j].col)))));
  };
  const clearRange = () => {
    const { r, c } = range();
    patch(r.flatMap((k) => c.map((j) => ({ row: rowAt(k).i, col: cols[j].col, value: undefined }))));
  };
  function paste(text) {
    if (!sel) return;
    const grid = T.parseDelimited(text, "\t");
    if (!grid.length) return;
    const { r, c } = range();
    const fill = grid.length === 1 && grid[0].length === 1;
    const r0 = r[0], c0 = c[0], height = fill ? r.length : grid.length, width = fill ? c.length : Math.max(...grid.map((x) => x.length));
    let next = model;
    const targets = cols.slice(c0, c0 + width).map((x) => x.col);
    while (targets.length < width && next.cols.length < T.LIMITS.cols) { next = T.addCol(next, next.cols.length, { name: TEXT.column(next.cols.length + 1) }); targets.push(next.cols[next.cols.length - 1].col); }
    const cells = [], added = [];
    let skipped = 0;
    for (let y = 0; y < height; y++) {
      let at = rowAt(r0 + y)?.i;
      if (at === undefined) {
        if (next.rows.length >= T.LIMITS.rows) { ctx.api.toast(TEXT.tooLarge); break; }
        const row = blankRow();
        added.push(row); pinned.add(row);
        at = next.rows.length;
        next = T.insertRows(next, at, [row]);
      }
      targets.forEach((cid, x) => {
        const col = T.colById(next, cid), raw = fill ? grid[0][0] : grid[y][x];
        if (raw === undefined || !T.TYPES.includes(col.type)) return;
        const v = T.fromText(col, raw, decimalMark());
        if (v === null) skipped++; else cells.push({ row: at, col: cid, value: v });
      });
    }
    const out = T.setCells(next, cells);
    for (const row of added) { const i = next.rows.indexOf(row); pinned.delete(row); pinned.add(out.rows[i]); }
    if (!apply(out)) return;
    if (!fill && rows.length) { sel = { ar: r0, ac: c0, r: Math.min(rows.length - 1, r0 + height - 1), c: Math.min(cols.length - 1, c0 + width - 1) }; paintActive(); }
    if (skipped) ctx.api.toast(TEXT.skipped(skipped));
  }
  function onClipboard(e) {
    if (!model || editing || !sel || !(document.activeElement === scroll || document.activeElement === sink)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.type === "paste") paste(e.clipboardData.getData("text/plain"));
    else { e.clipboardData.setData("text/plain", rangeText()); if (e.type === "cut") clearRange(); }
    if (document.activeElement === sink) focusGrid();
  }
  const clipboard = (on) => { for (const t of ["copy", "cut", "paste"]) document[on ? "addEventListener" : "removeEventListener"](t, onClipboard, true); };
  root.addEventListener("focusin", () => clipboard(true));
  root.addEventListener("focusout", (e) => { if (!root.contains(e.relatedTarget)) clipboard(false); });

  // ── Keyboard ───────────────────────────────────────────────────────────────
  scroll.addEventListener("focus", () => { if (!sel && rows.length && cols.length && scroll.matches(":focus-visible")) select(0, 0); });
  scroll.addEventListener("keydown", (e) => {
    if (!model || e.isComposing || e.target !== scroll) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    const key = e.key.toLowerCase();
    if (isMod(e) && key === "z") { done(); history(e.shiftKey); return; }
    if (isMod(e) && key === "y") { done(); history(true); return; }
    if (!sel) { if (/^Arrow|^Enter$/.test(e.key) && rows.length) { done(); select(0, 0); } return; }
    if (isMod(e) && "cxv".includes(key) && key.length === 1) { // let the browser's own clipboard event fire, on a field that accepts it
      e.stopPropagation();
      sink.value = key === "v" ? "" : " "; sink.focus({ preventScroll: true }); sink.select();
      setTimeout(() => { if (document.activeElement === sink) focusGrid(); }, 50);
      return;
    }
    if (isMod(e) && key === "a") { done(); sel = { ar: 0, ac: 0, r: rows.length - 1, c: cols.length - 1 }; paintActive(); return; }
    if (isMod(e) && key === "d") { done(); const list = [...new Set(rowsInSelection(sel.r))].sort((a, b) => a - b); addRows(list[list.length - 1] + 1, list.map((i) => ({ ...model.rows[i] }))); return; }
    const page = Math.max(1, Math.floor(scroll.clientHeight / rowHeight()) - 3);
    const moves = {
      ArrowUp: [isMod(e) ? 0 : sel.r - 1, sel.c], ArrowDown: [isMod(e) ? rows.length - 1 : sel.r + 1, sel.c],
      ArrowLeft: [sel.r, isMod(e) ? 0 : sel.c - 1], ArrowRight: [sel.r, isMod(e) ? cols.length - 1 : sel.c + 1],
      Home: [isMod(e) ? 0 : sel.r, 0], End: [isMod(e) ? rows.length - 1 : sel.r, cols.length - 1],
      PageUp: [sel.r - page, sel.c], PageDown: [sel.r + page, sel.c],
    };
    if (moves[e.key]) { done(); select(...moves[e.key], e.shiftKey); }
    else if (e.key === "Tab") { if (step(e.shiftKey ? -1 : 1)) done(); }
    else if (e.key === "Enter" && isMod(e)) { done(); open(sel.r, sel.c); }
    else if (e.key === "Enter" && e.shiftKey) { done(); newRow(rowAt(sel.r).i + 1); }
    else if (e.key === "Enter" || e.key === "F2") { done(); startEdit(); }
    else if (e.key === "Delete" || e.key === "Backspace") { done(); clearRange(); }
    else if (e.key === "Escape") { if (sel.r !== sel.ar || sel.c !== sel.ac) { done(); sel = { ...sel, ar: sel.r, ac: sel.c }; paintActive(); } }
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { done(); rowMenu(sel.r, cellEl(sel.r, sel.c)); }
    else if (e.key.length === 1 && !isMod(e) && !e.altKey) { done(); startEdit(e.key); }
  });

  // ── Pointer: range selection, row and column dragging, resizing ────────────
  function beginDrag(e, kind, data) {
    drag = { kind, x: e.clientX, y: e.clientY, live: false, id: e.pointerId, ...data };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }
  root.addEventListener("pointerdown", (e) => {
    if (!model || e.button !== 0) return;
    justDragged = false;
    const t = e.target;
    const resize = t.closest(".nt-resize");
    if (resize) {
      e.preventDefault(); e.stopPropagation();
      const th = resize.closest(".nt-th");
      beginDrag(e, "resize", { col: th.dataset.col, start: th.getBoundingClientRect().width, live: true });
      return;
    }
    const grip = t.closest(".nt-rowbtn");
    if (grip) { beginDrag(e, "row", { r: +grip.closest(".nt-row").dataset.r }); return; }
    if (e.pointerType !== "mouse") return; // fingers scroll; a tap arrives as a click
    const th = t.closest(".nt-thb");
    if (th) { beginDrag(e, "col", { col: th.closest(".nt-th").dataset.col }); return; }
    const cell = t.closest(".nt-cell");
    if (!cell) return;
    e.preventDefault();
    finishEdit(true);
    focusGrid();
    select(+cell.dataset.r, +cell.dataset.c, e.shiftKey);
    if (e.shiftKey) justDragged = true; else beginDrag(e, "range", {});
  });
  function showMark(rect, vertical) {
    const base = canvas.getBoundingClientRect();
    mark.hidden = false;
    Object.assign(mark.style, vertical
      ? { left: rect.x - base.left - 1 + "px", top: scroll.scrollTop + "px", width: "2px", height: scroll.clientHeight + "px" }
      : { left: "0px", top: rect.y - base.top - 1 + "px", width: "100%", height: "2px" });
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.live) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; drag.live = true; }
    const sr = scroll.getBoundingClientRect();
    if (drag.kind === "row") {
      if (e.clientY < sr.top + 48) scroll.scrollTop -= 14; else if (e.clientY > sr.bottom - 48) scroll.scrollTop += 14;
    } else if (drag.kind !== "resize") {
      if (e.clientX < sr.left + 32) scroll.scrollLeft -= 14; else if (e.clientX > sr.right - 32) scroll.scrollLeft += 14;
    }
    if (drag.kind === "resize") {
      drag.w = Math.round(Math.max(60, Math.min(800, drag.start + e.clientX - drag.x)));
      const i = cols.findIndex((c) => c.col === drag.col);
      const parts = root.style.getPropertyValue("--nt-cols").split(" ");
      const delta = drag.w - parseFloat(parts[i + 1]);
      parts[i + 1] = drag.w + "px";
      root.style.setProperty("--nt-cols", parts.join(" "));
      canvas.style.width = parseFloat(canvas.style.width) + delta + "px";
      return;
    }
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (drag.kind === "range") {
      const cell = under?.closest?.(".nt-cell");
      if (cell && root.contains(cell)) { justDragged = true; select(+cell.dataset.r, +cell.dataset.c, true); }
    } else if (drag.kind === "col") {
      const th = under?.closest?.(".nt-th");
      if (!th || !root.contains(th)) return;
      const r = th.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
      drag.to = model.cols.findIndex((c) => c.col === th.dataset.col) + (after ? 1 : 0);
      showMark({ x: after ? r.right : r.left }, true);
    } else {
      const row = under?.closest?.(".nt-row[data-r], .nt-grouprow, .nt-add");
      if (!row || !root.contains(row)) return;
      const box = (row.closest(".nt-line") || row).getBoundingClientRect(), after = e.clientY > box.top + box.height / 2;
      const k = shown[0] + [...body.children].indexOf(row.closest(".nt-line") || row) - 1;
      drag.drop = after ? k + 1 : k;
      showMark({ y: after ? box.bottom : box.top }, false);
    }
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    mark.hidden = true;
    if (d.kind === "range" || !d.live) return;
    justDragged = true;
    if (e.type === "pointercancel") { render(); return; }
    if (d.kind === "resize") { if (d.w) apply(T.updateCol(model, d.col, { w: d.w })); }
    else if (d.kind === "col") { if (d.to !== undefined) apply(T.moveCol(model, model.cols.findIndex((c) => c.col === d.col), d.to)); }
    else if (d.drop !== undefined) dropRow(d.r, d.drop);
  }
  /** `drop` is the body line the row goes in front of. In a grouped view it takes over that group's value. */
  function dropRow(r, drop) {
    const from = rowAt(r).i;
    let group = null;
    for (let k = Math.min(drop, items.length) - 1; k >= 0 && !group; k--) if (items[k].t === "group") group = items[k];
    let next = model, moved = model.rows[from];
    const gc = model.view?.group && colById(model.view.group);
    if (gc && group && gc.type !== "multi") {
      const value = gc.type === "checkbox" ? group.key === "true" : group.key || undefined;
      next = T.setCells(model, [{ row: from, col: gc.col, value }]);
      moved = next.rows[from];
    }
    if (sorted()) { if (next !== model) apply(next); else ctx.api.toast(TEXT.sortedNoDrag); return; }
    const after = items.slice(drop).find((x) => x.t === "row");
    const before = items.slice(0, drop).reverse().find((x) => x.t === "row");
    const to = after && (!before || items.indexOf(after) === drop) ? after.i : before ? before.i + 1 : next.rows.length;
    apply(T.moveRow(next, next.rows.indexOf(moved), to));
  }

  root.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!model) return;
    if (justDragged) { justDragged = false; e.preventDefault(); return; }
    const link = e.target.closest("a");
    const cell = e.target.closest(".nt-cell");
    if (link) {
      e.preventDefault();
      if (link.dataset.wiki) ctx.api.openWiki(link.dataset.wiki); else if (link.dataset.url) ctx.api.openUrl(link.dataset.url);
      return;
    }
    if (cell) {
      select(+cell.dataset.r, +cell.dataset.c);
      focusGrid();
      startEdit();
      return;
    }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "row") rowMenu(+b.closest(".nt-row").dataset.r, b);
    else if (act === "new") newRow();
    else if (act === "col") columnMenu(b.closest(".nt-th").dataset.col, b);
    else if (act === "addcol") addColumn(model.cols.length);
    else if (act === "group") { const k = b.dataset.key; closed.has(k) ? closed.delete(k) : closed.add(k); render(); }
    else if (act === "calc") {
      const col = colById(b.dataset.col), calc = model.view?.calc || {};
      const set = (kind) => { const next = { ...calc }; if (kind) next[col.col] = kind; else delete next[col.col]; setView({ calc: next }); };
      menu(b, [{ label: TEXT.none, checked: !calc[col.col], run: () => set("") }, ...T.calcOptions(col.type).map((k) => ({ label: calcLabels()[k], checked: calc[col.col] === k, run: () => set(k) }))]);
    }
    else if (act === "filter") { if (!rules().length) addRule(); filterPanel(bar.querySelector('[data-act="filter"]')); }
    else if (act === "sort") sortPanel(b);
    else if (act === "groupby") groupMenu(b);
    else if (act === "more") moreMenu(b);
    else if (act === "search") {
      searching = !searching;
      if (!searching) search = "";
      render();
      if (searching) bar.querySelector(".nt-search").focus();
    }
  });
  root.addEventListener("contextmenu", (e) => {
    const cell = e.target.closest(".nt-cell, .nt-rowbtn");
    if (!cell || !model) return;
    e.preventDefault(); e.stopPropagation();
    const r = +cell.closest(".nt-row").dataset.r;
    if (!selected(r, +(cell.dataset.c ?? 0))) select(r, +(cell.dataset.c ?? 0));
    rowMenu(r, new DOMRect(e.clientX, e.clientY, 0, 0));
  });
  root.addEventListener("dblclick", (e) => e.stopPropagation());
  bar.addEventListener("input", (e) => {
    if (e.target.matches(".nt-search")) { search = e.target.value; sel = null; scroll.scrollTop = 0; layout(); renderBody(true); renderFoot(); }
  });
  bar.addEventListener("change", (e) => {
    if (!e.target.matches(".nt-title")) return;
    const head = { ...model.head, name: e.target.value };
    if (!head.name) delete head.name;
    apply({ ...model, head });
  });
  bar.addEventListener("keydown", (e) => {
    if (!e.target.matches("input")) return;
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); e.target.matches(".nt-title") ? e.target.blur() : focusGrid(); }
    if (e.key === "Escape" && e.target.matches(".nt-search")) { searching = false; search = ""; render(); focusGrid(); }
  });
  scroll.addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (model) renderBody(false); }); }, { passive: true });

  let width = 0;
  const resized = new ResizeObserver(() => { if (model && root.clientWidth && root.clientWidth !== width) { width = root.clientWidth; render(); } });
  resized.observe(root);

  const first = load(ctx.source);
  if (first.error) { root.textContent = errorText(first); root.classList.add("pv-error"); }
  else render();
  return { update, get model() { return model; } };
}
