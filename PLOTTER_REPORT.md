# Plotter implementation report

Implemented on branch `plotter`. No push. The original task file and pre-existing lockfile version edits remain outside the commits.

## Files and behavior

- `web/js/ext/plot.js` manages preview slots, visibility, delayed evaluation, overlay, command, exports and guarded note transactions. A detached slot stays available for 400 ms for preview reuse. Layer edits wait 250 ms and check the note and fence before writing.
- `web/js/ext/plot/` contains the expression AST and evaluator, block syntax and style rewriting, adaptive sampling, marching squares, SVG and Three.js renderers, layer controls, palettes, labels and strings.
- `web/js/ext-defs.js`, `web/js/icons.js`, `web/css/index.css` and `web/css/ext-plot.css` register the extension, preferences, chart glyph and theme styles. Package manifests add Three.js 0.187.0.
- `docs/plotter.md` and `vault/Plot examples.md` cover syntax and student exercises. `web/js/lang/plot-translations.json` supplies German, Ukrainian and Russian entries for the maintainer to merge.

## Verification

- `node scripts/plot-test.mjs` passed. All example note blocks, documentation blocks and task samples parsed without errors.
- `node build.mjs` passed without warnings. Minified sizes before compression were 17,354 bytes for Plotter, 2,926 bytes for its shared sampling and palette chunk, 572,209 bytes for the 3D renderer including Three.js and OrbitControls, and 268,443 bytes for the existing KaTeX chunk. The app dynamically imports Plotter for claimed fences. Only Plotter references the 3D chunk, requested for a visible 3D graph. Settings metadata, strings and CSS load with the app.
- `node scripts/i18n-extract.mjs --check` reports stale English as expected. Generating temporarily added exactly 31 ext-plot keys with no deletions. All three translation key sets matched. Restored en.js.
- Temporary jsdom checks exercised SVG creation and serialization, KaTeX, visibility edits, preview reuse and disposal. A second check used real Three.js geometry, materials and controls with a stub WebGL renderer. It checked the task scene's mesh count and finite coordinates, wireframe, reset and disposal. No desktop launch or real GPU test.

## Limits and visual checks

- Verify orbit, touch gestures, color contrast, printing, clipboard access and the native PNG save dialog in Nib. Copy SVG writes markup. Snapshots include the graph area and use source text for math labels. Scroll plots into view before printing so lazy plots have rendered.
- WebGL 2 is required for 3D. A failed initialization shows a message. Transparent intersections can show sorting artifacts. Projected labels may overlap. WebGL line width is fixed. Three.js uses a separate context per mounted 3D plot, so very long notes may hit device context limits.
- Numerical sampling can miss narrow features. Tangents use centered differences. Gridded surfaces share 120,000 vertices, defaulting to 60 by 60. Analytic solids use fixed subdivision counts. Blocks allow 100 items. Named functions support direct references in calculus commands, without general user-defined function composition.
- The insert command becomes available after lazy activation. Layer editing requires a matching fence in the active note. A concurrent change can cancel a pending edit. The preview retains the current view across layer edits and resets on source changes.
