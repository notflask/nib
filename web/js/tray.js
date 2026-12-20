// Entry of the menu-bar popup window (tray.html). Talks to Rust only through tray_status / tray_action.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import * as settings from "./settings.js";
import { setLanguage } from "./i18n.js";
import { applyTheme, THEMES } from "./themes.js";
import { render, TEXT, copiedIcon, copyIcon } from "./tray-view.js";

const root = document.getElementById("tray");
const mac = /Mac/i.test(navigator.platform);
if (!mac) document.body.classList.add("tray-win");
let status = null;

const dark = matchMedia("(prefers-color-scheme: dark)");
function theme() {
  if (mac) {
    // Never call tray_theme here: on macOS Tauri's set_theme is app-wide and would flip the main window's vibrancy.
    // The popup webview follows the app appearance through prefers-color-scheme.
    document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
    return;
  }
  const cfg = settings.get();
  const themed = applyTheme(cfg.theme, document.documentElement);
  const a = themed ? THEMES[cfg.theme].base : cfg.appearance;
  document.documentElement.dataset.theme = a === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : a;
  invoke("tray_theme", { theme: a }).catch(() => {});
}

const act = (kind) => invoke("tray_action", { kind }).catch(() => {});
const rows = () => [...root.querySelectorAll(".tray-head, .tray-row")];

async function refresh() {
  theme();
  status = await invoke("tray_status").catch(() => ({ version: "", mcpRunning: false, port: null, address: null, diagnostics: "" }));
  render(root, status, mac);
  root.classList.remove("in"); void root.offsetWidth; root.classList.add("in");
  root.focus({ preventScroll: true });
}

async function copy(btn) {
  try { await navigator.clipboard.writeText(status.diagnostics); } catch { return; }
  btn.innerHTML = copiedIcon; btn.title = TEXT.copied;
  setTimeout(() => { btn.innerHTML = copyIcon; btn.title = TEXT.copy; }, 1200);
}

root.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  if (b.dataset.act === "copy") copy(b); else act(b.dataset.act);
});
root.addEventListener("keydown", (e) => {
  const r = rows(), i = r.indexOf(document.activeElement);
  if (e.key === "Escape") { e.preventDefault(); act("hide"); }
  else if (e.key === "ArrowDown") { e.preventDefault(); r[i < 0 ? 0 : (i + 1) % r.length]?.focus(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); r[i < 0 ? r.length - 1 : (i - 1 + r.length) % r.length]?.focus(); }
  else if (e.metaKey || e.ctrlKey) {
    const kind = { n: "new", ",": "settings", q: "quit" }[e.key.toLowerCase()];
    if (kind) { e.preventDefault(); act(kind); }
  }
});
window.addEventListener("keydown", (e) => { if (e.key === "Escape") act("hide"); });
document.addEventListener("contextmenu", (e) => e.preventDefault());

// The main window writes the language to the shared settings storage: follow it live.
const storedLanguage = () => { try { return JSON.parse(localStorage.getItem("settings.v1") || "{}").language || "auto"; } catch { return "auto"; } };
window.addEventListener("storage", async (e) => {
  theme();
  if (e.key && e.key !== "settings.v1") return;
  await setLanguage(storedLanguage());
  if (status) render(root, status, mac);
});
dark.addEventListener("change", theme);
listen("tray-show", async () => { await setLanguage(storedLanguage()); refresh(); });
setLanguage(storedLanguage()).then(refresh);
