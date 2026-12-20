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
  banner: "Nib {v} is available. Open Settings → About to install it.",
});
const T = TEXT;
let found = null;

/** Returns the pending update (or null). Network failures reject. */
export async function findUpdate() {
  found = await check();
  return found;
}

export async function silentCheck(notify) {
  try {
    const u = await findUpdate();
    if (u) notify(t("updater-ui.banner", { v: u.version }));
  } catch { /* offline or no feed: stay quiet */ }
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
        let total = 0, got = 0;
        try {
          await found.downloadAndInstall((ev) => {
            if (ev.event === "Started") total = ev.data.contentLength || 0;
            else if (ev.event === "Progress") {
              got += ev.data.chunkLength;
              status.textContent = t("updater-ui.downloading", { pct: total ? Math.round((got / total) * 100) + " %" : "" });
            } else if (ev.event === "Finished") status.textContent = T.installing;
          });
          await relaunch();
        } catch (e) {
          status.textContent = t("updater-ui.failed", { e: String(e?.message || e) });
          i.disabled = false;
        }
      };
    }
  }
  if (found) status.textContent = t("updater-ui.available", { v: found.version });
  buttons();
}
