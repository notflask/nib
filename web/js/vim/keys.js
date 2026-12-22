// The keys: what Nib adds to the Vim plugin. Operators, motions and actions go into the plugin's own keymap,
// so counts, `.` and macros work. The few things a keymap cannot express (leader, jump labels, the character
// after `ys`) sit in front of it and also see the keys that macros and mappings replay.
import { CodeMirror, Vim } from "@replit/codemirror-vim";
import { OBJECTS, jumpTo, linkAt, textObject, toggleTaskEdit } from "./markdown.js";
import { LABELS, SURROUND_CHARS, addSurround, changeSurround, increment, jumpTargets, reflow, toggleComment } from "./ops.js";
import { actions } from "./actions.js";
import { showLabels } from "./marks.js";
import { TEXT } from "./text.js";

const Pos = CodeMirror.Pos;
export const docOfCm = (cm) => ({ n: cm.lineCount(), get: (i) => cm.getLine(i) });
export const notify = (cm, text) => {
  const el = document.createElement("span");
  el.className = "cm-vim-message";
  el.textContent = text;
  cm.openNotification(el, { bottom: true, duration: 2500 });
};
const off = (cm, p) => cm.indexFromPos(p);
const before = (a, b) => a.line < b.line || (a.line === b.line && a.ch <= b.ch);
const ordered = (r) => (before(r.anchor, r.head) ? [r.anchor, r.head] : [r.head, r.anchor]);
const apply = (cm, changes) => cm.cm6.dispatch({ changes, userEvent: "input.nib" });
const nib = (cm) => (cm.state.nib ||= { surround: [] });

/** Built-in commands by their keys, so that `nnoremap x gd` can reach them. */
export const builtins = new Map();
function map(keys, type, name, args = {}, extra = {}) {
  Vim.mapCommand(keys, type, name, args, extra);
  builtins.set(keys + "\0" + (extra.context || ""), [type, name, args, extra]);
}

function motions() {
  Vim.defineMotion("nibObject", (cm, head, args, vim) => {
    const o = textObject(docOfCm(cm), head, args.object, args.inner);
    if (!o) return null;
    if (o.linewise) {
      args.linewise = true;
      if (vim.visualMode) { vim.visualLine = true; vim.visualBlock = false; }
      return [new Pos(o.from.line, 0), new Pos(o.to.line, 0)];
    }
    let to = new Pos(o.to.line, o.to.ch);
    if (vim.visualMode) to = cm.posFromIndex(Math.max(off(cm, o.from), off(cm, to) - 1));
    return [new Pos(o.from.line, o.from.ch), to];
  });
  for (const name of Object.keys(OBJECTS)) for (const [prefix, inner] of [["i", true], ["a", false]])
    for (const context of ["operatorPending", "visual"]) map(prefix + name, "motion", "nibObject", { object: name, inner }, { context });

  Vim.defineMotion("nibJumpTo", (cm, head, args) => {
    const line = jumpTo(docOfCm(cm), head.line, args.kind, args.dir, args.repeat);
    return line === null ? null : new Pos(line, Math.max(0, cm.getLine(line).search(/\S/)));
  });
  for (const [c, kind] of [["]", "heading"], ["c", "code"], ["t", "task"]]) {
    map("]" + c, "motion", "nibJumpTo", { kind, dir: 1, toJumplist: true });
    map("[" + (c === "]" ? "[" : c), "motion", "nibJumpTo", { kind, dir: -1, toJumplist: true });
  }
  Vim.defineMotion("nibLeap", (cm) => (nib(cm).target == null ? null : cm.posFromIndex(nib(cm).target)));
  Vim.mapCommand("<NibLeap>", "motion", "nibLeap", { toJumplist: true, inclusive: false }, {});
}

function operators() {
  // ds" and cs"' are "motions" of d and c that do the work themselves and then cancel the operator.
  Vim.defineMotion("nibSurround", (cm, head, args, vim, input) => {
    if (input.operator !== "delete" && input.operator !== "change") return null;
    const changes = changeSurround(cm.getValue(), off(cm, head), args.old, input.operator === "change" ? args.selectedCharacter : undefined);
    if (changes) { const at = changes[0].from; apply(cm, changes); cm.setCursor(cm.posFromIndex(at)); }
    return null;
  });
  for (const c of SURROUND_CHARS) {
    map("s" + c, "motion", "nibSurround", { old: c }, { context: "operatorPending" });
    map("s" + c + "<character>", "motion", "nibSurround", { old: c }, { context: "operatorPending" });
  }

  Vim.defineOperator("nibSurround", (cm, args, ranges) => {
    const spots = ranges.map((r) => { const [a, b] = ordered(r); return { from: off(cm, a), to: off(cm, b), linewise: args.linewise, args }; });
    const at = cm.posFromIndex(spots[0].from);
    if (args.nibChar) surround(cm, spots, args.nibChar);   // `.` and replays already know the character
    else nib(cm).surround.push(...spots);
    return at;
  });
  map("S", "operator", "nibSurround", {}, { context: "visual" });

  const whole = (cm, ranges) => {
    const all = ranges.map(ordered);
    const a = Math.min(...all.map((r) => r[0].line));
    let b = Math.max(...all.map((r) => r[1].line));
    const last = all.find((r) => r[1].line === b)[1];
    if (b > a && last.ch === 0) b--;
    return [a, b];
  };
  const replaceLines = (cm, a, b, text) => {
    const from = off(cm, new Pos(a, 0)), to = off(cm, new Pos(b, cm.getLine(b).length));
    if (cm.cm6.state.sliceDoc(from, to) !== text) apply(cm, { from, to, insert: text });
  };
  Vim.defineOperator("nibComment", (cm, args, ranges) => {
    const [a, b] = whole(cm, ranges);
    replaceLines(cm, a, b, toggleComment(docOfCm(cm), a, b));
    return new Pos(a, Math.max(0, cm.getLine(a).search(/\S/)));
  });
  map("gc", "operator", "nibComment", {}, { isEdit: true });

  Vim.defineOption("textwidth", 80, "number", ["tw"]);
  Vim.defineOperator("nibReflow", (cm, args, ranges, anchor) => {
    const [a, b] = whole(cm, ranges);
    const lines = [];
    for (let i = a; i <= b; i++) lines.push(cm.getLine(i));
    const text = reflow(lines.join("\n"), Vim.getOption("textwidth", cm) || 80);
    replaceLines(cm, a, b, text);
    return args.keepCursor ? anchor : new Pos(a + text.split("\n").length - 1, 0);
  });
  map("gq", "operator", "nibReflow", {}, { isEdit: true });
  map("gw", "operator", "nibReflow", { keepCursor: true }, { isEdit: true });
}

function surround(cm, spots, ch) {
  const text = cm.getValue();
  const changes = spots.flatMap((s) => addSurround(text, s.from, s.to, ch, s.linewise));
  if (!changes.length) return;
  apply(cm, changes);
  cm.setCursor(cm.posFromIndex(changes[0].from));
}

function actionsAndEx(env) {
  Vim.defineAction("nibIncrement", (cm, args) => {
    const head = cm.getCursor();
    const e = increment(cm.getLine(head.line), head.ch, args.sign * args.repeat);
    if (!e) return;
    apply(cm, { from: off(cm, new Pos(head.line, e.from)), to: off(cm, new Pos(head.line, e.to)), insert: e.insert });
    cm.setCursor(new Pos(head.line, e.cursor));
  });
  map("<C-a>", "action", "nibIncrement", { sign: 1 }, { isEdit: true, context: "normal" });
  map("<C-x>", "action", "nibIncrement", { sign: -1 }, { isEdit: true, context: "normal" });

  const open = (cm, link) => (link.kind === "wiki" ? actions.openWiki(link.target) : actions.openUrl(link.target));
  Vim.defineAction("nibOpen", (cm) => {
    const head = cm.getCursor(), link = linkAt(cm.getLine(head.line), head.ch);
    if (link) open(cm, link); else notify(cm, TEXT.noLink);
  });
  map("gd", "action", "nibOpen", {}, { context: "normal" });
  map("gf", "action", "nibOpen", {}, { context: "normal" });
  // stock `gx` opens the link; on a task line without a link under the cursor it ticks the box instead
  Vim.defineAction("nibGx", (cm) => {
    const head = cm.getCursor(), text = cm.getLine(head.line), link = linkAt(text, head.ch);
    const task = toggleTaskEdit(text);
    if (link && (head.ch >= link.from || !task)) return open(cm, link);
    if (!task) return notify(cm, TEXT.noLink);
    apply(cm, { from: off(cm, new Pos(head.line, task.from)), to: off(cm, new Pos(head.line, task.to)), insert: task.insert });
    cm.setCursor(head);
  });
  map("gx", "action", "nibGx", {}, { isEdit: true, context: "normal" });

  Vim.defineAction("nibJump", (cm, args) => env.jump(cm, args.dir, args.repeat));
  map("<C-o>", "action", "nibJump", { dir: -1 }, { context: "normal" });
  map("<C-i>", "action", "nibJump", { dir: 1 }, { context: "normal" });
  Vim.defineAction("nibTab", (cm, args) => (args.dir < 0 ? actions.prevTab(args.repeat) : args.repeatIsExplicit ? actions.goTab(args.repeat) : actions.nextTab(1)));
  map("gt", "action", "nibTab", { dir: 1 }, { context: "normal" });
  map("gT", "action", "nibTab", { dir: -1 }, { context: "normal" });
  const quit = () => actions.closeTab();
  const writeQuit = async () => { await env.save(); actions.closeTab(); };
  Vim.defineAction("nibZZ", writeQuit);
  Vim.defineAction("nibZQ", quit);
  map("ZZ", "action", "nibZZ", {}, { context: "normal" });
  map("ZQ", "action", "nibZQ", {}, { context: "normal" });

  Vim.defineAction("nibCmd", (cm, args) => env.command(cm, args.cmd));

  const arg = (params) => (params.argString || "").trim().replace(/<Space>/g, " ");
  const ex = (name, short, fn) => Vim.defineEx(name, short, (cm, params) => fn(arg(params), cm, params));
  ex("write", "w", () => env.save());
  ex("wq", "wq", writeQuit);
  ex("xit", "x", writeQuit);
  ex("quit", "q", quit);
  ex("edit", "e", (name) => name && actions.openName(name));
  ex("buffer", "b", (name) => name && actions.openName(name));
  ex("bnext", "bn", () => actions.nextTab());
  ex("bprevious", "bp", () => actions.prevTab());
  ex("new", "new", () => actions.newNote());
  ex("enew", "ene", () => actions.newNote());
  ex("vsplit", "vs", (name) => actions.split(name));
  ex("split", "sp", (name) => actions.split(name));
  ex("tabnew", "tabnew", (name) => actions.newTab(name));
  ex("tabedit", "tabe", (name) => actions.newTab(name));
  ex("tabclose", "tabc", quit);
  ex("tabnext", "tabn", () => actions.nextTab());
  ex("tabprevious", "tabp", () => actions.prevTab());
  ex("grep", "gr", (q) => actions.search(q));
  ex("vimgrep", "vim", (q) => actions.search(q.replace(/^\/(.*)\/\w*.*$/, "$1")));
  ex("cmd", "cmd", (id) => actions.run(id));
  ex("command", "com", (id) => actions.run(id));
}

// ── In front of the keymap ────────────────────────────────
const idle = (vim) => !vim.inputState.operator && !vim.inputState.keyBuffer.length && !vim.inputState.registerName && !vim.inputState.prefixRepeat.length && !vim.expectLiteralNext;
const isEsc = (k) => k === "<Esc>" || k === "<C-[>" || k === "<C-c>";
const charOf = (k) => (k === "<Space>" ? " " : k.length === 1 ? k : "");

/** The handler for a key the keymap should not see, or null. */
function front(env, cm, key) {
  const vim = cm.state.vim, st = nib(cm);
  if (st.pending) return () => st.pending(key);
  if (env.leader.active) return () => env.leader.feed(key);
  if (!vim || vim.insertMode) return null;
  const input = vim.inputState, buf = input.keyBuffer.join("");
  const eat = (fn) => () => { fn(); CodeMirror.signal(cm, "vim-command-done"); };

  if (st.surround.length) return () => {   // the character after ys{motion} or S
    const spots = st.surround.splice(0), ch = charOf(key);
    if (!SURROUND_CHARS.includes(ch)) return;
    for (const s of spots) s.args.nibChar = ch;
    cm.operation(() => { cm.curOp.isVimOp = true; surround(cm, spots, ch); });
  };
  if (buf === '"' && key === "*") return () => env.pass(cm, "+");
  if (input.operator === "yank" && !buf && key === "s") return () => { input.operator = "nibSurround"; input.operatorArgs = {}; };
  if (input.operator === "nibSurround" && !buf && key === "s") return () => { input.operatorArgs.linewise = true; env.pass(cm, "_"); };   // yss: the whole line
  if (input.operator === "change" && buf === "s" && SURROUND_CHARS.includes(key)) return () => input.keyBuffer.push(key);

  const leaps = env.prefs().leap && idle(vim);
  if ((buf === "g" && key === "s") || (leaps && (key === "s" || (key === "S" && !vim.visualMode)))) return () => { input.keyBuffer.length = 0; leap(env, cm, ""); };
  if (!idle(vim)) return null;
  if (key === env.leaderKey()) return eat(() => env.leader.open(key));
  if (key === "<C-w>") return () => {
    st.pending = (next) => {
      st.pending = null;
      const k = next.replace(/^<C-(\w)>$/, "$1");
      if ("hjklw".includes(k)) actions.focusPane(k === "w" ? "next" : k);
      else if (k === "v" || k === "s") actions.split();
      else if (k === "q" || k === "c") actions.closeTab();
      CodeMirror.signal(cm, "vim-command-done");
    };
  };
  if ((key === "p" || key === "P") && env.prefs().clipboard) input.registerName = "+";
  return null;
}

/** Two characters, then a label: a jump anywhere on screen. Works as a motion, so `d gs ab` deletes up to it. */
function leap(env, cm, typed) {
  const st = nib(cm), view = cm.cm6;
  const stop = () => { st.pending = null; st.target = null; showLabels(view, []); CodeMirror.signal(cm, "vim-command-done"); };
  const cancel = () => { stop(); cm.state.vim.inputState.operator = null; };
  const go = (pos) => { stop(); st.target = pos; env.pass(cm, "<NibLeap>"); st.target = null; };
  st.pending = (key) => {
    const ch = charOf(key);
    if (isEsc(key) || !ch) return cancel();
    typed += ch;
    if (typed.length < 2) return;
    const head = view.state.selection.main.head;
    const targets = view.visibleRanges.flatMap((r) => jumpTargets(view.state.sliceDoc(r.from, r.to), head, typed, r.from))
      .sort((a, b) => Math.abs(a.pos - head) - Math.abs(b.pos - head)).slice(0, 26);
    if (!targets.length) { cancel(); return notify(cm, TEXT.noMatch.replace("{what}", typed)); }
    targets.forEach((t, i) => { t.label = LABELS[i]; });   // the nearest get the easiest keys
    if (targets.length === 1) return go(targets[0].pos);
    showLabels(view, targets.slice().sort((a, b) => a.pos - b.pos));
    st.pending = (label) => {
      const hit = targets.find((t) => t.label === label);
      if (hit) go(hit.pos); else if (label === "<CR>") go(targets[0].pos); else cancel();
    };
  };
}

function record(cm, key) {
  const macro = Vim.getVimGlobalState_().macroModeState;
  if (macro.isRecording && !macro.isPlaying) Vim.getRegisterController().getRegister(macro.latestRegister).pushText(key);
}

function intercept(env) {
  const handle = Vim.handleKey, multi = Vim.multiSelectHandleKey, fromEvent = Vim.vimKeyFromEvent;
  env.pass = (cm, key) => handle.call(Vim, cm, key, "mapping");
  const run = (cm, key, origin) => {
    env.seen(cm, key);
    const fn = cm.state.vim && front(env, cm, key);
    if (!fn) return false;
    if (origin !== "mapping") record(cm, key);
    fn();
    return true;
  };
  Vim.multiSelectHandleKey = (cm, key, origin) => run(cm, key, origin) || multi.call(Vim, cm, key, origin);
  Vim.handleKey = (cm, key, origin) => (origin !== "user" && run(cm, key, origin)) || handle.call(Vim, cm, key, origin);
  // AltGr types [ ] { } \ on German and other layouts; Windows reports it as Ctrl+Alt.
  Vim.vimKeyFromEvent = (e, vim) => (e.key?.length === 1 && e.getModifierState?.("AltGraph") ? e.key : fromEvent(e, vim));
}

/** The `+` register is the system clipboard; with `set clipboard=unnamedplus` the unnamed register follows it. */
function clipboard(env) {
  const registers = Vim.getRegisterController(), push = registers.pushText;
  registers.pushText = function (name, operator, text, linewise, blockwise) {
    push.call(this, name, operator, text, linewise, blockwise);
    if (operator === "yank") env.yanked();
    if (!name && env.prefs().clipboard && text) {
      if (linewise && !text.endsWith("\n")) text += "\n";
      this.getRegister("+").setText(text, linewise, blockwise);
      navigator.clipboard?.writeText(text).catch(() => {});
    }
  };
}

export function registerKeys(env) {
  motions();
  operators();
  actionsAndEx(env);
  intercept(env);
  clipboard(env);
}