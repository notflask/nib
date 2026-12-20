# Windows port

Nib targets Windows 10/11 x64. It is built from macOS; nothing here has been run on Windows yet.

## Decisions
- **Material:** `tauri.windows.conf.json` sets a transparent window with `windowEffects: acrylic`. At startup `flags()` also calls `window_vibrancy::apply_acrylic` (tinted by the theme). If that fails (Windows 10 builds without Acrylic) the frontend gets `solidWindow` and uses the opaque theme paper colour. `prefers-reduced-transparency` / forced colors also go solid. CSS lives in `web/css/windows.css`; `<html>` gets `platform-win` from `web/js/platform.js`.
- **Window chrome:** native frame and native caption buttons are kept (`decorations: true`, no overlay title bar). This keeps Win11 snap layouts, resizing and drag working without custom hit-testing. Custom caption buttons were deliberately not built. macOS is unchanged.
- **Shortcuts:** Mod is Ctrl; the Quit item has Ctrl+Q.
- **Config dir:** `XDG_CONFIG_HOME` (tests) wins, then `%APPDATA%\notes-app`, then `~/.config/notes-app`.
- **Path safety (`src-tauri/src/paths.rs`):** reparse points (junctions, symlinks) count as links; names are rejected if reserved (CON, NUL, COM1..., LPT1..., superscripts), end in dot/space, or contain `: \ / < > " | ? *` or control chars (this also blocks alternate data streams, `\\?\` and drive-relative paths). On Windows, vault operations hold directory handles opened with `FILE_FLAG_OPEN_REPARSE_POINT` and no delete sharing, then verify via `canonicalize` that the target stays inside the vault.
- **MCP clients:** `notes --mcp` and the Claude Code / Codex / Cursor installers use `current_exe()` (the `.exe` path) and write it through JSON/TOML serializers, so backslashes are escaped correctly. `claude`/`codex` detection also finds `.cmd` shims.
- **Plugins:** served via `http://plugin.localhost` (already in the CSP).
- **Tray:** colour 32x32 icon on Windows (template icon on macOS).
- **Inline AI / secret store:** cancelled, so no credential module exists.

## Building from macOS
Installed locally for this: `rustup target add x86_64-pc-windows-msvc`, `cargo install cargo-xwin`, `brew install nsis llvm`.

```
export PATH=$HOME/.cargo/bin:/opt/homebrew/opt/llvm/bin:$PATH
cargo xwin clippy --all-targets --target x86_64-pc-windows-msvc -- -D warnings   # in src-tauri
npx tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc
```
Output: `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/Nib_<ver>_x64-setup.exe` and `.../release/notes.exe` (portable). Copies go in `dist-windows/` (gitignored). The installer is unsigned. The linker prints harmless LNK4099 PDB warnings.

## Verified / not verified
- Verified on macOS: path-name rules (unit test, pure functions), MCP config round-trip with a Windows exe path, `cargo test`, clippy for macOS and for the Windows target, Windows `cargo xwin check`, installer and exe produced, macOS selftest.
- Compiled only: all `cfg(windows)` code (handle guards, reparse checks, Acrylic, tray icon).
- Untested at runtime: everything on a real Windows machine, including Acrylic look, installer, plugin host, snap layouts, MCP install, file-locking behaviour and SmartScreen (unsigned).

## Release
`.github/workflows/release.yml` builds macOS and Windows on `v*` tags with tauri-action (draft release).
