// Plain-node tests for the Typst engine's SVG splitter and error messages. Run: node scripts/typst-test.mjs
// The fixture is real compiler output (typst.ts 0.8, Typst 0.15) for scripts/fixtures/typst-batch.typ:
// three formulas as three pages: an inline integral, a display matrix, an inline formula with a gradient and a clip.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { splitPages, typstMessage, MARK } from "../web/js/typst/svg.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };
const svg = readFileSync(new URL("./fixtures/typst-batch.svg", import.meta.url), "utf8");
const pages = splitPages(svg, { pad: 4 });

t("one result per page, with the page size Typst reports", () => {
  assert.equal(pages.length, 3);
  assert.deepEqual(pages.map((p) => [p.width, p.height]), [[58, 25], [65, 39], [60, 15]]);
});
t("inline baseline comes from the marker box; display formulas have none", () => {
  assert.ok(Math.abs(pages[0].drop - (25 - 16.325)) < 1e-6, String(pages[0].drop));
  assert.equal(pages[1].drop, 0);
  assert.ok(Math.abs(pages[2].drop - (15 - 10.928)) < 1e-6, String(pages[2].drop));
});
t("no style, script, text layer, marker or data-tid survives", () => {
  for (const p of pages) {
    assert.ok(!/<style|<script|<foreignObject|data-tid|typst-content-hint/.test(p.svg), p.svg.slice(0, 200));
    assert.ok(!p.svg.includes(MARK));
  }
  assert.ok(pages[0].svg.length < 6000, "an inline formula is a few KB, not ~16 KB");
});
t("every reference resolves inside its own page, and nothing unused is carried", () => {
  for (const p of pages) {
    const ids = new Set([...p.svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    const refs = [...p.svg.matchAll(/(?:href="#|url\(#)([^")]+)/g)].map((m) => m[1]);
    for (const r of refs) assert.ok(ids.has(r), `missing #${r}`);
    const glyphs = [...ids].filter((i) => i.startsWith("g") && p.svg.includes(`id="${i}" class="outline_glyph"`));
    for (const g of glyphs) assert.ok(refs.includes(g), `unused glyph ${g}`);
  }
  assert.ok(pages[2].svg.includes("<linearGradient") && pages[2].svg.includes("<clipPath"));
  assert.ok(!pages[0].svg.includes("<linearGradient"), "the gradient stays with the page that uses it");
});
t("padding widens the view box on every side", () => {
  assert.match(pages[0].svg, /viewBox="-4 -4 66 33" width="66" height="33"/);
});
t("an SVG without pages gives no results", () => {
  assert.deepEqual(splitPages("<svg></svg>"), []);
});
t("compiler errors keep only their message", () => {
  const raw = `[SourceDiagnostic { severity: Error, span: DiagSpan { span: Span(1), extra: 0 }, message: "unknown variable: arc", trace: [], hints: ["try \\"arc\\""] }]`;
  assert.equal(typstMessage(raw), "unknown variable: arc");
  assert.equal(typstMessage([{ message: "plain\nsecond" }]), "plain");
  assert.equal(typstMessage(""), "Typst error");
});
console.log(`${n} passed`);
