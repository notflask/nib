# Nib keyboard guide

Change app shortcuts in **Settings → Hotkeys**. Click a shortcut, press a combination, or press Esc to cancel. Conflicts are shown in the same row.

| macOS default | Action |
| --- | --- |
| ⌘F / ⌘⇧F | Search the current list / search and replace in all notes |
| ⌘K or ⌘P / ⌘⇧O | Command palette / quick note switcher |
| ⌘N / ⌘⇧N | New note / new notebook |
| ⌘S / ⌘T | Save now / insert template |
| ⌘⇧Enter / Esc | Toggle focus mode / leave it |
| ⌘\ / ⌘⇧L | Toggle sidebar / note list |
| ⌘1 / ⌘2 / ⌘3 | Edit / split / preview |
| ⌘⇧X / ⌘⇧P | Check or uncheck the task on the current line / pin or unpin |
| ⌘⇧M / ⌘⇧S | Move to notebook / set status |
| ⌘⇧A / ⌘⇧T | Add tag / search tags |
| ⌘⌥↓ / ⌘⌥↑ | Next / previous note |
| ⌘⌃L / ⌘⌃B / ⌘Enter | Focus list / sidebar / editor |
| ⌘[ / ⌘] | Back / forward |
| ⌘, / ⌘⇧⌫ | Settings / move to Trash or restore |

Editor shortcuts include ⌘B for bold, ⌘I for italic and ⌘click to open a link.
On other platforms use Ctrl for ⌘ and Alt for ⌥. The list and sidebar use Ctrl+Alt+L and Ctrl+Alt+B.

With the Language check extension on: F8 / ⇧F8 next / previous issue, ⌘. suggestions for the issue at the cursor (arrows move, Esc closes), ⌥Enter accept the first suggestion. On a Mac keyboard F8 may need Fn.

## Vim navigation

Enable **Settings → Hotkeys → Vim navigation**. The badge shows the zone, mode and pending keys. Sequences expire after 900 ms. Text fields accept normal typing. Press Esc to navigate search results, then / to type again.

- **j / k** move down or up. Try **5j**. **gg / G** jump to the first or last row. **Ctrl-d / Ctrl-u** move half a page.
- **h / l** collapse or expand a notebook, then move toward the sidebar or editor. **Tab / Shift-Tab** cycle zones. **Enter / o** activate the row. **/** searches. **?** shows help.
- **n / N** create a note or notebook. **p** pins, **m** moves, **s** sets status, **t** adds a tag and **r** renames.
- **dd / x** ask to move the note to Trash. Confirm with Enter or cancel with Esc. **u** restores the last trashed note.
- In Settings, **gt / gT** change categories. Tab between categories and rows. **h / l** adjust sliders and segments. **Space / Enter** toggle switches. **/** searches settings.
- **Ctrl-w h/k** move left and **Ctrl-w j/l** move right, including from the editor. Use **Ctrl-[** or press **Esc twice** in editor normal mode to return to the list. Enable **Editor → Vim keys** separately for CodeMirror motions, operators and commands such as `:w`.

## Agent suggestions

`Mod+Alt+J` next suggestion, `Mod+Alt+Y` accept, `Mod+Alt+Backspace` reject, `Esc` close the card. Accept and reject act on the selected suggestion (the first press selects one). `Mod+Z` takes an acceptance back and the suggestion returns; a rejection cannot be undone.
