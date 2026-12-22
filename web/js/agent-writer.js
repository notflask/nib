// "An agent is writing": when an MCP agent changes the open note, a second, named cursor types the change.
//
// Data safety is by construction. The document gets the agent's final text at once, in ONE transaction
// (one undo step), and the typing is only a layer of decorations on top of it: text that has not been
// "typed" yet is hidden, removed text is drawn as a widget. There is never a half-typed document, so
// saving, switching notes, closing or crashing during the playback cannot lose or duplicate anything.
// The moment the user edits (or puts the caret into hidden text) the layer is dropped.
import { Annotation, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { listen } from "@tauri-apps/api/event";
import { logoSvg } from "./agent-logos.js";
import { icon } from "./icons.js";
import { tx } from "./i18n.js";

// ── Minimal diff ─────────────────────────────────────────
/** Myers diff of two token arrays: [aFrom, aTo, bFrom, bTo] hunks. Very different inputs become one hunk. */
function myers(a, b, limit = 1200) {
  let s = 0, ea = a.length, eb = b.length;
  while (s < ea && s < eb && a[s] === b[s]) s++;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) ea--, eb--;
  const n = ea - s, m = eb - s;
  if (!n && !m) return [];
  const whole = [[s, ea, s, eb]];
  if (!n || !m) return whole;
  const max = Math.min(n + m, limit), v = new Int32Array(2 * max + 3), off = max + 1, trace = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[s + x] === b[s + y]) x++, y++;
      v[off + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
    trace.push(v.slice(off - d, off + d + 1));
  }
  if (found < 0) return whole;
  const steps = [];                       // one deletion or insertion each, last first
  for (let d = found, x = n, y = m; d > 0; d--) {
    const prev = trace[d - 1], at = (k) => prev[k + d - 1] ?? 0, k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const pk = down ? k + 1 : k - 1, px = at(pk), py = px - pk;
    steps.push(down ? [px, px, py, py + 1] : [px, px + 1, py, py]);
    x = px; y = py;
  }
  const out = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const [x0, x1, y0, y1] = steps[i].map((p, j) => p + s), last = out.at(-1);
    if (last && last[1] === x0 && last[3] === y0) last[1] = x1, last[3] = y1;
    else out.push([x0, x1, y0, y1]);
  }
  return out;
}

const offsets = (tokens) => { const o = [0]; for (const t of tokens) o.push(o.at(-1) + t.length); return o; };
const lines = (s) => s.match(/[^\n]*\n|[^\n]+$/g) || [];
const words = (s) => s.match(/\s+|[\p{L}\p{M}\p{N}_]+|[\s\S]/gu) || [];

/** Changes ({from, to, insert} in `old` coordinates) that turn `old` into `neu`: by line, then by word. */
export function diffText(old, neu) {
  const al = lines(old), bl = lines(neu), ao = offsets(al), bo = offsets(bl), out = [];
  for (const [a0, a1, b0, b1] of myers(al, bl)) {
    const from = ao[a0], a = old.slice(from, ao[a1]), b = neu.slice(bo[b0], bo[b1]);
    const at = words(a), bt = words(b), xo = offsets(at), yo = offsets(bt), parts = [];
    for (const [x0, x1, y0, y1] of myers(at, bt)) {
      const p = { from: xo[x0], to: xo[x1], b0: yo[y0], b1: yo[y1] }, last = parts.at(-1);
      // a space or a comma between two edits is not worth a second stop
      if (last && (p.from - last.to <= 2 || !a.slice(last.to, p.from).trim())) last.to = p.to, last.b1 = p.b1;
      else parts.push(p);
    }
    const kept = a.length - parts.reduce((n, p) => n + p.to - p.from, 0);
    if (parts.length > 2 && kept < a.length * 0.35) parts.splice(0, parts.length, { from: 0, to: a.length, b0: 0, b1: b.length }); // a rewrite, not confetti
    for (const p of parts) out.push({ from: from + p.from, to: from + p.to, insert: b.slice(p.b0, p.b1) });
  }
  return out;
}

// ── The decoration layer ─────────────────────────────────
/** Marks text that comes from the vault, not from typing (also allowed in a read-only editor). */
export const agentEdit = Annotation.define();
const setPlay = StateEffect.define(), addNew = StateEffect.define(), fadeNew = StateEffect.define(), clearFaded = StateEffect.define();
const markFor = (cls, kind) => Decoration.mark({ class: cls, kind, attributes: { "data-aw": kind } });
const IDLE = { play: Decoration.none, hidden: [], killed: false };

const remark = (set, keep) => {
  const out = [];
  for (const c = set.iter(); c.value; c.next()) { const m = keep(c.value); if (m) out.push(m.range(c.from, c.to)); }
  return Decoration.set(out);
};

export const agentLayer = StateField.define({
  create: () => ({ ...IDLE, marks: Decoration.none }),
  update(value, tr) {
    let { play, hidden, killed, marks } = value;
    if (tr.docChanged) {
      marks = marks.map(tr.changes);
      if (!tr.annotation(agentEdit) && hidden !== IDLE.hidden) ({ play, hidden } = IDLE), killed = true; // the user typed: show everything now
      else play = play.map(tr.changes);
    }
    // the caret or a selection reaching into hidden text would be invisible: show everything
    if (tr.selection && hidden.some(([a, b]) => tr.state.selection.ranges.some((r) => (r.empty ? r.head > a && r.head < b : r.from < b && r.to > a))))
      ({ play, hidden } = IDLE), killed = true;
    for (const e of tr.effects) {
      if (e.is(setPlay)) ({ play, hidden } = e.value || IDLE), killed = false;
      else if (e.is(addNew)) marks = marks.update({ add: e.value.map(([a, b, kind]) => markFor("cm-aw-new", kind).range(a, b)), sort: true });
      else if (e.is(fadeNew)) marks = remark(marks, (m) => markFor("cm-aw-fade", m.spec.kind));
      else if (e.is(clearFaded)) marks = remark(marks, (m) => m.spec.class !== "cm-aw-fade" && m);
    }
    return play === value.play && marks === value.marks && killed === value.killed && hidden === value.hidden ? value : { play, hidden, killed, marks };
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.marks), EditorView.decorations.from(f, (v) => v.play)],
});

// ── Who ──────────────────────────────────────────────────
const KINDS = [[/claude|anthropic/i, "claude", "Claude"], [/codex|openai|chatgpt/i, "codex", "Codex"], [/cursor/i, "cursor", "Cursor"], [/antigravity|agy/i, "gemini", "Antigravity"], [/gemini/i, "gemini", "Gemini"]];
export function who(agent) {
  const k = KINDS.find(([re]) => re.test(agent));
  return k ? { kind: k[1], name: k[2] } : { kind: "other", name: !agent || agent === "unnamed agent" ? tx("Agent") : String(agent).slice(0, 24) };
}
export const badge = (agent, size) => logoSvg(agent, size) || icon("bot", size);

export class Caret extends WidgetType {
  constructor(agent, below) { super(); this.agent = agent; this.below = below; }
  eq(o) { return o.agent === this.agent && o.below === this.below; }
  toDOM() {
    const { kind, name } = who(this.agent), el = document.createElement("span"), flag = document.createElement("span"), label = document.createElement("span");
    el.className = "cm-aw-caret" + (this.below ? " below" : "");
    el.dataset.aw = kind;
    el.setAttribute("aria-hidden", "true");
    flag.className = "cm-aw-flag";
    flag.innerHTML = badge(this.agent, 11);
    label.textContent = name;
    flag.append(label);
    el.append(flag);
    return el;
  }
  ignoreEvent() { return true; }
}
class Old extends WidgetType {
  constructor(text, active) { super(); this.text = text; this.active = active; }
  eq(o) { return o.text === this.text && o.active === this.active; }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.active ? "cm-aw-old cm-aw-del" : "cm-aw-old";
    el.setAttribute("aria-hidden", "true");
    el.textContent = this.text.length > 6000 ? this.text.slice(0, 6000) + "…" : this.text;
    return el;
  }
}

// ── Timing ───────────────────────────────────────────────
const SPEED = { calm: { base: 800, per: 10, min: 900, max: 4000, del: 420 }, normal: { base: 450, per: 5, min: 500, max: 2800, del: 260 } };
export const budget = (chars, speed = "normal") => {
  const s = SPEED[speed] || SPEED.normal;
  return Math.min(s.max, Math.max(s.min, s.base + chars * s.per));
};
/** Give each new step its share of the budget, then keep the whole queue bounded. */
function plan(queue, fresh, speed) {
  const s = SPEED[speed] || SPEED.normal;
  const weight = (op) => op.text.length + 30 + (op.removed ? 60 : 0);
  const total = budget(fresh.reduce((n, op) => n + op.text.length, 0), speed), sum = fresh.reduce((n, op) => n + weight(op), 0);
  for (const op of fresh) {
    op.dur = total * weight(op) / sum;
    op.del = op.removed ? Math.min(op.text ? op.dur * 0.45 : op.dur, s.del) : 0;
  }
  queue.push(...fresh);
  const rest = queue.slice(1).reduce((n, op) => n + op.dur, 0), room = Math.max(s.min, s.max - (queue[0]?.dur || 0));
  if (rest > room) for (const op of queue.slice(1)) op.dur *= room / rest, op.del *= room / rest;
}
/** How many characters of `op` are visible at time t: whole words, whole lines when there is a lot. */
function typed(op, t, big) {
  const e = t - op.start, s = op.text, len = s.length;
  if (e < op.del || !len) return 0;
  let n = Math.floor(len * Math.min(1, (e - op.del) / Math.max(1, op.dur - op.del)));
  if (n <= 0 || n >= len) return Math.max(0, Math.min(len, n));
  if (big) {
    const nl = s.indexOf("\n", n);
    n = nl < 0 ? len : nl + 1;
  } else {
    const gap = s.slice(n - 1, n + 14).search(/\s/);
    if (gap >= 0) n += gap;
    if (/[\uD800-\uDBFF]/.test(s[n - 1])) n++;
  }
  return n;
}

// ── Controller ───────────────────────────────────────────
const scrollBox = (view) => {
  for (let el = view.dom.parentElement; el; el = el.parentElement)
    if (/^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) return el;
  return view.scrollDOM;
};

/** Run `change` without moving what the user is looking at. */
function keepView(view, changes, first, change) {
  const box = view.dom && scrollBox(view);
  if (!box || !box.scrollTop) return change();
  const pos = view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left + 8, y: box.getBoundingClientRect().top + 2 }, false);
  if (first >= pos) return change();
  const before = view.coordsAtPos(pos)?.top;
  change();
  const after = view.coordsAtPos(changes ? changes.mapPos(pos) : pos)?.top;
  if (before != null && after != null && Math.abs(after - before) > 0.5) box.scrollTop += after - before;
}

export function createWriter({ now = () => performance.now(), later = (fn, ms) => setTimeout(fn, ms), cancel = (id) => clearTimeout(id) } = {}) {
  let host = { options: () => ({}), views: () => [], onRows: () => {} };
  const plays = new WeakMap(); // view -> playback
  const pending = new Map();   // noteId -> {agent, at}: an agent edit announced by the backend
  const live = new Map();      // noteId -> {agent, until, timer}: rows that show "writing"
  const read = new Map();      // agent+note -> time of the last "is reading" chip
  let speaker;

  const options = () => host.options();
  const enabled = () => options().agentWrite !== false;
  const speed = () => options().agentSpeed || "normal";
  const calm = () => typeof document !== "undefined" && (document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches);
  const seen = (view) => !view.dom || (!document.hidden && view.dom.offsetParent !== null);

  function announce(text) {
    if (typeof document === "undefined") return;
    if (!speaker) {
      speaker = document.createElement("div");
      speaker.className = "aw-sr";
      speaker.setAttribute("role", "status");
      speaker.setAttribute("aria-live", "polite");
      document.body.append(speaker);
    }
    speaker.textContent = "";
    later(() => { speaker.textContent = text; }, 60);
  }

  function frame(p, view, t) {
    const out = [], hidden = [], doc = view.state.doc;
    let caret = null, key = "";
    p.queue.forEach((op, i) => {
      const head = i === 0, n = head ? typed(op, t, p.big) : 0, deleting = head && t - op.start < op.del;
      const from = Math.min(op.from + n, op.to);
      if (op.removed && (!head || deleting)) out.push(Decoration.widget({ widget: new Old(op.removed, head), side: -2 }).range(op.from));
      if (head) {
        caret = from;
        out.push(Decoration.widget({ widget: new Caret(op.agent, doc.lineAt(from).number === 1), side: -1 }).range(from));
        key = `${op.id}:${n}:${deleting}:${p.queue.length}`;
      }
      if (op.to > from) out.push(Decoration.replace({}).range(from, op.to)), hidden.push([from, op.to]);
    });
    return { value: { play: Decoration.set(out, true), hidden }, caret, key };
  }

  // ── pill: "Claude is writing" when the cursor is out of sight ──
  function pill(p, view, show, above) {
    if (!show) { p.pill?.remove(); p.pill = null; return; }
    if (!p.pill) {
      p.pill = document.createElement("button");
      p.pill.type = "button";
      p.pill.className = "aw-pill";
      p.pill.addEventListener("mousedown", (e) => e.preventDefault()); // the user's focus stays where it is
      p.pill.onclick = () => { p.follow = true; look(p, view); };
      document.body.append(p.pill);
    }
    const { kind, name } = who(p.agent), key = `${kind}:${name}:${above}`;
    if (p.pill.dataset.key !== key) {
      p.pill.dataset.key = key;
      p.pill.dataset.aw = kind;
      p.pill.innerHTML = `<span class="aw-badge">${badge(p.agent, 14)}</span><span class="aw-text"></span><span class="aw-go${above ? " up" : ""}">${icon("chevronDown", 16)}</span>`;
      p.pill.querySelector(".aw-text").textContent = tx("{name} is writing", { name });
    }
    place(p.pill, view);
  }
  function place(el, view) {
    const r = scrollBox(view).getBoundingClientRect();
    el.style.left = r.left + r.width / 2 + "px";
    el.style.bottom = Math.max(8, innerHeight - r.bottom + 16) + "px";
  }
  /** Where is the agent's cursor: follow it if asked, otherwise offer the pill. */
  function look(p, view) {
    if (!view.dom || p.caret == null || plays.get(view) !== p) return;
    const box = scrollBox(view), r = box.getBoundingClientRect();
    let at = view.coordsAtPos(p.caret, 1);
    if (p.follow) {
      if (!at) view.dispatch({ effects: EditorView.scrollIntoView(p.caret, { y: "center" }) });
      else if (at.top < r.top + 40 || at.bottom > r.bottom - 60) box.scrollTop += at.top - (r.top + r.height * 0.6);
      at = view.coordsAtPos(p.caret, 1);
    }
    const out = !at || at.bottom < r.top || at.top > r.bottom;
    pill(p, view, out && !p.follow, at ? at.top < r.top : p.caret < view.viewport.from);
    const flag = view.dom.querySelector(".cm-aw-flag");
    if (flag) {
      flag.classList.remove("flip");
      if (flag.getBoundingClientRect().right > view.contentDOM.getBoundingClientRect().right - 4) flag.classList.add("flip");
    }
    if (p.box !== box) {
      p.box = box;
      p.stopFollow = () => { p.follow = false; };
      p.onScroll = () => look(p, view);
      box.addEventListener("wheel", p.stopFollow, { passive: true });
      box.addEventListener("touchstart", p.stopFollow, { passive: true });
      box.addEventListener("scroll", p.onScroll, { passive: true });
    }
  }

  const layer = (view) => view.state.field(agentLayer, false);
  function fade(view) {
    if (!layer(view)) return;
    view.dispatch({ effects: fadeNew.of(null) });
    later(() => { if (layer(view)) view.dispatch({ effects: clearFaded.of(null) }); }, 1800);
  }
  /** Show everything now. Safe at any time: only decorations go away. */
  function finish(view) {
    const p = plays.get(view);
    if (!p) return;
    plays.delete(view);
    cancel(p.timer);
    p.pill?.remove();
    if (p.box) {
      p.box.removeEventListener("wheel", p.stopFollow);
      p.box.removeEventListener("touchstart", p.stopFollow);
      p.box.removeEventListener("scroll", p.onScroll);
    }
    if (!layer(view)) return;   // another note was loaded into the editor
    keepView(view, null, 0, () => view.dispatch({ effects: setPlay.of(null) }));
    fade(view);
  }

  function tick(view) {
    const p = plays.get(view);
    if (!p) return;
    cancel(p.timer);
    const state = layer(view);
    const open = host.views().some((v) => v.editor.view === view && v.noteId === p.noteId);
    if (!state || state.killed || !open && host.views().length) return finish(view);
    const t = now();
    while (p.queue.length) {
      const op = p.queue[0];
      op.start ??= p.next ?? t;
      if (t - op.start < op.dur) break;
      p.next = op.start + op.dur;
      p.queue.shift();
    }
    if (!p.queue.length) return finish(view);
    p.agent = p.queue[0].agent;
    const f = frame(p, view, t);
    if (f.key !== p.key) {
      p.key = f.key;
      p.caret = f.caret;
      keepView(view, null, p.queue[0].from, () => view.dispatch({ effects: setPlay.of(f.value) }));
      look(p, view);
    }
    p.timer = later(() => tick(view), 32);
  }

  /**
   * Bring the editor to `text` (the note as saved). An announced agent edit is played back;
   * anything else appears at once. Either way the document is complete after this call.
   */
  function patch(editor, noteId, text) {
    const view = editor.view || editor;
    const old = view.state.doc.toString();
    text = text.replace(/\r\n?/g, "\n");
    if (old === text) return;
    const by = pending.get(noteId);
    const agent = by && now() - by.at < 6000 && enabled() ? by.agent : null;
    let p = plays.get(view);
    if (p && (!agent || p.noteId !== noteId || !layer(view) || layer(view).killed)) finish(view), p = null;
    let changes = view.state.changes(diffText(old, text));
    // the editor must hold exactly what is on disk, whatever the diff did
    if (changes.apply(view.state.doc).toString() !== text) changes = view.state.changes({ from: 0, to: old.length, insert: text });
    const spec = { changes, annotations: [agentEdit.of(true), isolateHistory.of("full")] };
    let first = Infinity;
    changes.iterChangedRanges((a) => { first = Math.min(first, a); });
    if (!agent) return keepView(view, changes, first, () => view.dispatch(spec));

    if (!layer(view)) view.dispatch({ effects: StateEffect.appendConfig.of(agentLayer) });
    const fresh = [], added = [];
    changes.iterChanges((fromA, toA, fromB, toB, insert) => {
      const op = { id: ++patch.seq, from: fromB, to: toB, text: insert.toString(), removed: old.slice(fromA, toA), agent };
      fresh.push(op);
      if (toB > fromB) added.push([fromB, toB, who(agent).kind]);
    });
    spec.effects = [addNew.of(added)];
    const instant = speed() === "instant" || calm() || !seen(view);
    const name = who(agent).name;
    if (instant) {
      if (p) finish(view);
      keepView(view, changes, first, () => view.dispatch(spec));
      later(() => fade(view), 900);
      return announce(tx("{name} updated this note", { name }));
    }
    const t = now();
    if (!p) {
      p = { noteId, agent, queue: [], follow: false };
      plays.set(view, p);
      announce(tx("{name} is writing in this note", { name }));
    } else {
      // earlier steps move with the text; one that this edit rewrites is simply done
      p.queue = p.queue.filter((op) => {
        let hit = false;
        changes.iterChangedRanges((a, b) => { if (a < op.to && b > op.from || a === b && a > op.from && a < op.to) hit = true; });
        if (hit) return false;
        const empty = op.from === op.to;
        op.from = changes.mapPos(op.from, empty ? -1 : 1);
        op.to = empty ? op.from : changes.mapPos(op.to, -1);
        return true;
      });
    }
    plan(p.queue, fresh, speed());
    p.big = p.queue.reduce((n, op) => n + op.text.length, 0) > 1500;
    p.queue[0].start ??= t;
    p.agent = p.queue[0].agent;
    const f = frame(p, { state: { doc: changes.apply(view.state.doc) } }, t);
    p.key = f.key;
    p.caret = f.caret;
    spec.effects.push(setPlay.of(f.value));
    keepView(view, changes, first, () => view.dispatch(spec));
    look(p, view);
    cancel(p.timer);
    p.timer = later(() => tick(view), 32);
  }
  patch.seq = 0;

  /** The backend changed a note for an agent (arrives before the editor reloads it). */
  function edited({ agent, noteId, chars = 0 }) {
    pending.set(noteId, { agent, at: now() });
    if (!enabled()) return;
    const prev = live.get(noteId), dur = Math.max(1600, speed() === "instant" ? 0 : budget(chars, speed()));
    cancel(prev?.timer);
    const until = Math.max(prev?.until || 0, now() + dur);
    live.set(noteId, { agent, until, timer: later(() => { live.delete(noteId); host.onRows(); }, until - now()) });
    host.onRows();
  }

  /** A light "Claude is reading" for the open note, at most once a minute per agent and note. */
  function activity({ agent, noteId, action }) {
    if (action !== "read" || !enabled() || typeof document === "undefined") return;
    const at = host.views().find((v) => v.noteId === noteId);
    const key = agent + "\n" + noteId;
    if (!at || now() - (read.get(key) ?? -Infinity) < 60000 || plays.has(at.editor.view) || !seen(at.editor.view)) return;
    read.set(key, now());
    const { kind, name } = who(agent), el = document.createElement("div");
    el.className = "aw-pill aw-read";
    el.dataset.aw = kind;
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = `<span class="aw-badge">${badge(agent, 14)}</span><span class="aw-text"></span>`;
    el.querySelector(".aw-text").textContent = tx("{name} is reading", { name });
    document.body.append(el);
    place(el, at.editor.view);
    later(() => el.remove(), 2000);
  }

  /** Marker for a note-list row while an agent writes into that note. */
  function rowMark(noteId) {
    const l = live.get(noteId);
    if (!l) return "";
    const { kind, name } = who(l.agent);
    const label = tx("{name} is writing", { name }).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    return `<span class="aw-live" data-aw="${kind}" role="img" aria-label="${label}" title="${label}">${badge(l.agent, 11)}</span>`;
  }

  /** `views()` lists the editors showing a note: [{editor, noteId}] (two with a split view). */
  async function init(next) {
    host = { ...host, ...next };
    try {
      await listen("agent-edit", (e) => edited(e.payload));
      await listen("agent-activity", (e) => activity(e.payload));
    } catch { /* no MCP server here (web, tests): the module stays idle */ }
  }

  const playing = (editor) => plays.has(editor.view || editor);
  return { init, patch, edited, activity, rowMark, finish: (editor) => finish(editor.view || editor), tick: (editor) => tick(editor.view || editor), playing };
}

export const agentWriter = createWriter();
