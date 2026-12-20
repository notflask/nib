import { reveal } from "./smooth-scroll.js";
import { fuzzyMatch } from "./search-ui.js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("organize", {
  enter: "Open as workspace", exit: "Exit workspace", up: "Move up", down: "Move down",
  saveError: "Couldn’t save notebook layout", note: "Copy note ID", link: "Copy note link",
  book: "Copy notebook ID", tag: "Copy tag ID", copyError: "Couldn’t copy to clipboard",
  draft: "New note in new window", openError: "Couldn’t open draft",
  title: "Title", body: "Write Markdown…", save: "Save and close", root: "Notes",
  failure: "Couldn’t save. Check the vault or copy your draft before discarding.",
  discard: "Discard draft", confirm: "Confirm discard", saved: "Saved",
  create: "Create tag", suggestions: "Tag suggestions",
});

const parent = f => f.slice(0, Math.max(0, f.lastIndexOf("/")));
const under = (f, root) => f === root || f.startsWith(root + "/");
export let workspace = "";
export const includesFolder = f => !workspace || under(f, workspace);
let generation, ranks = new Map(), pending = Promise.resolve(), host;
export const rank = path => ranks.get(path) ?? Infinity;

export async function load(folders) {
  await pending;
  const [id, layout] = await invoke("organization");
  const valid = new Set(folders);
  generation = id;
  workspace = valid.has(layout.workspace) ? layout.workspace : "";
  ranks = new Map(layout.order.filter(f => valid.has(f)).map((f,i) => [f,i]));
}

function persist(order) {
  ranks = new Map(order.map((f,i) => [f,i]));
  const args = { generation, update: { order, workspace } };
  pending = pending.then(() => invoke("organization", args)).catch(() => host.report(TEXT.saveError));
  return pending;
}

export function renamed(from, to) {
  const change = f => under(f, from) ? (to ? to + f.slice(from.length) : "") : f;
  workspace = change(workspace);
  return persist([...ranks.keys()].map(change).filter(Boolean));
}

export async function scope(folder) {
  workspace = folder;
  await persist([...ranks.keys()]);
  await host.pick("all");
}

export function chip() {
  if (!workspace) return;
  const button = document.createElement("button");
  button.className = "workspace-exit";
  button.textContent = TEXT.exit + " ×";
  button.title = workspace;
  button.onclick = () => scope("");
  document.getElementById("nav").prepend(button);
}

export function edge(from, row, y) {
  if (!from || !row || parent(from) !== parent(row.dataset.nav.slice(3))) return "";
  const rect = row.getBoundingClientRect();
  if (y < rect.top || y > rect.bottom) return "";
  const fraction = (y - rect.top) / rect.height;
  return fraction < .3 ? "before" : fraction > .7 ? "after" : "";
}

function reordered(paths, from, to, side) {
  const order = paths.filter(f => f !== from);
  order.splice(order.indexOf(to) + Number(side === "after"), 0, from);
  return order;
}

export function reorder(from, to, side) {
  const paths = host.state.folders;
  persist(reordered(paths, from, to, side));
  paths.sort(host.compare);
  host.render();
  document.querySelectorAll("#nav [data-nav]").forEach(b => {
    if (b.dataset.nav === "nb:" + from) b.focus();
  });
}

function copy(label, value) {
  return { label, run: async () => {
    try { await navigator.clipboard.writeText(value); }
    catch {
      const field = document.createElement("textarea");
      field.value = value;
      document.body.append(field);
      field.select();
      try { if (!document.execCommand("copy")) host.report(TEXT.copyError); }
      catch { host.report(TEXT.copyError); }
      finally { field.remove(); }
    }
  }};
}

function identifiers(id) {
  // mcp::execute reserves the low 26 bits for the note index.
  const external = String(generation * 2 ** 26 + id);
  return [external, "nib://note/" + external];
}

export function noteItems(id) {
  const [external, link] = identifiers(id);
  return [copy(TEXT.note, external), copy(TEXT.link, link)];
}

export function bookItems(folder) {
  const siblings = host.state.folders.filter(f => includesFolder(f) && parent(f) === parent(folder));
  const i = siblings.indexOf(folder);
  return [
    { label: TEXT.enter, run: () => scope(folder) },
    copy(TEXT.book, folder),
    i > 0 && { label: TEXT.up, run: () => reorder(folder, siblings[i-1], "before") },
    i >= 0 && siblings[i+1] && { label: TEXT.down, run: () => reorder(folder, siblings[i+1], "after") },
  ].filter(Boolean);
}

export function draft() {
  const { nav, current, notes } = host.state;
  const folder = nav.startsWith("nb:") ? nav.slice(3) : notes[current]?.folder ?? workspace;
  const query = new URLSearchParams({ generation, folder: includesFolder(folder) ? folder : workspace });
  return invoke("open_draft", { title: TEXT.draft, query: query.toString() }).catch(() => host.report(TEXT.openError));
}

export function commands(picker) {
  return [
    { id: "workspace", title: TEXT.enter, icon: "notebook", keepOpen: true,
      run: () => picker({ fromPalette: true, workspace: true }) },
    workspace && { id: "workspace-exit", title: TEXT.exit, icon: "folder", run: () => scope("") },
  ];
}

export function wire(options) {
  host = options;
  getCurrentWindow().listen("draft-created", host.refresh);
  document.addEventListener("contextmenu", e => {
    const b = e.target.closest('[data-nav^="tag:"], [data-tag]');
    if (!b) return;
    e.preventDefault();
    host.menu(b, [copy(TEXT.tag, b.dataset.tag ?? b.dataset.nav.slice(4))]);
  });
  window.addEventListener("keydown", e => {
    if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
      const b = e.target.closest("#nav [data-nav], #rows .row, [data-tag]");
      if (b) { e.preventDefault(); b.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }
    }
  }, true);
}

export const isDraft = () => new URLSearchParams(location.search).has("draft");

export async function editDraft() {
  const params = new URLSearchParams(location.search);
  const win = getCurrentWindow();
  const folder = params.get("folder");
  document.body.className = "draft";
  document.body.innerHTML = '<header></header><input><textarea></textarea><footer><output></output><button hidden></button><button></button></footer>';
  const [header, title, body, footer] = document.body.children;
  const [status, discard, save] = footer.children;
  header.textContent = folder || TEXT.root;
  title.placeholder = TEXT.title;
  body.placeholder = TEXT.body;
  title.setAttribute("aria-label", TEXT.title);
  body.setAttribute("aria-label", TEXT.body);
  save.textContent = TEXT.save;
  discard.textContent = TEXT.discard;
  let busy = false, saved = false;
  async function finish() {
    if (busy) return;
    busy = title.readOnly = body.readOnly = save.disabled = discard.disabled = true;
    try {
      if (!saved && (title.value.trim() || body.value)) {
        await invoke("publish_draft", { generation: Number(params.get("generation")), folder, title: title.value, body: body.value });
        saved = true;
      }
      await win.destroy();
    } catch {
      busy = save.disabled = discard.disabled = false;
      title.readOnly = body.readOnly = saved;
      status.textContent = saved ? TEXT.saved : TEXT.failure;
      discard.hidden = saved;
    }
  }
  discard.onclick = () => {
    if (discard.textContent === TEXT.confirm) win.destroy();
    else discard.textContent = TEXT.confirm;
  };
  discard.onblur = () => { discard.textContent = TEXT.discard; };
  save.onclick = finish;
  title.onkeydown = e => { if (e.key === "Enter") body.focus(); };
  window.addEventListener("keydown", e => {
    if ((e.metaKey || e.ctrlKey) && ["s","w"].includes(e.key.toLowerCase())) {
      e.preventDefault(); finish();
    }
  });
  await win.onCloseRequested(e => { e.preventDefault(); return finish(); });
  title.focus();
  if (params.has("test") && (await invoke("flags")).selftest) {
    title.value = "Organize draft test";
    body.value = "Secondary window";
    await win.close();
  }
}

let popup, matchTimer;
export function hideTags() {
  clearTimeout(matchTimer);
  popup?.remove();
  popup = null;
}

function* matches(tags, query) {
  const best = [];
  let exact = false, batch = 0;
  for (const {tag, count} of tags) {
    if (++batch % 256 === 0) yield;
    const {ok, score} = fuzzyMatch(tag, query);
    if (!ok) continue;
    if (tag.toLowerCase() === query.toLowerCase()) exact = true;
    const i = best.findIndex(row => row.score < score);
    if (i < 0 && best.length === 6) continue;
    best.splice(i < 0 ? best.length : i, 0, {tag, count, score});
    if (best.length > 6) best.pop();
  }
  if (!exact) best.push({tag: query});
  return best;
}

export function suggest(input, tags, mine) {
  const available = tags.filter(t => !mine.includes(t.tag));
  let rows, selected;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", "tag-options");
  function close() {
    hideTags();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  function select(index) {
    selected = (index + rows.length) % rows.length;
    Array.from(popup.children).forEach((el,i) => el.setAttribute("aria-selected", i === selected));
    input.setAttribute("aria-activedescendant", popup.children[selected].id);
    reveal(popup.children[selected]);
  }
  function accept(index) {
    input.value = rows[index].tag;
    close();
    input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true}));
  }
  input.onblur = close;
  input.oninput = () => {
    close();
    const q = input.value.trim().replace(/^#/, "");
    if (!q || /[\s,]/.test(q) || mine.includes(q)) return;
    // Bound each pass and cancel unfinished scans on the next input.
    const scan = matches(available, q);
    function step() {
      const result = scan.next();
      if (!result.done) { matchTimer = setTimeout(step); return; }
      rows = result.value;
      show();
    }
    step();
  };
  function show() {
    popup = document.createElement("div");
    popup.className = "menu tag-options";
    popup.id = "tag-options";
    popup.setAttribute("role","listbox");
    popup.setAttribute("aria-label",TEXT.suggestions);
    rows.forEach(({tag,count},i) => {
      const row = document.createElement("div");
      row.id = "tag-option-" + i;
      row.setAttribute("role","option");
      row.className = "menu-item";
      row.textContent = count ? tag + " · " + count : TEXT.create + " “" + tag + "”";
      row.onmousedown = e => { e.preventDefault(); e.stopPropagation(); accept(i); };
      popup.append(row);
    });
    const r = input.getBoundingClientRect();
    document.body.append(popup);
    popup.style.left = Math.max(8, Math.min(r.left, innerWidth - popup.offsetWidth - 8)) + "px";
    popup.style.top = (r.bottom + popup.offsetHeight < innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - popup.offsetHeight - 4)) + "px";
    input.setAttribute("aria-expanded","true");
    select(0);
  };
  input.onkeydown = e => {
    if (!popup || e.isComposing || e.shiftKey || !["ArrowDown","ArrowUp","Escape","Enter","Tab"].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape") close();
    else if (e.key.startsWith("Arrow")) select(selected + (e.key === "ArrowDown" ? 1 : -1));
    else accept(selected);
  };
  close();
}

export async function selftest(check) {
  const { folders } = host.state;
  const [a,b] = folders.filter(f => !parent(f));
  const original = [...ranks.keys()];
  if (a && b) {
    reorder(b,a,"before");
    await load(folders);
    check("sibling order persisted", rank(b) < rank(a));
    await scope(a);
    await load(folders);
    const live = host.state.notes.filter(n => !n.trashed && under(n.folder,a));
    const total = document.querySelector('#nav [data-nav="all"] .count');
    check("workspace persists and scopes counts", workspace === a && (!total || Number(total.textContent) === live.length));
    check("workspace sidebar", !!document.querySelector(".workspace-exit") &&
      [...document.querySelectorAll('#nav [data-nav^="nb:"]')].every(el => under(el.dataset.nav.slice(3), a)));
    const rect = { top: 10, bottom: 40, height: 30 };
    const row = { dataset: { nav: "nb:" + b }, getBoundingClientRect: () => rect };
    check("sibling drop zones", edge(a,row,11) === "before" && edge(a,row,39) === "after" && !edge(a,row,25));
    await scope("");
    await persist(original);
    folders.sort(host.compare);
    host.render();
  }
  const [id, link] = identifiers(19);
  check("MCP id and note URI", Number(id) === generation * 67108864 + 19 && link === "nib://note/" + id);
  const input = document.createElement("input");
  document.body.append(input);
  suggest(input, [{tag:"notebook",count:3}], []);
  input.value = "ntbk";
  input.oninput();
  check("fuzzy tag count and creation", popup.children.length === 2 && popup.firstChild.textContent.includes("3"));
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab"}));
  check("Tab accepts tag", input.value === "notebook" && !popup);
  input.value = "ntbk";
  input.oninput();
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown"}));
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));
  check("Enter accepts new tag", input.value === "ntbk" && !popup);
  input.remove();
  const query = new URLSearchParams({generation, folder:a || "", test:"1"});
  await invoke("open_draft",{title:TEXT.draft,query:query.toString()});
  const found = () => host.state.notes.some(n => n.title === "Organize draft test" && n.folder === (a || ""));
  for (let i=0; i<80 && !found(); i++) await new Promise(resolve => setTimeout(resolve, 100));
  check("secondary draft created and main refreshed", found());
}
