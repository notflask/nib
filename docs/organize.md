# Organizing notes

Drag a notebook to the upper or lower edge of a sibling to place it before or after that sibling. Drop in the middle to nest it. The notebook menu also offers **Move up** and **Move down**. Use Shift-F10 on a focused sidebar or note row to open its menu.

Choose **Open as workspace** from a notebook menu or the command palette. All Notes, Pinned, statuses, tags, Trash and list searches then use that subtree. **Exit workspace** appears above All Notes and in the palette. This is a view filter. Links, history, agents and vault operations can still reach other notes.

Nib atomically replaces `.nib/order.json` in the vault using its normal file writer. The file holds ordered notebook paths and the workspace path. Unknown paths are ignored. Unlisted siblings follow ordered ones alphabetically. Missing or invalid data defaults to alphabetical order and the full vault. Changes made through Nib follow notebook renames.

Type in Add tag to see up to six fuzzy matches with counts, plus a creation option. Arrow keys select, Enter or Tab accepts and Escape dismisses. Comma- or space-separated input still adds multiple tags with Enter.

## IDs and links

Use the context menu on a note, notebook or tag. MCP identifies notebooks by relative path and tags by name. Its numeric note ID combines the current vault generation and note index. It survives moves and renames within that generation. Reopening or switching vaults can invalidate it. **Copy note link** formats that same number as `nib://note/<id>`. This adds no protocol handler.

## Draft window

Cmd-Shift-N (Ctrl-Shift-N elsewhere) opens a title and plain Markdown field. New notebook moves to Cmd-Option-N (Ctrl-Alt-N). The draft targets the selected notebook, otherwise the current note’s folder or workspace root.

Save and close, Cmd/Ctrl-S or closing the window creates a fresh note under the vault lock and refreshes the main window. Blank drafts are ignored. Existing titles get a numeric suffix. A vault switch or write failure keeps the draft open for recovery. Copy the text before discarding it.

Drafts stay in memory until saved. Save before quitting the app. There is no crash recovery, live editing of existing notes, preview or attachment UI in this window. The destination is a path captured at launch. Moving the notebook while drafting may recreate the old path.
