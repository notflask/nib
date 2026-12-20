# Agent activity, unread marks, agent-ready templates

**Unread marks.** Notes an agent creates or updates over MCP get an accent dot in the list; notebooks containing them show a subtle badge. Marks are stored per vault in the config dir (`unread-<vault hash>.json`) and cleared when the note is opened.

**Activity feed.** Settings -> Agents lists connected agents with last-seen time and a feed of the last 200 read/write/create/delete events (ring buffer, newest first). A note row flashes in the accent colour when an agent reads or writes it (skipped with reduced motion). Clicking an event opens the note.

**Agent-ready templates.** Inside a note in the `Templates` notebook, either form is visible to agents (`get_template`, `read_note`) and stripped when the template is used for a note or inserted:

    ```agent-instructions
    Fill the summary from the linked issues. Keep it under 5 bullets.
    ```

    <!-- agent: ask the user for the due date before filling this in -->

Unclosed blocks are left untouched. `list_templates` lists the templates.

**Skill file.** `docs/agent-skills.md` is bundled; Settings -> Agents has a "Copy agent instructions" button.

**Drag and links.** Dragging a note carries `[title](nib://note/<id>)` as text/plain and the URL as text/uri-list; dropping on the editor inserts it. Notebooks drop as `name (nb:path)`. `nib://note/<id>` is registered as a URL scheme in the macOS bundle (Info.plist) and routed to the app; on other platforms only in-app nib links work (no deep-link plugin added).
