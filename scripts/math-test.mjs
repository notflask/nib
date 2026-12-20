// Plain-node tests for the LaTeX preamble parser. Run: node scripts/math-test.mjs
import assert from "node:assert/strict";
import { parseLatexMacros as p } from "../web/js/latex-macros.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };

t("newcommand with and without braces", () => {
  const m = p("\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand\\N{\\mathbb{N}}");
  assert.equal(m["\\R"], "\\mathbb{R}");
  assert.equal(m["\\N"], "\\mathbb{N}");
});
t("arguments keep #n", () => {
  const m = p("\\newcommand{\\abs}[1]{\\left|#1\\right|}\n\\newcommand{\\pair}[2]{(#1,#2)}");
  assert.equal(m["\\abs"], "\\left|#1\\right|");
  assert.equal(m["\\pair"], "(#1,#2)");
});
t("renewcommand, providecommand, def, gdef", () => {
  const m = p("\\renewcommand{\\vec}[1]{\\mathbf{#1}}\n\\providecommand{\\x}{x}\n\\def\\y#1{y_{#1}}\n\\gdef\\z{z}");
  assert.equal(m["\\vec"], "\\mathbf{#1}");
  assert.equal(m["\\x"], "x");
  assert.equal(m["\\y"], "y_{#1}");
  assert.equal(m["\\z"], "z");
});
t("DeclareMathOperator and starred form", () => {
  const m = p("\\DeclareMathOperator{\\rank}{rank}\n\\DeclareMathOperator*{\\argmax}{arg\\,max}");
  assert.equal(m["\\rank"], "\\operatorname{rank}");
  assert.equal(m["\\argmax"], "\\operatorname*{arg\\,max}");
});
t("short form := and comments", () => {
  const m = p("% a comment \\newcommand{\\no}{no}\n\\eps := \\varepsilon\n\\sq#1 := #1^2 % trailing");
  assert.equal(m["\\eps"], "\\varepsilon");
  assert.equal(m["\\sq"], "#1^2");
  assert.ok(!("\\no" in m));
});
t("nested braces and escaped braces", () => {
  const m = p("\\newcommand{\\set}[1]{\\left\\{#1\\right\\}}\n\\newcommand{\\f}{\\frac{1}{2}}");
  assert.equal(m["\\set"], "\\left\\{#1\\right\\}");
  assert.equal(m["\\f"], "\\frac{1}{2}");
});
t("garbage input does not throw", () => {
  assert.deepEqual(p(""), {});
  assert.deepEqual(p("\\newcommand"), {});
  assert.deepEqual(p("\\newcommand{\\a}{unclosed"), {});
  assert.deepEqual(p(null), {});
});
console.log(`${n} passed`);
