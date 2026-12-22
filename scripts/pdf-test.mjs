// Plain-node tests for the PDF export's converters. Run: node scripts/pdf-test.mjs
// The last tests compile the output with the bundled Typst compiler, so a converter change cannot produce
// source that Typst rejects, or note text that runs as code.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTypstCompiler, loadFonts } from "@myriaddreamin/typst.ts";
import { latexToTypst, typstMathProblem, typstString, Unsupported } from "../web/js/pdf/latex.js";
import { convert, assemble, boxTitle, takeFootnotes } from "../web/js/pdf/markdown.js";
import { prelude, front } from "../web/js/pdf/style.js";

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log("ok  " + name); };

const root = new URL("..", import.meta.url);
const file = (p) => new Uint8Array(readFileSync(new URL(p, root)));
const compiler = createTypstCompiler();
const warn = console.warn;
console.warn = () => {};
await compiler.init({
  getModule: () => file("node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm"),
  beforeBuild: [loadFonts(["NewCMMath-Regular.otf", "NewCM10-Regular.otf", "NewCM10-Italic.otf", "NewCM10-Bold.otf", "NewCM10-BoldItalic.otf", "DejaVuSansMono.ttf"].map((f) => file("web/fonts/typst/" + f)), { assets: false })],
});
console.warn = warn;
/** Compiles to PDF, or returns the diagnostics. */
async function compile(src) {
  compiler.addSource("/main.typ", src);
  const r = await compiler.compile({ mainFilePath: "/main.typ", format: 1, diagnostics: "unix" });
  return r.result || String(r.diagnostics);
}
const compiles = async (src, what) => { const r = await compile(src); assert.ok(typeof r !== "string", `${what}: ${r}`); assert.equal(Buffer.from(r.subarray(0, 5)).toString(), "%PDF-"); };
const lib = prelude({ paper: "a4", size: 11, lang: "en" });
const fails = (src, what) => assert.throws(() => latexToTypst(src), (e) => e instanceof Unsupported && e.message.includes(what), src);

const LATEX = [
  "E = mc^2", "x_1 + x_{n+1}^{2}", "\\frac{1}{2} \\dfrac{a}{b} \\tfrac12", "\\sqrt{x} \\sqrt[3]{y}", "\\binom{n}{k}",
  "\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}", "\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt\\pi}{2}", "\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1",
  "\\forall \\varepsilon > 0\\ \\exists \\delta > 0 : |x - a| < \\delta \\implies |f(x) - f(a)| < \\varepsilon",
  "\\mathbb{R}^n \\subseteq \\mathcal{H} \\setminus \\emptyset", "\\left( \\frac{a}{b} \\right)^2 \\left\\{ x \\middle| x > 0 \\right\\} \\left. f \\right|_0^1",
  "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\begin{vmatrix} 1 \\end{vmatrix} \\begin{bmatrix} x \\\\ y \\\\ \\end{bmatrix}",
  "|x| = \\begin{cases} x & \\text{if } x \\ge 0, \\\\ -x & \\text{else} \\end{cases}",
  "\\begin{aligned} (a+b)^2 &= a^2 + 2ab + b^2 \\\\ &\\ge 0 \\end{aligned}", "a &= b \\\\ c &= d", "\\begin{array}{cc} 1 & 2 \\end{array}",
  "\\vec{v} \\hat{x} \\bar{y} \\tilde z \\dot q \\ddot q \\overline{AB} \\overrightarrow{PQ}", "\\underbrace{a + \\dots + a}_{n \\text{ times}} \\overbrace{b}^{k}",
  "f'(x) + f''(x) + y^{\\prime}", "\\operatorname{rank}(A) + \\operatorname*{argmax}_x f", "\\mathrm{d}x \\mathbf{v} \\boldsymbol{\\alpha} \\mathfrak g",
  "a \\not= b \\not\\in C", "\\overset{!}{=} \\underset{n}{\\to} \\xrightarrow{f}", "\\boxed{x = 1} \\phantom{y} \\color{red} z \\textcolor{blue}{w}",
  "a \\equiv b \\pmod{n}", "\\sum_{\\substack{i < j \\\\ j \\le n}} a", "\\langle u, v \\rangle \\le \\|u\\| \\cdot \\|v\\|", "[0, 1) \\; 50\\% \\# x \\{1;2\\}",
  "\\int\\limits_a^b \\! f \\qquad {}^{14}C \\quad 3.14 \\big( x \\Big)", "x/y + a:b := c \"q\" @ `", "\\begin{equation} \\text{a \\{b\\}} \\end{equation}",
];

await t("LaTeX: typical lecture formulas convert", () => {
  for (const f of LATEX) assert.ok(latexToTypst(f).length, f);
  assert.equal(latexToTypst("\\frac{1}{2}"), "frac(1, 2)");
  assert.equal(latexToTypst("x^{n+1}_i"), "x_i^(n + 1)");
  assert.equal(latexToTypst("\\alpha \\le 12.5"), "α ≤ 12.5");
  assert.equal(latexToTypst("f(a,b)"), "f \\( a \\, b \\)");
});
await t("LaTeX: the user's macros are expanded", () => {
  const macros = { "\\R": "\\mathbb{R}", "\\norm": "\\left\\| #1 \\right\\|", "\\inner": "\\langle #1, #2\\rangle" };
  assert.equal(latexToTypst("\\R^n", macros), "bb(R)^n");
  assert.equal(latexToTypst("\\norm{x}", macros), 'lr(class("normal", ‖) x class("normal", ‖))');
  assert.equal(latexToTypst("\\inner{a}{b}", macros), "⟨ a \\, b ⟩");
  assert.throws(() => latexToTypst("\\a", { "\\a": "\\a \\a" }), Unsupported);
});
await t("LaTeX: what cannot be converted is refused, by name", () => {
  fails("\\ce{H2O}", "\\ce");
  fails("\\begin{tikzpicture}\\end{tikzpicture}", "tikzpicture");
  fails("\\frac{1}", "argument");
  fails("{a", "braces");
  fails("\\left( a", "right");
  fails("x^1^2", "double");
  fails("\\href{http://x}{y}", "\\href");
  fails("#x", "#");
  fails("\\text{$x$}", "math inside text");
  fails("{".repeat(200) + "}".repeat(200), "nested");
});
await t("LaTeX: every conversion is valid Typst", async () => {
  for (const f of LATEX) await compiles(lib + "$ " + latexToTypst(f) + " $", f + " -> " + latexToTypst(f));
});

await t("Typst math that could run code is refused", () => {
  for (const bad of ["#read(\"/main.typ\")", "a $ b", "std.read(\"x\")", "text(std . read)".replace(" . ", "."), "image(\"x.png\")", "a \\\\#eval(\"1\")", "x \\", "#import \"@preview/x:1.0.0\"", "#h(1em, weak: read(\"x\"))"])
    assert.ok(typstMathProblem(bad), bad);
  for (const good of ["sum_(k=1)^n k", "\\# \\$ x", "a #h(1em) b #sym.arrow c", "\"the image of\" f", "op(\"std\") x", "Im(z)"])
    assert.equal(typstMathProblem(good), null, good);
});

await t("box titles in four languages", () => {
  assert.deepEqual(boxTitle("Satz 2.1 (Pythagoras)"), { kind: "theorem", word: "Satz", number: "2.1", name: "Pythagoras" });
  assert.deepEqual(boxTitle("definition: Gruppe"), { kind: "definition", word: "Definition", number: "", name: "Gruppe" });
  assert.equal(boxTitle("Beweis.").kind, "proof");
  assert.equal(boxTitle("Доведення").kind, "proof");
  assert.equal(boxTitle("Означення (група)").kind, "definition");
  assert.equal(boxTitle("Теорема Піфагора"), null);
  assert.equal(boxTitle("Definitions of done"), null);
  assert.equal(boxTitle("Satz und Beweis"), null);
});
await t("footnote definitions are taken out, code fences left alone", () => {
  const { body, defs } = takeFootnotes("a[^1]\n\n[^1]: note\n  more\n\n```\n[^2]: code\n```");
  assert.equal(defs.get("1"), "note more");
  assert.ok(!defs.has("2") && body.includes("[^2]: code"));
});

const SHA = "a".repeat(64);
const NOTE = `---
tags: [x]
---
# Analysis

Intro with **bold**, *italic*, ~~gone~~, \`code\`, [a link](https://example.com), [[Other|wiki]], a footnote[^f] twice[^f], H~2~O, x^2^, <mark>marked</mark> and $x^2$.

## Satz 1 (Gauss)

$$
\\sum_{k=1}^n k = \\frac{n(n+1)}{2}
$$

### Beweis

Induction. $\\square$

---

After the box.

> [!definition] Group
> A set with $\\circ$.

> plain quote

- [x] done
- [ ] open
  - nested

3. three
4. four

| a | b |
|:--|--:|
| 1 | $y$ |

\`\`\`js title="x"
const s = "#read(1)";
\`\`\`

![pic](.attachments/${SHA}.png "w:50%")

$$\\ce{H2O}$$

[^f]: The note.
`;

await t("a note becomes boxes, headings and checked formulas", () => {
  const doc = convert([{ title: "Analysis", body: NOTE }], { mathMode: "latex", numberedEquations: true });
  const { body, problems } = assemble(doc);
  assert.equal(doc.title, "Analysis");
  assert.ok(!body.includes('#heading(level: 1)[#"Analysis"'), "the title is not repeated");
  assert.match(body, /#nib-box\("theorem", "Satz", "1", \[#"Gauss";\]\)/);
  assert.match(body, /#nib-box\("proof", "Beweis", auto/);
  assert.match(body, /#nib-box\("definition", "Definition", auto, \[#"Group";\]\)/);
  assert.match(body, /#nib-eq\[\$ /);
  assert.match(body, /#nib-task\(true\)/);
  assert.match(body, /#enum\(tight: true, start: 3/);
  assert.match(body, /#footnote\[.*<nfn-1>/);
  assert.match(body, /#footnote\(<nfn-1>\)/);
  assert.deepEqual([...doc.images], [SHA + ".png"]);
  assert.deepEqual(problems.map((p) => p.reason), ["\\ce"]);
});
await t("note text stays text", async () => {
  const evil = [
    "#read(\"/main.typ\")", "#import \"@preview/x:1.0.0\": *", "$ #eval(\"1\")", "\\ \" ] ) } // /* ", "<label> @ref = heading", "- #panic()",
    "[#panic()](https://x.y/\")#panic()(\")", "![\"#panic()](.attachments/nope \"w:1\")", "```\"#panic()\n#panic()\n```", "`#panic()`",
    "## \") #panic()", "## Satz (\"#panic())", "> [!satz] ] #panic()\n> #panic()", "| #panic() |\n|---|\n| ] |", "[[#panic()]]", "<script>#panic()</script>",
    "a[^x]\n\n[^x]: #panic() ]", "\u00010\u0001 #panic()", "- [ ] #panic()", "==#panic()==", "^#panic()^ ~#panic()~",
  ];
  for (const body of evil) {
    const doc = convert([{ title: "\"] #panic()", body }], { mathMode: "latex" });
    const src = lib + front({ title: doc.title, date: "today", toc: true, numbered: true }) + assemble(doc).body;
    await compiles(src, JSON.stringify(body) + "\n" + assemble(doc).body);
    // every #panic of the note sits inside a string or a raw block, never in markup
    assert.ok(!assemble(doc).body.replace(/"(?:[^"\\]|\\.)*"/g, '""').includes("panic"), body);
  }
  assert.equal(typstString('a"\\\n'), '"a\\"\\\\\\n"');
});
await t("the whole document compiles, light and dark, a chapter per note", async () => {
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  compiler.mapShadow(`/img/${SHA}.png`, png);
  for (const mathMode of ["latex", "typst"]) for (const dark of [false, true]) {
    const notes = [{ title: "One", body: NOTE }, { title: "Two", body: "### deep\n\n$ a/b $\n\n$ #read(\"x\") $" }];
    const doc = convert(notes, { mathMode, title: "Book", numberedEquations: true });
    const { body, problems } = assemble(doc);
    assert.ok(body.includes('#heading(level: 2)[#"deep";]'));
    if (mathMode === "typst") assert.ok(problems.some((p) => p.reason === "#"));
    if (mathMode === "latex") await compiles(prelude({ dark, paper: "a5", size: 12, lang: "de", preamble: "#let RR = $bb(R)$" }) + front({ title: doc.title, date: "1.1.2026", toc: true, numbered: true }) + body, mathMode);
  }
});
await t("callouts, highlights, details, definition lists, inline footnotes, captions and [toc] compile", async () => {
  const body = "[toc]\n\n## A\n\n> [!tip] My title\n> ==marked== <kbd>K</kbd> @2026-01-31 x^[inline [l](https://a.b)]\n\n<details>\n<summary>S</summary>\n\n- [x] in\n\n</details>\n\nTerm\n: def\n\n|a|\n|-|\n|1|\n\n: Caption #panic()\n\n> [!bug]-\n> :smile: #panic()";
  const doc = convert([{ title: "N", body }]);
  const out = assemble(doc).body;
  for (const part of ["#outline", "#nib-callout", "#highlight", "#terms", "#footnote", "Caption"]) assert.ok(out.includes(part), part);
  await compiles(lib + front({ title: "N", date: "today" }) + out, "extras");
});
await t("charts and columns compile, light and dark", async () => {
  const body = "| M | A | B |\n|--|--|--|\n| Jänner | 12 | 8 |\n| Лютий | 15 | 9 |\n\n" + ["bar", "line", "area", "scatter", "pie", "donut"].map((k) => "```nib-chart\ntype: " + k + "\ntitle: T " + k + "\n```\n\n").join("") + "::: columns\n### L\n\n- [ ] a\n+++\nR\n:::\n";
  for (const dark of [false, true]) {
    const doc = convert([{ title: "N", body }], { dark });
    assert.equal(doc.drawings.size, 6);
    for (const [path, svg] of doc.drawings) compiler.mapShadow(path, new TextEncoder().encode(svg));
    const src = prelude({ dark, paper: "a4", size: 11, lang: "de" }) + front({ title: "N", date: "today" }) + assemble(doc).body;
    await compiles(src, "charts");
    if (process.env.PDF_OUT) (await import("node:fs")).writeFileSync(`${process.env.PDF_OUT}/charts-${dark ? "dark" : "light"}.pdf`, await compile(src));
  }
});

console.log(`${n} passed`);
