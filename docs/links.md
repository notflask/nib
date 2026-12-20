# Links and highlights

Type `[[` and part of a title. Use ↑ and ↓ to browse, Enter to insert a wiki link, or Escape to dismiss. The picker shows up to 60 matches and renders the first 1,200 characters of the selected note, including highlighted fenced code. **Create and link** creates a missing note in the current notebook and keeps editing the source.

Click a link in preview or ⌘-click in the editor. Back and Forward remember fragments. Right-click a line number or preview heading to copy a link. Shift-F10 works at the editor caret or on a focused heading. Select multiple lines and use a number in the selection to copy a range.

- `[[Project#L12]]` selects line 12.
- `[[Project#L12-L20]]` selects lines 12 through 20.
- `[[Project#next-steps]]` scrolls to “Next steps”. Repeated headings get suffixes starting at `-1`.

Nib switches to split view when the destination pane is hidden. Links use the vault’s existing title resolution, so duplicate titles are ambiguous and `#` is reserved for fragments. Line numbers and heading slugs can change after edits.

Paste a bare HTTP(S) URL with no selection to choose a format. Escape keeps plain text. Only **With page title** requests the page. It follows up to four redirects and reads up to 256 KiB with a six-second timeout. If the lookup fails or the note changes, the pasted URL stays as entered.

Backlinks show a source excerpt. The unlinked count tracks case-insensitive title occurrences in other active notes outside wiki links and triple-backtick fences.
