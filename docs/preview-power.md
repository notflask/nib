# Preview Power

Rich Markdown preview enhancements implemented in [`web/js/preview-power.js`](../web/js/preview-power.js), [`web/css/preview-power.css`](../web/css/preview-power.css), and [`src-tauri/src/github_snippet.rs`](../src-tauri/src/github_snippet.rs).

## Features

- **Mermaid diagrams** (` ```mermaid `): Lazy-loaded on demand via dynamic `import("mermaid")` only when a diagram block is present. Themed through live Nib CSS variables (`--paper-c`, `--raised`, `--ink`, `--accent`, `--hairline-strong`, `--font-ui`) and automatically re-rendered on theme changes. Includes inline zoom/pan controls (`+`, `−`, `100%`, drag to pan, `Cmd/Ctrl + wheel` to zoom) and a full-screen glass lightbox viewer.
- **KaTeX math**: Inline (`$...$`) and block (`$$...$$`) math, lazy-loaded on demand via dynamic `import("katex")`. Block equations receive automatic equation numbering `(1)`, `(2)`, … unless suppressed with `$$*`, `\nonumber`, `\notag`, or overridden with `\tag{...}`.
- **Inline color swatches**: Inline code matching `#hex` (3/4/6/8 digits), `rgb()`/`rgba()`, or `hsl()`/`hsla()` displays a live color swatch beside the literal value.
- **Enhanced code blocks**: Header with language icon and label, optional `filename="..."` and `title="..."` fence metadata, line highlighting via `line=15-20` (or `{1,3-5}`), line numbers, and a hover/focus-revealed copy button.
- **GitHub line-range snippet cards**: Standalone `https://github.com/<owner>/<repo>/blob/<ref>/<path>#L10-L20` links render as a card with an explicit **Load snippet** button. Nothing is fetched automatically; clicking loads the slice via the Rust `fetch_github_snippet` command from `raw.githubusercontent.com` (no tokens, no redirects, 512 KiB cap, 10 s timeout) and highlights it with real line numbers.
- **Find in preview (`Cmd+F`)**: Floating glass search bar (`--raised-glass`, `--pop-blur`, hairline ring) when in Preview mode or when focus is inside the preview pane in Split mode. Searches and highlights across inline element boundaries and inside syntax-highlighted code blocks, with match counter and next/previous navigation (`Enter` / `Shift+Enter`, `Escape` to close).
- **Zoomable image viewer**: Clicking (or pressing `Enter`/`Space` on) any preview image opens a zoomable, pannable glass lightbox modal.
- **Markdown extras & sanitization**: `<mark>` highlights, hidden HTML comments (`<!-- ... -->`), GFM footnotes (`[^id]` + `[^id]: ...` with jump/return links), subscript (`~text~`), superscript (`^text^`), and task lists. All raw HTML outside bare `<mark>`/`<sub>`/`<sup>` is escaped, Mermaid uses `securityLevel: "strict"` plus SVG DOM sanitization, and KaTeX uses `trust: false`.

## Architecture & Minimal Hooks

- `web/js/preview-power.js` — marked renderer/extensions, lazy Mermaid/KaTeX loaders, pan/zoom/lightbox, find-in-preview, exported `TEXT` i18n dictionary, and `selftestPreviewPower`.
- `web/css/preview-power.css` — styling using Nib design tokens and KaTeX stylesheet.
- `src-tauri/src/github_snippet.rs` — URL parser, line slicer, safe HTTP fetcher, and Rust unit tests.
- Hook-ins: `web/js/preview.js`, `web/js/main.js`, `web/js/api.js`, `web/css/index.css`, `src-tauri/src/lib.rs`.
