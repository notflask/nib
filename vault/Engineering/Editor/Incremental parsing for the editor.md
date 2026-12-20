---
status: active
tags: rust, editor
pinned: true
---

## Goals

- Keystroke to pixels in under **eight milliseconds** on a ten thousand line note.
- No full re-parse. The tree is edited in place and only dirty blocks are restyled.
- Markers stay visible but quiet, so the source never lies about the document.

## Approach

Each block owns a byte range, see [[Vault indexing and backlinks]] for the index it feeds. An edit invalidates the block it touches and, if a fence or list boundary moved, its neighbours. Everything else keeps its cached layout.

```rust
fn reparse(&mut self, edit: Edit) -> Range<usize> {
    let dirty = self.tree.invalidate(edit.range);
    self.tree.patch(dirty.clone(), &self.text);
    dirty
}
```

> Make it work on the worst note you own, then make it pretty.

## Status

- [x] Block tree with stable ids
- [x] Dirty range from edits
- [x] Layout cache per block
