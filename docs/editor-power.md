# Editor power

Open the command palette with Cmd-Shift-P. Cmd-K inserts a link in the editor and still opens the palette elsewhere by default. Use Ctrl in place of Cmd on other platforms. Settings → Hotkeys lists 40 editable commands, including case conversion, line operations, selection, subword movement and tables.

- Type `/` on a blank line and filter by name. Use arrows to navigate, Enter or Tab to accept and Escape to dismiss.
- Select text to show formatting controls. Option-F10 focuses the toolbar. Use Left and Right to move and Escape to return. Cmd-B, Cmd-I, Cmd-K and Cmd-' apply bold, italic, link and quote. Pasting a URL over text uses the existing Paste URL as link option.
- Type `:sm` for emoji, three backticks for languages or `> [!` for alert types. Language highlighting uses Nib's installed grammars. The [gemoji license](editor-power-gemoji-LICENSE) covers the built-in shortcode subset.
- With a code block's opening fence visible, Option-F10 inside the block focuses Copy code. Copy excludes both fences.
- Tab and Shift-Tab change list nesting with the configured indentation and renumber adjacent items from one. Enter uses the existing list continuation setting. Blank lines and continuation paragraphs separate numbering runs.
- Put the caret in a pipe table and search for “table”. Row moves and deletions preserve the header and separator. Column operations use the current cell. Formatting preserves alignment colons and escaped pipes. Padding counts JavaScript string units, so wide glyphs can affect visual alignment.

The app selftest covers the text transforms and mounts a separate CodeMirror view to exercise completions, formatting, list changes, decorations and code extraction. It leaves the system clipboard untouched.
