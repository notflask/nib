# Import notes

Right-click a notebook and choose **Import…**, or run **Import…** from the command palette. Confirm the destination, then choose files or a folder. You can tab through the controls and press Escape to cancel the preview. The preview counts notes (including updates), unique attachments and conflicts. Review the proposed names before selecting **Import**.

## Sources

- Markdown and Apple Notes exports use UTF-8 Markdown, HTML or text. The selected folder’s contents go directly into the destination. Subfolders with notes become notebooks. Choose the whole folder to include sibling notes and images. A standalone file can include images below its own directory.
- Notion folders and ZIPs lose trailing space-separated 32-digit hexadecimal IDs. Inline Markdown links to imported files follow the new paths, including conflict suffixes. Reference definitions, complex Markdown syntax and database exports are outside the converter’s scope.
- Bear text bundles take their titles from the bundle names. Markdown hashtags populate tags when there is no existing front matter.
- HTML and Evernote ENML convert common headings, paragraphs, lists, emphasis, links, images, code and simple tables. Scripts and styles are dropped. Layout and complex tables can lose formatting. ENEX tags and timestamps go into front matter. Standard UTC timestamps also set modification time and, on macOS, creation time. Embedded resources go into `.attachments`. Nib previews supported images. Other resources are stored as binary files.
- Kindle **My Clippings.txt** groups entries by the first line (book and author). Repeat imports into the same notebook recognize a marker at the beginning of each book note and append only distinct quote text. Identical quotes at different locations collapse. Notes and highlights share the same treatment.

## Limits and recovery

Imports run locally. Files are limited to 25 MiB each, 128 MiB of source data in total, 4,096 entries and 32 path components. ZIPs are capped at 128 MiB and 200× expansion per entry. Use unencrypted stored or Deflate archives. Hidden entries are skipped. The importer rejects traversal paths and symbolic links. Split large exports into smaller folders.

New files use exclusive creation. Kindle updates check the previous contents before replacing the file. The batch is not transactional. If a write fails, inspect the destination before retrying because earlier files may already exist.
