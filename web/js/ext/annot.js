// Annotations: highlights and comments on passages of a note, kept beside it in .nib/annotations (never in the
// note's text). This file is the controller; annot-core.js is the data, annot-editor.js the editor side,
// annot-ui.js the cards. See docs/annotations.md.
import { lazyStyle } from "../lazy-style.js";
import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { toast } from "../toast.js";
import { icon } from "../icons.js";
import { isMac } from "../platform.js";
import {
  AMBER, COLORS, MAX_TEXT, annotate, findIn, forNote, makeAnchor, newId, notePath, orphansFor, plainMap, sourceRange, squash, stack, stamp, trimRange, view as clean,
} from "./annot-core.js";
import { editorExtension, marks, paintPeerEditor, setMarks } from "./annot-editor.js";
import { PALETTE_ORDER, TEXT, authorName, bubble, button, card, dots, el, iconText } from "./annot-ui.js";

const POLL_MS = 2000;
const ADOPT_AFTER = 5 * 60 * 1000;   // a rename made on another device has had time to arrive
const COLOR_KEY = "annot.color";
const RAIL_MIN = 860, RAIL_MIN_SPLIT = 1200;
const coarse = () => matchMedia("(pointer: coarse)").matches;
const phone = () => innerWidth < 700;

export function createController(api) {
  const items = new Map();          // id -> the record as it is on disk
  const views = new Set();          // editor plugins, one per editor instance
  const drafts = new Map();         // text typed but not saved, by field
  const undo = [];
  const ui = { active: null, palette: null, editing: null, draft: null, overview: false, popover: null, filter: "open", colors: new Set() };
  const seen = new Map();           // note id -> { path, trashed }
  let since = "", root = null, frame = 0, writes = Promise.resolve(), dead = false;
  let target = null;                // the last selection: { path, from, to }
  let down = false, selTimer = 0;
  let pill = null, rail = null, pop = null, panel = null, railSig = "", cards = new Map();
  const previewRanges = new Map();  // annotation id -> Range in the preview
  const listeners = [];
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push(() => node.removeEventListener(type, fn, opts)); };

  // ── the current note ───────────────────────────────────
  const meta = () => api.note.meta();
  const path = () => notePath(meta());
  const body = () => api.note.body();
  // the tab strip's second pane shows another note: its passages are painted there, never edited
  const peerBox = () => pane()?.querySelector(":scope > .peer:not([hidden])") || null;
  const scroller = () => pane()?.querySelector(":scope > .scroller") || null;
  const mainView = () => [...views].find((w) => w.view.dom.isConnected)?.view;
  const pane = () => mainView()?.dom.closest(".pane") || null;
  const mode = () => pane()?.querySelector(".column")?.dataset.mode || "source";
  const noteFor = (view) => {
    const id = view.dom.closest("[data-note-id]")?.dataset.noteId;
    const m = id == null ? meta() : api.note.list().find((n) => n.id === Number(id));
    return notePath(m);
  };
  let cache = null;
  /** The annotations of the open note, with where each passage is now (at: null = detached). */
  function list() {
    const p = path(), text = body();
    if (!cache || cache.p !== p || cache.text !== text) cache = { p, text, all: p ? forNote(items.values(), p, text) : [] };
    // the editor knows better than the stored anchor where a passage moved while typing
    const view = mainView();
    const live = view && view.state.doc.length === text.length && noteFor(view) === p ? new Map((view.state.field(marks, false) || []).map((m) => [m.id, m.at])) : null;
    const out = live ? cache.all.map((a) => (live.get(a.id) ? { ...a, at: live.get(a.id) } : a)) : [...cache.all];
    if (ui.draft && ui.draft.note === p) out.push(ui.draft);
    return out.sort((a, b) => (a.at ? a.at.from : Infinity) - (b.at ? b.at.from : Infinity));
  }
  const find = (id) => list().find((a) => a.id === id);
  /** Annotations of notes that no longer exist: listed in the overview, so nothing is lost out of sight. */
  function lost() {
    const notes = api.note.list();
    if (!notes.length) return [];
    const have = new Set(notes.map(notePath));
    return [...items.values()].map(clean).filter((a) => a && !a.deleted && !have.has(a.note)).map((a) => ({ ...a, at: null }));
  }

  // ── storage ────────────────────────────────────────────
  function changed() { cache = null; schedule(); }
  async function pull() {
    if (dead) return;
    let r;
    try { await writes; r = await invoke("annot_list", { since }); } catch (e) { console.error(e); return; }
    if (dead) return;
    if (r.root !== root) { root = r.root; seen.clear(); undo.length = 0; ui.draft = ui.popover = ui.editing = ui.active = null; }
    since = r.stamp;
    if (r.items) {
      items.clear();
      for (const it of r.items) if (it && typeof it.id === "string") items.set(it.id, it);
      changed();
    }
    follow();
  }
  /** Saves a whole record; the store merges it with what is on disk and answers with the result. */
  function write(item) {
    items.set(item.id, item);
    changed();
    writes = writes.then(async () => {
      try {
        const saved = await invoke("annot_write", { item });
        if (items.get(item.id) === item) { items.set(saved.id, saved); changed(); }
      } catch (e) {
        console.error(e);
        api.toast(TEXT.failed);
        since = "";
      }
    });
    return writes;
  }
  function patch(id, changes, at) {
    const raw = items.get(id);
    return raw ? write({ ...raw, ...changes, [at]: stamp(raw[at]) }) : Promise.resolve();
  }

  // ── following renames, the Trash and other programs ────
  function follow() {
    const notes = api.note.list();
    if (!notes.length || !items.size) { for (const n of notes) seen.set(n.id, { path: notePath(n), trashed: n.trashed }); return; }
    const live = new Set(notes.filter((n) => !n.trashed).map(notePath));
    for (const n of notes) {
      const p = notePath(n), was = seen.get(n.id);
      seen.set(n.id, { path: p, trashed: n.trashed });
      if (!was) continue;
      const mine = (from) => [...items.values()].filter((a) => a.note === from);
      if (was.path !== p && !live.has(was.path)) for (const a of mine(was.path)) patch(a.id, { note: p }, "noteAt");
      // (a live note with the same name keeps them; a restored note is live itself)
      if (was.trashed !== n.trashed && !(n.trashed && live.has(was.path))) for (const a of mine(p)) if (a.shelved !== n.trashed) patch(a.id, { shelved: n.trashed }, "shelvedAt");
    }
    const m = meta();
    if (!m || m.trashed) return;
    for (const a of orphansFor(items.values(), live, path(), body())) {
      if (Date.now() - a.noteAt > ADOPT_AFTER) write({ ...items.get(a.id), note: path(), noteAt: stamp(a.noteAt), shelved: false, shelvedAt: stamp(a.shelvedAt) });
    }
  }

  // ── actions ────────────────────────────────────────────
  const lastColor = () => { const n = Number(localStorage.getItem(COLOR_KEY) ?? AMBER); return Number.isInteger(n) && n >= 0 && n < COLORS ? n : AMBER; };
  const keepColor = (n) => localStorage.setItem(COLOR_KEY, String(n));
  function remember(label, run) {
    undo.push(run);
    if (undo.length > 50) undo.shift();
    toast(label, { action: { label: TEXT.undo, run: undoLast } });
  }
  function undoLast() { undo.pop()?.(); }

  function record(text, r, color, comment) {
    const now = Date.now(), a = makeAnchor(text, r.from, r.to);
    return { v: 1, id: newId(), note: path(), noteAt: now, ...a, orig: a.quote, anchorAt: now, color, comment, author: "", agent: false, created: now, edited: now, resolved: false, deleted: false, replies: [] };
  }
  /** Highlights `t` (the current selection by default); with `comment` a card opens to type one. */
  function create(t = currentTarget(), color = lastColor(), comment = false) {
    hideBubble();
    const r = t && t.path === path() && !meta()?.trashed ? trimRange(body(), t.from, t.to) : null;
    if (!r) { api.toast(TEXT.selectFirst); return null; }
    keepColor(color);
    clearSelection();
    if (comment) {
      drafts.delete("draft:comment");
      ui.draft = { ...record(body(), r, color, ""), id: "draft", draft: true, at: r, replies: [] };
      ui.overview = false;
      open("draft");
      return "draft";
    }
    const item = record(body(), r, color, "");
    write(item);
    undo.push(() => patch(item.id, { deleted: true }, "deletedAt"));
    return item.id;
  }
  function saveDraft(value) {
    const d = ui.draft;
    if (!d) return;
    const text = value.trim().slice(0, MAX_TEXT);
    const at = find("draft")?.at || d.at;
    ui.draft = null;
    drafts.delete("draft:comment");
    if (!text) { close(); return; }
    const item = record(body(), at, d.color, text);
    write(item);
    undo.push(() => patch(item.id, { deleted: true }, "deletedAt"));
    ui.active = item.id;
    if (ui.popover) ui.popover.id = item.id;
    changed();
  }
  function cancelDraft() { ui.draft = null; drafts.delete("draft:comment"); close(); }
  function setColor(id, color) {
    const a = items.get(id);
    if (!a) return;
    ui.palette = null;
    keepColor(color);
    const before = a.color;
    patch(id, { color }, "edited");
    undo.push(() => patch(id, { color: before }, "edited"));
  }
  function setResolved(id, resolved) {
    const before = !resolved;
    patch(id, { resolved }, "resolvedAt");
    if (resolved && ui.popover?.id === id) ui.popover = null;
    remember(resolved ? TEXT.resolvedMsg : TEXT.reopened, () => patch(id, { resolved: before }, "resolvedAt"));
  }
  function remove(id) {
    patch(id, { deleted: true }, "deletedAt");
    if (ui.popover?.id === id) ui.popover = null;
    if (ui.active === id) ui.active = null;
    remember(TEXT.removed, () => patch(id, { deleted: false }, "deletedAt"));
  }
  const replies = (id) => (Array.isArray(items.get(id)?.replies) ? items.get(id).replies : []);
  function patchReply(id, rid, changes) {
    const raw = items.get(id);
    if (!raw) return;
    write({ ...raw, replies: replies(id).map((r) => (r.id === rid ? { ...r, ...changes, edited: stamp(r.edited) } : r)) });
  }
  function reply(id, value) {
    const text = value.trim().slice(0, MAX_TEXT), raw = items.get(id);
    if (!text || !raw) return;
    drafts.delete(`${id}:reply`);
    // the first words on a plain highlight are its comment
    if (!raw.comment && !replies(id).length) { patch(id, { comment: text }, "edited"); return; }
    const now = Date.now();
    write({ ...raw, replies: [...replies(id), { id: newId("r"), author: "", agent: false, text, created: now, edited: now }] });
  }
  function removeReply(id, rid) {
    patchReply(id, rid, { deleted: true });
    remember(TEXT.removed, () => patchReply(id, rid, { deleted: false }));
  }
  function startEdit(id, rid = "") {
    const a = find(id);
    if (!a) return;
    const base = rid ? a.replies.find((r) => r.id === rid)?.text ?? "" : a.comment;
    drafts.delete(`${id}:edit:${rid}`);
    ui.editing = { id, reply: rid, base };
    ui.active = id;
    redraw();
    queueMicrotask(() => document.querySelector(`[data-key="${id}:edit:${rid}"]`)?.focus());
  }
  function saveEdit(id, rid, value) {
    const text = value.trim().slice(0, MAX_TEXT), raw = items.get(id);
    ui.editing = null;
    drafts.delete(`${id}:edit:${rid}`);
    if (!raw) return;
    const before = rid ? replies(id).find((r) => r.id === rid)?.text : raw.comment;
    if (text === before || (rid && !text)) { changed(); return; }
    if (rid) { patchReply(id, rid, { text }); remember(TEXT.edited, () => patchReply(id, rid, { text: before })); }
    else { patch(id, { comment: text }, "edited"); remember(TEXT.edited, () => patch(id, { comment: before }, "edited")); }
  }
  function reattach(id) {
    const t = currentTarget(), raw = items.get(id);
    const r = t && t.path === path() ? trimRange(body(), t.from, t.to) : null;
    if (!raw || !r) { api.toast(TEXT.selectFirst); return; }
    const a = makeAnchor(body(), r.from, r.to);
    const before = Object.fromEntries(["quote", "prefix", "suffix", "pos", "orig", "note"].map((k) => [k, raw[k]]));
    write({ ...raw, ...a, orig: a.quote, anchorAt: stamp(raw.anchorAt), note: path(), noteAt: stamp(raw.noteAt), shelved: false, shelvedAt: stamp(raw.shelvedAt) });
    clearSelection();
    hideBubble();
    remember(TEXT.attached, () => { const now = items.get(id); write({ ...now, ...before, anchorAt: stamp(now.anchorAt), noteAt: stamp(now.noteAt) }); });
  }

  // ── where things are ───────────────────────────────────
  function anchorRect(a) {
    if (mode() === "preview") return previewRanges.get(a.id)?.getBoundingClientRect() || null;
    const view = mainView();
    if (!view || !a.at) return null;
    const block = view.lineBlockAt(Math.min(a.at.from, view.state.doc.length));
    const exact = view.coordsAtPos(Math.min(a.at.from, view.state.doc.length));
    const top = exact ? exact.top : view.documentTop + block.top;
    return { top, bottom: exact ? exact.bottom : top + view.defaultLineHeight, left: exact ? exact.left : view.contentDOM.getBoundingClientRect().left };
  }
  const railRoom = () => {
    const p = pane();
    return !!p && api.config().margin && !phone() && (scroller()?.clientWidth || 0) >= (mode() === "split" ? RAIL_MIN_SPLIT : RAIL_MIN);
  };
  function open(id) {
    ui.active = id;
    ui.palette = null;
    const a = find(id);
    if (!a) return;
    if (!ui.overview && !(railRoom() && !a.resolved)) ui.popover = { id };
    else ui.popover = null;
    redraw();
    queueMicrotask(() => {
      const scope = ui.popover ? pop : ui.overview ? panel : rail;
      const box = scope?.querySelector(`[data-card="${CSS.escape(id)}"]`);
      if (!box) return;
      const field = box.querySelector("textarea");
      // on touch the keyboard only comes up for a new comment
      if (field && (id === "draft" || !coarse())) field.focus({ preventScroll: true }); else box.focus({ preventScroll: true });
      if (ui.overview) box.scrollIntoView({ block: "nearest" });
    });
  }
  function close() {
    ui.popover = null; ui.active = null; ui.editing = null; ui.palette = null;
    redraw();
  }
  function jump(id) {
    const a = find(id);
    if (!a) return;
    ui.active = id;
    if (a.at) {
      if (mode() === "preview") {
        const r = previewRanges.get(id);
        r?.startContainer.parentElement?.scrollIntoView({ block: "center" });
      } else mainView()?.dispatch({ effects: EditorView.scrollIntoView(a.at.from, { y: "center" }) });
    }
    redraw();
    if (!ui.overview) setTimeout(() => open(id), 60);
  }
  function step(dir) {
    const all = (ui.overview ? shownInOverview() : list().filter((a) => !a.resolved && !a.draft)).filter((a) => a.at);
    if (!all.length) return;
    const i = all.findIndex((a) => a.id === ui.active);
    jump(all[i < 0 ? (dir > 0 ? 0 : all.length - 1) : (i + dir + all.length) % all.length].id);
  }
  function toggleOverview(force) {
    ui.overview = force ?? !ui.overview;
    ui.popover = null;
    redraw();
    if (ui.overview) queueMicrotask(() => panel?.focus({ preventScroll: true }));
  }

  // ── selection and the bubble ───────────────────────────
  function hideBubble() { pill?.remove(); pill = null; }
  function clearSelection() {
    const view = mainView();
    if (view && !view.state.selection.main.empty) view.dispatch({ selection: { anchor: view.state.selection.main.head } });
    getSelection()?.removeAllRanges();
    target = null;
  }
  /** The words shown in a preview, without white space, and the text node position of each. */
  function shownText(host) {
    const out = { text: "", at: [] };
    const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest(".embed-body, .katex-mathml, button, .annot-skip") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) { out.text += n.data[i]; out.at.push([n, i]); }
    }
    return out;
  }
  const previews = () => [...(scroller()?.querySelectorAll("article.preview") || [])].filter((h) => h.getClientRects().length);
  function previewSelection() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const host = previews().find((h) => h.contains(range.startContainer) && h.contains(range.endContainer));
    if (!host) return null;
    const lead = document.createRange();
    lead.setStart(host, 0);
    lead.setEnd(range.startContainer, range.startOffset);
    const before = squash(lead.toString());
    const src = body();
    const r = sourceRange(src, range.toString(), before.slice(-40), before.length);
    return r && { path: path(), ...r, rect: range.getBoundingClientRect(), kind: "preview" };
  }
  function editorSelection(view = mainView()) {
    if (!view || mode() === "preview") return null;
    const s = view.state.selection.main;
    if (s.empty) return null;
    const a = view.coordsAtPos(s.from), b = view.coordsAtPos(s.to, -1);
    return { path: noteFor(view), from: s.from, to: s.to, kind: "editor", rect: a && { top: a.top, bottom: (b || a).bottom, left: a.left, right: b && b.top === a.top ? b.right : a.right } };
  }
  const currentTarget = () => previewSelection() || editorSelection() || target;
  function showBubble() {
    if (dead) return;
    const view = mainView();
    const t = previewSelection() || (view?.hasFocus ? editorSelection(view) : null);
    if (!t) { hideBubble(); return; }
    target = t;
    if (meta()?.trashed || !trimRange(body(), t.from, t.to)) { hideBubble(); return; }
    if (!pill) {
      pill = bubble({ color: (n) => create(target, n), comment: () => create(target, lastColor(), true) });
      document.body.append(pill);
    }
    pill.classList.toggle("touch", coarse());
    if (coarse()) {
      // a bar at the bottom, above the keyboard: the system's own selection menu sits next to the text
      const vv = window.visualViewport;
      pill.style.left = pill.style.top = "";
      pill.style.bottom = `${12 + (vv ? Math.max(0, innerHeight - vv.height - vv.offsetTop) : 0)}px`;
      return;
    }
    if (!t.rect) { hideBubble(); return; }
    const w = pill.offsetWidth, h = pill.offsetHeight;
    const mid = (t.rect.left + (t.rect.right ?? t.rect.left)) / 2;
    // in the editor the formatting bar is above the selection, so this goes below it
    const above = t.rect.top - h - 8, below = t.rect.bottom + 8;
    pill.style.bottom = "";
    pill.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, mid - w / 2))}px`;
    pill.style.top = `${t.kind === "preview" ? (above > 56 ? above : below) : below + h < innerHeight - 8 ? below : above - 44}px`;
  }
  const later = (ms = 200) => { clearTimeout(selTimer); selTimer = setTimeout(() => { if (!down) showBubble(); }, ms); };

  // ── drawing ────────────────────────────────────────────
  function schedule() { if (!frame && !dead) frame = requestAnimationFrame(() => { frame = 0; redraw(); }); }
  function pushMarks() {
    for (const w of views) {
      const view = w.view;
      w.note = noteFor(view);
      const text = view.state.doc.toString();
      const all = w.note ? forNote(items.values(), w.note, text) : [];
      if (ui.draft && ui.draft.note === w.note) all.push(ui.draft);
      const value = all.map((a) => ({ id: a.id, at: a.at, ver: a.anchorAt, color: a.color, resolved: a.resolved, active: ui.active === a.id,
        anchor: { quote: a.quote, prefix: a.prefix, suffix: a.suffix, pos: a.pos, orig: a.orig } }));
      const sig = JSON.stringify(value.map((m) => [m.id, m.at, m.ver, m.color, m.resolved, m.active]));
      if (w.sig === sig && w.doc === view.state.doc) continue;
      w.sig = sig; w.doc = view.state.doc;
      view.dispatch({ effects: setMarks.of(value) });
    }
  }
  /** Where the passages of `all` are shown inside a rendered preview of the text `src`. */
  function rangesIn(host, src, all, plain) {
    const shown = shownText(host), out = [];
    for (const a of all) {
      if (!a.at || (a.resolved && ui.active !== a.id)) continue;
      let i = 0;
      while (i < plain.map.length && plain.map[i] < a.at.from) i++;
      let j = i;
      while (j < plain.map.length && plain.map[j] < a.at.to) j++;
      const needle = plain.text.slice(i, j);
      const k = findIn(shown.text, needle, plain.text.slice(Math.max(0, i - 24), i), plain.text.slice(j, j + 24), i);
      if (k < 0) continue;
      const range = document.createRange();
      const [n0, o0] = shown.at[k], [n1, o1] = shown.at[k + needle.length - 1];
      range.setStart(n0, o0);
      range.setEnd(n1, o1 + 1);
      out.push([a, range]);
    }
    return out;
  }
  /** What the second pane shows, with the annotations of that note. */
  function peer() {
    const box = peerBox();
    if (!box) return null;
    const note = api.note.list().find((n) => n.id === Number(box.dataset.noteId));
    const view = box.querySelector(".editor-host:not([hidden]) .cm-editor");
    const preview = box.querySelector("article.preview");
    const editor = view && EditorView.findFromDOM(view);
    const text = box.noteText ?? editor?.state.doc.toString() ?? "";
    return { editor, preview: preview?.getClientRects().length ? preview : null, text,
      all: (src) => (note ? forNote(items.values(), notePath(note), src) : []) };
  }
  function paintPreview(all) {
    previewRanges.clear();
    const other = peer();
    if (other?.editor) paintPeerEditor(other.editor, other.all(other.editor.state.doc.toString()));
    if (!window.CSS?.highlights) return;      // older WebKit: highlights show in the editor only
    const groups = new Map();
    const add = (name, range) => { if (!groups.has(name)) groups.set(name, []); groups.get(name).push(range); };
    const hosts = previews();
    if (hosts.length) {
      const src = body(), plain = plainMap(src);
      for (const host of hosts) for (const [a, range] of rangesIn(host, src, all, plain)) {
        previewRanges.set(a.id, range);
        add(ui.active === a.id ? "nib-annot-active" : `nib-annot-${a.color}`, range);
      }
    }
    if (other?.preview) for (const [a, range] of rangesIn(other.preview, other.text, other.all(other.text), plainMap(other.text))) add(`nib-annot-${a.color}`, range);
    for (const name of highlightNames()) {
      if (groups.has(name)) CSS.highlights.set(name, new Highlight(...groups.get(name))); else CSS.highlights.delete(name);
    }
  }
  const highlightNames = () => [...Array.from({ length: COLORS }, (_, n) => `nib-annot-${n}`), "nib-annot-active"];

  /** Rebuilds `host`'s children without losing the field being typed in. */
  function refill(host, ...nodes) {
    const focus = host.contains(document.activeElement) ? document.activeElement : null;
    const key = focus?.dataset.key, at = key ? [focus.selectionStart, focus.selectionEnd] : null;
    const cardId = focus?.closest("[data-card]")?.dataset.card;
    host.replaceChildren(...nodes);
    if (key) {
      const next = host.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (next) { next.focus({ preventScroll: true }); next.setSelectionRange(at[0], at[1]); return; }
    }
    if (focus) (host.querySelector(cardId ? `[data-card="${CSS.escape(cardId)}"]` : "[data-card]") || host).focus?.({ preventScroll: true });
  }
  const signature = (shown) => JSON.stringify([shown.map((a) => [a.id, a.color, a.comment, a.resolved, !!a.at, a.replies, Math.floor(Date.now() / 60000)]), ui.active, ui.palette, ui.editing]);

  function drawRail(all) {
    const p = pane();
    const open_ = all.filter((a) => !a.resolved);
    const shown = open_.filter((a) => a.at && (a.comment || a.replies.length || a.draft || ui.active === a.id));
    const gone = open_.filter((a) => !a.at);
    const want = !ui.overview && railRoom() && (shown.length || gone.length);
    p?.classList.toggle("annot-has-rail", !!want);
    if (!want) { rail?.remove(); rail = null; railSig = ""; cards.clear(); return; }
    if (!rail || rail.parentElement !== p) {
      rail?.remove();
      rail = el("aside", "annot-rail");
      rail.setAttribute("aria-label", TEXT.annotations);
      rail.tabIndex = -1;
      rail.addEventListener("wheel", (e) => {
        const view = mainView();
        const target_ = mode() === "split" ? view?.scrollDOM.closest(".editor-host") : scroller();
        if (target_) target_.scrollTop += e.deltaY;
      }, { passive: true });
      p.append(rail);
      railSig = "";
    }
    const sig = signature(shown) + gone.length;
    if (sig !== railSig) {
      railSig = sig;
      cards = new Map(shown.map((a) => [a.id, card(controller, a, { full: ui.active === a.id })]));
      const nodes = [...cards.values()];
      if (gone.length) {
        const chip = button("annot-btn annot-gone", `${TEXT.detached} · ${gone.length}`, "link", () => toggleOverview(true));
        nodes.unshift(chip);
      }
      refill(rail, ...nodes);
    }
    place(shown);
  }
  function place(shown = list().filter((a) => cards.has(a.id))) {
    if (!rail) return;
    const beside = scroller();
    if (beside) {
      rail.style.top = `${beside.offsetTop}px`;
      rail.style.right = `${Math.max(0, rail.parentElement.clientWidth - beside.offsetLeft - beside.offsetWidth)}px`;
    }
    const top = rail.getBoundingClientRect().top;
    const want = [];
    for (const a of shown) {
      const node = cards.get(a.id), r = anchorRect(a);
      if (!node) continue;
      node.hidden = !r;
      if (r) want.push({ id: a.id, top: r.top - top, height: node.offsetHeight });
    }
    const y = stack(want, ui.active, 8);
    for (const [id, at] of y) cards.get(id).style.transform = `translateY(${Math.round(at)}px)`;
  }

  function drawPopover(all) {
    const a = ui.popover && all.find((x) => x.id === ui.popover.id);
    if (!a) { pop?.remove(); pop = null; if (ui.popover) ui.popover = null; return; }
    if (!pop) {
      pop = el("div", "annot-pop");
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-label", TEXT.comment);
      pop.tabIndex = -1;
      document.body.append(pop);
    }
    pop.classList.toggle("sheet", phone());
    const sig = signature([a]);
    if (pop.dataset.sig !== sig) {
      pop.dataset.sig = sig;
      const x = button("annot-icon annot-x", TEXT.close, "close", () => (a.draft ? cancelDraft() : close()));
      refill(pop, x, card(controller, a, { full: true, quote: phone() }));
    }
    placePopover(a);
  }
  function placePopover(a) {
    if (!pop) return;
    if (pop.classList.contains("sheet")) {
      const vv = window.visualViewport;
      pop.style.left = pop.style.top = "";
      pop.style.bottom = `${vv ? Math.max(0, innerHeight - vv.height - vv.offsetTop) : 0}px`;
      return;
    }
    const r = anchorRect(a);
    const w = pop.offsetWidth, h = pop.offsetHeight;
    const left = r ? r.left : innerWidth - w - 24;
    let top = r ? r.bottom + 8 : 80;
    if (top + h > innerHeight - 8) top = Math.max(8, (r ? r.top : innerHeight) - h - 8);
    pop.style.bottom = "";
    pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, left))}px`;
    pop.style.top = `${top}px`;
  }

  const matches = (a) => (ui.filter === "all" || (ui.filter === "resolved") === a.resolved) && (!ui.colors.size || ui.colors.has(a.color));
  const shownInOverview = () => list().filter((a) => !a.draft && matches(a));
  function drawOverview() {
    const p = pane();
    // where there is room, the text moves aside for the list
    const sc = scroller();
    // (with the focused note on the left the list simply lies over the other pane)
    const under = !!sc && sc.offsetLeft + sc.offsetWidth >= p.clientWidth - 2;
    p?.classList.toggle("annot-has-overview", ui.overview && under && !phone() && sc.clientWidth >= (mode() === "split" ? RAIL_MIN_SPLIT : RAIL_MIN));
    if (!ui.overview || !p) { panel?.remove(); panel = null; return; }
    if (!panel || panel.parentElement !== p) {
      panel?.remove();
      panel = el("aside", "annot-overview");
      panel.setAttribute("aria-label", TEXT.annotations);
      panel.tabIndex = -1;
      p.append(panel);
    }
    const all = list().filter((a) => !a.draft), shown = all.filter(matches), away = lost().filter(matches);
    const sig = signature([...shown, ...away]) + JSON.stringify([ui.filter, [...ui.colors], all.length]);
    if (panel.dataset.sig === sig) return;
    panel.dataset.sig = sig;
    const top = el("header", "annot-ov-head");
    const badge = el("span", "annot-head-icon");
    badge.innerHTML = icon("comment", 18);
    top.append(badge, el("h2", "", TEXT.annotations), el("span", "annot-count", String(shown.length + away.length)), el("span", "annot-space"),
      button("annot-icon", TEXT.previous, "chevronUp", () => step(-1)), button("annot-icon", TEXT.next, "chevronDown", () => step(1)),
      button("annot-icon", TEXT.close, "close", () => toggleOverview(false)));
    const seg = el("div", "annot-seg");
    seg.setAttribute("role", "group");
    for (const [value, label, glyph] of [["open", TEXT.open, "comment"], ["resolved", TEXT.resolved, "check"], ["all", TEXT.all, "notes"]]) {
      const b = button("annot-tab", label, glyph, () => { ui.filter = value; redraw(); });
      b.setAttribute("aria-pressed", String(ui.filter === value));
      seg.append(b);
    }
    const colors = dots(undefined, (n) => { if (ui.colors.has(n)) ui.colors.delete(n); else ui.colors.add(n); redraw(); });
    colors.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(ui.colors.has(PALETTE_ORDER[i]))));
    const filters = el("div", "annot-filters");
    filters.append(seg, colors);
    const rows = el("div", "annot-list");
    const row = (a) => {
      const box = card(controller, a, { full: ui.active === a.id && !!a.at, quote: true });
      box.addEventListener("click", (e) => { if (!e.target.closest("button, textarea") && a.at) jump(a.id); });
      box.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === box && a.at) jump(a.id); });
      return box;
    };
    rows.append(...shown.map(row));
    for (const a of away) { const box = row(a); box.prepend(iconText(el("div", "annot-from"), "notebook", a.note, 12)); rows.append(box); }
    if (!rows.childElementCount) rows.append(iconText(el("p", "annot-empty"), "comment", all.length ? TEXT.noMatch : TEXT.empty, 24));
    const scrolled = panel.querySelector(".annot-list")?.scrollTop || 0;
    refill(panel, top, filters, rows);
    rows.scrollTop = scrolled;
  }

  let watched = null;
  const peerWatch = window.MutationObserver ? new MutationObserver(() => schedule()) : null;
  function watchPeer() {
    const box = pane()?.querySelector(":scope > .peer");
    if (!box || box === watched || !peerWatch) return;
    watched = box;
    peerWatch.observe(box, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "data-note-id"] });
    if (observer && scroller()) observer.observe(scroller());
  }
  function redraw() {
    if (dead) return;
    cache = null;
    watchPeer();
    pushMarks();
    const all = list();
    paintPreview(all);
    drawOverview();
    drawRail(all);
    drawPopover(all);
  }
  const reposition = () => {
    if (dead) return;
    place();
    if (pop && ui.popover) { const a = find(ui.popover.id); if (a) placePopover(a); }
  };
  let moving = 0;
  const relayout = () => { if (!moving) moving = requestAnimationFrame(() => { moving = 0; reposition(); }); };

  // ── export ─────────────────────────────────────────────
  /** A note's text with its annotations written in. Only ever called for an export the user asked for. */
  function exportText(note, flags, tags) {
    const all = forNote(items.values(), notePath(note), note.body);
    return annotate(note.body, all, { ...flags, tags, label: authorName });
  }

  // ── events ─────────────────────────────────────────────
  const inside = (t) => t instanceof Element && t.closest(".annot-bubble, .annot-pop, .annot-rail, .annot-overview, #toasts");
  on(document, "pointerdown", (e) => {
    if (inside(e.target)) return;
    down = true;
    hideBubble();
    if (ui.popover && !e.target.closest?.("[data-annot]")) {
      // a comment being typed stays: a stray tap must not throw it away
      if (ui.popover.id !== "draft" || !drafts.get("draft:comment")?.trim()) { if (ui.popover.id === "draft") ui.draft = null; close(); }
    }
  }, true);
  on(document, "pointerup", (e) => { down = false; if (!inside(e.target)) later(20); }, true);
  on(document, "pointercancel", () => { down = false; later(300); }, true);
  on(document, "selectionchange", () => later(coarse() ? 350 : 250));
  on(document, "click", (e) => {
    const host = e.target.closest?.("article.preview");
    if (!host || !getSelection().isCollapsed || e.target.closest("a, button, input")) return;
    for (const [id, range] of previewRanges) {
      if ([...range.getClientRects()].some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) { open(id); return; }
    }
  });
  on(document, "scroll", (e) => { if (!inside(e.target)) { relayout(); if (pill && !coarse()) hideBubble(); } }, true);
  on(window, "resize", () => schedule());
  if (window.visualViewport) on(window.visualViewport, "resize", () => { relayout(); if (pill) showBubble(); });
  on(window, "keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.altKey && !e.shiftKey && (e.code === "KeyM" || e.code === "KeyJ")) {
      e.preventDefault(); e.stopPropagation();
      create(currentTarget(), lastColor(), e.code === "KeyM");
    } else if (e.key === "Escape" && !e.defaultPrevented && !e.target.closest?.("textarea")) {
      if (pill) hideBubble();
      else if (ui.popover) close();
      else if (ui.overview && inside(e.target)) toggleOverview(false);
      else return;
      e.preventDefault(); e.stopPropagation();
    } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && inside(e.target) && !e.target.closest("textarea") && undo.length) {
      e.preventDefault(); e.stopPropagation();
      undoLast();
    }
  }, true);
  on(window, "focus", () => pull());
  on(document, "visibilitychange", () => { if (document.hidden) for (const w of views) w.persist(); else pull(); });
  const timer = setInterval(() => { if (!document.hidden) pull(); }, POLL_MS);
  const observer = window.ResizeObserver ? new ResizeObserver(() => schedule()) : null;
  const observed = new Set();

  const controller = {
    ui, drafts, items,
    list, find, create, saveDraft, cancelDraft, setColor, setResolved, remove, reply, removeReply, startEdit, saveEdit, reattach,
    open, close, jump, step, toggleOverview, redraw, schedule, relayout, pull, undo: undoLast, exportText, currentTarget,
    settled: () => writes,
    activate(id) { if (ui.active !== id) { ui.active = id; ui.palette = null; redraw(); } },
    cancelEdit() { if (ui.editing) drafts.delete(`${ui.editing.id}:edit:${ui.editing.reply}`); ui.editing = null; redraw(); },
    togglePalette(id) { ui.palette = ui.palette === id ? null : id; ui.active = id; redraw(); },
    // from the editor plugin
    addView(w) {
      views.add(w);
      w.note = path();
      const p = w.view.dom.closest(".pane");
      queueMicrotask(() => {
        const host = w.view.dom.closest(".pane") || p;
        if (host && observer && !observed.has(host)) { observed.add(host); observer.observe(host); }
        // another note: what was open belonged to the one before
        if (ui.draft && ui.draft.note !== path()) ui.draft = null;
        ui.popover = ui.editing = ui.palette = ui.active = null;
        hideBubble();
        follow();
        schedule();
      });
    },
    dropView(w) { views.delete(w); },
    selected(w) { if (w.view.state.selection.main.empty) hideBubble(); else if (!down) later(); },
    moved(w, edited) { if (edited) schedule(); else relayout(); },
    anchored(note, id, anchor) {
      const raw = items.get(id);
      if (raw && raw.note === note) patch(id, anchor, "anchorAt");
    },
    addComment(view, from, to) { target = { path: noteFor(view), from, to }; create(target, lastColor(), true); },
    dispose() {
      for (const w of views) w.persist();
      dead = true;
      clearInterval(timer);
      clearTimeout(selTimer);
      cancelAnimationFrame(frame);
      observer?.disconnect();
      peerWatch?.disconnect();
      const other = peer()?.editor;
      if (other) paintPeerEditor(other, []);
      listeners.splice(0).forEach((off) => off());
      pill?.remove(); pop?.remove(); panel?.remove(); rail?.remove();
      pane()?.classList.remove("annot-has-rail", "annot-has-overview");
      if (window.CSS?.highlights) for (const name of highlightNames()) CSS.highlights.delete(name);
    },
  };
  return controller;
}

/**
 * A note as a standalone page, rendered like every other HTML export (md-html.js). `markdown` carries the passages
 * between \u0002 and \u0003: they get their own look, so they are not mistaken for ==highlighted== words.
 */
export async function htmlPage(title, markdown, image) {
  const { exportBody } = await import("../md-html.js");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const out = exportBody(markdown, image).replace(/\u0002/g, '<span class="nib-annot">').replace(/\u0003/g, "</span>");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>body{max-width:45rem;margin:4rem auto;padding:0 6%;font:17px/1.65 system-ui;color:#242424;background:white;overflow-wrap:anywhere}img{max-width:100%}pre{overflow:auto;background:#eee;padding:1em}blockquote{border-left:3px solid #ccc;padding-left:1em}.nib-annot{background:#fdebc8;border-bottom:2px solid #d98c00}</style><h1>${esc(title)}</h1>${out}`;
}

let live = null;
export const current = () => live;

export function activate(api) {
  lazyStyle("ext-annot");
  const c = createController(api);
  live = c;
  api.registerEditorExtension(editorExtension(c));
  api.registerPreviewHook({ afterRender: () => c.schedule() });
  api.registerToolbarButton({ id: "annot", title: TEXT.annotations, icon: "comment", run: () => c.toggleOverview() });
  api.registerCommand({ id: "comment", title: TEXT.commentSelection, icon: "comment", keys: "Mod+Alt+M", when: () => !!api.note.meta(), run: () => c.create(c.currentTarget(), undefined, true) });
  api.registerCommand({ id: "highlight", title: TEXT.highlightSelection, icon: "pen", keys: "Mod+Alt+J", when: () => !!api.note.meta(), run: () => c.create(c.currentTarget()) });
  api.registerCommand({ id: "show", title: TEXT.show, icon: "comment", when: () => !!api.note.meta(), run: () => c.toggleOverview(true) });
  api.registerCommand({ id: "next", title: TEXT.next, icon: "chevronDown", when: () => !!api.note.meta(), run: () => c.step(1) });
  api.registerCommand({ id: "previous", title: TEXT.previous, icon: "chevronUp", when: () => !!api.note.meta(), run: () => c.step(-1) });
  api.registerCommand({
    id: "export-html", title: TEXT.exportHtml, icon: "folder", when: () => !!api.note.meta(), run: async () => {
      const m = api.note.meta();
      const src = api.note.body().replace(/[\u0002\u0003]/g, "");
      const text = c.exportText({ title: m.title, folder: m.folder, body: src }, { highlights: true, comments: true }, ["\u0002", "\u0003"]);
      const pictures = new Map();
      for (const [, name] of text.matchAll(/\.attachments\/([0-9a-f]{64}\.(?:png|jpg|gif|webp|svg))/g)) {
        try {
          const bytes = new Uint8Array(await invoke("read_image", { name }));
          let bin = "";
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          const ext = name.split(".").pop();
          pictures.set(name, `data:image/${ext === "jpg" ? "jpeg" : ext === "svg" ? "svg+xml" : ext};base64,${btoa(bin)}`);
        } catch { /* a missing picture is left out */ }
      }
      const where = await invoke("annot_save_html", { name: m.title + ".html", html: await htmlPage(m.title, text, (name) => pictures.get(name) || "") });
      if (where) api.toast(TEXT.exportSaved(where));
    },
  });
  api.registerSlash({ id: "comment", label: TEXT.comment, detail: isMac ? "⌘⌥M" : "Ctrl+Alt+M", inline: true, run: (view) => {
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const lead = /^\s*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s*)?/.exec(line.text)[0].length;
    c.addComment(view, line.from + lead, line.to);
  } });
  api.registerExportOption({
    id: "annot",
    options: [{ key: "highlights", get label() { return TEXT.includeHighlights; } }, { key: "comments", get label() { return TEXT.includeComments; } }],
    apply: (note, flags) => c.exportText(note, flags),
  });
  c.pull();
  return () => { c.dispose(); if (live === c) live = null; };
}
