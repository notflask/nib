// Bundle the frontend: web/js/main.js -> web/dist/app.js, copy static files.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
const web = process.argv.includes("--web");   // the browser/PWA build: node build.mjs --web  ->  web/dist-web
const OUT = web ? "web/dist-web" : "web/dist";
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
if (!web) {
  cpSync("web/index.html", "web/dist/index.html");
  cpSync("web/tray.html", "web/dist/tray.html");
}

// The Typst WebAssembly glue builds a few functions with `new Function(...)`, which the app's CSP forbids (no 'unsafe-eval').
// Replace them: "return this" (global lookup) becomes a plain closure; anything else throws instead of evaluating.
const noEval = {
  name: "no-eval-in-typst",
  setup(b) {
    b.onLoad({ filter: /@myriaddreamin[\\/].*\.m?js$/ }, async (a) => {
      let src = readFileSync(a.path, "utf8");
      if (!src.includes("new Function(")) return null;
      src = src.replace(/new Function\(/g, "__nibFn(") +
        `\nfunction __nibFn(...a) { const body = String(a[a.length - 1]).trim(); if (a.length === 1 && /^return (this|globalThis|self|window);?$/.test(body)) return () => globalThis; const th = /^throw new Error\\((['"])([\\s\\S]*)\\1\\);?$/.exec(body); if (th) return () => { throw new Error(th[2]); }; const ps = a.slice(0, -1).map(String); const pm = /^return ([A-Za-z_$][\\w$]*);?$/.exec(body); if (pm && ps.includes(pm[1])) { const ix = ps.indexOf(pm[1]); return (...x) => x[ix]; } const id = /^return ([A-Za-z_$][\\w$]*);?$/.exec(body); if (a.length === 1 && id && !/^(this|globalThis|self|window|true|false|null|undefined)$/.test(id[1])) return () => { if (!(id[1] in globalThis)) throw new ReferenceError(id[1] + " is not defined"); return globalThis[id[1]]; }; const k = /^return (-?\\d+(?:\\.\\d+)?|true|false|null|undefined);?$/.exec(body); if (a.length === 1 && k) { const v = JSON.parse(k[1] === "undefined" ? "null" : k[1]); return () => (k[1] === "undefined" ? undefined : v); } if (a.length === 2 && /^return import\\(m\\)$/.test(body)) return () => Promise.reject(new Error("dynamic import is not available")); throw new Error("blocked dynamic code (" + a.length + " args): " + body.slice(0, 60)); }\n`;
      return { contents: src, loader: "js" };
    });
  },
};

const appVersion = JSON.parse((await import("node:fs")).readFileSync("src-tauri/tauri.conf.json", "utf8")).version;
/** Safari before 18 ignores a variable in -webkit-backdrop-filter (its only spelling there): write the value itself. */
const glass = { name: "glass-blur", setup(b) {
  const blur = /--pop-blur:\s*([^;]+);/.exec(readFileSync("web/css/tokens.css", "utf8"))[1];
  b.onLoad({ filter: /[\\/]web[\\/](css|web)[\\/][^\\/]+\.css$/ }, (a) => ({
    loader: "css", contents: readFileSync(a.path, "utf8").replace(/-webkit-backdrop-filter:\s*var\(--pop-blur\)/g, `-webkit-backdrop-filter: ${blur}`),
  }));
} };
// stylesheets loaded when their feature first opens (web/js/lazy-style.js)
const lazyStyles = Object.fromEntries(["time-travel", "note-cards", "dictation", "ext-annot"].map((n) => [n, `web/css/${n}.css`]));
const opts = {
  define: { __APP_VERSION__: JSON.stringify(appVersion), __WEB__: String(web) },   // version shown on the About page; true in the browser build
  plugins: [noEval, glass],
  entryPoints: web
    ? { app: "web/web/main.js", style: "web/web/index.css", vim: "web/css/vim.css", covers: "web/css/covers.css", "typst-worker": "web/js/typst/worker.js", "replace-worker": "web/web/replace-worker.js", ...lazyStyles }
    : { app: "web/js/main.js", tray: "web/js/tray.js", style: "web/css/desktop.css", vim: "web/css/vim.css", covers: "web/css/covers.css", "typst-worker": "web/js/typst/worker.js", ...lazyStyles },   // the worker owns the Typst compiler (web/js/typst/engine.js)
  alias: web ? {
    "@tauri-apps/api/core": "./web/web/tauri-core.js",
    "@tauri-apps/api/event": "./web/web/tauri-event.js",
    "@tauri-apps/api/window": "./web/web/tauri-window.js",
    "@tauri-apps/api/webview": "./web/web/tauri-webview.js",
    "@tauri-apps/plugin-updater": "./web/web/tauri-updater.js",
    "@tauri-apps/plugin-process": "./web/web/tauri-process.js",
  } : {},
  bundle: true,
  outdir: OUT,
  format: "esm",
  splitting: true,   // language grammars load on demand
  chunkNames: "chunks/[name]-[hash]",
  target: "safari15",
  minify: !watch,
  sourcemap: watch,
  loader: { ".wasm": "file", ".otf": "file", ".md": "text", ".ttf": "file", ".woff2": "file", ".woff": "file", ".svg": "text" },
  logLevel: "info",
};

if (watch) {
  await buildShare();
  const ctx = await context(opts);
  await ctx.watch();
  // keep static files fresh too
  const { watch: fsWatch } = await import("node:fs");
  fsWatch("web/index.html", () => cpSync("web/index.html", "web/dist/index.html"));
  fsWatch("web/tray.html", () => cpSync("web/tray.html", "web/dist/tray.html"));
  await new Promise(() => {});
} else {
  await build(opts);
  await buildShare();
  if (web) await finishWeb();
}

/**
 * The reading page of shared notes (web/share). web/dist-share is what the server serves under /s/ (NIB_SHARE_WEB);
 * the app gets a copy of its stylesheet and fonts for the preview in the share dialog.
 */
async function buildShare() {
  const to = "web/dist-share";
  rmSync(to, { recursive: true, force: true });
  await build({
    entryPoints: { reader: "web/share/reader.js" },
    define: { __WEB__: "true" }, bundle: true, outdir: to, format: "esm", splitting: true, target: "safari15", minify: !watch,
    chunkNames: "[name]-[hash]", assetNames: "[name]-[hash]", loader: { ".ttf": "file", ".woff2": "file", ".woff": "file" }, logLevel: "warning",
  });
  const woff2Only = { name: "katex-woff2-only", setup(b) { b.onLoad({ filter: /katex(\.min)?\.css$/ }, (a) => ({ loader: "css", contents: readFileSync(a.path, "utf8").replace(/,url\([^)]*\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, "") })); } };
  await build({ plugins: [woff2Only], entryPoints: { reader: "web/share/reader.css" }, bundle: true, outdir: to, minify: !watch, assetNames: "[name]-[hash]",
    loader: { ".ttf": "file", ".woff2": "file", ".woff": "file" }, logLevel: "warning" });
  cpSync("web/share/index.html", to + "/index.html");
  const { readdirSync } = await import("node:fs");
  mkdirSync(OUT + "/share-page", { recursive: true });
  for (const f of readdirSync(to)) if (/\.(css|ttf|woff2?)$/.test(f)) cpSync(`${to}/${f}`, `${OUT}/share-page/${f}`);
}

/** index.html with the PWA tags, the manifest, the icons and a service worker that keeps the app available offline. */
async function finishWeb() {
  const { readFileSync: read, writeFileSync: write, readdirSync: list, statSync: stat } = await import("node:fs");
  let html = read("web/index.html", "utf8");
  html = html
    .replace('<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#1b1916" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f6f3ee" media="(prefers-color-scheme: light)">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Nib">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="description" content="Nib: Markdown notes that live in your own Google Drive.">
  <link rel="manifest" href="manifest.webmanifest">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="icon" href="favicon-32.png" sizes="32x32" type="image/png">
  <link rel="alternate icon" href="favicon.ico">
  <link rel="apple-touch-icon" href="icon-180.png">`)
    .replace("</body>", '  <noscript><p style="padding:24px;font:16px system-ui">Nib needs JavaScript.</p></noscript>\n</body>');
  write(OUT + "/index.html", html);
  write(OUT + "/manifest.webmanifest", JSON.stringify({
    name: "Nib", short_name: "Nib", description: "Markdown notes that live in your own Google Drive.",
    id: "/", start_url: "/", scope: "/", display: "standalone", orientation: "any",
    background_color: "#1b1916", theme_color: "#1b1916", categories: ["productivity", "utilities"], lang: "en",
    launch_handler: { client_mode: "focus-existing" },
    shortcuts: [
      { name: "New note", short_name: "New", url: "/?action=new", icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Search notes", short_name: "Search", url: "/?action=search", icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
    ],
    share_target: { action: "/", method: "GET", params: { title: "share-title", text: "share-text", url: "share-url" } },
    file_handlers: [{ action: "/", name: "Markdown", accept: { "text/markdown": [".md", ".markdown"], "text/plain": [".txt"] } }],
    icons: [
      { src: "icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  }, null, 2));
  for (const f of list("web/web/icons")) if (!f.endsWith("-square.svg")) cpSync("web/web/icons/" + f, OUT + "/" + f);
  // Precached: everything the app needs offline. Not the Typst engine and its fonts (30 MB, only for Typst formulas and
  // PDF export): the app stores those when it first uses them. Nor files no browser we build for asks the cache for:
  // KaTeX's fallbacks for woff2, and the large icons the system fetches itself when installing.
  const engine = /\/(typst_ts_(web_compiler|renderer)_bg|NewCM[^/]*|DejaVuSansMono)-[A-Z0-9]{8}\.(wasm|otf|ttf)$/;
  const unused = /\.(map|ico)$|\/KaTeX_[^/]*\.(ttf|woff)$|\/icon(-maskable)?-512\.png$|^\/(sw\.js|index\.html|manifest\.webmanifest)$/;
  const shell = ["/", "/index.html", "/manifest.webmanifest"], lazy = [], files = [];
  const walk = (dir) => { for (const f of list(dir)) { const p = dir + "/" + f; if (stat(p).isDirectory()) walk(p); else files.push(p); } };
  walk(OUT);
  for (const p of files) {
    const path = p.slice(OUT.length);
    if (engine.test(path)) lazy.push(path); else if (!path.startsWith("/share-page/") && !unused.test(path)) shell.push(path);   // the reader page is for other people
  }
  const sw = read("web/web/sw.template.js", "utf8").replace("__VERSION__", appVersion + "-" + Date.now().toString(36)).replace("__SHELL__", JSON.stringify(shell)).replace("__LAZY__", JSON.stringify(lazy));
  write(OUT + "/sw.js", sw);
  if (!process.env.NIB_NO_COMPRESS) await precompress([...files, OUT + "/sw.js"]);
}

/** .gz and .br next to every file worth it, for a server that serves them as they are (see README). */
async function precompress(files) {
  const { readFile, writeFile } = await import("node:fs/promises");
  const zlib = await import("node:zlib");
  const { promisify } = await import("node:util");
  const gzip = promisify(zlib.gzip), brotli = promisify(zlib.brotliCompress);
  await Promise.all(files.filter((f) => /\.(js|css|html|json|webmanifest|svg|wasm|ttf|otf)$/.test(f)).map(async (f) => {
    const data = await readFile(f);
    if (data.length < 1024) return;
    // the best brotli level takes most of a minute on the 27 MB compiler, for 10 % over the next ones
    const quality = data.length > 8 * 1024 * 1024 ? 9 : 11;
    await writeFile(f + ".gz", await gzip(data, { level: 9 }));
    await writeFile(f + ".br", await brotli(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length } }));
  }));
}
