// Windows only: caption buttons for the frameless window (the native title bar is switched off in Rust).
import { getCurrentWindow } from "@tauri-apps/api/window";
import { windows } from "./platform.js";
import { tx } from "./i18n.js";

const GLYPH = {
  min: '<path d="M2 6h8" />',
  max: '<rect x="2.5" y="2.5" width="7" height="7" rx="1" />',
  restore: '<path d="M4 2.5h5a1 1 0 0 1 1 1V8 M2.5 4h5a1 1 0 0 1 1 1v4.5a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z" />',
  close: '<path d="M2.5 2.5l7 7 M9.5 2.5l-7 7" />',
};
const svg = (k) => `<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPH[k]}</svg>`;

export function initWindowControls() {
  if (!windows) return;
  const win = getCurrentWindow();
  const bar = document.createElement("div");
  bar.className = "win-controls";
  const mk = (cls, label, glyph, run) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "win-btn " + cls; b.innerHTML = svg(glyph);
    b.setAttribute("aria-label", label); b.title = label; b.tabIndex = -1;
    b.onclick = () => { run().catch(() => {}); };
    bar.append(b); return b;
  };
  mk("", tx("Minimize"), "min", () => win.minimize());
  const max = mk("", tx("Maximize"), "max", () => win.toggleMaximize());
  mk("close", tx("Close"), "close", () => win.close());
  document.body.append(bar);
  let last;
  const sync = async () => {
    const m = await win.isMaximized().catch(() => false);
    if (m === last) return;
    last = m;
    max.innerHTML = svg(m ? "restore" : "max");
    const l = m ? tx("Restore") : tx("Maximize");
    max.setAttribute("aria-label", l); max.title = l;
    document.documentElement.classList.toggle("win-maximized", m);
  };
  sync();
  let t = 0;
  win.onResized(() => { clearTimeout(t); t = setTimeout(sync, 80); }).catch(() => {});
}
