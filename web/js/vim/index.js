// Nib's Vim mode on top of @replit/codemirror-vim: the editor extension, the settings it reads, the user's
// .vimrc and the leader menu. main.js hands over the app through setVimActions.
import { Vim, getCM, vim } from "@replit/codemirror-vim";
import { actions } from "./actions.js";
import { flash, marksField } from "./marks.js";
import { builtins, notify, registerKeys } from "./keys.js";
import { buildTree, createLeader } from "./leader.js";
import { createJumpList } from "./ops.js";
import { parseVimrc, splitKeys } from "./vimrc.js";
import { viewPlugin } from "./view.js";
import { TEXT } from "./text.js";

export { setVimActions } from "./actions.js";
export { vimAvailable } from "./available.js";

let api = null;                       // { get, set, save, subscribe } of the settings
let rc = { leader: "<Space>", entries: [] };
let options = {};                     // options only the .vimrc can set
let mapped = [];                      // [keys, mode] the .vimrc added, to take back before the next apply

const env = {
  active: null, views: new Set(), jumping: false, lastKey: "", cm: null, pass: null,
  jumps: createJumpList(),
  prefs: () => ({ status: api?.get().vimStatus ?? true, leap: !!api?.get().vimLeap, clipboard: !!options.clipboard, yank: options.yankhighlight ?? true, timeout: options.timeoutlen ?? 400 }),
  leaderKey: () => rc.leader,
  seen(cm, key) { env.cm = cm; env.lastKey = key; },
  save: () => api?.save(),
  yanked() {
    const view = env.cm?.cm6;
    if (view && env.prefs().yank) queueMicrotask(flash.bind(null, view, view.state.selection.ranges.map((r) => ({ from: r.from, to: r.to }))));
  },
  /** A Nib command id, else an ex command. */
  command(cm, id) {
    if (!id) return;
    if (actions.commands().some((c) => c.id === id)) actions.run(id);
    else if (cm) Vim.handleEx(cm, id);
  },
  async jump(cm, dir, count) {
    const view = cm.cm6, head = view.state.selection.main.head, line = view.state.doc.lineAt(head);
    let entry = null, here = { note: actions.currentNote(), line: line.number, ch: head - line.from };
    for (let i = 0; i < count; i++) {
      const next = dir < 0 ? env.jumps.back(here) : env.jumps.forward();
      if (!next) break;
      here = entry = next;
    }
    if (!entry) return notify(cm, TEXT.noJump);
    env.jumping = true;
    try {
      if (entry.note !== actions.currentNote()) await actions.openId(entry.note);
      if (entry.note !== actions.currentNote()) return;
      const target = view.state.doc.line(Math.min(entry.line, view.state.doc.lines));
      view.dispatch({ selection: { anchor: Math.min(target.to, target.from + entry.ch) }, scrollIntoView: true });
    } finally { env.jumping = false; }
  },
};

// ── Leader menu ───────────────────────────────────────────
const toggle = (key, on, offValue) => () => api.set({ [key]: api.get()[key] === on ? offValue : on });
const cmd = (name, id) => ({ name, run: () => actions.run(id) });
function defaults() {
  const group = (path, name) => [path, { name, group: true }];
  const flip = (key) => () => api.set({ [key]: !api.get()[key] });
  return [
    [["<Space>"], cmd(TEXT.quick, "quick")],
    [["/"], cmd(TEXT.grep, "global")],
    [["w"], cmd(TEXT.save, "save")],
    [["q"], { name: TEXT.close, run: () => actions.closeTab() }],
    group(["f"], TEXT.find),
    [["f", "f"], cmd(TEXT.quick, "quick")], [["f", "g"], cmd(TEXT.grep, "global")], [["f", "t"], cmd(TEXT.tags, "tags")], [["f", "l"], cmd(TEXT.list, "search")], [["f", "c"], cmd(TEXT.commands, "palette")],
    group(["n"], TEXT.note),
    [["n", "n"], cmd(TEXT.newNote, "new")], [["n", "s"], cmd(TEXT.save, "save")], [["n", "p"], cmd(TEXT.pin, "pin")], [["n", "m"], cmd(TEXT.move, "move-to")],
    [["n", "u"], cmd(TEXT.status, "status-pick")], [["n", "a"], cmd(TEXT.addTag, "addTag")], [["n", "t"], cmd(TEXT.template, "template")], [["n", "d"], cmd(TEXT.trash, "trash")],
    group(["b"], TEXT.tab),
    [["b", "n"], { name: TEXT.nextTab, run: () => actions.nextTab() }], [["b", "p"], { name: TEXT.prevTab, run: () => actions.prevTab() }],
    [["b", "d"], { name: TEXT.closeTab, run: () => actions.closeTab() }], [["b", "o"], { name: TEXT.newTab, run: () => actions.newTab() }], [["b", "v"], { name: TEXT.split, run: () => actions.split() }],
    group(["t"], TEXT.toggle),
    [["t", "s"], cmd(TEXT.sidebar, "sidebar")], [["t", "l"], cmd(TEXT.noteList, "list")], [["t", "f"], cmd(TEXT.focus, "focus")],
    [["t", "n"], { name: TEXT.numbers, run: toggle("lineNumbers", "off", "absolute") }], [["t", "r"], { name: TEXT.relative, run: toggle("lineNumbers", "relative", "absolute") }],
    [["t", "w"], { name: TEXT.wrap, run: flip("wordWrap") }], [["t", "b"], { name: TEXT.statusLine, run: flip("vimStatus") }],
    [["t", "e"], cmd(TEXT.editMode, "edit")], [["t", "v"], cmd(TEXT.splitMode, "split")], [["t", "p"], cmd(TEXT.preview, "preview")], [["t", "g"], cmd(TEXT.graph, "graph")],
  ];
}
env.leader = createLeader({ tree: () => buildTree(defaults(), rc.entries), delay: () => env.prefs().timeout });

/** The leader menu outside the editor (note list, sidebar). Returns true when the key was taken. */
export function leaderKeydown(e) {
  const key = api && Vim.vimKeyFromEvent(e);
  if (!key) return false;
  if (env.leader.active) return env.leader.feed(key);
  if (key !== rc.leader) return false;
  env.leader.open(key);
  return true;
}
export const leaderActive = () => env.leader.active;

// ── .vimrc ────────────────────────────────────────────────
export const checkVimrc = (text) => parseVimrc(text, { commands: actions.commands().map((c) => c.id) });
const errorKey = { command: "errCommand", leader: "errLeader", option: "errOption", value: "errValue", args: "errArgs", unsafe: "errUnsafe", cmd: "errCmd", unknown: "errUnknown", expr: "errExpr" };
export const errorText = (e) => TEXT.errLine.replace("{line}", e.line).replace("{message}", TEXT[errorKey[e.code]].replace("{arg}", e.arg));

function setOption({ name, value }) {
  if (name === "number") api.set(value ? (api.get().lineNumbers === "off" ? { lineNumbers: "absolute" } : {}) : { lineNumbers: "off" });
  else if (name === "relativenumber") api.set(value ? { lineNumbers: "relative" } : (api.get().lineNumbers === "relative" ? { lineNumbers: "absolute" } : {}));
  else if (name === "wrap") api.set({ wordWrap: value });
  else if (name === "statusline") api.set({ vimStatus: value });
  else if (name === "leap") api.set({ vimLeap: value });
  else if (name === "textwidth" || name === "pcre") Vim.setOption(name, value);
  else options[name] = value;
}

function applyVimrc(text) {
  for (const [keys, mode] of mapped.reverse()) Vim.unmap(keys, mode);
  mapped = [];
  options = {};
  Vim.setOption("textwidth", 80);
  const parsed = parseVimrc(text);   // command names are checked in the settings: plugins may still be loading here
  rc = { leader: parsed.leader, entries: [] };
  for (const o of parsed.options) setOption(o);
  const inMenu = (lhs, mode) => (mode === null || mode === "normal" || mode === "visual") && lhs.startsWith(rc.leader) && lhs.length > rc.leader.length;
  const extra = (mode) => (mode ? { context: mode } : {});
  const add = (keys, mode, run) => { run(); mapped.push([keys, mode || undefined]); };
  for (const m of parsed.maps) {
    if (inMenu(m.lhs, m.mode)) {
      const path = splitKeys(m.lhs.slice(rc.leader.length));
      const title = m.command !== undefined ? actions.commands().find((c) => c.id === m.command)?.title || m.command : m.keys;
      const run = () => {
        const cm = env.active && getCM(env.active);
        if (m.command !== undefined) return env.command(cm, m.command);
        if (!cm) return;
        env.active.focus();
        for (const k of splitKeys(m.keys)) Vim.handleKey(cm, k, "mapping");
      };
      rc.entries.push([path, m.command === "" ? null : { name: title, run }]);
      continue;
    }
    const same = m.noremap && m.keys && (builtins.get(m.keys + "\0" + (m.mode || "")) || builtins.get(m.keys + "\0normal"));
    if (m.command !== undefined) add(m.lhs, m.mode, () => Vim.mapCommand(m.lhs, "action", "nibCmd", { cmd: m.command }, extra(m.mode)));
    else if (same) add(m.lhs, same[3].context || m.mode, () => Vim.mapCommand(m.lhs, same[0], same[1], same[2], { ...same[3], ...extra(m.mode) }));
    else add(m.lhs, m.mode, () => Vim[m.noremap ? "noremap" : "map"](m.lhs, m.keys, m.mode || undefined));
  }
  for (const u of parsed.unmaps) {
    if (u.lhs === rc.leader) rc = { ...rc, leader: "" };
    else if (inMenu(u.lhs, u.mode)) rc.entries.push([splitKeys(u.lhs.slice(rc.leader.length)), null]);
    else add(u.lhs, u.mode, () => Vim.mapCommand(u.lhs, "idle", "nibNone", {}, extra(u.mode)));
  }
}

/** Ex commands, keys and options. `settings` = { get, set, save, subscribe }. */
export function registerVimCommands(settings) {
  api = settings;
  const bool = (name, aliases, read, write) =>
    Vim.defineOption(name, read(), "boolean", aliases, (v) => (v === undefined ? read() : write(!!v)));
  bool("number", ["nu"], () => api.get().lineNumbers !== "off", (v) => setOption({ name: "number", value: v }));
  bool("relativenumber", ["rnu"], () => api.get().lineNumbers === "relative", (v) => setOption({ name: "relativenumber", value: v }));
  bool("wrap", [], () => api.get().wordWrap, (v) => api.set({ wordWrap: v }));
  bool("statusline", [], () => api.get().vimStatus, (v) => api.set({ vimStatus: v }));
  bool("leap", [], () => api.get().vimLeap, (v) => api.set({ vimLeap: v }));
  bool("yankhighlight", [], () => env.prefs().yank, (v) => { options.yankhighlight = v; });
  Vim.defineOption("clipboard", "", "string", ["cb"], (v, cm) => {
    if (v === undefined) return options.clipboard || "";
    if (!cm) options.clipboard = v;
  });
  Vim.defineOption("timeoutlen", 400, "number", ["tm"]);
  registerKeys(env);
  applyVimrc(api.get().vimrc);
  api.subscribe?.((cur, changed) => {
    if ("vimrc" in changed) applyVimrc(cur.vimrc);
    if ("vimStatus" in changed || "language" in changed) for (const v of env.views) v.later();
    if ("vim" in changed && !cur.vim) env.leader.close();
  });
}

/** What goes into the editor when Vim keys are on. */
export const vimExtension = () => [vim(), marksField, viewPlugin(env)];
