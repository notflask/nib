// Kanban (extension): notes with `kanban: true` in their front matter are shown as a board.
// Columns are `## Headings`, cards are task or bullet lines. The board only rewrites the lines it touches.
import { icon } from "../icons.js";
import { NEW_BOARD, addCard, addColumn, boardFlag, cardParts, columnParts, deleteCard, deleteColumn, editCard, moveCard, moveColumn, parseBoard, renameColumn, toggleCard } from "./kanban-model.js";
import { i18nObject, f, tx, txn } from "../i18n.js";

export const TEXT = i18nObject("kanban", {
  title: "Board",
  toggle: "Toggle board view",
  newBoard: "New board",
  boardNote: "Board",
  addCard: "Add a card",
  addCardPlaceholder: "Card title",
  addColumn: "Add column",
  columnPlaceholder: "Column name",
  empty: "No cards",
  cardCount: (n) => txn(n, "{n} card", "{n} cards"),
  wip: (n, max) => `${n}/${max}`,
  wipOver: "Over the work-in-progress limit",
  rename: "Rename column",
  moveLeft: "Move column left",
  moveRight: "Move column right",
  delete: "Delete column",
  collapse: "Collapse column",
  expand: "Expand column",
  deleteCard: "Delete card",
  editCard: "Edit card",
  done: "Done",
  cardDeleted: "Card deleted",
  columnDeleted: "Column deleted",
  undo: "Undo",
  hint: "Drag cards between columns · Alt+↑↓←→ moves a card · Enter edits · Space checks",
  noColumns: "This board has no columns yet.",
  menu: "Column menu",
  dragCard: "Card",
});

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const COLLAPSE_KEY = "kanban.collapsed";
const readCollapsed = () => { try { return JSON.parse(localStorage.getItem(COLLAPSE_KEY) || "{}") || {}; } catch { return {}; } };

export function activate(api) {
  const isBoard = (meta, body) => !!meta?.kanban || boardFlag(body) || !!meta?.tags?.some((t) => String(t).toLowerCase() === "kanban");
  api.registerNoteView({
    id: "board", title: TEXT.title, icon: "board",
    match: isBoard,
    mount(el, ctx) { this._b = createBoard(el, ctx); },
    update(body) { this._b?.update(body); },
    unmount() { this._b?.destroy(); this._b = null; },
  });
  api.registerCommand({ id: "toggle", title: TEXT.toggle, icon: "board", when: () => isBoard(api.note.meta(), api.note.body()), run: () => api.toggleNoteView?.("board") });
  api.registerCommand({
    id: "new", title: TEXT.newBoard, icon: "board",
    run: () => api.createNote?.({ title: TEXT.boardNote, body: NEW_BOARD }),
  });
}

function createBoard(root, ctx) {
  let board = parseBoard(ctx.getBody());
  const collapsed = () => readCollapsed()[ctx.noteId] || [];
  const setCollapsed = (list) => { const all = readCollapsed(); all[ctx.noteId] = list; try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(all)); } catch { /* blocked */ } };

  root.classList.add("kb-root");
  root.innerHTML = `<div class="kb-scroll"><div class="kb" role="list"></div></div><div class="kb-foot"><span class="kb-hint">${esc(TEXT.hint)}</span><span class="kb-snack" hidden></span></div>`;
  const kb = root.querySelector(".kb"), scroll = root.querySelector(".kb-scroll"), snack = root.querySelector(".kb-snack");
  let focusKey = null, snackTimer = 0, drag = null, popover = null;

  const apply = (next) => { if (next === board.lines.join("")) return; ctx.setBody(next); board = parseBoard(next); render(); };
  const remember = () => {
    const a = document.activeElement;
    focusKey = a && root.contains(a) && a.dataset.key ? a.dataset.key : null;
  };

  function showSnack(text) {
    snack.hidden = false;
    snack.innerHTML = `${esc(text)} <button type="button" class="kb-link" data-act="undo">${esc(TEXT.undo)}</button>`;
    clearTimeout(snackTimer);
    snackTimer = setTimeout(() => { snack.hidden = true; }, 6000);
  }

  function cardHtml(card, ci, ki) {
    const p = cardParts(card.text);
    const chips = [...p.tags.map((t) => `<span class="kb-chip tag">#${esc(t)}</span>`), p.due ? `<span class="kb-chip due${p.due < new Date().toISOString().slice(0, 10) && !card.done ? " late" : ""}">${esc(p.due)}</span>` : ""].join("");
    const desc = card.description.length ? `<ul class="kb-desc">${card.description.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : "";
    return `<div class="kb-card${card.done ? " is-done" : ""}" role="listitem" tabindex="0" data-key="c${ci}.${ki}" data-ci="${ci}" data-ki="${ki}" aria-label="${esc(p.title)}">
      <button type="button" class="kb-check" data-act="toggle" aria-label="${esc(TEXT.done)}" aria-pressed="${card.done}">${card.done ? icon("check", 12) : ""}</button>
      <div class="kb-card-main"><div class="kb-title">${esc(p.title) || "&nbsp;"}</div>${chips ? `<div class="kb-chips">${chips}</div>` : ""}${desc}</div>
      <button type="button" class="kb-x" data-act="delete-card" aria-label="${esc(TEXT.deleteCard)}" title="${esc(TEXT.deleteCard)}">${icon("close", 12)}</button></div>`;
  }

  function render() {
    const keepX = scroll.scrollLeft;
    const fold = collapsed();
    if (!board.columns.length) {
      kb.innerHTML = `<div class="kb-empty">${esc(TEXT.noColumns)}</div>`;
    } else {
      kb.innerHTML = board.columns.map((c, ci) => {
        const p = columnParts(c.text);
        const closed = fold.includes(c.text);
        const over = p.wip && c.cards.length > p.wip;
        return `<section class="kb-col${closed ? " is-closed" : ""}" data-ci="${ci}" aria-label="${esc(p.title)}">
          <header class="kb-col-head">
            <button type="button" class="kb-fold" data-act="fold" data-key="h${ci}" aria-expanded="${!closed}" aria-label="${esc(closed ? TEXT.expand : TEXT.collapse)}">${icon("chevronDown", 12)}</button>
            <h3 class="kb-col-title" data-act="rename" title="${esc(TEXT.rename)}">${esc(p.title)}</h3>
            <span class="kb-count${over ? " over" : ""}" ${over ? `title="${esc(TEXT.wipOver)}"` : ""}>${p.wip ? esc(TEXT.wip(c.cards.length, p.wip)) : c.cards.length}</span>
            <button type="button" class="kb-x show" data-act="menu" aria-haspopup="menu" aria-label="${esc(TEXT.menu)}" data-key="m${ci}">${icon("more", 14)}</button>
          </header>
          <div class="kb-cards" data-ci="${ci}">${closed ? "" : c.cards.map((card, ki) => cardHtml(card, ci, ki)).join("")}</div>
          ${closed ? "" : `<button type="button" class="kb-add" data-act="add" data-key="a${ci}">${icon("plus", 12)}<span>${esc(TEXT.addCard)}</span></button>`}
        </section>`;
      }).join("") + `<div class="kb-newcol"><button type="button" class="kb-add" data-act="add-col" data-key="ac">${icon("plus", 12)}<span>${esc(TEXT.addColumn)}</span></button></div>`;
    }
    if (!board.columns.length) kb.innerHTML += `<div class="kb-newcol"><button type="button" class="kb-add" data-act="add-col" data-key="ac">${icon("plus", 12)}<span>${esc(TEXT.addColumn)}</span></button></div>`;
    scroll.scrollLeft = keepX;
    if (focusKey) { kb.querySelector(`[data-key="${focusKey}"]`)?.focus({ preventScroll: true }); focusKey = null; }
  }

  // ── inline editing: one small input replaces a title, a column heading or the "add" button ──
  function inline(host, { value = "", placeholder, onSubmit, onCancel }) {
    const input = document.createElement("input");
    input.className = "kb-input"; input.value = value; input.placeholder = placeholder || ""; input.spellcheck = false;
    input.setAttribute("aria-label", placeholder || TEXT.editCard);
    let done = false;
    const finish = (ok) => { if (done) return; done = true; const v = input.value; input.remove(); host.hidden = false; if (ok) onSubmit(v); else onCancel?.(); };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", () => finish(!!value || !!input.value.trim() ? input.value.trim() !== "" : false));
    host.hidden = true;
    host.after(input);
    input.focus(); input.select();
    return input;
  }

  function startAdd(ci, btn) {
    const input = inline(btn, {
      placeholder: TEXT.addCardPlaceholder,
      onSubmit: (v) => { if (v.trim()) { remember(); focusKey = `a${ci}`; apply(addCard(board, ci, v)); queueMicrotask(() => kb.querySelector(`[data-key="a${ci}"]`)?.click()); } },
    });
    return input;
  }
  function startEdit(ci, ki, cardEl) {
    const t = cardEl.querySelector(".kb-title");
    inline(t, { value: board.columns[ci].cards[ki].text, placeholder: TEXT.editCard, onSubmit: (v) => { focusKey = `c${ci}.${ki}`; apply(editCard(board, ci, ki, v)); }, onCancel: () => cardEl.focus() });
  }
  function startRename(ci, h) {
    inline(h, { value: board.columns[ci].text, placeholder: TEXT.columnPlaceholder, onSubmit: (v) => apply(renameColumn(board, ci, v)) });
  }

  function closePopover() { popover?.remove(); popover = null; }
  function openMenu(ci, btn) {
    closePopover();
    const items = [
      [TEXT.rename, () => startRename(ci, kb.querySelector(`.kb-col[data-ci="${ci}"] .kb-col-title`))],
      ci > 0 && [TEXT.moveLeft, () => apply(moveColumn(board, ci, ci - 1))],
      ci < board.columns.length - 1 && [TEXT.moveRight, () => apply(moveColumn(board, ci, ci + 2))],
      [TEXT.delete, () => { apply(deleteColumn(board, ci)); showSnack(TEXT.columnDeleted); }, true],
    ].filter(Boolean);
    const m = document.createElement("div");
    m.className = "menu kb-menu"; m.setAttribute("role", "menu");
    const r = btn.getBoundingClientRect();
    m.style.left = Math.min(r.left, innerWidth - 200) + "px"; m.style.top = r.bottom + 4 + "px";
    for (const [label, run, danger] of items) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "menu-item" + (danger ? " danger" : ""); b.setAttribute("role", "menuitem"); b.textContent = label;
      b.addEventListener("click", () => { closePopover(); run(); });
      m.append(b);
    }
    document.body.append(m);
    popover = m;
    m.querySelector("button")?.focus();
    m.addEventListener("keydown", (e) => {
      const bs = [...m.querySelectorAll("button")], i = bs.indexOf(document.activeElement);
      if (e.key === "Escape") { e.stopPropagation(); closePopover(); btn.focus(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
    });
    setTimeout(() => document.addEventListener("pointerdown", function off(e) { if (!m.contains(e.target)) { closePopover(); } document.removeEventListener("pointerdown", off); }), 0);
  }

  // ── clicks ──
  kb.addEventListener("click", (e) => {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    const cardEl = t.closest(".kb-card"), colEl = t.closest(".kb-col");
    const ci = Number((cardEl || colEl)?.dataset.ci), ki = Number(cardEl?.dataset.ki);
    const act = t.dataset.act;
    if (act === "toggle") { remember(); apply(toggleCard(board, ci, ki)); }
    else if (act === "delete-card") { remember(); focusKey = null; apply(deleteCard(board, ci, ki)); showSnack(TEXT.cardDeleted); }
    else if (act === "add") startAdd(ci, t);
    else if (act === "add-col") inline(t, { placeholder: TEXT.columnPlaceholder, onSubmit: (v) => apply(addColumn(board, v)) });
    else if (act === "fold") { const key = board.columns[ci].text, f = collapsed(); remember(); setCollapsed(f.includes(key) ? f.filter((x) => x !== key) : [...f, key]); render(); }
    else if (act === "menu") openMenu(ci, t);
    else if (act === "rename") startRename(ci, t);
  });
  kb.addEventListener("dblclick", (e) => {
    const cardEl = e.target.closest(".kb-card");
    if (cardEl && !e.target.closest("[data-act]")) startEdit(Number(cardEl.dataset.ci), Number(cardEl.dataset.ki), cardEl);
  });
  snack.addEventListener("click", (e) => { if (e.target.closest("[data-act=undo]")) { ctx.undo(); snack.hidden = true; } });

  // ── keyboard ──
  kb.addEventListener("keydown", (e) => {
    const cardEl = e.target.closest?.(".kb-card");
    if (!cardEl || e.target !== cardEl) return;
    const ci = Number(cardEl.dataset.ci), ki = Number(cardEl.dataset.ki);
    const col = board.columns[ci];
    if (e.altKey && e.key.startsWith("Arrow")) {
      e.preventDefault();
      let tc = ci, ti = ki;
      if (e.key === "ArrowUp") { if (ki === 0) return; ti = ki - 1; }
      else if (e.key === "ArrowDown") { if (ki >= col.cards.length - 1) return; ti = ki + 2; }
      else if (e.key === "ArrowLeft") { if (ci === 0) return; tc = ci - 1; ti = Math.min(ki, board.columns[tc].cards.length); }
      else { if (ci >= board.columns.length - 1) return; tc = ci + 1; ti = Math.min(ki, board.columns[tc].cards.length); }
      const finalIndex = tc === ci ? (e.key === "ArrowDown" ? ki + 1 : ti) : ti;
      focusKey = `c${tc}.${finalIndex}`;
      apply(moveCard(board, ci, ki, tc, ti));
    } else if (e.key === "Enter") { e.preventDefault(); startEdit(ci, ki, cardEl); }
    else if (e.key === " ") { e.preventDefault(); remember(); apply(toggleCard(board, ci, ki)); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); focusKey = null; apply(deleteCard(board, ci, ki)); showSnack(TEXT.cardDeleted); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); cardEl.parentElement.querySelector(`[data-ki="${ki + (e.key === "ArrowDown" ? 1 : -1)}"]`)?.focus(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); kb.querySelector(`.kb-cards[data-ci="${ci + (e.key === "ArrowRight" ? 1 : -1)}"] .kb-card`)?.focus(); }
  });
  root.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.target.matches?.("input")) { e.preventDefault(); e.shiftKey ? ctx.redo() : ctx.undo(); }
  });

  // ── pointer drag: cards move between and within columns, with edge auto-scroll ──
  kb.addEventListener("pointerdown", (e) => {
    const cardEl = e.target.closest(".kb-card");
    if (!cardEl || e.button !== 0 || e.target.closest("[data-act]") || e.target.closest("input")) return;
    drag = { cardEl, ci: Number(cardEl.dataset.ci), ki: Number(cardEl.dataset.ki), x: e.clientX, y: e.clientY, live: false, id: e.pointerId, over: null, index: 0 };
  });
  const move = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.px = e.clientX; drag.py = e.clientY;
    if (!drag.live) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      drag.live = true;
      const r = drag.cardEl.getBoundingClientRect();
      drag.dx = e.clientX - r.left; drag.dy = e.clientY - r.top;
      drag.ghost = drag.cardEl.cloneNode(true);
      drag.ghost.classList.add("kb-ghost");
      drag.ghost.style.width = r.width + "px";
      document.body.append(drag.ghost);
      drag.cardEl.classList.add("is-dragging");
      drag.mark = document.createElement("div"); drag.mark.className = "kb-drop";
      try { kb.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
      tick();
    }
  };
  function place() {
    const g = drag.ghost;
    g.style.transform = `translate(${drag.px - drag.dx}px, ${drag.py - drag.dy}px)`;
    const colEl = [...kb.querySelectorAll(".kb-col:not(.is-closed)")].find((c) => { const r = c.getBoundingClientRect(); return drag.px >= r.left && drag.px <= r.right; });

    drag.over = null;
    if (!colEl) { drag.mark.remove(); drag.colEl = null; return; }
    const list = colEl.querySelector(".kb-cards");
    const cards = [...list.querySelectorAll(".kb-card:not(.is-dragging)")];
    let before = null;
    for (const c of cards) { const r = c.getBoundingClientRect(); if (drag.py < r.top + r.height / 2) { before = c; break; } }
    if (drag.mark.parentNode !== list || drag.mark.nextElementSibling !== before) list.insertBefore(drag.mark, before);
    drag.over = Number(colEl.dataset.ci);
    // index in the ORIGINAL ordering of that column (the dragged card still counts there)
    const all = [...list.querySelectorAll(".kb-card")];
    drag.index = before ? all.indexOf(before) : all.length;
    drag.colEl = colEl;
  }
  let raf = 0;
  function tick() {
    if (!drag?.live) return;
    const sr = scroll.getBoundingClientRect(), edge = 56;
    if (drag.px < sr.left + edge) scroll.scrollLeft -= 14; else if (drag.px > sr.right - edge) scroll.scrollLeft += 14;
    const list = drag.colEl?.querySelector(".kb-cards");
    if (list) { const lr = list.getBoundingClientRect(); if (drag.py < lr.top + 40) list.scrollTop -= 10; else if (drag.py > lr.bottom - 40) list.scrollTop += 10; }
    place();
    raf = requestAnimationFrame(tick);
  }
  const up = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.live) { drag.px = e.clientX; drag.py = e.clientY; place(); }
    const d = drag; drag = null;
    cancelAnimationFrame(raf);
    if (!d.live) return;
    d.ghost.remove(); d.mark?.remove(); d.cardEl.classList.remove("is-dragging");
    try { kb.releasePointerCapture?.(e.pointerId); } catch { /* ok */ }
    d.suppress = true;
    kb.addEventListener("click", (ev) => ev.stopPropagation(), { capture: true, once: true });
    if (d.over == null || e.type === "pointercancel") return;
    const toIndex = d.index;
    const next = moveCard(board, d.ci, d.ki, d.over, toIndex);
    const sameCol = d.over === d.ci;
    const newIdx = sameCol ? (toIndex > d.ki ? toIndex - 1 : toIndex) : toIndex;
    focusKey = `c${d.over}.${newIdx}`;
    apply(next);
  };
  kb.addEventListener("pointermove", move);
  kb.addEventListener("pointerup", up);
  kb.addEventListener("pointercancel", up);

  render();
  return {
    update(body) { remember(); board = parseBoard(body); render(); },
    destroy() { cancelAnimationFrame(raf); clearTimeout(snackTimer); closePopover(); drag?.ghost?.remove(); root.replaceChildren(); root.classList.remove("kb-root"); },
  };
}
