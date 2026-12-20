# Menu-bar / tray popup

Replaces the native tray menu with a custom window (`tray`, `web/tray.html`, `web/js/tray.js`, `web/js/tray-view.js`, `web/css/tray.css`, `src-tauri/src/tray.rs`).

- Opens on left or right click of the tray icon, hides on blur, Esc or after an action.
- Header: logo + "Nib" + MCP status (green dot + `127.0.0.1:<port>` or grey "not running"); click opens Settings → Agents.
- Version block with a copy button (version + address + OS, never a token), rows Open Nib / New note / Settings… / Quit Nib. Arrows, Enter, Esc, Cmd/Ctrl+N , Q work.
- macOS: icon is the templated `tray-template.png`, popup opens below the icon with the Popover vibrancy material (follows the app theme). Windows: coloured `32x32.png` icon, popup opens above the icon when the taskbar is at the bottom, with a CSS shadow and glass panel (no Acrylic on this small window).
- `tray::place` is a pure function (physical pixels, clamped to the monitor work area, multi-monitor and HiDPI aware) with unit tests.
- Security: capability `tray.json` grants only event listening. `tray_status`, `tray_action`, `tray_theme` reject any window but `tray`. Note Tauri does not gate app commands by capability unless an app manifest lists them, so the popup webview technically could invoke other commands; it only renders static text.
- Dev flag `NOTES_TRAYPOPUP=1` opens the popup at the top right of the primary monitor and keeps it open on blur.
