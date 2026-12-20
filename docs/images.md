# Images and file links

Paste an image file or drop files into the editor. Nib stores PNG, JPEG, GIF, WebP and UTF-8 SVG images up to 25 MiB each in the hidden vault folder `.attachments`. It inserts a relative Markdown path. Other dropped files get a filename-only relative link because the webview does not expose their absolute path. Nib does not copy those files or open local file links.

Click an image or focus it and press Enter to open the resize menu. Auto removes dimensions, Small uses 320 pixels, Half uses 50% and Full uses 100% of the available width. Both `![map](path "w:320 h:240")` and `![w:320 h:240](path)` work with imported images. Turn off **Show images in the editor** under Editor settings to keep only the Markdown in source view.

The backend checks signatures and publishes files atomically under their SHA-256 digest. Reads accept only a matching digest and supported extension inside the attachment directory. SVG bytes are rendered through an image element. Include the hidden folder in backups.

Moving a note to Trash offers to delete its unshared images permanently. Keep is the default. Nib checks other Markdown files, including those in Trash, again before deletion. Even a plain mention of the digest protects an image. Restoring a note cannot recover images you chose to delete.
