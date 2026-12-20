// Telescope++ (multi-source command palette with prefixes, live theme preview,
// recent notes, headings, todos, plugin sources) and Document Outline with scroll-spy.
import { EditorView } from "@codemirror/view";
import { icon } from "./icons.js";
import { THEMES, themeVars, applyTheme } from "./themes.js";
import { pluginSources } from "./plugins.js";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("telescope", {
  groupRecent: "Recent Notes",
  groupHeadings: "Headings",
  groupTodos: "Todos",
  groupThemes: "Themes",
  groupPluginDefault: "Plugins",
  typeRecent: "Recent",
  typeHeading: "Heading",
  typeTodo: "Todo",
  typeTodoDone: "Done",
  typeTheme: "Theme",
  typeThemeLight: "Light",
  typeThemeDark: "Dark",
  typePlugin: "Plugin",
  hintJump: "Jump",
  hintApplyTheme: "Apply Theme",
  hintRevert: "Revert",
  hintClose: "Close",
  prefixCommands: "Commands",
  prefixTags: "Tags",
  prefixNotebooks: "Notebooks",
  prefixHeadings: "Headings",
  prefixTodos: "Todos",
  prefixThemes: "Themes",
  prefixBarHint: "> Cmd  # Tag  @ Book  / Head  ! Todo  ? Theme",
  cmdOutline: "Toggle outline",
  cmdThemes: "Switch theme…",
  cmdHeadings: "Go to heading…",
  cmdTodos: "Go to todo…",
  outlineTitle: "Outline",
  outlineAria: "Document outline",
  outlineToggleAria: "Toggle outline",
  outlineCloseAria: "Close outline",
  outlineEmpty: "No headings in this note",
  linePrefix: "L",
});

const RECENT_KEY = "telescope.recent.v1";
const OUTLINE_KEY = "telescope.outline.v1";
const MAX_RECENT = 12;

const BUILTIN_PREFIXES = {
  ">": { kind: "commands", label: TEXT.prefixCommands, icon: "keyboard" },
  "#": { kind: "tags", label: TEXT.prefixTags, icon: "hash" },
  "@": { kind: "notebooks", label: TEXT.prefixNotebooks, icon: "notebook" },
  "/": { kind: "headings", label: TEXT.prefixHeadings, icon: "outline" },
  "!": { kind: "todos", label: TEXT.prefixTodos, icon: "tasks" },
  "?": { kind: "themes", label: TEXT.prefixThemes, icon: "palette" },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function stripInlineMd(s) {
  return s
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .trim();
}

let cachedMd = null;
let cachedStruct = { headings: [], todos: [] };

/** Single-pass Markdown heading & todo extractor; cached by document string. */
export function parseDocStructure(md) {
  const src = typeof md === "string" ? md : "";
  if (src === cachedMd) return cachedStruct;
  const lines = src.split(/\r?\n/);
  const headings = [];
  const todos = [];
  let i = 0;

  // Skip YAML frontmatter
  if (lines[0] === "---") {
    for (let j = 1; j < lines.length; j++) {
      if (lines[j] === "---" || lines[j] === "...") { i = j + 1; break; }
    }
  }

  let fenceChar = "";
  let fenceLen = 0;

  for (; i < lines.length; i++) {
    const line = lines[i];
    const fm = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fm) {
      const ch = fm[1][0];
      const len = fm[1].length;
      if (!fenceChar) { fenceChar = ch; fenceLen = len; continue; }
      if (ch === fenceChar && len >= fenceLen && /^ {0,3}[`~]+\s*$/.test(line)) { fenceChar = ""; fenceLen = 0; continue; }
    }
    if (fenceChar) continue;

    const hm = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (hm) {
      headings.push({
        level: hm[1].length,
        text: stripInlineMd(hm[2]) || hm[2].trim(),
        line: i + 1,
        headingIndex: headings.length,
      });
      continue;
    }

    const tm = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (tm) {
      todos.push({
        done: tm[1] !== " ",
        text: stripInlineMd(tm[2]) || tm[2].trim(),
        line: i + 1,
        taskIndex: todos.length,
      });
    }
  }

  cachedMd = src;
  cachedStruct = { headings, todos };
  return cachedStruct;
}

// Local JS-registered palette sources (in addition to iframe plugin sources).
const extraSources = new Map();
export function registerPaletteSource(src) {
  if (!src || !src.id) return () => {};
  extraSources.set(src.id, src);
  return () => extraSources.delete(src.id);
}
function allPluginSources() {
  return [...pluginSources(), ...extraSources.values()];
}

export function parsePrefix(raw) {
  const s = String(raw || "").trimStart();
  if (!s) return { kind: null, prefix: "", query: "", label: "", icon: null, source: null };
  const ch = s[0];
  const builtin = BUILTIN_PREFIXES[ch];
  if (builtin) return { kind: builtin.kind, prefix: ch, query: s.slice(1).trim(), label: builtin.label, icon: builtin.icon, source: null };
  for (const src of allPluginSources()) {
    if (src.prefix && src.prefix === ch) {
      return { kind: "plugin", prefix: ch, query: s.slice(1).trim(), label: src.title || TEXT.groupPluginDefault, icon: "puzzle", source: src };
    }
  }
  return { kind: null, prefix: "", query: s.trim(), label: "", icon: null, source: null };
}

function themeSwatchHtml(id) {
  const vars = themeVars(id);
  const bg = vars ? vars["--paper-c"] : "#FDFCFA";
  const accent = vars ? vars["--accent"] : "#D6451F";
  const ink = vars ? vars["--ink"] : "#1D1B18";
  return `<span class="tl-swatch" style="--sw-bg:${bg};--sw-ac:${accent};--sw-ink:${ink}" aria-hidden="true"><span class="tl-sw-dot"></span></span>`;
}

export function createTelescope(host) {
  let tags, notebooks, notes, lastDoc, structure;
  let recentIds = loadRecent();
  let outlineOpen = loadOutlineOpen();
  let outlineEl = null;
  let outlineListEl = null;
  let outlineCountEl = null;
  let activeHeadingIdx = -1;
  let spyRaf = 0;
  let docTimer = 0;
  let lastScrollSource = "editor";
  let lastCursorTime = 0;
  let previewHeadings;
  function headingNodes() {
    return previewHeadings ??= host.getPreviewEl().querySelectorAll("h1,h2,h3,h4,h5,h6");
  }

  function sectionAt(length, before) {
    let lo = 0, hi = length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (before(mid)) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  // Live theme preview state
  let previewingTheme = null;


  function loadRecent() {
    try {
      const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(arr) ? arr.filter((x) => typeof x === "string").slice(0, MAX_RECENT) : [];
    } catch { return []; }
  }
  function saveRecent() {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentIds)); } catch { /* ignore */ }
  }
  function loadOutlineOpen() {
    try { return localStorage.getItem(OUTLINE_KEY) === "1"; } catch { return false; }
  }
  function saveOutlineOpen() {
    try { localStorage.setItem(OUTLINE_KEY, outlineOpen ? "1" : "0"); } catch { /* ignore */ }
  }

  function recordRecent(id) {
    if (!id) return;
    recentIds = [id, ...recentIds.filter((x) => x !== id)].slice(0, MAX_RECENT);
    saveRecent();
  }

  function getStruct() {
    const editor = host.getEditor();
    if (!editor || !host.getCurrentNote()) return { headings: [], todos: [] };
    if (lastDoc !== editor.view.state.doc) {
      lastDoc = editor.view.state.doc;
      structure = parseDocStructure(editor.getDoc());
    }
    return structure;
  }

  function previewThemeLive(id) {
    if (previewingTheme === id) return;
    previewingTheme = id;
    const themed = applyTheme(id, document.documentElement);
    const cfg = host.getSettings();
    const base = themed ? THEMES[id]?.base : cfg.appearance;
    const resolved = base === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : base;
    if (resolved) document.documentElement.dataset.theme = resolved;
  }

  function revertThemePreview() {
    if (previewingTheme === null) return;
    previewingTheme = null;
    host.applyAppearance();
  }

  function commitTheme(id) {

    previewingTheme = null;
    host.setTheme(id);
  }

  function jumpToLine(lineNum, { headingIndex = -1, taskIndex = -1 } = {}) {
    const editor = host.getEditor();
    const mode = host.getMode();
    const scroller = host.getScroller();
    const previewEl = host.getPreviewEl();

    if (editor && editor.view && lineNum >= 1) {
      const doc = editor.view.state.doc;
      const clamped = Math.min(Math.max(1, lineNum), doc.lines);
      const line = doc.line(clamped);
      editor.view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "center" }),
      });
      if (mode === "source" && scroller) {
        requestAnimationFrame(() => {
          const coords = editor.view.coordsAtPos(line.from);
          if (coords) {
            const sr = scroller.getBoundingClientRect();
            const target = scroller.scrollTop + (coords.top - sr.top) - sr.height * 0.28;
            scroller.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
          }
        });
      }
      if (mode !== "preview") editor.focus();
    }

    if (mode !== "source" && previewEl) {
      let targetEl = null;
      if (headingIndex >= 0) {
        const hs = headingNodes();
        targetEl = hs[headingIndex] || null;
      } else if (taskIndex >= 0) {
        const ts = previewEl.querySelectorAll("li.task");
        targetEl = ts[taskIndex] || null;
      }
      if (targetEl) {
        targetEl.scrollIntoView({ block: "center", behavior: "smooth" });
        targetEl.classList.remove("tl-flash");
        void targetEl.offsetWidth;
        targetEl.classList.add("tl-flash");
      }
    }

    lastCursorTime = Date.now();
    if (headingIndex >= 0) setActiveHeading(headingIndex);
  }

  function openWithPrefix(prefix) {
    host.openPalette();
    const qEl = document.getElementById("palette-q");
    if (qEl) {
      qEl.value = prefix;
      qEl.dispatchEvent(new Event("input", { bubbles: true }));
      qEl.focus();
    }
  }

  function extraCommands() {
    const cur = host.getCurrentNote();
    return [
      { id: "outline", title: TEXT.cmdOutline, icon: "outline", run: () => toggleOutline() },
      { id: "theme-pick", title: TEXT.cmdThemes, icon: "palette", keepOpen: true, run: () => openWithPrefix("?") },
      cur && { id: "heading-pick", title: TEXT.cmdHeadings, icon: "outline", keepOpen: true, run: () => openWithPrefix("/") },
      cur && { id: "todo-pick", title: TEXT.cmdTodos, icon: "tasks", keepOpen: true, run: () => openWithPrefix("!") },
    ].filter(Boolean);
  }

  function buildHeadings(q, fuzzyMatch, limit = 0) {
    const { headings } = getStruct();
    if (!headings.length) return [];
    const minLevel = headings.reduce((m, h) => Math.min(m, h.level), 6);
    const hints = [{ label: TEXT.hintJump, keys: ["⏎"] }, { label: TEXT.hintClose, keys: ["Esc"] }];
    const filtered = headings.filter((h) => fuzzyMatch(h.text, q).ok);
    const slice = limit > 0 ? filtered.slice(0, limit) : filtered;
    return slice.map((h) => ({
      id: "hd:" + h.line,
      group: TEXT.groupHeadings,
      title: h.text,
      sub: TEXT.linePrefix + h.line,
      indent: q ? 0 : Math.max(0, h.level - minLevel),
      iconHtml: `<span class="tl-hbadge">H${h.level}</span>`,
      type: TEXT.typeHeading,
      hints,
      run: () => jumpToLine(h.line, { headingIndex: h.headingIndex }),
    }));
  }

  function buildTodos(q, fuzzyMatch, limit = 0) {
    const { todos } = getStruct();
    if (!todos.length) return [];
    const hints = [{ label: TEXT.hintJump, keys: ["⏎"] }, { label: TEXT.hintClose, keys: ["Esc"] }];
    const ordered = [...todos.filter((t) => !t.done), ...todos.filter((t) => t.done)];
    const filtered = ordered.filter((t) => fuzzyMatch(t.text, q).ok);
    const slice = limit > 0 ? filtered.slice(0, limit) : filtered;
    return slice.map((t) => ({
      id: "td:" + t.line,
      group: TEXT.groupTodos,
      title: t.text,
      sub: TEXT.linePrefix + t.line,
      iconHtml: `<span class="tl-chk${t.done ? " done" : ""}" aria-hidden="true"></span>`,
      type: t.done ? TEXT.typeTodoDone : TEXT.typeTodo,
      hints,
      run: () => jumpToLine(t.line, { taskIndex: t.taskIndex }),
    }));
  }

  function buildThemes(q, fuzzyMatch, limit = 0) {
    const currentTheme = host.getSettings().theme;
    const hints = [{ label: TEXT.hintApplyTheme, keys: ["⏎"] }, { label: TEXT.hintRevert, keys: ["Esc"] }];
    const entries = Object.entries(THEMES)
      .filter(([, info]) => fuzzyMatch(info.label, q).ok);
    const slice = limit > 0 ? entries.slice(0, limit) : entries;
    return slice.map(([id, info]) => ({
      id: "theme:" + id,
      themeId: id,
      group: TEXT.groupThemes,
      title: info.label,
      sub: info.base === "light" ? TEXT.typeThemeLight : info.base === "dark" ? TEXT.typeThemeDark : "",
      iconHtml: themeSwatchHtml(id),
      checked: currentTheme === id,
      type: TEXT.typeTheme,
      hints,
      run: () => commitTheme(id),
    }));
  }

  function buildRecent(q, base, limit = 4) {
    const byId = host.byId;
    const out = [];
    for (const id of recentIds) {
      const n = byId(id);
      if (!n || n.trashed) continue;
      if (q && !base.fuzzyMatch(n.title, q).ok) continue;
      out.push({
        id: "rec:" + n.id,
        group: TEXT.groupRecent,
        title: n.title,
        sub: base.folderLabel(n.folder),
        iconHtml: n.status ? base.statusMark(n.status, 16) : undefined,
        icon: "clock",
        type: TEXT.typeRecent,
        hints: base.noteHints,
        run: () => host.openNote(n.id),
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  function buildPluginItems(q, fuzzyMatch, onlySource = null, limitPerSource = 0) {
    const sources = onlySource ? [onlySource] : allPluginSources();
    const out = [];
    const hints = [{ label: TEXT.hintJump, keys: ["⏎"] }, { label: TEXT.hintClose, keys: ["Esc"] }];
    for (const src of sources) {
      const raw = typeof src.items === "function" ? src.items(q) : (src.items || []);
      const matched = raw.filter((it) => fuzzyMatch(it.title, q).ok || (it.sub && fuzzyMatch(it.sub, q).ok));
      const slice = limitPerSource > 0 ? matched.slice(0, limitPerSource) : matched;
      for (const it of slice) {
        out.push({
          id: it.id,
          group: src.title || TEXT.groupPluginDefault,
          title: it.title,
          sub: it.sub || "",
          icon: it.icon || "puzzle",
          type: src.plugin || TEXT.typePlugin,
          hints: it.hints || hints,
          run: it.run,
        });
      }
    }
    return out;
  }

  function updatePrefixBadge(parsed) {
    const head = document.getElementById("palette-head");
    if (!head) return;
    let badge = document.getElementById("tl-prefix-badge");
    if (!parsed.kind) {
      if (badge) badge.hidden = true;
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.id = "tl-prefix-badge";
      badge.className = "tl-prefix-badge";
      const field = head.querySelector(".p-field");
      const qEl = document.getElementById("palette-q");
      if (field && qEl) field.insertBefore(badge, qEl);
    }
    badge.hidden = false;
    badge.textContent = parsed.label;
  }

  /**
   * Main palette resolver called from main.js.
   * Returns { items, hlQuery, prefixKind }.
   */
  function resolvePalette(rawQ, base) {
    const parsed = parsePrefix(rawQ);
    updatePrefixBadge(parsed);
    const q = parsed.query;
    const fm = base.fuzzyMatch;

    if (parsed.kind === "commands") return { items: base.commands(q), hlQuery: q, prefixKind: parsed.kind };
    if (parsed.kind === "tags") return { items: base.tags(q, 50), hlQuery: q, prefixKind: parsed.kind };
    if (parsed.kind === "notebooks") return { items: base.notebooks(q, 50), hlQuery: q, prefixKind: parsed.kind };
    if (parsed.kind === "headings") return { items: buildHeadings(q, fm), hlQuery: q, prefixKind: parsed.kind };
    if (parsed.kind === "todos") return { items: buildTodos(q, fm), hlQuery: q, prefixKind: parsed.kind };
    if (parsed.kind === "themes") return { items: buildThemes(q, fm), hlQuery: q, prefixKind: parsed.kind };
    if (parsed.kind === "plugin") return { items: buildPluginItems(q, fm, parsed.source), hlQuery: q, prefixKind: parsed.kind };

    // Unprefixed unified search
    const cmds = base.commands(q);
    const recent = q ? [] : buildRecent(q, base, 4);
    const notes = base.notes(q);
    const headings = buildHeadings(q, fm, q ? 8 : 4);
    const todos = buildTodos(q, fm, q ? 8 : 4);
    const tags = base.tags(q, q ? 12 : 6);
    const notebooks = base.notebooks(q, q ? 12 : 6);
    const themes = q ? buildThemes(q, fm, 6) : [];
    const plugins = buildPluginItems(q, fm, null, q ? 8 : 4);
    return {
      items: [...recent, ...cmds, ...notes, ...headings, ...todos, ...tags, ...notebooks, ...themes, ...plugins],
      hlQuery: q,
      prefixKind: null,
    };
  }

  // ── Outline Panel & Scroll-Spy ──────────────────────────
  function ensureOutlineDom() {
    if (outlineEl) return;
    const pane = host.getScroller()?.parentElement;
    if (!pane) return;
    outlineEl = document.createElement("aside");
    outlineEl.id = "outline";
    outlineEl.className = "outline";
    outlineEl.hidden = !outlineOpen;
    outlineEl.setAttribute("role", "region");
    outlineEl.setAttribute("aria-label", TEXT.outlineAria);
    outlineEl.innerHTML = `
      <header class="outline-head">
        <span class="outline-title">${esc(TEXT.outlineTitle)}</span>
        <span class="outline-count" id="outline-count"></span>
        <button class="icon-btn outline-close" id="outline-close" type="button" aria-label="${esc(TEXT.outlineCloseAria)}">${icon("close", 14)}</button>
      </header>
      <nav class="outline-list" id="outline-list"></nav>
    `;
    pane.appendChild(outlineEl);
    outlineListEl = outlineEl.querySelector("#outline-list");
    outlineCountEl = outlineEl.querySelector("#outline-count");

    outlineEl.querySelector("#outline-close").addEventListener("click", () => setOutlineOpen(false));
    outlineListEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".outline-item");
      if (!btn) return;
      jumpToLine(Number(btn.dataset.line), { headingIndex: Number(btn.dataset.hi) });
    });
    outlineListEl.addEventListener("keydown", (e) => {
      const items = [...outlineListEl.querySelectorAll(".outline-item")];
      if (!items.length) return;
      const cur = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[Math.min(items.length - 1, cur + 1)]?.focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[Math.max(0, cur - 1)]?.focus(); }
      else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
      else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
      else if (e.key === "Escape") { e.preventDefault(); setOutlineOpen(false); host.getOutlineBtn()?.focus(); }
    });
  }

  function syncOutlineBtn() {
    const btn = host.getOutlineBtn();
    if (!btn) return;
    btn.classList.toggle("on", outlineOpen);
    btn.setAttribute("aria-pressed", String(outlineOpen));
  }

  function setOutlineOpen(next) {
    outlineOpen = !!next;
    saveOutlineOpen();
    ensureOutlineDom();
    if (outlineEl) {
      outlineEl.hidden = !outlineOpen;
      if (outlineOpen) {
        renderOutline();
        scheduleSpy();
      }
    }
    syncOutlineBtn();
  }

  function toggleOutline() {
    setOutlineOpen(!outlineOpen);
    return outlineOpen;
  }

  function renderOutline() {
    if (!outlineOpen) return;
    ensureOutlineDom();
    if (!outlineListEl) return;
    const { headings } = getStruct();
    if (outlineCountEl) outlineCountEl.textContent = headings.length ? String(headings.length) : "";
    if (!headings.length) {
      outlineListEl.innerHTML = `<div class="outline-empty">${esc(TEXT.outlineEmpty)}</div>`;
      activeHeadingIdx = -1;
      return;
    }
    const minLevel = headings.reduce((m, h) => Math.min(m, h.level), 6);
    outlineListEl.innerHTML = headings.map((h) => {
      const indent = Math.max(0, h.level - minLevel);
      const isAct = h.headingIndex === activeHeadingIdx;
      return `<button type="button" class="outline-item${isAct ? " active" : ""}" data-line="${h.line}" data-hi="${h.headingIndex}" style="--indent:${indent}"${isAct ? ' aria-current="location"' : ""}><span class="outline-text">${esc(h.text)}</span></button>`;
    }).join("");
  }

  function setActiveHeading(idx) {
    if (idx === activeHeadingIdx) return;
    if (!outlineListEl) return;
    const prev = outlineListEl.children[activeHeadingIdx];
    activeHeadingIdx = idx;
    if (prev) { prev.classList.remove("active"); prev.removeAttribute("aria-current"); }
    if (idx >= 0) {
      const next = outlineListEl.children[idx];
      if (next) {
        next.classList.add("active");
        next.setAttribute("aria-current", "location");
        next.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function computeActiveHeading() {
    const headings = structure?.headings;
    if (!headings?.length) return -1;
    const mode = host.getMode();
    const scroller = host.getScroller();
    const previewEl = host.getPreviewEl();
    const editor = host.getEditor();

    const fromPreview = () => {
      if (!previewEl) return 0;
      const hs = headingNodes();
      if (!hs.length) return 0;
      const container = mode === "split" ? previewEl : scroller;
      const topEdge = (container ? container.getBoundingClientRect().top : 0) + 56;
      return sectionAt(Math.min(hs.length, headings.length), i => hs[i].getBoundingClientRect().top <= topEdge);
    };

    const fromEditor = () => {
      if (!editor || !editor.view) return 0;
      const view = editor.view;
      const doc = view.state.doc;
      let refLine = doc.lineAt(view.state.selection.main.head).number;
      const recentlyMovedCursor = Date.now() - lastCursorTime < 400;
      if (!recentlyMovedCursor) {
        const top = (mode === "split" ? view.scrollDOM : scroller).getBoundingClientRect().top;
        const height = Math.max(0, top + 48 - view.documentTop);
        refLine = doc.lineAt(view.lineBlockAtHeight(height).from).number;
      }
      return sectionAt(headings.length, i => headings[i].line <= refLine);
    };

    if (mode === "preview") return fromPreview();
    if (mode === "split") return lastScrollSource === "preview" ? fromPreview() : fromEditor();
    return fromEditor();
  }

  function scheduleSpy() {
    if (!outlineOpen) return;
    if (spyRaf) return;
    spyRaf = requestAnimationFrame(() => {
      spyRaf = 0;
      if (!outlineOpen) return;
      setActiveHeading(computeActiveHeading());
    });
  }

  function bindScrollSpy() {
    const scroller = host.getScroller();
    const previewEl = host.getPreviewEl();
    const editorHost = document.getElementById("editor");

    scroller?.addEventListener("scroll", () => {
      lastScrollSource = host.getMode() === "preview" ? "preview" : "editor";
      scheduleSpy();
    }, { passive: true });

    previewEl?.addEventListener("scroll", () => {
      lastScrollSource = "preview";
      scheduleSpy();
    }, { passive: true });

    editorHost?.addEventListener("scroll", () => {
      lastScrollSource = "editor";
      scheduleSpy();
    }, { passive: true, capture: true });

    const onCursor = () => {
      lastScrollSource = "editor";
      lastCursorTime = Date.now();
      scheduleSpy();
    };
    editorHost?.addEventListener("keyup", onCursor, { passive: true });
    editorHost?.addEventListener("mouseup", onCursor, { passive: true });
  }

  function init() {
    const btn = host.getOutlineBtn();
    if (btn) {
      btn.innerHTML = icon("outline");
      btn.setAttribute("aria-label", TEXT.outlineToggleAria);
      btn.addEventListener("click", () => toggleOutline());
    }
    ensureOutlineDom();
    syncOutlineBtn();
    bindScrollSpy();
    new MutationObserver(() => {
      previewHeadings = null;
      scheduleSpy();
    }).observe(host.getPreviewEl(), { childList: true });
  }

  return {
    init,
    resolvePalette,
    extraCommands,
    toggleOutline,
    setOutlineOpen,
    isOutlineOpen: () => outlineOpen,
    getActiveHeadingIndex: () => activeHeadingIdx,
    getRecentIds: () => [...recentIds],
    jumpToLine,
    tags: () => tags ??= host.vaultTags(),
    notebooks: () => notebooks ??= host.notebookTree(),
    matchNotes(query, match) {
      notes ??= host.notes().filter(n => !n.trashed).sort((a, b) => b.modified - a.modified);
      const out = [];
      for (const note of notes) {
        if (!query && recentIds.slice(0, 4).includes(note.id)) continue;
        if (match(note.title, query).ok) out.push(note);
        if (out.length === (query ? 25 : 12)) break;
      }
      return out;
    },
    addHints(foot) {
      const hint = document.createElement("span");
      hint.className = "p-foot-prefixes";
      hint.textContent = TEXT.prefixBarHint;
      foot.prepend(hint);
    },
    onOpen() {
      revertThemePreview();
      updatePrefixBadge({ kind: null });
      notes = tags = notebooks = null;

    },
    onHighlight(item) {
      if (item && item.themeId != null) previewThemeLive(item.themeId);
      else revertThemePreview();
    },
    onClose() {
      revertThemePreview();

      updatePrefixBadge({ kind: null });
    },
    onNoteOpened(id) {
      recordRecent(id);
      activeHeadingIdx = -1;
      if (outlineOpen) {
        renderOutline();
        scheduleSpy();
      }
    },
    onDocChanged() {
      if (!outlineOpen) return;
      clearTimeout(docTimer);
      docTimer = setTimeout(() => {
        if (outlineOpen) {
          renderOutline();
          scheduleSpy();
        }
      }, 150);
    },
    onModeChanged() {
      if (outlineOpen) scheduleSpy();
    },
    moveSelection(index) {
      const list = document.getElementById("palette-list");
      list.querySelector('[aria-selected="true"]')?.setAttribute("aria-selected", "false");
      const row = list.querySelector(`[data-i="${index}"]`);
      row?.setAttribute("aria-selected", "true");
      row?.scrollIntoView({ block: "nearest" });
    },
  };
}

/** Selftest suite for Telescope++ & Outline; called from main.js selftest(). */
export async function telescopeSelftest(ctx) {
  const { check, sleep, telescope, openPalette, closePalette, openNote, setMode, getEditor, getSettings, P, noteId } = ctx;
  const pKey = (key, extra = {}) => document.getElementById("palette-q").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  const pType = (val) => { const el = document.getElementById("palette-q"); el.value = val; el.dispatchEvent(new Event("input", { bubbles: true })); };

  // Prepare open note with headings & todos
  await openNote(noteId);
  await sleep(100);
  const editor = getEditor();
  const sampleMd = [
    "# Intro Section",
    "Some opening paragraph.",
    "",
    "## Tasks List",
    "- [ ] Buy coffee beans",
    "- [x] Ship telescope",
    "",
    "### Deep Details",
    "```md",
    "# Not a real heading",
    "- [ ] Not a real todo",
    "```",
    "Final line.",
  ].join("\n");
  editor.setDoc(sampleMd);
  telescope.onDocChanged();
  await sleep(200);

  // 1. Parser ignores code fences
  const parsed = parseDocStructure(sampleMd);
  check("telescope parser extracts headings and ignores code fences",
    parsed.headings.length === 3 && parsed.headings[0].text === "Intro Section" && parsed.headings[2].level === 3);
  check("telescope parser extracts todos and ignores code fences",
    parsed.todos.length === 2 && !parsed.todos[0].done && parsed.todos[1].done);

  // 2. Prefix system: >, #, @, /, !, ?
  openPalette();
  await sleep(60);
  pType(">"); await sleep(40);
  check("telescope '>' prefix filters to Commands only",
    P.items.length > 0 && P.items.every((it) => it.group === "Commands") && !document.getElementById("tl-prefix-badge")?.hidden);

  pType("#"); await sleep(40);
  check("telescope '#' prefix filters to Tags only",
    P.items.length > 0 && P.items.every((it) => it.group === "Tags"));

  pType("@"); await sleep(40);
  check("telescope '@' prefix filters to Notebooks only",
    P.items.length > 0 && P.items.every((it) => it.group === "Notebooks"));

  pType("/"); await sleep(40);
  check("telescope '/' prefix lists open note headings",
    P.items.length === 3 && P.items[0].title === "Intro Section" && P.items[2].title === "Deep Details");

  // Jump to heading via Enter
  pKey("ArrowDown"); pKey("ArrowDown"); await sleep(30);
  pKey("Enter"); await sleep(120);
  const curLineAfterHeading = editor.view.state.doc.lineAt(editor.view.state.selection.main.head).number;
  check("telescope heading Enter jumps editor to heading line", curLineAfterHeading === 8);

  // Todos prefix
  openPalette(); await sleep(60);
  pType("!"); await sleep(40);
  check("telescope '!' prefix lists open note todos",
    P.items.length === 2 && P.items[0].title === "Buy coffee beans");
  pKey("Enter"); await sleep(120);
  const curLineAfterTodo = editor.view.state.doc.lineAt(editor.view.state.selection.main.head).number;
  check("telescope todo Enter jumps editor to todo line", curLineAfterTodo === 5);

  // 3. Theme live preview while arrowing & revert on Esc
  const origTheme = getSettings().theme;
  openPalette(); await sleep(60);
  pType("?"); await sleep(40);
  check("telescope '?' prefix lists themes", P.items.length >= 5 && P.items.every((it) => it.themeId != null));
  // Arrow to a different theme than origTheme
  const targetIdx = P.items.findIndex((it) => it.themeId !== origTheme);
  for (let i = 0; i < targetIdx; i++) pKey("ArrowDown");
  await sleep(50);
  const previewedPalette = document.documentElement.dataset.palette;
  check("telescope theme arrowing applies live preview", previewedPalette === P.items[targetIdx].themeId && getSettings().theme === origTheme);
  pKey("Escape"); await sleep(180);
  check("telescope Escape reverts live theme preview", document.documentElement.dataset.palette === origTheme && getSettings().theme === origTheme);

  // 4. Plugin-contributed source
  let pluginRan = false;
  const unreg = registerPaletteSource({
    id: "test-src",
    title: "Test Plugin Source",
    plugin: "TestPlug",
    prefix: "$",
    items: [{ id: "item-1", title: "Run Plugin Action", sub: "custom", run: () => { pluginRan = true; } }],
  });
  openPalette(); await sleep(60);
  pType("$"); await sleep(40);
  check("telescope plugin source works with custom prefix",
    P.items.length === 1 && P.items[0].title === "Run Plugin Action" && P.items[0].group === "Test Plugin Source");
  pKey("Enter"); await sleep(80);
  check("telescope plugin source item executes on Enter", pluginRan);
  unreg();

  // 5. Recent notes tracked
  check("telescope tracks recent notes", telescope.getRecentIds().includes(noteId));

  // 6. Outline panel toggle, heading list, click jump, scroll-spy in editor & preview
  telescope.setOutlineOpen(false);
  document.getElementById("btn-outline").click();
  await sleep(80);
  const outlineItems = [...document.querySelectorAll("#outline .outline-item")];
  check("outline button opens panel with indented headings",
    telescope.isOutlineOpen() && !document.getElementById("outline").hidden &&
    outlineItems.length === 3 && Number(outlineItems[2].style.getPropertyValue("--indent")) === 2);

  outlineItems[1].click();
  await sleep(100);
  const lineAfterOutlineClick = editor.view.state.doc.lineAt(editor.view.state.selection.main.head).number;
  check("outline click jumps to heading and marks active",
    lineAfterOutlineClick === 4 && outlineItems[1].classList.contains("active"));

  // Preview mode scroll-spy check
  setMode("preview");
  await sleep(150);
  const previewHeadings = document.querySelectorAll("#preview h1, #preview h2, #preview h3");
  check("outline works in preview mode", previewHeadings.length === 3 && !document.getElementById("outline").hidden);
  const longDoc = ["# First", "## Second", "### Third"].map(h => h + "\n\n" + "Paragraph.\n\n".repeat(90)).join("");
  editor.setDoc(longDoc);
  telescope.onDocChanged();
  setMode("preview");
  await sleep(250);
  const scroll = document.getElementById("scroller");
  document.querySelector("#preview h2").scrollIntoView();
  await sleep(150);
  check("outline follows preview scroll", telescope.getActiveHeadingIndex() === 1);
  scroll.scrollTop = 0;
  setMode("source");
  await sleep(120);
  scroll.scrollTop = scroll.scrollHeight;
  await sleep(150);
  check("outline follows editor scroll", telescope.getActiveHeadingIndex() === 2);
  scroll.scrollTop = 0;
  telescope.setOutlineOpen(false);
  closePalette({ immediate: true });
}
