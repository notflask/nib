# Templates

Use **Choose a template** on an empty note, **Insert template** in the command palette or **⌘T** (Ctrl+T on other platforms). Search by name, category or description. Use ↑ and ↓ to preview, Enter to replace the selection or insert at the caret, and Escape to cancel. The sidebar Templates shortcut creates a new note instead.

The app bundles 25 templates in eight categories. Previews render Markdown locally, without loading images, opening links, asking questions or reading the clipboard.

## Your templates

In **Settings → Templates**, choose **New from current note** to copy the body into a new Markdown file in the vault’s top-level `Templates` notebook. Select a listed template to edit its body. The filename supplies the default name. To override it, add optional single-line front matter in the file on disk. Nib keeps these fields separate from the editable body.

```markdown
---
name: Interview
category: Research
description: Capture one conversation and the next step
---

## {{title}} · {{date:YYYY-MM-DD}} at {{time}}

Guest — {{prompt:Guest name}}

{{cursor}}

## Follow-up
- [ ]
```

Dates and times are local. `{{date}}` defaults to YYYY-MM-DD. Formats support YYYY, MM, DD, HH, mm and ss with spaces, dots, slashes or hyphens. The first cursor marker sets the caret. Repeated prompt labels share one answer. `{{clipboard}}` requests confirmation and offers manual paste if clipboard access fails. Title, clipboard and prompt text are escaped for Markdown and never evaluated or expanded again. Unknown placeholders stay literal.

## Starter notebooks

Choose **New notebook** or **New sub-notebook**, enter a name, then select a starting structure. Empty creates only the notebook. The other six choices preview sub-notebooks, note names and tags. Creation requires a new root folder. Existing names are rejected. If writing fails partway through, inspect the partially created notebook before retrying.
