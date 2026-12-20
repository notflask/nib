# History, backup, export and activity

Open **History** from the note menu or command palette. Select a timestamp to compare it with the current body. Green additions and rose deletions show changes since that revision. Restore saves the outgoing body first, so you can select it to undo. Metadata stays intact.

Nib saves the initial body and captures changed text after five seconds of idle time or on normal exit. The app keeps the latest 50 revisions and one per earlier UTC day for up to 365 additional days. Files live under `<config>/notes-app/revisions/<id>/`. The ID follows moves and renames inside Nib. External renames can start a separate history. History stores text only. Keep backups for images.

In **Settings → Backup**, choose a dedicated folder outside the vault. Run **Back up now** to include all existing live notes. Subsequent saves update the matching Markdown file and copy referenced Nib attachments. Deleted and renamed paths remain available. **Restore from backup folder** previews new, changed and unchanged counts. Review them before confirming. Files are replaced atomically one at a time. A failed operation may leave earlier files restored.

Use **Export** in the note or notebook menu or the command palette. Choose Markdown or HTML and a parent folder. A fresh Nib folder preserves vault-relative paths, including nested notebooks. HTML files include styles and embedded Nib images. Raw HTML is escaped and remote images are blocked. Both formats copy referenced Nib images to `.attachments`.

**Settings → Activity** shows 52 Monday-based weeks and consecutive local days with activity. Arrow keys move between weekly bars. Creation dates come from file timestamps, including trashed notes. Task counts use positive changes in the number of checked tasks per body save, recorded in hourly buckets. Earlier completions and changes made outside Nib cannot be reconstructed. A streak stays current through the day after the last activity.
