// Bundle the frontend: web/js/main.js -> web/dist/app.js, copy static files.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
rmSync("web/dist", { recursive: true, force: true });
mkdirSync("web/dist", { recursive: true });
cpSync("web/index.html", "web/dist/index.html");

const opts = {
  entryPoints: { app: "web/js/main.js", style: "web/css/index.css" },
  bundle: true,
  outdir: "web/dist",
  format: "esm",
  splitting: true,   // language grammars load on demand
  chunkNames: "chunks/[name]-[hash]",
  target: "safari15",
  minify: !watch,
  sourcemap: watch,
  loader: { ".md": "text", ".ttf": "file", ".woff2": "file", ".woff": "file" },
  logLevel: "info",
};

if (watch) {
  const ctx = await context(opts);
  await ctx.watch();
  // keep static files fresh too
  const { watch: fsWatch } = await import("node:fs");
  fsWatch("web/index.html", () => cpSync("web/index.html", "web/dist/index.html"));
  await new Promise(() => {});
} else {
  await build(opts);
}
