// Language check: underlines in the editor, a popover with suggestions, a list of all issues.
// Everything that does not need the DOM is in lang-check-core.js.
import { invoke } from "@tauri-apps/api/core";
import { Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, keymap, showTooltip } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { Checker, analyze, allowed, blockLanguage, fetchTransport, localRules, maskFormulas, merge, parseServer, splitBlocks } from "./lang-check-core.js";
import { formulaSpans } from "../math-context.js";
import { mathConfig } from "../math-render.js";
import { T } from "./lang-check-strings.js";
import { icon } from "../icons.js";
import { toast } from "../toast.js";

const DELAY = 600, NEAR = 3000;
const WEB = typeof __WEB__ !== "undefined" && __WEB__;

// ── Transport ───────────────────────────────────────────────────────────────
let blockedOrigin = "";
const onViolation = (e) => { if (e.effectiveDirective?.startsWith("connect-src")) { try { blockedOrigin = new URL(e.blockedURI).origin; } catch { /* not a URL */ } } };
async function webTransport(url, body, signal) {
  try { return await fetchTransport(url, body, signal); } catch (e) {
    await new Promise((r) => setTimeout(r, 0));   // let the violation event arrive
    if (blockedOrigin === new URL(url).origin) throw new Error("blocked");
    throw e;
  }
}
let seq = Math.floor(Math.random() * 1e9);
/** Desktop: the request is made by Rust (src-tauri/src/langcheck.rs); the webview itself has no network access. */
async function nativeTransport(url, body, signal) {
  const id = ++seq, cancel = () => invoke("langcheck_cancel", { id }).catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try { return await invoke("langcheck_request", { id, url, body }); } finally { signal.removeEventListener("abort", cancel); }
}

// ── State shared by all editors ─────────────────────────────────────────────
let api = null;
const views = new Set();      // one Runner per editor on screen
let current = null;           // the last focused one
const cache = new Map();      // server answers per paragraph
const ignored = new Set();    // "ignore once", for this session
const analyzed = new Map();   // language + paragraph -> built-in issues
const scans = new WeakMap();  // document -> paragraphs
let list = null;              // the open "all issues" window

function config() {
  const c = api.config();
  const server = c.useServer ? parseServer(c.server) : null;
  return {
    server: server && !server.error ? server : null, language: c.language, variants: { de: c.german, en: c.english },
    words: new Set(c.dictionary), rules: new Set(c.rulesOff.map((r) => r.split("|")[0])),
  };
}
function paragraphs(doc) {
  const typst = mathConfig().mode === "typst";
  let hit = scans.get(doc);
  if (!hit || hit.typst !== typst) {
    const text = doc.toString();
    scans.set(doc, hit = { typst, blocks: splitBlocks(text.includes("$") ? maskFormulas(text, formulaSpans(text, typst)) : text) });
  }
  return hit.blocks;
}
function builtin(text, language) {
  const key = language + "\n" + text;
  let v = analyzed.get(key);
  if (!v) {
    if (analyzed.size > 5000) analyzed.clear();
    analyzed.set(key, v = localRules(text, analyze(text), language));
  }
  return v;
}

// ── Issues in the editor ────────────────────────────────────────────────────
const setIssues = StateEffect.define();
const setOpen = StateEffect.define();
const setRemote = StateEffect.define();
const mark = (i) => Decoration.mark({ class: "lc-mark lc-" + i.cat, issue: i, inclusive: false }).range(i.from, i.to);

const issueField = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    if (tr.docChanged) {
      // What was typed into is no longer known to be wrong; everything else moves with the text.
      set = set.map(tr.changes);
      tr.changes.iterChangedRanges((_a, _b, from, to) => { set = set.update({ filterFrom: from, filterTo: to, filter: () => false }); });
    }
    for (const e of tr.effects) if (e.is(setIssues)) set = Decoration.set(e.value.map(mark), true);
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});
/** All issues of a state: [{ from, to, ...issue }] in order. */
function issuesOf(state) {
  const out = [];
  for (const c = state.field(issueField, false)?.iter(); c?.value; c.next()) out.push({ ...c.value.spec.issue, from: c.from, to: c.to });
  return out;
}
const issueAt = (state, pos) => issuesOf(state).filter((i) => i.from <= pos && pos <= i.to).sort((a, b) => a.to - a.from - (b.to - b.from))[0] || null;
const messageOf = (i) => (i.local ? T[i.message] : i.message);

// While the server is checking, the browser's own spelling underlines are turned off: no double lines.
const remoteField = StateField.define({
  create: () => false,
  update: (v, tr) => tr.effects.reduce((a, e) => (e.is(setRemote) ? e.value : a), v),
  provide: (f) => Prec.highest(EditorView.contentAttributes.from(f, (on) => (on ? { spellcheck: "false" } : {}))),
});

// ── Popover ─────────────────────────────────────────────────────────────────
const openField = StateField.define({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setOpen)) return e.value;
    if (!v) return v;
    if (tr.docChanged) return null;
    if (tr.selection && (tr.state.selection.main.head < v.from || tr.state.selection.main.head > v.to)) return null;
    if (tr.effects.some((e) => e.is(setIssues)) && !issuesOf(tr.state).some((i) => i.from === v.from && i.to === v.to && i.rule === v.rule)) return null;
    return v;
  },
  provide: (f) => showTooltip.from(f, (v) => v && v.tooltip),
});

function close(view, refocus) {
  if (!view.state.field(openField, false)) return false;
  view.dispatch({ effects: setOpen.of(null) });
  if (refocus) view.focus();
  return true;
}
function open(view, issue, focus = false) {
  const create = () => ({ dom: popover(view, issue, focus) });
  view.dispatch({ effects: setOpen.of({ from: issue.from, to: issue.to, rule: issue.rule, tooltip: { pos: issue.from, end: issue.to, above: false, create } }) });
}

function accept(view, issue, value) {
  if (view.state.sliceDoc(issue.from, issue.to) !== issue.word) return;
  view.dispatch({
    changes: { from: issue.from, to: issue.to, insert: value }, selection: { anchor: issue.from + value.length },
    effects: setOpen.of(null), annotations: isolateHistory.of("full"), userEvent: "input.complete", scrollIntoView: true,
  });
  view.focus();
}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const CAT_ICON = { spelling: "spell", grammar: "type", style: "sparkle" };
const svg = (name, size = 16, cls = "lc-ico") => { const n = el("span", cls); n.innerHTML = icon(name, size); n.setAttribute("aria-hidden", "true"); return n; };
const button = (cls, text, run) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", run); return b; };
const suggestionLabel = (v) => (v === "" ? T.removeSpace : v === " " ? T.oneSpace : v);

function popover(view, issue, focus) {
  const box = el("div", "lc-pop lc-" + issue.cat);
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", T[issue.cat]);
  const head = el("div", "lc-head");
  head.append(svg(CAT_ICON[issue.cat], 18, "lc-badge"), el("strong", "", T[issue.cat]));
  box.append(head, el("p", "lc-msg", messageOf(issue) || issue.ruleName));
  if (issue.replacements.length) {
    const row = el("div", "lc-suggest");
    for (const v of issue.replacements) {
      const b = button("lc-fix", null, () => accept(view, issue, v));
      b.append(svg("check"), el("span", "", suggestionLabel(v)));
      row.append(b);
    }
    box.append(row);
  }
  const acts = el("div", "lc-actions");
  const act = (name, label, run) => {
    const b = button("lc-act", null, () => { close(view, true); run(); });
    b.append(svg(name), el("span", "", label));
    acts.append(b);
  };
  act("eyeOff", T.ignore, () => { ignored.add(issue.ignoreKey); refreshAll(); });
  if (issue.cat === "spelling") act("plus", T.addWord, () => api.setConfig("dictionary", [...new Set([...api.config().dictionary, issue.word])]));
  if (issue.rule) act("close", T.ruleOff, () => api.setConfig("rulesOff", [...new Set([...api.config().rulesOff, issue.rule + "|" + (issue.ruleName || messageOf(issue))])]));
  box.append(acts);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(view, true); return; }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...box.querySelectorAll("button")];
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus();
  });
  if (focus) requestAnimationFrame(() => box.querySelector("button")?.focus());
  return box;
}

// ── One runner per editor: debounce, built-in rules, server queue, publishing ──
class Runner {
  constructor(view) {
    this.view = view;
    this.typing = false;
    this.checker = new Checker({ send: WEB ? webTransport : nativeTransport, cache, onUpdate: () => this.schedule(120) });
    this.signature = "";
    this.toasted = "";
    this.hold = 0;   // no pass before this: answers coming in must not cut the typing pause short
    views.add(this);
    current ||= this;
    this.schedule(150);
  }
  update(u) {
    if (u.focusChanged && u.view.hasFocus) { current = this; badge(); }
    if (u.docChanged) {
      this.typing = u.transactions.some((tr) => tr.isUserEvent("input.type") || tr.isUserEvent("delete"));
      this.signature = "";
      this.hold = Date.now() + DELAY;
      this.schedule(DELAY, true);
      clearTimeout(this.idle);
      this.idle = setTimeout(() => { this.typing = false; this.schedule(0); }, 2500);
    } else if (u.selectionSet && this.typing) { this.typing = false; this.schedule(150); }
    else if (u.viewportChanged) this.schedule(300);
  }
  /** `restart`: wait for a pause in typing; otherwise the earliest planned pass wins. */
  schedule(ms, restart = false) {
    const at = Math.max(Date.now() + ms, this.hold);
    if (this.timer && !restart && this.at <= at) return;
    clearTimeout(this.timer);
    this.at = at;
    this.timer = setTimeout(() => this.run(), at - Date.now());
  }
  run() {
    this.timer = 0;
    const { view, checker } = this;
    if (view.composing) return this.schedule(300);
    const cfg = config(), { state } = view, doc = state.doc, head = state.selection.main.head;
    const old = issuesOf(state).filter((i) => !i.local);
    const found = [], missing = [];
    const { from: top, to: bottom } = view.viewport;
    let at = 0;
    for (const block of paragraphs(doc)) {
      const end = block.from + block.text.length;
      let server = checker.get(cfg.server, cfg.language, block.text, cfg.variants);
      if (server) server = server.map((i) => ({ ...i, from: i.from + block.from, to: i.to + block.from }));
      else {
        const distance = Math.max(0, block.from - bottom, top - end);
        if (cfg.server && (!cfg.server.public || distance <= NEAR)) missing.push({ text: block.text, distance });
        while (at < old.length && old[at].from < block.from) at++;
        server = [];
        if (cfg.server) for (let k = at; k < old.length && old[k].to <= end; k++) server.push(old[k]);   // kept until the new answer is here
      }
      const local = builtin(block.text, blockLanguage(block.text, cfg.language, cfg.variants)).map((i) => ({ ...i, from: i.from + block.from, to: i.to + block.from }));
      for (const i of merge(server, local)) {
        const word = doc.sliceString(i.from, i.to);
        if (!allowed(i, word, cfg)) continue;
        const ignoreKey = i.rule + "\n" + word + "\n" + doc.sliceString(Math.max(block.from, i.from - 20), i.from);
        if (ignored.has(ignoreKey)) continue;
        // not while the word or the bracket is still being written
        if (this.typing && (i.to === head || (i.rule.startsWith("NIB_UNCLOSED") && head >= block.from && head <= end))) continue;
        found.push({ ...i, word, ignoreKey });
      }
    }
    missing.sort((a, b) => a.distance - b.distance);
    checker.want(missing.map((m) => m.text), cfg.server, cfg.language, cfg.variants);
    this.publish(found, cfg);
  }
  publish(found, cfg) {
    const { view, checker } = this;
    found.sort((a, b) => a.from - b.from || a.to - b.to);
    const signature = JSON.stringify(found.map((i) => [i.from, i.to, i.rule, i.replacements]));
    const remote = !!cfg.server && checker.ok;
    const effects = [];
    if (signature !== this.signature || found.length !== view.state.field(issueField).size) { effects.push(setIssues.of(found)); this.signature = signature; }
    if (remote !== view.state.field(remoteField)) effects.push(setRemote.of(remote));
    if (effects.length) view.dispatch({ effects });
    const error = checker.error ? errorText(checker.error, cfg.server) : "";
    if (error && error !== this.toasted) toast(error, { kind: "error", ms: 7000 }).classList.add("lc-toast");
    this.toasted = error || (checker.ok ? "" : this.toasted);
    badge();
    list?.render();
  }
  destroy() {
    clearTimeout(this.timer); clearTimeout(this.idle);
    this.checker.stop();
    views.delete(this);
    if (current === this) current = [...views][0] || null;
  }
}
const refreshAll = () => { for (const r of views) { r.signature = ""; r.schedule(0); } };

function errorText({ code, status }, server) {
  if (code === "blocked") return T.errBlocked(server ? new URL(server.url).origin : "");
  if (code === "http") return T.errHttp(status);
  return { timeout: T.errTimeout, redirect: T.errRedirect, rate: T.errRate, answer: T.errAnswer, size: T.errAnswer, address: T.serverInvalid }[code] || (WEB ? T.errNetworkWeb : T.errNetwork);
}

const runner = () => [...views].find((r) => r.view.hasFocus) || (current && views.has(current) ? current : [...views][0]);

// ── Count in the note toolbar ───────────────────────────────────────────────
function badge() {
  const r = runner();
  const n = r ? r.view.state.field(issueField, false)?.size || 0 : 0;
  for (const b of document.querySelectorAll('[data-ext-btn="langcheck"]')) {
    if (n) b.dataset.count = n > 99 ? "99+" : String(n); else delete b.dataset.count;
    b.classList.toggle("lc-error", !!r?.checker.error);
    const label = n ? `${T.title}: ${n}` : T.title;
    b.title = label; b.setAttribute("aria-label", label);
  }
}

// ── Commands ────────────────────────────────────────────────────────────────
function jump(view, issue, focusPopover = false) {
  api.showEditor();
  view.dispatch({ selection: { anchor: issue.from }, effects: EditorView.scrollIntoView(issue.from, { y: "center" }) });
  view.focus();
  open(view, issue, focusPopover);
}
function step(view, dir) {
  const all = issuesOf(view.state);
  if (!all.length) return false;
  const shown = view.state.field(openField);
  const at = shown ? shown.from : view.state.selection.main.head;
  const issue = dir > 0 ? all.find((i) => i.from > at) || all[0] : all.findLast((i) => i.from < at) || all.at(-1);
  jump(view, issue);
  return true;
}
function target(view) {
  const shown = view.state.field(openField, false);
  return shown ? issuesOf(view.state).find((i) => i.from === shown.from && i.to === shown.to && i.rule === shown.rule) : issueAt(view.state, view.state.selection.main.head);
}
function showAtCursor(view) {
  const issue = target(view);
  if (!issue) return false;
  open(view, issue, true);
  return true;
}
function acceptFirst(view) {
  const issue = target(view);
  if (!issue?.replacements.length) return false;
  accept(view, issue, issue.replacements[0]);
  return true;
}

// ── List of all issues ──────────────────────────────────────────────────────
function openList() {
  const r = runner();
  if (!r || list) return;
  const o = api.createOverlay({ title: T.title, className: "lc-list" });
  o.title.before(svg("spell", 18, "lc-badge"));
  let seen = null;
  const render = () => {
    const { view, checker } = r, cfg = config(), all = issuesOf(view.state);
    const state = JSON.stringify([all.map((i) => [i.from, i.to, i.rule]), checker.error, checker.pending > 0, !!cfg.server]);
    if (state === seen) return;
    seen = state;
    const out = [];
    const note = (cls, name, text) => { const p = el("p", cls); p.append(svg(name), el("span", "", text)); out.push(p); return p; };
    if (checker.error) note("lc-note lc-bad", "infoMark", errorText(checker.error, cfg.server));
    else if (!cfg.server) {
      note("lc-note", "infoMark", T.offline).lastChild.append(" ", button("lc-link", T.openSettings, () => { o.close(); api.openSettings("plugins"); }));
    }
    if (!all.length) note("lc-empty", checker.pending ? "clock" : "check", checker.pending ? T.checking : T.none);
    const rows = el("div", "lc-rows");
    for (const i of all.slice(0, 300)) {
      const line = view.state.doc.lineAt(i.from);
      const row = button("lc-row lc-" + i.cat, null, () => { o.close({ silent: true }); list = null; jump(view, i, true); });
      const quote = el("span", "lc-quote");
      const from = Math.max(line.from, i.from - 30), to = Math.min(line.to, i.to + 30);
      quote.append(from > line.from ? "…" : "", view.state.sliceDoc(from, i.from), el("mark", "", view.state.sliceDoc(i.from, Math.min(i.to, to))), view.state.sliceDoc(Math.min(i.to, to), to), to < line.to ? "…" : "");
      row.append(svg(CAT_ICON[i.cat]), quote, el("span", "lc-line", T.line(line.number)), el("span", "lc-why", messageOf(i) || i.ruleName));
      row.setAttribute("aria-label", `${T[i.cat]}. ${T.line(line.number)}. ${view.state.sliceDoc(i.from, i.to)}. ${messageOf(i)}`);
      rows.append(row);
    }
    out.push(rows);
    o.body.replaceChildren(...out);
  };
  list = { render };
  o.onDismiss = () => { list = null; };
  render();
  (o.body.querySelector("button") || o.el.querySelector("button"))?.focus();
}

// ── Extension ───────────────────────────────────────────────────────────────
const editorExtension = () => [
  issueField, remoteField, openField,
  ViewPlugin.fromClass(Runner),
  Prec.high(keymap.of([
    { key: "F8", run: (v) => step(v, 1), shift: (v) => step(v, -1) },
    { key: "Mod-.", run: showAtCursor },
    { key: "Alt-Enter", run: acceptFirst },
    { key: "Escape", run: (v) => close(v, false) },
  ])),
  EditorView.domEventHandlers({
    click(e, view) {
      if (!e.target.closest?.(".lc-mark") || !view.state.selection.main.empty || e.metaKey || e.ctrlKey) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      const issue = pos == null ? null : issueAt(view.state, pos);
      if (issue) open(view, issue);
      return false;
    },
  }),
];

export function activate(a) {
  api = a;
  document.addEventListener("securitypolicyviolation", onViolation);
  api.registerEditorExtension(editorExtension());
  const command = (id, key, run) => api.registerCommand({ id, icon: "spell", get title() { return T[key]; }, run: () => { const r = runner(); if (r) { api.showEditor(); run(r.view); } } });
  command("next", "next", (v) => step(v, 1));
  command("previous", "previous", (v) => step(v, -1));
  command("show", "show", (v) => { v.focus(); showAtCursor(v); });
  command("accept", "accept", acceptFirst);
  api.registerCommand({ id: "list", icon: "spell", get title() { return T.list; }, run: openList });
  command("again", "again", () => { cache.clear(); ignored.clear(); for (const r of views) r.checker.stop(); refreshAll(); });
  api.registerToolbarButton({ id: "langcheck", icon: "spell", get title() { return T.title; }, run: openList });
  api.onConfigChange(refreshAll);
  api.onDispose(() => {
    document.removeEventListener("securitypolicyviolation", onViolation);
    for (const r of views) r.checker.stop();
    cache.clear(); analyzed.clear(); ignored.clear();
    list = null; current = null;
  });
}
