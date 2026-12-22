# Annotations

Highlights and comments on passages of a note. A first-party extension (Settings → Extensions), on the desktop and in the web app.

## What you can do

- Select text, pick a colour or the comment button in the bubble. Keys: `Mod+Alt+J` highlights, `Mod+Alt+M` comments. Also in the command palette and the slash menu.
- Wide windows show comment cards in the margin beside their line. Narrow windows open a popover, phones a bottom sheet.
- The toolbar button lists every annotation of the note, with filters (open, resolved, colour), next and previous.
- Reply, edit, resolve, delete. Each can be undone.
- The second pane of a split view shows the annotations of its note; editing them needs that pane focused.

Highlights made here are not the Markdown `==highlight==`. Those are part of the note's text. Annotations are underlined and are not in the text at all.

## Where they are stored

One JSON file per annotation: `<vault>/.nib/annotations/<id>.json`. The note's `.md` file is never changed.

### Why beside the note and not inside it

| | Markers in the note | Files beside the note (chosen) |
|---|---|---|
| Note in other editors | full of markers | unchanged |
| Share, export, copy, agents reading the note | must strip markers everywhere | clean by construction |
| A broken or hand-edited marker | can lose a comment or damage the text | cannot happen |
| Two devices commenting at once | a text conflict in the note | two files, or one merged record |
| Editing the text | markers move with it | the passage has to be found again |

The last row is the price. It is paid with an anchor made of the passage and its surroundings.

### A record

```json
{
  "v": 1,
  "id": "a3f9c2e81b7d",
  "note": "Biology/Cells.md",
  "quote": "powerhouse of the cell",
  "prefix": "chondrion is often called the ",
  "suffix": ". It produces most of the chem",
  "pos": 47,
  "orig": "powerhouse of the cell",
  "color": 2,
  "comment": "Is this the best metaphor?",
  "author": "",
  "agent": false,
  "created": 1798000000000,
  "edited": 1798000000000,
  "noteAt": 1798000000000,
  "anchorAt": 1798000000000,
  "resolved": false,
  "deleted": false,
  "replies": []
}
```

An empty `author` is you; an agent's record has its name and `"agent": true`.

## Finding the passage again

While you type, the editor moves the range with the text, and undo brings it back. When the text changes from outside (sync, another program), Nib looks for:

1. the quote, preferring the occurrence whose surroundings match (a short quote needs them to);
2. the quote as first written (`orig`);
3. a close match between the old surroundings, or for long quotes between its first and last words.

If none of these is convincing, the annotation is **detached**. It stays in the list with its quote, and you can attach it to a new selection or delete it. It never disappears on its own.

## Rename, Trash, history

- Renaming or moving a note in Nib moves its annotations along.
- A note renamed by another program: after five minutes its annotations are picked up by the note that contains their passages. Until then the list shows them under the old name.
- Trashing a note keeps the records; restoring brings them back.
- Restoring an old version of the text may detach some; they are not lost.
- Turning the extension off hides everything and leaves the files alone.

## Sync

Records sync like notes (Nib account and Google Drive). If two devices changed the same record, the parts are merged instead of making a conflict copy: each group (text of the comment, place, resolved, deleted) takes its newest change, and replies are joined. Deleting keeps a marker in the file, so an older copy cannot bring the annotation back. The Rust and JavaScript merge rules are tested against the same cases in `scripts/fixtures/annot-merge.json`.

## Export and sharing

Shared pages, Markdown export and presentations never contain annotations. Two exports can, and only when asked:

- PDF: two boxes, off by default, to underline the passages and to print comments as footnotes.
- "Export note with annotations (HTML)" in the command palette.

## Agents

See [agent-skills.md](agent-skills.md#annotations).

## Limits

- Highlights in the preview need the CSS Custom Highlight API (Safari 17.2 or newer). Older browsers show them in the editor only.
- A passage that occurs twice with identical surroundings can be re-anchored to the wrong one after an outside edit.
- Comments are plain text.
