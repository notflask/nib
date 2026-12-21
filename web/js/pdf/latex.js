// LaTeX math -> Typst math, for the PDF export (which is typeset by Typst even when the notes are written in LaTeX).
// A small recursive parser; no DOM. Whatever it does not know it refuses (Unsupported), and the export then shows
// that formula as its LaTeX source and says so: it never guesses.
//
// The output is safe by construction: letters are separated, every character that means something to Typst is
// escaped, text goes into string literals, and only the function names written here are ever emitted.

export class Unsupported extends Error {}
const no = (what) => { throw new Unsupported(what); };

const MAX_LENGTH = 20000, MAX_DEPTH = 40, MAX_EXPANSIONS = 500;

// ── symbols: LaTeX command -> the Unicode character itself (Typst knows its class and limit behaviour) ──
const pairs = (s) => Object.fromEntries(s.trim().split(/\s+/).map((p) => { const i = p.indexOf(":"); return [p.slice(0, i), p.slice(i + 1)]; }));
const SYMBOLS = pairs(`
alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν
xi:ξ omicron:ο pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω
Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω
sum:∑ prod:∏ coprod:∐ int:∫ iint:∬ iiint:∭ oint:∮ bigcup:⋃ bigcap:⋂ bigvee:⋁ bigwedge:⋀ bigoplus:⨁ bigotimes:⨂ bigsqcup:⨆
pm:± mp:∓ times:× div:÷ cdot:⋅ ast:∗ star:⋆ circ:∘ bullet:∙ oplus:⊕ ominus:⊖ otimes:⊗ odot:⊙ oslash:⊘ dagger:† ddagger:‡
cup:∪ cap:∩ setminus:∖ smallsetminus:∖ sqcup:⊔ sqcap:⊓ uplus:⊎ wedge:∧ land:∧ vee:∨ lor:∨ neg:¬ lnot:¬ triangle:△ diamond:⋄
le:≤ leq:≤ ge:≥ geq:≥ leqslant:⩽ geqslant:⩾ ne:≠ neq:≠ equiv:≡ approx:≈ cong:≅ sim:∼ simeq:≃ propto:∝ ll:≪ gg:≫ doteq:≐
prec:≺ succ:≻ preceq:⪯ succeq:⪰ asymp:≍ triangleq:≜ coloneqq:≔ eqqcolon:≕
in:∈ notin:∉ ni:∋ subset:⊂ supset:⊃ subseteq:⊆ supseteq:⊇ subsetneq:⊊ supsetneq:⊋ sqsubseteq:⊑ sqsupseteq:⊒
emptyset:∅ varnothing:∅ forall:∀ exists:∃ nexists:∄ infty:∞ partial:∂ nabla:∇ aleph:ℵ hbar:ℏ ell:ℓ Re:ℜ Im:ℑ wp:℘
top:⊤ bot:⊥ perp:⟂ parallel:∥ mid:∣ nmid:∤ vdash:⊢ dashv:⊣ models:⊨ vDash:⊨ angle:∠ measuredangle:∡ degree:° prime:′
to:→ rightarrow:→ leftarrow:← gets:← leftrightarrow:↔ Rightarrow:⇒ Leftarrow:⇐ Leftrightarrow:⇔ implies:⟹ impliedby:⟸ iff:⟺
longrightarrow:⟶ longleftarrow:⟵ Longrightarrow:⟹ Longleftarrow:⟸ longleftrightarrow:⟷ Longleftrightarrow:⟺ mapsto:↦ longmapsto:⟼
uparrow:↑ downarrow:↓ Uparrow:⇑ Downarrow:⇓ updownarrow:↕ nearrow:↗ searrow:↘ hookrightarrow:↪ hookleftarrow:↩
twoheadrightarrow:↠ rightharpoonup:⇀ rightleftharpoons:⇌ rightsquigarrow:⇝ leadsto:⇝
ldots:… dots:… cdots:⋯ vdots:⋮ ddots:⋱ dotsc:… dotsb:⋯ therefore:∴ because:∵ square:□ Box:□ blacksquare:∎ qed:∎
checkmark:✓ backslash:\\ flat:♭ sharp:♯ natural:♮ clubsuit:♣ spadesuit:♠ heartsuit:♡ diamondsuit:♢ complement:∁ surd:√
`);
// delimiters usable after \left, \right, \big… and on their own
const DELIMS = pairs("lbrace:{ rbrace:} langle:⟨ rangle:⟩ lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ lvert:| rvert:| lVert:‖ rVert:‖ vert:| Vert:‖ lbrack:[ rbrack:] {:{ }:} |:‖ backslash:\\ uparrow:↑ downarrow:↓");
const FUNCTIONS = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth exp ln log lg lim limsup liminf max min sup inf det dim ker gcd deg arg hom Pr mod".split(" "));
const SPACES = { ",": "thin", ":": "med", ">": "med", ";": "thick", " ": "med", quad: "quad", qquad: "wide", enspace: "space.en", thinspace: "thin", medspace: "med", thickspace: "thick", "\n": "med" };
const ACCENTS = { hat: "hat", widehat: "hat", tilde: "tilde", widetilde: "tilde", bar: "macron", overline: "overline", underline: "underline", vec: "arrow", overrightarrow: "arrow", overleftarrow: "arrow.l", dot: "dot", ddot: "dot.double", dddot: "dot.triple", check: "caron", breve: "breve", acute: "acute", grave: "grave", mathring: "circle" };
const FONTS = { mathbb: "bb", mathcal: "cal", mathscr: "scr", mathfrak: "frak", mathsf: "sans", mathtt: "mono", mathit: "italic", boldsymbol: "bold", bm: "bold", pmb: "bold" };
const UPRIGHT = { mathrm: (x) => x, mathbf: (x) => `bold(${x})`, textrm: (x) => x };
const TEXTS = new Set(["text", "textnormal", "textup", "mbox", "hbox", "textit", "textbf", "texttt", "textsf"]);
// commands that only steer size or line breaking: dropped
const IGNORED = new Set("displaystyle textstyle scriptstyle scriptscriptstyle nonumber notag allowbreak nobreak relax hline left. strut mathstrut protect".split(" "));
const BIG = /^(?:big|Big|bigg|Bigg)[lrm]?$/;
const MATRICES = { matrix: "#none", smallmatrix: "#none", pmatrix: '"("', bmatrix: '"["', Bmatrix: '"{"', vmatrix: '"|"', Vmatrix: '"‖"' };
const LINES = new Set(["aligned", "align", "align*", "split", "gathered", "gather", "gather*", "eqnarray", "eqnarray*", "multline", "multline*", "equation", "equation*", "alignedat"]);

// every character that could be syntax in Typst math
const SPECIAL = /[#$"\\_^&()[\]{},;:/|'`@~]/;
// vertical bars are fences around their content (|x|, ‖v‖), not relations with space on both sides
const lit = (c) => (c === "|" || c === "‖" ? `class("normal", ${c === "|" ? "\\|" : c})` : SPECIAL.test(c) ? "\\" + c : c);
export const typstString = (s) => '"' + String(s).replace(/[\u0000-\u0008\u000b-\u001f]/g, "").replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n").replace(/\t/g, "\\t") + '"';

function tokenize(src) {
  const out = [];
  for (let i = 0; i < src.length; ) {
    const c = String.fromCodePoint(src.codePointAt(i));
    if (c === "%") { const n = src.indexOf("\n", i); i = n < 0 ? src.length : n; continue; }
    if (c === "\\") {
      const m = /^\\([A-Za-z]+\*?|[\s\S])/.exec(src.slice(i));
      if (!m) no("\\");
      out.push({ t: "cmd", v: m[1] });
      i += m[0].length;
      continue;
    }
    if (/\s/.test(c)) { const m = /^\s+/.exec(src.slice(i)); out.push({ t: "ws", v: " " }); i += m[0].length; continue; }
    out.push({ t: c === "{" || c === "}" ? c : "ch", v: c });
    i += c.length;
  }
  return out;
}

/** macros: the table parseLatexMacros() makes of the user's preamble ({ "\\R": "\\mathbb{R}" }). */
export function latexToTypst(source, macros = {}) {
  if (source.length > MAX_LENGTH) no("too long");
  const toks = tokenize(source);
  let pos = 0, depth = 0, expansions = 0;
  const skip = () => { while (toks[pos]?.t === "ws") pos++; };
  const peek = () => { skip(); return toks[pos]; };
  const next = () => { skip(); return toks[pos++]; };
  const is = (tok, t, v) => tok && tok.t === t && (v === undefined || tok.v === v);

  /** The tokens of the next argument, braces removed (not parsed). */
  function rawArg() {
    const first = next();
    if (!first) no("missing argument");
    if (first.t !== "{") return [first];
    const start = pos;
    for (let d = 1; pos < toks.length; pos++) {
      if (toks[pos].t === "{") d++;
      else if (toks[pos].t === "}" && --d === 0) return toks.slice(start, pos++);
    }
    return no("unbalanced braces");
  }
  const plain = (list) => list.map((t) => (t.t === "cmd" ? (/^[{}$%&#_ ]$/.test(t.v) ? t.v : t.v === "," || t.v === "quad" ? " " : no("\\" + t.v + " in text")) : t.v === "~" ? " " : t.v === "$" ? no("math inside text") : t.v)).join("");

  /** A user macro: its body, with #1… replaced by the arguments, is put in front of the input. */
  function expand(body) {
    if (++expansions > MAX_EXPANSIONS || toks.length > MAX_LENGTH) no("recursive macro");
    const n = Math.max(0, ...[...body.matchAll(/#(\d)/g)].map((m) => +m[1]));
    const args = [];
    for (let i = 0; i < n; i++) args.push(rawArg());
    const b = tokenize(body), out = [];
    for (let i = 0; i < b.length; i++) {
      if (b[i].v === "#" && b[i].t === "ch" && /^\d$/.test(b[i + 1]?.v || "")) { out.push({ t: "{", v: "{" }, ...(args[+b[i + 1].v - 1] || []), { t: "}", v: "}" }); i++; }
      else out.push(b[i]);
    }
    toks.splice(pos, 0, ...out);
  }

  const join = (list) => list.filter(Boolean).join(" ") || '""';
  const arg = () => {
    const t = peek();
    if (!t) return no("missing argument");
    if (t.t === "{") { pos++; const inner = list((x) => x.t === "}"); if (!is(next(), "}")) no("unbalanced braces"); return join(inner); }
    return join(list(null, true));
  };
  const optional = () => {
    if (!is(peek(), "ch", "[")) return null;
    pos++;
    const inner = list((x) => x.t === "ch" && x.v === "]");
    if (!is(next(), "ch", "]")) no("unbalanced brackets");
    return join(inner);
  };
  const delimiter = () => {
    const t = next();
    if (!t) return no("missing delimiter");
    if (t.t === "cmd") return DELIMS[t.v] ?? no("\\" + t.v + " as delimiter");
    return t.v === "." ? "" : t.v === "<" ? "⟨" : t.v === ">" ? "⟩" : t.v;
  };

  /**
   * Atoms until `stop(token)` (the stopping token stays). `one`: a single atom (an argument without braces).
   * Sub- and superscripts and primes are attached to the atom before them.
   */
  function list(stop, one = false) {
    if (++depth > MAX_DEPTH) no("nested too deeply");
    const atoms = [];   // { s, sub, sup, primes }
    const push = (s) => atoms.push({ s });
    const last = () => atoms[atoms.length - 1] || (push('""'), atoms[0]);
    for (let t; (t = peek()); ) {
      if (stop?.(t) || (!one && (t.t === "}" || is(t, "cmd", "end") || is(t, "cmd", "right")))) break;
      if (one && atoms.length) break;
      pos++;
      if (t.t === "{") {
        const inner = list((x) => x.t === "}");
        if (!is(next(), "}")) no("unbalanced braces");
        push(join(inner));
      } else if (t.t === "}") no("unbalanced braces");
      else if (t.t === "ch") {
        const c = t.v;
        if (c === "_" || c === "^") {
          const a = last(), key = c === "_" ? "sub" : "sup";
          if (a[key] !== undefined) no("double " + (c === "_" ? "subscript" : "superscript"));
          a[key] = arg();
        } else if (c === "'") { const a = last(); a.primes = (a.primes || "") + "'"; }
        else if (c === "&") push("&");
        else if (c === "~") push("space.nobreak");
        else if (c === "#") no("#");
        else if (/\d/.test(c) && !one) {
          let n = c;
          while (toks[pos]?.t === "ch" && (/\d/.test(toks[pos].v) || (toks[pos].v === "." && /\d/.test(toks[pos + 1]?.v || "")))) n += toks[pos++].v;
          push(n);
        } else push(c === "-" ? "−" : lit(c));
      } else command(t.v, push, last, atoms);
    }
    depth--;
    return atoms.map((a) => {
      let s = a.s + (a.primes || "");
      const script = (x) => (/^(?:[\p{L}]|\d+)$/u.test(x) ? x : `(${x})`);
      if (a.sub !== undefined) s += "_" + script(a.sub);
      if (a.sup !== undefined) s += "^" + script(a.sup);
      return s;
    });
  }

  /** Rows of cells up to \end{name}. */
  function environment(name) {
    const rows = [[]];
    for (;;) {
      rows[rows.length - 1].push(join(list((x) => (x.t === "ch" && x.v === "&") || (x.t === "cmd" && x.v === "\\"))));
      const t = next();
      if (!t) no("missing \\end{" + name + "}");
      if (t.t === "ch") continue;
      if (t.v === "\\") { optional(); rows.push([]); continue; }
      if (t.v === "end") { if (plain(rawArg()) !== name) no("mismatched \\end"); break; }
      no("\\" + t.v);
    }
    const tail = rows[rows.length - 1];
    if (rows.length > 1 && tail.length === 1 && tail[0] === '""') rows.pop();
    return rows;
  }
  const lines = (rows) => rows.map((r) => r.join(" & ")).join(" \\ ");

  function command(name, push, last, atoms) {
    if (Object.hasOwn(macros, "\\" + name)) return expand(macros["\\" + name]);
    if (Object.hasOwn(SYMBOLS, name)) return push(lit(SYMBOLS[name]));
    if (FUNCTIONS.has(name)) return push(name);
    if (Object.hasOwn(SPACES, name)) return push(SPACES[name]);
    if (IGNORED.has(name)) return;
    if (Object.hasOwn(ACCENTS, name)) return push(`${ACCENTS[name]}(${arg()})`);
    if (Object.hasOwn(FONTS, name)) return push(`${FONTS[name]}(${arg()})`);
    if (Object.hasOwn(UPRIGHT, name)) {
      const saved = pos, raw = rawArg();
      if (raw.every((x) => x.t === "ws" || (x.t === "ch" && /[\p{L}\p{N} .\-]/u.test(x.v)))) return push(UPRIGHT[name](`upright(${typstString(plain(raw))})`));
      pos = saved;
      return push(UPRIGHT[name](`upright(${arg()})`));
    }
    if (TEXTS.has(name)) {
      const s = typstString(plain(rawArg()));
      return push(name === "textbf" ? `bold(upright(${s}))` : name === "textit" ? `italic(${s})` : name === "texttt" ? `mono(${s})` : s);
    }
    if (Object.hasOwn(DELIMS, name)) return push(lit(DELIMS[name]));
    if (BIG.test(name)) { const d = delimiter(); return d && push(lit(d)); }
    switch (name) {
      case "frac": case "cfrac": return push(`frac(${arg()}, ${arg()})`);
      case "dfrac": return push(`display(frac(${arg()}, ${arg()}))`);
      case "tfrac": return push(`inline(frac(${arg()}, ${arg()}))`);
      case "binom": case "dbinom": case "tbinom": return push(`binom(${arg()}, ${arg()})`);
      case "sqrt": { const n = optional(); return push(n === null ? `sqrt(${arg()})` : `root(${n}, ${arg()})`); }
      case "overbrace": case "underbrace": {
        const body = arg(), mark = name === "overbrace" ? "^" : "_";
        if (is(peek(), "ch", mark)) { pos++; return push(`${name}(${body}, ${arg()})`); }
        return push(`${name}(${body})`);
      }
      case "overset": case "stackrel": { const a = arg(); return push(`limits(${arg()})^(${a})`); }
      case "underset": { const a = arg(); return push(`limits(${arg()})_(${a})`); }
      case "xrightarrow": case "xleftarrow": {
        const below = optional(), above = arg();
        return push(`limits(stretch(${name === "xrightarrow" ? "→" : "←"}, size: #200%))${below === null ? "" : `_(${below})`}^(${above})`);
      }
      case "operatorname": case "operatorname*": return push(`op(${typstString(plain(rawArg()))}${name.endsWith("*") ? ", limits: #true" : ""})`);
      case "limits": case "nolimits": { const a = last(); a.s = `${name === "limits" ? "limits" : "scripts"}(${a.s})`; return; }
      case "pmod": return push(`quad \\( mod med ${arg()} \\)`);
      case "bmod": return push("med mod med");
      case "boxed": return push(`#box(stroke: 0.5pt, inset: 3pt, baseline: 3pt)[$${arg()}$]`);
      case "phantom": return push(`#hide[$${arg()}$]`);
      case "color": rawArg(); return;
      case "textcolor": rawArg(); return push(arg());
      case "label": rawArg(); return;
      case "!": return push("#h(-0.17em)");
      case "substack": {
        if (!is(next(), "{")) no("\\substack");
        const rows = [];
        for (;;) {
          rows.push(join(list((x) => x.t === "}" || (x.t === "cmd" && x.v === "\\"))));
          const t = next();
          if (is(t, "}")) break;
          if (!is(t, "cmd", "\\")) no("\\substack");
        }
        return push(rows.join(" \\ "));
      }
      case "not": {
        const t = next(), k = t?.t === "cmd" ? SYMBOLS[t.v] : t?.v;
        const negated = { "=": "≠", "∈": "∉", "∋": "∌", "≡": "≢", "⊂": "⊄", "⊃": "⊅", "⊆": "⊈", "⊇": "⊉", "∃": "∄", "∼": "≁", "≈": "≉", "⇒": "⇏", "⇔": "⇎", "→": "↛", "∣": "∤", "<": "≮", ">": "≯", "≤": "≰", "≥": "≱" }[k];
        return push(negated || no("\\not"));
      }
      case "left": {
        const open = delimiter();
        const inner = list((x) => x.t === "cmd" && x.v === "right");
        if (!is(next(), "cmd", "right")) no("\\left without \\right");
        const close = delimiter();
        return push(`lr(${[open && lit(open), ...inner, close && lit(close)].filter(Boolean).join(" ") || '""'})`);
      }
      case "middle": { const d = delimiter(); return d && push(`mid(${lit(d)})`); }
      case "begin": {
        const env = plain(rawArg());
        if (Object.hasOwn(MATRICES, env)) {
          const rows = environment(env);
          const delim = MATRICES[env];
          return push(`${env === "smallmatrix" ? "inline" : "display"}(mat(delim: ${delim.startsWith("#") ? delim : "#" + delim}, ${rows.map((r) => r.join(", ")).join("; ")}))`);
        }
        if (env === "cases" || env === "dcases") return push(`display(cases(${environment(env).map((r) => r.join(" & ")).join(", ")}))`);
        if (env === "array") { rawArg(); return push(`mat(delim: #none, ${environment(env).map((r) => r.join(", ")).join("; ")})`); }
        if (LINES.has(env)) { if (env === "alignedat") rawArg(); return push(lines(environment(env))); }
        return no("\\begin{" + env + "}");
      }
      case "\\": optional(); return push("\\ ");
      case "{": case "}": return push("\\" + name);
      case "%": case "&": case "#": case "$": case "_": return push(name === "%" ? "%" : "\\" + name);
      default: return no("\\" + name);
    }
  }

  const out = list(null);
  if (peek()) no(toks[pos].t === "cmd" ? "\\" + toks[pos].v : "unbalanced braces");
  return out.join(" ") || '""';
}

/**
 * Typst math from a note, checked before it goes into the document: a formula must not be able to run code.
 * In math, code starts with `#`; `$` would end the formula; `std.` and `image(` reach the standard library.
 * Returns the reason it is refused, or null.
 */
export function typstMathProblem(expr) {
  if (expr.length > MAX_LENGTH) return "too long";
  // the two harmless uses of # that notes have: a length (#h(1em)) and a symbol (#sym.arrow)
  const rest = expr.replace(/#[hv]\(\s*-?[\d.]+(?:em|pt|mm|cm)\s*\)|#sym(?:\.[a-z]+)+/g, " ");
  for (const m of rest.matchAll(/(\\*)([#$])/g)) if (m[1].length % 2 === 0) return m[2];
  const call = /(?<!\p{L})std\s*\.|(?<!\p{L})image\s*\(/u.exec(rest);
  if (call) return call[0];
  if (/(?<!\\)(?:\\\\)*\\$/.test(expr)) return "\\";
  return null;
}
