import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compile } from "../web/js/ext/plot/expr.js";
import { parse, rewrite } from "../web/js/ext/plot/parse.js";
import { paths, march } from "../web/js/ext/plot/sample2d.js";

const value = (s) => compile(s, "x y")({ x: 2, y: 3 });
for (const [input, n] of [
  ["2x+xy+2(x+1)", 16],
  ["x sin(pi/2)", 2],
  ["-2**2+2^3^2", 508],
  ["2^-2", 0.25],
  ["abs(-x)+sqrt(x^2)", 4],
  ["|x-y|", 1],
  ["min(4,3,2)+mod(7,3)", 3],
  [String.raw`\frac{\sqrt{x^{2}}+4}{2}`, 3],
  [String.raw`\sin \left(0.5 \cdot \pi\right)`, 1],
  ["log2(8)+log10(10)+ln(e)", 5],
  ["atan2(0,1)", 0],
])
  assert.ok(Math.abs(value(input) - n) < 1e-10, input);
for (const s of ["", "(", "sin(", "x;alert(1)", "constructor(1)", "x.foo", "sqrt(x,1)", "toString()", "|x", "z"])
  assert.throws(() => value(s), s);
const o = parse("x: -2pi..2pi\ny: 4..0\nbad(x\nsin(x)\npoint (2,3)\nbackground: #123");
assert.deepEqual(o.x, [-2 * Math.PI, 2 * Math.PI]);
assert.deepEqual(o.errors, [2, 3]);
assert.equal(o.items.length, 2);
assert.equal(o.background, "#123");
const line = '  f(x) = x^2 {color: #abc, width: 3, label: "a, #b", dash, hidden}  // keep';
const changed = rewrite(line, { color: "#abcdef", opacity: 0.6, hidden: false });
assert.equal(changed, '  f(x) = x^2 {width: 3, label: "a, #b", dash, color: #abcdef, opacity: 0.6}  // keep');
const it = parse(changed).items[0];
assert.equal(it.color, "#abcdef");
assert.equal(it.opacity, 0.6);
assert.ok(it.dash && !it.hidden);
assert.equal(rewrite(rewrite("x  # keep", { hidden: true }), { hidden: false }), "x  # keep");
for (const [s, pole] of [
  ["tan(x)", Math.PI / 2],
  ["1/x", 0],
]) {
  const runs = paths(parse(s).items[0], [-2, 2], [-4, 4], 100, 50, 101);
  assert.ok(runs.length >= 2);
  assert.ok(runs.every((r) => r[0][0] >= pole || r.at(-1)[0] <= pole));
}
assert.ok(march(({ x, y }) => x * x + y * y - 1, [-2, 2], [-2, 2], 40).length > 50);
const examples = readFileSync(new URL("../vault/Plot examples.md", import.meta.url), "utf8");
const blocks = examples.split("\x60\x60\x60plot\n").slice(1);
assert.ok(blocks.length >= 4);
for (const block of blocks) {
  const model = parse(block.split("\x60\x60\x60")[0]);
  assert.deepEqual(model.errors, [], block);
  for (const i of model.items) if (!i.surface) assert.ok(paths(i, model.x, model.y, 50, 50).length, i.s);
}
assert.deepEqual(parse("plane x^2 + y = 1\nplane through (0,0,0) (1,1,1) (2,2,2)").errors, [1, 2]);
assert.deepEqual(parse("plane 2x - y + z = 1").items[0].normal, [2, -1, 1]);
assert.equal(parse('x^{2} {label: "$x^{2}$"}').items[0].label, "$x^{2}$");
console.log("Plotter tests passed");
