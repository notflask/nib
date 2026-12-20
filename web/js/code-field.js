// A small CodeMirror editor for code-like settings (LaTeX or Typst definitions): same look and highlighting as the note editor.
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { StreamLanguage, bracketMatching, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { codeStyle } from "./editor.js";

const KEYWORDS = /^#?(let|set|show|import|include|if|else|for|while|return|context|as|in|not|and|or|break|continue)\b/;

/** Typst highlighting: comments, strings, #keywords, function calls, numbers, $math$ delimiters. */
const typst = StreamLanguage.define({
  name: "typst",
  startState: () => ({ block: 0 }),
  token(stream, st) {
    if (st.block) {
      while (!stream.eol()) {
        if (stream.match("*/")) { st.block--; break; }
        if (stream.match("/*")) st.block++; else stream.next();
      }
      return "comment";
    }
    if (stream.eatSpace()) return null;
    if (stream.match("/*")) { st.block = 1; return "comment"; }
    if (stream.match("//")) { stream.skipToEnd(); return "comment"; }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(KEYWORDS)) return "keyword";
    if (stream.match(/^#?[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*(?=[(\[])/)) return "builtin";
    if (stream.match(/^-?\d+(?:\.\d+)?(?:pt|mm|cm|in|em|fr|%|deg|rad)?/)) return "number";
    if (stream.match(/^(true|false|none|auto)\b/)) return "atom";
    if (stream.match("$")) return "atom";
    if (stream.match(/^(?:=>|==|!=|<=|>=|->|[-+*/=<>:;,.|&])/)) return "operator";
    if (stream.match(/^#[A-Za-z_][\w-]*/)) return "variableName";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "//", block: { open: "/*", close: "*/" } }, closeBrackets: { brackets: ["(", "[", "{", '"', "$"] } },
});
const latex = StreamLanguage.define(stex);

const frame = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", background: "transparent" },
  ".cm-scroller": { fontFamily: "var(--font-mono, ui-monospace, monospace)", lineHeight: "1.6", overflow: "auto !important" },
  ".cm-content": { padding: "10px 0", caretColor: "var(--accent)" },
  ".cm-gutters": { background: "transparent", color: "var(--ink-ghost, var(--ink-faint))", border: "none", paddingLeft: "6px" },
  ".cm-activeLine": { background: "color-mix(in srgb, var(--ink) 5%, transparent)" },
  ".cm-activeLineGutter": { background: "transparent", color: "var(--ink-soft)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { background: "color-mix(in srgb, var(--accent) 28%, transparent) !important" },
  ".cm-placeholder": { color: "var(--ink-faint)" },
  "&.cm-focused": { outline: "none" },
  ".cm-matchingBracket": { background: "color-mix(in srgb, var(--accent) 22%, transparent)", outline: "none" },
});

/** Mounts an editor into `parent`. Returns the EditorView; `onChange(text)` fires on every edit. */
export function mountCodeField(parent, { value = "", lang = "latex", placeholderText = "", onChange }) {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), history(), drawSelection(), bracketMatching(), closeBrackets(),
        indentUnit.of("  "), EditorState.tabSize.of(2),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        lang === "typst" ? typst : latex,
        syntaxHighlighting(codeStyle),
        placeholder(placeholderText),
        EditorView.contentAttributes.of({ spellcheck: "false", autocapitalize: "off", autocorrect: "off", "aria-label": placeholderText || "Code" }),
        EditorView.updateListener.of((u) => { if (u.docChanged) onChange?.(u.state.doc.toString()); }),
        frame,
      ],
    }),
  });
}
