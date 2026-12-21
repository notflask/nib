// Per editor: the status line, the command line helpers and the record of where the caret jumped from.
import { ViewPlugin } from "@codemirror/view";
import { CodeMirror, getCM } from "@replit/codemirror-vim";
import { actions } from "./actions.js";
import { commandLine } from "./complete.js";
import { statusLine } from "./status.js";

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
    env.active ||= view;
    env.views.add(this);
    this.attach();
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
    this.signals = ["vim-keypress", "vim-command-done", "vim-mode-change"].map((name) => { cm.on(name, this.later); return name; });
    this.dialog = () => {
      if (!cm.state.dialog) this.line.closed();
      else cm.state.dialog.classList?.toggle("nib-recording", cm.state.dialog.textContent.startsWith("recording @"));   // the status line says it
      this.later();
    };
    cm.on("dialog", this.dialog);
  }
  update(u) {
    this.attach();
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
    // another note is loading into this editor: remember where we were
    if (!env.jumping && this.note != null && actions.currentNote() !== this.note) env.jumps.push({ note: this.note, ...this.at });
    cancelAnimationFrame(this.frame);
    for (const name of this.signals || []) CodeMirror.off(this.cm, name, this.later);
    if (this.dialog) CodeMirror.off(this.cm, "dialog", this.dialog);
    this.status.remove();
    this.line.destroy();
    env.views.delete(this);
    if (env.active === this.view) env.active = null;
  }
});
