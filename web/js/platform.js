/** true in the browser build (set by build.mjs); the desktop window chrome does not apply there */
const WEB = typeof __WEB__ !== "undefined" && __WEB__;
export const windows = !WEB && /Windows/i.test(navigator.userAgent);
document.documentElement.classList.toggle("platform-win", windows);

export function platformTest(check, mod) {
  check("Windows material and Ctrl shortcuts", !windows ||
    (document.documentElement.classList.contains("platform-win") && mod === "Ctrl"));
}

// One place that knows which keyboard the user has: ⌘ on macOS, Ctrl everywhere else.
export const isMac = /Mac/i.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl";
/** modKey("T") -> "⌘T" on macOS, "Ctrl+T" elsewhere. */
export const modKey = (key) => (isMac ? "⌘" + key : "Ctrl+" + key);
