// Parses the user's LaTeX preamble into a KaTeX macro table. Pure string work, no DOM.

/** Reads a balanced {...} group starting at s[i] === "{". Returns [content, indexAfter] or null. */
function group(s, i) {
  if (s[i] !== "{") return null;
  let d = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") { j++; continue; }
    if (c === "{") d++;
    else if (c === "}" && --d === 0) return [s.slice(i + 1, j), j + 1];
  }
  return null;
}
const skipWs = (s, i) => { while (i < s.length && /\s/.test(s[i])) i++; return i; };

/**
 * Turns a LaTeX preamble into a KaTeX macro table. Understands \newcommand, \renewcommand, \providecommand,
 * \def, \DeclareMathOperator(*) and the short form `\name := replacement`, one per line.
 */
export function parseLatexMacros(text) {
  const macros = {};
  const src = String(text || "").replace(/(^|[^\\])%.*$/gm, "$1");
  const name = (i) => {
    i = skipWs(src, i);
    let m = /^\{\s*(\\[A-Za-z@]+|\\.)\s*\}/.exec(src.slice(i));
    if (m) return [m[1], i + m[0].length];
    m = /^(\\[A-Za-z@]+|\\.)/.exec(src.slice(i));
    return m ? [m[1], i + m[0].length] : null;
  };
  const re = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator|def|gdef)(\*?)/g;
  let m;
  while ((m = re.exec(src))) {
    const nm = name(re.lastIndex);
    if (!nm) continue;
    const macro = nm[0];
    let i = nm[1];
    if (m[1] === "DeclareMathOperator") {
      const g = group(src, skipWs(src, i));
      if (g) { macros[macro] = `\\operatorname${m[2] ? "*" : ""}{${g[0]}}`; re.lastIndex = g[1]; }
      continue;
    }
    if (m[1] === "def" || m[1] === "gdef") {
      const a = /^(#\d)+/.exec(src.slice(i));
      if (a) i += a[0].length;
    } else {
      i = skipWs(src, i);
      const a = /^\[(\d)\]/.exec(src.slice(i));
      if (a) i += a[0].length;
    }
    const g = group(src, skipWs(src, i));
    if (!g) continue;
    macros[macro] = g[0]; // KaTeX reads the argument count from the #n in the body
    re.lastIndex = g[1];
  }
  for (const line of src.split("\n")) {
    const s = /^\s*(\\[A-Za-z@]+)((?:#\d)*)\s*:=\s*(.+?)\s*$/.exec(line);
    if (s) macros[s[1]] = s[3];
  }
  return macros;
}
