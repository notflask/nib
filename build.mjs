// Bundle the frontend: web/js/main.js -> web/dist/app.js, copy static files.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
rmSync("web/dist", { recursive: true, force: true });
mkdirSync("web/dist", { recursive: true });
cpSync("web/index.html", "web/dist/index.html");
cpSync("web/tray.html", "web/dist/tray.html");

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
const opts = {
  define: { __APP_VERSION__: JSON.stringify(appVersion) },   // shown on the About page
  plugins: [noEval],
  entryPoints: { app: "web/js/main.js", tray: "web/js/tray.js", style: "web/css/index.css" },
  bundle: true,
  outdir: "web/dist",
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
  const ctx = await context(opts);
  await ctx.watch();
  // keep static files fresh too
  const { watch: fsWatch } = await import("node:fs");
  fsWatch("web/index.html", () => cpSync("web/index.html", "web/dist/index.html"));
  fsWatch("web/tray.html", () => cpSync("web/tray.html", "web/dist/tray.html"));
  await new Promise(() => {});
} else {
  await build(opts);
}
