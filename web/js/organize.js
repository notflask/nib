import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const TEXT = {
  enter: "Open as workspace", exit: "Exit workspace", up: "Move up", down: "Move down",
  saveError: "Couldn’t save notebook layout", note: "Copy note ID", link: "Copy note link",
  book: "Copy notebook ID", tag: "Copy tag ID", copyError: "Couldn’t copy to clipboard",
  draft: "New note in new window", openError: "Couldn’t open draft",
  title: "Title", body: "Write Markdown…", save: "Save and close", root: "Notes",
  failure: "Couldn’t save. Check the vault or copy your draft before discarding.",
  discard: "Discard draft", confirm: "Confirm discard", saved: "Saved",
  create: "Create tag", suggestions: "Tag suggestions",
};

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

async function scope(folder) {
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

export function noteItems(id) {
  const external = String(generation * 2 ** 26 + id);
  return [copy(TEXT.note, external), copy(TEXT.link, "nib://note/" + external)];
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

function draft() {
  const { nav, current, notes } = host.state;
  const folder = nav.startsWith("nb:") ? nav.slice(3) : notes[current]?.folder ?? workspace;
  const query = new URLSearchParams({ generation, folder: includesFolder(folder) ? folder : workspace });
  return invoke("open_draft", { title: TEXT.draft, query: query.toString() }).catch(() => host.report(TEXT.openError));
}

export function commands() {
  return [
    { id: "new-window", title: TEXT.draft, icon: "compose", run: draft },
    workspace && { id: "workspace-exit", title: TEXT.exit, icon: "folder", run: () => scope("") },
    ...host.state.folders.filter(f => f !== workspace).map(f => ({
      id: "workspace:" + f, title: TEXT.enter + " · " + f, icon: "notebook", run: () => scope(f),
    })),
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
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "n") {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) draft();
    } else if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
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
}
