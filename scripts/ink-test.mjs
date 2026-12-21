// node scripts/ink-test.mjs: the handwriting model's checks (the same ones the app selftest runs).
import { build } from "esbuild";
const out = await build({ entryPoints: [new URL("../web/js/ext/ink-model.js", import.meta.url).pathname], bundle: true, format: "esm", write: false });
const { selftestInk } = await import("data:text/javascript," + encodeURIComponent(out.outputFiles[0].text));
let failed = 0;
selftestInk((name, ok) => { console.log(ok ? "ok  " : "FAIL", name); if (!ok) failed++; });
process.exit(failed ? 1 : 0);
