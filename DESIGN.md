# Design system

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
Keys: ⌘K palette · ⌘N new · ⌘S save · ⌘F filter · ⌘1 write · ⌘2 source · ⌘\ sidebar · ⌘[ ⌘] history · ⌘⇧⌫ trash · ⌘B ⌘I bold, italic · ⌘click opens a link. Autosave 0.7 s after typing. `[[` completes note titles. Renaming rewrites `[[links]]` everywhere. Trash lives in `<vault>/.trash`. Outside changes appear within 1.5 s; the note you are editing is never overwritten.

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
Narrow nav (200 px, 22 px icons). Themes: `Shu` (default, light/dark) plus dark palettes Vague, Gruvbox, Solarized Osaka, Kanagawa, Monochrome, defined in `web/js/themes.js` from ~15 base colours; the rest is derived and written as custom properties on `<html>`. Fonts: every target (Interface, Editor, Code, Preview + headings) has a family dropdown (bundled / sans / serif / mono / any installed name), editor and preview also size, weight, line height; code has weight and ligatures. Segmented pickers: selected = solid accent fill.
