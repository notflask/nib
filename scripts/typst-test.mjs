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

// ── the formula check (check.js): a note must not run code ──
const { typstMathProblem, preambleNames } = await import("../web/js/typst/check.js");
const PRE = `// #let commented(x) = x
#let ul(x) = underline(x)
#let k = 2
#let hl(x, fill: yellow) = highlight(fill: fill, x)
#import "@preview/physica:0.9.3": pdv, dv as deriv
#let eval(x) = x`;
const refused = (e, pre = PRE) => assert.notEqual(typstMathProblem(e, pre), null, `accepted: ${e}`);
const accepted = (e, pre = PRE) => assert.equal(typstMathProblem(e, pre), null, `refused: ${e}`);
// plain styling works without definitions, but nothing can ride along in it
for (const e of ["#text(red)[x]", "#text(fill: red, size: 12pt)[x]", "#box[ab] + 1", "#strong[#emph[x]]", '#underline(offset: 2pt)[y]']) accepted(e, "");
for (const e of ["#text(eval(\"1\"))[x]", '#text(red)[#import "@preview/a:1.0.0": *]', "#box({ 1 })", "#box(read(\"/a\"))", "#text.with(red)[x]", "#text(size: 1em + 2em)[x]", "#show: x", "#box[$x$]", "#context 1"]) refused(e, "");
n = 0;
t("plain formulas, lengths and symbols pass", () => {
  for (const e of ["x^2 + y", "a #h(1em) b", "#sym.arrow.r x", "\\# \\$", "ul(x) + pdv(f, x)", '"a text" (x)', "#sym.arrow [x]"]) accepted(e, "");
});
t("calls to the user's own definitions pass with plain values", () => {
  for (const e of ["#ul[text]", '#ul("a b")', "#ul([a [b] c])", "#k", "#k;", "#hl([x], fill: red)", "#ul(k)", "#hl(\n 2em,\n)", "#ul[#k]", "#ul[a]#ul[b]", "#ul[text].", "#deriv(1, 2)", "#pdv(1)"]) accepted(e);
});
t("code in a formula is refused", () => {
  const bad = ['#import "@preview/x:1.0.0": *', "#{ 1 }", '#read("/x")', "#eval(\"1\")", "#(1)", "#[x]", "#let a = 1", "# k", "#for x in (1,) {}", "$", "std.eval(\"1\")", "image(\"/x\")", "x\\",
    "#commented(1)", "#kk", "#k-x", "#k\u0301", "#eval(1)",
    // whatever follows a permitted name is code too
    '#sym.arrow({ import "@preview/x:1.0.0": a })', '#sym.arrow.r(read("/x"))', "#h(1em)({1})", "#sym.hat[a]({1})", "#ul.with(1)", "#k.at(0)", "#sym.a.R(1)",
    // and so is anything but a plain value inside a call
    '#ul(read("/x"))', "#ul(x)", "#ul(1 + 1)", "#ul({1})", "#ul((1,))", "#ul(..k)", "#ul(k())", "#ul(k.at(0))", '#ul[#read("/x")]', '#ul(eval("1"))', '#ul([a], fill: read("/x"))', "#ul[a](read(\"/x\"))", '#ul("\\u{23}")', '#ul("#read()")', "#ul[`]`]({1})", "#ul[//]\n]({1})", "#ul[/*]*/]({1})", "#ul[\\]]({1})", '#ul(1)({1})',
    // a string or comment cannot hide a # from the check
    '"#ul(" #read("/x") ")"', '/* #ul( */ #read("/x")', "#ul(\"a\" #read())"];
  for (const e of bad) refused(e);
});
t("without definitions no call passes", () => { for (const e of ["#ul[text]", "#k"]) refused(e, ""); });
t("definition names: let and import lists, never the dangerous ones", () => {
  assert.deepEqual([...preambleNames(PRE)].sort(), ["deriv", "hl", "k", "pdv", "ul"]);
});
console.log(`${n} passed`);

// ── a formula that never finishes: the worker is ended and replaced, only that formula fails ──
let workers = 0, ended = 0;
globalThis.Worker = class {
  constructor() { workers++; }
  terminate() { ended++; this.dead = true; }
  postMessage({ id, type, items }) {
    const send = (data) => setImmediate(() => { if (!this.dead) this.onmessage({ data: { id, ...data } }); });
    if (type !== "batch") return send({ ok: true, result: true });
    send({ started: true });
    if (!items.some((i) => i.expr === "forever")) send({ ok: true, result: items.map(() => ({ svg: "<svg/>", width: 1, height: 1, drop: 0, pad: 0 })) });
  }
};
const realTimeout = setTimeout;
globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, Math.min(ms || 0, 20), ...a);
const { requestTypst } = await import("../web/js/typst/engine.js");
const jobs = (...exprs) => exprs.map((expr) => ({ expr, display: false, color: "#000000", preamble: "" }));
const out = await Promise.all(requestTypst(jobs("a", "forever", "b")));
assert.deepEqual(out.map((r) => r.error || "ok"), ["ok", "Typst took too long", "ok"]);
assert.ok(ended >= 1 && workers === ended + 1, `workers ${workers}, ended ${ended}`);
assert.equal((await requestTypst(jobs("c"))[0]).error, undefined, "the engine works again");
globalThis.setTimeout = realTimeout;
console.log("ok  a formula that never finishes is stopped, the rest are typeset");
