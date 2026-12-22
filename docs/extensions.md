# Extensions

Extensions are first-party, optional modules: **Mermaid**, **Math**, **Kanban**, **Drawing**, **Presentations** and **Language check** (off until you turn it on, see [language-check.md](language-check.md)).
They are not plugins. Plugins (`docs/plugins.md`) are third-party code in a sandboxed iframe. Extensions run inside the app
behind one small internal API, so they can use heavy libraries (Mermaid is about 2.7 MB) and call the editor directly.

Turn them on and off in **Settings → Extensions** or via the palette command **Extensions…**. The state is stored in
`localStorage` under `extensions.enabled` (only what you changed; everything defaults to on).

* Off means off: the module is not imported, and it adds no commands, slash items, toolbar buttons, preview syntax or editor widgets.
* Turning one off disposes everything it registered immediately; open previews and editor widgets refresh. No reload.
* `mermaid` is `lazy`: its chunk (and the 2.7 MB library) is only fetched when a ```` ```mermaid ```` block is first seen.
  The others load at start (when enabled) but are small; their heavy parts (KaTeX, whiteboard editor, slide player) are separate chunks imported on first use.

## Defining an extension

`web/js/ext-defs.js` holds metadata only:

```js
defineExtension({
  id: "mermaid", name: "Mermaid diagrams", description: "…", icon: "flow", size: "≈ 2.7 MB when used",
  lazy: true,                 // only import when a block of `langs` is first seen
  langs: ["mermaid"],         // fenced languages it renders (so the preview waits for it)
  load: () => import("./ext/mermaid.js"),   // esbuild turns this into its own chunk
});
```

The module exports `activate(api)` and may return a dispose function (or call `api.onDispose(fn)`):

```js
export function activate(api) {
  api.registerCommand({ id: "hello", title: "Say hello", keys: "", run: () => api.toast("Hello") });
}
```

## API

| call | purpose |
| --- | --- |
| `registerBlockRenderer(lang, { preview(source, ctx), editorWidget? })` | Render ```` ```lang ```` blocks. `preview` returns an Element (or sanitised HTML string), sync or async. `ctx = { host, el, lang, index, isCurrent() }`; `index` is the n-th block of that language, pass it to `note.replaceBlock`. `editorWidget: true` also shows it below the block in the editor (`ctx.editor` is true there). |
| `registerSyntax({ level: "block"\|"inline", start, tokenizer, renderer(token, state) })` | Marked syntax (used by Math for `$…$`). `state` is a per-render scratch object. |
| `registerPreviewHook({ afterRender(host, state, { isCurrent }) })` | Runs after each preview render (Math typesets here). |
| `registerCommand({ id, title, keys?, icon?, when?, run })` | Palette command. `when()` hides it. |
| `registerToolbarButton({ id, title, icon, when?, run })` | Button in the note toolbar. |
| `registerSlash({ id, label, detail?, insert \| run(view, pos) })` | Slash-menu entry. `insert` may contain `¦` for the caret. |
| `registerNoteView({ id, title, icon, match(meta, body), mount(el, ctx), update(body), unmount() })` | Replace the editor of matching notes (Kanban). `ctx = { getBody, setBody, undo, redo, close }`. |
| `createOverlay({ title, wide, className })` | Glass window `{ el, body, actions, close }`; Esc closes; disposed with the extension. Set `beforeClose` to veto, `keepEsc` to claim Esc. |
| `note.id() / meta() / body()` | Current note. |
| `note.replaceRange(from, to, text)`, `note.setBody(text)`, `note.insertAtCursor(text)`, `note.replaceBlock(lang, index, source)` | Edit through the normal editor transaction, so autosave and undo work. `setBody` applies a minimal diff. |
| `renderMarkdown(el, md)` | App's Markdown renderer into any element (Presentations). |
| `settings.get()`, `toast(msg)`, `openSettings(cat)`, `createNote({title, body})`, `toggleNoteView(id)`, `onDispose(fn)` | Helpers. |

Every `register*` returns an unregister function. All user-visible strings live in an exported `TEXT` object per module.

## The five extensions

* **Mermaid** (`ext/mermaid.js`): themed SVG, zoom/pan/full screen. Off: a plain code block.
* **Math** (`ext/math.js`): `$inline$` and `$$block$$` with equation numbers. Off: literal text.
* **Kanban** (`ext/kanban.js`, `kanban-model.js`): notes with front matter `kanban: true` (or tag `#kanban`) open as a board.
  `## Heading` = column, `- [ ] text` = card, indented `- ` lines = description, `#tag` and `@2026-01-31` become chips, `## Doing (WIP 3)` sets a limit.
  Drag cards (or Alt+arrows), Enter edits, Space checks, Delete removes (with Undo). Every change rewrites only the touched lines
  (round-trip tested incl. CRLF and fenced code). Palette: *Toggle board view*, *New board*.
* **Drawing** (`ext/draw.js`, `draw-model.js`, `draw-editor.js`): a ```` ```nib-draw ```` block holds JSON (one element per line:
  `{id,k,p,c,w,fill?,dash?,rough?,g?,start?,end?,text?}`; kinds r e d l a p t). Validated and capped (1 MiB, 500 elements, 20,000 points,
  512-char text); text is only ever set as a text node. Slash item and palette command *Insert drawing*; *Edit drawing* opens the whiteboard
  (select/move/resize, shapes, arrows bound to shapes, pen, text, eraser, pan/zoom, colours, fill, dashes, sketch style, order, group, duplicate, align, grid snap, undo/redo, copy/paste, export SVG/PNG via the native save dialog).
* **Presentations** (`ext/present.js`): *Present note* (palette + toolbar). Slides split at `---` lines, else at H1/H2 (front matter or
  `<!-- layout: center -->` sets a layout). ←/→/Space/PageUp/PageDown, Home/End, digits + Enter, O overview, F full screen, P print/PDF, Esc.

Settings can also be `type: "input"` (a text field; `note(value)` returns a line shown below it) or `type: "list"` (removable chips). A setting marked `local: true` is kept on this device (`ext.local.v1`) and not synced.
`registerEditorExtension(cm)` adds a CodeMirror extension to every note editor; `setConfig(key, value)`, `onConfigChange(fn)` and `showEditor()` help with it.

## Tests

`selftestExtensions` (registry), `selftestBoard`, `selftestDraw`, `selftestPresent` and the UI-driven `extSelftest` (`web/js/ext-selftest.js`) run in the app selftest.

## Presentation settings

Choose defaults in **Settings → Plugins → Presentations**. Auto starts at 26 px for body text and 44 px for the title on a 1280 × 720 slide. All sizes shrink when needed. The stage, overview and print pages use the same sizing rules.

The presentation parser accepts this front matter when given complete Markdown.

```yaml
---
present:
  size: 85%
  theme: light
  layout: top
  transition: fade
  numbers: true
---
```

**Saved notes in Nib** currently pass only the body to Present note. Put this equivalent comment at the top of the editor so the settings survive reopening the file.

```markdown
<!-- present: size: 85%; theme: light; layout: top; transition: fade; numbers: true -->
# Opening

---

<!-- size: large; layout: center -->
## Discussion
```

The leading `present:` comment sets note defaults. A comment without that prefix at the beginning of a slide overrides only that slide. In a deck split by headings, put it directly above the heading. Omitted or invalid values inherit the previous level.

| Key | Choices |
| --- | --- |
| size | auto, small, medium, large, or a percentage up to 100% (minimum effective base 35%) |
| theme | auto (follow Nib), light, dark |
| layout | top, center |
| transition | none, fade, slide, zoom |
| numbers | true or false for the on-screen counter |

Use **O** for the overview and **P** to print or save a PDF. Split very dense pages with `---` to keep text readable at a distance.
