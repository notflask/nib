// Service worker of the Nib web app: the app shell works offline; notes live in IndexedDB and sync when the network is back.
const CACHE = "nib-web-__VERSION__";
const SHELL = __SHELL__;

self.addEventListener("install", (e) => {
  // No skipWaiting here: the app shows "A new version is ready" and asks for it, so an update never swaps files under an open note.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (e) => { if (e.data === "skip-waiting") self.skipWaiting(); });

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/v1/") || url.pathname.startsWith("/s/")) return;   // the API, Google and shared pages never come from the cache
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("/index.html")));
    return;
  }
  // Hashed chunks never change: cache first. The entry files are revalidated in the background.
  const hashed = /-[A-Z0-9]{8}\.[a-z0-9]+$/.test(url.pathname);
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(req);
    if (hit && hashed) return hit;
    const fresh = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; });
    return hit || fresh;
  }));
});
