# Markdown in Nib

The editor shows the source as written; rendering happens in the preview, on export and on shared pages.

"yes" = rendered. "text" = readable plain form, nothing lost.

| Syntax | Editor | Preview | HTML export | Share page | PDF | Slash menu |
|---|---|---|---|---|---|---|
| Callouts `> [!note]`, foldable `+`/`-` | tint | yes | yes | yes | yes (always open) | yes |
| `==highlight==` | marked | yes | yes | yes | yes | yes |
| `<details><summary>` | source | yes | yes | yes | yes (open) | yes |
| Definition list | source | yes | yes | yes | yes | yes |
| Footnotes, `^[inline]` | source | yes | yes | yes (no jump links) | yes | yes |
| `[toc]` | source | yes, clickable | yes, links | list without links | yes | yes |
| `<mark> <kbd> <sub> <sup>`, `^sup^`, `~sub~` | source | yes | yes | yes | yes | kbd |
| Table with caption `: text` after a blank line | source | yes, sortable, copy | yes | yes | yes | yes |
| Tasks, `@YYYY-MM-DD` due dates | source | tick and change date | static | static | static | yes |
| Emoji `:name:` | source, completion | yes | yes | yes | text | no |
| Maths, `nib-table` | source | yes | maths as text, table yes | yes | yes | yes |

Raw HTML other than the tags above is shown as text. Only the preview of the edited note writes to it: one box or date per click, as one undo step. The second pane, shared pages and exports never write.
