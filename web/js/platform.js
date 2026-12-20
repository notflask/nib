export const windows = /Windows/i.test(navigator.userAgent);
document.documentElement.classList.toggle("platform-win", windows);

export function platformTest(check, mod) {
  check("Windows material and Ctrl shortcuts", !windows ||
    (document.documentElement.classList.contains("platform-win") && mod === "Ctrl"));
}
