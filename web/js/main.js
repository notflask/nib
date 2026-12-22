import { reveal, destination, scrollToY } from "./smooth-scroll.js";
import { agentTest } from "./agent-test.js";
import { i18nSelftest } from "./i18n-test.js";
import { i18nObject, tx, txn, N, locale, setLanguage, onLanguageChange, getLanguage, LANGUAGES } from "./i18n.js";
import { transfer, editorDrop, routeLink, listenLinks } from "./note-drag.js";
import { dot, unreadFolders } from "./agent-activity.js";
import { agentWriter } from "./agent-writer.js";
import { suggestions } from "./suggest.js";
import { platformTest } from "./platform.js";
import { initWindowControls } from "./wincontrols.js";
import { startConfigSync } from "./config-sync.js";
import * as org from "./organize.js";
import * as templates from "./templates-lib.js";
import { toast } from "./toast.js";
import { fuzzyMatch, installSearch, marked, renderResults, search, searchTests, TEXT as SEARCH_TEXT } from "./search-ui.js";
import { powerActions, powerComplete, powerTests, powerViewTests } from "./editor-power.js";
import { syncPage, TEXT as SYNC } from "./sync-ui.js";
import { updatesPage, silentCheck, initUpdateButton, checkOnFocus } from "./updater-ui.js";
import { vaultsPage, TEXT as VAULTS } from "./vaults-ui.js";
import { initHistory, noteItems, bookItem, archiveCommands, backupPage, historyTest, TEXT as ARCHIVE } from "./history-ui.js";
import { initConflicts, openConflicts, rememberBase, update as updateConflicts, touch as touchPending, conflictsTest, TEXT as CONFLICTS } from "./conflicts-ui.js";
import { statsPage, statsTest, TEXT as STATS } from "./stats-ui.js";
import { TEXT as IMPORT_TEXT, openImport, importSelftest } from "./import-ui.js";
import { createTelescope, telescopeSelftest, parsePrefix } from "./telescope.js";
import { initImages, offerCleanup, imageSelftest, TEXT as IMAGE_TEXT } from "./images.js";
import { testLinks } from "./links-test.js";
import { linkExtensions, installLinks, backlinks, jump } from "./links.js";
import { createNoteLoader, noteExists } from "./refs-ui.js";
import { createProperties } from "./properties/index.js";
import { installHoverCards } from "./hover-card.js";
import { parseRef } from "./refs.js";
import { appearanceDefaults, appearanceRows, sorts, directions } from "./appearance.js";
import { api } from "./api.js";
import { initVaultSearch, openVaultSearch, closeVaultSearch, resetVaultSearch, selectMatch, vaultSearchSelftest } from "./vault-search.js";
import { openShare, sharesPage, TEXT as SHARE } from "./share-ui.js";
import { keys as shareKeys } from "./share-api.js";
import { icon, statusMark, STATUS_NAMES } from "./icons.js";
import { createTabActions } from "./tabs-actions.js";
import { lazyStyle } from "./lazy-style.js";
import { createSmart, TEXT as SMART } from "./smart/index.js";
import { mergeBodies } from "./recover.js";
import { panes, TEXT as TABS } from "./tabs.js";
import { tabsSelftest } from "./tabs-selftest.js";
import { createEditor } from "./editor.js";
import { leaderActive, leaderKeydown, registerVimCommands, setVimActions, vimAvailable } from "./vim/index.js";
import { VIM_ROWS, VIM_ROW_ICONS } from "./vim/settings-rows.js";
import { mountVimrc } from "./vim/rc-editor.js";
import { vimSelftest } from "./vim/selftest.js";
import { multiCursorSelftest } from "./editor-cursors.js";
import { editorMotionSelftest } from "./editor-motion.js";
import { setSlashHost } from "./slash.js";
import { speechSupported, toggleDictation, checkDictation } from "./dictation-entry.js";
import { foldActions, setFoldKey } from "./editor-fold.js";
import { blockActions, blockSelftest, setBlockHost } from "./editor-blocks.js";
import { mathSnippetTests } from "./math-snippets.js";
import { createPreview } from "./preview.js";
import { initTrayBridge } from "./tray-bridge.js";
import { selftestTray } from "./tray-view.js";
import { selftestPreviewPower } from "./preview-power.js";
import * as settings from "./settings.js";
import { CODE_THEMES, DEFAULTS, FAMILIES, WEIGHTS } from "./settings.js";
import { GLYPHS, GLYPH_GROUPS, notebookIcon, setNotebookIcon, renameNotebookIcons } from "./glyphs.js";
import { COLORS, notebookColor, notebookColorId, setNotebookColor, renameNotebookColors, tagColor, tagColorId, setTagColor } from "./colors.js";
import { editTheme } from "./theme-editor.js";
import { custom, THEMES, themeVars, applyTheme } from "./themes.js";
import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { EXTRA_CATS, EXTRA_ROWS } from "./settings-rows.js";
import * as plg from "./plugins.js";
import * as ext from "./extensions.js";
import { extSelftest } from "./ext-selftest.js";
import { defineBuiltinExtensions } from "./ext-defs.js";
import { extensionsPageHtml, extensionDetailHtml, wireExtensionsPage, mountExtEditors } from "./ext-ui.js";
import { createExtHost, diffChange } from "./ext-host.js";
import { pluginsPageHtml, pluginDetailHtml, wirePluginsPage, sectionsHtml } from "./plugins-ui.js";
import { pull as refreshAgents, initAgents, agentsPageHtml, wireAgentsPage, togglePanel as agentsPanel } from "./agents.js";
import { createOnboarding, TEXT as OB_TEXT, STORAGE_KEY as OB_KEY, TOUR_STEPS, resolveTourTarget } from "./onboarding.js";
import { initSeason, SEASON_ROWS, SEASON_ROW_ICONS, isInSeason, parseDateFlag, seasonKeyFor, TEXT as SEASON_TEXT } from "./season.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const S = {
  fold: (() => { try { const v = JSON.parse(localStorage.getItem("nav.fold") || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } })(),
  folders: [],
  mode: "source",
  notes: [],
  matches: null,
  nav: "all",
  view: "",       // "home" | "tasks" while that view covers the note
  query: "",
  current: null,
  dirty: false,
  patching: false,
  history: [], fragments: [],
  hpos: -1,
  saving: Promise.resolve(),
  timer: null,
  titleLower: new Set(),
  titles: [],
  theme: "light",
};

// ── Helpers ───────────────────────────────────────────────
const byId = (id) => S.notes.find((n) => n.id === id);
const upsert = (m) => {
  const i = S.notes.findIndex((n) => n.id === m.id);
  if (i >= 0) S.notes[i] = m; else S.notes.push(m);
  if (S.query.trim()) void applyFilter(S.query);
};
const tagHue = (tag) => [...tag].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 5;
/** CSS color of a tag: the one the user picked, else one of five derived from the name. */
const tagCss = (tag) => tagColor(tag, `var(--tag-${tagHue(tag)})`);
/** Notebook icon, tinted when the user picked a color. */
const nbIcon = (folder, size, fallback = "notebook") => {
  const svg = icon(notebookIcon(folder) || fallback, size);
  const c = notebookColor(folder);
  return c ? `<span class="nb-tint" style="color:${c}">${svg}</span>` : svg;
};

function relTime(ms) {
  const d = Date.now() - ms;
  const m = Math.floor(d / 60000);
  if (m < 1) return tx("now");
  if (m < 60) return tx("{n}m", { n: m });
  const h = Math.floor(m / 60);
  if (h < 24) return tx("{n}h", { n: h });
  const days = Math.floor(h / 24);
  if (days === 1) return tx("Yesterday");
  if (days < 7) return new Date(ms).toLocaleDateString(locale(), { weekday: "short" });
  return new Date(ms).toLocaleDateString(locale(), { day: "numeric", month: "short" });
}

function inNav(n, nav) {
  if (!org.includesFolder(n.folder)) return false;
  if (nav === "trash") return n.trashed;
  if (n.trashed) return false;
  if (nav === "all") return true;
  if (nav === "pinned") return n.pinned;
  if (nav.startsWith("smart:")) return smart.has(nav.slice(6), n.id);
  if (nav.startsWith("nb:")) { const p = nav.slice(3); return n.folder === p || n.folder.startsWith(p + "/"); }
  if (nav.startsWith("st:")) return n.status === Number(nav.slice(3));
  if (nav.startsWith("tag:")) return n.tags.includes(nav.slice(4));
  return true;
}

function visible() {
  if (S.matches) return Array.from(S.matches.keys(), id => S.notes[id]).filter(n => n && inNav(n, S.nav));
  const { sortBy, sortDirection, groupPinned } = settings.get();
  return S.notes
    .filter((n) => inNav(n, S.nav))
    .sort((a, b) => {
      if (groupPinned && a.pinned !== b.pinned) return b.pinned - a.pinned;
      const diff = sortBy === "title" ? a.title.localeCompare(b.title) : a[sortBy] - b[sortBy];
      return sortDirection === "asc" ? diff : -diff;
    });
}

const folderLabel = (f) => (f ? f.split("/").join(" / ") : tx("Notes"));

function setState(text) { $("save-state").textContent = tx(text); }  // literals passed here are extracted as translatable

const smart = createSmart({
  showMenu: (anchor, items) => showMenu(anchor, items),
  changed: () => { renderNav(); renderList(); },
  selected: () => S.nav,
  pick: (key) => pickNav(key),
  includes: (id) => { const n = byId(id); return !!n && inNav(n, "all"); },
  readOnly: () => S.readOnly,
});

// ── Appearance ────────────────────────────────────────────
const scheme = matchMedia("(prefers-color-scheme: dark)");
const isMac = /Mac/i.test(navigator.platform);

let themeDraft;
const SCALES = { standard: 1, dense: 0.92, compact: 0.84 };
let appliedScale = 1;
/** Whole-app scaling through the webview zoom: every size, popup and editor coordinate stays consistent. */
function applyScale(mode) {
  const z = SCALES[mode] || 1;
  if (z === appliedScale) return;
  appliedScale = z;
  document.documentElement.dataset.scale = mode;
  getCurrentWebview().setZoom(z).catch(() => { appliedScale = 1; });
}
function applyAppearance() {
  const cfg = settings.get();
  applyScale(cfg.uiScale);
  document.documentElement.dataset.scrollbars = cfg.scrollbars;
  const themed = applyTheme(cfg.theme, document.documentElement, themeDraft);
  const a = themed ? (themeDraft || THEMES[cfg.theme]).base : cfg.appearance;
  const t = a === "auto" ? (scheme.matches ? "dark" : "light") : a;
  S.theme = t;
  document.documentElement.dataset.theme = t;
  api.setTheme(a === "auto" ? null : a);
}

// ── Sidebar ───────────────────────────────────────────────
const within = (path, parent) => path === parent || path.startsWith(parent + "/");
const leaf = path => path.split("/").pop();
const parentOf = path => path.split("/").slice(0, -1).join("/");
const joinFolder = (parent, name) => parent ? parent + "/" + name : name;
function compareFolders(a, b) {
  const left = a.split("/"), right = b.split("/");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) {
      const rank = parts => org.rank(parts.slice(0, i + 1).join("/"));
      return rank(left) - rank(right) || left[i].localeCompare(right[i]) || (left[i] < right[i] ? -1 : 1);
    }
  }
  return left.length - right.length;
}

function rememberFolds() {
  localStorage.setItem("nav.fold", JSON.stringify(S.fold));
}

async function changeFolder(from, to) {
  if (from === to) return;
  await flush();
  if (S.dirty) return;
  try {
    await api.changeFolder(from, to);
  } catch (error) {
    showMenu($("add-nb"), [{ head: tx("Notebook change failed") }, { head: String(error) }, { label: tx("Close"), run: () => {} }]);
    return;
  }
  if (from) {
    await org.renamed(from, to);
    renameNotebookIcons(from, to);
    renameNotebookColors(from, to);
    for (const key of Object.keys(S.fold)) {
      if (!key.startsWith("nb:") || !within(key.slice(3), from)) continue;
      if (to) S.fold["nb:" + to + key.slice(3 + from.length)] = S.fold[key];
      delete S.fold[key];
    }
    if (S.nav.startsWith("nb:") && within(S.nav.slice(3), from)) {
      S.nav = to ? "nb:" + to + S.nav.slice(3 + from.length) : "all";
    }
  }
  if (to) {
    S.fold.nb = false;
    for (let p = parentOf(to); p; p = parentOf(p)) delete S.fold["nb:" + p];
  }
  rememberFolds();
  await refreshAll();
  if (!from) return pickNav("nb:" + to);
  const current = byId(S.current);
  if (!current || !inNav(current, S.nav)) return showFirstOrEmpty();
  renderMeta(current);
  renderBacklinks(await api.read(current.id));
}

function folderChoices(run) {
  return S.folders.map(f => ({
    label: leaf(f), indent: f.split("/").length - 1, icon: nbIcon(f, 15),
    run: () => run(f), path: f,
  }));
}

function notebookPrompt(anchor, parent = org.workspace) {
  templates.startNotebook(templateContext(), parent);
}

function renameNotebook(anchor, folder) {
  showMenu(anchor, [{ input: tx("Notebook name"), onSubmit: name => changeFolder(folder, joinFolder(parentOf(folder), name)) }]);
  const input = document.querySelector("#menu input");
  input.value = leaf(folder);
  input.select();
}

function createItems(anchor, folder) {
  const prompt = parent => notebookPrompt(anchor, parent);
  return [
    { shortcut: "book", label: tx("New notebook"), icon: icon("plus"), run: () => prompt(org.workspace) },
    { label: tx("New sub-notebook"), icon: icon("notebook"), run: () => {
      if (folder) prompt(folder);
      else if (S.folders.length) showMenu(anchor, [{ head: tx("Choose parent notebook") }, ...folderChoices(prompt)]);
      else showMenu(anchor, [{ head: tx("Create a parent notebook first") }, { shortcut: "book", label: tx("New notebook"), run: () => prompt("") }]);
    }},
  ];
}

function manageItems(anchor, folder) {
  return [
    ...createItems(anchor, folder),
    ...org.bookItems(folder),
    { label: IMPORT_TEXT.command, icon: icon("folder"), run: () => openImport(S.folders, folder, () => syncExternal(true)) },
    { sep: true },
    { label: tx("Rename…"), icon: icon("edit"), run: () => renameNotebook(anchor, folder) },
    bookItem(folder),
    { label: PALETTE_TEXT.ctxMoveTo, icon: icon("folder", 15), run: () => openMovePicker({ folder }) },
    { label: tx("Delete notebook…"), icon: icon("trash"), run: () => showMenu(anchor, [
      { head: folderLabel(folder) },
      { head: tx("Move this notebook and all contents to Trash?") },
      { label: tx("Cancel"), run: () => {} },
      { label: tx("Move to Trash"), icon: icon("trash"), run: () => changeFolder(folder, null) },
    ]) },
    { sep: true },
  ];
}

function wireNotebookDrag() {
  let drag, over;
  editorDrop(editor, () => drag, () => S.current != null && !byId(S.current)?.trashed);
  function highlight(row, edge) {
    if (over) delete over.dataset.edge;
    over?.classList.remove("drop-target");
    over = row;
    if (edge) row.dataset.edge = edge; else over?.classList.add("drop-target");
  }
  document.addEventListener("dragstart", e => {
    const row = e.target.closest('#nav [draggable="true"], #rows [draggable="true"]');
    if (!row) return;
    drag = row.dataset.nav ? { folder: row.dataset.nav.slice(3) } : { id: Number(row.dataset.id) };
    transfer(e.dataTransfer, drag, byId(drag.id));
  });
  document.addEventListener("dragend", () => { drag = null; highlight(null); });
  $("nav").addEventListener("dragover", e => {
    if (!drag) return;
    const row = e.target.closest('[data-nav^="nb:"]');
    if (!row || (drag.folder && within(row.dataset.nav.slice(3), drag.folder))) return highlight(null);
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    highlight(row, org.edge(drag.folder, row, e.clientY));
  });
  $("nav").addEventListener("dragleave", e => {
    if (!over?.contains(e.relatedTarget)) highlight(null);
  });
  $("nav").addEventListener("drop", e => {
    const target = e.target.closest('[data-nav^="nb:"]');
    if (!drag || !target) return;
    e.preventDefault();
    const parent = target.dataset.nav.slice(3);
    if (drag.folder && within(parent, drag.folder)) return;
    const edge = org.edge(drag.folder, target, e.clientY);
    if (edge) org.reorder(drag.folder, parent, edge);
    else if (drag.folder) changeFolder(drag.folder, joinFolder(parent, leaf(drag.folder)));
    else moveTo(parent, drag.id);
    highlight(null);
    drag = null;
  });
}

function navRow({ key, label, glyph, count, unread, indent = 0, branch = false }) {
  const c = settings.get();
  const book = key.startsWith("nb:");
  const pill = key.startsWith("tag:") && c.tagDisplay === "pill";
  const toggle = branch ? `<span class="tree-fold" aria-expanded="${!S.fold[key]}">${icon("chevronDown", 14)}</span>` : "";
  const mark = pill || (book && !c.showIcons) ? "" : `<span class="glyph">${glyph}</span>`;
  const name = pill ? `<span class="pill" style="--hue:${tagCss(label)}">${esc(label)}</span>` : esc(label);
  return `<button class="nav-row" draggable="${book}" data-nav="${esc(key)}" aria-current="${(S.view || S.nav) === key}" style="--depth:${indent}">
    ${toggle}${mark}<span class="label">${name}</span>${unread ? dot() : ""}${c.showCounts ? `<span class="count">${count}</span>` : ""}</button>`;
}

function secHead(id, label) {
  const open = !S.fold[id];
  const search = id === "nb" ? tx("Search notebooks") : tx("Search tags");
  const fold = id === "nb" ? (open ? tx("Collapse notebooks") : tx("Expand notebooks")) : (open ? tx("Collapse tags") : tx("Expand tags"));
  return `<div class="section sec-head"><span class="sec-name">${label}</span><span class="sec-tools">
    <button class="sec-btn" data-sec-search="${id}" aria-label="${search}" aria-haspopup="dialog">${icon("search", 16)}</button>
    <button class="sec-btn" id="add-${id}" aria-label="${id === "nb" ? tx("Add notebook") : tx("Tag current note")}" ${id === "tag" && !S.notes.some(n => n.id === S.current && !n.trashed) ? "disabled" : ""}>${icon("plus", 16)}</button>
    <button class="sec-btn" data-sec-fold="${id}" aria-label="${fold}" aria-expanded="${open}">${icon("chevronDown", 16)}</button></span></div>`;
}

// Plugin panels live below the nav so typing in a nav search never reloads their frames.
function renderPluginSections() {
  const host = $("nav-plugins");
  const html = sectionsHtml();
  if (host.dataset.sig === html) return;
  host.dataset.sig = html; host.innerHTML = html; host.hidden = !html;
}

function notebookTree() {
  const counts = new Map();
  for (const n of S.notes) {
    if (n.trashed) continue;
    for (let f = n.folder; f; f = parentOf(f)) counts.set(f, (counts.get(f) || 0) + 1);
  }
  const parents = new Set(S.folders.map(parentOf));
  return S.folders.filter(org.includesFolder).map(folder => ({
    folder, name: leaf(folder), indent: folder.split("/").length - (org.workspace || ".").split("/").length,
    count: counts.get(folder) || 0, branch: parents.has(folder),
  }));
}

function hiddenByFold(folder) {
  for (let f = parentOf(folder); f && org.includesFolder(f); f = parentOf(f)) if (S.fold["nb:" + f]) return true;
  return false;
}


function vaultTags() {
  const counts = new Map();
  for (const n of S.notes) {
    if (!inNav(n, "all")) continue;
    for (const t of n.tags) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ tag, count, hue: tagHue(tag) }));
}
function renderNav() {
  const c = settings.get();
  $("nav").dataset.density = c.sidebarDensity;
  const live = S.notes.filter(n => inNav(n, "all"));
  const trash = S.notes.filter(n => inNav(n, "trash")).length;
  let h = navRow({ key: "home", label: tx("Home"), glyph: icon("home"), count: "" });
  h += navRow({ key: "all", label: tx("All Notes"), glyph: icon("notes"), count: live.length });
  h += navRow({ key: "tasks", label: tx("Tasks"), glyph: icon("tasks"), count: "" });
  if (c.showTemplates) h += navRow({ key: "templates", label: tx("Templates"), glyph: icon("template"), count: "" });
  if (c.showPinned) h += navRow({ key: "pinned", label: tx("Pinned"), glyph: icon("pin"), count: live.filter((n) => n.pinned).length });

  const saved = smart.rows();
  if (saved.length) {
    h += `<div class="section sec-head"><span class="sec-name">${SMART.title}</span><span class="sec-tools"><button class="sec-btn" id="add-smart" aria-label="${SMART.create}">${icon("plus", 16)}</button></span></div>`;
    for (const row of saved) h += navRow(row);
  }

  if (c.showNotebooks) {
    h += secHead("nb", tx("Notebooks"));
    if (!S.fold.nb) {
      const unread = unreadFolders(live);
      for (const { folder, name, count, branch, indent } of notebookTree()) {
        if (hiddenByFold(folder)) continue;
        h += navRow({ key: "nb:" + folder, unread: unread.has(folder), label: name, glyph: nbIcon(folder), count, branch, indent });
      }
    }
  }

  if (c.showStatus) {
    h += `<div class="section">${tx("Status")}</div>`;
    for (let s = 1; s <= 4; s++) {
      h += navRow({ key: "st:" + s, label: STATUS_NAMES[s], glyph: statusMark(s, 16), count: live.filter((n) => n.status === s).length });
    }
  }

  if (c.showTags) {
    h += secHead("tag", tx("Tags"));
    if (!S.fold.tag) {
      for (const { tag, count, hue } of vaultTags()) {
        h += navRow({ key: "tag:" + tag, label: tag, glyph: `<span class="dot" style="--hue:${tagCss(tag)}"></span>`, count });
      }
    }
  }
  if (c.showTrash) h += `<div class="section nav-gap"></div>` + navRow({ key: "trash", label: tx("Trash"), glyph: icon("trash"), count: trash });
  $("nav").innerHTML = h;
  org.chip();
}

// ── Note list ─────────────────────────────────────────────
function listTitle() {
  const n = S.nav;
  if (n.startsWith("nb:")) return n.split("/").pop().replace(/^nb:/, "");
  if (n.startsWith("st:")) return STATUS_NAMES[Number(n.slice(3))];
  if (n.startsWith("tag:")) return "#" + n.slice(4);
  if (n.startsWith("smart:")) return smart.name(n.slice(6));
  return { all: tx("All Notes"), pinned: tx("Pinned"), trash: tx("Trash") }[n] ?? tx("Notes");
}

function noteRow(n, preview = false) {
  const hit = !preview && S.matches?.get(n.id);
  const excerpt = hit?.excerpt ?? n.excerpt;
  const c = settings.get();
  const time = c.sortBy === "created" ? n.created : n.modified;
  const stamp = c.rowTime === "absolute" ? new Date(time).toLocaleDateString(locale()) : relTime(time);
  const tasks = c.rowTasks && n.tasksTotal
    ? `<span class="row-tasks">${icon("tasks", 14)}<span class="bar"><i style="width:${Math.round(n.tasksDone / n.tasksTotal * 100)}%"></i></span><span>${n.tasksDone} / ${n.tasksTotal}</span></span>` : "";
  const tags = c.rowTags ? n.tags.slice(0, 3).map(t => `<span class="pill" style="--hue:${tagCss(t)}">${esc(t)}</span>`).join("") + (n.tags.length > 3 ? `<span class="row-more">+${n.tags.length - 3}</span>` : "") : "";
  const info = (c.rowTime === "hidden" ? "" : `<span class="row-time">${stamp}</span>`) + tasks + tags;
  const status = c.rowStatus && n.status ? `<span class="status" aria-label="${STATUS_NAMES[n.status]}">${statusMark(n.status, 16)}</span>` : "";
  return `<button class="row" data-density="${c.listDensity}" style="--title-lines:${c.titleLines};--excerpt-lines:${c.excerptLines}" ${preview ? "inert" : `data-id="${n.id}" draggable="${!n.trashed}" aria-selected="${n.id === S.current}"`}>
    ${c.rowPath ? `<div class="row-top">${nbIcon(n.folder, 14, n.folder ? "notebook" : "notes")}<span>${esc(folderLabel(n.folder))}</span></div>` : ""}
    <div class="row-title">${agentWriter.rowMark(n.id) || (n.unread && !n.trashed ? dot() : "")}${n.pinned ? `<span class="pin">${icon("pin", 14)}</span>` : ""}${status}<span class="t">${marked(n.title, hit?.title, esc)}</span>${preview || n.trashed ? "" : suggestions.rowMark(n.id)}</div>
    ${info ? `<div class="row-info">${info}</div>` : ""}
    ${c.rowExcerpt && excerpt ? `<div class="row-excerpt">${marked(excerpt, hit?.body, esc)}</div>` : ""}</button>`;
}

function sortMenu() {
  const choices = (key, options) => options.map(([value, label]) => ({
    label: tx(label), checked: settings.get()[key] === value, run: () => settings.set({ [key]: value }),
  }));
  showMenu($("sort-chip"), [...choices("sortBy", sorts), { sep: true }, ...choices("sortDirection", directions)]);
}

function renderList() {
  updateConflicts();
  const c = settings.get();
  $("sort-chip").textContent = `${tx(sorts.find(([key]) => key === c.sortBy)[1])} ${c.sortDirection === "asc" ? "↑" : "↓"}`;

  $("list-title").textContent = listTitle();
  $("smart-save").hidden = !S.query.trim();
  const rows = visible();
  const box = $("rows");
  $("sort-chip").disabled = !!S.matches;
  if (S.matches) $("sort-chip").textContent = SEARCH_TEXT.relevance;
  renderResults(box, rows, noteRow, S.matches ? SEARCH_TEXT.empty : S.nav === "trash" ? tx("Trash is empty") : tx("No notes here"));
}

function renderChrome() {
  const m = S.current != null ? byId(S.current) : null;
  updateConflicts();
  if ($("add-tag")) $("add-tag").disabled = !m || m.trashed;
  $("btn-pin").classList.toggle("on", !!m?.pinned);
  $("btn-pin").innerHTML = icon("pin");
  $("btn-pin").disabled = !m || m.trashed;
  if ($("btn-dictate")) {
    $("btn-dictate").disabled = !m || m.trashed;
    $("btn-dictate").title = tx("Dictate");
    $("btn-dictate").setAttribute("aria-label", tx("Dictate"));
  }
  $("btn-tags").innerHTML = icon("hash");
  $("btn-tags").disabled = !m || m.trashed;
  $("btn-tags").setAttribute("aria-haspopup", "menu");
  $("btn-pin")?.setAttribute("aria-pressed", String(!!m?.pinned));
  $("btn-more").innerHTML = icon("more");
  $("btn-back").disabled = S.hpos <= 0;
  $("btn-forward").disabled = S.hpos >= S.history.length - 1;
}

function renderMeta(m) {
  const tags = m.tags.map((t) => `<span class="pill" data-tag="${esc(t)}" style="--hue:${tagCss(t)}">${esc(t)}<span class="x" data-untag="${esc(t)}">${icon("close", 10)}</span></span>`).join("");
  org.hideTags();
  $("meta").hidden = !settings.get().showMeta;
  $("meta").innerHTML = `
    <button class="meta-btn" id="folder-btn">${nbIcon(m.folder, 16)}<span>${esc(folderLabel(m.folder))}</span>${icon("chevronDown", 12)}</button>
    <button class="meta-btn ${m.status ? "" : "none"}" id="status-btn">${m.status ? statusMark(m.status, 14) : ""}<span>${STATUS_NAMES[m.status]}</span>${icon("chevronDown", 12)}</button>
    ${tags}
    <label class="tag-add" id="tag-add"><input id="tag-input" aria-label="${tx("Add tag")}" placeholder="${tx("Add tag")}" spellcheck="false" autocomplete="off"></label>`;
  if (properties) { $("meta").append(properties.el); properties.show(m); }
}

// ── Popover menu ──────────────────────────────────────────
let menuOff = null;
let menuClosed = null;
let menuAnchor = null;
function closeMenu() {
  org.hideTags();
  document.getElementById("menu")?.remove();
  menuOff?.();
  menuOff = null;
  const c = menuClosed; menuClosed = null; c?.();
  const a = menuAnchor; menuAnchor = null;
  if (a?.isConnected && !document.activeElement?.closest?.("input, .cm-editor")) a.focus?.({ preventScroll: true });
  if (a && navKeys.zone === "menu" && settings.get().vimNavigation) zoneFocus(settingsOpen() ? "prefs" : "list");
}

/** items: { label, icon?, checked?, run } | { sep: true } | { input: placeholder, onSubmit(value) } */
let menuToggle = null;   // the trigger whose own click just closed its menu: that same click must not reopen it
function showMenu(anchor, items, opts = {}) {
  if (menuToggle && menuToggle.anchor === anchor && performance.now() - menuToggle.at < 450) { menuToggle = null; return; }
  closeMenu();
  menuAnchor = anchor;
  const m = document.createElement("div");
  m.className = "menu";
  m.id = "menu";
  m.setAttribute("role", "menu");
  m.innerHTML = items.map((it, i) => it.sep ? `<div class="menu-sep"></div>`
    : it.head ? `<div class="menu-head">${esc(it.head)}</div>`
    : it.input ? `<div class="menu-input"><input data-i="${i}" aria-label="${esc(it.input)}" placeholder="${esc(it.input)}" spellcheck="false" autocomplete="off"></div>`
    : `<button role="menuitem" class="menu-item${it.checked ? " checked" : ""}" data-i="${i}" style="padding-left:${10 + (it.indent || 0) * 14}px${it.font ? `;font-family:${it.font.replace(/"/g, "&quot;")}` : ""}"><span class="m-icon">${it.icon || ""}</span><span class="m-label">${esc(it.label)}</span>${it.shortcut ? `<span class="m-keys">${keysHtml(actionKeys(it.shortcut))}</span>` : ""}${it.checked ? `<span class="m-check">${icon("check", 14)}</span>` : ""}</button>`).join("");
  if (opts.width) m.style.minWidth = opts.width + "px";
  document.body.appendChild(m);
  reveal(m.querySelector(".checked"), "center");
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(12, Math.min(opts.align === "right" ? r.right - m.offsetWidth : r.left, innerWidth - m.offsetWidth - 12)) + "px";
  m.style.top = (r.bottom + 4 + m.offsetHeight > innerHeight - 12 ? Math.max(12, r.top - 4 - m.offsetHeight) : r.bottom + 4) + "px";
  m.addEventListener("click", (e) => { const b = e.target.closest(".menu-item"); if (b) { const it = items[b.dataset.i]; closeMenu(); it.run(); } });
  m.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const els = [...m.querySelectorAll(".menu-item, .menu-input input")];
      const i = els.indexOf(document.activeElement);
      els[(i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length]?.focus();
      e.preventDefault(); e.stopPropagation();
    }
    if (e.key === "Escape") { closeMenu(); e.stopPropagation(); }
    if (!e.isComposing && e.key === "Enter" && e.target.matches("input")) { const v = e.target.value.trim(); const it = items[e.target.dataset.i]; if (v) { closeMenu(); it.onSubmit(v); } }
  });
  const outside = (e) => {
    if (m.contains(e.target) || e.target.closest(".tag-options")) return;
    if (anchor.contains(e.target)) menuToggle = { anchor, at: performance.now() };
    closeMenu();
  };
  const armed = setTimeout(() => document.addEventListener("mousedown", outside, true));
  menuOff = () => { clearTimeout(armed); document.removeEventListener("mousedown", outside, true); };
  (m.querySelector("input") || m.querySelector(".checked") || m.querySelector(".menu-item"))?.focus({ preventScroll: true });
}

/** Popover with the color swatches; `kind` is "nb" (notebook icon) or "tag". Picking one stores it, "Default" clears it. */
function openColorPicker(anchor, kind, key) {
  closeMenu();
  const cur = kind === "nb" ? notebookColorId(key) : tagColorId(key);
  const m = document.createElement("div");
  m.className = "menu color-picker";
  m.id = "menu";
  m.innerHTML = `<div class="menu-head">${esc(tx("Color"))}</div><div class="cp-grid">${COLORS.map((c) => `<button class="cp-btn" data-id="${c.id}" aria-label="${esc(tx(c.name))}" title="${esc(tx(c.name))}" aria-pressed="${cur === c.id}" style="--c:${c.css}"><span></span></button>`).join("")}</div>`
    + `<div class="menu-sep"></div><button class="menu-item cp-reset" data-id=""><span class="m-icon">${icon("restore", 17)}</span><span class="m-label">${tx("Default color")}</span></button>`;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(12, Math.min(r.left, innerWidth - m.offsetWidth - 12)) + "px";
  m.style.top = Math.max(12, Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 12)) + "px";
  m.addEventListener("click", (e) => {
    const b = e.target.closest("[data-id]");
    if (!b) return;
    if (kind === "nb") setNotebookColor(key, b.dataset.id || null); else setTagColor(key, b.dataset.id || null);
    closeMenu();
    renderNav(); renderList();
    const cm = byId(S.current);
    if (cm) renderMeta(cm);
  });
}

/** Popover with all notebook icons, grouped. Picking one stores it for the notebook. */
function openIconPicker(anchor, folder) {
  closeMenu();
  const cur = notebookIcon(folder);
  const m = document.createElement("div");
  m.className = "menu icon-picker";
  m.id = "menu";
  m.innerHTML = GLYPH_GROUPS.map((g) => `<div class="menu-head">${esc(tx(g))}</div><div class="ip-grid">${GLYPHS.filter((x) => x.group === g).map((x) => `<button class="ip-btn" data-id="${x.id}" aria-pressed="${x.id === cur}" aria-label="${x.id.slice(3)}">${icon(x.id, 22)}</button>`).join("")}</div>`).join("")
    + `<div class="menu-sep"></div><button class="menu-item ip-reset" data-id=""><span class="m-icon">${icon("notebook", 17)}</span><span class="m-label">${tx("Default icon")}</span></button>`;
  document.body.appendChild(m);
  reveal(m.querySelector('[aria-pressed="true"]'), "center");
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(12, Math.min(r.left, innerWidth - m.offsetWidth - 12)) + "px";
  m.style.top = Math.max(12, Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 12)) + "px";
  m.addEventListener("click", (e) => {
    const b = e.target.closest("[data-id]");
    if (!b) return;
    setNotebookIcon(folder, b.dataset.id || null);
    closeMenu();
    renderNav(); renderList();
    const cm = byId(S.current);
    if (cm) renderMeta(cm);
  });
  const outside = (e) => { if (!m.contains(e.target) && !e.target.closest(".tag-options")) closeMenu(); };
  const armed = setTimeout(() => document.addEventListener("mousedown", outside, true));
  menuOff = () => { clearTimeout(armed); document.removeEventListener("mousedown", outside, true); };
}

async function moveTo(folder, noteId = S.current) {
  const m = byId(noteId);
  if (!m) return;
  await flush();
  const from = m.linkId;
  try { const moved = await api.moveNote(m.id, folder); upsert(moved); shareKeys.moved(await api.vaultPath(), from, moved.linkId); } catch (e) { setState(String(e)); toast(tx("Could not move the note"), { kind: "error" }); return; }
  await refreshAll();
  if (S.current === m.id) renderMeta(byId(m.id));
  toast(tx("Moved to {where}", { where: folder ? folder.split("/").pop() : tx("All Notes") }), { icon: "folder" });
}

async function setNoteStatus(noteId, status) {
  const m = byId(noteId);
  if (!m) return;
  upsert(await api.setStatus(m.id, status));
  if (S.current === m.id) renderMeta(byId(m.id));
  renderNav();
  renderList();
}

async function addTagToNote(noteId, tag) {
  const m = byId(noteId);
  if (!m || m.trashed) return;
  const clean = tag.replace(/^#/, "").trim();
  if (!clean) return;
  try { upsert(await api.setTags(m.id, [...new Set([...m.tags, clean])])); } catch { setState(tx("Tags not saved")); return; }
  if (S.current === m.id) renderMeta(byId(m.id));
  renderNav();
  renderList();
}

const applyFilter = q => search(S, q, renderList);

function addTagToFilter(tag) {
  const input = $("filter");
  const token = "#" + tag;
  const cur = input.value.trim();
  const parts = cur ? cur.split(/\s+/) : [];
  if (!parts.some((p) => p.toLowerCase() === token.toLowerCase())) {
    parts.push(token);
    input.value = parts.join(" ");
  }
  applyFilter(input.value);
}

function folderMenu(anchor) {
  const m = byId(S.current);
  const items = [{ label: PALETTE_TEXT.rootNotebook, icon: icon("notes", 15), checked: m.folder === "", run: () => moveTo("") }];
  for (const nb of notebookTree()) {
    items.push({ label: nb.name, indent: nb.indent, icon: nbIcon(nb.folder, 15), checked: m.folder === nb.folder, run: () => moveTo(nb.folder) });
  }
  items.push({ sep: true }, { input: tx("New notebook…"), onSubmit: (v) => moveTo(v) });
  showMenu(anchor, items);
}

function statusMenu(anchor, m = byId(S.current)) {
  showMenu(anchor, STATUS_NAMES.map((label, s) => ({
    label, icon: s ? statusMark(s, 15) : "", checked: m.status === s,
    run: () => setNoteStatus(m.id, s),
  })));
}

// ── Templates ─────────────────────────────────────────────
function templateContext() {
  return { S, editor, flush, newNote, openNote, setMode, closeSettings, refreshAll, rememberFolds, pickNav,
    title: () => $("title").value, trashed: () => byId(S.current)?.trashed, error: setState };
}

function openTemplates({ fresh = false } = {}) {
  if (!fresh && (S.current == null || byId(S.current)?.trashed)) return;
  closePalette({ immediate: true });
  return templates.choose(templateContext(), fresh).catch(e => setState(String(e)));
}

function renderBacklinks(note) {
  $("backlinks").innerHTML = backlinks(note, esc, icon);
}

function showEmpty(on) {
  $("empty").hidden = !on;
  $("scroller").hidden = on;
  $("modes").style.visibility = on ? "hidden" : "";
}

async function refreshAll() {
  [S.notes, S.folders] = await Promise.all([api.list(""), api.folders()]);
  await org.load(S.folders);
  S.folders.sort(compareFolders);
  S.titles = S.notes.filter((n) => !n.trashed).map((n) => n.title).sort((a, b) => a.localeCompare(b));
  S.titleLower = new Set(S.titles.map((t) => t.toLowerCase()));
  if (S.query.trim()) {
    await applyFilter(S.query);
  } else {
    S.matches = null;
    renderList();
  }
  renderNav();
  renderChrome();
  tabs.reconcile();
  suggestions.sync();
  if (S.mode !== "source") preview?.refreshEmbeds();   // another note may have changed
  calendar?.refresh();
  home?.refresh();
  tasks?.refresh();
  smart.refresh();
}

// ── Open / save ───────────────────────────────────────────
let editor;
let preview;
let extHost;
let tabs;
const previewNow = () => preview.set(editor.getDoc(), true);

// Only web and mail links leave the app.
function revealNote(id) {
  if (settingsOpen()) closeSettings();
  S.query = ""; $("filter").value = ""; S.matches = null;
  S.nav = byId(id)?.trashed ? "trash" : "all";
  renderNav();
  return openNote(id);
}
const openSafeUrl = (u) => u.startsWith("nib:") ? routeLink(u, S, revealNote, setState) : (/^(https?:\/\/|mailto:)/i.test(String(u).trim()) ? api.openUrl(String(u).trim()) : setState(tx("Link not opened")));

let openSeq = 0;
const unsaved = () => S.dirty && S.current != null;
const scrollNow = () => ({ top: $("scroller").scrollTop, editor: editor.view.scrollDOM.scrollTop });
// `tab`: show it in that tab, `newTab`: in one of its own, `split`: on the right beside the current one,
// `point`: where the user clicked in the second pane. A note that is open already is shown where it is.
async function openNote(id, { push = true, fragment = "", tab = null, newTab = false, split = false, point = null } = {}) {
  const seq = ++openSeq;
  if (hover && !(await hover.release(id))) return;   // a card editing this note saves first
  let o;
  for (;;) {
    await flush();
    if (seq !== openSeq) return;
    if (unsaved()) {
      if (S.saveFailed || S.readOnly) return setState("Save failed. Staying on this note so nothing is lost");
      continue;
    }
    o = await api.read(id, true);
    if (seq !== openSeq) return; // a newer open won
    if (!unsaved()) break; // keys typed while reading belong to the note on screen: save them, then read again
  }
  // Nothing is awaited from here on, so no key can fall between the two notes.
  const out = tabs.model.active;
  if (out && out.id != null && out.id === S.current) {
    out.history = S.history; out.fragments = S.fragments; out.hpos = S.hpos;
    out.state = editor.snapshot(); out.scroll = scrollNow();
  }
  const swapped = tab != null && tab === tabs.model.peer;
  const { tab: t, switched } = tabs.model.enter(id, { tab, fresh: newTab, split });
  if (switched) { S.history = t.history; S.fragments = t.fragments; S.hpos = t.hpos; }
  t.key = [o.meta.folder, o.meta.title];
  t.trashed = !!o.meta.trashed;
  if (push) closeViews();
  S.current = id;
  S.base = o.body;
  S.dirty = false;
  $("title").value = o.meta.title;
  const unread = byId(id)?.unread;
  upsert(o.meta);
  if (unread) renderNav();
  const back = switched ? t.state : null;
  const at = switched && !fragment ? t.scroll : null;
  t.state = null;
  if (back) editor.restore(back, o.body); else editor.setDoc(o.body);
  suggestions.sync();
  setFoldKey(editor.view, byId(id)?.linkId);
  checkDictation();
  telescope.onNoteOpened(id);
  if (!swapped) { const c = $("column"); c.classList.remove("swap"); void c.offsetWidth; c.classList.add("swap"); }
  if (S.mode !== "source") previewNow();
  renderMeta(o.meta);
  renderBacklinks(o);
  showEmpty(false);
  if (push && !(switched && !fragment && S.history[S.hpos] === id)) {
    S.history = S.history.slice(0, S.hpos + 1);
    S.fragments.length = S.history.length;
    if (S.history.at(-1) !== id || S.fragments.at(-1) !== fragment) {
      S.history.push(id);
      S.fragments.push(fragment);
    }
    S.hpos = S.history.length - 1;
  }
  renderList();
  renderChrome();
  tabs.render();
  plg.emit("note-opened", { id });
  reveal(document.querySelector(`.row[data-id="${id}"]`));
  const place = () => { $("scroller").scrollTop = at?.top || 0; if (at) editor.view.scrollDOM.scrollTop = at.editor; };
  place();
  const caret = editor.view.state.selection; // once more after layout, unless someone has jumped elsewhere by then
  if (at) requestAnimationFrame(() => {
    if (S.current !== id || editor.view.state.selection !== caret) return;
    place();
    if (!point || S.mode === "preview") return;
    editor.focus();
    const pos = editor.view.posAtCoords(point);
    if (pos != null) editor.view.dispatch({ selection: { anchor: pos } });
  });
  else if (point && S.mode !== "preview") editor.focus();
  jump(editor, S, setMode, fragment, preview.settled);
  extHost?.refresh();
}

// The file changed outside the editor while there is unsaved text: keep the typed text as its own note,
// then show what is on disk. Text typed while this runs is copied too. Never navigates from inside the
// save chain (that would wait on itself), so leaving a removed note is deferred.
async function recoverConflict(id) {
  clearTimeout(S.timer);
  await api.rescan(null);
  await refreshAll();
  if (await mergeIn(id)) return;
  const cur = byId(id);
  const title = `${(cur?.title || "Untitled").slice(0, 90)} (conflict)`;
  const copy = await api.create(cur?.folder || "", title);
  await api.rescan(null); // later saves are checked against the disk version
  await refreshAll();
  const m = byId(id);
  const o = m && !m.trashed ? await api.read(id) : null;
  for (let i = 0; i < 4; i++) {
    const text = editor.getDoc();
    await api.write(copy, text); // always the newest text
    await rememberBase(byId(copy), S.base, text);
    if (S.current !== id) return; // the user moved on; their text is in the copy
    if (editor.getDoc() !== text) continue; // typed during the write: copy again
    S.dirty = false;
    if (!o) {
      setTimeout(() => showFirstOrEmpty(), 0);
      setState("This note was removed elsewhere. Your text is in a “(conflict)” note");
      return;
    }
    S.base = o.body;
    S.patching = true; editor.patchDoc(o.body, id); S.patching = false;
    if (S.mode !== "source") previewNow();
    renderMeta(o.meta); renderBacklinks(o);
    setState("Changed elsewhere. Your text is saved as a “(conflict)” note");
    return;
  }
  S.dirty = true;
  setState("Changed elsewhere. Your earlier text is in a “(conflict)” note");
}

/** Typed text and the outside change touch different places: keep both in the note. False: they do not fit together. */
async function mergeIn(id) {
  for (let i = 0; i < 4; i++) {
    const m = byId(id);
    if (!m || m.trashed || S.current !== id || S.readOnly) return false;
    const o = await api.read(id);
    if (S.current !== id) return false;
    const mine = editor.getDoc();
    const text = mergeBodies(S.base, mine, o.body);
    if (text == null) return false;
    try {
      upsert(await api.write(id, text, o.body));
    } catch (e) {
      if (!/conflict/i.test(String(e))) throw e;
      await api.rescan(null); // it changed once more
      continue;
    }
    if (S.current !== id) return true;
    // typed during the write: the next round merges from the text those keys went into
    if (editor.getDoc() !== mine) { S.base = mine; S.dirty = true; continue; }
    S.dirty = false;
    S.base = text;
    S.patching = true; editor.patchDoc(text, id); S.patching = false;
    if (S.mode !== "source") previewNow();
    renderMeta(o.meta); renderBacklinks(o);
    setState("Changed elsewhere. Both changes are kept");
    return true;
  }
  return false;
}

function flush() {
  clearTimeout(S.timer);
  S.saving = S.saving.then(async () => {
    if (!S.dirty || S.current == null || S.readOnly) return;
    const id = S.current;
    const body = editor.getDoc();
    S.dirty = false;
    S.saveFailed = false;
    try {
      upsert(await api.write(id, body, S.base));
      if (S.current === id) S.base = body;
      setState("Saved");
      touchPending();
      smart.refresh();
      renderList();
      plg.emit("note-saved", { id });
    } catch (e) {
      console.error(e);
      if (S.readOnly) return;   // the vault moved to another tab, which keeps this text (web/web/backend.js)
      if (/conflict/i.test(String(e)) && S.current === id) {
        try { await recoverConflict(id); return; } catch (x) { console.error(x); }
      }
      S.dirty = true;
      S.saveFailed = true;
      setState("Save failed");
    }
  });
  return S.saving;
}

function onEdit() {
  telescope.onDocChanged();
  extHost?.bodyChanged();
  if (S.patching) return;
  if (S.mode !== "source") preview.set(editor.getDoc()); // also in preview: extensions edit the note from there
  S.dirty = true;
  setState("Editing");
  clearTimeout(S.timer);
  S.timer = setTimeout(flush, 700);
}

/** Opens the note at position `at` of the list (clamped), the first one by default. */
async function showFirstOrEmpty(at = 0) {
  const left = tabs.leaveGone(); // its own tab closes; a neighbouring tab takes over
  if (left) return left;
  const list = visible();
  const first = list[Math.max(0, Math.min(at, list.length - 1))];
  if (first) await openNote(first.id, { push: false });
  else { S.current = null; tabs.model.empty(); showEmpty(true); renderList(); renderChrome(); tabs.render(); suggestions.sync(); }
}

async function go(delta) {
  closeViews();
  let p = S.hpos + delta;
  const ok = (i) => { const n = byId(S.history[i]); return n && !n.trashed && !tabs.model.elsewhere(n.id); };
  while (p >= 0 && p < S.history.length && !ok(p)) p += delta; // skip notes that are gone
  if (p < 0 || p >= S.history.length) return;
  const prev = S.hpos; S.hpos = p;
  await openNote(S.history[p], { push: false, fragment: S.fragments[p] }).catch(() => setState("Note unavailable"));
  if (S.current !== S.history[p] && S.hpos === p) S.hpos = prev;
}

async function pickNav(key) {
  closeViews();
  closeVaultSearch();
  await flush();
  S.nav = key;
  renderNav();
  renderList();
  const keep = S.current != null && visible().some((n) => n.id === S.current);
  if (!keep) await showFirstOrEmpty();
}

async function newNote() {
  await flush();
  const folder = S.nav.startsWith("nb:") ? S.nav.slice(3) : org.workspace;
  const id = await api.create(folder, null);
  if (!S.nav.startsWith("nb:")) S.nav = "all";
  S.query = "";
  $("filter").value = "";
  await refreshAll();
  await openNote(id);
  $("title").focus();
  $("title").select();
}

async function commitTitle() {
  const m = S.current != null ? byId(S.current) : null;
  if (!m) return;
  const v = $("title").value.trim();
  if (v === m.title) return;
  if (!v) { $("title").value = m.title; return; }
  await flush();
  const from = m.linkId;
  try {
    const renamed = await api.rename(m.id, v);
    upsert(renamed);
    shareKeys.moved(await api.vaultPath(), from, renamed.linkId);
  } catch {
    $("title").value = m.title;
    setState("Name unavailable");
  }
  await refreshAll();
  if (S.current !== m.id) return;
  const o = await api.read(m.id);
  if (S.current !== m.id) return;
  $("title").value = o.meta.title;
  renderMeta(o.meta);
  renderBacklinks(o);
}

// ── Share as web page ─────────────────────────────────────
function openAccountPage() {
  if (settingsOpen()) setCat("sync");
  else { PREF.cat = "sync"; openSettings(); }
}
async function shareNote(id) {
  await flush();
  if (S.dirty) return;
  const o = await api.read(id);
  await openShare({ note: { id: o.meta.linkId, title: o.meta.title, body: o.body }, vault: await api.vaultPath(), openAccount: openAccountPage, exists: noteExists(S) });
}
const shareItem = (m) => m && !m.trashed && { id: "share-web", title: SHARE.menu, label: SHARE.menu, icon: icon("globe", 15), run: () => shareNote(m.id) };

async function toggleTrash(noteId = S.current) {
  const m = noteId != null ? byId(noteId) : null;
  if (!m) return;
  await flush();
  const wasTrashed = m.trashed;
  const here = m.id === S.current;
  const at = visible().findIndex((n) => n.id === m.id);   // the neighbour takes its place, the list does not jump to the top
  if (m.trashed) await api.restore(m.id); else { await api.trash(m.id); lastTrash = m.id; lastTrashTabbed = !!tabs.model.find(m.id) && tabs.model.list.length > 1; await offerCleanup(m.id); }
  await refreshAll();
  if (here) await showFirstOrEmpty(at);
  if (wasTrashed) toast(tx("Note restored"), { icon: "restore" });
  else toast(tx("Moved to Trash"), { icon: "trash", action: { label: tx("Undo"), run: undoTrash } });
}

async function togglePin() {
  const m = S.current != null ? byId(S.current) : null;
  if (!m || m.trashed) return;
  upsert(await api.setPinned(m.id, !m.pinned));
  renderNav(); renderList(); renderChrome();
  toast(m.pinned ? tx("Pinned") : tx("Unpinned"), { icon: "pin" });
}

let properties = null, hover = null;
const loadNote = createNoteLoader(S, () => editor.getDoc());
const hasWiki = (t) => { const r = parseRef(t, noteExists(S)); return !r.name || noteExists(S)(r.name); };
// what the note's own preview may do with the note (preview-interact.js); writes go through the editor: undo, autosave
const openRow = () => (S.current == null ? null : byId(S.current));
const previewActions = {
  canEdit: () => !!openRow() && !openRow().trashed && !S.readOnly,
  source: () => editor.getDoc(),
  change: (change) => editor.change(change),
  undo: () => editor.undo(),
  redo: () => editor.redo(),
  previewOnly: () => S.mode === "preview" && !document.querySelector("dialog[open]") && $("palette").hidden,
  canJump: () => S.mode !== "source" && !!openRow(),
  jump(line) {
    if (S.mode === "preview") setMode("source");
    const view = editor.view, at = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line))).from;
    view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
    view.focus();
  },
  noteKey: () => [openRow()?.folder, openRow()?.title].filter(Boolean).join("/"),
  noteTitle: () => openRow()?.title ?? "",
  progress: () => settings.get().previewProgress,
};

// what previews need to resolve links and fill embeds
const openNoteRef = () => (S.current != null && byId(S.current) ? { id: S.current, title: byId(S.current).title } : null);
const previewRefs = { loadNote, exists: noteExists(S), hasNote: hasWiki, current: openNoteRef };

async function openWiki(target, { newTab = false } = {}) {
  const ref = parseRef(target, noteExists(S));
  const fragment = ref.block ? "^" + ref.block : ref.heading;
  await flush();
  const id = await api.resolveLink(ref.name || byId(S.current).title, S.current);
  S.query = ""; $("filter").value = "";
  await refreshAll();
  const m = byId(id);
  S.nav = m?.trashed ? "trash" : "all";
  renderNav();
  await openNote(id, {fragment, newTab});
}

function setMode(m) {
  S.mode = m;
  telescope.onModeChanged();
  $("column").dataset.mode = m;
  tabs?.render();
  if (m !== "source") previewNow();
  else { preview?.find?.close(); editor.focus(); }
  for (const b of $("modes").children) b.setAttribute("aria-selected", String(b.dataset.mode === m));
  if (m !== "preview") editor.focus();
  else if (settings.get().vimNavigation) zoneFocus("edit");
}

async function pickVault() {
  await flush();
  const p = await api.pickVault();
  if (!p) return null;
  await afterVaultSwitch(p);
  return p;
}

/** The backend already switched; reset everything that belongs to the previous vault. */
function syncWindowTitle() {
  const name = String(PREF.vault || "").split(/[\\/]/).filter(Boolean).pop();
  const title = name ? `${name} – Nib` : "Nib";
  document.title = title;
  getCurrentWindow().setTitle(title).catch(() => {});
}

async function afterVaultSwitch(p) {
  hover?.reset();
  properties?.reset();
  closeViews();
  resetVaultSearch();
  lastTrash = null;
  S.nav = "all"; S.query = ""; $("filter").value = ""; S.current = null; S.history = []; S.fragments = []; S.hpos = -1;
  tabs.ui.leaveVault();
  PREF.vault = p;
  await refreshAgents();
  await refreshAll();
  await openTabs(await api.vaultPath());
  syncWindowTitle();
}

// Speech typed at the caret (web/js/dictation.js); only the focused editor, only a note that may be edited.
const dictate = () => toggleDictation({
  noteId: () => S.current,
  canType: () => { const m = byId(S.current); return !!m && !m.trashed && !S.readOnly && !extHost.active(); },
  showEditor: () => { if (S.mode === "preview") setMode("source"); },
  view: () => editor.view,
});

// Properties strip (web/js/properties) and hover cards (web/js/hover-card.js).
function initNoteCards() {
  const meta = () => (S.current != null ? byId(S.current) : null);
  properties = createProperties({
    meta, notes: () => S.notes, flush, openUrl: openSafeUrl, openNote: openWiki, readOnly: () => S.readOnly,
    saved: (m) => { upsert(m); renderList(); },
    reload: () => syncExternal(true),
  });
  hover = installHoverCards({
    preview: $("preview"), view: editor.view,
    host: {
      notes: () => S.notes, currentId: () => S.current, exists: noteExists(S), loadNote,
      find: (name) => S.notes.find((n) => !n.trashed && n.title.toLowerCase() === name.trim().toLowerCase()),
      searching: () => !!S.matches,
      vim: () => settings.get().vim,
      read: (id) => api.noteBody(id),
      readOnly: () => S.readOnly,
      save: async (id, base, body) => {
        upsert(await api.write(id, body, base));
        renderList();
        tabs.render();   // the side pane may show this note
        if (S.mode !== "source") preview.refreshEmbeds();
      },
      keepCopy: async (id, body) => {
        const n = byId(id);
        const copy = await api.create(n?.folder || "", `${(n?.title || "Untitled").slice(0, 90)} (conflict)`);
        await api.write(copy, body);
        await refreshAll();
      },
      create: async (name) => {
        const id = await api.resolveLink(name, S.current);
        await refreshAll();
        if (S.mode !== "source") previewNow();
        return id;
      },
      open: (target) => openWiki(target),
      openUrl: openSafeUrl,
      // there is one editor; a note on screen (focused pane or side pane) is edited there, never in a card
      isOpen: (id) => S.current === id || tabs.model.peer?.id === id,
      focusEditor: async (id, fragment) => {
        if (S.current !== id) await panes.open(id, { fragment });
        if (S.current !== id) return;
        if (S.mode === "preview") setMode("source");
        jump(editor, S, setMode, fragment, preview.settled);
        editor.focus();
      },
      canSplit: () => !tabs.ui.narrow(),
      openNewTab: async (id, fragment) => { await panes.openInNewTab(id); if (S.current === id) jump(editor, S, setMode, fragment, preview.settled); },
      openSide: async (id, fragment) => { await panes.openToSide(id); if (S.current === id) jump(editor, S, setMode, fragment, preview.settled); },
    },
  });
}

/** The tabs this vault had last time, else the first note. */
async function openTabs(vault) {
  const t = tabs.load(vault);
  if (t) await openNote(t.id, { tab: t });
  if (S.current == null) await showFirstOrEmpty();
}

const mod = (e) => (isMac ? e.metaKey : e.ctrlKey);

// While sidebar/list slide, the editor column keeps its final width. CodeMirror then lays out once
// instead of re-wrapping text on every animation frame; the pane just clips the edge.
function freezePane(delta) {
  const sc = $("scroller"), pane = sc.parentElement;
  if (!delta || $("scroller").offsetParent === null || document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches) return requestAnimationFrame(() => editor?.view.requestMeasure());
  sc.style.flex = "none"; sc.style.width = sc.offsetWidth + delta + "px"; pane.style.overflow = "hidden";
  clearTimeout(freezePane.t);
  freezePane.t = setTimeout(() => { sc.style.flex = ""; sc.style.width = ""; pane.style.overflow = ""; editor?.view.requestMeasure(); }, 240);
}

function toggleFocus() {
  const app = $("app");
  const w = ($("sidebar-col")?.offsetWidth ?? document.querySelector(".sidebar").offsetWidth) * (app.classList.contains("no-sidebar") ? 0 : 1) + document.querySelector(".list").offsetWidth + 1;
  const on = app.classList.toggle("focus");
  if (on) zoneFocus("edit");
  freezePane(on ? w : -w);
  document.querySelector(".list").inert = on || app.classList.contains("no-list"); document.querySelector(".sidebar").inert = on || app.classList.contains("no-sidebar");
  $("btn-focus").innerHTML = icon(on ? "focusIn" : "focusOut");
  $("btn-focus").setAttribute("aria-label", on ? tx("Show sidebar and list") : tx("Focus on the editor"));
  shortcutTitles();
}

function toggleSidebar() {
  const app = $("app");
  const w = app.classList.contains("focus") ? 0 : document.querySelector(".sidebar").offsetWidth;
  const off = app.classList.toggle("no-sidebar");
  freezePane(off ? w : -w);
  document.querySelector(".sidebar").inert = off || app.classList.contains("focus");
  $("btn-sidebar").innerHTML = icon("sidebar");
  localStorage.setItem("sidebar", off ? "off" : "on");
}

// ── Graph view (web/js/graph, loaded on first use) ────────
async function showGraph(local = false) {
  await flush(); // links typed just now count
  const { openGraph } = await import("./graph/view.js");
  await openGraph({
    notes: () => S.notes.filter((n) => inNav(n, "all")),
    current: () => (byId(S.current) && inNav(byId(S.current), "all") ? S.current : null),
    open: openNote,
    edges: api.graph,
    search: api.list,
    color: (n) => notebookColor(n.folder) || (n.tags[0] ? tagCss(n.tags[0]) : n.folder ? tagCss(n.folder.split("/")[0]) : ""),
  }, { local });
}

// ── Calendar, start page and tasks (web/js/calendar, home, tasks; loaded on first use) ──
// Each takes the place of the list and the note; one at a time.
let calendar = null, home = null, tasks = null;
const calendarOpen = () => !!calendar?.isOpen();
const viewOpen = () => calendarOpen() || !!S.view;
function closeViews() { calendar?.close(); home?.close(); tasks?.close(); }
const viewHost = () => ({
  flush, unsaved: () => S.dirty, current: () => S.current, editor: () => editor, upsert, toggleSidebar: () => $(document.documentElement.dataset.layout ? "btn-sidebar-open" : "btn-sidebar").click(),
  notes: () => S.notes.filter((n) => inNav(n, "all")), folders: () => S.folders.filter(org.includesFolder), refresh: refreshAll, readOnly: () => S.readOnly,
  tagColor: tagCss, setTagColor: (tag, color) => { setTagColor(tag, color); renderNav(); renderList(); },
  exclusive: (action) => { const step = S.saving.then(action); S.saving = step.catch(() => {}); return step; },
  openAt: openNoteAt, showMenu, newNote, relTime, noteIcon: (folder) => nbIcon(folder, 16, folder ? "notebook" : "notes"),
  openCalendar: () => showCalendar(), openTasks: () => showView("tasks"),
  closed: (name) => {
    if (name) { if (S.view === name) { S.view = ""; renderNav(); } }
    else { $("btn-calendar").classList.remove("on"); $("btn-calendar").setAttribute("aria-pressed", "false"); }
    tabs.render(); editor.view.requestMeasure();
  },
});
async function showCalendar() {
  if (calendarOpen()) { calendar.close(); return; }
  await flush(); // dates typed just now count
  if (!calendar) {
    const [{ createCalendar }] = await Promise.all([import("./calendar/view.js"), lazyStyle("covers")]);
    calendar ||= createCalendar(viewHost());
  }
  closeViews();
  closeSettings();
  $("btn-calendar").classList.add("on"); $("btn-calendar").setAttribute("aria-pressed", "true");
  await calendar.show();
}
async function showView(name) {
  await flush();
  await lazyStyle("covers");
  if (name === "home" && !home) { const { createHome } = await import("./home/view.js"); home ||= createHome(viewHost()); }
  if (name === "tasks" && !tasks) { const { createTasks } = await import("./tasks/view.js"); tasks ||= createTasks(viewHost()); }
  const view = name === "home" ? home : tasks;
  closeSettings();
  closeVaultSearch();
  if (view.isOpen()) return;
  closeViews();
  S.view = name;
  renderNav();
  await view.show();
}
/** Show a note and put the caret on a line of it (null: just the note). */
async function openNoteAt(id, line) {
  closeViews();
  await revealNote(id);
  if (S.current !== id) return;
  window.dispatchEvent(new Event("nib-open"));
  if (line == null) return;
  if (S.mode === "preview") setMode("source");
  const at = editor.view.state.doc.line(Math.min(line + 1, editor.view.state.doc.lines));
  editor.view.dispatch({ selection: { anchor: at.to }, effects: EditorView.scrollIntoView(at.from, { y: "center" }) });
  editor.focus();
}
// shortcuts that still mean something while a view covers the note
const OVER_CALENDAR = new Set(["palette", "paletteAlt", "settings", "sidebar", "new", "quick", "global", "tags", "calendar", "home", "tasks", "graph", "back", "forward"]);

// ── Command palette & pickers ─────────────────────────────
const PALETTE_TEXT = i18nObject("palette", {
  commandAria: "Command palette",
  commandPlaceholder: "Type a command, note, tag, or notebook…",
  tagAria: "Search tags",
  tagPlaceholder: "Search tags…",
  moveAria: "Move note to notebook",
  movePlaceholder: "Move to…",
  notebookAria: "Search notebooks",
  notebookPlaceholder: "Search notebooks…",
  statusAria: "Change note status",
  statusPlaceholder: "Change status…",
  templateNewPlaceholder: "New note from template…",
  templateInsertPlaceholder: "Insert template…",
  backLabel: "Back",
  empty: "Nothing found",
  groupCommands: "Commands",
  groupNotes: "Notes",
  groupTags: "Tags",
  groupNotebooks: "Notebooks",
  groupStatus: "Status",
  groupTemplates: "Templates",
  typeCommand: "Command",
  typeNote: "Note",
  typeTag: "Tag",
  typeNotebook: "Notebook",
  typeStatus: "Status",
  typeTemplate: "Template",
  hintRun: "Run",
  hintOpen: "Open",
  hintShowTag: "Show Notes with Tag",
  hintAddFilter: "Add to Filter",
  hintAddTag: "Add Tag to Note",
  hintCreateTag: "Create & Add Tag",
  hintMove: "Move Note",
  hintCreateMove: "Create & Move",
  hintOpenNotebook: "Open Notebook",
  hintSetStatus: "Set Status",
  hintUseTemplate: "Use Template",
  hintClose: "Close",
  rootNotebook: "Notes (no notebook)",
  cmdSearchTags: "Search tags…",
  cmdMoveTo: "Move note to…",
  cmdChangeStatus: "Change status…",
  cmdSearchNotebooks: "Search notebooks…",
  createNotebookPrefix: "Create notebook: ",
  createTagPrefix: "Add new tag: ",
  ctxMoveTo: "Move to…",
  ctxStatus: "Status…",
  ctxPin: "Pin note",
  ctxUnpin: "Unpin note",
  ctxTrash: "Move to Trash",
  ctxRestore: "Restore from Trash",
});

const formatNoteCount = (n) => txn(n, "{n} note", "{n} notes");
const MOD_KEY_CAP = isMac ? "⌘" : "Ctrl";

function highlightText(text, query) {
  const s = String(text);
  const m = fuzzyMatch(s, query);
  if (!m.ok || !m.indices.length) return esc(s);
  const set = new Set(m.indices);
  let out = "";
  let inMark = false;
  for (let i = 0; i < s.length; i++) {
    const hit = set.has(i);
    if (hit && !inMark) { out += '<mark class="p-hl">'; inMark = true; }
    else if (!hit && inMark) { out += "</mark>"; inMark = false; }
    out += esc(s[i]);
  }
  if (inMark) out += "</mark>";
  return out;
}

const P = {
  open: false,
  mode: "command",
  items: [],
  index: 0,
  provider: null,
  q: "",
  back: null,
  fieldRing: false,
  closeTimer: null,
};

function tagHints(canAdd) {
  const hints = [
    { label: PALETTE_TEXT.hintShowTag, keys: ["⏎"] },
    { label: PALETTE_TEXT.hintAddFilter, keys: [MOD_KEY_CAP, "⏎"] },
  ];
  if (canAdd) hints.push({ label: PALETTE_TEXT.hintAddTag, keys: ["⇧", "⏎"] });
  return hints;
}

const telescope = createTelescope({
  getEditor: () => editor, getCurrentNote: () => S.current, getMode: () => S.mode,
  getScroller: () => $("scroller"), getPreviewEl: () => $("preview"), getOutlineBtn: () => $("btn-outline"),
  getSettings: () => settings.get(), setTheme: theme => settings.set({ theme }),
  applyAppearance, byId, openNote, openPalette, vaultTags, notebookTree, notes: () => S.notes.filter((n) => org.includesFolder(n.folder)),
});

function paletteItems(q, notesOnly = false) {
  const trimmed = notesOnly ? q.trim() : parsePrefix(q).query;
  const cur = S.current != null ? byId(S.current) : null;
  const canEditCur = !!cur && !cur.trashed && !viewOpen();
  const cmdHints = [{ label: PALETTE_TEXT.hintRun, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }];
  const noteHints = [{ label: PALETTE_TEXT.hintOpen, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }];
  const nbHints = [{ label: PALETTE_TEXT.hintOpenNotebook, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }];

  const commands = [
    ...telescope.extraCommands(),
    { id: "new", title: tx("New note"), keys: actionKeys("new"), icon: "compose", run: newNote },
    ...(suggestions.pending() ? [["next", N("Next suggestion"), "arrowDown", "sg-next"], ["accept", N("Accept suggestion"), "check", "sg-accept"], ["reject", N("Reject suggestion"), "close", "sg-reject"], ["acceptAll", N("Accept all suggestions"), "check"], ["rejectAll", N("Reject all suggestions"), "close"]]
      .map(([what, title, glyph, key]) => ({ id: "sg-" + what, title: tx(title), keys: key ? actionKeys(key) : "", icon: glyph, run: () => suggestions.run(what) })) : []),
    ...archiveCommands(cur, S.folders),
    shareItem(cur) && { ...shareItem(cur), icon: "globe" },
    ...org.commands(openNotebookPicker),
    { id: "tags-search", title: PALETTE_TEXT.cmdSearchTags, keys: actionKeys("tags"), icon: "hash", keepOpen: true, run: () => openTagPicker({ fromPalette: true }) },
    canEditCur && { id: "move-to", title: PALETTE_TEXT.cmdMoveTo, icon: "folder", keepOpen: true, run: () => openMovePicker({ noteId: cur.id, fromPalette: true }) },
    canEditCur && { id: "status-pick", title: PALETTE_TEXT.cmdChangeStatus, icon: "tasks", keepOpen: true, run: () => openStatusPicker({ noteId: cur.id, fromPalette: true }) },
    { id: "nb-search", title: PALETTE_TEXT.cmdSearchNotebooks, icon: "notebook", keepOpen: true, run: () => openNotebookPicker({ fromPalette: true }) },
    { id: "import", title: IMPORT_TEXT.command, icon: "folder", run: () => openImport(S.folders, S.nav.startsWith("nb:") ? S.nav.slice(3) : "", () => syncExternal(true)) },
    canEditCur && { id: "tpl", title: tx("Insert template…"), keys: actionKeys("template"), icon: "template", keepOpen: true, run: () => openTemplates() },
    cur && { id: "trash", title: cur.trashed ? tx("Restore note from Trash") : tx("Move note to Trash"), icon: cur.trashed ? "restore" : "trash", run: () => toggleTrash() },
    canEditCur && { id: "pin", title: cur.pinned ? tx("Unpin note") : tx("Pin note"), icon: "pin", run: togglePin },
    { id: "m-edit", title: tx("Edit Markdown"), keys: actionKeys("edit"), icon: "edit", run: () => setMode("source") },
    { id: "m-split", title: tx("Edit and preview"), keys: actionKeys("split"), icon: "split", run: () => setMode("split") },
    { id: "m-preview", title: tx("Preview"), keys: actionKeys("preview"), icon: "eye", run: () => setMode("preview") },
    { id: "home", title: tx("Home"), keys: actionKeys("home"), icon: "home", run: () => showView("home") },
    { id: "tasks", title: tx("Tasks"), keys: actionKeys("tasks"), icon: "tasks", run: () => showView("tasks") },
    { id: "calendar", title: tx("Calendar"), keys: actionKeys("calendar"), icon: "calendar", run: () => showCalendar() },
    { id: "smart-new", title: SMART.create, icon: "filter", run: () => smart.edit(null) },
    S.query.trim() && { id: "smart-save", title: SMART.save, icon: "filter", run: () => smart.edit(null, S.query) },
    { id: "graph", title: tx("Graph view"), keys: actionKeys("graph"), icon: "graph", run: () => showGraph() },
    canEditCur && { id: "graph-local", title: tx("Local graph of this note"), icon: "graph", run: () => showGraph(true) },
    { id: "settings", title: tx("Settings…"), keys: actionKeys("settings"), icon: "gear", run: openSettings },
    { id: "extensions", title: ext.TEXT.command, icon: "sparkle", run: () => { PREF.cat = "plugins"; openSettings(); } },
    { id: "wrap", title: settings.get().wordWrap ? tx("Turn word wrap off") : tx("Turn word wrap on"), icon: "wrap", run: () => settings.set({ wordWrap: !settings.get().wordWrap }) },
    { id: "lnum", title: tx("Cycle line numbers"), icon: "listNum", run: () => settings.set({ lineNumbers: { off: "absolute", absolute: "relative", relative: "off" }[settings.get().lineNumbers] }) },
    ...(!vimAvailable() ? [] : [{ id: "vim", title: settings.get().vim ? tx("Turn Vim keys off") : tx("Turn Vim keys on"), icon: "code", run: () => settings.set({ vim: !settings.get().vim }) }]),
    { id: "sidebar", title: tx("Toggle sidebar"), keys: actionKeys("sidebar"), icon: "sidebar", run: toggleSidebar },
    { id: "focus", title: tx("Focus on the editor"), keys: actionKeys("focus"), icon: "focusOut", run: toggleFocus },
    { id: "vault", title: tx("Open vault folder…"), icon: "folder", run: pickVault },
    { id: "vaults", title: VAULTS.title + "…", icon: "folder", run: () => { PREF.cat = "vaults"; localStorage.setItem("pref.cat", "vaults"); openSettings(); } },
    { id: "conflicts", title: CONFLICTS.command, icon: "restore", run: () => openConflicts() },
    { id: "welcome", title: OB_TEXT.paletteEntry, sub: OB_TEXT.paletteHint, icon: "sparkle", run: () => onboarding.open() },
  ].filter(Boolean);
  // Commands with contextual labels or picker callbacks are defined above.
  const contextual = new Set(["sg-next", "sg-accept", "sg-reject", "new", "tags", "move-to", "status-pick", "template", "trash", "pin", "edit", "split", "preview", "settings", "sidebar", "focus", "graph", "calendar", "home", "tasks"]);
  const cmds = commands
    .concat(ACTIONS.filter(a => !contextual.has(a.id) && (!a.editorOnly || canEditCur))
      .map(a => a.editorOnly ? { id: a.id, title: tx(a.label), icon: "edit", run: () => { if (S.mode === "preview") setMode("source"); a.run(); } } : { id: a.id, title: tx(a.label), icon: "keyboard", run: a.run }))
    .map(c => ({ ...c, keys: c.keys || actionKeys(c.id) }))
    .concat(plg.pluginCommands().map((c) => ({ id: c.id, title: c.title, sub: c.plugin, icon: "puzzle", run: c.run })))
    .concat(ext.commands().filter((c) => !c.when || c.when()).map((c) => ({ id: c.id, title: c.title, keys: c.keys, icon: c.icon, run: c.run })))
    .filter((c) => fuzzyMatch(c.title, trimmed).ok)
    .map((c) => ({ ...c, group: PALETTE_TEXT.groupCommands, type: PALETTE_TEXT.typeCommand, hints: cmdHints }));

  const notes = () => telescope.matchNotes(trimmed, fuzzyMatch)
    .map((n) => ({
      id: "n" + n.id,
      iconHtml: n.status ? statusMark(n.status, 16) : undefined,
      group: PALETTE_TEXT.groupNotes,
      title: n.title,
      sub: folderLabel(n.folder),
      type: PALETTE_TEXT.typeNote,
      icon: "notes",
      hints: noteHints,
      run: () => openNote(n.id),
      onModEnter: () => tabs.open(n.id),
    }));

  const tags = (_, limit) => telescope.tags()
    .filter((t) => fuzzyMatch(t.tag, trimmed).ok)
    .slice(0, limit)
    .map((t) => ({
      id: "tag:" + t.tag,
      group: PALETTE_TEXT.groupTags,
      title: t.tag,
      pill: true,
      hue: t.hue,
      sub: formatNoteCount(t.count),
      type: PALETTE_TEXT.typeTag,
      icon: "hash",
      hints: tagHints(canEditCur),
      run: () => pickNav("tag:" + t.tag),
      onModEnter: () => addTagToFilter(t.tag),
      onShiftEnter: canEditCur ? () => addTagToNote(cur.id, t.tag) : null,
    }));

  const notebooks = (_, limit) => telescope.notebooks()
    .filter((nb) => fuzzyMatch(nb.folder, trimmed).ok || fuzzyMatch(nb.name, trimmed).ok)
    .slice(0, limit)
    .map((nb) => ({
      id: "nb:" + nb.folder,
      group: PALETTE_TEXT.groupNotebooks,
      title: nb.folder.split("/").join(" / "),
      sub: formatNoteCount(nb.count),
      type: PALETTE_TEXT.typeNotebook,
      icon: notebookIcon(nb.folder) || "notebook",
      hints: nbHints,
      run: () => pickNav("nb:" + nb.folder),
    }));

  if (notesOnly) return notes();
  return telescope.resolvePalette(q, {
    commands: () => cmds, notes, tags, notebooks, fuzzyMatch, folderLabel, statusMark, noteHints,
  }).items;
}

/** Notes to pick one from (new tab, side pane): every live note, the last changed first. */
function noteChoices(q, exclude, run) {
  return S.notes
    .filter((n) => !n.trashed && n.id !== exclude && org.includesFolder(n.folder) && fuzzyMatch(n.title, q.trim()).ok)
    .sort((a, b) => b.modified - a.modified)
    .slice(0, 30)
    .map((n) => ({
      id: "n" + n.id, title: n.title, sub: folderLabel(n.folder), icon: "notes", iconHtml: n.status ? statusMark(n.status, 16) : undefined,
      group: PALETTE_TEXT.groupNotes, type: PALETTE_TEXT.typeNote,
      hints: [{ label: PALETTE_TEXT.hintOpen, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }],
      run: () => run(n.id),
    }));
}

function openTagPicker({ fromPalette = false } = {}) {
  const cur = S.current != null ? byId(S.current) : null;
  const canEditCur = !!cur && !cur.trashed;
  openPalette({
    mode: "tags",
    icon: "hash",
    placeholder: PALETTE_TEXT.tagPlaceholder,
    ariaLabel: PALETTE_TEXT.tagAria,
    back: fromPalette ? () => openPalette() : () => closePalette(),
    provider: (q) => {
      const trimmed = q.trim().replace(/^#/, "");
      const all = vaultTags();
      const rows = all
        .filter((t) => fuzzyMatch(t.tag, trimmed).ok)
        .map((t) => ({
          id: "tag:" + t.tag,
          group: PALETTE_TEXT.groupTags,
          title: t.tag,
          pill: true,
          hue: t.hue,
          sub: formatNoteCount(t.count),
          type: PALETTE_TEXT.typeTag,
          icon: "hash",
          hints: tagHints(canEditCur),
          run: () => pickNav("tag:" + t.tag),
          onModEnter: () => addTagToFilter(t.tag),
          onShiftEnter: canEditCur ? () => addTagToNote(cur.id, t.tag) : null,
        }));
      if (trimmed && canEditCur && !all.some((t) => t.tag.toLowerCase() === trimmed.toLowerCase())) {
        rows.push({
          id: "tag-new:" + trimmed,
          group: PALETTE_TEXT.groupTags,
          title: PALETTE_TEXT.createTagPrefix + trimmed,
          type: PALETTE_TEXT.typeTag,
          icon: "plus",
          hints: [{ label: PALETTE_TEXT.hintCreateTag, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }],
          run: () => addTagToNote(cur.id, trimmed),
          onShiftEnter: () => addTagToNote(cur.id, trimmed),
        });
      }
      return rows;
    },
  });
}

function openMovePicker({ noteId = S.current, folder, fromPalette = false } = {}) {
  const target = folder ? { folder: parentOf(folder) } : byId(noteId);
  const move = parent => folder ? changeFolder(folder, joinFolder(parent, leaf(folder))) : moveTo(parent, noteId);
  if (!target || target.trashed) return;
  const moveHints = [{ label: PALETTE_TEXT.hintMove, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }];
  openPalette({
    mode: "move",
    icon: "notebook",
    placeholder: PALETTE_TEXT.movePlaceholder,
    ariaLabel: PALETTE_TEXT.moveAria,
    fieldRing: true,
    back: fromPalette ? () => openPalette() : null,
    provider: (q) => {
      const trimmed = q.trim();
      const tree = notebookTree();
      const rows = [];
      if (!trimmed || fuzzyMatch(PALETTE_TEXT.rootNotebook, trimmed).ok) {
        rows.push({
          id: "mv:",
          group: PALETTE_TEXT.groupNotebooks,
          title: folder ? tx("Top level") : PALETTE_TEXT.rootNotebook,
          indent: 0,
          icon: "notes",
          checked: target.folder === "",
          type: PALETTE_TEXT.typeNotebook,
          hints: moveHints,
          run: () => move(""),
        });
      }
      for (const nb of tree) {
        if (folder && within(nb.folder, folder)) continue;
        if (!trimmed && hiddenByFold(nb.folder)) continue;
        if (trimmed && !fuzzyMatch(nb.name, trimmed).ok && !fuzzyMatch(nb.folder, trimmed).ok) continue;
        rows.push({
          id: "mv:" + nb.folder,
          group: PALETTE_TEXT.groupNotebooks,
          title: nb.name,
          foldKey: !trimmed && nb.branch ? "nb:" + nb.folder : null,
          sub: trimmed && nb.indent > 0 ? nb.folder.split("/").slice(0, -1).join(" / ") : "",
          indent: trimmed ? 0 : nb.indent,
          icon: notebookIcon(nb.folder) || "notebook",
          checked: target.folder === nb.folder,
          type: PALETTE_TEXT.typeNotebook,
          hints: moveHints,
          run: () => move(nb.folder),
        });
      }
      if (!folder && trimmed && !tree.some((nb) => nb.folder.toLowerCase() === trimmed.toLowerCase())) {
        rows.push({
          id: "mv-new:" + trimmed,
          group: PALETTE_TEXT.groupNotebooks,
          title: PALETTE_TEXT.createNotebookPrefix + trimmed,
          icon: "plus",
          type: PALETTE_TEXT.typeNotebook,
          hints: [{ label: PALETTE_TEXT.hintCreateMove, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }],
          run: () => moveTo(trimmed, target.id),
        });
      }
      return rows;
    },
  });
}

function openNotebookPicker({ fromPalette = false, workspace = false } = {}) {
  const nbHints = [{ label: PALETTE_TEXT.hintOpenNotebook, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }];
  openPalette({
    mode: "notebooks",
    icon: "notebook",
    placeholder: workspace ? org.TEXT.enter : PALETTE_TEXT.notebookPlaceholder,
    ariaLabel: PALETTE_TEXT.notebookAria,
    fieldRing: true,
    back: fromPalette ? () => openPalette() : null,
    provider: (q) => {
      const trimmed = q.trim();
      const rows = [];
      for (const nb of notebookTree()) {
        if (trimmed && !fuzzyMatch(nb.name, trimmed).ok && !fuzzyMatch(nb.folder, trimmed).ok) continue;
        rows.push({
          id: "nbp:" + nb.folder,
          group: PALETTE_TEXT.groupNotebooks,
          title: nb.name,
          sub: formatNoteCount(nb.count),
          indent: trimmed ? 0 : nb.indent,
          icon: notebookIcon(nb.folder) || "notebook",
          checked: S.nav === "nb:" + nb.folder,
          type: PALETTE_TEXT.typeNotebook,
          hints: nbHints,
          run: () => workspace ? org.scope(nb.folder) : pickNav("nb:" + nb.folder),
        });
      }
      return rows;
    },
  });
}

function openStatusPicker({ noteId = S.current, fromPalette = false } = {}) {
  const target = byId(noteId);
  if (!target || target.trashed) return;
  const stHints = [{ label: PALETTE_TEXT.hintSetStatus, keys: ["⏎"] }, { label: PALETTE_TEXT.hintClose, keys: ["Esc"] }];
  openPalette({
    mode: "status",
    icon: "tasks",
    placeholder: PALETTE_TEXT.statusPlaceholder,
    ariaLabel: PALETTE_TEXT.statusAria,
    back: fromPalette ? () => openPalette() : null,
    provider: (q) => {
      const trimmed = q.trim();
      return STATUS_NAMES
        .map((label, s) => ({ label, s }))
        .filter(({ label }) => fuzzyMatch(label, trimmed).ok)
        .map(({ label, s }) => ({
          id: "st:" + s,
          group: PALETTE_TEXT.groupStatus,
          title: label,
          iconHtml: s ? statusMark(s, 17) : icon("notes", 17),
          checked: target.status === s,
          type: PALETTE_TEXT.typeStatus,
          hints: stHints,
          run: () => setNoteStatus(target.id, s),
        }));
    },
  });
}

function renderPaletteFooter() {
  const foot = $("palette-foot");
  const cur = P.items[P.index];
  telescope.onHighlight(cur);
  const hints = cur?.hints || [{ label: PALETTE_TEXT.hintClose, keys: ["Esc"] }];
  foot.hidden = !hints.length;
  foot.innerHTML = hints.map((h) => `<span class="p-hint"><span>${esc(h.label)}</span><span class="p-hint-keys">${h.keys.map((k) => `<kbd>${esc(k)}</kbd>`).join("")}</span></span>`).join("");
  if (P.provider === paletteItems) telescope.addHints(foot);
}
// Clicking a prefix chip in the footer starts that kind of search.
$("palette-foot").addEventListener("mousedown", (e) => e.target.closest(".p-prefix") && e.preventDefault());
$("palette-foot").addEventListener("click", (e) => {
  const b = e.target.closest(".p-prefix");
  if (!b) return;
  const q = $("palette-q");
  q.value = b.dataset.prefix;
  q.dispatchEvent(new Event("input", { bubbles: true }));
  q.focus();
});

function renderPalette() {
  const box = $("palette-list");
  const query = P.provider === paletteItems ? parsePrefix(P.q).query : P.q;
  if (!P.items.length) {
    box.innerHTML = `<div class="p-empty">${esc(PALETTE_TEXT.empty)}</div>`;
    renderPaletteFooter();
    return;
  }
  P.index = Math.max(0, Math.min(P.items.length - 1, P.index));
  let lastGroup = null;
  let html = "";
  for (let i = 0; i < P.items.length; i++) {
    const c = P.items[i];
    if (c.group && c.group !== lastGroup) {
      html += `<div class="p-group" role="presentation">${esc(c.group)}</div>`;
      lastGroup = c.group;
    }
    const fold = c.foldKey ? `<span class="p-fold" aria-expanded="${!S.fold[c.foldKey]}">${icon("chevronDown", 14)}</span>` : "";
    const ico = c.iconHtml ?? icon(c.icon || "notes", 17);
    const labelHtml = c.pill
      ? `<span class="pill" style="--hue:var(--tag-${c.hue})">${highlightText(c.title, query)}</span>`
      : `<span class="p-title">${highlightText(c.title, query)}</span>`;
    const subHtml = c.sub ? `<span class="p-sub">${esc(c.sub)}</span>` : "";
    const keysPart = c.keys ? `<span class="p-keys">${keysHtml(c.keys)}</span>` : "";
    const checkPart = c.checked ? `<span class="p-check">${icon("check", 15)}</span>` : "";
    const typePart = c.type ? `<span class="p-type">${esc(c.type)}</span>` : "";
    const indentStyle = c.indent ? ` style="--indent:${c.indent}"` : "";
    html += `<button class="p-row" role="option" data-i="${i}" aria-selected="${i === P.index}"${indentStyle}>${fold}<span class="p-ico">${ico}</span><span class="p-main">${labelHtml}${subHtml}</span><span class="p-right">${keysPart}${checkPart}${typePart}</span></button>`;
  }
  box.innerHTML = html;
  renderPaletteFooter();
  reveal(box.querySelector('[aria-selected="true"]'));
}

function openPalette(opts = {}, legacyPlaceholder) {
  const cfg = typeof opts === "function"
    ? { mode: "custom", provider: opts, placeholder: legacyPlaceholder || PALETTE_TEXT.commandPlaceholder }
    : {
        mode: opts.mode || "command",
        provider: opts.provider || paletteItems,
        placeholder: opts.placeholder || PALETTE_TEXT.commandPlaceholder,
        ariaLabel: opts.ariaLabel || PALETTE_TEXT.commandAria,
        icon: opts.icon || "search",
        back: opts.back || null,
        fieldRing: !!opts.fieldRing,
      };
  closeMenu();
  clearTimeout(P.closeTimer);
  P.closeTimer = null;
  if (!P.open) paletteFrom = document.activeElement;
  P.open = true;
  telescope.onOpen();
  P.mode = cfg.mode;
  P.provider = cfg.provider;
  P.back = cfg.back;
  P.fieldRing = cfg.fieldRing;
  P.q = "";
  const scrim = $("palette");
  const dlg = $("palette-dialog");
  scrim.classList.remove("out");
  scrim.hidden = false;
  dlg.classList.toggle("field-ring", P.fieldRing);
  dlg.setAttribute("aria-label", cfg.ariaLabel);
  const backBtn = $("palette-back");
  backBtn.hidden = !P.back;
  backBtn.setAttribute("aria-label", PALETTE_TEXT.backLabel);
  $("palette-icon").innerHTML = icon(cfg.icon, 20);
  const qEl = $("palette-q");
  qEl.value = "";
  qEl.placeholder = cfg.placeholder;
  qEl.setAttribute("aria-label", cfg.ariaLabel);
  P.index = 0;
  P.items = P.provider("");
  renderPalette();
  qEl.focus();
}

let paletteFrom = null;
function closePalette({ immediate = false } = {}) {
  if (!P.open) return;
  P.open = false;
  telescope.onClose();
  P.back = null;
  const scrim = $("palette");
  const from = paletteFrom;
  paletteFrom = null;
  const finish = () => {
    scrim.classList.remove("out");
    if (!P.open) scrim.hidden = true;
  };
  if (immediate || document.documentElement.dataset.motion === "off") {
    finish();
  } else {
    scrim.classList.add("out");
    P.closeTimer = setTimeout(finish, 140);
  }
  if (from?.isConnected) from.focus?.({ preventScroll: true });
  if (settings.get().vimNavigation && navKeys.zone === "picker") zoneFocus(settingsOpen() ? "prefs" : "list");
}

async function runPalette(i, action = "default") {
  const c = P.items[i];
  if (!c) return;
  const fn = action === "mod" ? c.onModEnter : action === "shift" ? c.onShiftEnter : c.run;
  if (!fn) return;
  if (c.keepOpen && action === "default") {
    await fn();
    return;
  }
  closePalette({ immediate: true });
  await fn();
}

// ── Settings window ───────────────────────────────────────
const CATS = [
  { id: "general", label: N("General"), icon: "gear" },
  { id: "appearance", label: N("Interface"), icon: "sidebar" },
  { id: "themes", label: N("Themes"), icon: "palette" },
  { id: "fonts", label: N("Fonts"), icon: "type" },
  { id: "editor", label: N("Editor"), icon: "edit" },
  ...EXTRA_CATS,
  templates.templateCategory,
  { id: "files", label: N("Files"), icon: "folder" },
  { id: "activity", get label() { return STATS.title; }, icon: "clock" },
  { id: "backup", get label() { return ARCHIVE.backup; }, icon: "folder", desktop: true },
  { id: "vaults", get label() { return VAULTS.title; }, icon: "folder" },
  { id: "sync", get label() { return SYNC.title; }, icon: "cloud" },
  { id: "shares", get label() { return SHARE.list; }, icon: "globe" },
  { id: "agents", label: N("Agents"), icon: "bot", desktop: true },
  { id: "plugins", label: N("Plugins"), icon: "puzzle" },
  { id: "hotkeys", label: N("Hotkeys"), icon: "keyboard" },
  { id: "about", label: N("About"), icon: "info" },
].filter((c) => !(typeof __WEB__ !== "undefined" && __WEB__ && c.desktop));
// Related pages share one sidebar entry and switch through tabs at the top of the page.
const GROUPS = [
  { id: "look", label: N("Appearance"), icon: "palette", cats: ["appearance", "themes", "fonts", "editor", "preview"] },
  { id: "data", label: N("Vaults & Sync"), icon: "cloud", cats: ["vaults", "sync", "shares", "files", "backup"] },
];
const groupOf = (cat) => GROUPS.find((g) => g.cats.includes(cat));
const lastInGroup = (g) => { try { const m = JSON.parse(localStorage.getItem("pref.group.v1") || "{}"); return g.cats.includes(m[g.id]) ? m[g.id] : g.cats[0]; } catch { return g.cats[0]; } };
const rememberInGroup = (cat) => { const g = groupOf(cat); if (!g) return; try { const m = JSON.parse(localStorage.getItem("pref.group.v1") || "{}"); m[g.id] = cat; localStorage.setItem("pref.group.v1", JSON.stringify(m)); } catch {} };
const MOD = isMac ? "⌘" : "Ctrl+";
// Editable shortcuts. "Mod" is Cmd on macOS and Ctrl elsewhere. Overrides live in localStorage.
const readJson = (key) => { try { const v = JSON.parse(localStorage.getItem(key) || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const RESERVED = new Set(["Mod+C", "Mod+V", "Mod+X", "Mod+A", "Mod+Z", "Mod+Shift+Z", "Mod+Y", "Mod+Q", "Mod+W", "Mod+H", "Mod+M"]);
const HK = { custom: Object.fromEntries(Object.entries(readJson("hotkeys.v1")).filter(([k, v]) => typeof v === "string" && /^[A-Za-z0-9+,.\\[\]\/;'`=-]+$/.test(v) && !RESERVED.has(v))), recording: null, error: "" };
const ACTIONS = [
  { id: "paletteAlt", label: N("Command palette (alternate)"), keys: "Mod+P", always: true, run: () => P.open ? closePalette() : openPalette() },
  { id: "quick", label: N("Quick note switcher"), keys: "Mod+Shift+O", run: () => openPalette(q => paletteItems(q, true), "Switch note…") },
  { id: "global", label: N("Search and replace in all notes"), keys: "Mod+Shift+F", run: () => openVaultSearch({ query: editor.view.hasFocus ? editor.view.state.sliceDoc(editor.view.state.selection.main.from, editor.view.state.selection.main.to).split("\n")[0] : "" }) },
  { id: "new-window", get label() { return org.TEXT.draft; }, keys: "Mod+Shift+N", run: org.draft },
  { id: "book", label: N("New notebook"), keys: "Mod+Alt+N", run: () => notebookPrompt($("add-nb")?.offsetWidth ? $("add-nb") : $("btn-more")) },
  { id: "list", label: N("Toggle note list"), keys: "Mod+Shift+L", run: toggleList },
  { id: "task", label: N("Toggle task checkbox"), keys: "Mod+Shift+X", run: toggleTask },
  { id: "pin", label: N("Toggle pin"), keys: "Mod+Shift+P", run: togglePin },
  { id: "move-to", label: N("Move to notebook"), keys: "Mod+Shift+M", run: () => openMovePicker() },
  { id: "status-pick", label: N("Set status"), keys: "Mod+Shift+S", run: () => openStatusPicker() },
  { id: "addTag", label: N("Add tag"), keys: "Mod+Shift+A", run: () => tagMenu() },
  { id: "next", label: N("Next note"), keys: "Mod+Alt+ArrowDown", run: () => stepNote(1) },
  { id: "previous", label: N("Previous note"), keys: "Mod+Alt+ArrowUp", run: () => stepNote(-1) },
  { id: "toList", label: N("Focus note list"), keys: isMac ? "Mod+Ctrl+L" : "Mod+Alt+L", run: () => zoneFocus("list") },
  { id: "toSide", label: N("Focus sidebar"), keys: isMac ? "Mod+Ctrl+B" : "Mod+Alt+B", run: () => zoneFocus("side") },
  { id: "toEdit", label: N("Focus editor"), keys: "Mod+Enter", run: () => zoneFocus("edit") },
  ...powerActions(() => editor.view),
  ...(typeof __WEB__ !== "undefined" && __WEB__ ? [] : [
    { id: "sg-next", label: N("Next suggestion"), keys: "Mod+Alt+J", run: () => suggestions.run("next") },
    { id: "sg-accept", label: N("Accept suggestion"), keys: "Mod+Alt+Y", run: () => suggestions.run("accept") },
    { id: "sg-reject", label: N("Reject suggestion"), keys: "Mod+Alt+Backspace", run: () => suggestions.run("reject") },
  ]),
  ...foldActions(() => editor.view),
  ...blockActions(() => editor.view),
  { id: "palette", label: N("Command palette"), keys: "Mod+K", always: true, run: () => (P.open ? closePalette() : openPalette()) },
  { id: "graph", label: N("Graph view"), keys: "Mod+Alt+G", run: () => showGraph() },
  { id: "home", label: N("Home"), keys: "Mod+Shift+H", run: () => showView("home") },
  { id: "tasks", label: N("Tasks"), keys: "Mod+Alt+T", run: () => showView("tasks") },
  { id: "calendar", label: N("Calendar"), keys: "Mod+Alt+C", run: () => showCalendar() },
  { id: "settings", label: N("Settings"), keys: "Mod+,", always: true, run: () => (settingsOpen() ? closeSettings() : openSettings()) },
  { id: "new", label: N("New note"), keys: "Mod+N", run: () => newNote() },
  { id: "template", label: N("Insert template"), keys: "Mod+T", run: () => openTemplates() },
  { id: "dictate", label: N("Dictate"), keys: "Mod+Alt+V", run: () => dictate() },
  { id: "tags", label: N("Search tags"), keys: "Mod+Shift+T", always: true, run: () => (P.open && P.mode === "tags" ? closePalette() : openTagPicker()) },
  { id: "save", label: N("Save now"), keys: "Mod+S", run: saveNow },
  { id: "search", label: N("Search notes"), keys: "Mod+F", run: () => { if (S.mode === "preview" || (S.mode === "split" && document.activeElement?.closest?.("#preview, .pv-find"))) { preview.find.open(); return; } searchList(); } },
  { id: "edit", label: N("Edit"), keys: "Mod+1", run: () => setMode("source") },
  { id: "split", label: N("Edit and preview"), keys: "Mod+2", run: () => setMode("split") },
  { id: "preview", label: N("Preview"), keys: "Mod+3", run: () => setMode("preview") },
  { id: "sidebar", label: N("Hide sidebar"), keys: "Mod+\\", run: () => toggleSidebar() },
  { id: "focus", label: N("Focus on the editor"), keys: "Mod+Shift+Enter", run: () => toggleFocus() },
  { id: "back", label: N("Go back"), keys: "Mod+[", run: () => go(-1) },
  { id: "forward", label: N("Go forward"), keys: "Mod+]", run: () => go(1) },
  { id: "trash", label: N("Move note to Trash"), keys: "Mod+Shift+Backspace", run: () => toggleTrash() },
  { id: "tab-new", label: N("Open a note in a new tab"), keys: "Mod+Alt+O", run: () => tabs.pick() },
  { id: "tab-close", label: N("Close tab"), keys: "Mod+Alt+W", run: () => tabs.close() },
  { id: "tab-reopen", label: N("Reopen closed tab"), keys: "Mod+Alt+Shift+T", run: () => tabs.reopen() },
  { id: "tab-next", label: N("Next tab"), keys: "Mod+Alt+]", run: () => tabs.step(1) },
  { id: "tab-previous", label: N("Previous tab"), keys: "Mod+Alt+[", run: () => tabs.step(-1) },
  { id: "side", label: N("Side by side: show or hide"), keys: "Mod+Alt+\\", run: () => tabs.toggleSide() },
  { id: "side-note", label: N("Open a note to the side"), keys: "Mod+Alt+Shift+O", run: () => tabs.pickSide() },
  { id: "side-focus", label: N("Focus the other pane"), keys: "Mod+Alt+Enter", run: () => tabs.otherPane() },
];
const keysOf = (a) => HK.custom[a.id] ?? a.keys;
const ALT_CODES = { BracketLeft: "[", BracketRight: "]", Backslash: "\\" };   // Option changes what these keys type
const comboOf = (e) => {
  if (e.getModifierState?.("AltGraph")) return null; // AltGr types characters on many Windows layouts
  const k = e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : (e.altKey && ALT_CODES[e.code]) || e.key;
  if (["Meta", "Control", "Shift", "Alt"].includes(k)) return null;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (!mod && !(e.ctrlKey && isMac)) return null; // plain and Option-only keys are for typing
  return [mod && "Mod", e.ctrlKey && isMac && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", k.length === 1 ? k.toUpperCase() : k === " " ? "Space" : k].filter(Boolean).join("+");
};
const prettyKeys = (c) => c.split("+").map((p) => (isMac ? { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Backspace: "⌫", Escape: "Esc", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" }[p] : { Mod: "Ctrl", Backspace: "Backspace", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" }[p]) ?? p);
const keysHtml = (c) => prettyKeys(c).map((k) => `<kbd>${esc(k)}</kbd>`).join("");
const actionKeys = id => {
  const action = ACTIONS.find(a => a.id === id);
  return action ? keysOf(action) : "";
};
const hotHint = id => prettyKeys(actionKeys(id)).join(isMac ? "" : "+");
const FIXED_KEYS = [[N("Open link under cursor"), "Mod+click"], [N("Add cursor at click"), "Alt+click"], [N("Column selection"), "Alt+Shift+drag"], [N("Back to one cursor"), "Esc"]];
const FAMILY_OPTS = Object.entries(FAMILIES).map(([k, f]) => [k, f.label, f.css, N(f.group)]).concat([["custom", N("Other…"), "", N("Custom")]]);
const font = (cat, key, label, hint, extra = {}) => [
  { cat, key, label, hint, type: "dd", options: FAMILY_OPTS, ...extra },
  { cat, key: key.replace("Font", "Custom"), label: N("Font name"), hint: N("Any font installed on this computer."), type: "input", placeholder: "JetBrains Mono", when: (c) => c[key] === "custom", sub: true },
];
const weight = (cat, key) => ({ cat, key, label: N("Weight"), type: "dd", num: true, options: WEIGHTS.map(([w, l]) => [w, l]) });
const ROWS = [
  ...appearanceRows,
  { cat: "general", section: N("Writing") },
  { cat: "general", key: "defaultMode", label: N("Open notes in"), hint: N("The view a note starts in."), type: "seg", options: [["source", N("Edit")], ["split", N("Split")], ["preview", N("Preview")]] },
  { cat: "general", section: N("Interface") },
  { cat: "general", key: "transparency", label: N("Transparency"), hint: N("See the desktop through the window, like native macOS apps."), type: "switch" },
  { cat: "general", key: "glass", label: N("See-through amount"), type: "slide", min: 10, max: 85, step: 5, fmt: (v) => v + " %", when: (c) => c.transparency, sub: true },
  { cat: "general", key: "animations", label: N("Animations"), hint: N("Motion in menus, panels and switches."), type: "switch" },
  { cat: "general", key: "language", label: N("Language"), hint: N("The language of menus, settings and messages."), type: "dd", options: [["auto", N("Automatic (system)")], ["en", "English"], ["de", "Deutsch"], ["uk", "Українська"], ["ru", "Русский"]] },
  ...SEASON_ROWS,
  { cat: "general", label: N("Reset all settings"), hint: N("Back to the defaults. Notes are not touched."), type: "reset" },

  { cat: "themes", key: "theme", label: N("Theme"), type: "themes" },
  { cat: "themes", key: "appearance", label: N("Appearance"), hint: N("System follows macOS."), type: "seg", options: [["auto", N("System")], ["light", N("Light")], ["dark", N("Dark")]], when: (c) => c.theme === "default" },
  { cat: "themes", key: "codeTheme", label: N("Code colours"), hint: N("Syntax colours in code blocks."), type: "seg", options: Object.entries(CODE_THEMES), when: (c) => c.theme === "default" },

  { cat: "fonts", type: "sample", label: N("Sample") },
  { cat: "fonts", section: N("Interface") },
  ...font("fonts", "uiFont", N("Font"), N("Menus, lists and this window.")),
  { cat: "fonts", section: N("Editor") },
  ...font("fonts", "editorFont", N("Font")),
  { cat: "fonts", key: "fontSize", label: N("Size"), type: "slide", min: 11, max: 28, step: 1, fmt: (v) => v + " px" },
  weight("fonts", "editorWeight"),
  { cat: "fonts", key: "lineHeight", label: N("Line height"), type: "slide", min: 1.2, max: 2.4, step: 0.05, fmt: (v) => v.toFixed(2) },
  { cat: "fonts", section: N("Code") },
  ...font("fonts", "codeFont", N("Font"), N("Code blocks, inline code and line numbers.")),
  weight("fonts", "codeWeight"),
  { cat: "fonts", key: "ligatures", label: N("Ligatures"), hint: N("Join characters like -> => != when the font supports it."), type: "switch" },
  { cat: "editor", key: "previewProgress", label: N("Task progress in the preview"), hint: N("A ring beside headings whose section has tasks."), type: "switch" },
  { cat: "fonts", section: N("Preview") },
  ...font("fonts", "previewFont", N("Font"), N("Body text of the rendered note.")),
  ...font("fonts", "previewHeadFont", N("Heading font")),
  { cat: "fonts", key: "previewSize", label: N("Size"), type: "slide", min: 12, max: 28, step: 1, fmt: (v) => v + " px" },
  weight("fonts", "previewWeight"),
  { cat: "fonts", key: "previewLineHeight", label: N("Line height"), type: "slide", min: 1.2, max: 2.4, step: 0.05, fmt: (v) => v.toFixed(2) },

  { cat: "editor", section: N("Display") },
  { cat: "editor", key: "lineNumbers", label: N("Line numbers"), hint: N("Relative counts the distance from the cursor line."), type: "seg", options: [["off", N("Off")], ["absolute", N("Absolute")], ["relative", N("Relative")]] },
  { cat: "editor", key: "activeLine", label: N("Highlight current line"), type: "switch" },
  { cat: "editor", key: "inlineImages", get label() { return IMAGE_TEXT.setting; }, type: "switch" },
  { cat: "editor", key: "wordWrap", label: N("Word wrap"), type: "switch" },
  { cat: "editor", section: N("Input") },
  { cat: "editor", key: "spellcheck", label: N("Spell check"), type: "switch" },
  { cat: "editor", when: vimAvailable, key: "vim", label: N("Vim keys"), hint: N("Motions and : commands (:w, :set nu, :set rnu, :set wrap)."), type: "switch" },

  ...VIM_ROWS,

  ...EXTRA_ROWS,

  { cat: "files", section: N("Vault") },
  { cat: "files", label: N("Vault folder"), type: "vault" },

  { cat: "hotkeys", section: N("Shortcuts") },
  { cat: "hotkeys", when: vimAvailable, key: "vimNavigation", label: N("Vim navigation"), hint: N("Use Vim motions outside the editor. Press ? for help."), type: "switch" },
  ...ACTIONS.map((a) => ({ cat: "hotkeys", get label() { return a.label; }, type: "hotkey", id: a.id })),
  { cat: "hotkeys", section: N("Fixed") },
  ...FIXED_KEYS.map(([label, keys]) => ({ cat: "hotkeys", label, type: "keys", keys })),
  { cat: "hotkeys", label: N("Restore defaults"), hint: N("Put every shortcut back to its original keys."), type: "hkreset" },

  { cat: "about", section: N("Nib") },
  { cat: "about", label: N("Version"), hint: N("Local-first Markdown notes. Your files stay plain .md."), type: "text", text: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "" },
  { cat: "about", get label() { return OB_TEXT.settingsRowLabel; }, get hint() { return OB_TEXT.settingsRowHint; }, type: "welcome" },
];

const PREF = { cat: CATS.some((c) => c.id === localStorage.getItem("pref.cat")) ? localStorage.getItem("pref.cat") : "general", q: "", vault: "" };
const catOf = (id) => CATS.find((c) => c.id === id);

function controlFor(r, cur) {
  const v = cur[r.key];
  if (r.type === "seg") return `<div class="segmented text">${r.options.map(([k, l]) => `<button data-set="${r.key}" data-v="${k}" aria-selected="${v === k}">${esc(l)}</button>`).join("")}</div>`;
  if (r.type === "dd") {
    const o = r.options.find(([k]) => String(k) === String(v)) || r.options[0];
    return `<button class="dd" data-dd="${r.key}" aria-haspopup="listbox" aria-label="${r.label}" style="${o[2] ? `font-family:${o[2].replace(/"/g, "&quot;")}` : ""}"><span>${esc(o[1])}</span>${icon("chevronDown", 14)}</button>`;
  }
  if (r.type === "themes") {
    const grid = (user) => `<div class="theme-grid" role="radiogroup" aria-label="${tx("Theme")}">${Object.entries(THEMES).filter(([k]) => !!custom[k] === user).map(([k, t]) => {
        const tv = themeVars(k) || { "--paper-c": "#FDFCFA", "--ink": "#1D1B18", "--accent": "#D6451F", "--syntax-heading": "#8C5A10", "--syntax-strong": "#C23B1A", "--syntax-code": "#A5461F" };
        const st = Object.entries(tv).map(([n, x]) => `${n}:${x}`).join(";") + `;--paper:${tv["--paper-c"]}`;
        return `<button class="theme-card" role="radio" data-set="theme" data-v="${k}" aria-checked="${v === k}"><span class="tc-view" style="${st}"><span class="tc-h"># ${tx("Notes")}</span><span class="tc-t">${tx("Plain text, {b}", { b: "<b>" + tx("bold") + "</b>" })}</span><span class="tc-c">\`code\`</span><span class="tc-dot"></span></span><span class="tc-name">${esc(t.label)}${v === k ? icon("check", 16) : ""}</span></button>`;
      }).join("")}</div>`;
    return `<div class="theme-actions"><button class="btn quiet" id="theme-new">${tx("New theme…")}</button>
      ${custom[v] ? '<button class="btn quiet" id="theme-edit">' + tx("Edit theme…") + '</button>' : ""}</div>
      ${Object.keys(custom).length ? '<div class="s-section">' + tx("Custom") + '</div>' + grid(true) : ""}
      <div class="s-section">${tx("Built-in")}</div>${grid(false)}`;
  }
  if (r.type === "input") return `<input class="s-input" type="text" data-text="${r.key}" value="${esc(v)}" placeholder="${r.placeholder}" spellcheck="false" autocomplete="off" aria-label="${r.label}">`;
  if (r.type === "sample") return r.html || `<div class="font-sample"><div class="fs-edit"><div><b># ${tx("Morning notes")}</b></div><div>- ${tx("ship the settings window")}</div><div>if (a != b) =&gt; x -&gt; y</div><div>\`let n = 42;\` // 0O 1lI</div></div><div class="fs-prev"><h3>${tx("Morning notes")}</h3><p>${tx("Ship the settings window, then call {code} done.", { code: "<code>a != b</code>" })}</p></div></div>`;
  if (r.type === "slide") return `<div class="slide"><input type="range" data-slide="${r.key}" min="${r.min}" max="${r.max}" step="${r.step}" value="${v}" aria-label="${r.label}" style="--p:${((v - r.min) / (r.max - r.min)) * 100}%"><output>${r.fmt(v)}</output></div>`;
  if (r.type === "switch") return `<button class="switch" role="switch" data-toggle="${r.key}" aria-checked="${v}" aria-label="${r.label}"></button>`;
  if (r.type === "resetAppearance") return `<button class="btn quiet" id="appearance-reset">${tx("Reset")}</button>`;
  if (r.type === "reset") return `<button class="btn quiet" id="s-reset">${tx("Reset…")}</button>`;
  if (r.type === "vault") return `<button class="btn quiet" id="s-vault">${tx("Change folder…")}</button>`;
  if (r.type === "welcome") return `<button class="btn quiet" id="s-welcome">${esc(OB_TEXT.settingsRowBtn)}</button>`;
  if (r.type === "hotkey") {
    const a = ACTIONS.find((x) => x.id === r.id);
    const rec = HK.recording === r.id;
    const custom = HK.custom[r.id] !== undefined;
    return `<span class="hk">${custom ? `<button class="icon-btn hk-reset" data-hk-reset="${r.id}" aria-label="${esc(tx("Reset {name} to default", { name: tx(a.label) }))}" title="${tx("Reset")}">${icon("restore", 15)}</button>` : ""}<button class="hk-btn${rec ? " rec" : ""}" data-hk="${r.id}" aria-label="${esc(tx("Change shortcut for {name}", { name: tx(a.label) }))}">${rec ? tx("Press keys…") : keysHtml(keysOf(a))}</button></span>`;
  }
  if (r.type === "hkreset") return `<button class="btn quiet" id="hk-reset-all">${tx("Restore…")}</button>`;
  if (r.type === "keys") return `<span class="keys">${r.keys.split("+").map((p) => (p === "Mod" ? prettyKeys("Mod")[0] : p === "click" ? tx("Click") : p === "drag" ? tx("Drag") : p === "Alt" || p === "Shift" ? prettyKeys(p)[0] : p)).map((k) => `<kbd>${esc(k)}</kbd>`).join("")}</span>`;
  if (r.type === "text") return `<span class="s-value">${esc(r.text)}</span>`;
  return "";
}

// Icon + tint per setting; unknown rows fall back to their control type.
const ROW_ICON = {
  language: ["globe", 1], defaultMode: ["split", 1], transparency: ["drop", 2], glass: ["sliders", 2], animations: ["sparkle", 3],
  theme: ["palette", 4], appearance: ["contrast", 4], codeTheme: ["code", 4],
  fontSize: ["type", 0], lineHeight: ["ruler", 0], ligatures: ["arrowRight", 0], previewSize: ["type", 0], previewLineHeight: ["ruler", 0],
  lineNumbers: ["listNum", 1], activeLine: ["activeLine", 1], wordWrap: ["wrap", 1], spellcheck: ["spell", 3],
  vim: ["keyboard", 2], editorWidth: ["width", 1], scrollPastEnd: ["scrollEnd", 1], stickyHeading: ["hash", 1], cursorStyle: ["caret", 1], cursorBlink: ["clock", 1],
  cursorMotion: ["sparkle", 1], cursorSpeed: ["clock", 1], modeColors: ["palette", 2], landingFlash: ["activeLine", 2], glidingText: ["sliders", 2],
  tabSize: ["tabKey", 2], indentWithTabs: ["indent", 2], autoPair: ["braces", 3], continueLists: ["bullets", 3], pasteUrlAsLink: ["link", 3], blockHandle: ["grip", 2],
  previewWidth: ["width", 4], previewCodeNumbers: ["listNum", 4], previewProgress: ["tasks", 4],
  ...SEASON_ROW_ICONS,
  ...VIM_ROW_ICONS,
};
const TYPE_ICON = { hotkey: ["keyboard", 2], keys: ["keyboard", 0], vault: ["folder", 1], reset: ["restore", 3], hkreset: ["restore", 3], text: ["info", 4], dd: ["type", 0], welcome: ["sparkle", 3] };
const rowGlyph = (r) => {
  const [name, hue] = (r.glyph && [r.glyph, 2]) || ROW_ICON[r.key] || TYPE_ICON[r.type] || ["sliders", 0];
  return `<span class="s-ico" style="--hue:var(--tag-${hue})">${icon(name, 16)}</span>`;
};

/** Row with label, hint, section and option labels translated for the current language. */
function loc(r) {
  const o = { ...r };
  for (const k of ["label", "hint", "section"]) if (typeof r[k] === "string") o[k] = tx(r[k]);
  if (r.options) o.options = r.options.map((x) => (typeof x[1] === "string" ? [x[0], tx(x[1]), ...x.slice(2, 3), ...(x[3] ? [tx(x[3])] : [])] : x));
  return o;
}

function rowHtml(r0, cur) {
  const r = loc(r0);
  if (r.section) return `<div class="s-section">${r.section}</div>`;
  const hint = r.type === "hotkey" && HK.error && HK.recording === r.id ? `<span class="s-hint plg-err">${esc(HK.error)}</span>` : r.type === "vault" ? `<span class="s-hint s-path" id="s-vault-path">${esc(PREF.vault)}</span>` : r.hint ? `<span class="s-hint">${r.hint}</span>` : "";
  if (r.type === "sample") return `<div class="s-block">${controlFor(r, cur)}</div>`;
  if (r.type === "vimrc") return `<div class="s-block s-vimrc"><div class="s-label">${rowGlyph(r)}<span class="s-text">${esc(r.label)}${hint}</span></div><div data-vimrc></div></div>`;
  if (r.type === "themes") return `<div class="s-block">${controlFor(r, cur)}</div>`;
  const stack = r.sub ? " sub" : "";
  return `<div class="s-row${stack}"><div class="s-label">${r.sub ? "" : rowGlyph(r)}<span class="s-text">${r.label}${hint}</span></div>${controlFor(r, cur)}</div>`;
}

function renderCats() {
  const searching = PREF.q.trim() !== "";
  const cur = groupOf(PREF.cat);
  $("pref-cats").innerHTML = CATS.map((c) => {
    const g = groupOf(c.id);
    if (g && g.cats[0] !== c.id && CATS.some((x) => x.id === g.cats[0])) return "";   // one entry per group, at its first page's place
    if (g) return `<button class="pref-cat" role="tab" data-cat="${lastInGroup(g)}" aria-selected="${!searching && cur === g}">${icon(g.icon, 22)}<span>${esc(tx(g.label))}</span></button>`;
    return `<button class="pref-cat" role="tab" data-cat="${c.id}" aria-selected="${!searching && c.id === PREF.cat}">${icon(c.icon, 22)}<span>${esc(tx(c.label))}</span></button>`;
  }).join("");
  const tabs = $("pref-tabs"), g = !searching && cur;
  tabs.hidden = !g;
  // the web build drops some pages of a group, so only the ones that exist get a tab
  tabs.innerHTML = g ? g.cats.filter((id) => catOf(id)).map((id) => `<button role="tab" data-cat="${id}" aria-selected="${id === PREF.cat}">${esc(tx(catOf(id).label))}</button>`).join("") : "";
  reveal($("pref-cats").querySelector('[aria-selected="true"]'));
}

function endPreview() {
  if (!themeDraft) return;
  themeDraft = undefined;
  applyAppearance();
}

function renderSettings({ animate = false } = {}) {
  endPreview();
  const cur = settings.get();
  const body = $("settings-body");
  const keep = body.scrollTop;
  const q = PREF.q.trim().toLowerCase();
  const sampleHost = $("appearance-preview");
  sampleHost.hidden = true;
  sampleHost.replaceChildren();
  let html = "", title = "";
  if (q) {
    title = tx("Search");
    const hits = ROWS.filter((r) => !r.section && r.type !== "sample" && (!r.when || r.when(cur)) && `${tx(r.label)} ${tx(r.hint || "")} ${r.keys || ""} ${r.text || ""}`.toLowerCase().includes(q));
    html = hits.length
      ? CATS.map((c) => {
          const rows = hits.filter((r) => r.cat === c.id);
          return rows.length ? `<div class="s-section">${esc(tx(c.label))}</div>` + rows.map((r) => rowHtml(r, cur)).join("") : "";
        }).join("")
      : `<div class="s-empty">${esc(tx("Nothing matches “{q}”.", { q: PREF.q.trim() }))}</div>`;
  } else {
    title = tx((groupOf(PREF.cat) || catOf(PREF.cat)).label);
    html = ROWS.filter((r) => r.cat === PREF.cat && (!r.when || r.when(cur))).map((r) => rowHtml(r, cur)).join("");
    if (PREF.cat === "appearance") {
      const sample = { folder: "Studio/Projects", title: "Planning the spring exhibition", pinned: true,
        tags: ["Design"], tasksDone: 2, tasksTotal: 5, status: 1, modified: Date.now() - 720000, created: Date.now() - 86400000,
        excerpt: "Review the floor plan and choose a paper stock for the exhibition catalogue." };
      sampleHost.innerHTML = noteRow(sample, true);
      sampleHost.hidden = false;
    }
    if (PREF.cat === "plugins") {
      const token = (PREF.agentsToken = (PREF.agentsToken || 0) + 1);
      const d = PREF.detail;
      const page = d ? (d.startsWith("ext:") ? Promise.resolve(extensionDetailHtml(d.slice(4))) : pluginDetailHtml(d.slice(4))) : pluginsPageHtml().then((h) => ({ title: null, html: extensionsPageHtml() + h }));
      page.then((r) => {
        if (token !== PREF.agentsToken || PREF.cat !== "plugins" || PREF.q.trim()) return;
        if (!r) { PREF.detail = null; return renderSettings(); }   // plugin vanished
        body.innerHTML = r.html;
        body.dataset.view = d || "list";
        mountExtEditors(body);
        body.scrollTop = PREF.scrollTo ?? keep;   // keep the position: toggling a setting must not jump to the top
        PREF.scrollTo = null;
      });
    }
    if (PREF.cat === "agents") {
      const token = (PREF.agentsToken = (PREF.agentsToken || 0) + 1);
      agentsPageHtml().then((h) => { if (token === PREF.agentsToken && PREF.cat === "agents" && !PREF.q.trim()) body.innerHTML = h; });
    }
  }
  $("pref-title").textContent = title;
  // Plugins/Agents fill the body asynchronously. Clearing it first would reset the scroll position, so keep the old content until the new arrives.
  const inPlace = !q && PREF.cat === "plugins" && body.dataset.cat === "plugins" && !animate;
  if (!inPlace) body.innerHTML = html;
  body.dataset.cat = q ? "" : PREF.cat;
  const rcHost = body.querySelector("[data-vimrc]");
  if (rcHost && !rcHost.firstChild) mountVimrc(rcHost, { value: cur.vimrc, onChange: (text) => { PREF.sliding = true; settings.set({ vimrc: text }); PREF.sliding = false; } });
  if (!q && PREF.cat === "plugins" && !inPlace) body.dataset.view = "";
  if (!q && PREF.cat === "templates") templates.templateSettings(body, templateContext());
  if (!q && PREF.cat === "activity") statsPage(body, S.notes);
  if (!q && PREF.cat === "backup") backupPage(body);
  if (!q && PREF.cat === "sync") syncPage(body);
  if (!q && PREF.cat === "shares") sharesPage(body, { openAccount: openAccountPage });
  if (!q && PREF.cat === "vaults") vaultsPage(body, { ask: askText, pick: pickVault, switched: (p) => { closeSettings(); flush().then(() => afterVaultSwitch(p)); } });
  if (!q && PREF.cat === "about") updatesPage(body);
  body.classList.remove("enter");
  if (animate) { void body.offsetWidth; body.classList.add("enter"); }
  body.scrollTop = animate ? 0 : keep;
  renderCats();
}

function setCat(id) {
  HK.recording = null; HK.error = "";
  PREF.cat = id; PREF.q = ""; $("pref-search").value = ""; PREF.detail = null;
  localStorage.setItem("pref.cat", id);
  rememberInGroup(id);
  renderSettings({ animate: true });
}

let settingsFrom = null;
async function openSettings() {
  closePalette();
  closeMenu();
  settingsFrom = document.activeElement;
  PREF.q = ""; $("pref-search").value = ""; PREF.detail = null;
  PREF.vault = PREF.vault || (await api.vaultPath().catch(() => ""));
  renderSettings();
  const el = $("settings");
  el.classList.remove("out");
  el.hidden = false;
  if (settings.get().vimNavigation) zoneFocus("prefs");
}
function closeSettings() {
  endPreview();
  HK.recording = null; HK.error = "";
  const el = $("settings");
  if (el.hidden || el.classList.contains("out")) return;
  const done = () => { el.hidden = true; el.classList.remove("out"); (settingsFrom && document.contains(settingsFrom) ? settingsFrom : editor?.view?.contentDOM)?.focus?.(); };
  if (document.documentElement.dataset.motion === "off") return done();
  el.classList.add("out");
  setTimeout(done, 130);
}
const settingsOpen = () => !$("settings").hidden && !$("settings").classList.contains("out");

function wireHotkeys() {
  const body = $("settings-body");
  const stop = () => { HK.recording = null; HK.error = ""; renderSettings(); };
  const save = () => { localStorage.setItem("hotkeys.v1", JSON.stringify(HK.custom)); shortcutTitles(); };
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-hk]");
    if (b) { HK.recording = HK.recording === b.dataset.hk ? null : b.dataset.hk; HK.error = ""; renderSettings(); return; }
    const r = e.target.closest("[data-hk-reset]");
    if (r) { delete HK.custom[r.dataset.hkReset]; save(); renderSettings(); return; }
    if (e.target.closest("#hk-reset-all")) { HK.custom = {}; save(); renderSettings(); }
  });
  window.addEventListener("keydown", (e) => {
    if (!HK.recording) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape") return stop();
    const combo = comboOf(e);
    if (!combo) { if (!["Meta", "Control", "Shift", "Alt"].includes(e.key)) { HK.error = tx("Include {key} so it does not clash with typing.", { key: isMac ? "⌘ or ⌃" : "Ctrl" }); renderSettings(); } return; }
    if ([...RESERVED].some((r) => r.toLowerCase() === combo.toLowerCase())) { HK.error = tx("Reserved for copy, paste and system actions."); renderSettings(); return; }
    const clash = ACTIONS.find((x) => x.id !== HK.recording && keysOf(x).toLowerCase() === combo.toLowerCase());
    if (clash) { HK.error = tx("Already used by “{name}”.", { name: tx(clash.label) }); renderSettings(); return; }
    if (combo.toLowerCase() === ACTIONS.find((x) => x.id === HK.recording).keys.toLowerCase()) delete HK.custom[HK.recording]; else HK.custom[HK.recording] = combo;
    save(); stop();
  }, true);
}

function wireSettings() {
  wireHotkeys();
  wireAgentsPage($("settings-body"), () => renderSettings());
  wirePluginsPage($("settings-body"), () => renderSettings(), { ask: askText });
  wireExtensionsPage($("settings-body"), () => renderSettings());
  // Plugin / extension detail pages: gear opens one, the arrow returns to the list at the old scroll position.
  $("settings-body").addEventListener("click", (e) => {
    const body = $("settings-body");
    const open = e.target.closest("[data-open-detail]");
    if (open) { PREF.listScroll = body.scrollTop; PREF.detail = open.dataset.openDetail; PREF.scrollTo = 0; renderSettings({ animate: true }); return; }
    if (e.target.closest("[data-detail-back]")) { PREF.detail = null; PREF.scrollTo = PREF.listScroll || 0; renderSettings({ animate: true }); }
  });
  $("settings-close").innerHTML = icon("close");
  $("pref-search-icon").innerHTML = icon("search", 16);
  $("settings").addEventListener("mousedown", (e) => { if (e.target === $("settings")) closeSettings(); });
  $("settings-close").onclick = closeSettings;
  $("pref-cats").addEventListener("click", (e) => { const b = e.target.closest("[data-cat]"); if (b) setCat(b.dataset.cat); });
  $("pref-tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-cat]"); if (b) setCat(b.dataset.cat); });
  $("pref-cats").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const entries = [...$("pref-cats").querySelectorAll("[data-cat]")];
    const at = entries.findIndex((b) => b.getAttribute("aria-selected") === "true");
    const next = entries[(Math.max(at, 0) + (e.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length];
    setCat(next.dataset.cat);
    $("pref-cats").querySelector('[aria-selected="true"]')?.focus();
  });
  $("pref-search").addEventListener("input", (e) => { PREF.q = e.target.value; renderSettings({ animate: false }); });
  $("pref-search").addEventListener("keydown", (e) => {
    if (e.key === "Escape" && PREF.q) { e.stopPropagation(); PREF.q = ""; e.target.value = ""; renderSettings({ animate: true }); }
    if (e.key === "ArrowDown") { e.preventDefault(); $("pref-cats").querySelector("[aria-selected=true], .pref-cat")?.focus(); }
  });
  const body = $("settings-body");
  let armed = 0;
  body.addEventListener("input", (e) => {
    const tx = e.target.closest("[data-text]");
    if (tx) { PREF.sliding = true; settings.set({ [tx.dataset.text]: tx.value }); PREF.sliding = false; return; }
    const sl = e.target.closest("[data-slide]");
    if (!sl) return;
    const row = ROWS.find((r) => r.key === sl.dataset.slide);
    const v = Number(sl.value);
    PREF.sliding = true;
    settings.set({ [row.key]: v });
    PREF.sliding = false;
    sl.style.setProperty("--p", ((v - row.min) / (row.max - row.min)) * 100 + "%");
    sl.parentElement.querySelector("output").textContent = row.fmt(settings.get()[row.key]);
  });
  body.addEventListener("click", (e) => {
    if (e.target.id === "theme-new" || e.target.id === "theme-edit") {
      const id = e.target.id === "theme-edit" ? settings.get().theme : undefined;
      $("pref-title").textContent = id ? tx("Edit theme") : tx("New theme");
      editTheme(body, id, S.theme, draft => {
        themeDraft = draft;
        if (S.theme === draft.base) applyTheme(settings.get().theme, document.documentElement, draft);
        else applyAppearance();
      }, theme => {
        themeDraft = undefined;
        if (theme && theme !== settings.get().theme) settings.set({ theme });
        else { applyAppearance(); renderSettings(); }
      });
      return;
    }
    const dd = e.target.closest("[data-dd]");
    if (dd) {
      const row = ROWS.find((r) => r.key === dd.dataset.dd);
      const cur = settings.get()[row.key];
      const groups = [];
      for (const o of row.options) { if (o[3] && !groups.includes(o[3])) { groups.push(o[3]); } }
      const items = [];
      for (const o of row.options) {
        if (o[3] && !items.some((i) => i.head === tx(o[3]))) items.push({ head: tx(o[3]) });
        items.push({ label: tx(o[1]), font: o[2] || "", checked: String(o[0]) === String(cur), run: () => settings.set({ [row.key]: row.num ? Number(o[0]) : o[0] }) });
      }
      showMenu(dd, items, { width: Math.max(220, dd.offsetWidth) });
      return;
    }
    if (e.target.id === "appearance-reset") return settings.set(appearanceDefaults);
    const seg = e.target.closest("[data-set]");
    const tog = e.target.closest("[data-toggle]");
    if (seg) settings.set({ [seg.dataset.set]: seg.dataset.v });
    else if (tog) settings.set({ [tog.dataset.toggle]: !settings.get()[tog.dataset.toggle] });
    else if (e.target.id === "s-vault") { closeSettings(); pickVault(); }
    else if (e.target.id === "s-welcome") { closeSettings(); onboarding.open(); }
    else if (e.target.id === "s-reset") {
      const b = e.target;
      if (armed) { clearTimeout(armed); armed = 0; settings.reset(); return; }
      b.textContent = tx("Click again to reset"); b.classList.add("danger");
      armed = setTimeout(() => { armed = 0; b.textContent = tx("Reset…"); b.classList.remove("danger"); }, 2500);
    }
  });
}

function showVimMode(mode) {
  const b = $("vim-badge");
  b.hidden = !mode;
  if (mode) { b.dataset.mode = mode; b.textContent = mode.toUpperCase(); }
}

/** The next note in the list, around the ends (Vim's `:bn`). */
function cycleNote(delta) {
  const list = visible(), i = list.findIndex((n) => n.id === S.current);
  const next = list[(((i + delta) % list.length) + list.length) % list.length];
  return next && openNote(next.id);
}

// What Vim commands can do in the app (web/js/vim/actions.js lists the fallbacks for what is not here yet).
const vimActions = {
  currentNote: () => S.current,
  notes: () => S.notes.filter((n) => !n.trashed).map((n) => ({ id: n.id, title: n.title, folder: n.folder })),
  openNote: (id) => openNote(id), openWiki, openUrl: openSafeUrl, newNote, save: saveNow,
  search: (query) => openVaultSearch({ query }),
  stepNote, leaveEditor: () => zoneFocus("list"),
  focusZone: (dir) => ("hk".includes(dir) ? zoneFocus("list") : zoneFocus("edit")),
  // tabs and side by side; with a single tab `gt` and `:bn` walk the note list instead
  nextTab: (n) => (tabs.model.list.length > 1 ? panes.next() : cycleNote(n)),
  prevTab: (n) => (tabs.model.list.length > 1 ? panes.previous() : cycleNote(-n)),
  goTab: (n) => { const t = tabs.model.list[n - 1]; return t && tabs.activate(t); },
  closeTab: () => (tabs.model.list.length > 1 ? panes.close() : zoneFocus("list")),
  newTab: () => panes.pick(), openInNewTab: (id) => panes.openInNewTab(id), openInSplit: (id) => panes.openToSide(id),
  splitRight: () => (tabs.model.peer ? null : tabs.model.list.length > 1 ? panes.openToSide() : tabs.pickSide()),
  focusPane: (dir) => {
    const { peer, side } = tabs.model;
    if (peer && !tabs.ui.narrow() && (dir === "next" || dir === (side === "left" ? "l" : "h"))) return tabs.otherPane();
    return vimActions.focusZone(dir);
  },
  commands: () => {
    const all = new Map(ACTIONS.map((a) => [a.id, tx(a.label)]));
    for (const c of paletteCommands()) if (!all.has(c.id)) all.set(c.id, c.title);
    return [...all].map(([id, title]) => ({ id, title }));
  },
  run: (id) => (ACTIONS.find((a) => a.id === id) || paletteCommands().find((c) => c.id === id))?.run?.(),
};
const paletteCommands = () => paletteItems("", false).filter((c) => c.type === PALETTE_TEXT.typeCommand);

// ── Wiring ────────────────────────────────────────────────
// Keyboard focus lives on stable containers. Rows can be replaced during a save.
const zones = {
  side: ["sidebar", N("Sidebar"), "#nav [data-nav]"],
  list: ["rows", N("Notes"), "#rows [data-id]"],
  edit: ["scroller", N("Editor")],
  cats: ["pref-cats", N("Categories"), "#pref-cats [data-cat]"],
  prefs: ["settings-body", N("Settings"), "#settings-body .s-row, #settings-body .theme-card"],
  picker: ["palette-list", N("Picker")],
  menu: ["menu", N("Menu"), "#menu .menu-item"],
};
const navKeys = { zone: "list", index: 0, pending: "", timer: null };
let lastTrash = null;
let lastTrashTabbed = false; // the trashed note had a tab of its own: undo brings it back in one
const clampIndex = (i, length) => Math.max(0, Math.min(i, length - 1));
const zoneRows = z => zones[z][2] ? [...document.querySelectorAll(zones[z][2])] : [];

function shortcutTitles() {
  const ids = { sidebar: "sidebar", "sidebar-open": "sidebar", settings: "settings", new: "new", focus: "focus",
    back: "back", forward: "forward", pin: "pin", tags: "tags" };
  for (const [btn, action] of Object.entries(ids)) {
    const el = $("btn-" + btn);
    el.title = [el.getAttribute("aria-label"), hotHint(action)].join("  ");
  }
  for (const el of $("modes").children) el.title = [el.getAttribute("aria-label"), hotHint(el.dataset.mode === "source" ? "edit" : el.dataset.mode)].join("  ");
  $("filter").title = hotHint("search");
}

function toggleList() {
  const app = $("app");
  if (app.classList.contains("focus")) toggleFocus();
  document.querySelector(".list").inert = app.classList.toggle("no-list");
}
function searchList() {
  closeVaultSearch();
  zoneFocus("list");
  $("filter").focus();
  $("filter").select();
}
async function saveNow() {
  if (S.current == null) return;
  await flush();
  if (S.dirty) return;
  setState("Saved");
  if ($("app").matches(".no-sidebar, .focus")) {
    const notice = document.createElement("span");
    notice.className = "vim-badge save-notice";
    notice.setAttribute("role", "status");
    notice.textContent = $("save-state").textContent;
    document.querySelector(".save-notice")?.remove();
    document.body.append(notice);
    setTimeout(() => notice.remove(), 1200);
  }
}
function toggleTask() {
  if (S.current == null || byId(S.current)?.trashed) return;
  const view = editor.view;
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const match = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](?=\s|$)/.exec(line.text);
  if (!match) return;
  const from = line.from + match[1].length + 1;
  view.dispatch({ changes: { from, to: from + 1, insert: match[2] === " " ? "x" : " " } });
}

let requestedNote;
async function stepNote(delta, absolute = false) {
  const notes = visible();
  const i = notes.findIndex(n => n.id === (requestedNote ?? S.current));
  const next = notes[clampIndex(absolute ? delta : i + delta, notes.length)];
  if (!next) return;
  requestedNote = next.id;
  try { await openNote(next.id); }
  finally { if (requestedNote === next.id) requestedNote = undefined; }
}

function paintZone() {
  const badge = $("zone-badge");
  if (!badge) return;
  const { zone, pending } = navKeys;
  badge.hidden = !settings.get().vimNavigation;
  document.querySelector(".vim-row")?.classList.remove("vim-row");
  document.querySelector(".vim-zone")?.classList.remove("vim-zone");
  if (badge.hidden) return;
  const host = $(zones[zone][0]);
  const typing = document.activeElement.matches("textarea,input:not([type=range]),[contenteditable=true]");
  const mode = zone === "edit" && editor.view.hasFocus && settings.get().vim ? $("vim-badge").textContent : typing ? "INPUT" : "NORMAL";
  const label = mode === "INPUT" || mode === "NORMAL" ? tx(mode) : mode;
  badge.dataset.mode = mode.toLowerCase();
  badge.replaceChildren(
    Object.assign(document.createElement("span"), { className: "zb-mode", textContent: label }),
    Object.assign(document.createElement("span"), { className: "zb-zone", textContent: tx(zones[zone][1]) }),
    ...(pending ? [Object.assign(document.createElement("kbd"), { className: "zb-keys", textContent: pending })] : []),
  );
  if (typing && zone !== "edit") return;
  host?.classList.add("vim-zone");
  if (["side","cats","prefs"].includes(zone)) {
    const rows = zoneRows(zone);
    navKeys.index = clampIndex(navKeys.index, rows.length);
    rows[navKeys.index]?.classList.add("vim-row");
  }
}
function pendingKeys(value = "") {
  clearTimeout(navKeys.timer);
  navKeys.pending = value;
  if (value) navKeys.timer = setTimeout(() => pendingKeys(), 900);
  paintZone();
}
function zoneFocus(zone) {
  if (zone === "list" || zone === "side") {
    const app = $("app");
    if (app.classList.contains("focus")) toggleFocus();
    if (zone === "list" && app.classList.contains("no-list")) toggleList();
    if (zone === "side" && app.classList.contains("no-sidebar")) toggleSidebar();
  }
  navKeys.zone = zone;
  navKeys.index = Math.max(0, zoneRows(zone).findIndex(el => el.matches("[aria-current=true],[aria-selected=true]")));
  const host = $(zones[zone][0]);
  host.tabIndex = -1;
  if (zone === "edit" && S.current != null && S.mode !== "preview") editor.focus();
  else host.focus({ preventScroll: true });
  pendingKeys();
  reveal(document.querySelector(".vim-row"));
}
function wireNavigation() {
  const badge = document.createElement("div");
  badge.className = "vim-badge";
  badge.id = "zone-badge";
  document.body.append(badge);
  const track = e => {
    const el = e.target;
    if (!settings.get().vimNavigation) return;
    const z = Object.keys(zones).find(k => $(zones[k][0])?.contains(el))
      || (el.closest(".list") ? "list" : el.closest(".pane") ? "edit" : el.closest("#settings") ? "prefs" : el.closest("#palette") ? "picker" : null);
    if (!z) return;
    if (navKeys.zone !== z) navKeys.index = 0;
    navKeys.zone = z;
    const i = zoneRows(z).findIndex(row => row.contains(el));
    if (i >= 0) navKeys.index = i;
    pendingKeys();
  };
  document.addEventListener("focusin", track);
  document.addEventListener("pointerdown", track);
  settings.subscribe((cur, changed) => {
    if (!("vimNavigation" in changed)) return;
    if (cur.vimNavigation && settingsOpen()) zoneFocus("prefs");
    else paintZone();
  });
  const observer = new MutationObserver(paintZone);
  for (const id of ["nav","settings-body","pref-cats","vim-badge"]) observer.observe($(id), { childList: true });
  paintZone();
}

const VIM_HELP = [
  [N("Move"), [["j / k", N("Next / previous row")], ["g g / G", N("First / last row")], ["5 j", N("Five rows (any count)")], ["Ctrl-d / Ctrl-u", N("Half page down / up")]]],
  [N("Panes"), [["h / l", N("Fold, or change pane")], ["Tab / Shift-Tab", N("Cycle panes")], ["Ctrl-w h/j/k/l", N("Jump to a pane")], ["Ctrl-[", N("Back to the list")]]],
  [N("Notes"), [["Enter / o", N("Open")], ["n / N", N("New note / notebook")], ["r", N("Rename")], ["p", N("Pin")], ["m", N("Move")], ["s", N("Status")], ["t", N("Add tag")], ["d d / x", N("Trash")], ["u", N("Restore")]]],
  [N("Find and settings"), [["/", N("Search")], ["Esc", N("Leave input")], ["g t / g T", N("Settings category")], ["Space", N("Toggle")]]],
];
function navigationDialog(trash = false) {
  const id = S.current;
  if (trash && (!byId(id) || byId(id).trashed)) return;
  const dialog = document.createElement("dialog");
  dialog.className = "key-help";
  const title = document.createElement("h3");
  title.textContent = trash ? tx("Move this note to Trash?") : tx("Vim navigation");
  const body = document.createElement("div");
  body.className = "kh-body";
  if (trash) { body.className = "kh-text"; body.textContent = byId(id).title; }
  else for (const [heading, rows] of VIM_HELP) {
    const sec = document.createElement("section");
    const h = document.createElement("h4");
    h.textContent = tx(heading);
    sec.append(h);
    for (const [keys, what] of rows) {
      const row = document.createElement("div");
      row.className = "kh-row";
      const k = document.createElement("span");
      k.className = "kh-keys";
      keys.split(" ").forEach((cap) => {
        if (cap === "/" && keys !== "/") { k.append(Object.assign(document.createElement("i"), { textContent: cap === "/" ? "/" : "›" })); return; }
        k.append(Object.assign(document.createElement("kbd"), { textContent: cap }));
      });
      const w = document.createElement("span");
      w.className = "kh-what";
      w.textContent = tx(what);
      row.append(k, w);
      sec.append(row);
    }
    body.append(sec);
  }
  const button = document.createElement("button");
  button.className = "btn primary";
  button.textContent = trash ? tx("Move to Trash") : tx("Close");
  button.onclick = () => {
    dialog.close();
    if (trash && S.current === id && !byId(id)?.trashed) toggleTrash();
  };
  dialog.append(title, body);
  if (trash) {
    const cancel = document.createElement("button");
    cancel.className = "btn quiet";
    cancel.textContent = tx("Cancel");
    cancel.onclick = () => dialog.close();
    dialog.append(cancel);
    button.autofocus = true;
  }
  dialog.append(button);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
async function undoTrash() {
  const id = lastTrash;
  if (id == null || !byId(id)?.trashed) return;
  await api.restore(id);
  lastTrash = null;
  await refreshAll();
  if (!visible().some(n => n.id === id)) await pickNav("all");
  await openNote(id, { newTab: lastTrashTabbed });
}

function changeZone(dir, wrap = false) {
  const order = settingsOpen() ? ["cats","prefs"] : ["side","list","edit"];
  const i = order.indexOf(navKeys.zone) + dir;
  zoneFocus(order[wrap ? (i + order.length) % order.length : clampIndex(i, order.length)]);
}
function adjustPreference(row, dir) {
  const slider = row?.querySelector("[data-slide]");
  if (slider) {
    slider.stepUp(dir);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  const active = row?.querySelector("[data-set][aria-selected=true]");
  (dir > 0 ? active?.nextElementSibling : active?.previousElementSibling)?.click();
}
function navigationKey(e) {
  if (!settings.get().vimNavigation || e.metaKey || e.altKey || !$("agents-panel").hidden || themeDraft) return false;
  const target = e.target.closest ? e.target : document.activeElement;
  const k = e.key;

  if (leaderActive() && !target.closest(".cm-content")) return leaderKeydown(e);
  const z = $("menu") ? "menu" : P.open ? "picker"
    : settingsOpen() ? (navKeys.zone === "cats" ? "cats" : "prefs")
    : navKeys.zone;
  const cm = target.closest(".cm-content");
  const modal = ["picker","menu"].includes(z);
  const prior = navKeys.pending;
  if (["Control","Shift","Alt","Meta"].includes(k)) return false;
  if (prior) pendingKeys();
  if (prior === "⌃w" && /^[hjkl]$/.test(k)) {
    changeZone("hk".includes(k) ? -1 : 1);
    return true;
  }
  if (!cm && target.closest("input:not([type=range]),textarea,select,[contenteditable=true]")) {
    if (k === "Tab" && z === "picker") { zoneFocus("picker"); return true; }
    if (k !== "Escape" || z === "menu" || target === $("title") || target.closest(".cm-editor")) return false;
    zoneFocus(z);
    return true;
  }
  if (!modal && e.ctrlKey && k === "w") { pendingKeys("⌃w"); return true; }
  if (cm) {
    if (k === "Tab" && settings.get().vim && $("vim-badge").dataset.mode === "normal") {
      changeZone(e.shiftKey ? -1 : 1, true);
      return true;
    }
    if ((e.ctrlKey && k === "[") || (k === "Escape" && prior === "Esc")) { zoneFocus("list"); return true; }
    if (k === "Escape") {
      if ($("app").classList.contains("focus")) toggleFocus();
      if (!settings.get().vim || $("vim-badge").dataset.mode === "normal") pendingKeys("Esc");
    }
    return false;
  }
  if (e.ctrlKey && !["d","u"].includes(k)) return false;
  if (k === "Escape") {
    if (prior) return true;
    if (z === "edit") { zoneFocus("list"); return true; }
    return false;
  }
  if ((z === "list" || z === "side") && !prior && leaderKeydown(e)) return true;
  if (k === "?") { navigationDialog(); return true; }
  if (k === "Tab") {
    if (z === "picker") { $("palette-q").focus(); return true; }
    if (modal) return false;
    changeZone(e.shiftKey ? -1 : 1, true);
    return true;
  }
  if (k === "/" && z !== "menu") {
    if (P.open) $("palette-q").focus();
    else if (settingsOpen()) $("pref-search").focus();
    else searchList();
    return true;
  }
  if (/^[0-9]$/.test(k)) { pendingKeys((prior + k).slice(-5)); return true; }
  const count = parseInt(prior, 10) || 1;
  if (k === "g" && !prior.endsWith("g")) { pendingKeys(prior + k); return true; }
  if (settingsOpen() && prior.endsWith("g") && (k === "t" || k === "T")) {
    const i = CATS.findIndex(c => c.id === PREF.cat);
    setCat(CATS[(i + (k === "t" ? count : -count) % CATS.length + CATS.length) % CATS.length].id);
    zoneFocus("prefs");
    return true;
  }
  const rows = zoneRows(z);
  const row = rows[navKeys.index];
  const host = $(zones[z][0]);
  const first = k === "g" && prior.endsWith("g");
  if (first || k === "G" || k === "j" || k === "k" || e.ctrlKey) {
    const lineHeight = parseFloat(getComputedStyle(host).fontSize);
    const height = z === "edit" ? lineHeight : (z === "picker" ? host.querySelector(".p-row") : row)?.offsetHeight || host.firstElementChild?.offsetHeight || 1;
    const step = count * (e.ctrlKey ? Math.max(1, Math.floor(host.clientHeight / height / 2)) : 1);
    const delta = ["j","d"].includes(k) ? step : -step;
    const index = i => first ? count - 1 : k === "G" ? (prior ? count - 1 : Infinity) : i + delta;
    if (z === "list") stepNote(index(0), first || k === "G");
    else if (z === "picker") { P.index = clampIndex(index(P.index), P.items.length); renderPalette(); }
    else if (z === "edit") scrollToY(host, first ? 0 : k === "G" ? host.scrollHeight : destination(host) + delta * lineHeight);
    else {
      navKeys.index = clampIndex(index(navKeys.index), rows.length);
      const next = rows[navKeys.index];
      if (z === "menu") next?.focus();
      else if (z === "cats" && next) setCat(next.dataset.cat);
      paintZone();
      reveal(document.querySelector(".vim-row"));
    }
    return true;
  }
  if (k === "Enter" || k === "o" || k === " ") {
    if (z === "picker") runPalette(P.index, e.shiftKey && k === "Enter" ? "shift" : "default");
    else if (z === "list") zoneFocus("edit");
    else if (z === "cats") { row?.click(); zoneFocus("prefs"); }
    else if (z === "prefs") {
      const control = row?.querySelector("[data-hk], [data-toggle]") || row?.querySelector("button,input") || row;
      if (control?.matches("input")) control.focus(); else control?.click();
    } else if (z === "menu") target.click();
    else if (z === "side") row?.click();
    else return false;
    return true;
  }
  if (modal) return false;
  if (k === "h" || k === "l") {
    const dir = k === "h" ? -1 : 1;
    const fold = row?.querySelector(".tree-fold");
    if (z === "prefs" && row?.querySelector("[data-slide],[data-set]")) adjustPreference(row, dir);
    else if (fold && (fold.getAttribute("aria-expanded") === "true") === (dir < 0)) fold.click();
    else changeZone(dir);
    return true;
  }
  if (settingsOpen()) return false;
  if (k === "d" && prior !== "d") { pendingKeys("d"); return true; }
  if (k === "x" || k === "d") navigationDialog(true);
  else if (k === "u") undoTrash();
  else if (k === "r") {
    if (z === "side" && row?.dataset.nav.startsWith("nb:")) renameNotebook(row, row.dataset.nav.slice(3));
    else { $("title").focus(); $("title").select(); }
  } else {
    const action = { n: "new", N: "book", p: "pin", m: "move-to", s: "status-pick", t: "addTag" }[k];
    if (!action) return false;
    ACTIONS.find(a => a.id === action).run();
  }
  return true;
}

function wire() {
  org.wire({ state: S, compare: compareFolders, render: renderNav, pick: pickNav, menu: showMenu, report: setState, refresh: () => syncExternal(true) });
  wireNotebookDrag();
  $("sort-chip").onclick = sortMenu;
  $("smart-save").innerHTML = icon("filter", 14) + `<span></span>`;
  const smartLabel = () => { $("smart-save").setAttribute("aria-label", SMART.save); $("smart-save").title = SMART.save; $("smart-save").lastChild.textContent = tx("Save search"); };
  smartLabel();
  onLanguageChange(smartLabel);
  $("smart-save").onclick = () => smart.edit(null, S.query);
  $("nav").addEventListener("contextmenu", (e) => {
    const b = e.target.closest("[data-nav^='smart:']");
    if (!b) return;
    e.preventDefault();
    smart.menu(b, b.dataset.nav.slice(6));
  });
  $("nav").addEventListener("contextmenu", (e) => {
    const b = e.target.closest("[data-nav^='nb:']");
    if (!b) return;
    e.preventDefault();
    const f = b.dataset.nav.slice(3);
    showMenu(b, [
      ...manageItems(b, f),
      { label: tx("Change icon…"), icon: icon("sparkle", 16), run: () => openIconPicker(b, f) },
      { label: tx("Change color…"), icon: icon("palette", 16), run: () => openColorPicker(b, "nb", f) },
      notebookIcon(f) && { label: tx("Default icon"), icon: icon("notebook", 16), run: () => { setNotebookIcon(f, null); renderNav(); renderList(); const cm = byId(S.current); if (cm) renderMeta(cm); } },
    ].filter(Boolean));
  });
  $("nav").addEventListener("contextmenu", (e) => {
    const b = e.target.closest("[data-nav^='tag:']");
    if (!b) return;
    e.preventDefault();
    const t = b.dataset.nav.slice(4);
    showMenu(b, [
      { label: tx("Change color…"), icon: icon("palette", 16), run: () => openColorPicker(b, "tag", t) },
      tagColorId(t) && { label: tx("Default color"), icon: icon("restore", 16), run: () => { setTagColor(t, null); renderNav(); renderList(); const cm = byId(S.current); if (cm) renderMeta(cm); } },
    ].filter(Boolean));
  });
  $("nav").addEventListener("click", async (e) => {
    const add = e.target.closest("#add-nb");
    if (add) return showMenu(add, createItems(add, S.nav.startsWith("nb:") ? S.nav.slice(3) : null));
    if (e.target.closest("#add-tag")) return tagMenu("add-tag");
    if (e.target.closest("#add-smart")) return smart.edit(null, S.query);
    if (e.target.closest(".tree-fold")) {
      const key = e.target.closest("[data-nav]").dataset.nav;
      S.fold[key] = !S.fold[key];
      rememberFolds();
      return renderNav();
    }
    const fold = e.target.closest("[data-sec-fold]");
    const srch = e.target.closest("[data-sec-search]");
    if (fold) { const id = fold.dataset.secFold; S.fold[id] = !S.fold[id]; rememberFolds(); renderNav(); return; }
    if (srch) {
      const id = srch.dataset.secSearch;
      if (id === "tag") { openTagPicker(); return; }
      if (id === "nb") { openNotebookPicker(); return; }
      renderNav();
      return;
    }
    const b = e.target.closest("[data-nav]");
    if (!b) return;
    if (b.dataset.nav === "templates") { openTemplates({ fresh: true }); return; }
    if (b.dataset.nav === "home" || b.dataset.nav === "tasks") { showView(b.dataset.nav); return; }
    pickNav(b.dataset.nav);
  });
  $("rows").addEventListener("click", (e) => { const b = e.target.closest(".row"); if (!b) return;
    const status = e.target.closest(".status");
    const m = byId(Number(b.dataset.id));
    if (status && !m.trashed) statusMenu(status, m);
    else if (mod(e)) tabs.open(m.id);
    else openNote(m.id); });
  $("rows").addEventListener("mousedown", (e) => { if (e.button === 1 && e.target.closest(".row")) e.preventDefault(); });
  $("rows").addEventListener("auxclick", (e) => { const b = e.target.closest(".row"); if (b && e.button === 1) { e.preventDefault(); tabs.open(Number(b.dataset.id)); } });
  $("rows").addEventListener("contextmenu", (e) => {
    const b = e.target.closest(".row");
    if (!b) return;
    e.preventDefault();
    const id = Number(b.dataset.id);
    const m = byId(id);
    if (!m) return;
    showMenu(b, [
      { label: TABS.openNew, icon: icon("plus", 15), run: () => tabs.open(id) },
      !tabs.ui.narrow() && { label: TABS.openSide, icon: icon("split", 15), run: () => tabs.openSide(id) },
      { sep: true },
      ...noteItems(m),
      shareItem(m),
      ...org.noteItems(id),
      !m.trashed && { shortcut: "move-to", label: PALETTE_TEXT.ctxMoveTo, icon: icon("folder", 15), run: () => openMovePicker({ noteId: id }) },
      !m.trashed && { shortcut: "status-pick", label: PALETTE_TEXT.ctxStatus, icon: icon("tasks", 15), run: () => openStatusPicker({ noteId: id }) },
      !m.trashed && { shortcut: "pin", label: m.pinned ? PALETTE_TEXT.ctxUnpin : PALETTE_TEXT.ctxPin, icon: icon("pin", 15), run: async () => { upsert(await api.setPinned(id, !m.pinned)); renderList(); renderChrome(); renderNav(); } },
      { sep: true },
      { shortcut: "trash", label: m.trashed ? PALETTE_TEXT.ctxRestore : PALETTE_TEXT.ctxTrash, icon: icon(m.trashed ? "restore" : "trash", 15), run: async () => { if (tabs.model.list.length < 2 && S.current !== id) await openNote(id); await toggleTrash(id); } },
    ].filter(Boolean));
  });
  $("backlinks").addEventListener("click", (e) => { const b = e.target.closest("[data-open]"); if (!b) return; if (mod(e)) tabs.open(Number(b.dataset.open)); else openNote(Number(b.dataset.open)); });

  $("btn-new").onclick = newNote;
  $("btn-empty-new").onclick = newNote;
  $("btn-sidebar").onclick = toggleSidebar;
  $("btn-sidebar-open").onclick = toggleSidebar;
  $("btn-focus").onclick = toggleFocus;
  $("btn-settings").onclick = openSettings;
  $("btn-graph").onclick = () => showGraph();
  $("btn-calendar").onclick = () => showCalendar();
  $("btn-back").onclick = () => go(-1);
  $("btn-forward").onclick = () => go(1);
  $("btn-pin").onclick = togglePin;
  $("btn-tags").onclick = () => openTagPicker();
  $("btn-more").onclick = () => {
    const m = byId(S.current);
    showMenu($("btn-more"), [
      { shortcut: "palette", label: tx("Command palette"), icon: icon("search", 15), run: () => openPalette() },
      ...noteItems(m),
      shareItem(m),
      m && !m.trashed && { shortcut: "move-to", label: PALETTE_TEXT.ctxMoveTo, icon: icon("folder", 15), run: () => openMovePicker({ noteId: m.id }) },
      m && !m.trashed && { shortcut: "status-pick", label: PALETTE_TEXT.ctxStatus, icon: icon("tasks", 15), run: () => openStatusPicker({ noteId: m.id }) },
      m && m.folder && { label: tx("Change notebook icon…"), icon: icon("sparkle", 15), run: () => openIconPicker($("btn-more"), m.folder) },
      m && !m.trashed && { shortcut: "template", label: tx("Insert template…"), icon: icon("notes", 15), run: openTemplates },
      { sep: true },
      { shortcut: "settings", label: tx("Settings…"), icon: icon("gear", 15), run: openSettings },
      m && { sep: true },
      m && { shortcut: "trash", label: m.trashed ? tx("Restore from Trash") : tx("Move to Trash"), icon: icon(m.trashed ? "restore" : "trash", 15), run: () => toggleTrash() },
    ].filter(Boolean), { align: "right" });
  };
  $("modes").addEventListener("click", (e) => { const b = e.target.closest("[data-mode]"); if (b) { extHost?.leave(); setMode(b.dataset.mode); } });

  installSearch($("filter"), S, applyFilter, () => {
    const f = visible()[0];
    if (f) { openNote(f.id); editor.focus(); }
  });

  const title = $("title");
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commitTitle().then(() => editor.focusStart()); } if (e.key === "Escape") { const m = byId(S.current); if (m) title.value = m.title; title.blur(); } });
  title.addEventListener("blur", commitTitle);

  $("meta").addEventListener("click", async (e) => {
    const m = byId(S.current);
    if (!m) return;
    if (e.target.closest("#status-btn")) {
      statusMenu(e.target.closest("#status-btn"));
    } else if (e.target.closest("#folder-btn")) {
      folderMenu(e.target.closest("#folder-btn"));
    } else if (e.target.closest("[data-untag]")) {
      const t = e.target.closest("[data-untag]").dataset.untag;
      upsert(await api.setTags(m.id, m.tags.filter((x) => x !== t)));
      renderMeta(byId(m.id)); renderNav(); renderList();
    } else if (e.target.closest("[data-tag]")) {
      pickNav("tag:" + e.target.closest("[data-tag]").dataset.tag);
    }
  });
  $("meta").addEventListener("focusin", e => {
    if (e.target.id === "tag-input") org.suggest(e.target, vaultTags(), byId(S.current)?.tags || []);
  });
  $("meta").addEventListener("keydown", async (e) => {
    if (e.target.id !== "tag-input" || e.isComposing) return;
    const m = byId(S.current);
    if (e.key === "Escape") { e.target.value = ""; e.target.blur(); }
    if (e.key === "Enter" && m) {
      const add = e.target.value.split(/[\s,]+/).map((t) => t.replace(/^#/, "")).filter(Boolean);
      if (!add.length) return;
      upsert(await api.setTags(m.id, [...new Set([...m.tags, ...add])]));
      renderMeta(byId(m.id)); renderNav(); renderList();
      $("tag-input").focus();
    }
  });

  // palette
  $("palette").addEventListener("mousedown", (e) => { if (e.target === $("palette")) closePalette(); });
  $("palette-back").addEventListener("click", () => { if (P.back) P.back(); });
  $("palette-list").addEventListener("click", (e) => {
    const b = e.target.closest(".p-row");
    if (!b) return;
    if (e.target.closest(".p-fold")) {
      const key = P.items[Number(b.dataset.i)].foldKey;
      S.fold[key] = !S.fold[key];
      rememberFolds();
      renderNav();
      P.index = Number(b.dataset.i);
      P.items = P.provider(P.q);
      renderPalette();
      $("palette-q").focus();
      return;
    }
    const mod = isMac ? e.metaKey : e.ctrlKey;
    runPalette(Number(b.dataset.i), mod ? "mod" : e.shiftKey ? "shift" : "default");
  });
  $("palette-q").addEventListener("input", (e) => {
    P.q = e.target.value;
    P.index = 0;
    P.items = P.provider(P.q);
    renderPalette();
  });
  $("palette-q").addEventListener("keydown", (e) => {
    const k = e.key;
    const lk = k.toLowerCase();
    const ctrlOnly = e.ctrlKey && !e.metaKey && !e.altKey;
    const move = (next) => {
      if (!P.items.length) return;
      P.index = Math.max(0, Math.min(P.items.length - 1, next));
      telescope.moveSelection(P.index);
      renderPaletteFooter();
      e.preventDefault();
      e.stopPropagation();
    };
    if (k === "ArrowDown" || (ctrlOnly && (lk === "n" || lk === "j"))) { move(P.index + 1); return; }
    if (k === "ArrowUp" || (ctrlOnly && (lk === "p" || lk === "k"))) { move(P.index - 1); return; }
    if (k === "Home") { move(0); return; }
    if (k === "End") { move(P.items.length - 1); return; }
    if (k === "PageDown") { move(P.index + 8); return; }
    if (k === "PageUp") { move(P.index - 8); return; }
    if (k === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const mod = isMac ? e.metaKey : e.ctrlKey;
      runPalette(P.index, mod ? "mod" : e.shiftKey ? "shift" : "default");
      return;
    }
    if (k === "Backspace" && !e.target.value && P.back) {
      e.preventDefault();
      e.stopPropagation();
      P.back();
      return;
    }
    if (k === "Escape") { closePalette(); e.preventDefault(); e.stopPropagation(); }
  });

  window.addEventListener("unhandledrejection", (e) => { e.preventDefault(); console.error(e.reason); setState("Something went wrong"); });
  // global keys
  window.addEventListener("keydown", (e) => {
    if (e.key === (isMac ? "Meta" : "Control")) document.body.classList.add("mod");
    if (HK.recording || e.defaultPrevented || e.isComposing || $("onboarding") || $("season-prompt")) return;
    if (viewOpen() && !P.open && !settingsOpen() && !document.getElementById("menu")) { // the views have their own keys
      const combo = comboOf(e);
      const act = combo && ACTIONS.find((x) => keysOf(x).toLowerCase() === combo.toLowerCase());
      if (!act || !OVER_CALENDAR.has(act.id)) return;
    }
    if (e.target.closest?.(".vsearch") && !e.metaKey && !e.ctrlKey) return; // the search panel owns its keys
    if (e.target.closest?.("dialog.tpl, .ext-scrim, .ext-view")) return; // extension overlays and board views own their keys
    const dialog = document.querySelector(".key-help[open]");
    if (dialog) {
      if (e.key === "Escape") { e.preventDefault(); dialog.close(); }
      else if (e.key === "Enter") {
        e.preventDefault();
        const button = e.target.closest?.(".key-help button") || dialog.querySelector(".primary");
        button.click();
      }
      return;
    }
    if (navigationKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
    const menuOpen = !!document.getElementById("menu");
    if (e.key === "Escape" && document.querySelector(".prop-pop")) return;   // the popover closes itself
    if (e.key === "Escape") {
      if (!$("agents-panel").hidden) return; // its own handler closes it
      if (menuOpen) { closeMenu(); e.preventDefault(); e.stopPropagation(); return; }
      if (settingsOpen()) {
        if (themeDraft) { renderSettings(); e.preventDefault(); return; }
        if (e.target === $("pref-search") && $("pref-search").value) { $("pref-search").value = ""; PREF.q = ""; renderSettings(); e.preventDefault(); return; }
        closeSettings(); e.preventDefault(); e.stopPropagation(); return;
      }
      if (P.open) { closePalette(); e.preventDefault(); return; }
      // with several cursors, Escape belongs to the editor first: it collapses them
      if ($("app").classList.contains("focus") && !(editor?.view.hasFocus && editor.view.state.selection.ranges.length > 1)) { toggleFocus(); return; }
    }
    // In the palette's search field Ctrl-N/J/P/K move the selection, even where Ctrl is the shortcut key (Ctrl-K/Ctrl-P open the palette)
    if (P.open && e.target === $("palette-q") && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^[njpk]$/i.test(e.key)) return;
    const combo = comboOf(e);
    if (combo) {
      const act = ACTIONS.find((x) => (!x.editorOnly || editor?.view.hasFocus) && keysOf(x).toLowerCase() === combo.toLowerCase());
      if (act?.id === "toEdit" && e.target.closest?.(".cm-editor")) return;
      if (act && (act.always || !(P.open || settingsOpen() || menuOpen))) { e.preventDefault(); e.stopPropagation(); act.run(); return; }
    }
    // list navigation when nothing is being typed
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !P.open && !menuOpen && !settingsOpen() && $("agents-panel").hidden && !e.target.closest?.("input, textarea, select, .cm-editor, [role=listbox], .prop-pop, .props, .hover-card")) {
      const v = visible();
      const i = v.findIndex((n) => n.id === S.current);
      const n = v[Math.max(0, Math.min(v.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (n) { e.preventDefault(); openNote(n.id); }
    }
  }, true);
  window.addEventListener("keyup", (e) => { if (e.key === (isMac ? "Meta" : "Control")) document.body.classList.remove("mod"); });
  window.addEventListener("blur", () => { document.body.classList.remove("mod"); flush(); });
}

// ── Boot ──────────────────────────────────────────────────
// Pick up changes made outside the editor (agents, other apps).
let syncing = false, syncAgain = false;
async function syncExternal(force = false) {
  if (syncing) { if (force) syncAgain = true; return; } // a forced run is never dropped
  if (!force && (P.open || document.hidden)) return;
  syncing = true;
  try {
    let f = force;
    do {
      syncAgain = false;
      const run = f;
      // run inside the save chain so it cannot interleave with an autosave
      await (S.saving = S.saving.then(() => syncExternal1(run).catch((e) => console.error(e))));
      f = true; // a retry only exists because a forced run arrived meanwhile
    } while (syncAgain);
  } finally { syncing = false; }
}
async function syncExternal1(force) {
  const changed = await api.rescan(S.dirty ? S.current : null).catch(() => []);
  if (!changed.length && !force) return;
  await refreshAll();
  const cur = S.current != null ? byId(S.current) : null;
  // in-app writers (agents, plugins) keep the vault in step, so a rescan sees nothing: compare with what the editor loaded
  if (force && cur && !cur.trashed) {
    const o = await api.read(cur.id);
    if (S.current !== cur.id) return;
    if (S.dirty) { if (o.body !== S.base) await recoverConflict(cur.id); return; }
    if (o.body !== editor.getDoc()) {
      S.patching = true; editor.patchDoc(o.body, cur.id); S.patching = false; S.base = o.body;
      if (S.mode !== "source") previewNow();
      renderMeta(o.meta); renderBacklinks(o);
    }
    return;
  }
  if (cur && cur.trashed && S.nav !== "trash") {
    if (S.dirty) await recoverConflict(cur.id); // keeps the typed text, then leaves the removed note
    else setTimeout(() => showFirstOrEmpty(), 0);
  } else if (cur && changed.includes(cur.id) && !S.dirty) {
    const o = await api.read(cur.id);
    if (S.dirty || S.current !== cur.id) return; // typed or switched while we were reading
    S.patching = true; editor.patchDoc(o.body, cur.id); S.patching = false; S.base = o.body;
    if (S.mode !== "source") previewNow();
    renderMeta(o.meta); renderBacklinks(o);
  }
}

// Search and replace across the vault (vault-search.js).
const vaultSearchHost = {
  folders: () => S.folders.filter(org.includesFolder),
  tags: () => vaultTags().map((t) => t.tag).sort((a, b) => a.localeCompare(b)),
  workspace: () => org.workspace,
  flush,
  // Runs inside the save chain, so no autosave can fall between the operation and reloading what it wrote.
  exclusive: async (action) => {
    await flush();
    if (S.dirty) throw new Error(tx("Save failed. Staying on this note so nothing is lost"));
    const step = S.saving.then(async () => {
      try { await action(); } finally { await syncExternal1(true).catch((e) => console.error(e)); }
    });
    S.saving = step.catch((e) => console.error(e));
    await step;
  },
  jump: async (id, match) => {
    await openNote(id);
    if (S.current !== id) return;
    window.dispatchEvent(new Event("nib-open"));
    if (!match) return;
    if (S.mode === "preview") setMode("source");
    selectMatch(editor.view, match);
  },
  // the panel lives in the note list: bring the list into view
  reveal: () => {
    closePalette();
    if ($("app").classList.contains("focus")) toggleFocus();
    if ($("app").classList.contains("no-list")) toggleList();
    window.dispatchEvent(new Event("nib-closed"));
  },
  closed: () => editor.view.focus(),
};

// Web only: what the tab handover needs from the editor (web/web/backend.js).
const closeOverlays = () => document.querySelectorAll(".ext-ov-x").forEach((x) => x.click());   // drawings store on close
const tabApp = {
  /** Everything typed goes to the vault; false when something could not be stored. */
  async save() {
    closeOverlays();
    if (S.current != null && document.activeElement === $("title")) await commitTitle();
    await flush();
    return !S.dirty;
  },
  /** The unsaved text, without writing it: this tab has lost the vault. */
  capture() {
    closeOverlays();
    clearTimeout(S.timer);
    const out = S.dirty && S.current != null ? { path: byId(S.current)?.linkId, text: editor.getDoc() } : null;
    S.dirty = false;
    return out;
  },
  setReadOnly(on) {
    S.readOnly = on;
    editor.setReadOnly(on);
    checkDictation();
    $("title").readOnly = on;
    document.documentElement.classList.toggle("vault-ro", on);
  },
  /** The vault was read again from storage: ids are new, so find the open note by its path. */
  async reload() {
    const path = byId(S.current)?.linkId, top = $("scroller").scrollTop;
    const kept = tabs.ui.leaveVault(); // first: no tab may keep an id from before
    await S.saving;
    clearTimeout(S.timer);
    Object.assign(S, { dirty: false, current: null, history: [], fragments: [], hpos: -1 });
    lastTrash = null;
    await refreshAll();
    const active = tabs.load(kept.vault, kept.data);
    const same = S.notes.find((n) => n.linkId === path && !n.trashed);
    if (same) await openNote(same.id, { tab: tabs.model.find(same.id) });
    else if (active) await openNote(active.id, { tab: active });
    else return showFirstOrEmpty();
    $("scroller").scrollTop = top;
  },
};

// Small text prompt anchored to a button (menu with one input).
function askText(anchor, placeholder) {
  return new Promise((resolve) => {
    let done = false;
    showMenu(anchor, [{ input: placeholder, onSubmit: (v) => { done = true; resolve(v); } }], { align: "right", width: 220 });
    menuClosed = () => setTimeout(() => { if (!done) resolve(null); });
  });
}

const pluginHost = {
  listNotes: async () => S.notes.filter((n) => !n.trashed).map((n) => ({ id: n.id, title: n.title, folder: n.folder, tags: n.tags, status: n.status, pinned: n.pinned, modified: n.modified })),
  searchNotes: async (q) => (await api.list(q)).filter((n) => !n.trashed).map((n) => ({ id: n.id, title: n.title, folder: n.folder, tags: n.tags })),
  readNote: async (id) => { const o = await api.read(id); return { meta: o.meta, body: o.body }; },
  createNote: async (o) => {
    const id = await api.create(String(o.folder || ""), o.title ? String(o.title) : null);
    if (o.body) await api.write(id, String(o.body));
    if (o.tags?.length) await api.setTags(id, o.tags.map(String));
    await refreshAll();
    const m = byId(id);
    return { id, title: m?.title, folder: m?.folder, tags: m?.tags };
  },
  appendNote: async (id, text) => { const o = await api.read(id); await api.write(id, o.body.replace(/\n*$/, "\n") + text + "\n"); await syncExternal(true); },
  updateNote: async (id, body) => { await api.write(id, body); await syncExternal(true); },
  moveNote: async (id, folder) => { await api.moveNote(id, folder); await refreshAll(); },
  trashNote: async (id) => { await api.trash(id); await syncExternal(true); },
  setTags: async (id, tags) => { upsert(await api.setTags(id, tags)); await refreshAll(); },
  toast: (m) => { setState(m); clearTimeout(pluginHost.t); pluginHost.t = setTimeout(() => setState(S.dirty ? "Editing" : "Saved"), 2500); },
  confirm: async (m) => window.confirm(m),
};


// Extensions: bridge between the registry and the app.
function initExtensions() {
  defineBuiltinExtensions();
  const btn = document.createElement("button");
  btn.className = "icon-btn"; btn.id = "btn-ext-view"; btn.hidden = true;
  $("btn-pin").before(btn);
  extHost = createExtHost({
    pane: document.querySelector(".pane"), scroller: $("scroller"), button: btn,
    getEditor: () => editor, getMeta: () => (S.current != null ? byId(S.current) : null), getNoteId: () => S.current,
  });
  const bodyListeners = new Set();
  ext.setHost({
    noteId: () => S.current,
    noteMeta: () => (S.current != null ? byId(S.current) : null),
    notes: () => S.notes,
    openNote: (id) => openNote(id),
    getBody: () => editor.getDoc(),
    replaceRange: (f, t, s) => editor.replaceRange(f, t, s),
    cursor: () => (S.mode === "preview" ? null : editor.view.state.selection.main.head),
    setBody: (text) => { const c = diffChange(editor.getDoc(), text); editor.replaceRange(c.from, c.to, c.insert); },
    insertAtCursor: (text, cursor) => { if (S.mode === "preview") setMode("source"); editor.insert(text, cursor); },
    reveal: (pos) => {
      if (S.mode === "preview") setMode("source");
      if (pos != null) { editor.view.dispatch({ selection: { anchor: pos }, scrollIntoView: true }); editor.focus(); }
    },
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    openWiki,
    openUrl: openSafeUrl,
    noteTitles: () => S.notes.filter((n) => !n.trashed).map((n) => n.title),
    onBodyChange: (fn) => { bodyListeners.add(fn); return () => bodyListeners.delete(fn); },
    settings: () => settings.get(),
    toast: pluginHost.toast,
    openSettings: (cat) => { if (cat) PREF.cat = cat; openSettings(); },
    showEditor: () => { extHost.leave(); if (S.mode === "preview") setMode("source"); },
    renderMarkdown: renderMarkdownInto,
    toggleNoteView: (id) => extHost.toggle(id),
    createNote: async (o) => {
      const r = await pluginHost.createNote({ folder: o.folder || (S.nav.startsWith("nb:") ? S.nav.slice(3) : ""), title: o.title, body: o.body });
      await openNote(r.id);
      return r;
    },
  });
  ext.onChange((e) => {
    if (e.type === "registry" || e.type === "activated") { editor?.refreshExt(); extHost?.refresh(); return; }
    if (e.type === "config") { if (S.mode !== "source") previewNow(); return; } // settings page keeps its state (and the caret in text fields)
    // enabled / disabled: previews and widgets must pick the change up now
    editor?.refreshExt();
    extHost?.refresh();
    if (S.mode !== "source") previewNow();
    if (settingsOpen() && PREF.cat === "plugins") renderSettings();
  });
}

/** Markdown -> a host element with the app's renderer (code, math, diagrams, images). Used by Presentations. */
function renderMarkdownInto(el, md, opts = {}) {
  const p = createPreview(el, { onOpenWiki: () => {}, onOpenUrl: () => {}, staticView: true, ...previewRefs, hasNote: () => true, ...opts });
  return { set: (text) => p.set(text, true), find: p.find };
}

// Tag popover: current tags (click removes), a field to add, and tags already used in the vault.
async function tagMenu(anchor = "btn-tags") {
  const m = byId(S.current);
  if (!m || m.trashed) return;
  const set = async (tags) => {
    try { upsert(await api.setTags(m.id, [...new Set(tags)])); } catch { setState(tx("Tags not saved")); return; }
    if (S.current !== m.id) return;
    renderMeta(byId(m.id)); renderNav(); renderList(); tagMenu(anchor);
  };
  const tags = vaultTags();
  const used = new Map(tags.map(t => [t.tag, t.count]));
  const mine = byId(m.id).tags;
  const sugg = [...used].filter(([t]) => !mine.includes(t)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  const dot = (t) => `<span class="dot" style="--hue:${tagCss(t)}"></span>`;
  showMenu($(anchor), [
    { input: tx("Add a tag…"), onSubmit: (v) => set([...mine, ...v.split(/[\s,]+/).map((t) => t.replace(/^#/, "")).filter(Boolean)]) },
    ...(mine.length ? [{ head: tx("On this note") }, ...mine.map((t) => ({ label: t, icon: dot(t), checked: true, run: () => set(mine.filter((x) => x !== t)) }))] : []),
    ...(sugg.length ? [{ head: tx("In your vault") }, ...sugg.map(([t]) => ({ label: t, icon: dot(t), run: () => set([...mine, t]) }))] : []),
  ], { align: "right", width: 220 });
  org.suggest($("menu").querySelector("input"), tags, mine);
}

const onboarding = createOnboarding({
  getVaultPath: () => api.vaultPath(),
  pickVault,
  isVaultEmpty: () => S.notes.filter((n) => !n.trashed).length === 0,
  createSampleNote: async (title, body) => {
    const id = await api.create("", title);
    await api.write(id, body);
    await refreshAll();
    await openNote(id);
  },
  getHotkey: (id) => hotHint(id),
  closeOverlays: () => { closePalette(); closeMenu(); closeSettings(); agentsPanel(false); },
  ensureTourChrome: () => {
    if ($("app").classList.contains("focus")) toggleFocus();
    if ($("app").classList.contains("no-sidebar")) toggleSidebar();
  },
});

let season = null;

/** Re-renders everything that shows words after the language changed. */
function refreshLanguage() {
  $("btn-empty-new").innerHTML = icon("plus", 14) + tx("New note");
  $("btn-focus").setAttribute("aria-label", $("app").classList.contains("focus") ? tx("Show sidebar and list") : tx("Focus on the editor"));
  $("btn-sidebar").setAttribute("aria-label", tx("Hide sidebar"));
  renderNav(); renderList(); renderChrome();
  const cur = S.current != null ? byId(S.current) : null;
  if (cur) renderMeta(cur);
  shortcutTitles();
  if (P.open) { P.items = P.provider(P.q); renderPalette(); }
  if (settingsOpen()) renderSettings();
  if (S.mode !== "source") previewNow();
  tabs.render();
  setState(S.dirty ? "Editing" : "Saved");
}

async function boot() {
  const flags = await invoke("flags").catch(() => ({}));
  if (flags.selftest) settings.set({ language: "en" });  // selftests assert English labels
  if (flags.extcfg) { try { localStorage.setItem("ext.settings.v1", flags.extcfg); } catch {} }  // dev/test only
  if (flags.lang) settings.set({ language: flags.lang });
  try { if (flags.set) settings.set(JSON.parse(flags.set)); } catch {}
  await setLanguage(settings.get().language);
  setState("Saved");
  api.vaultPath().then((p) => { PREF.vault = p; syncWindowTitle(); }).catch(() => {});
  if (flags.solidWindow) document.documentElement.classList.add("solid-window");
  if (flags.selftest) localStorage.setItem(OB_KEY, "1");
  if (flags.theme) settings.set({ theme: "default", appearance: flags.theme });
  if (flags.codetheme) settings.set({ codeTheme: flags.codetheme });
  try { if (flags.set) settings.set(JSON.parse(flags.set)); } catch {}
  settings.applyCss();
  scheme.addEventListener("change", () => { applyAppearance(); requestAnimationFrame(renderPluginSections); });
  applyAppearance();
  if (org.isDraft()) return org.editDraft();

  $("btn-sidebar").innerHTML = icon("sidebar");
  $("btn-sidebar-open").innerHTML = icon("sidebar");
  $("btn-settings").innerHTML = icon("gear");
  $("btn-graph").innerHTML = icon("graph");
  $("btn-calendar").innerHTML = icon("calendar");
  $("btn-new").innerHTML = icon("compose");
  $("filter-icon").innerHTML = icon("search", 14);
  $("btn-focus").innerHTML = icon("focusOut");
  $("btn-back").innerHTML = icon("arrowLeft");
  $("btn-forward").innerHTML = icon("arrowRight");
  $("empty-icon").innerHTML = icon("notes", 24);
  $("palette-icon").innerHTML = icon("search", 20);
  $("palette-back").innerHTML = icon("arrowLeft", 18);
  $("btn-empty-new").innerHTML = icon("plus", 14) + tx("New note");
  const [bs, bp, bv] = $("modes").children;
  bs.innerHTML = icon("edit"); bp.innerHTML = icon("split"); bv.innerHTML = icon("eye");
  if ((flags.sidebar || localStorage.getItem("sidebar")) === "off") {
    $("app").classList.add("no-sidebar");
    document.querySelector(".sidebar").inert = true;
  }

  preview = createPreview($("preview"), {
    onOpenWiki: openWiki,
    onOpenUrl: openSafeUrl,
    ...previewRefs,
    fetchGithubSnippet: api.fetchGithubSnippet,
    interact: previewActions,
  });
  editor = createEditor($("editor"), {
    onChange: onEdit,
    onOpenWiki: openWiki,
    onOpenUrl: openSafeUrl,
    links: linkExtensions(S, refreshAll, setState, [powerComplete]),
    onVimMode: showVimMode,
    onTemplates: openTemplates,
    settings: settings.get(),
  });
  installLinks({editor, S, byId, showMenu, setState});
  tabs = createTabActions({
    openNote, byId, editor: () => editor, current: () => S.current, notes: () => S.notes, pane: document.querySelector(".pane"),
    toast: (text) => toast(text, { kind: "info" }),
    pickNote: (placeholder, exclude, run) => openPalette({
      placeholder, ariaLabel: placeholder,
      provider: (q) => noteChoices(q, exclude, run),
    }),
    host: {
      byId, settings: () => settings.get(), mode: () => S.mode, readOnly: () => S.readOnly,
      readBody: async (id) => (await api.read(id)).body,
      preview: (el, current) => ({ set: renderMarkdownInto(el, "", { current, hasNote: hasWiki }).set }),
      meta: (m) => `<span class="meta-btn">${nbIcon(m.folder, 16)}<span>${esc(folderLabel(m.folder))}</span></span>`
        + (m.status ? `<span class="meta-btn">${statusMark(m.status, 14)}<span>${STATUS_NAMES[m.status]}</span></span>` : "")
        + m.tags.map((t) => `<span class="pill" style="--hue:${tagCss(t)}">${esc(t)}</span>`).join(""),
      menu: (anchor, items) => showMenu(anchor, items),
    },
  });
  initNoteCards();
  initExtensions();
  setSlashHost({ openTemplates, dictate: speechSupported() ? dictate : null });
  if (speechSupported()) {
    const mic = document.createElement("button");
    mic.className = "icon-btn"; mic.id = "btn-dictate"; mic.type = "button";
    mic.innerHTML = icon("mic");
    mic.onclick = dictate;
    $("btn-pin").before(mic);
  }
  setBlockHost({ showMenu, toast, noteTitle: () => byId(S.current)?.title });
  await ext.init();
  extHost.refresh();
  telescope.init();
  import("./sticky-heading.js").then(({ createStickyHeadings }) => {
    const sticky = createStickyHeadings({ scroller: $("scroller"), column: $("column"), body: $("body"), preview: $("preview"), getView: () => editor.view, enabled: () => settings.get().stickyHeading });
    settings.subscribe((_, changed) => { if ("stickyHeading" in changed) sticky.refresh(); });
  });
  // split: keep both panes on the same part of the note. Blocks carry their source line (data-line); in between, interpolate.
  {
    const ed = editor.view.scrollDOM, pv = $("preview");
    const anchors = () => {
      const base = pv.getBoundingClientRect().top - pv.scrollTop;
      const list = [...pv.querySelectorAll(":scope > [data-line]:not(.pv-folded)")].map((el) => ({ line: Number(el.dataset.line), top: el.getBoundingClientRect().top - base }));
      return list.length >= 2 ? list : null;
    };
    const edToPv = () => {
      const view = editor.view, a = anchors();
      const max = ed.scrollHeight - ed.clientHeight, pmax = pv.scrollHeight - pv.clientHeight;
      if (!a) return max > 0 ? (ed.scrollTop / max) * pmax : 0;
      const blk = view.lineBlockAtHeight(ed.scrollTop);
      const L = view.state.doc.lineAt(blk.from).number + (blk.height ? (ed.scrollTop - blk.top) / blk.height : 0);
      let i = a.length - 1;
      while (i > 0 && a[i].line > L) i--;
      const lo = a[i], hi = a[i + 1] || { line: view.state.doc.lines + 1, top: pv.scrollHeight };
      return lo.top + Math.max(0, Math.min(1, (L - lo.line) / Math.max(1, hi.line - lo.line))) * (hi.top - lo.top);
    };
    const pvToEd = () => {
      const view = editor.view, a = anchors();
      const max = ed.scrollHeight - ed.clientHeight, pmax = pv.scrollHeight - pv.clientHeight;
      if (!a) return pmax > 0 ? (pv.scrollTop / pmax) * max : 0;
      let i = a.length - 1;
      while (i > 0 && a[i].top > pv.scrollTop) i--;
      const lo = a[i], hi = a[i + 1] || { line: view.state.doc.lines + 1, top: pv.scrollHeight };
      const L = lo.line + Math.max(0, Math.min(1, (pv.scrollTop - lo.top) / Math.max(1, hi.top - lo.top))) * (hi.line - lo.line);
      const n = Math.max(1, Math.min(view.state.doc.lines, Math.floor(L)));
      const blk = view.lineBlockAt(view.state.doc.line(n).from);
      return blk.top + (L - n) * blk.height;
    };
    // One update per frame with the newest position. Our own assignment echoes back as a scroll event: ignore that echo.
    const echo = new Map();   // pane -> the scrollTop we just wrote to it
    let frame = 0, latest = null;
    const apply = () => {
      frame = 0;
      if (!latest || S.mode !== "split") return;
      const { to, target } = latest;
      latest = null;
      const y = Math.round(target());
      if (Math.abs(to.scrollTop - y) < 1) return;
      echo.set(to, y);
      to.scrollTop = y;
      echo.set(to, to.scrollTop);   // the browser clamps and rounds
    };
    const sync = (from, to, target) => () => {
      if (S.mode !== "split") return;
      const e = echo.get(from);
      if (e != null) { echo.delete(from); if (Math.abs(from.scrollTop - e) < 2) return; }
      latest = { to, target };
      if (!frame) frame = requestAnimationFrame(apply);
    };
    ed.addEventListener("scroll", sync(ed, pv, edToPv), { passive: true });
    pv.addEventListener("scroll", sync(pv, ed, pvToEd), { passive: true });
  }
  initImages(editor.view, () => byId(S.current), showMenu, () => { if (S.mode === "preview") previewNow(); });
  setVimActions(vimActions);
  registerVimCommands({ get: settings.get, set: settings.set, save: flush, subscribe: settings.subscribe });
  settings.subscribe((cur, changed) => {
    settings.applyCss(cur);
    if (Object.keys(changed).some(k => k in appearanceDefaults)) {
      renderNav(); renderList();
      $("meta").hidden = !cur.showMeta;
    }
    if ("appearance" in changed || "theme" in changed || "uiScale" in changed || "scrollbars" in changed) { applyAppearance(); requestAnimationFrame(renderPluginSections); }
    if ("previewProgress" in changed && S.mode !== "source") previewNow();
    if ("language" in changed) setLanguage(cur.language);  // dictionaries re-render through onLanguageChange; other keys still apply below
    editor.configure(cur);
    tabs.render();
    if (settingsOpen() && !PREF.sliding) renderSettings();
  });
  onLanguageChange(refreshLanguage);
  wire();
  shortcutTitles();
  wireNavigation();
  wireSettings();
  initVaultSearch(vaultSearchHost);
  plg.initPlugins(pluginHost).then(() => { renderNav(); });
  plg.onPluginsChanged(() => { renderNav(); renderPluginSections(); });
  const canEdit = (id) => !S.readOnly && !!byId(id) && !byId(id).trashed;
  initHistory(flush, () => S.dirty, () => syncExternal(true), {
    canEdit,
    editorFor: async (id) => { if (S.current !== id) await openNote(id); return S.current === id && canEdit(id) ? editor : null; },
  });
  initConflicts({
    notes: () => S.notes, current: () => (S.current != null ? byId(S.current) : null), flush, dirty: () => S.dirty,
    refresh: () => syncExternal(true), rename: async (id, title) => upsert(await api.rename(id, title)),
  });
  // every editor showing a note: the edited one and, side by side, the other pane
  agentWriter.init({ options: settings.get, views: () => [S.current != null && { editor, noteId: S.current }, tabs.ui.peerEditor()].filter(Boolean), onRows: () => renderList() });
  // suggestions only in the edited pane, never in the read-only one
  suggestions.init({
    options: settings.get, views: () => (S.current != null && !byId(S.current)?.trashed ? [{ editor, noteId: S.current }] : []),
    onRows: () => renderList(), saved: async () => { await flush(); return !S.dirty; },
    preview: () => S.mode === "preview", show: () => setMode("source"), readOnly: () => S.readOnly,
  });
  initAgents({ openNote: revealNote, onChanged: () => syncExternal(true), openSettings: () => { PREF.cat = "agents"; openSettings(); } });
  initTrayBridge({ newNote, openSettings, openAgents: () => { PREF.cat = "agents"; openSettings(); } });
  const paneBox = document.querySelector(".pane");
  // Set on the editor, its only user: on <html> every frame of the sidebar animation restyled the whole page.
  const trackPane = () => $("editor").style.setProperty("--pane-left", paneBox.getBoundingClientRect().left + "px");
  new ResizeObserver(trackPane).observe(paneBox);
  trackPane();
  setMode(flags.mode || settings.get().defaultMode);
  if (flags.focus) toggleFocus();
  if (flags.agents) setTimeout(() => agentsPanel(true), 900);
  if (flags.tagmenu) setTimeout(() => tagMenu(), 900);
  if (flags.picker) setTimeout(() => { const b = document.querySelector("[data-nav^='nb:']"); if (b) openIconPicker(b, b.dataset.nav.slice(3)); }, 900);
  document.activeElement?.blur?.();

  if (typeof __WEB__ !== "undefined" && __WEB__) window.dispatchEvent(new CustomEvent("nib-tab-app", { detail: tabApp }));
  await refreshAll();
  if (flags.select != null || flags.selftest) {
    const pick = visible()[Number(flags.select ?? 0)];
    if (pick) await openNote(pick.id); else showEmpty(true);
  } else await openTabs(await api.vaultPath().catch(() => ""));
  if (flags.nav) await pickNav(flags.nav);
  else if (settings.get().startView === "home" && !flags.selftest && flags.select == null) await showView("home");
  await listenLinks(openSafeUrl);
  if (flags.palette) {
    if (flags.palette === "tags") openTagPicker();
    else if (flags.palette === "move") openMovePicker();
    else if (flags.palette === "notebooks") openNotebookPicker();
    else if (flags.palette === "status") openStatusPicker();
    else openPalette();
  }
  if (flags.present) setTimeout(() => ext.commands().find((c) => c.id === "present:present")?.run(), 1800); // dev: open the presentation
  if (flags.settings) { if (catOf(flags.settings)) { PREF.cat = flags.settings; } openSettings(); }
  if (flags.palette_q && P.open) { $("palette-q").value = flags.palette_q; P.q = flags.palette_q; P.items = P.provider(flags.palette_q); renderPalette(); }
  if (flags.welcome) {
    if (flags.welcome === "tour") { onboarding.open(); onboarding.startTour(); }
    else onboarding.open({ step: Number(flags.welcome) >= 1 && Number(flags.welcome) <= 3 && flags.welcome !== "1" ? Number(flags.welcome) : 0 });
  } else if (!flags.selftest && !flags.settings && !flags.palette && !onboarding.isOnboarded()) {
    onboarding.open();
  }
  season = initSeason({ flags, settings, isOnboarded: () => onboarding.isOnboarded(), isOnboardingOpen: () => onboarding.isOpen() });

  if (!(typeof __WEB__ !== "undefined" && __WEB__) && flags.selftest) selftest().catch((e) => invoke("log", { msg: "selftest crashed: " + e?.message + " " + (e?.stack || e) }));

  initWindowControls();
  if (!flags.selftest) startConfigSync(settings, () => ext.applyExtConfig());
  setInterval(syncExternal, 1500);
  initUpdateButton($("update-btn"));
  if (!flags.selftest) { setTimeout(silentCheck, 12000); setInterval(silentCheck, 6 * 3600 * 1000); checkOnFocus(); }
  setInterval(renderList, 60000);
}

// Dev only: NOTES_SELFTEST=1 drives the real UI and reports to stderr.
async function selftest() {
  const log = (m) => invoke("log", { msg: m });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (name, ok) => log((ok ? "OK   " : "FAIL ") + name);
  platformTest(check, MOD_KEY_CAP);
  await i18nSelftest({ check, sleep, settings, $, openSettings, closeSettings, setCat });
  templates.templateSelftest(check);
  await importSelftest(check);
  powerTests(check);
  await powerViewTests(check, createEditor, settings.get());
  await blockSelftest(check, createEditor, settings.get());
  await mathSnippetTests(check, createEditor, settings.get());
  await newNote();
  statsTest(check); check("dictation button only where the webview recognises speech", !!$("btn-dictate") === speechSupported()); await historyTest(check, api, byId(S.current));
  { const mode = S.mode; setMode("split"); await imageSelftest(check, preview); setMode(mode); }
  await (await import("./pdf/ui.js")).pdfSelftest(check);
  check("new note opens as Untitled", byId(S.current)?.title.startsWith("Untitled"));
  $("title").value = "Self test";
  await commitTitle();
  check("rename", byId(S.current)?.title === "Self test");
  // edge cases: taken name keeps the old title, odd characters become safe
  const selfId = S.current;
  await telescopeSelftest({ check, sleep, telescope, openPalette, closePalette, openNote, setMode,
    getEditor: () => editor, getSettings: () => settings.get(), P, noteId: selfId });
  await openNote(selfId);
  $("title").value = "Editor showcase";
  await commitTitle();
  check("rename to a taken title is refused", byId(selfId)?.title === "Self test" && $("title").value === "Self test");
  $("title").value = "a/b: c?";
  await commitTitle();
  check("odd characters in a title are made safe", byId(selfId)?.title === "a-b- c-");
  $("title").value = "Self test";
  await commitTitle();
  const text = "## Hello\n\nSome **bold** and *italic* with `code`.\n\n- [ ] one\n- [x] two\n- plain with [[Quick capture]] link\n\n> quoted\n";
  editor.view.dispatch({ changes: { from: 0, insert: text } });
  await sleep(1000);
  const o = await api.read(S.current);
  check("autosave wrote body", o.body === text);
  check("state saved", $("save-state").textContent === "Saved");
  const qc = S.notes.find((n) => n.title === "Quick capture");
  const back = await api.read(qc.id);
  check("backlink appears on target", back.backlinks.some((b) => b.title === "Self test"));
  await api.setTags(S.current, ["alpha", "beta"]);
  await api.setStatus(S.current, 2);
  await refreshAll();
  const quick = document.querySelector(`#rows [data-id="${selfId}"] .status`);
  check("status immediately precedes title", quick?.nextElementSibling?.classList.contains("t"));
  quick?.click();
  check("row status menu opens", document.querySelectorAll("#menu .menu-item").length === STATUS_NAMES.length);
  closeMenu();
  const other = S.notes.find(n => n.status && !n.trashed && n.id !== selfId);
  if (other) {
    const rowStatus = () => document.querySelector(`#rows [data-id="${other.id}"] .status`);
    const changed = other.status === 1 ? 2 : 1;
    rowStatus().click();
    document.querySelectorAll("#menu .menu-item")[changed].click();
    await sleep(120);
    check("quick status edits only the clicked note", S.current === selfId && byId(other.id).status === changed && byId(selfId).status === 2);
    upsert(await api.setStatus(other.id, other.status));
    renderNav(); renderList();
  }
  const tree = "Test tree " + Date.now();
  await changeFolder(null, tree);
  const child = "Child " + Date.now();
  await changeFolder(null, child);
  const dragOnto = async (source, target, done) => {
    const dataTransfer = new DataTransfer();
    for (const [el, type] of [[source, "dragstart"], [target, "dragover"], [target, "drop"], [source, "dragend"]]) {
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    }
    for (let i = 0; i < 50 && !done(); i++) await sleep(20);
    return done();
  };
  const navBook = name => document.querySelector(`[data-nav="nb:${name}"]`);
  const nested = tree + "/" + child;
  check("drag notebook into parent", await dragOnto(navBook(child), navBook(tree), () => !!navBook(nested)));
  openMovePicker({ noteId: selfId });
  check("Move to includes empty sub-notebooks", P.items.some(it => it.id === "mv:" + nested));
  closePalette({ immediate: true });
  await pickNav("all");
  await agentTest({check, editor, note:byId(selfId), noteRow, navRow, dragOnto, book:navBook(nested)});
  check("drag note into child", await dragOnto(document.querySelector(`#rows [data-id="${selfId}"]`), navBook(nested), () => byId(selfId).folder === nested && navBook(nested)?.querySelector(".count").textContent === "1"));
  await pickNav("nb:" + nested);
  const branch = () => document.querySelector(`[data-nav="nb:${tree}"]`);
  check("parent counts child notes", branch()?.querySelector(".count")?.textContent === "1");
  branch()?.querySelector(".tree-fold")?.click();
  check("fold persists and hides children", JSON.parse(localStorage.getItem("nav.fold"))["nb:" + tree] && !navBook(nested));
  openMovePicker({ noteId: selfId });
  check("Move to respects sidebar folds", !P.items.some(it => it.id === "mv:" + nested));
  const parentIndex = P.items.findIndex(it => it.id === "mv:" + tree);
  document.querySelector(`#palette-list [data-i="${parentIndex}"] .p-fold`)?.click();
  check("Move to expands nested folders in both views", !!navBook(nested) && P.items.some(it => it.id === "mv:" + nested && it.indent === 1));
  closePalette({ immediate: true });
  openMovePicker({ folder: tree });
  check("notebook Move to excludes own subtree", !P.items.some(it => it.id === "mv:" + nested || it.id === "mv:" + tree));
  closePalette({ immediate: true });
  await changeFolder(tree, tree + " renamed");
  check("rename updates selection and nested note path", S.nav === "nb:" + tree + " renamed/" + child && byId(selfId).folder === S.nav.slice(3));
  await moveTo("", selfId);
  await changeFolder(tree + " renamed", null);
  await pickNav("all");
  await openNote(selfId);
  check("empty notebook tree removed", !S.folders.includes(tree + " renamed"));
  check("tags + status stored", byId(S.current).tags.join() === "alpha,beta" && byId(S.current).status === 2);
  await searchTests(check, $("filter"), S, applyFilter, sleep);
  const id = S.current;
  await toggleTrash();
  check("trash hides note", !visible().some((n) => n.id === id) && byId(id).trashed);
  await pickNav("trash");
  check("trash view lists it", visible().some((n) => n.id === id));
  await openNote(id);
  await toggleTrash();
  await pickNav("all");
  check("after trashing, a live note is selected", S.current == null || !byId(S.current)?.trashed);
  check("restore brings it back", !byId(id).trashed);
  {
    const folder = S.folders[0], tag = vaultTags()[0]?.tag;
    if (folder && tag) {
      setNotebookColor(folder, "rose"); setTagColor(tag, "green");
      renderNav();
      check("notebook icon takes the chosen color", !!document.querySelector(`[data-nav="nb:${CSS.escape(folder)}"] .nb-tint`)?.style.color.includes("--tag-4"));
      check("tag dot takes the chosen color", document.querySelector(`[data-nav="tag:${CSS.escape(tag)}"] .dot`)?.style.getPropertyValue("--hue") === "var(--tag-1)");
      openColorPicker(document.querySelector(`[data-nav="nb:${CSS.escape(folder)}"]`), "nb", folder);
      check("color picker shows the swatches and marks the current one", document.querySelectorAll("#menu .cp-btn").length === COLORS.length && document.querySelector('#menu .cp-btn[aria-pressed="true"]')?.dataset.id === "rose");
      closeMenu();
      setNotebookColor(folder, null); setTagColor(tag, null);
      renderNav();
      check("default color restores the automatic one", !document.querySelector(`[data-nav="nb:${CSS.escape(folder)}"] .nb-tint`));
    }
  }
  {
    await pickNav("all");
    const list = visible();
    if (list.length > 4) {
      const target = list[2], neighbour = list[3];
      await openNote(target.id);
      await toggleTrash();
      check("trashing a note opens its neighbour, not the first note", S.current === neighbour.id);
      await pickNav("trash");
      await openNote(target.id);
      await toggleTrash();
      await pickNav("all");
    }
  }
  await openNote(id);
  // notebook icon picker
  const nbRow = document.querySelector("[data-nav^='nb:']");
  nbRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await sleep(60);
  [...document.querySelectorAll("#menu .menu-item")].find((b) => b.textContent.includes("Change icon")).click();
  await sleep(60);
  check("icon picker has 80+ icons", document.querySelectorAll("#menu .ip-btn").length >= 80);
  const pick = document.querySelector('#menu .ip-btn[data-id="nb-rocket"]');
  pick.click();
  await sleep(80);
  check("notebook icon applied in sidebar", notebookIcon(nbRow.dataset.nav.slice(3)) === "nb-rocket" && document.querySelector("[data-nav^='nb:'] .glyph svg path").getAttribute("d").startsWith("M5 19c.5-3"));
  setNotebookIcon(nbRow.dataset.nav.slice(3), null); renderNav();

  // status + notebook menus (mouse paths)
  $("status-btn").click();
  await sleep(100);
  check("status menu opens", !!document.getElementById("menu"));
  [...document.querySelectorAll("#menu .menu-item")].find((b) => b.textContent.includes("Completed"))?.click();
  await sleep(300);
  check("status menu sets Completed", byId(id).status === 3);
  $("folder-btn").click();
  await sleep(100);
  const target = [...document.querySelectorAll("#menu .menu-item")].find((b) => b.textContent.trim() === "Engineering");
  check("notebook menu lists notebooks", !!target);
  target?.click();
  await sleep(500);
  check("notebook menu moves note", byId(id).folder === "Engineering");
  $("btn-more").click();
  await sleep(100);
  check("more menu opens", !!document.querySelector("#menu .menu-item"));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await sleep(100);
  check("escape closes menu", !document.getElementById("menu"));
  if ($("app").classList.contains("no-sidebar")) { $("btn-sidebar-open").click(); await sleep(350); }
  $("btn-sidebar").click();
  await sleep(350);
  check("sidebar hidden, reopen button visible", $("app").classList.contains("no-sidebar") && getComputedStyle($("btn-sidebar-open")).display !== "none");
  $("btn-sidebar-open").click();
  await sleep(350);
  check("reopen brings sidebar back", !$("app").classList.contains("no-sidebar"));
  await openNote(id);

  // settings window
  { // perf: typing into a 5,000-line note, and sidebar toggle
    await newNote(); await sleep(200);
    editor.setDoc(Array.from({ length: 5000 }, (_, i) => `Line ${i} with some **bold** text and a [[link]] to check the parser${i % 3 ? "" : "\n"}`).join("\n"));
    await sleep(400);
    const v = editor.view; v.dispatch({ selection: { anchor: v.state.doc.line(2500).from } });
    const t0 = performance.now();
    let sync = 0;
    for (let i = 0; i < 40; i++) { const a = performance.now(); v.dispatch({ changes: { from: v.state.selection.main.head, insert: "x" }, selection: { anchor: v.state.selection.main.head + 1 } }); sync += performance.now() - a; await new Promise((r) => requestAnimationFrame(r)); }
    const per = (performance.now() - t0) / 40;
    // A window on battery saver draws 30 frames a second: compare with an idle frame, not with a fixed time.
    const t1 = performance.now(); for (let i = 0; i < 20; i++) await new Promise(requestAnimationFrame);
    const idle = (performance.now() - t1) / 20;
    check(`typing in 5,000 lines: ${per.toFixed(1)} ms per keystroke (frame included; ${(sync / 40).toFixed(1)} ms of work, idle frame ${idle.toFixed(1)} ms)`, per < Math.max(24, idle * 1.4) && sync / 40 < 12);
    S.dirty = false;
    const f0 = []; let last = performance.now(); let run = true;
    const tick = () => { const n = performance.now(); f0.push(n - last); last = n; if (run) requestAnimationFrame(tick); };
    requestAnimationFrame(tick); toggleSidebar(); await sleep(400); toggleSidebar(); await sleep(400); run = false;
    const worst = Math.max(...f0);
    check(`sidebar toggle: worst frame ${worst.toFixed(0)} ms`, worst < 60);
    await newNote(); await sleep(200); editor.focus();
  }
  await openSettings();
  await sleep(250);
  { // Quick tag editing remains available alongside shared search.
    $("add-tag").click(); await sleep(120);
    check("sidebar add tag opens tag popover", !!document.querySelector("#menu input"));
    closeMenu();
  }
  { // hash button opens shared tag search palette
    closeSettings(); await sleep(180);
    $("btn-tags").click(); await sleep(120);
    const ok = P.open && P.mode === "tags" && !$("palette").hidden && !!document.querySelector("#palette .p-row .pill");
    check("hash button opens tag search palette", ok);
    closePalette({ immediate: true });
    await openSettings(); await sleep(200);
  }
  { // Raycast command palette & pickers
    closeSettings(); await sleep(180);
    await openNote(id); await sleep(120);
    const pKey = (key, extra = {}) => $("palette-q").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
    const pType = (val) => { $("palette-q").value = val; $("palette-q").dispatchEvent(new Event("input", { bubbles: true })); };

    // 1. Command palette: groups, type labels, footer hints, keyboard nav, highlighting, Escape
    openPalette(); await sleep(80);
    const groups = [...document.querySelectorAll("#palette-list .p-group")].map((g) => g.textContent);
    check("palette shows Commands, Notes, Tags, Notebooks groups",
      ["Commands", "Notes", "Tags", "Notebooks"].every((g) => groups.includes(g)) &&
      !!document.querySelector("#palette-list .p-type") &&
      !!document.querySelector("#palette-foot .p-hint kbd"));
    const total = P.items.length;
    pKey("ArrowDown"); check("palette ArrowDown moves selection", P.index === 1);
    pKey("n", { ctrlKey: true }); check("palette Ctrl-N moves down", P.index === 2);
    pKey("j", { ctrlKey: true }); check("palette Ctrl-J moves down", P.index === 3);
    pKey("p", { ctrlKey: true }); check("palette Ctrl-P moves up", P.index === 2);
    pKey("k", { ctrlKey: true }); check("palette Ctrl-K moves up", P.index === 1);
    pKey("End"); check("palette End jumps to last item", P.index === total - 1);
    pKey("Home"); check("palette Home jumps to first item", P.index === 0);
    pKey("PageDown"); check("palette PageDown jumps down", P.index === Math.min(total - 1, 8));
    pKey("PageUp"); check("palette PageUp jumps up", P.index === 0);
    pType("des"); await sleep(40);
    check("palette highlights matched letters", !!document.querySelector("#palette-list mark.p-hl"));
    pKey("Escape"); await sleep(200);
    check("palette Escape closes", !P.open && $("palette").hidden);

    // 2. Tag search: sidebar icon, ⌘⇧T, pills, footer hints, Shift+Enter, Mod+Enter, Enter
    document.querySelector('[data-sec-search="tag"]')?.click(); await sleep(80);
    const tagHintsTxt = $("palette-foot").textContent;
    check("sidebar tag search opens tag picker with pills & hints",
      P.open && P.mode === "tags" && !$("palette-back").hidden &&
      !!document.querySelector("#palette-list .p-row .pill") &&
      tagHintsTxt.includes("Show Notes with Tag") &&
      tagHintsTxt.includes("Add to Filter") &&
      tagHintsTxt.includes("Add Tag to Note"));
    pType("gamma-test"); await sleep(40);
    pKey("Enter", { shiftKey: true }); await sleep(200);
    check("tag search Shift+Enter adds tag to current note", byId(id).tags.includes("gamma-test"));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "T", metaKey: isMac, ctrlKey: !isMac, shiftKey: true, bubbles: true, cancelable: true }));
    await sleep(80);
    check("Cmd+Shift+T opens tag search", P.open && P.mode === "tags");
    pType("gamma-test"); await sleep(40);
    pKey("Enter", { metaKey: isMac, ctrlKey: !isMac }); await sleep(150);
    check("tag search Mod+Enter adds tag to filter", $("filter").value.includes("#gamma-test") && visible().some((n) => n.id === id));
    $("filter").value = ""; await applyFilter("");
    openTagPicker(); await sleep(60);
    pType("gamma-test"); await sleep(40);
    pKey("Enter"); await sleep(150);
    check("tag search Enter shows notes with tag", S.nav === "tag:gamma-test");
    await pickNav("all");

    // 3. Move to... notebook picker from note context menu: tree indent, highlight, move
    const noteRow = document.querySelector(`.row[data-id="${id}"]`);
    noteRow?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await sleep(60);
    [...document.querySelectorAll("#menu .menu-item")].find((b) => b.textContent.includes("Move to"))?.click();
    await sleep(80);
    const hasIndent = [...document.querySelectorAll("#palette-list .p-row")].some((r) => Number(r.style.getPropertyValue("--indent")) >= 1);
    check("Move to picker opens from note context menu with notebook tree",
      P.open && P.mode === "move" && $("palette-dialog").classList.contains("field-ring") && hasIndent);
    pType("des"); await sleep(40);
    check("Move to picker filters and highlights matched letters", !!document.querySelector("#palette-list mark.p-hl") && P.items.some((it) => it.title === "Design"));
    pKey("Enter"); await sleep(350);
    check("Move to picker Enter moves note to nested notebook", byId(id).folder === "Engineering/Design");

    // 4. Notebook search from sidebar icon
    document.querySelector('[data-sec-search="nb"]')?.click(); await sleep(80);
    check("sidebar notebook search opens notebook picker", P.open && P.mode === "notebooks");
    pType("Journal"); await sleep(40);
    pKey("Enter"); await sleep(150);
    check("notebook search Enter opens notebook", S.nav === "nb:Journal");
    await pickNav("all");

    // 5. Status picker
    await openNote(id); await sleep(80);
    openStatusPicker({ noteId: id }); await sleep(60);
    check("status picker opens with statuses", P.open && P.mode === "status" && P.items.length === 5);
    pType("Active"); await sleep(40);
    pKey("Enter"); await sleep(200);
    check("status picker Enter updates note status", byId(id).status === 1);

    await openSettings(); await sleep(200);
  }
  { // selection layer shares the line's box: left edges align
    editor.setDoc("Selection check line\nsecond line"); editor.focus(); editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.line(1).to } }); await sleep(250);
    const sel = document.querySelector(".cm-selectionBackground")?.getBoundingClientRect();
    const line = document.querySelector(".cm-line")?.getBoundingClientRect();
    check(`selection aligns with line box (${sel && Math.round(sel.left - line.left)}px offset)`, !!sel && Math.abs(sel.left - line.left) <= 1);
  }
  check("settings window opens on a category", !$("settings").hidden && $("pref-title").textContent.length > 0 && document.querySelectorAll(".pref-cat").length === CATS.length - GROUPS.reduce((n, g) => n + g.cats.length - 1, 0));
  setCat("appearance");
  const original = Object.fromEntries(Object.keys(appearanceDefaults).map(k => [k, settings.get()[k]]));
  settings.set(appearanceDefaults);
  document.querySelector('[data-toggle="rowStatus"]').click();
  document.querySelector('[data-toggle="showMeta"]').click();
  document.querySelector('[data-toggle="showNotebooks"]').click();
  check("appearance applies to preview, list, header and sidebar", !!document.querySelector(".appearance-preview .t") && !document.querySelector(".row .status, #add-nb") && $("meta").hidden);
  settings.set({ rowPath: false, rowTime: "hidden", rowTags: false, rowTasks: false, rowExcerpt: false, listDensity: "minimal" });
  check("minimal row respects hidden fields", !!document.querySelector('.appearance-preview [data-density="minimal"]') && !document.querySelector(".appearance-preview :is(.row-top, .row-info, .row-excerpt)"));
  $("appearance-reset").click();
  check("appearance reset", !!document.querySelector(".appearance-preview .status") && !!$("add-nb") && !$("meta").hidden);
  $("sort-chip").click();
  document.querySelectorAll("#menu .menu-item")[2]?.click();
  check("sort chip updates persisted preference", JSON.parse(localStorage.getItem("settings.v1")).sortBy === "title" && $("sort-chip").textContent.includes("Title"));
  settings.set(original);
  setCat("general");
  if (plg.plugins().some((p) => p.id === "word-count")) { // example plugin copied into the test config dir
    const pl = plg.plugins().find((p) => p.id === "word-count");
    check("plugin is listed and not enabled before approval", !pl.error && !pl.enabled);
    await plg.setState("word-count", true, pl.permissions); await sleep(900);
    check("plugin command shows in the palette", plg.pluginCommands().length > 0);
    check("plugin sidebar section renders in a sandboxed frame", !!document.querySelector('iframe.plg-sec[sandbox=""]'));
    const denied = await plg.setState("word-count", true, []).then(() => plg.pluginCommands().length === 0 || true);
    await plg.setState("word-count", false, []); await sleep(200);
    check("disabling removes its commands and sections", plg.pluginCommands().length === 0 && !document.querySelector("iframe.plg-sec"));
  }
  const aprobe = S.notes.find((n) => n.title === "Agent probe");
  if (aprobe) { // an agent edits the open note through MCP while it is open
    await openNote(aprobe.id); await sleep(200);
    log("AGENT-READY"); await sleep(5000);
    check("agent edit of the open note shows up in the editor", editor.getDoc().includes("AGENT-WROTE"));
    editor.focus(); editor.insert("typed after "); clearTimeout(S.timer);
    log("AGENT2-READY"); await sleep(5000);
    await flush(); await sleep(800);
    check("agent edit during typing is not overwritten", (editor.getDoc().includes("typed after") || S.notes.some((n) => /^Agent probe \(conflict\)$/.test(n.title))) && editor.getDoc().includes("AGENT-AGAIN"));
  }
  const probe = S.notes.find((n) => n.title === "Conflict probe");
  if (probe) { // an outside program edits the file while we have unsaved text
    await openNote(probe.id); editor.focus(); editor.insert("typed locally "); clearTimeout(S.timer);
    log("CONFLICT-READY"); await sleep(3500);
    const before = S.notes.length;
    await flush(); await sleep(600);
    check("save conflict keeps typed text, merged or as a (conflict) note", editor.getDoc().includes("typed locally") || (S.notes.length === before + 1 && S.notes.some((n) => /\(conflict\)$/.test(n.title))));
    check("editor shows the disk version after a conflict", editor.getDoc().includes("changed outside"));
  }
  { // editable hotkeys: record, conflict, reset
    document.querySelector('[data-cat="hotkeys"]').click(); await sleep(100);
    const press = (k, extra = {}) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, metaKey: isMac, ctrlKey: !isMac, bubbles: true, cancelable: true, ...extra }));
    document.querySelector('[data-hk="new"]').click(); await sleep(60);
    press("k"); await sleep(60);
    check("hotkey conflict is refused", HK.custom.new === undefined && /Already used/.test(document.querySelector(".plg-err")?.textContent || ""));
    press("j", { shiftKey: true }); await sleep(80);
    check("hotkey can be changed", HK.custom.new === "Mod+Shift+J");
    document.querySelector('[data-hk-reset="new"]').click(); await sleep(60);
    check("hotkey can be reset", HK.custom.new === undefined);
  }
  setCat("fonts");
  await sleep(100);
  check("category switch shows Fonts rows", $("pref-title").textContent === "Appearance" && document.querySelector("#pref-tabs [aria-selected=true]")?.textContent === "Fonts" && !!document.querySelector('[data-slide="fontSize"]'));
  const sl = document.querySelector('[data-slide="fontSize"]');
  sl.value = "19"; sl.dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(100);
  check("slider applies live", settings.get().fontSize === 19 && getComputedStyle(document.documentElement).getPropertyValue("--editor-size").trim() === "19px");
  settings.set({ fontSize: 16 });
  setCat("fonts");
  await sleep(100);
  check("fonts category has dropdowns + sample", document.querySelectorAll(".dd").length >= 8 && !!document.querySelector(".font-sample"));
  document.querySelector('[data-dd="editorFont"]').click();
  await sleep(80);
  check("font dropdown lists families with groups", document.querySelectorAll("#menu .menu-item").length >= 15 && document.querySelectorAll("#menu .menu-head").length >= 4);
  [...document.querySelectorAll("#menu .menu-item")].find((b) => b.textContent.includes("Menlo")).click();
  await sleep(80);
  check("dropdown choice applies", settings.get().editorFont === "menlo" && getComputedStyle(document.documentElement).getPropertyValue("--editor-font").includes("Menlo") && !document.getElementById("menu"));
  settings.set({ codeFont: "courier", ligatures: false, previewFont: "georgia", previewSize: 20, uiFont: "system", editorWeight: 500, previewWeight: 300 });
  await sleep(50);
  const rs = getComputedStyle(document.documentElement);
  check("font settings reach css vars", rs.getPropertyValue("--font-mono").includes("Courier") && rs.getPropertyValue("--ligatures").trim() === "none" && rs.getPropertyValue("--preview-size").trim() === "20px" && rs.getPropertyValue("--preview-font").includes("Georgia") && !rs.getPropertyValue("--font-ui").includes("Geist") && rs.getPropertyValue("--editor-weight").trim() === "500" && rs.getPropertyValue("--preview-weight").trim() === "300");
  settings.set({ editorFont: "custom", editorCustom: "JetBrains Mono!<>" });
  await sleep(50);
  check("custom font sanitised, input row appears", settings.get().editorCustom === "JetBrains Mono" && getComputedStyle(document.documentElement).getPropertyValue("--editor-font").startsWith('"JetBrains Mono"') && !!document.querySelector('[data-text="editorCustom"]'));
  settings.set({ editorFont: "geistmono", editorCustom: "", codeFont: "geistmono", ligatures: true, previewFont: "geist", previewSize: 17, uiFont: "geist", editorWeight: 400, previewWeight: 400 });
  setCat("themes");
  await sleep(100);
  {
    const paper = {
      vague: "141415", gruvbox: "282828", osaka: "001419", kanagawa: "1f1f28", mono: "0f0f0f",
      tokyoDay: "e1e2e7", tokyoStorm: "24283b", tokyoNight: "1a1b26", monokaiLight: "faf4f2",
      monokai: "272822", lightOwl: "fbfbfb", nightOwl: "011627", latte: "eff1f5", mocha: "1e1e2e",
      dawn: "faf4ed", rosePine: "191724", nordLight: "eceff4", nord: "2e3440", oneLight: "fafafa", oneDark: "282c34",
    };
    const root = document.documentElement;
    const token = key => root.style.getPropertyValue("--" + key);
    check("themes: all cards", document.querySelectorAll(".theme-card").length === 21 + Object.keys(custom).length);
    for (const [id, bg] of Object.entries(paper)) {
      document.querySelector(`.theme-card[data-v="${id}"]`).click();
      check("palette " + id, token("paper-c") === "#" + bg && root.dataset.theme === THEMES[id].base &&
        token("code-fn") === token("tag-0") && token("status-3") === token("tag-1") &&
        Object.keys(themeVars("vague")).every(k => root.style.getPropertyValue(k)));
    }
    const action = key => document.querySelector(`[data-theme-action="${key}"]`).click();
    $("theme-new").click();
    const color = document.querySelector('[data-color="accent"]');
    color.value = "#abcdef";
    color.dispatchEvent(new Event("input", { bubbles: true }));
    check("custom live preview", token("accent") === "#abcdef" && settings.get().theme === "oneDark");
    action("duplicate");
    action("save");
    const saved = settings.get().theme;
    check("custom saved", JSON.parse(localStorage.getItem("themes.custom.v1"))[saved].accent === "#abcdef");
    $("theme-edit").click();
    const edited = document.querySelector('[data-color="accent"]');
    edited.value = "#123456";
    edited.dispatchEvent(new Event("input", { bubbles: true }));
    action("cancel");
    check("cancel restores saved theme", token("accent") === "#abcdef" && custom[saved].name.endsWith(" copy"));
    $("theme-new").click();
    action("import");
    const paste = document.querySelector(".theme-editor textarea");
    paste.value = JSON.stringify({ ...custom[saved], bg: "red;} body{display:none" });
    action("load");
    check("reject CSS injection", document.querySelector(".theme-editor output").textContent.includes("bg") && token("paper-c") !== "red;} body{display:none");
    paste.value = JSON.stringify({ ...custom[saved], name: "Imported", done: "#11cc88" });
    action("load");
    action("save");
    check("import custom", settings.get().theme !== saved && token("status-3") === "#11cc88");
    for (const id of [settings.get().theme, saved]) {
      settings.set({ theme: id });
      $("theme-edit").click();
      action("delete");
      action("delete");
    }
    check("custom removed", !custom[saved] && settings.get().theme === "default");
  }
  document.querySelector('.theme-card[data-v="gruvbox"]').click();
  await sleep(100);
  check("theme applies palette + forces dark", document.documentElement.dataset.palette === "gruvbox" && document.documentElement.dataset.theme === "dark" && getComputedStyle(document.documentElement).getPropertyValue("--paper-c").trim() === "#282828" && !document.querySelector('[data-set="appearance"]'));
  settings.set({ theme: "default" });
  await sleep(50);
  check("default theme restores tokens", document.documentElement.style.getPropertyValue("--paper-c") === "" && !!document.querySelector('[data-set="appearance"]'));
  $("pref-search").value = "vim"; $("pref-search").dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(100);
  check("search finds Vim keys only", document.querySelectorAll("#settings-body .s-row").length >= 1 && !!document.querySelector('[data-toggle="vim"]') && !document.querySelector('[data-slide="fontSize"]'));
  $("pref-search").value = "zzzz"; $("pref-search").dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(50);
  check("search shows empty state", !!document.querySelector(".s-empty"));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await sleep(300);
  check("escape closes settings", $("settings").hidden);
  settings.set({ transparency: false });
  check("transparency off makes panes opaque", document.documentElement.dataset.glass === "off" && getComputedStyle(document.documentElement).getPropertyValue("--a-sidebar").trim() === "100%");
  settings.set({ transparency: true });
  check("transparency on by default", document.documentElement.dataset.glass === "on" && DEFAULTS.transparency === true);
  settings.set({ animations: false });
  check("animations off flag", document.documentElement.dataset.motion === "off");
  settings.set({ animations: true });

  // settings: line numbers, wrap, vim, code highlighting
  const doc0 = editor.getDoc();
  const block = "\n```rust\nfn main() { let x = 42; // hi\n}\n```\n";
  editor.view.dispatch({ changes: { from: doc0.length, insert: block } });
  settings.set({ lineNumbers: "relative" });
  const line3 = editor.view.state.doc.line(3).from;
  editor.view.dispatch({ selection: { anchor: line3 } });
  await sleep(300);
  const nums = [...document.querySelectorAll(".cm-numbers .cm-gutterElement:not([style*=\"hidden\"]) .cm-num")].map((n) => n.textContent);
  check("relative numbers (3 current, neighbours 1/2)", nums[2] === "3" && nums[0] === "2" && nums[1] === "1");
  settings.set({ lineNumbers: "absolute" });
  await sleep(150);
  check("absolute numbers", [...document.querySelectorAll(".cm-numbers .cm-gutterElement:not([style*=\"hidden\"]) .cm-num")].slice(0, 3).map((n) => n.textContent).join() === "1,2,3");
  settings.set({ wordWrap: false });
  await sleep(100);
  check("wrap off", !document.querySelector(".cm-lineWrapping"));
  settings.set({ wordWrap: true });
  await sleep(100);
  check("wrap on", !!document.querySelector(".cm-lineWrapping"));
  await sleep(700);
  const colours = new Set([...document.querySelectorAll(".cm-line span")].map((e) => getComputedStyle(e).color));
  check("rust block highlighted (" + colours.size + " colours)", colours.size >= 3);
  editor.view.dispatch({ changes: { from: editor.view.state.doc.length, insert: "\n# Heading\n\nSee [[Quick capture]] and **bold**.\n" } });
  setMode("preview");
  await sleep(800);
  const pv = $("preview");
  check("preview hides editor", getComputedStyle($("editor")).display === "none" && getComputedStyle(pv).display !== "none");
  check("preview renders heading + code", !!pv.querySelector("h1") && !!pv.querySelector("pre.pv-code code"));
  check("preview highlights rust", new Set([...pv.querySelectorAll("pre.pv-code span")].map((e) => getComputedStyle(e).color)).size >= 3);
  setMode("split");
  await sleep(300);
  check("split shows both", getComputedStyle($("editor")).display !== "none" && getComputedStyle(pv).display !== "none");
  setMode("source");
  settings.set({ lineHeight: 2.0, fontSize: 18 });
  await sleep(150);
  check("line height + size via css vars", getComputedStyle(document.documentElement).getPropertyValue("--editor-lh").trim() === "2" && getComputedStyle(document.querySelector(".cm-content")).fontSize === "18px");
  settings.set({ vim: true });
  await sleep(300);
  check("vim badge NORMAL", !$("vim-badge").hidden && $("vim-badge").textContent === "NORMAL");
  editor.ex("set nonumber");
  check(":set nonumber", settings.get().lineNumbers === "off");
  editor.ex("set rnu");
  check(":set rnu", settings.get().lineNumbers === "relative");
  editor.ex("set nowrap");
  check(":set nowrap", settings.get().wordWrap === false);
  await vimSelftest({ check, sleep, editor });
  settings.reset();
  await sleep(200);
  editor.focus();
  await sleep(100);
  editor.view.dispatch({ selection: { anchor: 1 } });
  await sleep(250);
  const bar = editor.view.dom.querySelector(".cm-cursor");
  const x0 = bar.getBoundingClientRect().left;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  editor.view.dispatch({ selection: { anchor: 6 } });
  // Wait for CM's measure pass, then sample the transition on its own clock.
  let glide;
  for (let frame = 0; frame < 12 && !glide; frame++) {
    await new Promise(requestAnimationFrame);
    glide = bar.getAnimations().find(a => a.transitionProperty === "left");
    if (reduced && bar.getBoundingClientRect().left !== x0) break;
  }
  if (glide) {
    glide.pause();
    glide.currentTime = glide.effect.getTiming().duration / 2;
  }
  const xMid = bar.getBoundingClientRect().left;
  glide?.finish();
  const x1 = bar.getBoundingClientRect().left;
  check("caret moves with an animation", x1 > x0 && (reduced ? !glide : xMid > x0 && xMid < x1));
  await multiCursorSelftest({ check, sleep, editor, actions: ACTIONS });
  await editorMotionSelftest({ check, sleep, editor });
  settings.set({ vim: true });
  await sleep(200);
  editor.focus();
  editor.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  editor.view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: ":", shiftKey: true, bubbles: true }));
  await sleep(300);
  const vp = document.querySelector(".cm-vim-panel"), pb = document.querySelector(".pane").getBoundingClientRect();
  settings.set({ cursorMotion: "calm" });
  await sleep(50);
  const cur = editor.view.dom.querySelector(".cm-fat-cursor");
  const cs = cur && getComputedStyle(cur);
  check("caret glides and breathes", !!cs && (reduced ? cs.animationName === "none" : cs.transitionProperty.includes("left") && cs.animationName.startsWith("cur-")) && document.documentElement.dataset.smooth === "on");
  check("vim panel inside pane", !!vp && vp.getBoundingClientRect().left >= pb.left && vp.getBoundingClientRect().right <= pb.right + 1);
  settings.set({ vim: false });
  check("reset restores defaults", settings.get().vim === false && $("vim-badge").hidden);

  { // onboarding: welcome when unset, Next/Back/Skip, all tour targets exist, confetti starts & cleans up, flag set
    localStorage.removeItem(OB_KEY);
    check("onboarding flag unset before first run", !onboarding.isOnboarded());
    if (!onboarding.isOnboarded()) onboarding.open();
    await sleep(80);
    check("welcome appears when flag is unset", onboarding.isOpen() && !!document.querySelector("#onboarding .ob-sheet") && !!document.querySelector("#onboarding .app-mark"));
    // Next / Back across stepper steps (never call agents_install)
    document.querySelector("[data-ob-next]").click(); await sleep(60);
    check("welcome Next goes to vault step", onboarding.state().step === 1 && !!document.getElementById("ob-vault-path"));
    document.querySelector("[data-ob-next]").click(); await sleep(120);
    check("welcome Next goes to AI step with 5 agents", onboarding.state().step === 2 && document.querySelectorAll(".ob-agent-row").length === 5);
    document.querySelector("[data-ob-back]").click(); await sleep(60);
    check("welcome Back returns to vault step", onboarding.state().step === 1);
    document.querySelector("[data-ob-back]").click(); await sleep(60);
    check("welcome Back returns to welcome step", onboarding.state().step === 0);
    // Skip from welcome step sets flag with no confetti
    document.querySelector("[data-ob-skip]").click(); await sleep(60);
    check("skip on welcome step closes, sets flag, no confetti", !onboarding.isOpen() && onboarding.isOnboarded() && !document.getElementById("ob-confetti"));
    // Spotlight tour: all targets exist, Next/Back work, skip mid-tour triggers confetti + ready card
    localStorage.removeItem(OB_KEY);
    onboarding.open();
    onboarding.startTour();
    await sleep(80);
    let allTargetsOk = true;
    for (let i = 0; i < TOUR_STEPS.length; i++) {
      const el = resolveTourTarget(TOUR_STEPS[i]);
      const r = el?.getBoundingClientRect();
      if (!el || !r || r.width <= 0 || r.height <= 0) { allTargetsOk = false; break; }
      if (i < TOUR_STEPS.length - 1) {
        document.querySelector(".ob-tip [data-ob-next]").click();
        await sleep(30);
      }
    }
    check(`all ${TOUR_STEPS.length} tour spotlight targets exist`, allTargetsOk && onboarding.state().tourIdx === TOUR_STEPS.length - 1);
    document.querySelector(".ob-tip [data-ob-back]").click(); await sleep(40);
    check("tour Back steps backward", onboarding.state().tourIdx === TOUR_STEPS.length - 2);
    // Skip mid-tour -> confetti starts + ready card shown + flag set
    document.querySelector(".ob-tip [data-ob-skip]").click(); await sleep(80);
    const confettiStarted = !!document.getElementById("ob-confetti");
    const readyShown = onboarding.state().phase === "ready" && document.querySelector(".ob-ready h2")?.textContent === OB_TEXT.readyTitle;
    check("mid-tour skip shows confetti + ready card + sets flag", confettiStarted && readyShown && onboarding.isOnboarded());
    await sleep(2700);
    check("confetti cleans up in < 3 s", !document.getElementById("ob-confetti"));
    document.querySelector("[data-ob-done]").click(); await sleep(60);
    check("finishing ready card closes onboarding", !onboarding.isOpen() && !document.getElementById("onboarding"));
    localStorage.setItem(OB_KEY, "1");
  }

  { // seasonal (Dec 1 – Jan 31): date window, defaults off, one-time prompt, toggles, settings visibility
    check(
      "season date window inside/outside",
      isInSeason(parseDateFlag("2026-12-01"))
        && isInSeason(parseDateFlag("2026-12-20"))
        && isInSeason(parseDateFlag("2027-01-01"))
        && isInSeason(parseDateFlag("2027-01-31"))
        && !isInSeason(parseDateFlag("2026-11-30"))
        && !isInSeason(parseDateFlag("2027-02-01"))
        && !isInSeason(parseDateFlag("2026-07-15"))
        && seasonKeyFor(parseDateFlag("2026-12-20")) === "season.xmas.2026"
        && seasonKeyFor(parseDateFlag("2027-01-15")) === "season.xmas.2026"
    );
    check("seasonal effects off by default", settings.get().seasonSnow === false && settings.get().seasonLights === false && !document.getElementById("season-snow") && !document.getElementById("season-lights"));

    // Activate December date & test one-time prompt
    season.setDateOverride("2026-12-20");
    localStorage.removeItem("season.xmas.2026");
    check("season prompt opens once when active and unseen", season.maybeShowPrompt() && season.isPromptOpen() && !!document.getElementById("season-prompt"));
    document.querySelector("[data-sp-dismiss]").click(); await sleep(40);
    check(`season prompt No thanks closes, remembers choice, keeps effects off (open=${season.isPromptOpen()} seen=${season.hasSeenPrompt()} snow=${settings.get().seasonSnow} lights=${settings.get().seasonLights})`, !season.isPromptOpen() && season.hasSeenPrompt() && !settings.get().seasonSnow && !settings.get().seasonLights);
    check("season prompt does not show a second time in same season", !season.maybeShowPrompt() && !season.isPromptOpen());

    // Toggles create and remove snow canvas + lights garland
    settings.set({ seasonSnow: true, seasonLights: true, seasonSnowIntensity: 80 });
    await sleep(60);
    check("season toggles create snow canvas and lights garland", !!document.getElementById("season-snow") && !!document.getElementById("season-lights") && season.snowCount() > 0 && season.snowCount() <= 80);

    // Settings Seasonal section visible inside season
    PREF.cat = "general";
    await openSettings(); await sleep(60);
    const bodyIn = $("settings-body").textContent || "";
    check("settings Seasonal section visible inside season", bodyIn.includes(SEASON_TEXT.sectionTitle) && !!$("settings-body").querySelector('[data-toggle="seasonSnow"]') && !!$("settings-body").querySelector('[data-toggle="seasonLights"]') && !!$("settings-body").querySelector('[data-slide="seasonSnowIntensity"]'));

    // Outside season: effects forced off and settings section hidden
    season.setDateOverride("2026-06-15");
    renderSettings(); await sleep(60);
    const bodyOut = $("settings-body").textContent || "";
    check("outside season forces effects off and hides Seasonal settings", !document.getElementById("season-snow") && !document.getElementById("season-lights") && !bodyOut.includes(SEASON_TEXT.sectionTitle) && !$("settings-body").querySelector('[data-toggle="seasonSnow"]'));

    closeSettings(); await sleep(160);
    settings.set({ seasonSnow: false, seasonLights: false, seasonSnowIntensity: 50 });
    season.setDateOverride("2026-12-20");
    check("turning seasonal toggles off removes canvas and garland", !document.getElementById("season-snow") && !document.getElementById("season-lights"));
    season.setDateOverride(null);
  }

  await selftestPreviewPower({ preview, host: $("preview"), setMode, check, sleep });

  editor.view.dispatch({ changes: { from: 0, to: editor.getDoc().length, insert: doc0 } });
  await sleep(900);
  {
    settings.set({ vimNavigation: true });
    const key = (key, extra = {}) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
    await applyFilter("");
    await pickNav("all");
    zoneFocus("list");
    const mod = { metaKey: isMac, ctrlKey: !isMac };
    const task = "- [ ] Example\n";
    editor.view.dispatch({ changes: { from: 0, insert: task }, selection: { anchor: 3 } });
    key("x", { ...mod, shiftKey: true });
    check("task shortcut checks current line", editor.getDoc().startsWith("- [x] Example"));
    editor.view.dispatch({ changes: { from: 0, to: task.length } });
    {
      const v = editor.view, tick = String.fromCharCode(96);
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: tick + tick }, selection: { anchor: 2 } });
      const handled = v.state.facet(EditorView.inputHandler).some((h) => h(v, 2, 2, tick, () => v.state.update({})));
      check("third backtick opens a complete fence", handled && editor.getDoc() === tick.repeat(3) + "\n\n" + tick.repeat(3) && v.state.selection.main.head === 3);
      v.dispatch({ changes: { from: 0, to: v.state.doc.length } });
    }
    {
      const v = editor.view;
      const type = (ch) => {   // like typing: the editor's input handlers first, the plain insert otherwise
        const { from, to } = v.state.selection.main;
        if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, () => v.state.update({})))) v.dispatch({ changes: { from, to, insert: ch }, selection: { anchor: from + ch.length } });
      };
      const set = (doc, at) => v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: doc }, selection: { anchor: at } });
      const head = () => v.state.selection.main.head;
      const key = (k) => v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      set("", 0); type("$");
      check("$ closes itself", editor.getDoc() === "$$" && head() === 1);
      type("x"); type("$");
      check("$ steps over its closing sign", editor.getDoc() === "$x$" && head() === 3);
      set("", 0); type("$"); type("$");
      check("second $ makes a $$ pair", editor.getDoc() === "$$$$" && head() === 2);
      type("a"); type("$"); type("$");
      check("$$ steps over both closing signs", editor.getDoc() === "$$a$$" && head() === 5);
      set("", 0); type("$"); type("$"); key("Enter");
      check("Enter in $$|$$ opens a display block", editor.getDoc() === "$$\n\n$$" && head() === 3);
      set("", 0); type("$"); key("Backspace");
      check("Backspace in an empty $ pair removes both", editor.getDoc() === "");
      set("cost 5", 6); type("$");
      check("$ after a digit stays a plain sign", editor.getDoc() === "cost 5$");
      set("word", 0); v.dispatch({ selection: { anchor: 0, head: 4 } }); type("$");
      check("$ wraps a selection", editor.getDoc() === "$word$");
      set("`a ", 3); type("$");
      check("$ in inline code stays plain", editor.getDoc() === "`a $");
      v.dispatch({ changes: { from: 0, to: v.state.doc.length } });
    }
    {
      const v = editor.view, before = S.mode;
      const long = Array.from({ length: 70 }, (_, i) => `## Part ${i}\n\nText of part ${i}, long enough to be a paragraph of its own.\n`).join("\n");
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: long } });
      setMode("split"); await sleep(600);
      const ed = v.scrollDOM, pv = $("preview");
      ed.scrollTop = (ed.scrollHeight - ed.clientHeight) / 2; await sleep(200);
      const down = pv.scrollTop > 100;
      pv.scrollTop = 0; await sleep(200);
      check("split view: preview follows the editor, and the editor follows the preview", down && ed.scrollTop < 10);
      setMode(before); v.dispatch({ changes: { from: 0, to: v.state.doc.length } });
    }
    {
      const v = editor.view;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "Plain $x^2 + \\alpha$ and\n\n$$\\frac{a}{b}$$\n" } });
      await sleep(250);
      const lines = [...v.dom.querySelectorAll(".cm-line")].map((l) => l.querySelectorAll(".cm-math-delim").length);
      check("formulas get delimiter and token highlighting", lines[0] === 2 && v.dom.querySelectorAll(".cm-line span[class]:not(.cm-math-delim)").length > 3);
      v.dispatch({ changes: { from: 0, to: v.state.doc.length } });
      const t = toast("Selftest", { kind: "error" });
      await sleep(80);
      check("toast shows a glass pill with a kind", !!document.querySelector("#toasts .toast[data-kind=error] .toast-ico svg") && t.isConnected);
      t.remove();
    }
    key("s", mod);
    await S.saving;
    check("save shortcut flushes immediately", !S.dirty && $("save-state").textContent === "Saved");
    key("p", mod);
    check("alternate shortcut opens palette", P.open && P.mode === "command");
    key("Escape"); key("Escape");
    key("o", { ...mod, shiftKey: true });
    check("quick switcher only offers notes", P.open && P.items.length && P.items.every(item => item.group === PALETTE_TEXT.groupNotes));
    key("Escape"); key("Escape");
    key("l", { ...mod, shiftKey: true });
    check("list shortcut hides list", document.querySelector(".list").inert);
    key("f", mod);
    check("search reveals hidden list", document.activeElement === $("filter") && !document.querySelector(".list").inert);
    key("Escape");
    key("g"); await sleep(1000);
    check("pending sequence expires", !navKeys.pending);

    key("g"); key("g"); await sleep(160);
    const notes = visible();
    check("gg selects first note", S.current === notes[0].id);
    key("j"); await sleep(160);
    check("j selects next note", S.current === notes[1].id);
    key("k"); await sleep(160);
    check("k selects previous note", S.current === notes[0].id);
    key("G"); await sleep(160);
    check("G selects last note", S.current === notes.at(-1).id);
    key("h"); check("h focuses sidebar", document.activeElement === $("sidebar"));
    key("l"); check("l focuses list", document.activeElement === $("rows"));
    key("/");
    const id = S.current;
    check("typing stays in search", document.activeElement === $("filter") && key("j") && key("d") && key("d") && !navKeys.pending);
    key("Escape");
    const pin = byId(id).pinned;
    key("p"); await sleep(180);
    check("p toggles pin", byId(id).pinned !== pin);
    key("p"); await sleep(180);
    key("d"); key("d");
    check("dd waits for confirmation", !!document.querySelector(".key-help[open]") && !byId(id).trashed);
    key("Enter"); await sleep(350);
    check("confirmed dd trashes note", byId(id)?.trashed);
    key("u"); await sleep(350);
    check("u restores note", S.current === id && !byId(id).trashed);
    key("5"); key("k"); await sleep(160);
    check("numeric prefix moves five rows", S.current === visible()[Math.max(0, visible().findIndex(n => n.id === id) - 5)].id);
    openPalette();
    check("palette query accepts typing", key("j") && P.index === 0);
    key("Escape"); key("j");
    check("palette normal mode moves selection", P.open && P.index === 1);
    key("Escape");
    settings.set({ vim: true });
    zoneFocus("edit");
    key("w", { ctrlKey: true }); key("h");
    check("Ctrl-w h leaves editor", document.activeElement === $("rows"));
    key("l"); key("Escape"); key("Escape");
    check("double Escape leaves Vim normal mode", document.activeElement === $("rows"));
    settings.set({ vim: false });
    await openSettings();
    setCat("general");
    key("j"); check("settings j highlights next row", zoneRows("prefs")[1]?.classList.contains("vim-row"));
    const before = settings.get().transparency;
    key(" "); check("space toggles setting", settings.get().transparency !== before);
    key(" ");
    key("g"); key("t"); check("gt changes category", PREF.cat !== "general");
    setCat("hotkeys");
    document.querySelector('[data-hk="new"]').click();
    key("j"); check("recorder takes priority over Vim", HK.recording === "new" && !navKeys.pending);
    key("Escape"); closeSettings();
    settings.set({ vimNavigation: false });
  }
  closeSettings(); settings.set({ vim: false, vimNavigation: false }); await sleep(600);
  await testLinks({editor, check, sleep, newNote, openWiki, S, go, setMode});
  await org.selftest(check);
  selftestTray(check);
  await (await import("./graph/selftest.js")).graphSelftest({ check, sleep, api, showGraph, openNote, S });
  await (await import("./calendar/selftest.js")).calendarSelftest({ check, sleep, api, showCalendar, calendar: () => calendar, openNote, S, editor });
  await (await import("./home/selftest.js")).homeSelftest({ check, sleep, api, showView, smart, pickNav, openNote, refreshAll, S, visible });
  setMode("source");
  await (await import("./agent-writer-selftest.js")).agentWriterSelftest({ check, sleep, editor, S });
  await (await import("./suggest-selftest.js")).suggestSelftest({ check, sleep, editor, S });
  await extSelftest({ check, sleep, editor, preview, setMode, openSettings, closeSettings, setCat, pluginHost, openNote, byId, S, $ });
  await templates.templateVaultSelftest(check, templateContext());
  await conflictsTest(check, api);
  await vaultSearchSelftest({ check, sleep,
    create: async (title, body) => { const id = await api.create("", title); await api.write(id, body); await refreshAll(); return id; },
    read: async (id) => (await api.read(id)).body,
    remove: async (id) => { await api.trash(id); await syncExternal(true); },
    currentId: () => S.current,
    getSelection: () => { const r = editor.view.state.selection.main; return editor.view.state.sliceDoc(r.from, r.to); },
  });
  await tabsSelftest({ check, sleep, tabs, openNote, newNote, api, refreshAll, S, editor, $ });
  {
    await newNote(); const id = S.current;
    const front = "---\n# kept\nodd: {a: 1}\n---\n\n";
    await invoke("set_front", { id, expect: await invoke("note_front", { id }), front });
    await refreshAll(); await openNote(id); await sleep(400);
    check("properties: strip shows the field", !!document.querySelector("#meta .props")?.textContent.includes("odd"));
    check("properties: opening changes nothing", (await invoke("note_front", { id })) === front);
  }
  await log("DONE");
}

boot().catch((e) => { console.error(e); document.body.insertAdjacentHTML("beforeend", `<pre style="padding:24px;user-select:text">${esc(e?.stack || e)}</pre>`); });
