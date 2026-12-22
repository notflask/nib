// Entry point of the web version: sign in (if needed), open the vault, start syncing, then load the app itself.
import { loadState, activeVaultName, openVault, startSync, session, currentVault, flushVault } from "./backend.js";
import { launchWork, watchLaunchFiles, watchUpdates, syncThemeColor, keepStorage, canInstall, install, TEXT as PT } from "./pwa.js";
import { runGate, done } from "./gate.js";
import { initMobile } from "./mobile.js";
import { listenForApp, startTabs } from "./tabs-ui.js";

document.documentElement.classList.add("web", "gating");
// Light or dark before the app has loaded, so the login page does not flash the wrong theme.
{
  let a = "auto";
  try { a = JSON.parse(localStorage.getItem("settings.v1") || "{}").appearance || "auto"; } catch { /* default */ }
  document.documentElement.dataset.theme = a === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : a;
}
initMobile();
// The desktop welcome tour is about local files and AI tools: not for the browser.
try { localStorage.setItem("onboarded.v1", "1"); } catch { /* storage blocked */ }

const state = await loadState();
if (!state.signedIn || !state.names.length) await runGate(state);
else await openVault(await activeVaultName());
if (!session.get()) await runGate(await loadState());   // the gate was dismissed without a session (cannot happen, but never start signed out)
const launch = launchWork(currentVault());
await flushVault();
let loaded = false;
watchLaunchFiles(currentVault, flushVault, () => loaded);
done();
listenForApp();
await import("../js/main.js");
loaded = true;
startTabs();
startSync();
syncThemeColor();
keepStorage();

const { toast } = await import("../js/toast.js");
if (launch.toast) toast(launch.toast);
// the app wires its buttons while it starts: give it a moment
if (launch.action) setTimeout(() => {
  if (launch.action === "new") document.getElementById("btn-new")?.click();
  else document.getElementById("filter")?.focus();
}, 900);

if ("serviceWorker" in navigator && isSecureContext) {
  navigator.serviceWorker.register("/sw.js").then((reg) => watchUpdates(reg, toast)).catch(() => {});
}
// Offer the install once, a moment after the first sign-in on this device.
if (canInstall() && !localStorage.getItem("nib.install.offered")) {
  localStorage.setItem("nib.install.offered", "1");
  setTimeout(() => toast(PT.installToast, { kind: "info", icon: "download", ms: 9000, action: { label: PT.install, run: install } }), 4000);
}
