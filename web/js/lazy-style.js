// Stylesheets that are not part of the first screen (own entry points in build.mjs).
const loaded = new Map();

/** Adds `name`.css once. Resolves when it applies (or failed: an unstyled view beats none). */
export function lazyStyle(name) {
  if (!loaded.has(name)) loaded.set(name, new Promise((done) => {
    const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: name + ".css" });
    link.onload = done;
    link.onerror = () => { loaded.delete(name); link.remove(); done(); };
    document.head.append(link);
  }));
  return loaded.get(name);
}
