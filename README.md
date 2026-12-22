# Nib

Local-first Markdown notes and an MCP server for AI agents. Your vault is a folder of plain `.md` files. Tauri 2 (Rust) + plain JavaScript + CodeMirror 6. macOS first.

- Build the frontend: `node build.mjs`
- Run a debug build: `npx tauri build --debug --no-bundle` then `src-tauri/target/debug/notes`
- Release app: `npx tauri build`
- Tests: `cd src-tauri && cargo test`; UI self-test: `NOTES_SELFTEST=1 NOTES_VAULT=<copy of vault> src-tauri/target/debug/notes`
- Typst formulas: `web/js/typst/` (the compiler runs in a worker, a note's formulas are compiled as one batched document and split into small SVG images). Test: `node scripts/typst-test.mjs`.
- Design system: `DESIGN.md`. Plugins: `docs/plugins.md`. Agents connect through Settings → Agents (MCP).

## Web version

`node build.mjs --web` builds a browser/PWA version into `web/dist-web` (entry `web/web/main.js`). It runs the same UI as the desktop app, with the vault kept in IndexedDB and synced to Google Drive from the browser.

- Sign in with the Nib account made in the desktop app. The account carries the encrypted Google Drive connection; the browser decrypts it locally with your password (Argon2id + ChaCha20-Poly1305), then talks to Google directly.
- Layouts: wide (≥1024 px, three columns), medium (iPad portrait, sidebar drawer), narrow (phone, list and note slide over each other).
- Plugins run in sandboxed frames; their files live in IndexedDB (add the examples, choose files, or create one). Plugins that start a program need the desktop app.
- Export and Share: a note, notebook or the vault as Markdown or standalone HTML, shared through the system share sheet (zip when there are several files), or downloaded.
- PWA: installable, works offline, home-screen shortcuts (new note, search), receives shared text and links, opens `.md` files, asks before updating.
- Not in the web version: agents, history, backup folder, drafts, tray, global hotkeys.
- Deploy: serve `web/dist-web` statically with `try_files $uri /index.html` and proxy `/v1/` and `/healthz` to the Nib server (same origin, no CORS).
- Precompressed files: the build writes `.br` and `.gz` next to every text, font and WebAssembly file, which cuts the first visit to about a third and the Typst engine from 28 MB to 8 MB. nginx serves them as they are with `gzip_static on;` (and `brotli_static on;` with the ngx_brotli module); `application/wasm` must be in its `types`.
- Caching headers: files with a hash in their name (`name-AB12CD34.ext`) can be `Cache-Control: public, max-age=31536000, immutable`; everything else, `sw.js` above all, `no-cache`.
- The Typst engine and its fonts are not part of the offline install: they are downloaded on the first Typst formula or PDF export, then kept on the device across app updates.
- Tests: `node scripts/web-core-test.mjs`, `web-vault-test.mjs`, `web-sync-test.mjs`, `web-account-test.mjs`, `web-export-test.mjs`. `node scripts/web-dev-server.mjs` serves the build with a fake account and a mock Drive for local testing.
