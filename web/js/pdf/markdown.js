// Markdown -> Typst, for the PDF export. Pure (no DOM), so node can test it.
//
// Note text never becomes Typst code: every piece of it is written as a string literal inside a function call
// (#"…"), so nothing in a note is ever read as markup. Only two things are written as source: math, after it has
// been checked (latex.js), and the fixed function names below. Formulas are left as placeholders until assemble(),
// because the caller first has to find out which of them Typst accepts.
import { redactCards } from "../ext/card-model.js";
import { formatDate, formatNumber, parseTable, safeUrl, tableData } from "../ext/table-model.js";
import { staticChart } from "../ext/chart-svg.js";
import { Marked } from "marked";
import { blockStart, blockMath, inlineMath } from "../math-syntax.js";
import { arrange, blockExtensions, inlineExtensions, inlineFootnote, TEXT as CALLOUT } from "../md-ext.js";
import { latexToTypst, typstMathProblem, typstString as str, Unsupported } from "./latex.js";

// ── theorem-like boxes: the words that open one, in a heading or a callout ──
const KINDS = {
  theorem: "theorem satz теорема", lemma: "lemma лемма лема", proposition: "proposition твердження утверждение предложение",
  corollary: "corollary korollar folgerung наслідок следствие", definition: "definition означення визначення определение",
  example: "example beispiel приклад пример", remark: "remark note bemerkung anmerkung зауваження замечание",
  exercise: "exercise aufgabe übung вправа упражнение задача задание", solution: "solution lösung розв'язання розвязання решение",
  proof: "proof beweis доведення доказательство",
};
const WORDS = new Map(Object.entries(KINDS).flatMap(([kind, words]) => words.split(" ").map((w) => [w, kind])));

/** "Satz", "Satz 2.1 (Pythagoras)", "Definition: Gruppe", "Beweis." -> { kind, word, number, name }, else null. */
export function boxTitle(text) {
  const m = /^\s*([\p{L}'’]+)(?:\s+(\d+(?:\.\d+)*))?\s*(?:\(([^()]*(?:\([^()]*\))?[^()]*)\)\s*[.:]?|[:—–]\s*(.*?)|[.:])?\s*$/u.exec(text);
  const kind = m && WORDS.get(m[1].toLowerCase().replace("’", "'"));
  return kind ? { kind, word: m[1][0].toUpperCase() + m[1].slice(1), number: m[2] || "", name: (m[3] ?? m[4] ?? "").trim() } : null;
}

// ── parsing ──
function lexer(typstMode) {
  const m = new Marked({ gfm: true, breaks: false });
  m.use({
    extensions: [
      { name: "mathBlock", level: "block", start: (src) => { const i = blockStart(src, typstMode); return i < 0 ? undefined : i; },
        tokenizer(src) { const t = blockMath(src, typstMode); return t && { type: "mathBlock", ...t }; } },
      { name: "math", level: "inline", start: (src) => { const i = src.indexOf("$"); return i < 0 ? undefined : i; },
        tokenizer(src) { const t = inlineMath(src, typstMode); return t && { type: "math", ...t }; } },
      { name: "wikilink", level: "inline", start: (src) => { const i = src.indexOf("[["); return i < 0 ? undefined : i; },
        tokenizer(src) { const t = /^\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(src); return t ? { type: "wikilink", raw: t[0], label: (t[2] || t[1]).trim() } : undefined; } },
      { name: "fnref", level: "inline", start: (src) => { const i = src.indexOf("[^"); return i < 0 ? undefined : i; },
        tokenizer(src) { const t = /^\[\^([^\s\]]+)\]/.exec(src); return t ? { type: "fnref", raw: t[0], id: t[1] } : undefined; } },
      { name: "sup", level: "inline", start: (src) => { const i = src.indexOf("^"); return i < 0 ? undefined : i; },
        tokenizer(src) { const t = /^\^([^\s^]+)\^/.exec(src); return t ? { type: "sup", raw: t[0], text: t[1] } : undefined; } },
      { name: "sub", level: "inline", start: (src) => { const i = src.indexOf("~"); return i < 0 ? undefined : i; },
        tokenizer(src) { const t = /^~([^\s~]+)~(?!~)/.exec(src); return t ? { type: "sub", raw: t[0], text: t[1] } : undefined; } },
      // the preview's extras (md-ext.js); emoji stay :shortcodes: since the lecture fonts have no emoji
      ...blockExtensions, ...inlineExtensions.filter((x) => x.name !== "emoji"), inlineFootnote,
    ],
  });
  return (src) => arrange(m.lexer(src));
}

/** Takes the footnote definitions out of the text (not inside code fences). */
export function takeFootnotes(md) {
  const defs = new Map(), out = [], lines = md.split("\n");
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) { if (!fence) fence = f[1]; else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = ""; }
    const d = !fence && !f && /^\[\^([^\s\]]+)\]:[ \t]*(.*)$/.exec(line);
    if (!d) { out.push(line); continue; }
    const body = [d[2]];
    while (i + 1 < lines.length && /^(?: {2,}|\t)\S/.test(lines[i + 1])) body.push(lines[++i].trim());
    defs.set(d[1], body.join(" ").trim());
  }
  return { body: out.join("\n"), defs };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", copy: "©", rarr: "→", larr: "←", times: "×" };
const decode = (s) => s.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (all, e) => {
  if (e[0] !== "#") return ENTITIES[e] ?? all;
  const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});

/** A run of note text. Quotes become smart quotes, everything else is a string literal. */
function words(s) {
  return decode(s).replace(/\s*\n\s*/g, " ").split(/(["'])/).map((part) =>
    part === '"' ? "#smartquote();" : part === "'" ? "#smartquote(double: false);" : part ? `#${str(part)};` : "").join("");
}

const ATTACHMENT = /^(?:\.\.\/)*\.attachments\/([a-f0-9]{64}\.(?:png|jpg|gif|webp|svg))$/;
const SIZE = /^(?:w:(\d{1,5}%?)(?:\s+h:\d{1,5})?|h:\d{1,5})$/;
// <nib-annot> marks an annotated passage in an export that asked for them: underlined, unlike ==highlighted== words
const HL = { "<nib-annot>": "#underline(stroke: 1.6pt + rgb(\"#d98c00\"), offset: 2.5pt, evade: false)[", "<mark>": "#highlight[", "<sub>": "#sub[", "<sup>": "#super[", "<kbd>": "#box(stroke: 0.5pt + nib-line, inset: (x: 2pt), outset: (y: 2pt), radius: 2pt)[" };

const textOf = (tokens) => (tokens || []).map((t) => (t.tokens ? textOf(t.tokens) : t.label || (t.type === "math" ? t.raw : t.text || ""))).join("");

/**
 * notes: [{ title, body }]. One note gives a document titled after it; several give one document with a chapter
 * per note (options.title names it).
 * options: { mathMode: "latex" | "typst", macros, numberedEquations, boxHeadings, title,
 *            drawing(lang, code) -> svg string | null }
 * Returns { title, body, formulas: [{ src, typ, problem, display, num, tag }], images: Set, drawings: Map, unrendered: Set }.
 */
export function convert(notes, options = {}) {
  const typstMode = options.mathMode === "typst";
  const lex = lexer(typstMode);
  const doc = { formulas: [], images: new Set(), drawings: new Map(), unrendered: new Set() };
  const chapters = notes.length > 1;
  let footnotes = 0;
  let ctxBody = "";   // the note being converted: a chart reads its tables

  function formula(t, display) {
    let src = t.expr, typ = null, problem = null, tag = "";
    const found = /\\tag\*?\{([^{}]*)\}/.exec(src);
    let expr = src;
    if (found && !typstMode) { tag = found[1]; expr = src.replace(found[0], ""); }
    const num = display && options.numberedEquations && !t.unnumbered && !tag && !/\\nonumber\b|\\notag\b/.test(src);
    if (typstMode) {
      problem = typstMathProblem(expr, options.preamble);
      if (!problem) typ = expr;
    } else {
      try { typ = latexToTypst(expr, options.macros); } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
        problem = e.message;
      }
    }
    doc.formulas.push({ src, typ, problem, display, num: !!num, tag });
    return `\u0001${doc.formulas.length - 1}\u0001`;
  }

  function image(t) {
    const href = t.href || "";
    const name = ATTACHMENT.exec(href)?.[1];
    const size = SIZE.exec(t.title || "") || SIZE.exec(t.text || "");
    const alt = SIZE.test(t.text || "") ? "" : t.text || "";
    if (!name) {
      const label = words(alt || href.slice(0, 80));
      return /^https?:\/\//i.test(href) ? `#link(${str(href)})[${label}];` : label;
    }
    doc.images.add(name);
    const w = size?.[1];
    const width = !w ? "auto" : w.endsWith("%") ? `${Math.min(100, parseInt(w, 10))}%` : `${(Number(w) * 0.75).toFixed(1)}pt`;
    return `#nib-image(${str("/img/" + name)}, ${width}, ${str(alt)});`;
  }

  function inline(tokens, ctx) {
    let out = "";
    const open = [];
    for (const t of tokens || []) {
      switch (t.type) {
        case "text": out += t.tokens ? inline(t.tokens, ctx) : words(t.text); break;
        case "escape": out += words(t.text); break;
        case "strong": out += `#strong[${inline(t.tokens, ctx)}];`; break;
        case "em": out += `#emph[${inline(t.tokens, ctx)}];`; break;
        case "del": out += `#strike[${inline(t.tokens, ctx)}];`; break;
        case "codespan": out += `#raw(${str(decode(t.text))});`; break;
        case "br": out += "#linebreak();"; break;
        case "link": {
          const inner = inline(t.tokens, ctx);
          out += /^(https?:\/\/|mailto:)/i.test(t.href || "") ? `#link(${str(t.href)})[${inner}];` : inner;
          break;
        }
        case "image": out += image(t); break;
        case "wikilink": out += words(t.label); break;
        case "math": out += formula(t, false); break;
        case "highlight": out += `#highlight[${inline(t.tokens, ctx)}];`; break;
        case "dueDate": out += words("@" + t.date); break;
        case "inlineFootnote": {
          const inside = inline(lex(t.text)[0]?.tokens, { ...ctx, defs: new Map() });
          footnotes++;
          out += `#footnote[${inside}];`;
          break;
        }
        case "sup": out += `#super[${words(t.text)}];`; break;
        case "sub": out += `#sub[${words(t.text)}];`; break;
        case "fnref": {
          const def = ctx.defs.get(t.id);
          if (def === undefined) { out += words(t.raw); break; }
          const seen = ctx.used.get(t.id);
          if (seen) { out += `#footnote(<${seen}>);`; break; }
          const label = `nfn-${++footnotes}`;
          ctx.used.set(t.id, label);
          // a definition may not point at itself
          const inside = inline(lex(def)[0]?.tokens, { ...ctx, defs: new Map() });
          out += `#footnote[${inside}]<${label}>`;
          break;
        }
        case "html": {
          const tag = t.text.trim().toLowerCase();
          if (HL[tag]) { open.push(tag.slice(1)); out += HL[tag]; }
          else if (tag.startsWith("</") && tag.slice(2) === open[open.length - 1]) { open.pop(); out += "];"; }
          else if (/^<br\s*\/?>$/.test(tag)) out += "#linebreak();";
          else out += words(t.text.replace(/<!--[\s\S]*?-->/g, ""));
          break;
        }
        default: out += words(t.text || t.raw || "");
      }
    }
    return out + "];".repeat(open.length);
  }

  function code(t) {
    const lang = /^[^\s{]*/.exec((t.lang || "").trim())[0].toLowerCase();
    if (lang === "nib-draw") {
      const svg = options.drawing?.(lang, t.text);
      if (svg) {
        const path = `/img/drawing-${doc.drawings.size + 1}.svg`;
        doc.drawings.set(path, svg);
        return `#nib-image(${str(path)}, auto, "");`;
      }
    }
    if (lang === "nib-chart") {
      const svg = staticChart(t.text, ctxBody, { dark: options.dark });
      if (svg) {
        const path = `/img/chart-${doc.drawings.size + 1}.svg`;
        doc.drawings.set(path, svg.replace(/font-family="[^"]*"/g, 'font-family="New Computer Modern"').replace(' style="max-width:100%;height:auto"', ""));
        return `#nib-image(${str(path)}, auto, "");`;
      }
    }
    if (lang === "nib-table") {
      const out = database(t.text);
      if (out) return out;
    }
    if (["mermaid", "nib-draw", "plot", "nib-plot", "plot3d"].includes(lang)) doc.unrendered.add(lang);
    return `#raw(${str(lang === "nib-draw" ? redactCards(t.text) : t.text)}, block: true${/^[\w+#.-]+$/.test(lang) ? `, lang: ${str(lang)}` : ""});`;
  }

  function list(t, ctx) {
    const tasks = t.items.every((i) => i.task);
    const items = t.items.map((item) => {
      const box = item.task ? `#nib-task(${!!item.checked});` : "";
      return `[${box}${blocks(item.tokens.filter((x) => x.type !== "checkbox"), { ...ctx, nested: true, tight: !t.loose })}]`;
    });
    const head = t.ordered ? `#enum(tight: ${!t.loose}, start: ${Math.max(0, Number(t.start) || 1)}` : `#list(tight: ${!t.loose}${tasks ? ", marker: none" : ""}`;
    return `${head}, ${items.join(", ")});`;
  }

  function table(t, ctx) {
    const align = t.align.map((a) => a || "left");
    const cells = (row) => row.map((c) => `[${inline(c.tokens, ctx)}]`).join(", ");
    const caption = t.caption ? `\n#align(center, text(0.9em)[${inline(t.caption, ctx)}]);` : "";
    return `#nib-table((${align.join(", ")},), (${cells(t.header)},), (${t.rows.map((r) => cells(r)).join(", ")}${t.rows.length ? "," : ""}));${caption}`;
  }

  /** A ```nib-table block as a real table: visible columns, every row, in the view's sort order. */
  function database(source) {
    const r = parseTable(source);
    if (r.error || r.blank) return null;
    const m = { ...r.model, view: r.model.view && { sort: r.model.view.sort } };
    const data = tableData(m);
    const cols = data.columns.filter((c) => !c.hidden);
    if (!cols.length) return null;
    const show = (col, v) => {
      if (col.type === "checkbox") return `#nib-task(${v});`;
      if (v === null) return "";
      if (col.type === "number") return words(formatNumber({ fmt: col.format, dec: col.decimals ?? undefined }, v));
      if (col.type === "url" && safeUrl(v)) return `#link(${str(safeUrl(v))})[${words(v)}];`;
      return words(col.type === "date" ? formatDate(v) : [].concat(v).join(", "));
    };
    const row = (cells) => `(${cells.map((c) => `[${c}]`).join(", ")},)`;
    const name = data.name ? `#block(sticky: true)[#strong[${words(data.name)}];];` : "";
    return `${name}#nib-table((${cols.map((c) => (c.type === "number" ? "right" : "left")).join(", ")},), ${row(cols.map((c) => words(c.name)))}, (${data.rows.map((x) => cols.map((c) => `[${show(c, x.values[c.id])}]`).join(", ")).join(", ")}${data.rows.length ? "," : ""}));`;
  }

  const boxed = (box, title, body) =>
    `#nib-box(${str(box.kind)}, ${str(box.word)}, ${box.number ? str(box.number) : "auto"}, [${title}])[\n${body}\n];`;

  /** A blockquote that starts with [!type] is a callout. */
  function quote(t, ctx) {
    const inner = t.text || "";
    const m = /^\[!([\p{L}'’]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/u.exec(inner);
    if (!m) return `#quote(block: true)[\n${blocks(t.tokens, { ...ctx, nested: true })}\n];`;
    const word = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    const kind = WORDS.get(m[1].toLowerCase()) || "remark";
    const body = lex(inner.slice(m[0].length));
    return boxed({ kind, word, number: "" }, m[2].trim() ? inline(lex(m[2].trim())[0]?.tokens, ctx) : "", blocks(body, { ...ctx, nested: true }));
  }

  function block(t, ctx) {
    switch (t.type) {
      case "heading": return ctx.nested
        ? `#block[#strong[${inline(t.tokens, ctx)}]];`
        : `#heading(level: ${Math.min(6, Math.max(1, t.depth + ctx.shift))})[${inline(t.tokens, ctx)}];`;
      case "paragraph": {
        const only = t.tokens.length === 1 && t.tokens[0].type === "image";
        return only ? `#align(center)[${inline(t.tokens, ctx)}];` : inline(t.tokens, ctx);
      }
      case "text": return inline(t.tokens || [t], ctx);
      case "code": return code(t);
      case "blockquote": return quote(t, ctx);
      case "callout": case "details": {
        const given = t.type === "callout" ? t.titleTokens : t.summaryTokens;
        const title = given.length ? inline(given, ctx) : words(t.type === "callout" ? CALLOUT[t.kind] : CALLOUT.details);
        return `#nib-callout([${title}])[\n${blocks(t.tokens, { ...ctx, nested: true })}\n];`;
      }
      case "columns": return `#grid(columns: (${"1fr, ".repeat(t.cols.length)}), gutter: 1.6em, ${t.cols.map((c) => `[\n${blocks(c.tokens, { ...ctx, nested: true })}\n]`).join(", ")});`;
      case "deflist": return `#terms(${t.items.map((x) => `terms.item([${inline(x.term, ctx)}], [${x.defs.map((d) => inline(d, ctx)).join("#parbreak();")}])`).join(", ")});`;
      case "toc": return "#outline(depth: 3, indent: auto);";
      case "list": return list(t, ctx);
      case "table": return table(t, ctx);
      case "hr": return "#nib-rule();";
      case "mathBlock": return formula(t, true);
      case "html": return words(t.text.replace(/<!--[\s\S]*?-->/g, "").trim());
      case "space": case "def": return "";
      default: return words(t.raw || "");
    }
  }

  /** Blocks in order. A heading such as "Beweis" opens a box that runs to the next heading or horizontal rule. */
  function blocks(tokens, ctx) {
    const out = [];
    let box = null;
    const close = () => {
      if (box) out.push(boxed(box.info, box.title, box.body.join("\n\n")));
      box = null;
    };
    for (const t of tokens) {
      if (t.type === "space" || t.type === "def") continue;
      const info = !ctx.nested && options.boxHeadings !== false && t.type === "heading" ? boxTitle(textOf(t.tokens)) : null;
      if (info) {
        close();
        box = { info, title: info.name ? inline(lex(info.name)[0]?.tokens, ctx) : "", body: [] };
        continue;
      }
      if (box && (t.type === "heading" || t.type === "hr")) { close(); if (t.type === "hr") continue; }
      const piece = block(t, ctx);
      if (piece) (box ? box.body : out).push(piece);
    }
    close();
    // a tight list item keeps its sublist on the next line, not in a new paragraph
    return out.join(ctx.tight ? "\n" : "\n\n");
  }

  const clean = (s) => String(s || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f]/g, "");
  const parts = notes.map((note) => {
    const { body, defs } = takeFootnotes(clean(note.body).replace(/^---\n[\s\S]*?\n---\n?/, ""));
    ctxBody = body;
    let tokens = lex(body);
    const name = clean(note.title).trim();
    // the note's own "# Title" would repeat the title above it
    const first = tokens.findIndex((t) => t.type !== "space");
    if (first >= 0 && tokens[first].type === "heading" && tokens[first].depth === 1 && textOf(tokens[first].tokens).trim() === name) tokens = tokens.filter((_, i) => i !== first);
    // the shallowest section heading becomes level 1 (level 2 under a chapter title)
    const depths = tokens.filter((t) => t.type === "heading" && !(options.boxHeadings !== false && boxTitle(textOf(t.tokens)))).map((t) => t.depth);
    const ctx = { defs, used: new Map(), shift: (chapters ? 2 : 1) - (depths.length ? Math.min(...depths) : 1) };
    const content = blocks(tokens, ctx);
    return chapters ? `#heading(level: 1)[${words(name)}];\n\n${content}` : content;
  });
  doc.title = clean(chapters ? options.title : notes[0]?.title).trim();
  doc.body = parts.join("\n\n#pagebreak(weak: true);\n\n");
  return doc;
}

/**
 * The formulas in their final form. `failed`: indexes of formulas Typst rejected (index -> message).
 * A formula that cannot be typeset is shown as its source and reported in `problems`.
 */
export function assemble(doc, failed = new Map()) {
  const problems = [];
  const body = doc.body.replace(/\u0001(\d+)\u0001/g, (_, i) => {
    const f = doc.formulas[+i];
    const problem = f.problem || failed.get(+i);
    if (problem) {
      problems.push({ formula: f.src, reason: problem });
      return `#nib-unset(${str(f.src)}, ${f.display});`;
    }
    if (!f.display) return `$${f.typ.trim()}$`;
    if (f.num) return `#nib-eq[$ ${f.typ} $];`;
    if (f.tag) return `#nib-tag(${str(f.tag)})[$ ${f.typ} $];`;
    return `$ ${f.typ} $`;
  });
  return { body, problems };
}
