// Sync conflicts and pending changes: the banners and the chip, the list, and the merge view.
import { invoke } from "@tauri-apps/api/core";
import { el } from "./history-ui.js";
import { i18nObject, tx, txn } from "./i18n.js";
import { toast } from "./toast.js";
import { findConflicts, mergeNote, hunks, unresolved, pickAll, compose, words, notePath, splitFront } from "./merge.js";

export const TEXT = i18nObject("conflicts", {
  title: "Sync conflicts", command: "Review sync conflicts", close: "Close", back: "Back", review: "Review",
  none: "No conflicts.", here: "This note has a conflicting copy",
  current: "Current note", copy: "Conflict copy", both: "Both",
  allCurrent: "All current", allCopy: "All copy", allBoth: "All both",
  auto: "Merged automatically", choose: "Choose a version", nothing: "(nothing here)",
  withBase: "Changes made on one side only are already merged.", noBase: "No earlier common version is known, so choose each difference.",
  identical: "Both versions are identical.", gone: "The original note is gone. Apply to bring this version back under its name.",
  properties: "Properties", preview: "Preview of the result", apply: "Apply merge", keep: "Keep as separate note",
  done: "Merged. Earlier versions are in the Trash", changed: "The note changed in the meantime. Check the new version",
  failed: "Could not complete the operation", safe: "Both earlier versions stay in the Trash.",
  waiting: "Waiting to sync", offline: "Offline", new: "New", edited: "Edited", deleted: "Deleted",
  fromSync: "Changed on two devices", fromEdit: "Changed while you were typing",
});
const T = TEXT;
const BASES = "nib.conflict.base.v1";
const CONTEXT = 2;

const conflictCount = (n) => txn(n, "{n} sync conflict", "{n} sync conflicts");
const pendingCount = (n) => txn(n, "{n} change waiting to sync", "{n} changes waiting to sync");
const leftCount = (n) => txn(n, "{n} difference left to decide", "{n} differences left to decide");
const sameCount = (n) => txn(n, "{n} unchanged line", "{n} unchanged lines");

let deps, banner, noteBar, chip, dialog, view = null;
let conflicts = [], pending = [], drawn = "";

// ───────────────────────────── the editor's own recovery copies ─────────────────────────────

const stored = () => { try { const v = JSON.parse(localStorage.getItem(BASES) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const storeBases = (list) => { try { localStorage.setItem(BASES, JSON.stringify(list.slice(-20))); } catch { /* full: merge without a base */ } };

/** main.js saved the typed text as a copy: keep what both versions started from. */
export async function rememberBase(copy, base, theirs) {
  if (!copy || base == null || base.length > 200000) return;
  const key = `${await invoke("vault_path").catch(() => "")}\n${notePath(copy)}`;
  storeBases([...stored().filter((r) => r.key !== key), { key, base, theirs }]);
}

// ───────────────────────────── indicators ─────────────────────────────

/** `deps`: notes(), current(), flush(), dirty(), refresh(), open(id), rename(id, title). */
export function initConflicts(d) {
  deps = d;
  const make = (tag, id, cls) => { const n = document.createElement(tag); n.id = id; n.className = cls; n.hidden = true; return n; };
  banner = make("button", "conflict-banner", "cf-banner");
  banner.type = "button";
  banner.onclick = () => openConflicts();
  document.getElementById("rows").before(banner);
  noteBar = make("div", "conflict-note", "cf-banner cf-note");
  document.querySelector(".pane-bar").after(noteBar);
  chip = make("button", "pending-chip", "cf-chip");
  chip.type = "button";
  chip.onclick = () => openConflicts();
  document.getElementById("update-btn").before(chip);
  addEventListener("online", () => touch());
  addEventListener("offline", () => touch());
  setInterval(refreshPending, 20000);
  touch();
}

let soon, later;
/** Something was saved or the connection changed: look again shortly, and once more after the sync had its turn. */
export function touch() {
  clearTimeout(soon); clearTimeout(later);
  soon = setTimeout(refreshPending, 800);
  later = setTimeout(refreshPending, 9000);
}

export async function refreshPending() {
  if (!deps || document.hidden) return pending;
  const next = await invoke("sync_pending").catch(() => []);
  pending = Array.isArray(next) ? next : [];
  paint();
  return pending;
}

/** Called whenever the note list or the open note changes. */
export function update() {
  if (!deps) return;
  conflicts = findConflicts(deps.notes());
  paint();
}

function paint() {
  const n = conflicts.length, p = pending.length, offline = navigator.onLine === false;
  const text = [n && conflictCount(n), offline && T.offline, offline && p && pendingCount(p)].filter(Boolean).join(" · ");
  banner.hidden = !text;
  banner.classList.toggle("warn", n > 0);
  banner.textContent = n ? `${text} · ${T.review}` : text;
  chip.hidden = !p;
  chip.textContent = p ? `↑ ${p}` : "";
  chip.setAttribute("aria-label", p ? pendingCount(p) : "");
  const cur = deps.current();
  const item = cur && !cur.trashed ? conflicts.find((c) => c.copy.id === cur.id || c.original?.id === cur.id) : null;
  noteBar.hidden = !item;
  const mark = item ? `${item.copy.id}|${T.here}` : "";
  if (mark !== drawn) {
    drawn = mark;
    noteBar.replaceChildren();
    if (item) {
      el(noteBar, "span", T.here);
      button(noteBar, T.review, () => openConflicts(item), "cf-btn");
    }
  }
}

// ───────────────────────────── the dialog ─────────────────────────────

function button(parent, text, run, cls = "cf-btn") {
  const b = el(parent, "button", text, cls);
  b.type = "button";
  b.onclick = async () => {
    if (b.ariaBusy === "true") return;
    b.ariaBusy = "true";
    try { await run(); } catch (e) { console.error(e); toast(T.failed, { kind: "error" }); }
    finally { b.ariaBusy = "false"; }
  };
  return b;
}

export async function openConflicts(item = null) {
  await deps.flush();
  update();
  if (!dialog?.isConnected) {
    dialog = el(document.body, "dialog", "", "rev-panel cf-panel");
    dialog.onkeydown = (e) => e.stopPropagation();
    dialog.onclose = () => { dialog.remove(); view = null; };
    dialog.showModal();
  }
  if (item) await showMerge(item);
  else { await refreshPending(); showList(); }
  return dialog;
}

function header(title, back) {
  dialog.replaceChildren();
  dialog.setAttribute("aria-label", title);
  const head = el(dialog, "header", "", "cf-head");
  if (back) button(head, T.back, showList);
  el(head, "strong", title);
  button(head, T.close, () => dialog.close());
  return el(dialog, "div", "", "cf-body");
}

function showList() {
  view = null;
  update();
  const body = header(T.title);
  if (!conflicts.length) el(body, "p", T.none, "cf-hint");
  for (const c of conflicts) {
    const row = button(body, "", () => showMerge(c), "cf-row");
    el(row, "span", c.folder ? `${c.folder}/${c.title}` : c.title, "cf-name");
    el(row, "span", [c.kind === "sync" ? T.fromSync : T.fromEdit, c.stamp].filter(Boolean).join(" · "), "cf-hint");
  }
  if (!pending.length) return;
  el(body, "h3", T.waiting + (navigator.onLine === false ? ` · ${T.offline}` : ""), "cf-title");
  const kinds = { new: T.new, changed: T.edited, deleted: T.deleted };
  for (const p of pending) {
    const row = el(body, "div", "", "cf-pending");
    el(row, "span", p.path.replace(/\.md$/i, ""), "cf-name");
    el(row, "span", kinds[p.kind] || p.kind, "cf-hint");
  }
}

async function showMerge(item) {
  const copy = notePath(item.copy);
  const original = item.original ? notePath(item.original) : notePath({ folder: item.folder, title: item.title });
  const sides = await invoke("conflict_read", { copy, original });
  let { base } = sides, bodyOnly = false;
  if (item.kind === "edit") {
    const key = `${await invoke("vault_path").catch(() => "")}\n${copy}`;
    const record = stored().find((r) => r.key === key && r.theirs === splitFront(sides.theirs)[1]);
    base = record?.base ?? null;
    bodyOnly = true;
  }
  const merge = sides.ours == null ? null : mergeNote({ ours: sides.ours, theirs: sides.theirs, base, bodyOnly });
  view = { item, copy, original, sides, merge };
  drawMerge();
}

const result = () => (view.merge ? compose(view.merge) : view.sides.theirs);

/** One side of a hunk with the words that differ marked. */
function side(parent, label, pieces, selected, pick) {
  const box = el(parent, "div", "", "cf-side" + (selected ? " picked" : ""));
  el(box, "div", label, "cf-label");
  const pre = el(box, "pre", "");
  if (!pieces.length) el(pre, "span", T.nothing, "cf-hint");
  for (const [text, changed] of pieces) el(pre, changed ? "mark" : "span", text);
  box.onclick = () => { if (!String(getSelection())) pick(); };
  return box;
}

function drawHunk(parent, h, ours, theirs) {
  const card = el(parent, "section", "", "cf-hunk " + h.type + (h.pick ? "" : " open"));
  const top = el(card, "div", "", "cf-hunk-head");
  el(top, "span", [h.key, h.type === "auto" ? T.auto : h.pick ? "" : T.choose].filter(Boolean).join(" · "), "cf-hint");
  const picks = el(top, "div", "", "cf-picks");
  const choose = (pick) => {
    h.pick = pick;
    // repaint just this card: the scroll position stays
    const holder = document.createElement("div");
    drawHunk(holder, h, ours, theirs);
    card.replaceWith(holder.firstChild);
    refreshFoot();
  };
  for (const [id, label] of [["ours", T.current], ["theirs", T.copy], ["both", T.both]]) {
    if (id === "both" && h.key !== undefined) continue;
    button(picks, label, () => choose(id), "cf-btn").setAttribute("aria-pressed", String(h.pick === id));
  }
  const cols = el(card, "div", "", "cf-cols");
  const [a, b] = words(ours, theirs);
  side(cols, T.current, a, h.pick === "ours" || h.pick === "both", () => choose("ours"));
  side(cols, T.copy, b, h.pick === "theirs" || h.pick === "both", () => choose("theirs"));
}

function drawSame(parent, lines, first, last) {
  const head = first ? 0 : CONTEXT, tail = last ? 0 : CONTEXT;
  const box = el(parent, "div", "", "cf-same");
  if (lines.length <= head + tail + 1) { el(box, "pre", lines.join("")); return; }
  if (head) el(box, "pre", lines.slice(0, head).join(""));
  el(box, "div", sameCount(lines.length - head - tail), "cf-skip");
  if (tail) el(box, "pre", lines.slice(-tail).join(""));
}

function refreshFoot() {
  const left = view.merge ? unresolved(view.merge) : 0;
  dialog.querySelector(".cf-left").textContent = left ? leftCount(left) : T.safe;
  dialog.querySelector(".cf-apply").disabled = left > 0;
  dialog.querySelector(".cf-preview pre").textContent = result();
}

function drawMerge() {
  const { item, merge, sides } = view;
  const body = header(item.title, true);
  const differs = merge ? hunks(merge) : [];
  el(body, "p", !merge ? T.gone : !differs.length ? T.identical : merge.hasBase ? T.withBase : T.noBase, "cf-hint");
  if (differs.length) {
    const bulk = el(body, "div", "", "cf-picks cf-bulk");
    for (const [pick, label] of [["ours", T.allCurrent], ["theirs", T.allCopy], ["both", T.allBoth]]) {
      button(bulk, label, () => { pickAll(merge, pick); for (const p of merge.front) if (p.pick === "both") p.pick = "ours"; drawMerge(); });
    }
    const props = merge.front.filter((p) => p.type !== "same");
    if (props.length) el(body, "h3", T.properties, "cf-title");
    for (const p of props) drawHunk(body, p, p.ours, p.theirs);
    merge.body.forEach((h, i) => {
      if (h.type === "same") drawSame(body, h.ours, i === 0, i === merge.body.length - 1);
      else drawHunk(body, h, h.ours.join(""), h.theirs.join(""));
    });
  }
  const preview = el(body, "details", "", "cf-preview");
  preview.open = !merge;
  el(preview, "summary", T.preview);
  el(preview, "pre", "");
  const foot = el(dialog, "footer", "", "cf-foot");
  el(foot, "span", "", "cf-hint cf-left");
  button(foot, T.keep, keepBoth);
  button(foot, T.apply, apply, "cf-btn cf-apply");
  refreshFoot();
}

async function apply() {
  const { copy, original, sides } = view;
  const merged = result();
  await deps.flush();
  if (deps.dirty()) throw new Error("unsaved");
  try {
    await invoke("conflict_apply", { copy, original, result: merged, ours: sides.ours, theirs: sides.theirs });
  } catch (e) {
    if (!/changed/.test(String(e?.message || e))) throw e;
    toast(T.changed, { kind: "error" });
    await showMerge(view.item);
    return;
  }
  storeBases(stored().filter((r) => !r.key.endsWith(`\n${copy}`)));
  await deps.refresh();
  invoke("sync_now").catch(() => {});
  toast(T.done);
  touch();
  update();
  if (conflicts.length) showList(); else dialog.close();
}

/** Not a conflict after all: rename the copy so both stay as ordinary notes. */
async function keepBoth() {
  const { item } = view;
  for (let n = 1; ; n++) {
    try { await deps.rename(item.copy.id, `${item.title} (${tx("copy")}${n > 1 ? ` ${n}` : ""})`); break; }
    catch (e) { if (n > 8) throw e; }
  }
  await deps.refresh();
  update();
  if (conflicts.length) showList(); else dialog.close();
}

// ───────────────────────────── selftest ─────────────────────────────

/** Drives the real dialog against the backend: a copy is found, merged and ends up in the Trash. */
export async function conflictsTest(check, api) {
  const id = await api.create("", "Merge probe");
  await api.write(id, "one\ntwo\nthree\n");
  const other = await api.create("", "Merge probe (Drive conflict 2026-01-01 1200)");
  await api.write(other, "one\n2\nthree\n");
  await deps.refresh();
  update();
  const item = conflicts.find((c) => c.title === "Merge probe");
  check("conflict copy is detected", !!item && !banner.hidden);
  const d = await openConflicts(item);
  check("merge view waits for a choice", d.querySelector(".cf-apply").disabled && !!d.querySelector(".cf-side mark"));
  d.querySelector(".cf-bulk button:nth-child(2)").click();
  check("choice shows in the preview", d.querySelector(".cf-preview pre").textContent === "one\n2\nthree\n");
  d.querySelector(".cf-apply").click();
  for (let i = 0; i < 40 && d.isConnected && conflicts.some((c) => c.title === "Merge probe"); i++) await new Promise((r) => setTimeout(r, 100));
  check("merge is applied and the copy leaves the list", (await api.read(id)).body === "one\n2\nthree\n" && !conflicts.some((c) => c.title === "Merge probe"));
  const notes = deps.notes().filter((n) => n.trashed && n.title.startsWith("Merge probe"));
  check("both earlier versions are in the Trash", notes.length >= 2);
  if (d.open) d.close();
  await api.trash(id);
}
