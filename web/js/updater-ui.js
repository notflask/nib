// In-app updates: checks the release feed, downloads the signed installer, installs it and restarts.
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { el } from "./history-ui.js";
import { i18nObject, t } from "./i18n.js";

export const TEXT = i18nObject("updater-ui", {
  title: "Updates",
  check: "Check for updates",
  checking: "Checking…",
  current: "Nib is up to date.",
  available: "Version {v} is available.",
  install: "Install and restart",
  downloading: "Downloading… {pct}",
  installing: "Installing…",
  failed: "Could not check for updates: {e}",
  hint: "Updates are signed. Nib verifies the signature before it installs anything.",
  button: "Update Nib",
  buttonTip: "Version {v} is available. Click to download, install and restart.",
});
const T = TEXT;
let found = null;

let btn = null;

/** Installs `found`, reporting progress through `say`. Restarts the app on success. */
async function install(say) {
  let total = 0, got = 0;
  await found.downloadAndInstall((ev) => {
    if (ev.event === "Started") total = ev.data.contentLength || 0;
    else if (ev.event === "Progress") {
      got += ev.data.chunkLength;
      say(t("updater-ui.downloading", { pct: total ? Math.round((got / total) * 100) + " %" : "" }));
    } else if (ev.event === "Finished") say(T.installing);
  });
  await relaunch();
}

function showButton() {
  if (!btn) return;
  btn.hidden = !found;
  if (!found) return;
  btn.textContent = T.button;
  btn.title = t("updater-ui.buttonTip", { v: found.version });
}

/** Wires the "Update Nib" button in the sidebar footer; it appears once an update was found. */
export function initUpdateButton(button) {
  btn = button;
  btn.onclick = async () => {
    if (!found || btn.disabled) return;
    btn.disabled = true;
    try { await install((m) => { btn.textContent = m; }); }
    catch (e) { btn.disabled = false; btn.textContent = T.button; btn.title = t("updater-ui.failed", { e: String(e?.message || e) }); }
  };
  showButton();
}

/** Returns the pending update (or null). Network failures reject. */
let lastCheck = 0;
export async function findUpdate() {
  found = await check();
  lastCheck = Date.now();
  showButton();
  return found;
}

export async function silentCheck() {
  try { await findUpdate(); } catch { /* offline or no feed: stay quiet */ }
}

/** A long-running window would otherwise only learn of a release at the next 6-hour tick: look again when it regains focus. */
export function checkOnFocus() {
  window.addEventListener("focus", () => { if (Date.now() - lastCheck > 30 * 60 * 1000) silentCheck(); });
}

export async function updatesPage(body) {
  const host = el(body, "section", "", "rev-settings upd-page");
  el(host, "h3", T.title);
  const status = el(host, "p", "");
  status.setAttribute("role", "status");
  el(host, "p", T.hint, "sync-fine");
  const row = el(host, "div", "", "rev-row");
  function buttons() {
    row.replaceChildren();
    const b = el(row, "button", T.check, "btn quiet");
    b.onclick = async () => {
      b.disabled = true;
      status.textContent = T.checking;
      try {
        const u = await findUpdate();
        status.textContent = u ? t("updater-ui.available", { v: u.version }) : T.current;
      } catch (e) {
        status.textContent = t("updater-ui.failed", { e: String(e?.message || e) });
      }
      buttons();
    };
    if (found) {
      const i = el(row, "button", T.install, "btn primary");
      i.onclick = async () => {
        i.disabled = true;
        try { await install((m) => { status.textContent = m; }); }
        catch (e) {
          status.textContent = t("updater-ui.failed", { e: String(e?.message || e) });
          i.disabled = false;
        }
      };
    }
  }
  if (found) status.textContent = t("updater-ui.available", { v: found.version });
  buttons();
}
