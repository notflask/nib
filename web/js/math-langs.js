// Tokenizers for the inside of a formula, shared by the note editor and the Math settings editor.
import { StreamLanguage } from "@codemirror/language";

/** LaTeX math: \macros, {groups}, ^ _ & operators, numbers, % comments. */
export const latexMath = StreamLanguage.define({
  name: "latex-math",
  startState: () => ({}),
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^%.*/)) return "comment";
    if (stream.match(/^\\(?:begin|end)\b/)) return "keyword";
    if (stream.match(/^\\(?:frac|dfrac|tfrac|sqrt|sum|prod|int|oint|lim|log|ln|sin|cos|tan|exp|min|max|text|mathrm|mathbf|mathbb|mathcal|left|right|cdot|times|infty|partial|nabla)\b/)) return "keyword";
    if (stream.match(/^\\[A-Za-z]+\*?/)) return "atom";
    if (stream.match(/^\\./)) return "escape";
    if (stream.match(/^\d+(?:\.\d+)?/)) return "number";
    if (stream.match(/^[{}[\]()]/)) return "bracket";
    if (stream.match(/^[\^_&=+\-*/<>|,;:!~']/)) return "operator";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "%" } },
});

const TYPST_FUNCS = /^(?:frac|sqrt|root|vec|mat|cases|binom|abs|norm|floor|ceil|round|lr|mid|accent|hat|tilde|dot|bar|arrow|overline|underline|overbrace|underbrace|overbracket|underbracket|overparen|underparen|overshell|undershell|cancel|stretch|class|primes|upright|bold|italic|sans|serif|frak|bb|cal|scr|mono|text|display|inline|script|sscript|op|limits|scripts|attach|sum|product|integral|lim|log|ln|sin|cos|tan|exp|max|min|det|dim|gcd|lcm|mod)\b/;

/** Typst math: functions, symbol names, "strings", #code, ^ _ / operators. */
export const typstMath = StreamLanguage.define({
  name: "typst-math",
  startState: () => ({ block: 0 }),
  token(stream, st) {
    if (st.block) {
      while (!stream.eol()) {
        if (stream.match("*/")) { st.block--; break; }
        if (stream.match("/*")) st.block++; else stream.next();
      }
      return "comment";
    }
    if (stream.eatSpace()) return null;
    if (stream.match("/*")) { st.block = 1; return "comment"; }
    if (stream.match("//")) { stream.skipToEnd(); return "comment"; }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(/^#[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*/)) return "keyword";
    if (stream.match(TYPST_FUNCS)) return stream.peek() === "(" ? "keyword" : "atom";
    if (stream.match(/^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*)+/)) return "atom";    // alpha.alt, arrow.r
    if (stream.match(/^[A-Za-z_][\w]*(?=\()/)) return "keyword";               // any other call
    if (stream.match(/^[A-Za-z]{2,}/)) return "atom";                          // symbol names: alpha, infinity, ...
    if (stream.match(/^\d+(?:\.\d+)?/)) return "number";
    if (stream.match(/^[()[\]{}]/)) return "bracket";
    if (stream.match(/^(?:=>|<=|>=|!=|->|<-|==|[\^_/&=+\-*<>|,;:!'\\])/)) return "operator";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "//", block: { open: "/*", close: "*/" } } },
});
