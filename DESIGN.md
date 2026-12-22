# Nib — Design system

Source of truth: `web/css/tokens.css`. Every component (`components.css`, `editor.css`) reads CSS variables only. Change a token, the whole app follows.

## World
Ink on paper, over glass. The writing surface is warm opaque paper; the sidebar is the translucent OS material (macOS vibrancy, Windows Mica). One accent: vermilion ("shu", hanko seal red) for caret, focus, links, checked tasks, pins. Never decoration.

## Tokens
- **Colour**: surfaces (`--paper --list --sidebar --raised --sunken`), ink (`--ink --ink-soft --ink-faint --ink-ghost`), lines and fills (`--hairline --hover --selected`), accent set, status 1..4, tag hues 0..4, syntax. Light and dark are two blocks of one table (`:root`, `:root[data-theme="dark"]`).
- **Type**: Geist (UI), Newsreader (notes, titles), Geist Mono (code, source mode). Scale 11 / 12 / 13 / 14 / 16 / 17 / 19 / 23 / 32.
- **Space** 4 px grid (`--s1..--s16`), **radius** (`--r-xs..--r-pill`), **metrics** (`--sidebar-w`, `--list-w`, `--toolbar-h`), **motion** (90/140/220/360 ms, exponential ease-out).
- **Depth**: two shadows only (`--shadow-key`, `--shadow-ambient`).

## Rules
1. No raw colour, size or duration inside a component rule.
2. Data carries an index (status 1..4, tag hue 0..4), never a colour.
3. Icons are authored SVG paths in `web/js/icons.js`: 24 grid, round caps, one weight.
4. Markdown markers hide while the caret is elsewhere and reappear when you enter them (live preview).
5. No tooltips, kickers or captions on tools.

## Stack
Tauri 2 (Rust backend, system webview, no Electron). Frontend is plain JavaScript (no framework, no TypeScript), bundled by esbuild. Editor: CodeMirror 6 with a custom live-preview layer (`web/js/editor.js`).

```
web/            css tokens + components, js (main, editor, icons, api), index.html
src-tauri/      vault.rs (files, front matter, links, trash, rescan), md.rs, lib.rs (commands)
vault/          sample notes
```

## Run
```
npm install
npm run dev                         # tauri dev, live rebuild of web/
npm run build                       # release app bundle
cd src-tauri && cargo test          # vault tests
```
Vault: `NOTES_VAULT=/path` or "Open vault folder…" in the palette (remembered). Dev default is `./vault`.

## Using it
A vault is a folder of `.md` files; subfolders are notebooks. Front matter keys: `status: active|hold|done|dropped`, `tags: a, b`, `pinned: true`.
Keys: ⌘K palette · ⌘N new · ⌘S save · ⌘F filter · ⌘1 write · ⌘2 source · ⌘\ sidebar · ⌘[ ⌘] history · ⌘⇧⌫ trash · ⌘B ⌘I bold, italic · ⌘click opens a link. Autosave 0.7 s after typing. ⌘⇧F searches and replaces in all notes (panel over the note list: case, whole word, regex, notebook and tag filters, per-match include/exclude, one undo for the whole replace; titles are searched, not replaced; regex replacements take `$1`, `$<name>`, `$&`, `\n`). A note that changed since the search is skipped, never overwritten. `[[` completes note titles. Renaming rewrites `[[links]]` everywhere. `[[Note#Heading]]` and `[[Note^block-id]]` (a block is named by ` ^id` at its end) jump there; `#` and `^` complete inside `[[`; `![[…]]` embeds the section in the preview; hover or long-press a link to peek. Trash lives in `<vault>/.trash`. Outside changes appear within 1.5 s; the note you are editing is never overwritten.

Start page (⌘⇧H, `web/js/home`), task view (⌘⌥T, `web/js/tasks`: every `- [ ]` of the vault) and smart folders (saved searches in `<vault>/.nib/smart.json`, synced; search also takes `modified:N`, changed in the last N days; `web/js/smart`) take the calendar's place or its sidebar.

## Settings
`web/js/settings.js` is the single place for defaults, validation, storage (in-app, no files to edit) and change events. The sheet opens with ⌘, (or the sliders button, or the palette) and applies live.
Options: theme (system/light/dark), code theme (Shu, Quiet), open notes in (Write/Source), editor font (Mono default, Serif, Sans), font size, line height, line numbers (off, absolute, relative), word wrap, Vim keys.
Vim: stock motions and operators plus `:w`, `:wq`, `:x` (save) and `:set number|nonumber|relativenumber|norelativenumber|wrap|nowrap`. A badge shows NORMAL / INSERT / VISUAL.
Code blocks: language from the fence (```rust, ```js, ```python …), grammars load on demand. A code theme is a set of `--code-*` variables in `tokens.css`: add a block with `[data-code-theme="name"]` and an entry in `CODE_THEMES`.

Dev switches (screenshots, tests): `NOTES_SET='{"vim":true}'`, `NOTES_SETTINGS=1`, `NOTES_THEME`, `NOTES_MODE`, `NOTES_SELECT`, `NOTES_NAV`, `NOTES_PALETTE`, `NOTES_PALETTE_Q`, `NOTES_SIDEBAR`, `NOTES_SELFTEST=1` (drives the real UI, reports to stderr).

## Editing model (current)

No live-preview mode. Three views per note: **Edit** (Markdown as code, coloured), **Split** (editor + rendered preview), **Preview** (rendered only). ⌘1/2/3. The editor is full width and left-aligned like a code editor; the line-number gutter sits in the flow with a hairline rule. Heading lines are warm (`--syntax-heading`), `**strong**` is tinted (`--syntax-strong`), inline code is a bordered pill, markers stay visible but dim.
Focus mode (⌘.) hides sidebar and list; only toolbar, title, tags and editor remain. Toolbar icons are 25 px (stroke 1.6); the ⋮ menu holds palette, templates, appearance, settings, trash.
Preview: `marked` (raw HTML escaped, wikilinks, tasks, tables) + the editor's `--code-*` theme for code blocks, language from the fence or guessed.

## Settings window

Two panes like Obsidian: search + categories (General, Appearance, Editor, Files, Hotkeys, About) on the left, rows on the right (name + hint, control right). Search filters across categories. Opens at the last category (`pref.cat`). Changes apply live and persist (`settings.v1`). Sliders for size, line height and autosave; switches, segmented controls; reset needs a second click. Motion: open pops from 0.97 (180 ms), close reverses (130 ms), category switch slides the right pane in; `Animations` off sets `data-motion="off"` on the root and kills all transitions. Esc closes (first clears the search), ⌘, toggles, ↑/↓ move between categories.

### Settings v2
Narrow nav (200 px, 22 px icons). Shu follows the appearance preference. The other built-in cards each select a fixed light or dark palette from `web/js/themes.js`. Tokyo Night includes both Storm and Night. Nord Light uses Snow Storm surfaces and Polar Night ink. Monokai pairs Classic with Pro Light. New variants adjust foreground colours toward black or white to meet 4.5:1 on the three opaque surfaces. Glass contrast also depends on the backdrop.

Custom themes live in `themes.custom.v1` as a JSON map keyed by generated IDs. Import and export use a single flat object with `name` (1–48 characters), `base` (`light` or `dark`) and required `#rrggbb` strings for `bg`, `bg2`, `raised`, `fg`, `accent`, `selection`, tags (`blue`, `green`, `yellow`, `purple`, `pink`) and statuses (`active`, `hold`, `done`, `dropped`). Unknown fields are rejected. The editor previews the draft on the root without changing the saved selection. See [the JSON example](docs/themes.md).

Fonts: every target (Interface, Editor, Code, Preview + headings) has a family dropdown (bundled / sans / serif / mono / any installed name), editor and preview also size, weight, line height; code has weight and ligatures. Segmented pickers: selected = solid accent fill.

## Layered glass
Three surfaces, most see-through on the left like Inkdrop: sidebar, list, editor. `applyCss` derives their alpha from one slider (`glass`, default 55): sidebar `max(14, 85 − glass)%` (≈30), list `100 − 0.85·glass` (≈53), editor `100 − 0.3·glass` (≈84). `data-glass="off"` forces 100 % and removes blur. Every floating surface (menus, dropdowns, palette, settings sheet, agent panel, tag popover, tooltips) uses the same tokens: `--raised-glass`, `--pop-blur`, hairline ring, `--shadow-key/ambient`, `pop-in` animation, `--hover` / `--accent-soft` for hover and selection, `--focus-ring` for keyboard focus.

### Panels, required for everything that floats
- **Glass, never a flat box.** Panels, dialogs, popovers, sheets, cards and toolbars: `background: var(--raised-glass)`, `backdrop-filter: var(--pop-blur)` (with the `-webkit-` twin), a hairline ring, a light top edge (`inset 0 1px 0`) and the two shadows. Never a fixed opacity: the slider sets `--a-pop` (`100 − 0.5·glass`, ≈72 at the default). Large panels keep the scrim light, so there is something to see through the glass.
- **Groups inside glass** are lighter panes (`color-mix(in srgb, var(--ink) 4%, transparent)`, hairline, radius `--r-lg`, gap `--s3`), not lines and not nested blur. Content that is a page (preview, note) lies on the glass as a sheet of `--paper-c` with a radius.
- **Every row, label, section and action has an SVG** from `web/js/icons.js` (24 grid, line style; 16 px in rows, 18 px in heads), centred on its text, `--ink-soft`; the head carries one accent badge. Counts are small pills at the end of the row, not text after a colon.
- No gradients on controls or swatches. Reference: the share dialog (`web/css/share.css`), the whiteboard, the graph.

## Sidebar
Order: All Notes, Templates (picker, makes a new note from a template), Pinned, Notebooks, Status, Tags, Trash. Notebooks and Tags headers carry an inline search and a fold chevron (fold state in localStorage). Tag dots and pills are a ring with a faint fill (`--hue`). Plugin panels sit below the nav in sandboxed frames.

### Appearance and notebooks
Settings → Appearance controls sidebar sections, counts, notebook icons, tag styling, row density and content, sorting, pin grouping and editor metadata. The preview uses the same row renderer as the list. The sort chip and settings read the same preferences. Reset appearance restores only the options defined in `web/js/appearance.js`.

The notebook tree includes empty directories. Parent counts include descendants. Search reveals matches inside folded branches. Drag a notebook or a note onto a notebook to move it. The notebook context menu also moves a notebook back to the top level. Renames and moves preserve note IDs and title-based links. Confirming deletion moves the tree to a unique slot under `.trash`, where notes can be restored individually with their original paths.

## Conflicts
A conflict is a second note: `Title (Drive conflict …).md` (sync) or `Title (conflict).md` (editor recovery). `web/js/conflicts-ui.js` shows a banner above the list and on the note, a `↑ n` chip for changes waiting to sync, and the merge view (`web/js/merge.js`): two columns, stacked on phones, word highlights, current / copy / both per difference. Sync keeps the last synced text of each note in `<vault>/.nib/merge-base/` (never uploaded) as the common ancestor. Applying writes the result to the original and moves both earlier versions to the Trash (`conflicts.rs`, `web/web/conflicts.js`).

## Tabs and side by side
`tabs-model.js` (data), `tabs.js` (strip, second pane, the `panes` interface for other modules), `tabs-actions.js`. A note is in at most one tab and only the focused one is editable: there is one editor, one save chain. The other pane is a read-only view of a second tab; clicking it swaps the editor over to that side. Every change of the shown note goes through `openNote` (main.js), which saves first and re-reads if something was typed meanwhile. With one tab the strip is hidden; windows up to 700 px get a switcher and no second pane. Tabs are remembered per vault (folder + title, ids change each run).

## Editor geometry
Side padding lives on `.cm-content`, never on `.cm-line`, so the selection layer, active-line band and line box share one left/right edge (the selftest asserts it).

## Agents (MCP)
`src-tauri/src/mcp.rs` runs a local MCP server (127.0.0.1, bearer token in `agents.json`, preferred port 47615) and a stdio mode (`notes --mcp`). Settings → Agents adds the server to Claude Code, Claude Desktop, Codex, Antigravity, Cursor, shows read-only and per-agent write switches. The sidebar footer shows connected agents; its panel lists recent actions (read / created / edited …). The install hint disappears once an agent connects.

## Plugins
Private plugins live outside the app in `<config>/notes-app/plugins/<id>/`. JS plugins run in sandboxed iframes served from the app's `plugin:` scheme (own CSP, no network, no Tauri access) and talk over `postMessage`; process plugins speak JSON-RPC over stdio. Permissions are approved per plugin and reset when `plugin.json` changes. Docs: `docs/plugins.md`, schema `docs/plugin.schema.json`, examples in `examples/plugins/`.

## Hotkeys
All app shortcuts are registered in `ACTIONS` (main.js) and editable in Settings → Hotkeys (record, conflict check, reset). Overrides are stored in localStorage (`hotkeys.v1`).

## Performance notes
Sidebar/list slide keeps the editor column at its final width while the panes animate, so CodeMirror lays out once. Selftest measures typing in a 5,000-line note and the worst frame of a sidebar toggle. Known limit: a single paragraph of thousands of consecutive lines (no blank lines) forces Lezer to re-parse it on every keystroke.

### Suggestions
An agent may propose instead of write (`suggest_edit`, or every text write when the vault is set to "Suggest only"). Proposals live in `<vault>/.nib/suggestions/` (not synced); `web/js/suggest.js` draws them over the note with a card per change and one bar, and accepting is an ordinary undoable edit. A passage that changed is shown as such and never applied elsewhere.
