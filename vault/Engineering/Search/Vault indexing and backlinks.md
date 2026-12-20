---
status: active
tags: rust
---

Walk the folder once, hash every file, then watch for changes. Links resolve against a title index.

## Plan

1. Scan the vault and build the title index.
2. Parse links out of each note.
3. Store backlinks next to the forward links.

See also [[Incremental parsing for the editor]].

Parsing is incremental, so the index only sees *dirty* ranges: [[Incremental parsing for the editor]].
