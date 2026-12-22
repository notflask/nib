// Per editor: the status line, the command line helpers and the record of where the caret jumped from.
import { ViewPlugin } from "@codemirror/view";
import { CodeMirror, Vim, getCM } from "@replit/codemirror-vim";
import { actions } from "./actions.js";
import { commandLine } from "./complete.js";
import { statusLine } from "./status.js";

/** Vim keeps marks, `.` and the mode in the editor, which is rebuilt for every note and tab switch. */
const kept = new Map();   // note id → { marks, insert, replace, visual }
let dot = null;           // `.` is one for all notes
const DOT = ["lastEditInputState", "lastEditActionCommand", "lastMotion"];

function keep(note, state, vim) {
  if (!vim) return;
  dot = Object.fromEntries(DOT.map((k) => [k, vim[k]]));
  if (note == null) return;
  const marks = Object.entries(vim.marks || {}).map(([name, m]) => [name, m.find?.()]).filter(([, at]) => at);
  kept.set(note, { marks, insert: !!vim.insertMode, visual: !!vim.visualMode && !state.selection.main.empty });
}

function bring(note, view, cm) {
  const vim = cm?.state.vim;
  if (!vim) return;
  Object.assign(vim, dot);
  const was = kept.get(note);
  if (!was) return;
  for (const [name, at] of was.marks) vim.marks[name] = cm.setBookmark(cm.clipPos(at));
  if (!was.insert && !was.visual) return;
  queueMicrotask(() => {   // the editor is still being built
    if (!view.dom.isConnected || cm.state.vim !== vim) return;
    if (was.insert) return Vim.handleKey(cm, "i", "mapping");
    const { anchor, head } = view.state.selection.main;   // selecting it again enters visual mode
    view.dispatch({ selection: { anchor } });
    view.dispatch({ selection: { anchor, head } });
  });
}

/** Keys that move the caret far without being a jump. */
const STEPS = /^(j|k|<C-d>|<C-u>|<C-f>|<C-b>|<C-e>|<C-y>|<Up>|<Down>|<PageUp>|<PageDown>|<C-o>|<C-i>)$/;

export const viewPlugin = (env) => ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.note = actions.currentNote();
    this.at = this.where(view.state);
    this.status = statusLine(view, env);
    this.line = commandLine(view);
    this.frame = 0;
    this.paint = () => { this.frame = 0; this.status.paint(); };
    this.later = () => { this.frame ||= requestAnimationFrame(this.paint); };
    this.soon = () => { this.later(); clearTimeout(this.timer); this.timer = setTimeout(this.later, 80); };   // search marks arrive late
    env.active ||= view;
    env.views.add(this);
    this.attach();
    bring(this.note, view, this.cm);
    this.later();
  }
  where(state) {
    const head = state.selection.main.head, line = state.doc.lineAt(head);
    return { line: line.number, ch: head - line.from };
  }
  attach() {
    const cm = getCM(this.view);
    if (!cm || cm === this.cm) return;
    this.cm = cm;
    this.vim = cm.state.vim;
    this.signals = ["vim-keypress", "vim-command-done", "vim-mode-change"].map((name) => { cm.on(name, this.soon); return name; });
    this.dialog = () => {
      if (!cm.state.dialog) this.line.closed();
      else cm.state.dialog.classList?.toggle("nib-recording", cm.state.dialog.textContent.startsWith("recording @"));   // the status line says it
      this.soon();
    };
    cm.on("dialog", this.dialog);
  }
  update(u) {
    this.attach();
    this.vim = this.cm?.state.vim || this.vim;
    if (u.focusChanged && u.view.hasFocus) env.active = u.view;
    if (u.selectionSet || u.docChanged) {
      const now = this.where(u.state);
      if (!u.docChanged && !env.jumping && Math.abs(now.line - this.at.line) > 4 && !STEPS.test(env.lastKey)
        && !this.cm?.state.vim?.insertMode && !u.transactions.some((t) => t.isUserEvent("select.pointer"))) env.jumps.push({ note: this.note, ...this.at });
      this.at = now;
    }
    if (u.selectionSet || u.docChanged || u.focusChanged || u.geometryChanged) this.later();
  }
  destroy() {
    keep(this.note, this.view.state, this.vim);   // the Vim plugin is gone already, its state object is not
    // another note is loading into this editor: remember where we were
    if (!env.jumping && this.note != null && actions.currentNote() !== this.note) env.jumps.push({ note: this.note, ...this.at });
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    for (const name of this.signals || []) CodeMirror.off(this.cm, name, this.soon);
    if (this.dialog) CodeMirror.off(this.cm, "dialog", this.dialog);
    this.status.remove();
    this.line.destroy();
    env.views.delete(this);
    if (env.active === this.view) env.active = null;
  }
});
