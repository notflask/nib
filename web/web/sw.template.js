// Service worker of the Nib web app: the app shell works offline; notes live in IndexedDB and sync when the network is back.
const CACHE = "nib-web-__VERSION__";
const SHELL = __SHELL__;
// The Typst engine and its fonts: megabytes, only fetched when a formula or a PDF export needs them (typst/core.js
// stores them), and kept across updates, since their names change exactly when their content does.
const LAZY = "nib-lazy";
const KEEP = __LAZY__;

// A file with a content hash in its name never changes. A server may answer a missing one with index.html: not that.
const hashed = (path) => /-[A-Z0-9]{8}\.[a-z0-9]+$/.test(path);
const good = (path, r) => r.ok && !(hashed(path) && r.headers.get("content-type")?.startsWith("text/html"));

/** One file of the new version. Unchanged hashed files come from the version already here, not from the network. */
async function add(cache, path) {
  if (hashed(path)) {
    const hit = await caches.match(path);
    if (hit) return cache.put(path, hit);
  }
  const r = await fetch(path, { cache: "no-cache" });
  if (!good(path, r)) throw new Error(`${path}: ${r.status}`);
  return cache.put(path, r);
}

/** Moves engine files an older version stored into LAZY, drops those this version does not use, then the old caches. */
async function tidy() {
  const lazy = await caches.open(LAZY);
  const old = (await caches.keys()).filter((k) => k !== CACHE && k !== LAZY);
  for (const path of KEEP) {
    for (const k of old) {
      if (await lazy.match(path)) break;
      const r = await (await caches.open(k)).match(path);
      if (r) await lazy.put(path, r);
    }
  }
  for (const req of await lazy.keys()) if (!KEEP.includes(new URL(req.url).pathname)) await lazy.delete(req);
  await Promise.all(old.map((k) => caches.delete(k)));
}

self.addEventListener("install", (e) => {
  // No skipWaiting here: the app shows "A new version is ready" and asks for it, so an update never swaps files under an open note.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((path) => add(c, path)))));
});
self.addEventListener("activate", (e) => {
  // no room to move the engine over is not a reason to stay on the old version
  e.waitUntil(tidy().catch((err) => console.warn("[sw]", err)).then(() => self.clients.claim()));
});
self.addEventListener("message", (e) => { if (e.data === "skip-waiting") self.skipWaiting(); });

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/v1/") || url.pathname.startsWith("/s/")) return;   // the API, Google and shared pages never come from the cache
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("/index.html")));
    return;
  }
  if (KEEP.includes(url.pathname)) {   // stored by whoever asked for it
    e.respondWith(caches.match(url.pathname).then((hit) => hit || fetch(req)));
    return;
  }
  // Files of this version come from its cache and stay as installed: a newer app.js in here would ask for chunks this
  // cache does not have, and the app would not start offline. New files arrive with the next version, all together.
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(req);
    if (hit) return hit;
    const r = await fetch(req);
    if (good(url.pathname, r) && hashed(url.pathname)) c.put(req, r.clone());
    return r;
  }));
});
