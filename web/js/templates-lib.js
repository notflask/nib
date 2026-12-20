import { reveal } from "./smooth-scroll.js";
import { templateBody } from "./agent-activity.js";
import { Marked } from "marked";
import { api } from "./api.js";
import { TEXT as data } from "./templates-data.js";
import { i18nObject, f, tx, txn } from "./i18n.js";
import { icon } from "./icons.js";
import { toast } from "./toast.js";

export const TEXT = i18nObject("templates-lib", {
  settings: "Templates", choose: "Choose a template", search: "Search templates…",
  start: "Start from", name: "Notebook name", create: "Create notebook", cancel: "Cancel",
  insert: "Insert template", none: "No matching templates", mine: "My templates",
  save: "New from current note", help: "Notes in Templates are reusable. Open one to edit its Markdown. Add name, category and description in file front matter to customize the picker.",
  vars: "Placeholders", varsHint: "Click to copy", emptyMine: "No templates yet. Save the current note as one.",
  vDate: "Today's date", vDateFmt: "Date in your own format", vTime: "Current time", vTitle: "Title of the new note",
  vCursor: "Where the cursor lands", vClip: "Text from the clipboard", vPrompt: "Asks you for a value",
  clipboard: "Insert clipboard text", paste: "Clipboard unavailable. Paste text here to continue.",
  empty: "An empty notebook with no notes or tags.", invalid: "Enter a single notebook name.",
  changed: "The active note changed. Reopen the picker.", failed: "Could not finish. Check the vault before retrying.",
  inserted: f("Template “{0}” inserted"), saved: "Template saved", copyFailed: "Could not copy", copied: f("Copied {0}"), created: "Notebook created",
  unsaved: "Save the current note first.", untitled: "Untitled",
});
export const templateCategory = { id: "templates", get label() { return TEXT.settings; }, icon: "template" };
const folder = "Templates";
const library = Object.entries(data.library).flatMap(([category, entries]) =>
  entries.map(([name, heading, rest]) => ({ category, name, body: "## " + heading + "\n\n{{cursor}}\n\n" + rest + "\n" })));
const tokens = /\{\{(date(?::[YMDHms./ -]+)?|time|title|cursor|clipboard|prompt:[^{}\r\n]+)\}\}/g;
const literal = s => s.replace(/\r\n?/g, "\n").replace(/[\\`*_{}[\]()#+.!|~>=$^-]/g, "\\$&")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;");

export function expand(body, title, values = new Map(), now = new Date()) {
  const pad = n => String(n).padStart(2, "0");
  const parts = { YYYY: now.getFullYear(), MM: pad(now.getMonth()+1), DD: pad(now.getDate()),
    HH: pad(now.getHours()), mm: pad(now.getMinutes()), ss: pad(now.getSeconds()) };
  let text = "", cursor, last = 0;
  body = body.replace(/\r\n?/g, "\n");
  for (const match of body.matchAll(tokens)) {
    text += body.slice(last, match.index);
    last = match.index + match[0].length;
    const key = match[1];
    if (key === "cursor") cursor ??= text.length;
    else if (key === "title") text += literal(title);
    else if (key === "time") text += parts.HH + ":" + parts.mm;
    else if (key.startsWith("date")) text += (key.slice(5) || "YYYY-MM-DD").replace(/YYYY|MM|DD|HH|mm|ss/g, k => parts[k]);
    else text += values.has(key) ? literal(values.get(key)) : match[0];
  }
  text += body.slice(last);
  return { text, cursor: cursor ?? text.length };
}

// An icon and a hue for every template, notebook starter and category.
const ICONS = {
  "Bug-fix write-up": "code", "Bug report": "info", "Incident review": "clock", "Implementation plan": "listNum",
  "Project brief": "board", "Weekly review": "restore", "Project spec": "outline", "Idea sprint": "sparkle",
  "Assumption map": "flow", "Pre-mortem": "diamond", "Reading summary": "notebook", "Concept deep dive": "search",
  "Practice log": "tasks", "Meeting notes": "compose", "Decision record": "check", "Runbook": "braces",
  "Daily note": "sun", "To-do list": "tasks", "Focus session": "focusIn", "Blog post": "pen",
  "Release notes": "download", "Editorial pitch": "type", "Code snippet": "code", "Page audit": "eye", "API contract": "link",
  "Empty": "folder", "Knowledge base": "notebook", "Product development": "board", "Side projects": "puzzle",
  "Website": "globe", "Daily journal": "sun", "Reading list": "notebook",
};
const CATEGORY_ICONS = { Debugging: "code", Planning: "board", Brainstorming: "sparkle", Learning: "notebook", Documentation: "outline", Productivity: "tasks", Publishing: "pen" };
const HUES = ["0", "1", "2", "3", "4"];
const hueOf = (s) => HUES[[...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
const iconOf = (item) => ICONS[item.name] || CATEGORY_ICONS[item.category] || "template";
function tile(item, size = 16) {
  const t = document.createElement("span");
  t.className = "tpl-ico";
  t.style.setProperty("--c", `var(--tag-${hueOf(item.category || item.name)})`);
  t.innerHTML = icon(iconOf(item), size);
  return t;
}

function add(parent, tag, text = "", cls = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
function field(parent, label) {
  const input = add(parent, "input");
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  return input;
}
function modal(title) {
  const dialog = add(document.body, "dialog", "", "tpl");
  dialog.setAttribute("aria-label", title);
  dialog.onclose = () => dialog.remove();
  dialog.onkeydown = e => e.stopPropagation();
  add(dialog, "h2", title);
  return dialog;
}
function ask(key) {
  const clipboard = key === "clipboard";
  const label = clipboard ? TEXT.clipboard : key.slice(7);
  const dialog = modal(label);
  dialog.classList.add("tpl-small");
  const input = field(dialog, label);
  input.hidden = clipboard;
  const foot = add(dialog, "footer");
  add(foot, "button", TEXT.cancel).onclick = () => dialog.close();
  const ok = add(foot, "button", clipboard ? TEXT.clipboard : TEXT.insert, "tpl-primary");
  return new Promise(resolve => {
    let answer;
    dialog.addEventListener("close", () => resolve(answer));
    ok.onclick = async () => {
      try {
        answer = input.hidden ? await navigator.clipboard.readText() : input.value;
        dialog.close();
      } catch {
        input.hidden = false;
        input.placeholder = TEXT.paste;
        input.focus();
      }
    };
    input.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) ok.click(); };
    dialog.showModal();
  });
}

// Previews never navigate, load resources, or interpret raw HTML.
const markdown = new Marked({ renderer: {
  html: ({text}) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;"),
  image: () => "▧",
  link({tokens}) { return this.parser.parseInline(tokens); },
} });

function picker(items, title, apply, starter = false) {
  const d = modal(starter ? TEXT.start : TEXT.choose);
  const input = field(d, starter ? TEXT.name : TEXT.search);
  const grid = add(d, "div", "", "tpl-grid");
  const list = add(grid, "div", "", "tpl-list");
  const pane = add(grid, "section", "", "tpl-pane");
  pane.tabIndex = 0;
  const foot = add(d, "footer");
  const status = add(foot, "span");
  status.setAttribute("role", "alert");
  const cancel = add(foot, "button", TEXT.cancel);
  cancel.onclick = () => d.close();
  const submit = add(foot, "button", starter ? TEXT.create : TEXT.insert, "tpl-primary");
  const search = items.map(item => [item, [item.name, item.category, item.description].join(" ").toLowerCase()]);
  let rows, index, previewed, busy = false;
  function select(i) {
    if (!rows.length) return;
    if (rows[index]) {
      rows[index].button.setAttribute("aria-pressed", "false");
      rows[index].button.tabIndex = -1;
    }
    index = (i + rows.length) % rows.length;
    const {item, button} = rows[index];
    button.setAttribute("aria-pressed", "true");
    button.tabIndex = 0;
    reveal(button);
    if (previewed === item) return;
    previewed = item;
    pane.replaceChildren();
    pane.scrollTop = 0;
    const head = add(pane, "header", "", "tpl-head");
    head.append(tile(item, 22));
    const titles = add(head, "div");
    add(titles, "h3", item.name);
    if (item.category) add(titles, "span", item.category, "tpl-cat");
    if (item.description) add(pane, "p", item.description, "tpl-desc");
    if (starter) {
      if (!item.entries.length) add(pane, "p", TEXT.empty);
      for (const [book, note, tag] of item.entries) {
        const row = add(pane, "div", "", "tpl-entry");
        row.innerHTML = icon("notebook", 15);
        const text = add(row, "div");
        add(text, "strong", book);
        const sub = add(text, "p");
        sub.append(document.createTextNode(note + " "), Object.assign(document.createElement("em"), { textContent: "#" + tag }));
      }
    } else {
      add(pane, "article", "", "tpl-md").innerHTML = markdown.parse(expand(item.body, title).text);
    }
  }
  function render() {
    list.replaceChildren();
    rows = [];
    index = -1;
    const q = input.value.trim().toLowerCase();
    let previous;
    for (const [item, keywords] of search) {
      if (!keywords.includes(q)) continue;
      if (previous !== item.category) add(list, "h4", item.category);
      previous = item.category;
      const button = add(list, "button");
      button.append(tile(item), Object.assign(document.createElement("span"), { textContent: item.name, className: "tpl-name" }));
      const i = rows.push({item,button}) - 1;
      button.onclick = () => select(i);
      button.ondblclick = () => submit.click();
    }
    submit.disabled = !rows.length;
    if (!rows.length) { previewed = null; pane.textContent = TEXT.none; }
    else select(0);
  }
  if (!starter) input.oninput = render;
  d.addEventListener("keydown", e => {
    if (e.isComposing || foot.contains(e.target)) return;
    if (e.key === "Enter") { e.preventDefault(); submit.click(); }
    else if (["ArrowDown","ArrowUp"].includes(e.key) && e.target !== pane) {
      e.preventDefault();
      select(index + (e.key === "ArrowDown" ? 1 : -1));
      if (rows.length && list.contains(e.target)) rows[index].button.focus();
    }
  });
  d.oncancel = e => { if (busy) e.preventDefault(); };
  submit.onclick = async () => {
    if (busy || !rows.length) return;
    busy = cancel.disabled = submit.disabled = true;
    grid.inert = input.disabled = true;
    status.textContent = "";
    try {
      if (await apply(rows[index].item, input.value.trim()) !== false) d.close();
    } catch (error) {
      status.textContent = TEXT.failed + " " + String(error);
    } finally {
      busy = cancel.disabled = submit.disabled = grid.inert = input.disabled = false;
      if (d.open) input.focus();
    }
  };
  d.showModal();
  render();
  input.focus();
  return d;
}

async function custom(notes) {
  return Promise.all(notes.filter(n => n.folder === folder && !n.trashed).map(async n => {
    const {body, template} = await api.read(n.id);
    return {id:n.id, name:n.title, category:TEXT.mine, ...template, body: await templateBody(body)};
  }));
}

export async function choose(ctx, fresh) {
  const {S, editor} = ctx;
  const id = S.current;
  await ctx.flush();
  if (S.dirty) return ctx.error(TEXT.unsaved);
  const title = fresh ? TEXT.untitled : ctx.title();
  const mine = await custom(S.notes);
  return picker([...mine.sort((a,b) => a.category.localeCompare(b.category)), ...library], title, async item => {
    const values = new Map();
    for (const [,key] of item.body.matchAll(tokens)) {
      if (!(key.startsWith("prompt:") || key === "clipboard") || values.has(key)) continue;
      const answer = await ask(key);
      if (answer === undefined) return false;
      values.set(key, answer);
    }
    if (fresh) await ctx.newNote();
    if (S.current == null || (fresh ? S.current === id : S.current !== id) || ctx.trashed()) throw Error(TEXT.changed);
    const result = expand(item.body, ctx.title(), values);
    if (S.mode === "preview") ctx.setMode("source");
    editor.insert(result.text, result.cursor);
    requestAnimationFrame(() => editor.focus());
    toast(TEXT.inserted(item.name), { icon: "template" });
  });
}

export function startNotebook(ctx, parent) {
  const items = Object.entries(data.starters).map(([name,entries]) => ({name,entries}));
  return picker(items, "", async ({entries}, name) => {
    if (!name || name.includes("/")) throw Error(TEXT.invalid);
    const root = parent ? parent + "/" + name : name;
    await ctx.flush();
    if (ctx.S.dirty) throw Error(TEXT.unsaved);
    await api.changeFolder(null, root);
    try {
      for (const [book, title, tag, template] of entries) {
        const path = root + "/" + book;
        await api.changeFolder(null, path);
        const id = await api.create(path, title);
        await api.write(id, expand(library.find(t => t.name === template).body, title).text);
        await api.setTags(id, [tag]);
      }
    } finally {
      ctx.S.fold.nb = false;
      if (parent) delete ctx.S.fold["nb:" + parent];
      ctx.rememberFolds();
      await ctx.refreshAll();
      await ctx.pickNav("nb:" + root);
      toast(TEXT.created, { icon: "folder" });
    }
  }, true);
}

const VARS = () => [
  ["{{date}}", TEXT.vDate], ["{{date:YYYY-MM-DD}}", TEXT.vDateFmt], ["{{time}}", TEXT.vTime], ["{{title}}", TEXT.vTitle],
  ["{{cursor}}", TEXT.vCursor], ["{{clipboard}}", TEXT.vClip], ["{{prompt:Label}}", TEXT.vPrompt],
];

export async function templateSettings(host, ctx) {
  const page = add(host, "section", "", "tpl-settings");
  add(page, "p", TEXT.help, "tpl-intro");
  const save = add(page, "button", "", "tpl-new");
  save.innerHTML = `<span class="tpl-new-ico">${icon("plus", 16)}</span>`;
  add(save, "span", TEXT.save);
  save.disabled = ctx.S.current == null || ctx.trashed();
  const error = add(page, "p", "", "tpl-error");
  error.setAttribute("role", "alert");

  const open = async id => {
    ctx.closeSettings();
    await ctx.openNote(id);
    if (ctx.S.mode === "preview") ctx.setMode("source");
  };
  save.onclick = async () => {
    save.disabled = true;
    try {
      const body = ctx.editor.getDoc();
      const id = await api.create(folder, ctx.title());
      await api.write(id, body);
      await ctx.refreshAll();
      await open(id);
      toast(TEXT.saved, { icon: "template" });
    } catch (e) { error.textContent = TEXT.failed + " " + e; save.disabled = false; }
  };

  const mine = add(page, "div", "", "tpl-group");
  add(mine, "h3", TEXT.mine);
  const list = add(mine, "div", "", "tpl-rows");
  try {
    const own = await custom(ctx.S.notes);
    for (const t of own) {
      const row = add(list, "button", "", "tpl-row");
      row.append(tile(t, 16));
      const text = add(row, "span", "", "tpl-row-text");
      add(text, "strong", t.name);
      const sub = [t.category, t.description].filter(Boolean).join(" · ");
      if (sub) add(text, "small", sub);
      row.insertAdjacentHTML("beforeend", `<span class="tpl-chev">${icon("chevronRight", 14)}</span>`);
      row.onclick = () => open(t.id);
    }
    if (!own.length) add(list, "p", TEXT.emptyMine, "tpl-none");
  } catch (e) { error.textContent = String(e); }

  const vars = add(page, "div", "", "tpl-group");
  const head = add(vars, "h3", TEXT.vars);
  add(head, "small", TEXT.varsHint);
  const grid = add(vars, "div", "", "tpl-vars");
  for (const [token, text] of VARS()) {
    const b = add(grid, "button", "", "tpl-var");
    b.type = "button";
    add(b, "code", token);
    add(b, "span", text);
    b.onclick = async () => {
      try {
        await navigator.clipboard.writeText(token);
        b.classList.add("done"); setTimeout(() => b.classList.remove("done"), 900);
        toast(TEXT.copied(token), { icon: "template" });
      } catch { toast(TEXT.copyFailed, { kind: "error" }); }
    };
  }
}

export function templateSelftest(check) {
  const result = expand("{{date:DD/MM/YYYY}} {{time}} {{cursor}}{{title}}{{prompt:X}}{{clipboard}}",
    "<a>", new Map([["prompt:X","**"],["clipboard","{{time}}"]]), new Date(2026,0,9,7,5));
  check("template date, cursor, escaped single-pass substitutions", result.cursor === 17 &&
    result.text === "09/01/2026 07:05 &lt;a\\>\\*\\*\\{\\{time\\}\\}");
  let selected;
  const d = picker(library, TEXT.untitled, t => { selected = t; });
  const input = d.querySelector("input");
  input.value = "debugging";
  input.dispatchEvent(new Event("input"));
  for (const key of ["ArrowDown","Enter"]) input.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true}));
  check("template search, preview and Enter", selected === library[1] && !!d.querySelector("article h2") && d.querySelectorAll(".tpl-list button").length === 3);
  d.close();
}

export async function templateVaultSelftest(check, ctx) {
  const name = "Starter " + Date.now();
  const starter = startNotebook(ctx, "");
  starter.querySelector("input").value = name;
  starter.querySelectorAll(".tpl-list button")[1].click();
  check("starter previews sub-notebooks", starter.querySelectorAll("strong").length === 2);
  await starter.querySelector(".tpl-primary").onclick();
  const notes = () => ctx.S.notes.filter(n => n.folder.startsWith(name + "/"));
  check("starter creates tagged notes", notes().length === 2 && notes().every(n => n.tags.length && n.excerpt));
  const duplicate = startNotebook(ctx, "");
  duplicate.querySelector("input").value = name;
  await duplicate.querySelector(".tpl-primary").onclick();
  check("duplicate starter rejected", duplicate.open && !!duplicate.querySelector("[role=alert]").textContent);
  duplicate.close();

  const id = await api.create(folder, name);
  await api.write(id, "Before{{cursor}}After {{prompt:Subject}}");
  await ctx.refreshAll();
  await ctx.newNote();
  const dialog = await choose(ctx, false);
  const input = dialog.querySelector("input");
  input.value = name;
  input.dispatchEvent(new Event("input"));
  const applying = dialog.querySelector(".tpl-primary").onclick();
  const prompt = document.querySelector(".tpl-small[open]");
  prompt.querySelector("input").value = "<tag>";
  prompt.querySelector(".tpl-primary").click();
  await applying;
  check("custom template prompts and positions caret", ctx.editor.getDoc() === "BeforeAfter &lt;tag\\>" &&
    ctx.editor.view.state.selection.main.head === 6);
}
