// Search and replace across all notes: a panel over the note list with matches grouped by note, a preview of
// every replacement, include/exclude, and one undo for the whole operation. Matching and writing happen in the
// backend (src-tauri/src/replace.rs, web/web/replace-core.js).
import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { i18nObject, f, tx, txn, onLanguageChange } from "./i18n.js";
import { icon } from "./icons.js";

export const TEXT = i18nObject("vault-search", {
  title: "Search and replace", close: "Close", query: "Search all notes", replacement: "Replace with",
  case: "Match case", word: "Whole word", regex: "Regular expression",
  notebook: "Notebook", tag: "Tag", allNotebooks: "All notebooks", allTags: "All tags",
  replaceAll: "Replace all", undo: "Undo replace", more: "Show more notes", none: "No matches.",
  searching: "Searching…", truncated: "The search stopped early. Narrow it to see everything.",
  include: f("Include {0}"), includeMatch: f("Include match on line {0}"),
  found: (matches, notes) => `${txn(matches, "{n} match", "{n} matches")} · ${txn(notes, "{n} note", "{n} notes")}`,
  hidden: (n) => txn(n, "{n} more match not shown", "{n} more matches not shown"),
  confirmReplace: (matches, notes) => `${txn(matches, "Replace {n} match", "Replace {n} matches")} · ${txn(notes, "{n} note", "{n} notes")}?`,
  confirmRemove: (matches, notes) => `${txn(matches, "Remove {n} match", "Remove {n} matches")} · ${txn(notes, "{n} note", "{n} notes")}?`,
  replaced: (matches, notes) => `${txn(matches, "Replaced {n} match", "Replaced {n} matches")} · ${txn(notes, "{n} note", "{n} notes")}`,
  restored: (notes) => txn(notes, "Restored {n} note", "Restored {n} notes"),
  skipped: f("Changed since, left as is: {0}"), failed: f("Not saved: {0}"),
});

const PAGE = 100;
let host, root;
const Q = { query: "", replacement: "", case: false, word: false, regex: false, folder: "", tag: "" };
let found = null, error = "", pending = false, busy = false, shown = PAGE, seq = 0, timer, armed = false;
let report = "", canUndo = false;
const excluded = new Map();   // note id -> { rev, all, skip: Set of match ordinals }

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in node && k !== "list") node[k] = v; else node.setAttribute(k, v);
  }
  node.append(...kids.filter((k) => k != null && k !== false));
  return node;
};
const part = (name) => root.querySelector("." + name);
export const isOpen = () => !!root;

const exclusion = (hit) => {
  let x = excluded.get(hit.id);
  if (!x || x.rev !== hit.rev) excluded.set(hit.id, x = { rev: hit.rev, all: false, skip: new Set() });
  return x;
};
/** What "Replace all" would do now. */
function selection() {
  let matches = 0;
  const items = [];
  for (const hit of found?.hits || []) {
    const x = exclusion(hit);
    const count = x.all ? 0 : hit.count - x.skip.size;
    if (!count) continue;
    matches += count;
    items.push({ id: hit.id, rev: hit.rev, skip: [...x.skip] });
  }
  return { matches, items };
}

/** Text with [from, to) ranges marked. */
function highlighted(text, ranges) {
  const out = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a < at) continue;
    out.push(text.slice(at, a), el("mark", { className: "p-hl" }, text.slice(a, b)));
    at = b;
  }
  out.push(text.slice(at));
  return out;
}

const visible = (s) => s.replace(/\r?\n/g, "↵").replace(/\t/g, " ");

function group(hit) {
  const x = exclusion(hit);
  const head = el("div", { className: "vs-note" });
  if (hit.count) {
    const box = el("input", { type: "checkbox", checked: !x.all && x.skip.size < hit.count, "aria-label": TEXT.include(hit.title) });
    box.indeterminate = !x.all && x.skip.size > 0 && x.skip.size < hit.count;
    box.onchange = () => { x.all = !box.checked; x.skip.clear(); renderGroups(hit); };
    head.append(box);
  }
  const name = el("button", { className: "vs-name vs-go", type: "button" },
    el("span", { className: "vs-title" }, ...highlighted(hit.title, hit.titleRanges)),
    el("span", { className: "vs-folder" }, hit.folder),
    el("span", { className: "vs-count" }, hit.count ? String(hit.count) : ""));
  name.onclick = () => host.jump(hit.id, hit.matches[0]);
  head.append(name);
  const section = el("section", { className: "vs-group" }, head);
  section.dataset.id = hit.id;
  for (const m of hit.matches) {
    const on = !x.all && !x.skip.has(m.n);
    const box = el("input", { type: "checkbox", checked: on, "aria-label": TEXT.includeMatch(m.line + 1) });
    box.onchange = () => {
      if (x.all) { x.all = false; for (let i = 0; i < hit.count; i++) x.skip.add(i); }
      if (box.checked) x.skip.delete(m.n); else x.skip.add(m.n);
      renderGroups(hit);
    };
    const preview = on && Q.replacement !== "";
    const go = el("button", { className: "vs-snippet vs-go", type: "button" },
      visible(m.pre),
      el(preview ? "del" : "mark", { className: "p-hl" }, visible(m.hit)),
      preview && el("ins", {}, visible(m.rep)),
      visible(m.post));
    go.onclick = () => host.jump(hit.id, m);
    section.append(el("div", { className: on ? "vs-match" : "vs-match off" }, box, go));
  }
  const rest = hit.count - hit.matches.length;
  if (rest > 0) section.append(el("div", { className: "vs-rest" }, TEXT.hidden(rest)));
  return section;
}

/** Redraws one group after its checkboxes changed, keeping the focus where it was. */
function renderGroups(hit) {
  const old = part("vs-results").querySelector(`[data-id="${hit.id}"]`);
  const at = [...old.querySelectorAll("input")].indexOf(document.activeElement);
  const next = group(hit);
  old.replaceWith(next);
  if (at >= 0) next.querySelectorAll("input")[at]?.focus();
  armed = false;
  renderStatus();
}

function renderStatus() {
  const { matches, items } = selection();
  const button = part("vs-replace-all");
  button.disabled = pending || busy || !matches;
  if (!matches) armed = false;
  button.textContent = !armed ? TEXT.replaceAll : (Q.replacement === "" ? TEXT.confirmRemove : TEXT.confirmReplace)(matches, items.length);
  button.classList.toggle("primary", armed);
  part("vs-summary").textContent = error || (pending ? TEXT.searching
    : !Q.query ? "" : !found?.hits.length ? TEXT.none : TEXT.found(found.total, found.hits.length))
    + (found?.truncated && !pending ? " " + TEXT.truncated : "");
  part("vs-summary").classList.toggle("error", !!error);
  part("vs-report").textContent = report;
  const undo = part("vs-undo");
  undo.hidden = !canUndo;
  undo.disabled = busy;
}

function renderResults() {
  const list = part("vs-results");
  const hits = found?.hits || [];
  const top = list.scrollTop;
  list.replaceChildren(...hits.slice(0, shown).map(group));
  if (hits.length > shown) {
    const more = el("button", { className: "btn vs-more", type: "button" }, TEXT.more);
    more.onclick = () => { shown += PAGE; renderResults(); };
    list.append(more);
  }
  list.scrollTop = top;
  renderStatus();
}

async function run() {
  clearTimeout(timer);
  if (busy) return;   // searches again when the replace is done
  const mine = ++seq;
  if (!Q.query) { found = null; error = ""; pending = false; if (root) renderResults(); return; }
  try {
    await host.flush();   // typed but unsaved text is searched too
    const result = await invoke("replace_find", { options: { ...Q } });
    if (mine !== seq) return;
    found = result; error = "";
  } catch (e) {
    if (mine !== seq) return;
    found = null; error = String(e?.message || e);
  }
  pending = false;
  if (root) renderResults();
}

/** Something the results depend on changed: search again shortly. */
function changed({ keep = false } = {}) {
  armed = false;
  pending = !!Q.query;
  seq++;
  if (!keep) { excluded.clear(); shown = PAGE; part("vs-results").scrollTop = 0; }
  renderStatus();
  clearTimeout(timer);
  timer = setTimeout(run, 160);
}

const names = (list) => list.slice(0, 8).join(", ") + (list.length > 8 ? "…" : "");
function problems(result) {
  return (result.skipped.length ? " " + TEXT.skipped(names(result.skipped)) : "")
    + (result.failed.length ? " " + TEXT.failed(names(result.failed.map((x) => `${x.title} (${x.error})`))) : "");
}

async function operate(action) {
  if (busy) return;
  busy = true; armed = false; error = "";
  renderStatus();
  try {
    await host.exclusive(action);
    excluded.clear();
  } catch (e) {
    report = String(e?.message || e);
  }
  busy = false;
  if (root) renderStatus();
  await run();
}

function replaceAll() {
  if (pending || busy) return;
  if (!armed) { armed = true; renderStatus(); return; }
  const { items } = selection();
  const args = { options: { ...Q }, generation: found.generation, items };
  return operate(async () => {
    const result = await invoke("replace_apply", args);
    canUndo ||= result.notes > 0;
    report = TEXT.replaced(result.replaced, result.notes) + problems(result);
  });
}

function undoReplace() {
  return operate(async () => {
    try {
      const result = await invoke("replace_undo");
      canUndo = result.failed.length > 0;
      report = TEXT.restored(result.notes) + problems(result);
    } catch (e) { canUndo = false; throw e; }
  });
}

function options(select, first, values, current) {
  select.replaceChildren(new Option(first, ""), ...values.map((v) => new Option(v, v)));
  if (current && !values.includes(current)) select.add(new Option(current, current));
  select.value = current;
}
function fillFilters() {
  options(part("vs-folder-filter"), TEXT.allNotebooks, host.folders(), Q.folder);
  options(part("vs-tag-filter"), TEXT.allTags, host.tags(), Q.tag);
}

function build() {
  const toggle = (key, label) => {
    const b = el("button", { className: "vs-toggle", type: "button", title: TEXT[key], "aria-label": TEXT[key], "aria-pressed": String(Q[key]) }, label);
    b.onclick = () => { Q[key] = !Q[key]; b.setAttribute("aria-pressed", String(Q[key])); changed(); };
    return b;
  };
  const field = (cls, label, value) => el("input", { className: cls, type: "text", value, placeholder: label, "aria-label": label, spellcheck: false, autocomplete: "off" });
  const query = field("vs-query", TEXT.query, Q.query);
  query.oninput = () => { Q.query = query.value; report = ""; changed(); };
  query.onkeydown = async (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    if (pending) await run();
    root?.querySelector(".vs-snippet, .vs-name")?.focus();
  };
  const replacement = field("vs-replacement", TEXT.replacement, Q.replacement);
  replacement.oninput = () => { Q.replacement = replacement.value; changed({ keep: true }); };
  const close = el("button", { className: "icon-btn vs-close", type: "button", "aria-label": TEXT.close, innerHTML: icon("close", 16) });
  close.onclick = () => closeVaultSearch(true);
  const all = el("button", { className: "btn vs-replace-all", type: "button" });
  all.onclick = replaceAll;
  all.onblur = () => { if (armed) { armed = false; renderStatus(); } };
  const undo = el("button", { className: "btn vs-undo", type: "button" }, TEXT.undo);
  undo.onclick = undoReplace;
  const folder = el("select", { className: "vs-folder-filter", "aria-label": TEXT.notebook });
  folder.onchange = () => { Q.folder = folder.value; changed(); };
  const tag = el("select", { className: "vs-tag-filter", "aria-label": TEXT.tag });
  tag.onchange = () => { Q.tag = tag.value; changed(); };
  const results = el("div", { className: "vs-results" });

  const panel = el("div", { className: "vsearch", role: "search", "aria-label": TEXT.title },
    el("header", { className: "vs-head", "data-tauri-drag-region": "" }, el("h2", {}, TEXT.title), close),
    el("div", { className: "vs-row" }, query, toggle("case", "Aa"), toggle("word", "W"), toggle("regex", ".*")),
    el("div", { className: "vs-row" }, replacement, all),
    el("div", { className: "vs-row" }, folder, tag),
    el("div", { className: "vs-status", "aria-live": "polite" }, el("span", { className: "vs-summary" }), el("span", { className: "vs-report" }), undo),
    results);
  panel.onkeydown = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeVaultSearch(true); return; }
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !e.target.closest(".vs-results, .vs-query")) return;
    const items = [...results.querySelectorAll(".vs-go")];
    if (!items.length) return;
    e.preventDefault();
    const at = items.indexOf(e.target.closest("div")?.querySelector(".vs-go"));
    const next = at + (e.key === "ArrowDown" ? 1 : -1);
    if (next < 0) query.focus(); else items[Math.min(items.length - 1, next)].focus();
  };
  return panel;
}

export function openVaultSearch({ query } = {}) {
  host.reveal();
  const app = document.getElementById("app");
  if (!root) {
    root = build();
    const list = document.querySelector(".list");
    for (const child of list.children) child.inert = true;
    list.append(root);
    app.classList.add("vsearching");
    fillFilters();
    // a workspace limits the list, so it limits the search too
    if (!Q.folder && host.workspace()) { Q.folder = host.workspace(); fillFilters(); }
    renderResults();
  }
  const input = part("vs-query");
  if (query) { Q.query = input.value = query; report = ""; changed(); }
  else if (Q.query) { pending = true; renderStatus(); run(); }   // notes may have changed meanwhile
  input.focus();
  input.select();
}

export function closeVaultSearch(focusBack = false) {
  if (!root) return;
  clearTimeout(timer);
  seq++;
  pending = false; armed = false;
  root.remove();
  root = null;
  for (const child of document.querySelector(".list").children) child.inert = false;
  document.getElementById("app").classList.remove("vsearching");
  if (focusBack) host.closed();
}

/** Puts the selection on a match of the open note and scrolls it to the middle. */
export function selectMatch(view, m) {
  const { doc } = view.state;
  const at = (line, col) => {
    const l = doc.line(Math.min(line + 1, doc.lines));
    return Math.min(l.from + col, l.to);
  };
  const anchor = at(m.line, m.col), head = at(m.endLine, m.endCol);
  view.focus();
  view.dispatch({ selection: { anchor, head }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
}

/** A vault switch or a new window of the app: forget what belonged to the old notes. */
export function resetVaultSearch() {
  closeVaultSearch();
  found = null; report = ""; canUndo = false; Q.folder = ""; Q.tag = "";
  excluded.clear();
}

export function initVaultSearch(options) {
  host = options;
  onLanguageChange(() => {
    if (!root) return;
    closeVaultSearch();
    openVaultSearch();
  });
}

export async function vaultSearchSelftest({ check, sleep, create, read, remove, currentId, getSelection }) {
  const a = await create("Vault search A", "alpha zebra42\nsecond Zebra42 line");
  const b = await create("Vault search B", "zebra42");
  const until = async (test) => { for (let i = 0; i < 40 && !test(); i++) await sleep(50); return test(); };
  openVaultSearch({ query: "zebra42" });
  check("vault search groups matches by note", await until(() => !pending && root.querySelectorAll(".vs-group").length === 2 && root.querySelectorAll(".vs-match mark").length === 3));
  const input = part("vs-replacement");
  input.value = "okapi";
  input.dispatchEvent(new Event("input"));
  await until(() => !pending && root.querySelector("ins"));
  check("vault search previews the replacement", root.querySelector(".vs-match ins")?.textContent === "okapi");
  root.querySelector(`.vs-group[data-id="${a}"] .vs-match:nth-of-type(3) input`).click();
  check("vault search can exclude a match", selection().matches === 2);
  const all = part("vs-replace-all");
  all.click();
  check("replace all asks first", (await read(b)) === "zebra42");
  all.click();
  await until(() => !busy && canUndo);
  check("replace all keeps excluded matches", (await read(a)) === "alpha okapi\nsecond Zebra42 line" && (await read(b)) === "okapi");
  part("vs-undo").click();
  await until(() => !busy && !canUndo);
  check("one undo restores every note", (await read(a)) === "alpha zebra42\nsecond Zebra42 line" && (await read(b)) === "zebra42");
  await until(() => !pending && root.querySelector(`.vs-group[data-id="${a}"] .vs-snippet`));
  root.querySelectorAll(`.vs-group[data-id="${a}"] .vs-snippet`)[1].click();
  check("a result jumps to the exact match", await until(() => currentId() === a && getSelection() === "Zebra42"));
  closeVaultSearch();
  Q.query = Q.replacement = ""; found = null; report = "";
  await remove(a);
  await remove(b);
}
