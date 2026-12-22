// Resting on a link to a note opens a card with the note rendered, at the linked section or block. Cards can be
// pinned, moved and resized, links inside open further cards, and Edit turns a card into a small editor. On touch a
// long press opens the same thing as a bottom sheet. Nothing is fetched from the network for a card.
//
// Everything about the app comes in through `host`, so that tabs and split view can plug in their editors:
//   notes()            all note metadata (id, title, folder, created, trashed)
//   find(name)         meta of the note with this title | null
//   currentId()        the note the surrounding page shows (for `#heading` links outside a card)
//   exists(title), loadNote(ref, self)   as for the preview
//   read(id)           body on disk
//   save(id, base, body)   writes `body` if the note still reads `base`, else rejects with "conflict"
//   keepCopy(id, body)     keeps text that could not be saved as its own note
//   create(name)       creates a missing note, returns its id
//   open(target)       opens a link target (or note id) in the app
//   openUrl(url)
//   isOpen(id)         an app editor shows this note
//   focusEditor(id, fragment)   brings that editor forward
//   openNewTab(id, fragment), openSide(id, fragment), canSplit()
//   readOnly()         this window may not write
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, drawSelection } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { createPreview } from "./preview.js";
import { sourceStyle } from "./editor.js";
import { TEXT as PANES } from "./tabs.js";
import { parseRef, headings, blocks, slug, uniqueSlugs } from "./refs.js";
import { refLabel } from "./embeds.js";
import { icon } from "./icons.js";
import { toast } from "./toast.js";
import { i18nObject, f } from "./i18n.js";

export const TEXT = i18nObject("hover-card", {
  card: f("Preview of {0}"), open: "Open note", edit: "Edit here", done: "Done editing", pin: "Keep this card open", unpin: "Unpin", close: "Close",
  missing: f("There is no note called “{0}” yet"), create: "Create note", noSection: "Section not found", empty: "Empty note",
  conflict: "Changed elsewhere. Your text is saved as a “(conflict)” note", failed: "Could not save this card",
});

const MAX_DEPTH = 3, OPEN_DELAY = 450, MOD_DELAY = 60, CLOSE_DELAY = 260, PRESS = 450;
const WIKI = /!?\[\[([^\]\n]+)\]\]/g;

/** A small real editor: what `host.editorFor` may replace with a full one. */
export function miniEditor(parent, { doc, onChange }) {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        history(), drawSelection(), EditorView.lineWrapping, markdown({ base: markdownLanguage }), syntaxHighlighting(sourceStyle),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((u) => { if (u.docChanged) onChange(); }),
      ],
    }),
  });
  return {
    getDoc: () => view.state.doc.toString(),
    setDoc: (text) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }),
    focus: (pos) => {
      view.focus();
      if (pos != null) view.dispatch({ selection: { anchor: Math.min(pos, view.state.doc.length) }, effects: EditorView.scrollIntoView(Math.min(pos, view.state.doc.length), { y: "start", yMargin: 8 }) });
    },
    destroy: () => view.destroy(),
  };
}

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className: className || "", ...(text != null && { textContent: text }) });
const withIcon = (glyph, className, label, onclick) => {
  const b = Object.assign(el("button", className), { type: "button", onclick });
  b.innerHTML = icon(glyph, 15);
  b.append(label);
  return b;
};
const button = (name, label, run, className = "hc-btn") => {
  const b = el("button", className);
  b.type = "button"; b.ariaLabel = label; b.title = label;
  b.innerHTML = icon(name, 15);
  b.onclick = run;
  return b;
};

/** Where in the body a reference starts, as a character offset; 0 when it has no fragment. */
function offsetOf(body, ref) {
  const lineStart = (n) => body.split("\n").slice(0, n).reduce((a, l) => a + l.length + 1, 0);
  const front = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(body);
  const skip = front ? front[0].split("\n").length - 1 : 0;
  if (ref.block) { const b = blocks(body).find((x) => x.id === ref.block); return b ? lineStart(skip + b.from) : 0; }
  if (!ref.heading) return 0;
  const range = /^L(\d+)(?:-L?\d+)?$/i.exec(ref.heading);
  if (range) return lineStart(Number(range[1]) - 1);
  const h = headings(body).find((x) => x.name === slug(ref.heading));
  return h ? lineStart(skip + h.line) : 0;
}

/** The rendered element a reference points at. */
function targetIn(body, ref) {
  const own = (n) => n.closest(".embed-body") === body;
  if (ref.block) return [...body.querySelectorAll("[data-block]")].find((n) => own(n) && n.dataset.block === ref.block);
  if (!ref.heading) return null;
  const range = /^L(\d+)(?:-L?\d+)?$/i.exec(ref.heading);
  if (range) return [...body.querySelectorAll(":scope > [data-line]")].findLast((n) => Number(n.dataset.line) <= Number(range[1]));
  // previews in cards show headings as .embed-h, so that they are not headings of the open note
  const all = [...body.querySelectorAll("h1,h2,h3,h4,h5,h6,.embed-h")].filter(own);
  const names = uniqueSlugs(all.map((n) => n.textContent));
  return all[names.indexOf(slug(ref.heading))];
}

export function installHoverCards({ preview, view, host }) {
  const cards = [];   // oldest first; a child always comes after its parent
  const cache = new Map();   // id -> { md, node }: rendered notes, reused while their text is the same
  let pending = null, closeTimer = 0, last = { x: 0, y: 0 }, apex = null, resting = null, seq = 0;

  // ── what a link is ──

  const searching = () => !!host.searching?.();
  /** The link under an element: { key, rect(), target?, id?, self?, el } */
  function linkAt(node) {
    if (!node?.closest) return null;
    const card = cardOf(node);
    const wiki = node.closest("a.wikilink[data-wiki]");
    const side = wiki?.closest(".peer .preview") && !/^[#^]/.test(wiki.dataset.wiki);   // the pane beside
    if (wiki && !wiki.classList.contains("embed-src") && (card || side || preview.contains(wiki) || wiki.closest("#backlinks"))) {
      return { el: wiki, key: wiki, rect: () => wiki.getBoundingClientRect(), target: wiki.dataset.wiki, parent: card };
    }
    if (card) return null;
    const row = node.closest("#backlinks .backlink[data-open], #rows .row[data-id], .vs-group .vs-go");
    if (!row || (row.matches(".row") && !searching())) return null;
    const id = Number(row.dataset.open ?? row.dataset.id ?? row.closest(".vs-group").dataset.id);
    return { el: row, key: row, rect: () => row.getBoundingClientRect(), id, parent: null, beside: row.matches(".row, .vs-go") };
  }

  /** The wikilink of the editor under a point. */
  function editorLink(x, y) {
    const pos = view.posAtCoords({ x, y });
    if (pos == null) return null;
    const line = view.state.doc.lineAt(pos), col = pos - line.from;
    for (const m of line.text.matchAll(WIKI)) {
      if (col < m.index || col > m.index + m[0].length) continue;
      const a = view.coordsAtPos(line.from + m.index, 1), b = view.coordsAtPos(line.from + m.index + m[0].length, -1);
      // posAtCoords snaps to the nearest character: the pointer must really be over the link
      if (!a || !b || y < a.top - 2 || y > b.bottom + 2 || (a.top === b.top && (x < a.left - 2 || x > b.right + 2))) return null;
      const rect = { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: a.top, bottom: b.bottom };
      return { key: line.from + m.index + ":" + m[0], rect: () => rect, target: m[1].split("|")[0].trim(), parent: null, editor: true };
    }
    return null;
  }

  const cardOf = (node) => cards.find((c) => c.el.contains(node));
  const descendants = (card) => cards.filter((c) => { for (let p = c.parent; p; p = p.parent) if (p === card) return true; return false; });

  // ── opening ──

  function schedule(link, delay) {
    if (pending?.key === link.key && pending.delay <= delay) return;
    cancel();
    pending = { key: link.key, delay, timer: setTimeout(() => { pending = null; show(link); }, delay) };
  }
  function cancel() { clearTimeout(pending?.timer); pending = null; }

  function resolve(link) {
    if (link.id != null) {
      const note = host.notes().find((n) => n.id === link.id);
      return { ref: { name: note?.title || "" }, note };
    }
    const ref = parseRef(link.target, host.exists);
    const self = link.parent ? link.parent.note : host.notes().find((n) => n.id === host.currentId());
    return { ref, note: ref.name ? host.find(ref.name) : self };
  }

  async function show(link, { sheet = false, focus = false } = {}) {
    const open = cards.find((c) => c.key === link.key);
    if (open) { if (focus) open.el.focus(); return open; }
    const depth = link.parent ? link.parent.depth + 1 : 0;
    if (depth >= MAX_DEPTH) return null;
    const { ref, note } = resolve(link);
    if (!ref.name && !note) return null;
    const mine = ++seq;
    // siblings give way to the new card
    for (const c of [...cards]) if (c.parent === (link.parent || null) && !c.pinned && !c.edit) close(c);
    const card = { key: link.key, anchor: link, parent: link.parent || null, depth, ref, note, pinned: false, edit: null, sheet };
    build(card);
    cards.push(card);
    await fill(card);
    if (mine !== seq && !card.el.isConnected) return null;
    place(card);
    reveal(card);
    if (focus) card.el.focus();
    return card;
  }

  function build(card) {
    const title = card.note?.title ?? card.ref.name;
    const node = card.el = el("div", "ref-pop hover-card" + (card.sheet ? " sheet-card" : ""));
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", TEXT.card(title));
    node.tabIndex = -1;
    node.style.zIndex = String(70 + card.depth);
    const head = el("header", "hc-head");
    const name = el("button", "ref-card-head hc-title");
    name.type = "button";
    name.innerHTML = icon("notes", card.sheet ? 18 : 14);
    name.append(el("span", "", refLabel(title, card.ref)));
    name.onclick = () => openInApp(card);
    const tools = el("div", "hc-tools");
    card.tools = {
      edit: button("edit", TEXT.edit, () => (card.edit ? stopEdit(card) : startEdit(card))),
      pin: button("pin", TEXT.pin, () => setPinned(card, !card.pinned)),
      open: card.sheet ? withIcon("arrowRight", "btn primary hc-open", TEXT.open, () => openInApp(card)) : button("arrowRight", TEXT.open, () => openInApp(card)),
      close: button("close", TEXT.close, () => dismiss(card)),
    };
    card.tools.pin.setAttribute("aria-pressed", "false");
    if (card.sheet) card.tools.pin.hidden = true;
    else {
      card.tools.tab = button("plus", PANES.openNew, () => openBeside(card, host.openNewTab));
      card.tools.side = button("split", PANES.openSide, () => openBeside(card, host.openSide));
    }
    tools.append(...[card.tools.edit, card.tools.pin, card.tools.open, card.tools.tab, card.tools.side, card.tools.close].filter(Boolean));
    head.append(name, tools);
    card.body = el("div", "hc-body");
    node.append(head, card.body);
    if (card.sheet) {
      card.scrim = el("div", "hc-scrim");
      card.scrim.onclick = () => dismiss(card);
      node.setAttribute("aria-modal", "true");
      document.body.append(card.scrim);
    } else head.addEventListener("pointerdown", (e) => drag(card, e));
    document.body.append(node);
    node.addEventListener("click", (e) => {
      const a = e.target.closest(".hc-body a");
      if (!a) return;
      e.preventDefault();
      if (a.dataset.wiki) openTarget(card, a.dataset.wiki);
      else if (a.dataset.url) host.openUrl(a.dataset.url);
    });
    // the corner is the resize handle: a card someone sized stays
    node.addEventListener("pointerdown", (e) => {
      const r = node.getBoundingClientRect();
      if (!card.sheet && e.clientX > r.right - 18 && e.clientY > r.bottom - 18) setPinned(card, true);
    });
  }

  async function fill(card) {
    const { note } = card;
    card.tools.open.hidden = !note || note.trashed;
    card.tools.edit.hidden = !note || note.trashed || !!host.readOnly?.();
    if (card.tools.tab) card.tools.tab.hidden = !note || note.trashed;
    if (card.tools.side) card.tools.side.hidden = !note || note.trashed || !host.canSplit?.();
    if (!note) {
      const create = withIcon("plus", "btn primary", TEXT.create, async () => {
        create.disabled = true;
        try {
          const id = await host.create(card.ref.name);
          card.note = host.notes().find((n) => n.id === id);
          await fill(card);
          startEdit(card);
        } catch (e) { console.error(e); toast(TEXT.failed, { kind: "error" }); create.disabled = false; }
      });
      card.body.replaceChildren(el("p", "hc-missing", TEXT.missing(card.ref.name)), create);
      return;
    }
    const found = await host.loadNote({ name: note.title }, null);
    const md = found?.body ?? "";
    let entry = cache.get(note.id);
    if (!entry || entry.md !== md || entry.node.isConnected) {
      const node = el("div", "preview embed-body");
      createPreview(node, {
        loadNote: host.loadNote, exists: host.exists, hasNote: (t) => { const r = parseRef(t, host.exists); return !r.name || host.exists(r.name); },
        nested: true, staticView: true, offline: true, self: { id: note.id, title: note.title }, chain: [note.id + ":"],
      }).set(md.trim() ? md : TEXT.empty, true);
      entry = { md, node };
      cache.delete(note.id);
      cache.set(note.id, entry);
      if (cache.size > 12) cache.delete(cache.keys().next().value);
    }
    card.body.replaceChildren(entry.node);
  }

  /** Scrolls to the linked section once the card is laid out (and again when images or formulas moved it). */
  function reveal(card) {
    const node = card.body.querySelector(":scope > .preview");
    if (!node || (!card.ref.heading && !card.ref.block)) return;
    const jump = () => {
      const target = targetIn(node, card.ref);
      if (!target) return;
      target.classList.add("hc-target");
      card.body.scrollTop += target.getBoundingClientRect().top - card.body.getBoundingClientRect().top - 8;
    };
    jump();
    requestAnimationFrame(jump);
    setTimeout(jump, 250);
    if (!targetIn(node, card.ref)) setTimeout(() => {
      if (!targetIn(node, card.ref) && card.el.isConnected && !card.edit) card.body.prepend(el("p", "hc-missing", TEXT.noSection));
    }, 300);
  }

  function place(card) {
    if (card.sheet) return;
    const node = card.el, r = card.anchor.rect(), gap = 8, w = node.offsetWidth, h = node.offsetHeight;
    let left = r.left, top;
    if (card.anchor.beside) { left = r.right + gap; top = Math.min(r.top, innerHeight - h - gap); }
    else {
      const below = innerHeight - r.bottom - gap * 2, above = r.top - gap * 2;
      top = h <= below || below >= above ? r.bottom + gap : r.top - gap - h;
    }
    if (card.parent) {   // beside the parent, so the chain stays readable
      const p = card.parent.el.getBoundingClientRect();
      left = p.right + w + gap <= innerWidth ? p.right - 24 : p.left - w + 24;
    }
    node.style.left = Math.max(gap, Math.min(left, innerWidth - w - gap)) + "px";
    node.style.top = Math.max(gap, Math.min(top, innerHeight - h - gap)) + "px";
  }

  function setPinned(card, on) {
    card.pinned = on;
    card.el.classList.toggle("pinned", on);
    card.tools.pin.setAttribute("aria-pressed", String(on));
    card.tools.pin.ariaLabel = card.tools.pin.title = on ? TEXT.unpin : TEXT.pin;
    if (on) card.parent = null;   // a pinned card no longer closes with the one that opened it
  }

  function drag(card, e) {
    if (e.button !== 0 || e.target.closest(".hc-tools")) return;
    const node = card.el, x = e.clientX - node.offsetLeft, y = e.clientY - node.offsetTop, from = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 4) return;
      if (!moved) { moved = true; setPinned(card, true); node.classList.add("dragging"); }
      node.style.left = Math.max(8 - node.offsetWidth + 80, Math.min(ev.clientX - x, innerWidth - 80)) + "px";
      node.style.top = Math.max(8, Math.min(ev.clientY - y, innerHeight - 40)) + "px";
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      node.classList.remove("dragging");
      if (moved) addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", stop, true));
    };
    const stop = (ev) => ev.stopPropagation();
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  }

  // ── closing ──

  function remove(card) {
    const at = cards.indexOf(card);
    if (at < 0) return;
    cards.splice(at, 1);
    for (const c of cards) if (c.parent === card) c.parent = null;
    card.edit?.editor.destroy();
    card.edit = null;
    const focused = card.el.contains(document.activeElement);
    card.el.remove();
    card.scrim?.remove();
    if (focused) card.anchor.el?.focus?.({ preventScroll: true });
  }

  /** Closes a card and those it opened; a card with text that cannot be saved stays. */
  async function close(card) {
    for (const c of descendants(card).reverse()) if (!c.pinned && !c.edit) remove(c);
    if (card.edit && !(await save(card))) return false;
    remove(card);
    return true;
  }
  const dismiss = (card) => close(card);

  async function openInApp(card) {
    const note = card.note;
    if (!note) return;
    const { ref } = card;
    if (card.edit && !(await stopEdit(card))) return;
    closeTransient();
    if (cards.includes(card) && !card.pinned) await close(card);
    host.open(note.title + (ref.block ? "^" + ref.block : ref.heading ? "#" + ref.heading : ""), note.id);
  }

  async function openBeside(card, how) {
    const note = card.note;
    if (!note) return;
    if (card.edit && !(await stopEdit(card))) return;
    const { ref } = card;
    closeTransient();
    if (cards.includes(card) && !card.pinned) await close(card);
    how(note.id, ref.block ? "^" + ref.block : ref.heading || "");
  }

  async function openTarget(card, target) {
    const ref = parseRef(target, host.exists);
    if (ref.name && !host.find(ref.name)) { if (card.sheet) await close(card); show({ key: "missing:" + target, rect: () => card.el.getBoundingClientRect(), target, parent: card.sheet ? null : card }, { sheet: card.sheet, focus: true }); return; }
    closeTransient();
    host.open(target, card.note.id);
  }

  /** Every card that is neither pinned nor being edited. */
  function closeTransient(keep = new Set()) {
    cancel();
    clearTimeout(closeTimer); closeTimer = 0;
    for (const c of [...cards].reverse()) if (!c.pinned && !c.edit && !keep.has(c)) remove(c);
  }

  /** Whether the pointer is in the triangle from where it left the link to the near edge of the card. */
  function heading(card, x, y) {
    if (!apex) return false;
    const r = card.el.getBoundingClientRect();
    const vertical = r.top >= apex.y || r.bottom <= apex.y;
    const edge = vertical ? (r.top >= apex.y ? r.top : r.bottom) : (r.left >= apex.x ? r.left : r.right);
    const a = vertical ? [r.left - 12, edge] : [edge, r.top - 12], b = vertical ? [r.right + 12, edge] : [edge, r.bottom + 12];
    const side = (px, py, qx, qy) => (x - qx) * (py - qy) - (px - qx) * (y - qy);
    const d1 = side(apex.x, apex.y, a[0], a[1]), d2 = side(a[0], a[1], b[0], b[1]), d3 = side(b[0], b[1], apex.x, apex.y);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  }

  function track(x, y, target) {
    const transient = cards.filter((c) => !c.pinned && !c.edit && !c.sheet);
    if (!transient.length) return;
    const within = (r, pad) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
    const keep = new Set();
    for (const c of cards) {
      const onAnchor = within(c.anchor.rect(), 4);
      if (onAnchor) apex = { x, y };
      if (c.el.contains(target) || onAnchor) for (let p = c; p; p = p.parent) keep.add(p);
    }
    if (transient.every((c) => keep.has(c))) { clearTimeout(closeTimer); closeTimer = 0; return; }
    const aiming = transient.some((c) => !keep.has(c) && heading(c, x, y));
    if (closeTimer && !aiming) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { closeTimer = 0; closeTransient(keep); }, aiming ? CLOSE_DELAY * 2 : CLOSE_DELAY);
  }

  // ── editing ──

  async function startEdit(card) {
    const note = card.note;
    if (!note || card.edit) return;
    // one note, one editor: an open note (or another card) is edited where it already is
    if (host.isOpen(note.id)) {
      const { ref } = card;
      closeTransient();
      remove(card);
      host.focusEditor(note.id, ref.block ? "^" + ref.block : ref.heading || "");
      return;
    }
    const other = cards.find((c) => c.edit && c.note.id === note.id);
    if (other) { if (other !== card) { remove(card); other.edit.editor.focus(); } return; }
    let base;
    try { base = await host.read(note.id); } catch { toast(TEXT.failed, { kind: "error" }); return; }
    if (!cards.includes(card) || card.edit) return;
    if (!card.sheet) setPinned(card, true);
    const wrap = el("div", "hc-editor");
    const edit = card.edit = { base, timer: 0, saving: Promise.resolve(true), editor: null };
    edit.editor = (host.createEditor || miniEditor)(wrap, {
      doc: base,
      onChange: () => { clearTimeout(edit.timer); edit.timer = setTimeout(() => save(card), 700); },
    });
    card.body.replaceChildren(wrap);
    card.el.classList.add("editing");
    card.tools.edit.innerHTML = icon("check", 15);
    card.tools.edit.ariaLabel = card.tools.edit.title = TEXT.done;
    wrap.addEventListener("focusout", (e) => { if (!wrap.contains(e.relatedTarget)) save(card); });
    wrap.addEventListener("focusin", () => refresh(card));
    edit.editor.focus(offsetOf(base, card.ref));
  }

  /** A clean editor picks up what was saved elsewhere. */
  async function refresh(card) {
    const edit = card.edit;
    if (!edit || edit.editor.getDoc() !== edit.base) return;
    const now = await host.read(card.note.id).catch(() => null);
    if (now != null && card.edit === edit && edit.editor.getDoc() === edit.base && now !== edit.base) { edit.base = now; edit.editor.setDoc(now); }
  }

  /** Saves the card's text; false when it is still only in the editor. */
  function save(card) {
    const edit = card.edit;
    if (!edit) return Promise.resolve(true);
    clearTimeout(edit.timer);
    return (edit.saving = edit.saving.then(async () => {
      const body = edit.editor.getDoc();
      if (body === edit.base) return true;
      const note = card.note;
      try {
        // ids are only good within one vault: the file's creation time tells a stale one apart
        if (host.notes().find((n) => n.id === note.id)?.created !== note.created) throw new Error("conflict: gone");
        await host.save(note.id, edit.base, body);
        edit.base = body;
        return true;
      } catch (e) {
        console.error(e);
        if (!/conflict/i.test(String(e))) { toast(TEXT.failed, { kind: "error" }); return false; }
        try {
          await host.keepCopy(note.id, edit.editor.getDoc());
          edit.base = await host.read(note.id);
          edit.editor.setDoc(edit.base);
          toast(TEXT.conflict, { kind: "info" });
          return true;
        } catch (x) { console.error(x); toast(TEXT.failed, { kind: "error" }); return false; }
      }
    }));
  }

  async function stopEdit(card) {
    const edit = card.edit;
    if (!edit) return true;
    if (!(await save(card)) || card.edit !== edit) return false;
    edit.editor.destroy();
    card.edit = null;
    card.el.classList.remove("editing");
    card.tools.edit.innerHTML = icon("edit", 15);
    card.tools.edit.ariaLabel = card.tools.edit.title = TEXT.edit;
    await fill(card);
    reveal(card);
    return true;
  }

  // ── pointer, keyboard, touch ──

  const mod = (e) => e.metaKey || e.ctrlKey;
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    const link = linkAt(e.target);
    if (link) schedule(link, mod(e) ? MOD_DELAY : OPEN_DELAY);
  });
  document.addEventListener("pointerout", (e) => {
    if (e.pointerType !== "mouse" || !pending) return;
    const link = linkAt(e.target);
    if (link && link.key === pending.key && !link.el?.contains(e.relatedTarget)) cancel();
  });
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    last = { x: e.clientX, y: e.clientY };
    if (view.contentDOM.contains(e.target) && !e.buttons) {
      const link = resting = editorLink(e.clientX, e.clientY);
      if (link) schedule(link, mod(e) ? MOD_DELAY : OPEN_DELAY + 150);
      else if (pending && typeof pending.key === "string") cancel();
    } else {
      if (pending && typeof pending.key === "string" && !pending.key.startsWith("missing:")) cancel();
      resting = null;
    }
    if (cards.length) track(e.clientX, e.clientY, e.target);
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Meta" || e.key === "Control") {
      const link = resting || linkAt(document.elementFromPoint(last.x, last.y));
      if (link) schedule(link, MOD_DELAY);
      return;
    }
    if (e.key === "Escape") {
      // a pinned or edited card only closes from inside it: elsewhere Escape keeps its meaning
      const inside = cardOf(document.activeElement);
      const card = inside || cards.findLast((c) => !c.pinned && !c.edit);
      if (!card || e.isComposing || (card.edit && document.activeElement.closest?.(".cm-editor") && host.vim?.())) return;
      e.preventDefault(); e.stopImmediatePropagation();
      close(card);
      return;
    }
    if (mod(e) && e.key.toLowerCase() === "s") {
      const card = cardOf(document.activeElement);
      if (card?.edit) { e.preventDefault(); e.stopImmediatePropagation(); save(card); return; }
    }
    if (e.altKey && e.key === "Enter") {   // the keyboard's way to a card
      let link = linkAt(document.activeElement);
      if (!link && view.hasFocus) {
        const at = view.coordsAtPos(view.state.selection.main.head);
        link = at && editorLink(at.left + 1, (at.top + at.bottom) / 2);
      }
      if (link) { e.preventDefault(); e.stopImmediatePropagation(); show(link, { focus: true }); }
      return;
    }
    if (!["Shift", "Alt"].includes(e.key) && !cardOf(document.activeElement)) closeTransient();
  }, true);
  addEventListener("pointerdown", (e) => {
    cancel();
    if (!cardOf(e.target)) closeTransient(new Set(cards.filter((c) => c.sheet)));
  }, true);
  addEventListener("scroll", (e) => { if (cardOf(e.target)) return; cancel(); if (cards.length) closeTransient(new Set(cards.filter((c) => c.sheet))); }, true);

  // long press: a bottom sheet
  let timer = 0, start = null, held = false;
  document.addEventListener("touchstart", (e) => {
    held = false; start = null;
    clearTimeout(timer);
    if (e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    // note rows keep their own long press (the context menu)
    const link = view.contentDOM.contains(e.target) ? editorLink(x, y) : e.target.closest?.("#rows .row") ? null : linkAt(e.target);
    if (!link) return;
    start = { x, y };
    timer = setTimeout(() => {
      held = true;
      navigator.vibrate?.(8);
      for (const c of [...cards]) if (c.sheet) close(c);
      view.contentDOM.blur();
      show({ ...link, parent: null }, { sheet: true, focus: true });
    }, PRESS);
  }, { passive: true, capture: true });
  document.addEventListener("touchmove", (e) => { const t = e.touches[0]; if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) { clearTimeout(timer); start = null; } }, { passive: true });
  const release = (e) => {
    clearTimeout(timer);
    start = null;
    if (held && e.cancelable) e.preventDefault();   // the long press is not also a tap
    held = false;
  };
  document.addEventListener("touchend", release);
  document.addEventListener("touchcancel", release);
  document.addEventListener("contextmenu", (e) => { if ((start || held) && linkAt(e.target)) e.preventDefault(); });

  addEventListener("blur", () => { for (const c of cards) save(c); });

  return {
    /** Before the app opens a note in its own editor: a card editing it saves and goes back to reading. */
    async release(id) {
      for (const c of cards.filter((c) => c.edit && c.note.id === id)) if (!(await stopEdit(c))) return false;
      closeTransient();
      return true;
    },
    flush: () => Promise.all(cards.map(save)).then((all) => all.every(Boolean)),
    /** A vault switch: every id belongs to the old one. */
    reset() { cancel(); for (const c of [...cards]) remove(c); cache.clear(); },
    show: (target, rect, opts) => show({ key: "t:" + target, rect: () => rect, target, parent: null }, opts),
    get cards() { return cards; },
  };
}
