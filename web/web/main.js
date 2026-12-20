// Entry point of the web version: sign in (if needed), open the vault, start syncing, then load the app itself.
import { loadState, activeVaultName, openVault, startSync, session } from "./backend.js";
import { runGate, done } from "./gate.js";
import { initMobile } from "./mobile.js";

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
done();
await import("../js/main.js");
startSync();

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => {});
