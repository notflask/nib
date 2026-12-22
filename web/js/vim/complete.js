// The command line: completion (Tab), a live list of matches, the preview of `:s`, and a history that survives restarts.
import { Vim } from "@replit/codemirror-vim";
import { icon } from "../icons.js";
import { actions } from "./actions.js";
import { showReplace } from "./marks.js";
import { parseSubstitute, previewSubstitute } from "./ops.js";
import { OPTIONS } from "./vimrc.js";

const COMMANDS = ["write", "wq", "xit", "quit", "edit", "buffer", "bnext", "bprevious", "new", "vsplit", "split", "tabnew", "tabclose", "tabnext", "tabprevious", "grep", "nohlsearch", "set", "cmd", "sort", "global", "substitute", "map", "nmap", "unmap"];
const NOTE_ARG = /^(e|edit|b|buffer|vs|vsplit|sp|split|tabnew|tabe|tabedit)\s+/;

/** What Tab offers for the text typed so far: [{ value, label, hint }]. */
export function completions(input, { notes, commands }) {
  let m;
  const list = (head, items) => {
    const q = input.slice(head.length).toLowerCase();
    const at = (s) => s.toLowerCase().indexOf(q);
    return items.filter((i) => at(i.label) >= 0).sort((a, b) => Math.min(1, at(a.label)) - Math.min(1, at(b.label))).slice(0, 8).map((i) => ({ ...i, value: head + i.label }));
  };
  if ((m = NOTE_ARG.exec(input))) return list(m[0], notes.map((n) => ({ label: n.title, hint: n.folder || "", icon: "notes" })));
  if ((m = /^(set?\s+(?:\S+\s+)*)/.exec(input))) return list(m[0], Object.keys(OPTIONS).map((label) => ({ label, hint: "", icon: "sliders" })));
  if ((m = /^(cmd|command)\s+/.exec(input))) return list(m[0], commands.map((c) => ({ label: c.id, hint: c.title, icon: "keyboard" })));
  if (/^[a-z]*$/i.test(input) && input) return COMMANDS.filter((c) => c.startsWith(input) && c !== input).slice(0, 8).map((c) => ({ value: c, label: c, hint: "", icon: "code" }));
  return [];
}

function history() {
  const key = "vim.history.v1", state = Vim.getVimGlobalState_();
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key) || "{}"); } catch { /* start empty */ }
  for (const [name, controller] of [["ex", state.exCommandHistoryController], ["search", state.searchHistoryController]]) {
    controller.historyBuffer = (Array.isArray(saved[name]) ? saved[name] : []).filter((s) => typeof s === "string").slice(-100);
    controller.iterator = controller.historyBuffer.length;
    const push = controller.pushInput;
    controller.pushInput = function (input) {
      push.call(this, input);
      this.historyBuffer = this.historyBuffer.slice(-100);
      try { localStorage.setItem(key, JSON.stringify({ ex: state.exCommandHistoryController.historyBuffer, search: state.searchHistoryController.historyBuffer })); } catch { /* storage blocked */ }
    };
  }
}
let loaded = false;

/** Attached to one editor; the Vim prompt is an input inside it. Returns { closed, destroy }. */
export function commandLine(view) {
  if (!loaded) { loaded = true; history(); }
  let box = null, items = [], at = -1, typed = "", previewing = false;
  const ex = (e) => {
    const input = e.target;
    return input.matches?.(".cm-vim-panel input") && input.closest(".cm-vim-panel").textContent.trimStart().startsWith(":") ? input : null;
  };
  const hide = () => { box?.remove(); box = null; };
  const unpreview = () => { if (previewing) { previewing = false; showReplace(view, []); } };
  function paint(input) {
    hide();
    if (!items.length) return;
    box = document.createElement("ul");
    box.className = "nib-complete";
    box.setAttribute("role", "listbox");
    items.forEach((item, i) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === at));
      li.innerHTML = icon(item.icon, 16);
      li.append(Object.assign(document.createElement("span"), { textContent: item.label }), Object.assign(document.createElement("small"), { textContent: item.hint }));
      li.onpointerdown = (e) => { e.preventDefault(); input.value = item.value; at = i; refresh(input, false); input.focus(); };
      box.append(li);
    });
    input.closest(".cm-vim-panel").append(box);
  }
  function refresh(input, complete = true) {
    if (complete) { typed = input.value; items = completions(typed, { notes: actions.notes(), commands: actions.commands() }); at = -1; }
    paint(input);
    const sub = parseSubstitute(input.value);
    if (!sub) return unpreview();
    const doc = view.state.doc, sel = view.state.selection.main;
    const edits = previewSubstitute({ n: doc.lines, get: (i) => doc.line(i + 1).text }, sub,
      { cursor: doc.lineAt(sel.head).number - 1, visual: [doc.lineAt(sel.from).number - 1, doc.lineAt(sel.to).number - 1] });
    previewing = true;
    showReplace(view, edits.map((x) => { const start = doc.line(x.line + 1).from; return { from: start + x.from, to: start + x.to, insert: x.insert }; }));
  }
  const onInput = (e) => { const input = ex(e); if (input) refresh(input); };
  const onKey = (e) => {
    const input = ex(e);
    if (!input || e.isComposing) return;
    if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      if (at < 0) { typed = input.value; items = completions(typed, { notes: actions.notes(), commands: actions.commands() }); }
      if (!items.length) return;
      at = (at + (e.shiftKey ? (at < 0 ? 0 : -1) : 1) + items.length) % items.length;
      input.value = items[at].value;
      refresh(input, false);
    } else if (e.key === "Enter" || e.key === "Escape") { hide(); unpreview(); at = -1; }
  };
  view.dom.addEventListener("input", onInput, true);
  view.dom.addEventListener("keydown", onKey, true);
  return {
    closed() { hide(); unpreview(); at = -1; },
    destroy() { hide(); view.dom.removeEventListener("input", onInput, true); view.dom.removeEventListener("keydown", onKey, true); },
  };
}
