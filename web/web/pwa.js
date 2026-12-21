// What makes the web version feel like an installed app: install prompt, theme colour, persistent storage,
// launch from the home-screen shortcuts, notes shared into Nib, files opened with Nib, update prompt.
import { i18nObject } from "../js/i18n.js";

export const TEXT = i18nObject("pwa", {
  installTitle: "Install Nib",
  installIos: "Tap Share, then Add to Home Screen.",
  installToast: "Install Nib on this device",
  install: "Install",
  update: "A new version of Nib is ready",
  reload: "Reload",
  shared: "Note created from shared content",
});
const T = TEXT;

export const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
export const iosSafari = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

let deferred = null;
const listeners = new Set();
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; listeners.forEach((f) => f()); });
addEventListener("appinstalled", () => { deferred = null; listeners.forEach((f) => f()); });
export const canInstall = () => !!deferred && !standalone();
export const onInstallChange = (f) => { listeners.add(f); return () => listeners.delete(f); };
export async function install() {
  if (!deferred) return false;
  const p = deferred; deferred = null;
  p.prompt();
  const r = await p.userChoice.catch(() => ({}));
  listeners.forEach((f) => f());
  return r.outcome === "accepted";
}

/** Keeps the browser/status bar colour in step with the app theme. */
export function syncThemeColor() {
  const root = document.documentElement;
  for (const m of document.querySelectorAll('meta[name="theme-color"][media]')) m.remove();
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) { meta = document.createElement("meta"); meta.name = "theme-color"; document.head.append(meta); }
  const apply = () => { const c = getComputedStyle(document.body).backgroundColor; if (c && !/rgba\(.*, 0\)$/.test(c)) meta.content = c; };
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
  apply();
}

/** Ask the browser not to clear notes and sign-in under storage pressure (Safari and Chrome both honour this for installed apps). */
export async function keepStorage() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* not allowed: the data stays in Drive anyway */ }
}

const base = (name) => name.replace(/\.[^.]+$/, "");
const uniqueTitle = (vault, folder, title) => {
  let t = title, n = 2;
  while (vault.notes.some((x) => !x.trashed && x.folder === folder && x.title === t)) t = `${title} ${n++}`;
  return t;
};
function addNote(vault, title, body) {
  const clean = (title || "").replace(/[\\/:*?"<>|\n\r]+/g, " ").trim().slice(0, 80) || "Shared note";
  // another tab has the vault: hand the text over to it
  if (vault.elsewhere) return vault.elsewhere(clean, body);
  return vault.createWithContent("", uniqueTitle(vault, "", clean), body, null);
}

/**
 * Reads what the app was started with, before the app itself loads.
 * Returns what to do once it is ready: { action: "new" | "search" | null, toast: string | null }.
 */
export function launchWork(vault) {
  const q = new URLSearchParams(location.search);
  const out = { action: null, toast: null };
  if (q.has("share-title") || q.has("share-text") || q.has("share-url")) {
    const title = q.get("share-title") || "", text = q.get("share-text") || "", url = q.get("share-url") || "";
    const body = [text, url].filter(Boolean).join("\n\n");
    // some apps put the link in the text and nothing in the title: use the first line then
    addNote(vault, title || text.split("\n")[0] || url, body ? body + "\n" : "");
    out.toast = T.shared;
  }
  const a = q.get("action");
  if (a === "new" || a === "search") out.action = a;
  if ([...q.keys()].length) history.replaceState(null, "", location.pathname);
  return out;
}

/** Files opened with Nib (installed desktop PWA, or "Open in" on Android): each becomes a note. */
export function watchLaunchFiles(getVault, flush, loaded) {
  if (!("launchQueue" in window)) return;
  launchQueue.setConsumer(async (params) => {
    const v = getVault();
    if (!v || !params.files?.length) return;
    for (const h of params.files) {
      const f = await h.getFile();
      if (f.size > 2 * 1024 * 1024) continue;
      await addNote(v, base(f.name), await f.text());
    }
    await flush();
    if (loaded()) location.reload();
  });
}

/** A new service worker waits for the user, who decides when to restart the app. */
export function watchUpdates(reg, toast) {
  const offer = (w) => toast(T.update, { kind: "info", icon: "sparkle", ms: 600000, action: { label: T.reload, run: () => { w.postMessage("skip-waiting"); } } });
  const check = (r) => { if (r.waiting && navigator.serviceWorker.controller) offer(r.waiting); };
  check(reg);
  reg.addEventListener("updatefound", () => {
    const w = reg.installing;
    w?.addEventListener("statechange", () => { if (w.state === "installed") check(reg); });
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (reloading) return; reloading = true; location.reload(); });
  // look for a new version when the app comes back to the foreground
  document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
}
