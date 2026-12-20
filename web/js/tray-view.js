// Menu-bar popup view: pure rendering from a status object, so it can be selftested with a mock.
import logo from "../../design/icon/nib-fuller.svg";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("tray-view", {
  app: "Nib",
  running: "Running",
  stopped: "Stopped",
  versionLabel: "Nib",
  mcpLabel: "MCP server",
  on: "on",
  off: "off",
  copy: "Copy diagnostics",
  copied: "Copied",
  agents: "Open Agents settings",
  open: "Open Nib",
  newNote: "New note",
  settings: "Settings…",
  quit: "Quit Nib",
});

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ICON = {
  chevron: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>',
  copy: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.8"/><path d="M10.5 3.6V3.3A1.3 1.3 0 0 0 9.2 2H4.3A1.3 1.3 0 0 0 3 3.3v6.4A1.3 1.3 0 0 0 4.3 11h.4"/></svg>',
  check: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>',
};

/** Shortcut labels per platform. */
export const keys = (mac) => (mac
  ? { new: "⌘N", settings: "⌘,", quit: "⌘Q" }
  : { new: "Ctrl+N", settings: "Ctrl+,", quit: "Ctrl+Q" });

/** One keycap per key, like everywhere else in the app. */
const caps = (combo, mac) => `<kbd data-keys="${combo.replace(/"/g, "")}">${(mac ? [...combo] : combo.split("+")).map((c) => `<i>${c.replace(/[<&]/g, "")}</i>`).join("")}</kbd>`;

export function render(root, s, mac = true) {
  const k = { new: caps(keys(mac).new, mac), settings: caps(keys(mac).settings, mac), quit: caps(keys(mac).quit, mac) };
  const dot = s.mcpRunning ? "on" : "off";
  const line = s.mcpRunning ? TEXT.running : TEXT.stopped;
  root.innerHTML = `
    <button class="tray-head" data-act="agents" role="menuitem" aria-label="${TEXT.agents}">
      <span class="tray-logo" aria-hidden="true">${logo}</span>
      <span class="tray-id"><b>${TEXT.app}</b><span class="tray-status"><i class="tray-dot ${dot}"></i>${line}</span></span>
      <span class="tray-chev">${ICON.chevron}</span>
    </button>
    <hr>
    <div class="tray-meta">
      <dl><dt>${TEXT.versionLabel}</dt><dd>${esc(s.version)}</dd><dt>${TEXT.mcpLabel}</dt><dd>${s.mcpRunning ? esc(s.address) : TEXT.off}</dd></dl>
      <button class="tray-copy" data-act="copy" aria-label="${TEXT.copy}" title="${TEXT.copy}">${ICON.copy}</button>
    </div>
    <hr>
    <button class="tray-row" data-act="open" role="menuitem"><span>${TEXT.open}</span></button>
    <button class="tray-row" data-act="new" role="menuitem"><span>${TEXT.newNote}</span>${k.new}</button>
    <button class="tray-row" data-act="settings" role="menuitem"><span>${TEXT.settings}</span>${k.settings}</button>
    <hr>
    <button class="tray-row" data-act="quit" role="menuitem"><span>${TEXT.quit}</span>${k.quit}</button>`;
}

export const copiedIcon = ICON.check;
export const copyIcon = ICON.copy;

/** Selftest hook: renders a mocked status into a detached node and checks every row. */
export function selftestTray(check) {
  const host = document.createElement("div");
  render(host, { version: "9.9.9", mcpRunning: true, port: 4242, address: "127.0.0.1:4242", diagnostics: "x" }, true);
  const acts = [...host.querySelectorAll("[data-act]")].map((e) => e.dataset.act);
  check("tray popup renders all rows", ["agents", "copy", "open", "new", "settings", "quit"].every((a) => acts.includes(a)));
  check("tray popup status line says running", host.querySelector(".tray-status").textContent.includes(TEXT.running) && host.querySelector(".tray-dot.on"));
  check("tray popup version block", host.querySelector("dl").textContent.includes("9.9.9") && host.querySelector("dl").textContent.includes("127.0.0.1:4242"));
  check("tray popup shows logo and shortcuts", !!host.querySelector(".tray-logo svg") && host.querySelector('[data-act="quit"] kbd').dataset.keys === "⌘Q" && host.querySelectorAll('[data-act="quit"] kbd i').length === 2);
  render(host, { version: "1", mcpRunning: false, port: null, address: null, diagnostics: "" }, false);
  check("tray popup stopped state", host.querySelector(".tray-status").textContent.includes(TEXT.stopped) && !!host.querySelector(".tray-dot.off") && host.querySelector('[data-act="new"] kbd').dataset.keys === "Ctrl+N");
}
