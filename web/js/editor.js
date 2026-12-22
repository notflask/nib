import { revealRect } from "./smooth-scroll.js";
import { tx } from "./i18n.js";
import { powerComplete, powerExtensions } from "./editor-power.js";
import { extWidgets, refreshWidgets } from "./ext-editor.js";
import { multiCursors } from "./editor-cursors.js";
import { foldExtension } from "./editor-fold.js";
import { blockExtension } from "./editor-blocks.js";
import { editorMotion } from "./editor-motion.js";
import { autocompletion } from "@codemirror/autocomplete";
// Markdown editor: CodeMirror 6 with a "live preview" layer.
// Markers (## ** [[ ]] - [ ]) are hidden while the caret is elsewhere
// and reappear when you move into them, so the source never lies.
import { imageWidgets, resetImages } from "./images.js";
import { agentEdit, agentWriter } from "./agent-writer.js";
import { Compartment, EditorSelection, EditorState, Prec, StateEffect, Transaction } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, drawSelection, gutter, highlightActiveLine, keymap, placeholder, rectangularSelection } from "@codemirror/view";
import { defaultKeymap, history, historyField, historyKeymap, indentWithTab, redo, undo, isolateHistory } from "@codemirror/commands";
import { HighlightStyle, LanguageDescription, indentUnit, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage, pasteURLAsLink } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { Vim, getCM, vim } from "@replit/codemirror-vim";
import { modKey } from "./platform.js";
import { mathHighlight } from "./math-highlight.js";
import { mathSnippets } from "./math-snippets.js";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { GFM } from "@lezer/markdown";
import { highlightTree, tags as t } from "@lezer/highlight";

// ── Code highlighting: tokens map to --code-* variables, so a code theme is just a variable set ──
export const codeStyle = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.definitionKeyword, t.operatorKeyword, t.modifier, t.self], color: "var(--code-keyword)" },
  { tag: [t.string, t.regexp, t.special(t.string), t.character, t.docString], color: "var(--code-string)" },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: "var(--code-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: "var(--code-fn)" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName, t.standard(t.variableName)], color: "var(--code-type)" },
  { tag: [t.propertyName, t.attributeName, t.labelName], color: "var(--code-prop)" },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: "var(--code-op)" },
  { tag: [t.invalid], color: "var(--status-4)" },
]);

// ── Unlabelled code fences: guess the language from the content, then highlight with the same theme ──
const LANG_RULES = [
  ["json", (x) => /^\s*[\[{]/.test(x) && /"\s*:\s*|^\s*\[/.test(x) && (() => { try { JSON.parse(x); return true; } catch { return false; } })()],
  ["html", (x) => /^\s*<(!doctype|html|div|span|p|a|ul|section|head|body|script|style)\b/i.test(x)],
  ["rust", (x) => /\bfn\s+\w+\s*[(<]|\blet\s+mut\b|\bimpl\b|\buse\s+\w+::|\bpub\s+(fn|struct|enum)\b|println!\(/.test(x)],
  ["go", (x) => /^package\s+\w+|\bfunc\s+(\(\w+\s+\*?\w+\)\s*)?\w+\(|\w+\s*:=\s/m.test(x)],
  ["python", (x) => /^\s*def\s+\w+\(|^\s*(import\s+\w+|from\s+[\w.]+\s+import)|\bprint\(|^\s*class\s+\w+(\(.*\))?:\s*$|\bself\./m.test(x)],
  ["lua", (x) => /\blocal\s+\w+\s*=|\bfunction\s*[\w.:]*\(.*\)\s*$|\bvim\.\w+|\bend\s*$/m.test(x) && !/[;{]\s*$/m.test(x)],
  ["typescript", (x) => /\binterface\s+\w+|:\s*(string|number|boolean|void)\b|\btype\s+\w+\s*=|\bas\s+const\b/.test(x) && /\b(const|let|function|=>|import|export)\b/.test(x)],
  ["javascript", (x) => /\b(const|let|var)\s+\w+\s*=|=>|\bfunction\b|console\.\w+\(|\bimport\s+.*\bfrom\b|\brequire\(|module\.exports/.test(x)],
  ["sql", (x) => /\b(select\b[\s\S]*\bfrom|insert\s+into|create\s+table|update\s+\w+\s+set|delete\s+from)\b/i.test(x)],
  ["css", (x) => /(^|\})\s*[.#]?[\w-][\w\s.#>:,-]*\{[^}]*:[^}]*;?[^}]*\}/.test(x)],
  ["shell", (x) => /^\s*(\$\s|#!\/bin\/(ba|z)?sh|sudo\s|apt(-get)?\s|brew\s|npm\s|npx\s|cargo\s|git\s|cd\s|ls\b|curl\s|export\s+\w+=|echo\s|mkdir\s|chmod\s)/m.test(x)],
  ["toml", (x) => /^\s*\[[\w.-]+\]\s*$/m.test(x) && /^\s*[\w-]+\s*=\s*\S/m.test(x)],
  ["yaml", (x) => (x.match(/^\s*[\w-]+:(\s.+)?$/gm) || []).length >= 2 && !/[{};]\s*$/m.test(x)],
  ["c", (x) => /#include\s*[<"]|\bint\s+main\s*\(/.test(x)],
];

export function guessLanguage(text) {
  if (!text.trim()) return null;
  for (const [name, test] of LANG_RULES) if (test(text)) return name;
  return null;
}

/** Highlight `text` as `lang` (or a guess) into `el`, using the same --code-* theme. Resolves when done. */
export async function highlightInto(el, text, lang) {
  const name = (lang || guessLanguage(text) || "").toLowerCase();
  if (!name) return;
  const d = LanguageDescription.matchLanguageName(languages, name, true);
  if (!d) return;
  let sup = grammars.get(d.name);
  if (!sup || sup === "loading") { sup = await d.load(); grammars.set(d.name, sup); }
  const tree = sup.language.parser.parse(text);
  el.textContent = "";
  let pos = 0;
  highlightTree(tree, codeStyle, (a, b, cls) => {
    if (a > pos) el.append(text.slice(pos, a));
    const sp = document.createElement("span");
    sp.className = cls; sp.textContent = text.slice(a, b);
    el.append(sp); pos = b;
  });
  if (pos < text.length) el.append(text.slice(pos));
}

const codeRefresh = StateEffect.define();
const grammars = new Map(); // name -> LanguageSupport | "loading" | null

function autoCode() {
  return ViewPlugin.fromClass(
    class {
      constructor(view) { this.view = view; this.deco = this.build(view); }
      update(u) {
        if (u.docChanged || u.viewportChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(codeRefresh)))) this.deco = this.build(u.view);
      }
      build(view) {
        const out = [];
        const { state } = view;
        for (const { from, to } of view.visibleRanges) {
          syntaxTree(state).iterate({
            from, to,
            enter: (node) => {
              if (node.name !== "FencedCode") return;
              if (node.node.getChild("CodeInfo")) return false;
              const body = node.node.getChild("CodeText");
              if (!body) return false;
              const text = state.sliceDoc(body.from, body.to);
              if (text.length > 20000) return false;
              const name = guessLanguage(text);
              if (!name) return false;
              const g = grammars.get(name);
              if (g === undefined) {
                grammars.set(name, "loading");
                const d = LanguageDescription.matchLanguageName(languages, name, true);
                if (!d) { grammars.set(name, null); return false; }
                d.load().then((sup) => { grammars.set(name, sup); this.view.dispatch({ effects: codeRefresh.of(null) }); }).catch(() => grammars.set(name, null));
                return false;
              }
              if (!g || g === "loading") return false;
              highlightTree(g.language.parser.parse(text), codeStyle, (a, b, cls) => out.push(Decoration.mark({ class: cls }).range(body.from + a, body.from + b)));
              return false;
            },
          });
        }
        return Decoration.set(out, true);
      }
    },
    { decorations: (v) => v.deco },
  );
}

// ── Inline code as a pill, backticks stay visible but dim ──
function inlineCodePills() {
  const build = (view) => {
    const out = [];
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from, to,
        enter: (n) => {
          if (n.name !== "InlineCode") return;
          out.push(Decoration.mark({ class: "cm-icode" }).range(n.from, n.to));
        },
      });
      // wrapped list lines hang under the item text, not under the dash
      const doc = view.state.doc;
      for (let i = doc.lineAt(from).number; i <= doc.lineAt(to).number; i++) {
        const l = doc.line(i);
        const m = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/.exec(l.text);
        if (m) out.push(Decoration.line({ attributes: { style: `padding-left: ${m[0].length}ch !important; text-indent: -${m[0].length}ch` } }).range(l.from));
      }
    }
    return Decoration.set(out, true);
  };
  return ViewPlugin.fromClass(class {
    constructor(view) { this.deco = build(view); }
    update(u) { if (u.docChanged || u.viewportChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) this.deco = build(u.view); }
  }, { decorations: (v) => v.deco });
}

// ── Line numbers: absolute, or relative to the caret line (current line keeps its real number) ──
class Num extends GutterMarker {
  constructor(text, active, level = 0) { super(); this.text = text; this.active = active; this.level = level; this.elementClass = level ? "cm-g-h" + Math.min(level, 4) : ""; }
  eq(o) { return o.text === this.text && o.active === this.active && o.level === this.level; }
  toDOM() {
    const s = document.createElement("span");
    s.className = this.active ? "cm-num active" : "cm-num";
    s.textContent = this.text;
    return s;
  }
}

function numbers(kind) {
  if (kind === "off") return [];
  return gutter({
    class: "cm-numbers",
    lineMarker(view, line) {
      const l = view.state.doc.lineAt(line.from);
      const n = l.number;
      const cur = view.state.doc.lineAt(view.state.selection.main.head).number;
      const h = /^(#{1,6})\s/.exec(l.text);
      return new Num(kind === "relative" && n !== cur ? String(Math.abs(n - cur)) : String(n), n === cur, h ? h[1].length : 0);
    },
    lineMarkerChange: (u) => u.selectionSet || u.docChanged || u.viewportChanged,
    initialSpacer: () => new Num("000", false),
  });
}

// ── Source mode: plain Markdown, coloured ─────────────────
export const sourceStyle = HighlightStyle.define([
  { tag: t.heading, color: "var(--syntax-heading)", fontWeight: "600" },
  { tag: t.strong, fontWeight: "600", color: "var(--syntax-strong)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, color: "var(--accent)" },
  { tag: t.url, color: "var(--accent)" },
  { tag: t.monospace, color: "var(--syntax-code)" },
  { tag: t.quote, color: "var(--ink-soft)" },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta], color: "var(--syntax-marker)" },
]);

// Pasting a list onto an empty list item replaces its marker instead of doubling it ("- - a").
function pasteList(e, view) {
  const text = e.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n$/, "") || "";
  const { main, ranges } = view.state.selection, line = view.state.doc.lineAt(main.head);
  const bare = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?$/.exec(line.text);
  if (!bare || !main.empty || ranges.length !== 1 || main.head !== line.to || !/^(?:[-*+]|\d+[.)])\s/.test(text)) return false;
  for (let n = syntaxTree(view.state).resolve(line.from, 1); n; n = n.parent) if (n.name === "FencedCode") return false;
  e.preventDefault();
  const insert = text.split("\n").map((l) => bare[1] + l).join("\n");
  view.dispatch({ changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.length }, userEvent: "input.paste", scrollIntoView: true });
  return true;
}

const CARET_ROOM = 48;   // pixels kept free above and below the caret line while typing

// ── Public API ────────────────────────────────────────────
export function createEditor(parent, { onChange, onOpenWiki, onOpenUrl, links = autocompletion({ override: [powerComplete], icons: false, interactionDelay: 0, activateOnTypingDelay: 60 }), onVimMode, onTemplates, settings }) {
  const imageSlot = new Compartment();
  const numSlot = new Compartment();
  const wrapSlot = new Compartment();
  const vimSlot = new Compartment();
  const lineSlot = new Compartment();
  const spellSlot = new Compartment();
  const tabSlot = new Compartment();
  const pairSlot = new Compartment();
  const listSlot = new Compartment();
  const pasteSlot = new Compartment();
  const roSlot = new Compartment();
  let cfg = settings, readOnly = false;

  // Disable built-in keymap and URL paste so each can be toggled live via its own compartment.
  const mdSupport = markdown({ base: markdownLanguage, extensions: [GFM], codeLanguages: languages, addKeymap: false, pasteURLAsLink: false });
  const mdCloseBrackets = mdSupport.language.data.of({ closeBrackets: { brackets: ["(", "[", "{", "'", '"', "`", "*", "_"] } });

  const modeExt = () => [syntaxHighlighting(sourceStyle), mathHighlight(codeStyle), inlineCodePills(), EditorView.editorAttributes.of({ class: "cm-source" })];
  const codeExt = [syntaxHighlighting(codeStyle), autoCode()];
  const spellAttrs = (on) => EditorView.contentAttributes.of({ spellcheck: on ? "true" : "false", autocorrect: "off", autocapitalize: "off" });
  const tabExt = (c) => [EditorState.tabSize.of(c.tabSize), indentUnit.of(c.indentWithTabs ? "\t" : " ".repeat(c.tabSize))];
  // Typing a third backtick at the start of a line opens a complete fenced block: ```|  ⏎  ```  (Enter then drops into the empty line).
  const insideFence = (state, line) => {
    let open = false;
    for (let n = 1; n < line.number; n++) if (/^\s*(`{3,}|~{3,})/.test(state.doc.line(n).text)) open = !open;
    return open;
  };
  const fenceInput = EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== "`" || from !== to || view.state.selection.ranges.length > 1) return false;
    const { state } = view, line = state.doc.lineAt(from);
    if (state.doc.sliceString(line.from, from).trim() !== "``" || state.doc.sliceString(from, line.to).trim() !== "" || insideFence(state, line)) return false;
    const indent = /^\s*/.exec(line.text)[0];
    const head = line.from + indent.length + 3;
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: `${indent}\`\`\`\n${indent}\n${indent}\`\`\`` },
      selection: { anchor: head }, userEvent: "input.type", scrollIntoView: true,
    });
    return true;
  });
  const fenceEnter = keymap.of([{ key: "Enter", run: (view) => {
    const { state } = view, sel = state.selection.main;
    if (!sel.empty || state.selection.ranges.length > 1) return false;
    const line = state.doc.lineAt(sel.head);
    if (sel.head !== line.to || !/^\s*`{3}[\w+#.-]*$/.test(line.text) || line.number + 2 > state.doc.lines) return false;
    const mid = state.doc.line(line.number + 1), close = state.doc.line(line.number + 2);
    if (mid.text.trim() !== "" || !/^\s*`{3}\s*$/.test(close.text)) return false;
    view.dispatch({ selection: { anchor: mid.to }, scrollIntoView: true, userEvent: "select" });
    return true;
  } }]);
  // `$` pairs like a bracket: `$` gives $|$ (inline math), a second `$` inside the empty pair turns it into $$|$$ (display math),
  // a `$` typed in front of the closing one steps over it, Backspace in an empty pair removes both, Enter in $$|$$ opens a block.
  const mathSkip = (state, pos) => {
    const line = state.doc.lineAt(pos);
    if (insideFence(state, line)) return true;
    return (state.doc.sliceString(line.from, pos).match(/`/g) || []).length % 2 === 1;   // inside inline code
  };
  const mathInput = EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== "$" || view.state.selection.ranges.length > 1) return false;
    const { state } = view;
    if (mathSkip(state, from)) return false;
    const at = (i) => (i < 0 || i >= state.doc.length ? "" : state.doc.sliceString(i, i + 1));
    const prev = at(from - 1), next = at(to);
    if (from !== to) {   // a selection is wrapped
      view.dispatch({ changes: [{ from, insert: "$" }, { from: to, insert: "$" }], selection: { anchor: from + 1, head: to + 1 }, userEvent: "input.type" });
      return true;
    }
    if (prev === "\\") return false;
    if (prev === "$" && next === "$") {
      const line = state.doc.lineAt(from);
      const closing = (state.sliceDoc(line.from, from - 1).match(/\$\$/g)?.length || 0) % 2 === 1;   // an opened $$ is waiting on this line
      if (closing || /[$\p{L}\p{N}]/u.test(at(from - 2))) {   // $$|$$, or a formula that ends here ($$a$|$): step over the closing sign
        view.dispatch({ selection: { anchor: from + 1 }, userEvent: "input.type" });
        return true;
      }
      view.dispatch({ changes: { from, insert: "$$" }, selection: { anchor: from + 1 }, userEvent: "input.type" });   // $|$ -> $$|$$
      return true;
    }
    if (next === "$") {   // closing sign of the formula being typed
      view.dispatch({ selection: { anchor: from + 1 }, userEvent: "input.type" });
      return true;
    }
    if (/[\p{L}\p{N}]/u.test(prev) || (next && !/[\s)\].,;:!?}]/.test(next))) return false;   // 5$ , or in front of a word: a plain sign
    view.dispatch({ changes: { from, insert: "$$" }, selection: { anchor: from + 1 }, userEvent: "input.type" });
    return true;
  });
  const mathKeys = keymap.of([
    { key: "Backspace", run: (view) => {
      const { state } = view, sel = state.selection.main;
      if (!sel.empty || state.selection.ranges.length > 1 || sel.head < 1 || mathSkip(state, sel.head)) return false;
      const h = sel.head, s = (a, b) => state.doc.sliceString(a, b);
      if (s(h - 1, h) !== "$" || s(h, h + 1) !== "$") return false;
      view.dispatch({ changes: { from: h - 1, to: h + 1 }, selection: { anchor: h - 1 }, userEvent: "delete.backward" });
      return true;
    } },
    { key: "Enter", run: (view) => {
      const { state } = view, sel = state.selection.main;
      if (!sel.empty || state.selection.ranges.length > 1 || mathSkip(state, sel.head)) return false;
      const h = sel.head, line = state.doc.lineAt(h);
      if (state.doc.sliceString(line.from, h).trim() !== "$$" || state.doc.sliceString(h, line.to).trim() !== "$$") return false;
      const indent = /^\s*/.exec(line.text)[0];
      view.dispatch({ changes: { from: line.from, to: line.to, insert: `${indent}$$\n${indent}\n${indent}$$` }, selection: { anchor: line.from + indent.length + 3 + indent.length }, userEvent: "input", scrollIntoView: true });
      return true;
    } },
  ]);
  // A space right after an opening sign means it was not one: "* item" and "2 * 3" keep no second "*"; "$5 and" no second "$".
  const spaceInput = EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== " " || from !== to) return false;
    const { state } = view, line = state.doc.lineAt(from);
    const before = state.sliceDoc(line.from, from), after = state.sliceDoc(from, line.to);
    const m = /(?:^|\s)(\*{1,2}|_{1,2})$/.exec(before);
    const extra = m && after.startsWith(m[1]) && !after.startsWith(m[1] + m[1][0]) ? m[1].length
      : /(?:^|[^$\\])\$\d[\d.,]*$/.test(before) && /^\$(?!\$)/.test(after) ? 1 : 0;
    if (!extra || mathSkip(state, from)) return false;
    view.dispatch({ changes: { from, to: from + extra, insert: " " }, selection: { anchor: from + 1 }, userEvent: "input.type" });
    return true;
  });
  const pairExt = (on) => (on ? [Prec.high(spaceInput), Prec.high(fenceInput), Prec.high(fenceEnter), Prec.high(mathInput), Prec.highest(mathKeys), closeBrackets(), keymap.of(closeBracketsKeymap), mdCloseBrackets] : []);
  // Enter on an empty item leaves the list at once (the stock command first turns a two-item list into a loose one).
  const listExt = (on) => (on ? Prec.high(keymap.of([
    { key: "Enter", run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
    { key: "Backspace", run: deleteMarkupBackward },
  ])) : []);
  const pasteExt = (on) => (on ? pasteURLAsLink : []);
  // Read-only (web: another tab has the vault): typing, widgets and extensions change nothing; reloads still come in.
  const roExt = () => (readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorState.transactionFilter.of((tr) => (tr.docChanged && !tr.annotation(agentEdit) ? [] : tr))] : []);
  const hint = () => {
    const el = document.createElement("span");
    el.className = "cm-empty-hint";
    el.innerHTML = `${tx("Just start typing, or")} <button type="button" class="hint-btn">${tx("Choose a template")} <kbd>${modKey("T")}</kbd></button>`;
    el.querySelector("button").addEventListener("mousedown", (e) => { e.preventDefault(); });
    el.querySelector("button").onclick = () => onTemplates?.();
    return el;
  };

  const extensions = () => [
    roSlot.of(roExt()),
    history(),
    EditorState.allowMultipleSelections.of(true),
    drawSelection(),
    multiCursors,
    rectangularSelection({ eventFilter: (e) => e.altKey && e.shiftKey && e.button === 0 }),
    EditorView.scrollHandler.of((v, range, options) => {
      if (options.y !== "center" && options.y !== "nearest") return false;
      // Runs inside CodeMirror's measure phase, where reading layout (coordsAtPos) is forbidden: use the cached line blocks.
      if (v.scrollDOM.scrollWidth > v.scrollDOM.clientWidth + 1) return false;
      const blk = v.lineBlockAt(range.head);
      if (blk.height > v.defaultLineHeight * 1.6) return false;   // wrapped line: let CodeMirror place the caret row exactly
      const top = v.documentTop + blk.top;
      const room = options.y === "nearest" ? Math.max(options.yMargin, CARET_ROOM) : options.yMargin;
      return revealRect(v.contentDOM, {top: top - room, bottom: top + blk.height + room}, options.y);
    }),
    EditorView.scrollMargins.of(() => ({ top: CARET_ROOM, bottom: CARET_ROOM })),   // same room for wrapped lines
    // restart the cursor blink whenever the caret moves or text changes, so it stays solid while you type
    ViewPlugin.fromClass(class {
      constructor(v) { this.flip = false; this.v = v; }
      update(u) { if (u.selectionSet || u.docChanged) { this.flip = !this.flip; this.v.dom.dataset.kick = this.flip ? "b" : "a"; } }
    }),
    vimSlot.of(cfg.vim ? vim() : []),
    // Vim sizes blocks from a copied glyph and substitutes a space for tabs.
    // Measure the actual primary cell after Vim schedules its cursor draw.
    ViewPlugin.fromClass(class {
      constructor(view) {
        this.measure = {
          read(v) {
            const {head, empty} = v.state.selection.main;
            const rect = empty && v.coordsForChar(head);
            if (!rect || !rect.width) return null;
            return {left: (rect.left - v.scrollDOM.getBoundingClientRect().left) / v.scaleX + v.scrollDOM.scrollLeft,
              width: rect.width / v.scaleX};
          },
          write(cell, v) {
            const block = v.dom.querySelector(".cm-fat-cursor.cm-cursor-primary");
            if (!block) return;
            block.style.width = cell ? cell.width + "px" : "";
            if (cell) block.style.left = cell.left + "px";
          },
        };
        if (getCM(view)) view.requestMeasure(this.measure);
      }
      update(u) {
        if (getCM(u.view) && (u.selectionSet || u.docChanged || u.geometryChanged || u.viewportChanged || u.startState !== u.state && u.transactions.some(t => t.reconfigured)))
          u.view.requestMeasure(this.measure);
      }
    }),
    editorMotion,   // after vimSlot: it reads Vim's mode
    numSlot.of(numbers(cfg.lineNumbers)),
    imageSlot.of(cfg.inlineImages ? imageWidgets : []),
    wrapSlot.of(cfg.wordWrap ? EditorView.lineWrapping : []),
    tabSlot.of(tabExt(cfg)),
    mdSupport,
    pairSlot.of(pairExt(cfg.autoPair)),
    listSlot.of(listExt(cfg.continueLists)),
    pasteSlot.of(pasteExt(cfg.pasteUrlAsLink)),
    mathSnippets,   // before powerExtensions: its Tab comes first
    codeExt, powerExtensions, extWidgets(),
    foldExtension, blockExtension,
    placeholder(hint),
    lineSlot.of(cfg.activeLine ? highlightActiveLine() : []),
    spellSlot.of(spellAttrs(cfg.spellcheck)),
    links,
    keymap.of([
      indentWithTab,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    modeExt(),
    EditorView.updateListener.of((u) => { if (u.docChanged) onChange(u.state.doc.toString()); }),
    EditorView.domEventHandlers({
      paste: pasteList,
      mousedown(e, view) {
        // ⌘/Ctrl-click follows a link, a middle click on a wikilink too; wikilinks open in a new tab
        const middle = e.button === 1;
        if (!(e.metaKey || e.ctrlKey || middle)) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        const line = view.state.doc.lineAt(pos);
        const col = pos - line.from;
        for (const m of line.text.matchAll(/\[\[([^\]\n]+)\]\]|\[[^\]\n]*\]\(([^)\s]+)\)|https?:\/\/[^\s)>\]]+/g)) {
          if (col < m.index || col > m.index + m[0].length) continue;
          if (middle && !m[1]) return false;
          e.preventDefault();
          if (m[1]) onOpenWiki(m[1].split("|")[0].trim(), { newTab: true }); else onOpenUrl(m[2] || m[0]);
          return true;
        }
        return false;
      },
    }),
  ];

  parent.classList.toggle("numbered", cfg.lineNumbers !== "off");
    const view = new EditorView({ parent, state: EditorState.create({ doc: "", extensions: extensions() }) });

  // Vim reports its mode through the CM5-style adapter; re-attach whenever it is recreated.
  let vimCm = null;
  const attachVim = () => {
    if (!cfg.vim) { vimCm = null; onVimMode?.(null); return; }
    const cm = getCM(view);
    if (!cm || cm === vimCm) return;
    vimCm = cm;
    cm.on("vim-mode-change", (e) => onVimMode?.(e.mode));
    onVimMode?.("normal");
  };

  return {
    view,
    setDoc(text) {
      resetImages();
      vimCm = null;
      view.setState(EditorState.create({ doc: text, extensions: extensions() }));
      attachVim();
    },
    /** The state of the shown note (text, selection, undo), to put it back later with `restore`. */
    snapshot: () => view.state,
    /** Show a snapshot again with today's settings. If the text on disk differs, that becomes the text; undo keeps working. */
    restore(state, text) {
      resetImages();
      vimCm = null;
      let next = EditorState.fromJSON(state.toJSON({ history: historyField }), { extensions: extensions() }, { history: historyField });
      const change = textChange(next.doc.toString(), next.toText(text).toString());
      if (change) next = next.update({ changes: change, annotations: [Transaction.addToHistory.of(false), agentEdit.of(true)] }).state;   // from disk: also when read-only
      view.setState(next);
      attachVim();
    },
    /** Apply changed settings live: no reload, no lost caret or undo history. */
    configure(next) {
      const prev = cfg;
      cfg = next;
      parent.classList.toggle("numbered", next.lineNumbers !== "off");
      const effects = [];
      if (prev.inlineImages !== next.inlineImages) effects.push(imageSlot.reconfigure(next.inlineImages ? imageWidgets : []));
      if (prev.lineNumbers !== next.lineNumbers) effects.push(numSlot.reconfigure(numbers(next.lineNumbers)));
      if (prev.wordWrap !== next.wordWrap) effects.push(wrapSlot.reconfigure(next.wordWrap ? EditorView.lineWrapping : []));
      if (prev.vim !== next.vim) effects.push(vimSlot.reconfigure(next.vim ? vim() : []));
      if (prev.activeLine !== next.activeLine) effects.push(lineSlot.reconfigure(next.activeLine ? highlightActiveLine() : []));
      if (prev.spellcheck !== next.spellcheck) effects.push(spellSlot.reconfigure(spellAttrs(next.spellcheck)));
      if (prev.tabSize !== next.tabSize || prev.indentWithTabs !== next.indentWithTabs) effects.push(tabSlot.reconfigure(tabExt(next)));
      if (prev.autoPair !== next.autoPair) effects.push(pairSlot.reconfigure(pairExt(next.autoPair)));
      if (prev.continueLists !== next.continueLists) effects.push(listSlot.reconfigure(listExt(next.continueLists)));
      if (prev.pasteUrlAsLink !== next.pasteUrlAsLink) effects.push(pasteSlot.reconfigure(pasteExt(next.pasteUrlAsLink)));
      if (effects.length) view.dispatch({ effects });
      if (prev.vim !== next.vim) { vimCm = null; attachVim(); }
      view.requestMeasure();
    },
    /** Replace text without losing caret or undo history (external change). With the note's id, an agent's edit is played back. */
    patchDoc(text, noteId) { agentWriter.patch(view, noteId, text); },
    setReadOnly(on) { readOnly = on; view.dispatch({ effects: roSlot.reconfigure(roExt()) }); },
    /** Run a Vim ex command (tests, palette). */
    ex(cmd) { const cm = getCM(view); if (cm) Vim.handleEx(cm, cmd); },
    /** Insert text at the caret (templates). */
    insert(text, cursor = text.length) {
      const r = view.state.selection.main;
      view.dispatch({ changes: { from: r.from, to: r.to, insert: text }, selection: { anchor: r.from + cursor }, scrollIntoView: true });
      view.focus();
    },
    /** Re-scan fenced blocks for extension widgets (an extension was turned on or off). */
    refreshExt: () => refreshWidgets(view),
    /** A change made from outside the editor (a box ticked in the preview): one undo step of its own, no scrolling. */
    change(changes) { view.dispatch({ changes, annotations: isolateHistory.of("full"), userEvent: "input" }); },
    /** Edit through a normal transaction: autosave and undo apply. */
    replaceRange(from, to, text) { view.dispatch({ changes: { from, to, insert: text } }); },
    undo: () => undo(view),
    redo: () => redo(view),
    isEmpty: () => view.state.doc.length === 0,
    getDoc: () => view.state.doc.toString(),
    focus: () => view.focus(),
    focusStart() { view.focus(); view.dispatch({ selection: { anchor: 0 } }); },
  };
}

/**
 * Vim `:` commands that change the editor. Everything else in Vim is stock.
 * `api` = { get, set, save }: settings getter/setter and a save callback.
 */
export function registerVimCommands(api) {
  const bool = (name, aliases, read, write) =>
    Vim.defineOption(name, read(), "boolean", aliases, (v) => {
      if (v === undefined) return read();
      write(!!v);
    });
  bool("number", ["nu"], () => api.get().lineNumbers !== "off", (v) => {
    if (!v) api.set({ lineNumbers: "off" });
    else if (api.get().lineNumbers === "off") api.set({ lineNumbers: "absolute" });
  });
  bool("relativenumber", ["rnu"], () => api.get().lineNumbers === "relative", (v) => {
    if (v) api.set({ lineNumbers: "relative" });
    else if (api.get().lineNumbers === "relative") api.set({ lineNumbers: "absolute" });
  });
  bool("wrap", [], () => api.get().wordWrap, (v) => api.set({ wordWrap: v }));
  Vim.defineEx("write", "w", () => api.save());
  Vim.defineEx("wq", "wq", () => api.save());
  Vim.defineEx("x", "x", () => api.save());
}

/** The one change that turns `a` into `b`, or null when they are equal. */
function textChange(a, b) {
  if (a === b) return null;
  let s = 0, e = 0;
  const max = Math.min(a.length, b.length);
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

/** A read-only view for the note in the second pane: same colours and layout, no widgets and no way to change text. */
export function createPeerView(parent) {
  const view = new EditorView({ parent, state: EditorState.create({ doc: "" }) });
  return {
    view,
    set(text, cfg) {
      parent.classList.toggle("numbered", cfg.lineNumbers !== "off");
      view.setState(EditorState.create({ doc: text, extensions: [
        EditorState.readOnly.of(true), EditorView.editable.of(false),
        numbers(cfg.lineNumbers), cfg.wordWrap ? EditorView.lineWrapping : [],
        EditorState.tabSize.of(cfg.tabSize),
        markdown({ base: markdownLanguage, extensions: [GFM], codeLanguages: languages, addKeymap: false }),
        syntaxHighlighting(codeStyle), autoCode(), syntaxHighlighting(sourceStyle), mathHighlight(codeStyle), inlineCodePills(),
        EditorView.editorAttributes.of({ class: "cm-source" }),
      ] }));
    },
  };
}
