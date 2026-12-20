# Telescope and outline

Open the command palette with ⌘K or Ctrl+K. An empty query shows recent notes first. Type to filter across groups, or start with a prefix.

| Prefix | Results |
| --- | --- |
| `>` | Commands |
| `#` | Tags |
| `@` | Notebooks |
| `/` | Current note headings |
| `!` | Current note tasks, unfinished first |
| `?` | Themes |

Use ↑ and ↓ to select, Enter to run or jump, and Escape to dismiss. Theme selection previews immediately. Enter saves the theme and Escape restores the previous appearance.

Use the outline button in the editor header or run **Toggle outline**. The active heading follows the caret and scrolling. Tab into the list and use ↑, ↓, Home or End, then Enter to jump. The panel remembers its visibility locally.

The outline recognizes hash headings and Markdown task lists. It skips fenced code and leading YAML. Underlined headings and headings inside quotes are unsupported. Preview jumps use rendered order, so mixing unsupported headings with hash headings can offset jumps.

## Plugin sources

Plugins with the `ui` permission can register a static list and replace it when their data changes. Built-in prefixes take priority. Filtering runs locally without a plugin call per key.

```js
await ui.addPaletteSource({
  id: "places",
  title: "Places",
  prefix: "$",
  items: [{ id: "desk", title: "Desk" }],
  onSelect: id => ui.toast(id)
});
await ui.updatePaletteSource("places", [{ id: "home", title: "Home" }]);
```
