// Stand-in for @tauri-apps/api/window: there is no native window in the browser, so most calls do nothing.
import { listen } from "./tauri-event.js";
const win = {
  label: "main",
  setTitle: (t) => { document.title = t ? `${t} — Nib` : "Nib"; return Promise.resolve(); },
  setTheme: () => Promise.resolve(),
  listen,
  onCloseRequested: () => Promise.resolve(() => {}),
  isMaximized: () => Promise.resolve(false),
  minimize: () => Promise.resolve(), toggleMaximize: () => Promise.resolve(), close: () => Promise.resolve(),
  onResized: () => Promise.resolve(() => {}),
};
export const getCurrentWindow = () => win;
export const getCurrent = getCurrentWindow;
