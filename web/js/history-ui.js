import { invoke } from "@tauri-apps/api/core";
import { icon } from "./icons.js";
import { i18nObject, f, tx, txn, locale } from "./i18n.js";

export const TEXT = i18nObject("history-ui", {
  history: "History", restore: "Restore", close: "Close", cancel: "Cancel",
  current: "No changes since this revision", empty: "Revisions appear after you edit and pause for five seconds.",
  diff: "Changes from revision to current note", saving: "Save failed. Try again after saving.",
  share: "Share…", note: "Export note…", book: "Export notebook…", vault: "Export vault…",
  markdown: "Markdown folder", html: "Standalone HTML", pdf: "PDF (lecture script)…", exported: "Export saved in",
  backup: "Backup", folder: "Backup folder", off: "Off", disable: "Turn off",
  pick: "Choose folder…", now: "Back up now", recover: "Restore from backup folder",
  hint: "Choose a dedicated folder. Saves update matching files there. Older names and deleted notes stay in the backup.",
  copied: "Notes backed up", restored: "Notes restored", created: "New", replaced: "Overwrite", same: "Unchanged",
  confirm: "Restore these notes? Matching files will be replaced.", error: "Could not complete the operation",
});
const T = TEXT;
let save, sync;
export function initHistory(flush, dirty, refresh) {
  save = async () => { await flush(); if (dirty()) throw new Error(T.saving); };
  sync = refresh;
}
export function el(parent, tag, text = "", cls = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
function button(parent, text, run) {
  const b = el(parent, "button", text, "rev-action");
  b.onclick = async () => {
    if (b.ariaBusy === "true") return;
    b.ariaBusy = "true";
    try { await run(); } catch (e) { message(T.error, e); }
    finally { b.ariaBusy = "false"; }
  };
  return b;
}
function panel(title) {
  const d = el(document.body, "dialog", "", "rev-panel");
  d.setAttribute("aria-label", title);
  const head = el(d, "header", "", "sheet-head");
  el(head, "strong", title);
  button(head, T.close, () => d.close());
  d.onkeydown = e => e.stopPropagation();
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
function message(title, text) {
  el(panel(title), "p", String(text));
}
const history = (id, date = null, restore = false) => invoke("history", {id, date, restore});
async function openHistory(note) {
  await save();
  const dates = await history(note.id);
  const d = panel(T.history + " · " + note.title);
  if (!dates.length) { el(d, "p", T.empty); return d; }
  d.classList.add("rev-wide");
  const grid = el(d, "div", "", "rev-grid");
  const list = el(grid, "div", "", "rev-list");
  const output = el(grid, "pre");
  output.tabIndex = 0;
  const foot = el(d, "footer", T.diff, "sheet-head");
  let selected;
  const restore = button(foot, T.restore, async () => {
    await save();
    await history(note.id, selected, true);
    d.close();
    await sync();
  });
  async function select(date) {
    selected = date;
    restore.disabled = true;
    output.textContent = "";
    for (const b of list.children) b.setAttribute("aria-pressed", String(b.dataset.date === String(date)));
    const lines = await history(note.id, date);
    if (selected !== date || !d.open) return;
    restore.disabled = lines.every(([op]) => op === " ");
    if (restore.disabled) output.textContent = T.current + "\n\n" + lines.map(([,line]) => line).join("");
    else {
      const fragment = document.createDocumentFragment();
      // Group consecutive lines so a long unchanged region uses a single node.
      let previous, group = [];
      function append() {
        if (group.length) el(fragment, "span", group.join(""), previous === "+" ? "rev-add" : previous === "-" ? "rev-del" : "");
        group = [];
      }
      for (const [op, line] of lines) {
        if (op !== previous) append();
        group.push(op + " " + line);
        previous = op;
      }
      append();
      output.append(fragment);
    }
  }
  for (const date of dates) button(list, new Date(date).toLocaleString(locale()), () => select(date)).dataset.date = date;
  await select(dates[0]);
  return d;
}
const openPdf = async (scope) => (await import("./pdf/ui.js")).openPdfExport(scope, { flush: save });
// Desktop HTML export: the pages are rendered here (the preview's syntax), Rust adds the images and writes them.
// The browser build renders in web/web/export.js.
async function htmlPages({ id, folder }) {
  if (typeof __WEB__ !== "undefined" && __WEB__) return {};
  const [{ exportBody }, { api }] = await Promise.all([import("./md-html.js"), import("./api.js")]);
  const pages = {};
  for (const n of await api.list("")) {
    if (n.trashed || (id != null && n.id !== id) || (folder && n.folder !== folder && !n.folder.startsWith(folder + "/"))) continue;
    pages[n.id] = exportBody(await api.noteBody(n.id), (name) => "nib-asset:" + name);
  }
  return { pages };
}
function exportPanel(title, scope, folders) {
  const d = panel(title);
  const row = el(d, "div", "", "rev-row");
  let select;
  if (folders) {
    select = el(row, "select");
    select.setAttribute("aria-label", T.book);
    for (const f of folders) el(select, "option", f).value = f;
  }
  for (const html of [false, true]) button(row, html ? T.html : T.markdown, async () => {
    await save();
    const where = { ...scope, ...(select && {folder:select.value}) };
    const path = await invoke("export_notes", { ...where, html, ...(html && await htmlPages(where)) });
    if (path) { d.close(); message(T.exported, path); }
  });
  // one note or one notebook can also become a typeset PDF
  if (scope.id != null || scope.folder || folders) button(row, T.pdf, async () => {
    d.close();
    await openPdf(scope.id != null ? { id: scope.id } : { folder: select?.value ?? scope.folder });
  });
}
function item(id, title, run, glyph = "folder") {
  return {id, title, label:title, icon:icon(glyph), glyph, run: () => Promise.resolve().then(run).catch(e => message(T.error, e))};
}
export function noteItems(n) {
  if (!n || n.trashed) return [];
  const web = typeof __WEB__ !== "undefined" && __WEB__;
  return [...(web ? [item("share", T.share, async () => { await save(); await invoke("export_notes", { id: n.id, html: false }); }, "share")] : [item("history", T.history, () => openHistory(n), "clock")]),
    item("export-note", T.note, () => exportPanel(T.note, { id:n.id }), "download")];
}
export const bookItem = (folder, folders) => item("export-book", T.book, () => exportPanel(T.book, {folder}, folders), "download");
export function archiveCommands(n, folders) {
  return [...noteItems(n), ...(folders.length ? [bookItem(null, folders)] : []),
    item("export-vault", T.vault, () => exportPanel(T.vault, {}), "download")].map(c => ({...c, icon:c.glyph}));
}

const backup = (action, token = null) => invoke("backup", {action, token});
export async function backupPage(body) {
  const host = el(body, "section", "", "rev-settings");
  el(host, "h3", T.folder);
  el(host, "p", T.hint);
  const path = el(host, "p");
  const row = el(host, "div", "", "rev-row");
  const status = el(host, "p");
  status.setAttribute("role", "status");
  async function render(action) {
    const state = await backup(action);
    if (!state) return;
    path.textContent = state.folder || T.off;
    row.replaceChildren();
    status.textContent = state.error || "";
    button(row, T.pick, () => render("pick"));
    if (!state.folder) return;
    button(row, T.disable, () => render("off"));
    button(row, T.now, async () => {
      await save();
      const result = await backup("now");
      status.textContent = T.copied + " · " + result.count;
    });
    button(row, T.recover, async () => {
      await save();
      const plan = await backup("restore");
      const d = panel(T.recover);
      el(d, "p", T.confirm);
      el(d, "p", [T.created, plan.create, T.replaced, plan.replace, T.same, plan.same].join(" · "));
      const actions = el(d, "div", "", "rev-row");
      button(actions, T.cancel, () => d.close());
      button(actions, T.restore, async () => {
        await backup("restore", plan.token);
        d.close();
        await sync();
        status.textContent = T.restored + " · " + (plan.create + plan.replace);
      });
    });
  }
  try { await render("get"); } catch (e) { status.textContent = String(e); }
}
export async function historyTest(check, api, n) {
  const id = await api.create("", "Revision test");
  await api.write(id, "before");
  await api.write(id, "after");
  const renamed = await api.rename(id, "Revision test renamed");
  const d = await openHistory(renamed);
  check("history follows rename and renders additions", !!d.querySelector(".rev-add"));
  const [date] = await history(id);
  await history(id, date, true);
  const [undo] = await history(id);
  await history(id, undo, true);
  check("revision restore is reversible", (await api.read(id)).body === "after");
  d.close();
  await api.trash(id);
  const host = document.createElement("section");
  await backupPage(host);
  check("backup picker", !!host.querySelector("button"));
  exportPanel(T.note, {id:n.id});
  const exportDialog = document.querySelector(".rev-panel[open]");
  check("export choices", exportDialog.querySelectorAll(".rev-row button").length === 3);
  exportDialog.close();
}
