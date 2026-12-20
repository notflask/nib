# Nib

Local-first Markdown notes and an MCP server for AI agents. Your vault is a folder of plain `.md` files. Tauri 2 (Rust) + plain JavaScript + CodeMirror 6. macOS first.

- Build the frontend: `node build.mjs`
- Run a debug build: `npx tauri build --debug --no-bundle` then `src-tauri/target/debug/notes`
- Release app: `npx tauri build`
- Tests: `cd src-tauri && cargo test`; UI self-test: `NOTES_SELFTEST=1 NOTES_VAULT=<copy of vault> src-tauri/target/debug/notes`
- Design system: `DESIGN.md`. Plugins: `docs/plugins.md`. Agents connect through Settings → Agents (MCP).
