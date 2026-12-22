// Performance guard. Run: node scripts/perf-test.mjs [--no-rust]   (about a minute, `node build.mjs --web` included)
// Times are best-of-N and mostly compared with work measured in the same run, so a busy or slow machine does not fail
// it; the absolute limits are several times what a laptop needs. It rebuilds web/dist-web.
// Note list and preview render need a real browser: point NIB_PLAYWRIGHT at a Playwright package to include them.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Vault, MemStore } from "../web/web/vault.js";
import * as core from "../web/web/vault-core.js";

const root = fileURLToPath(new URL("..", import.meta.url));
let failures = 0;
const check = (name, value, limit, unit = "ms") => {
  const ok = value <= limit;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(46)} ${value.toFixed(unit === "x" ? 2 : 1).padStart(9)} ${unit} (limit ${limit})`);
};
const best = async (runs, f, before) => {
  let t = Infinity;
  for (let i = 0; i < runs; i++) { before?.(); const a = performance.now(); await f(); t = Math.min(t, performance.now() - a); }
  return t;
};

// ── web vault, 5000 notes ──
const N = 5000;
const filler = "Weekly planning and project updates, with a few details about the work.\n".repeat(24);
const noteText = (i) => `---\ntags: topic${i % 30}, work\n---\n\n# Note ${i}\n\nSee [[Note ${(i * 7 + 1) % N}]] and [[Note ${i >> 1}]].\n\n- [x] done\n- [ ] open\n\n${filler}`;
const store = new MemStore();
for (let i = 0; i < N; i++) store.text.set(`Book ${i % 20}/Note ${i}.md`, { text: noteText(i), mtime: i, created: i });
const open = await best(3, () => Vault.open("T", store));
check(`web: open ${N} notes`, open, 600);
const v = await Vault.open("T", store);
let k = 0;
const rescan = await best(7, () => { if (v.rescan().length !== 1) throw new Error("rescan missed the change"); },
  () => { v.files.set("Book 1/Note 1.md", { text: "changed " + k++, mtime: k, created: 0 }); v.stale = true; });
check("web: rescan, one note changed / open", rescan / open, 0.6, "x");
const keys = ["p", "pl", "pla", "plan", "plann"];
const lowercase = await best(5, () => { for (const q of keys) for (const n of v.notes) n.body.toLowerCase().indexOf(q); });
core.search(v.notes, "warm");
const search = await best(5, () => { for (const q of keys) if (!core.search(v.notes, q).length) throw new Error("no hits"); });
check("web: search as you type / lowercasing all text", search / lowercase, 1.5, "x");
check("web: search, per keystroke", search / keys.length, 60);
const parse = await best(3, () => { for (const n of v.notes) core.wikilinks(n.body); });
v.backlinks(3);
const links = await best(7, () => v.backlinks(3));
check("web: backlinks / parsing every note", links / parse, 0.5, "x");
check("web: unlinked mentions", await best(5, () => core.mentions(v.notes, 3)), 80);
check("web: excerpt, tasks and tags of every note", await best(3, () => { for (const n of v.notes) { core.excerpt(n.body); core.tasks(n.body); core.tags(n.front); } }), 600);

// ── bundle sizes ──
execFileSync(process.execPath, ["build.mjs", "--web"], { cwd: root, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, NIB_NO_COMPRESS: "1" } });
const dist = join(root, "web/dist-web");
const size = (p) => statSync(join(dist, p)).size;
const seen = new Set();
const follow = (p) => {   // static imports only: what has to arrive before the first screen
  if (seen.has(p)) return;
  seen.add(p);
  for (const m of readFileSync(join(dist, p), "utf8").matchAll(/(?:from|import)"(\.{1,2}\/[^"]+\.js)"/g)) follow(join(dirname(p), m[1]));
};
follow("app.js");
follow("chunks/" + readdirSync(join(dist, "chunks")).find((f) => /^main-[A-Z0-9]{8}\.js$/.test(f)));
check("size: JavaScript for the first screen", [...seen].reduce((a, p) => a + size(p), 0) / 1024, 1900, "KB");
check("size: stylesheet", size("style.css") / 1024, 315, "KB");   // 300 until folding, the block handle and annotations
const sw = readFileSync(join(dist, "sw.js"), "utf8");
const list = (name) => JSON.parse(new RegExp(`const ${name} = (\\[.*?\\]);`).exec(sw)[1]);
const shell = list("SHELL").filter((p) => p !== "/"), engine = list("KEEP");
check("size: installed for offline use", shell.reduce((a, p) => a + size(p), 0) / 1048576, 11, "MB");
check("size: Typst files in that install", shell.filter((p) => /\.(otf|wasm)$|DejaVu[^/]*\.ttf$/.test(p)).length, 0, "files");
check("size: Typst engine and fonts missing from the lazy list", Math.max(0, 8 - engine.length), 0, "files");
check("size: Typst engine and fonts, on first use", engine.reduce((a, p) => a + size(p), 0) / 1048576, 36, "MB");

// ── note list and preview in a real browser ──
if (process.env.NIB_PLAYWRIGHT) {
  const pw = await import(pathToFileURL(resolve(process.env.NIB_PLAYWRIGHT, "index.mjs")));
  const { startDevServer } = await import("./web-dev-server.mjs");
  const srv = await startDevServer(0);
  const long = Array.from({ length: 300 }, (_, i) => `## Part ${i}\n\nSome **bold** text with [[Note 1]], \`code\` and $x_${i}^2$.\n\n- [ ] one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n`).join("\n");
  for (let i = 0; i < 400; i++) srv.drive.put("Notes", `Note ${i}.md`, noteText(i % 90));
  srv.drive.put("Notes", "Long.md", long);
  const browser = await pw.chromium.launch();
  const page = await browser.newPage();
  await page.addInitScript((d) => { localStorage.setItem("nib.dev.drive", JSON.stringify(d)); localStorage.setItem("seasonal.v1", "1"); localStorage.setItem("settings.v1", JSON.stringify({ defaultMode: "preview" })); },
    { api: srv.drive.url + "/drive/v3", upload: srv.drive.url + "/upload/drive/v3", token: srv.drive.url + "/token" });
  await page.goto(srv.url);
  await page.fill('input[name="email"]', "me@example.com");
  await page.fill('input[name="password"]', "web fixture password");
  await page.click('button[type="submit"]');
  await page.waitForSelector("#app, [data-vault]", { state: "attached", timeout: 30000 });
  if (await page.$("[data-vault]")) await page.click('[data-vault="Notes"]');
  await page.waitForFunction(() => [...document.querySelectorAll("#rows .row .t")].length > 40, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  check("browser: rows built for 401 notes", await page.locator("#rows .row").count(), 100, "rows");
  const times = await page.evaluate(async () => {
    const painted = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    const open = async (title, ready) => {
      const row = [...document.querySelectorAll("#rows .row")].find((r) => r.querySelector(".t").textContent === title);
      const at = performance.now();
      row.click();
      while (!ready()) await new Promise((r) => setTimeout(r, 2));
      await painted();
      return performance.now() - at;
    };
    const titles = [...document.querySelectorAll("#rows .row .t")].map((e) => e.textContent);
    const short = titles.find((t) => t !== "Long");
    const out = { long: Infinity, list: Infinity };
    const filter = document.getElementById("filter");
    for (let i = 0; i < 3; i++) {
      // filtering to one note and back rebuilds the list
      for (const q of ["Long", ""]) {
        const at = performance.now();
        filter.value = q; filter.dispatchEvent(new Event("input", { bubbles: true }));
        while ((document.querySelectorAll("#rows .row").length > 10) === !!q) await new Promise((r) => setTimeout(r, 2));
        await painted();
        if (!q) out.list = Math.min(out.list, performance.now() - at);
        else {
          out.long = Math.min(out.long, await open("Long", () => document.querySelectorAll("#preview h2").length >= 300));
          filter.value = ""; filter.dispatchEvent(new Event("input", { bubbles: true }));
          while (document.querySelectorAll("#rows .row").length <= 10) await new Promise((r) => setTimeout(r, 2));
          await open(short, () => document.querySelectorAll("#preview h2").length < 300);
          filter.value = q; filter.dispatchEvent(new Event("input", { bubbles: true }));
          while (document.querySelectorAll("#rows .row").length > 10) await new Promise((r) => setTimeout(r, 2));
        }
      }
    }
    return out;
  });
  check("browser: note list rebuilt", times.list, 500);
  check("browser: preview of a long note (300 sections)", times.long, 2500);
  await browser.close();
  srv.close();
} else console.log("skip browser: note list and preview render (set NIB_PLAYWRIGHT)");

// ── desktop vault (Rust), 2000 notes; a debug build, so only ratios ──
if (!process.argv.includes("--no-rust")) {
  const out = execFileSync("cargo", ["test", "-j", "3", "--lib", "--", "--ignored", "perf_vault", "--nocapture"],
    { cwd: join(root, "src-tauri"), env: { ...process.env, NIB_PERF_N: "2000" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const t = Object.fromEntries([...out.matchAll(/^perf (\w+) ([\d.]+)/gm)].map((m) => [m[1], Number(m[2])]));
  if (t.load === undefined) throw new Error("the Rust timings did not run:\n" + out);
  check("desktop: rescan, nothing changed / load", t.rescan_idle / t.load, 0.5, "x");
  check("desktop: rescan, one note changed / load", t.rescan_one_changed / t.load, 0.5, "x");
  check("desktop: search, per keystroke / load", t.search_keystrokes / 5 / t.load, 0.1, "x");
  check("desktop: list every note / load", t.list / t.load, 0.7, "x");
  check("desktop: backlinks and mentions / load", t.open_note / t.load, 0.8, "x");
}

console.log(failures ? `${failures} budget(s) exceeded` : "performance: all budgets met");
process.exit(failures ? 1 : 0);
