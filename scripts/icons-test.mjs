// Every icon("name") in the sources has to exist: a wrong name draws nothing and is easy to miss.
// Usage: node scripts/icons-test.mjs
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const names = [...readFileSync(join(root, "web/js/icons.js"), "utf8").matchAll(/^ {2}(\w+): "/gm)].map((m) => m[1]);
const known = new Set(names);
const files = (dir) => readdirSync(join(root, dir), { recursive: true }).filter((f) => f.endsWith(".js") && !f.startsWith("lang/")).map((f) => join(dir, f));
const bad = names.filter((n, i) => names.indexOf(n) !== i).map((n) => "defined twice: " + n);
for (const file of [...files("web/js"), ...files("web/web")]) {
  const src = readFileSync(join(root, file), "utf8");
  if (!/import \{[^}]*\bicon\b[^}]*\} from "[^"]*icons\.js"/.test(src)) continue;   // has its own icon()
  for (const m of src.matchAll(/(?<![\w.$])icon\(\s*"([^"]+)"/g)) if (!known.has(m[1])) bad.push(`${file}:${src.slice(0, m.index).split("\n").length} ${m[1]}`);
}
if (bad.length) { console.log("unknown icons:\n" + bad.join("\n")); process.exit(1); }
console.log(`icons: all names exist (${known.size} icons)`);
