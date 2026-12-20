# Open polish findings

- web/css/windows.css:11 — Medium — The 128px caption inset leaves about 220px for controls at minimum width with both columns visible. Test 900px in each interface scale on Windows and move excess buttons into More.
- web/css/components.css:607 — Low — Narrow panes hide Forward and Tags. Verify keyboard access and toolbar spacing at 900px in compact, dense and standard zoom in both themes, then expose hidden actions in More.
- web/js/editor.js:250 — Low — Cell measurement covers the primary empty selection. Extend it to secondary Vim cursors and test tabs, combined emoji and bidirectional text in WKWebView.
- web/js/editor.js:231 — Medium — Horizontal overflow and unavailable character coordinates fall back to CodeMirror scrolling. Add two-axis navigation and long-document viewport tests before overriding those cases.
- web/js/smooth-scroll.js:7 — Low — Notched wheel input stays native. Test WebView2 hardware before adding any wheel filter, including nested lists, precision touchpads and plot zoom.
- web/js/smooth-scroll.js:44 — Low — Reveal handles the nearest vertical scroller only. Test nested overflow and add ancestor reveals where an outer viewport clips the inner list.
- web/js/search-ui.js:68 — Medium — Deep result lists rebuild all loaded rows on refresh. Window the rows and preserve keyboard selection by note ID across updates.
- web/js/preview.js:62 — Medium — Replacing the complete preview on edits invalidates unchanged blocks. Profile long notes with plots and retain unchanged DOM with explicit extension cleanup.
- web/js/ext/math.js:58 — Low — Every preview pass revisits each formula sequentially. Benchmark repeated formulas and cache reusable output by engine, settings, display mode and source.
- web/js/plugins.js:96 — Low — Bridge method lookup uses property indexing. Restrict dispatch to own callable methods and add malformed-message tests alongside origin and source checks.
- docs/tray.md:10 — Medium — Review the documented tray command scope and restrict main-window commands through the Tauri app manifest or caller checks.

## Presentation and plugin polish

- Saved YAML remains a backend integration gap. Rust splits the front matter from the body in `vault.rs`. The current `NoteMeta` in `lib.rs` has no presentation field. Both files were outside the edit scope. The parser accepts full Markdown and the example repeats the defaults in a body comment for reopened notes.
- Auto-fit prioritizes keeping content on the page even below 35% for exceptionally dense slides. Lazy blocks reserve estimated space. A diagram or drawing with an unusual aspect ratio may still shift nearby text on first render. Mermaid and plot palettes can still follow the application theme on a slide with a forced theme.
- Check stage, thumbnails, PDF output (especially WebGL), drag interactions and reduced motion in the native UI. UI selftest skipped as requested. Four MCP loopback tests hit sandbox permission errors. The unrestricted rerun approval request failed.
