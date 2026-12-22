// The .vimrc field in the settings: highlighting, the error lines marked, and what is wrong with them.
import { EditorState, RangeSetBuilder } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, drawSelection, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { codeStyle } from "../editor.js";
import { checkVimrc, errorText } from "./index.js";
import { TEXT } from "./text.js";

const vimrc = StreamLanguage.define({
  name: "vimrc",
  token(stream) {
    if (stream.sol() && stream.match(/^\s*".*/)) return "comment";
    if (stream.eatSpace()) return null;
    if (stream.match(/^(let|set|se|[nvxio]?(nore)?map|[nvxio]?unm(ap)?)\b/)) return "keyword";
    if (stream.match(/^<[\w-]+>/)) return "atom";
    if (stream.match(/^"(?:[^"\\]|\\.)*"|^'[^']*'/)) return "string";
    if (stream.match(/^\d+/)) return "number";
    if (stream.match(/^[=:]/)) return "operator";
    if (stream.match(/^[\w.]+/)) return null;
    stream.next();
    return null;
  },
});

const bad = Decoration.line({ class: "cm-rc-bad" });
const marks = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) { if (u.docChanged) this.decorations = this.build(u.view); }
  build(view) {
    const out = new RangeSetBuilder();
    for (const e of checkVimrc(view.state.doc.toString()).errors) if (e.line <= view.state.doc.lines) out.add(view.state.doc.line(e.line).from, view.state.doc.line(e.line).from, bad);
    return out.finish();
  }
}, { decorations: (v) => v.decorations });

export function mountVimrc(parent, { value = "", onChange }) {
  const field = Object.assign(document.createElement("div"), { className: "rc-field" });
  const errors = Object.assign(document.createElement("ul"), { className: "rc-errors" });
  errors.setAttribute("aria-live", "polite");
  parent.replaceChildren(field, errors);
  const report = (text) => {
    const found = checkVimrc(text).errors;
    errors.replaceChildren(...found.slice(0, 8).map((e) => Object.assign(document.createElement("li"), { textContent: errorText(e) })));
  };
  let timer = 0;
  const view = new EditorView({
    parent: field,
    state: EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(), history(), drawSelection(), vimrc, syntaxHighlighting(codeStyle), marks,
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        placeholder(TEXT.rcPlaceholder),
        EditorView.contentAttributes.of({ spellcheck: "false", autocapitalize: "off", autocorrect: "off", "aria-label": TEXT.rcLabel }),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          clearTimeout(timer);
          timer = setTimeout(() => { const text = view.state.doc.toString(); report(text); onChange(text); }, 500);
        }),
        // leaving the field applies what was typed at once
        EditorView.domEventHandlers({ blur: () => { if (!timer) return; clearTimeout(timer); timer = 0; onChange(view.state.doc.toString()); } }),
      ],
    }),
  });
  report(value);
  return view;
}
