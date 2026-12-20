const constants = { pi: Math.PI, tau: 2 * Math.PI, e: Math.E, phi: (1 + Math.sqrt(5)) / 2 };
const funcs = { ln: Math.log, mod: (a, b) => a % b };
for (const k of "sin cos tan asin acos atan atan2 sinh cosh tanh sqrt cbrt abs exp log log2 log10 floor ceil round sign min max pow".split(
  " ",
))
  funcs[k] = Math[k];
export function check(ok) {
  if (!ok) throw Error("syntax");
}
export function expr(source) {
  check(source.length < 1024);
  let s = source
    .replace(/\\(left|right)\b/g, "")
    .replace(/\\cdot/g, "*")
    .replace(/\\([a-z]+)/g, " $1 ")
    .replace(/\*\*/g, "^")
    .replace(/{/g, "(")
    .replace(/}/g, ")");
  const tokens =
    s
      .match(/\d*\.?\d+(?:[eE][+-]?\d+)?|atan2|log10|log2|[a-zA-Z]+|\S/g)
      ?.flatMap((w) => (/^[xyztuvr]+$/.test(w) ? [...w] : w)) || [];
  let i = 0;
  function take(w) {
    if (tokens[i] === w) {
      i++;
      return true;
    }
  }
  function parse(min = 0, bar = false) {
    let w = tokens[i++],
      node;
    check(w);
    if (w === "-" || w === "+") node = [w === "-" ? "neg" : "pos", parse(3, bar)];
    else if (w === "(" || w === "|") {
      node = parse(0, w === "|");
      check(take(w === "(" ? ")" : "|"));
      if (w === "|") node = ["abs", node];
    } else if (Number.isFinite(+w)) node = [+w];
    else if (Object.hasOwn(constants, w)) node = [constants[w]];
    else if (/^(?:[xyztuvr]|theta)$/.test(w)) node = [w];
    else if (w === "frac") {
      const a = parse(5, bar);
      node = ["/", a, parse(5, bar)];
    } else {
      check(Object.hasOwn(funcs, w));
      node = [w];
      if (take("(")) {
        do node.push(parse());
        while (take(","));
        check(take(")"));
      } else node.push(parse(3, bar));
      check(["min", "max"].includes(w) || node.length === funcs[w].length + 1);
    }
    while (i < tokens.length) {
      let op = tokens[i],
        p = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 4 }[op];
      if (typeof p !== "number") {
        if (!/^[a-z(.\d|]/i.test(op) || (bar && op === "|")) break;
        if (min > 2) break;
        op = "*";
        p = 2;
      } else {
        if (p < min) break;
        i++;
      }
      node = [op, node, parse(p + (op !== "^"), bar)];
    }
    return node;
  }
  const ast = parse();
  check(i === tokens.length);
  return ast;
}
const ops = {
  ...funcs,
  neg: (x) => -x,
  pos: (x) => x,
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "^": (a, b) => a ** b,
};
// Reject nonlinear plane equations before extracting coefficients from basis vectors.
function dependsOnCoordinate([op, ...args]) {
  if (!args.length) return typeof op === "string";
  const terms = args.map(dependsOnCoordinate);
  if (!terms.some(Boolean)) return false;
  check(
    ["+", "-", "neg", "pos"].includes(op) || (op === "*" && !terms.every(Boolean)) || (op === "/" && !terms[1]),
  );
  return true;
}
export function compile(s, vars = "", linear = false) {
  function build([k, ...args]) {
    if (typeof k === "number") return () => k;
    if (!args.length) {
      check(vars.split(" ").includes(k));
      return (env) => env[k];
    }
    const [a, b, ...rest] = args.map(build),
      fn = ops[k];
    return rest.length
      ? (env) => fn(a(env), b(env), ...rest.map((f) => f(env)))
      : b
        ? (env) => fn(a(env), b(env))
        : (env) => fn(a(env));
  }
  const ast = expr(s);
  if (linear) check(dependsOnCoordinate(ast));
  return build(ast);
}
