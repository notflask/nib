# Search

Search runs inside the selected sidebar scope. To search and replace in all notes, see the last section.
Combine words with spaces to require every word. Double quotes keep a phrase together.
Prefix a word, phrase or filter with `-` to exclude it.

- `book:"Work Notes/Plans" tag:launch -status:Completed` includes sub-notebooks.
- `title:"weekly plan" body:review -draft` restricts individual terms to one field.
- `#launch` is shorthand for `tag:launch`. Tags match whole values.
- Status names follow the status menu. Quote multiword names such as `status:"On Hold"`.

Focus the field for filter chips. Use arrows to navigate, Tab to complete, and Escape to dismiss.
The book, tag and status values use the same fuzzy matching as the pickers.
Plain text matches case-insensitive substrings. Each term scores its best field
(title 9, tag 3, body 1). Most recently modified notes win ties.
Rows highlight the first occurrence of each term in the title and in a short
Markdown excerpt around the earliest body hit.

## Implementation and timing

Vault loading builds lowercase fields and a 1,024-bit fingerprint of adjacent body bytes
per note. Saves, path changes and external reloads replace only affected entries.
A fingerprint miss skips body scanning. Hits still require exact substring verification.
Ranges use UTF-16 offsets relative to the original title and returned excerpt.

From `src-tauri`, run `cargo test search::tests::benchmark -- --ignored --nocapture`.
Local debug median was **13.83 ms** over 21 runs for `ux` on 20,000 synthetic notes
(about 1 KB of repetitive ASCII Markdown each, 4,000 matches). This measures parsing,
lookup, ranking and excerpt generation on a warm index. It excludes loading, IPC,
the 80 ms typing debounce and rendering. More frequent terms and longer or more
diverse bodies can take longer. IPC scales with hit count. The list initially draws
50 rows and appends batches while scrolling.

## Search and replace in all notes

Cmd/Ctrl+Shift+F (or the palette) opens a panel over the note list. Selected text in the editor becomes the query.
Matches are grouped by note; clicking one opens the note with the match selected. Toggles: match case, whole word,
regular expression. Filters: notebook (with sub-notebooks) and tag. The trash is never searched.

Replace all shows what each match becomes, lets you exclude notes or single matches, asks once more, and can be
undone as a whole with "Undo replace" (until the app closes or another replace runs). Only note text is replaced;
titles are searched but not renamed, front matter is untouched. A note that changed after the search, or changed
since the replace for undo, is left alone and named in the panel.

In regular expression mode matching is per line for `^` and `$`, and the replacement accepts `$1`, `$<name>`,
`${name}`, `$&`, `$$`, `\n`, `\t`. The desktop app uses Rust's linear-time engine (no look-around or
backreferences). The web version uses the browser's engine in a worker that is stopped after 6 seconds.
