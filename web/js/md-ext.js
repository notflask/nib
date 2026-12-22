// The Markdown Nib adds on top of CommonMark/GFM, shared by the preview, the HTML export and the PDF export: callouts,
// ==highlights==, <details>, definition lists, inline footnotes, table captions, [toc], emoji shortcodes and @dates.
// Pure (no DOM), so node can test it. Each extension only fires on text that has no other plausible meaning.
import { TEXT as EMOJI } from "./editor-emoji.js";
import { i18nObject } from "./i18n.js";

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ── Callouts: the five GitHub types and the Obsidian set ─────────────────────
export const TEXT = i18nObject("callouts", {
  note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution",
  abstract: "Summary", info: "Info", todo: "To do", success: "Success", question: "Question",
  failure: "Failure", danger: "Danger", bug: "Bug", example: "Example", quote: "Quote",
  details: "Details", contents: "Contents",
});

export const CALLOUTS = ["note", "tip", "important", "warning", "caution", "abstract", "info", "todo", "success", "question", "failure", "danger", "bug", "example", "quote"];
const ALIASES = {
  summary: "abstract", tldr: "abstract", hint: "tip", check: "success", done: "success", help: "question", faq: "question",
  attention: "warning", fail: "failure", missing: "failure", error: "danger", cite: "quote",
};
export const calloutType = (name) => {
  const n = String(name).toLowerCase();
  return CALLOUTS.includes(n) ? n : Object.hasOwn(ALIASES, n) ? ALIASES[n] : null;
};
/** Every word that opens a callout (types and aliases). */
export const CALLOUT_WORDS = [...CALLOUTS, ...Object.keys(ALIASES)];
/** The first line of a callout: depth of `>`, type, fold sign, title. */
export const CALLOUT_LINE = /^ {0,3}(>[ \t]?(?: {0,3}>[ \t]?)*)[ \t]*\[!([A-Za-z]+)\]([+-]?)(?=[ \t]|$)/;

const PATHS = {
  note: "M15.5 5l3.5 3.5L8.5 19H5v-3.5z M13.5 7l3.5 3.5",
  tip: "M9.5 18h5 M10.5 21h3 M12 3.5a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.2 1.1 2v.2h5v-.2c0-.8.4-1.5 1.1-2A6 6 0 0 0 12 3.5z",
  important: "M5 5h14v11h-8l-4.5 3.5V16H5z M12 8v3.5 M12 13.6h.01",
  warning: "M12 4.5L20.5 19h-17z M12 10v4 M12 16.6h.01",
  caution: "M8.5 3.5h7l5 5v7l-5 5h-7l-5-5v-7z M12 8v5 M12 16h.01",
  abstract: "M7 4h10a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 17 20H7a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 7 4z M9 9h6 M9 12.5h6 M9 16h3.5",
  info: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M12 11v5 M12 7.8h.01",
  todo: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M8.3 12.2l2.5 2.5 4.8-5",
  success: "M5 12.5l4.5 4.5L19 7",
  question: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17z M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.8-1.1 1.6 M12 16.6h.01",
  failure: "M7 7l10 10 M17 7L7 17",
  danger: "M13 3.5L5.5 13.5H11l-1 7 7.500-10H12z",
  bug: "M9.2 8.8a2.8 2.8 0 0 1 5.6 0 M7.5 10h9v4.5a4.5 4.5 0 0 1-9 0z M12 10v9 M3.5 13h4 M16.5 13h4 M5 7.5L8 10 M19 7.5L16 10 M5.5 19.5l2.800-2.300 M18.500 19.5l-2.800-2.300",
  example: "M9.5 7H19 M9.5 12H19 M9.5 17H19 M5 7h.01 M5 12h.01 M5 17h.01",
  quote: "M10.5 7C7.500 8 5.500 10.500 5.500 13.500V17h5v-5H8c0-1.6.8-2.700 2.500-3.4z M18.500 7c-3 1-5 3.500-5 6.500V17h5v-5H16c0-1.600.8-2.700 2.500-3.400z",
  chevron: "M9.5 6l6 6-6 6",
};
export const svgIcon = (name, cls, size = 18) =>
  `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;

/** Index of the line after a quote that starts at lines[0]: `>` lines plus lazy paragraph continuations. */
function quoteEnd(lines) {
  let i = 1, fenced = false, open = false;   // open: the last quoted line was paragraph text
  for (; i < lines.length; i++) {
    const q = /^ {0,3}>[ \t]?(.*)$/.exec(lines[i]);
    if (q) {
      if (/^\s*(`{3,}|~{3,})/.test(q[1])) fenced = !fenced;
      open = !fenced && /\S/.test(q[1]) && !/^\s*(`{3,}|~{3,}|#{1,6}\s|\|)/.test(q[1]);
      continue;
    }
    if (!open || !lines[i].trim() || /^ {0,3}(#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|`{3,}|~{3,}|<|\||([-*_])\s*(\2\s*){2,}$)/.test(lines[i])) break;
  }
  return i;
}

const callout = {
  name: "callout",
  level: "block",
  tokenizer(src) {
    // asked at every block with all the text that follows: look at the first line, then cut at the blank line that ends a quote
    if (!/^ {0,3}>[ \t]*\[!/.test(src)) return undefined;
    const blank = /\n[ \t]*\n/.exec(src);
    const lines = (blank ? src.slice(0, blank.index + 1) : src).split("\n");
    const m = /^ {0,3}>[ \t]*\[!([A-Za-z]+)\]([+-]?)(?:[ \t]+(.*?))?[ \t]*$/.exec(lines[0]);
    const kind = m && calloutType(m[1]);
    if (!kind) return undefined;
    const end = quoteEnd(lines);
    const raw = lines.slice(0, end).join("\n") + (end < lines.length ? "\n" : "");
    const body = lines.slice(1, end).map((l) => l.replace(/^ {0,3}>[ \t]?/, "")).join("\n");
    const token = { type: "callout", raw, kind, fold: m[2], title: m[3] || "", titleTokens: [], tokens: [], bodyLine: 1 };
    if (token.title) this.lexer.inline(token.title, token.titleTokens);
    const top = this.lexer.state.top;
    this.lexer.state.top = true;
    this.lexer.blockTokens(body, token.tokens);
    this.lexer.state.top = top;
    return token;
  },
  renderer(t) {
    const title = t.title ? this.parser.parseInline(t.titleTokens) : esc(TEXT[t.kind]);
    const body = t.tokens.length ? `<div class="callout-body">${this.parser.parse(t.tokens)}</div>` : "";
    const head = `${svgIcon(t.kind, "callout-icon")}<span class="callout-name">${title}</span>`;
    if (!t.fold) return `<div class="callout callout-${t.kind}" role="note"><div class="callout-title">${head}</div>${body}</div>\n`;
    return `<details class="callout callout-${t.kind}"${t.fold === "+" ? " open" : ""}><summary class="callout-title">${head}${svgIcon("chevron", "callout-chevron", 15)}</summary>${body}</details>\n`;
  },
};

// ── <details><summary>: the only block of raw HTML that is understood, with no attribute but `open` ──
const DETAILS = /^ {0,3}<details( open)?>[ \t]*(?:\n[ \t]*)?(?:<summary>([^\n]*?)<\/summary>)?[ \t]*/i;
const details = {
  name: "details",
  level: "block",
  // asked at every block with all the text that follows: search for the tag itself, then check it starts its line
  start: (src) => { for (const m of src.matchAll(/<details(?: open)?>/gi)) { const at = src.lastIndexOf("\n", m.index) + 1; if (/^ {0,3}$/.test(src.slice(at, m.index))) return at; } },
  tokenizer(src) {
    const head = DETAILS.exec(src);
    if (!head) return undefined;
    // the matching </details>, past nested ones and code
    let depth = 1, fence = "", at = head[0].length, end = -1, after = 0;
    for (const line of src.slice(at).split("\n")) {
      const f = /^\s*(`{3,}|~{3,})/.exec(line);
      if (f) { if (!fence) fence = f[1]; else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = ""; }
      else if (!fence) {
        for (const m of line.replace(/(`+)[\s\S]*?\1/g, (c) => "x".repeat(c.length)).matchAll(/<(\/?)details(?: open)?>/gi)) {
          depth += m[1] ? -1 : 1;
          if (!depth) { end = at + m.index; after = end + m[0].length; break; }
        }
        if (!depth) break;
      }
      at += line.length + 1;
    }
    if (end < 0) return undefined;
    const rest = /^[ \t]*(?:\n|$)/.exec(src.slice(after));
    if (!rest) return undefined;
    let inner = src.slice(head[0].length, end);
    const skipped = /^\s*\n/.exec(inner)?.[0] || "";
    inner = inner.slice(skipped.length).replace(/\s+$/, "");
    const lines = (s) => s.split("\n").length - 1;
    const token = { type: "details", raw: src.slice(0, after + rest[0].length), open: !!head[1], summary: head[2] || "", summaryTokens: [], tokens: [], bodyLine: lines(head[0]) + lines(skipped) };
    if (token.summary) this.lexer.inline(token.summary, token.summaryTokens);
    const top = this.lexer.state.top;
    this.lexer.state.top = true;
    this.lexer.blockTokens(inner, token.tokens);
    this.lexer.state.top = top;
    return token;
  },
  renderer(t) {
    const summary = t.summary ? this.parser.parseInline(t.summaryTokens) : esc(TEXT.details);
    return `<details class="pv-details"${t.open ? " open" : ""}><summary>${svgIcon("chevron", "callout-chevron", 15)}<span>${summary}</span></summary><div class="pv-details-body">${this.parser.parse(t.tokens)}</div></details>\n`;
  },
};

// ── Columns: "::: columns", columns parted by "+++" lines, ":::" ends ──
const COLUMNS_OPEN = /^ {0,3}:::[ \t]*columns[ \t]*$/;
const COLUMNS_END = /^ {0,3}:::[ \t]*$/;
const COLUMNS_BREAK = /^ {0,3}\+\+\+[ \t]*$/;

/**
 * The column blocks of `lines`, code fences skipped: [{ open, breaks, end }] as line indexes. A block without its
 * end line is not one; blocks do not nest.
 */
export function columnBlocks(lines) {
  const out = [];
  let fence = "", cur = null;
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s*(`{3,}|~{3,})/.exec(lines[i]);
    if (f) { if (!fence) fence = f[1]; else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = ""; continue; }
    if (fence) continue;
    if (COLUMNS_OPEN.test(lines[i])) cur = { open: i, breaks: [], end: -1 };
    else if (cur && COLUMNS_BREAK.test(lines[i])) cur.breaks.push(i);
    else if (cur && COLUMNS_END.test(lines[i])) { cur.end = i; out.push(cur); cur = null; }
  }
  return out;
}

const columns = {
  name: "columns",
  level: "block",
  start: (src) => { const m = /^ {0,3}:::[ \t]*columns[ \t]*$/m.exec(src); return m?.index; },
  tokenizer(src) {
    const first = src.indexOf("\n");
    if (first < 0 || !COLUMNS_OPEN.test(src.slice(0, first))) return undefined;
    const lines = src.split("\n");
    const block = columnBlocks(lines)[0];
    if (!block || block.open !== 0) return undefined;
    const edges = [0, ...block.breaks, block.end];
    const top = this.lexer.state.top;
    this.lexer.state.top = true;
    const cols = edges.slice(1).map((to, i) => {
      const token = { tokens: [], bodyLine: edges[i] + 1 };
      this.lexer.blockTokens(lines.slice(edges[i] + 1, to).join("\n"), token.tokens);
      return token;
    });
    this.lexer.state.top = top;
    const raw = lines.slice(0, block.end + 1).join("\n") + (block.end + 1 < lines.length ? "\n" : "");
    return { type: "columns", raw, cols };
  },
  renderer(t) {
    return `<div class="pv-cols"><div class="pv-cols-row" style="--cols:${t.cols.length}">${t.cols.map((c) => `<div class="pv-col">${this.parser.parse(c.tokens)}</div>`).join("")}</div></div>\n`;
  },
};

// ── Definition lists: "Term" followed by ": definition" lines ──
const DEF = /^ {0,2}:[ \t]+\S/;
const TERM = /^(?![ \t]|[>#|<:]|```|~~~|[-*+][ \t]|\d{1,9}[.)][ \t]|\[\^?[^\]]*\]:)[^\n]*\S/;
const deflist = {
  name: "deflist",
  level: "block",
  tokenizer(src) {
    const first = src.indexOf("\n");
    if (first < 0 || !DEF.test(src.slice(first + 1, first + 8)) || !TERM.test(src.slice(0, first))) return undefined;
    const lines = src.split("\n");
    const items = [];
    let i = 0;
    while (i + 1 < lines.length && TERM.test(lines[i]) && DEF.test(lines[i + 1])) {
      const item = { term: this.lexer.inline(lines[i].trim(), []), defs: [] };
      for (i++; i < lines.length && DEF.test(lines[i]); ) {
        let text = lines[i].replace(/^ {0,2}:[ \t]+/, "");
        for (i++; i < lines.length && /^(?: {2,}|\t)\s*\S/.test(lines[i]) && !DEF.test(lines[i]); i++) text += "\n" + lines[i].trim();
        item.defs.push(this.lexer.inline(text.trim(), []));
      }
      items.push(item);
      let j = i;
      while (j < lines.length && !lines[j].trim()) j++;
      if (j > i && j + 1 < lines.length && TERM.test(lines[j]) && DEF.test(lines[j + 1])) i = j;
    }
    return { type: "deflist", raw: lines.slice(0, i).join("\n") + (i < lines.length ? "\n" : ""), items };
  },
  renderer(t) {
    return `<dl>${t.items.map((x) => `<dt>${this.parser.parseInline(x.term)}</dt>${x.defs.map((d) => `<dd>${this.parser.parseInline(d)}</dd>`).join("")}`).join("")}</dl>\n`;
  },
};

// ── Inline ──
const lastChar = (tokens) => tokens?.[tokens.length - 1]?.raw.slice(-1) || "";
const WORD = /[\p{L}\p{N}_]/u;

/** ==text==: the markers may not touch a letter or digit outside, so `a==b and c==d` stays as it is. */
const HIGHLIGHT = /^==(?![\s=])((?:`[^`\n]*`|\\.|(?!==)[^`\\\n])+?)(?<![\s=])==(?![=\p{L}\p{N}_])/u;
const highlight = {
  name: "highlight",
  level: "inline",
  start: (src) => { const i = src.indexOf("=="); return i < 0 ? undefined : i; },
  tokenizer(src, tokens) {
    const prev = lastChar(tokens);
    if (prev === "=" || WORD.test(prev)) return undefined;
    const m = HIGHLIGHT.exec(src);
    return m ? { type: "highlight", raw: m[0], tokens: this.lexer.inlineTokens(m[1]) } : undefined;
  },
  renderer(t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; },
};

let shortcodes;
export const emojiMap = () => (shortcodes ||= new Map(EMOJI.emoji.split("\n").map((l) => l.split(" "))));
const emoji = {
  name: "emoji",
  level: "inline",
  start: (src) => { const m = /:[a-z0-9_+-]+:/.exec(src); return m ? m.index : undefined; },
  tokenizer(src, tokens) {
    const m = /^:([a-z0-9_+-]+):(?![\p{L}\p{N}_:])/u.exec(src);
    const prev = lastChar(tokens);
    if (!m || prev === ":" || WORD.test(prev) || !emojiMap().has(m[1])) return undefined;
    return { type: "emoji", raw: m[0], char: emojiMap().get(m[1]) };
  },
  renderer: (t) => t.char,
};

export const DATE = /^@(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))(?![\w-]|\.\d)/;
export const dueDate = {
  name: "dueDate",
  level: "inline",
  start: (src) => { const m = /@\d{4}-/.exec(src); return m ? m.index : undefined; },
  tokenizer(src, tokens) {
    const m = DATE.exec(src);
    const prev = lastChar(tokens);
    return m && (!prev || /[\s([]/.test(prev)) ? { type: "dueDate", raw: m[0], date: m[1] } : undefined;
  },
  renderer: (t) => `<time datetime="${t.date}">@${t.date}</time>`,
};

/** ^[footnote text], brackets balanced. The renderer is the caller's: it numbers the notes. */
export const inlineFootnote = {
  name: "inlineFootnote",
  level: "inline",
  start: (src) => { const i = src.indexOf("^["); return i < 0 ? undefined : i; },
  tokenizer(src) {
    if (!src.startsWith("^[")) return undefined;
    let depth = 0;
    for (let i = 1; i < src.length && src[i] !== "\n"; i++) {
      if (src[i] === "\\") i++;
      else if (src[i] === "[") depth++;
      else if (src[i] === "]" && --depth === 0) return src.slice(2, i).trim() ? { type: "inlineFootnote", raw: src.slice(0, i + 1), text: src.slice(2, i).trim() } : undefined;
    }
    return undefined;
  },
};

// Pandoc's ^superscript^ and ~subscript~: no spaces inside, so paths, "~5 to ~10" and powers in prose stay text
export const superscript = {
  name: "superscript",
  level: "inline",
  start: (src) => src.indexOf("^"),
  tokenizer(src) {
    const m = /^\^([^\s^]+)\^/.exec(src);
    return m ? { type: "superscript", raw: m[0], text: m[1] } : undefined;
  },
  renderer: (t) => `<sup>${esc(t.text)}</sup>`,
};
export const subscript = {
  name: "subscript",
  level: "inline",
  start: (src) => src.indexOf("~"),
  tokenizer(src) {
    const m = /^~([^\s~]+)~(?!~)/.exec(src);
    return m ? { type: "subscript", raw: m[0], text: m[1] } : undefined;
  },
  renderer: (t) => `<sub>${esc(t.text)}</sub>`,
};

// ── Safe HTML token handling (<mark>, <sub>, <sup>, hidden <!-- -->) ─────────
const SAFE_TAG_RE = /^(<\/?(mark|sub|sup|kbd)>|<br ?\/?>)$/i;
const COMMENT_RE = /<!--[\s\S]*?-->/g;

export function renderSafeHtml(raw) {
  // Strip HTML comments completely so they stay hidden.
  const withoutComments = raw.replace(COMMENT_RE, "");
  if (!withoutComments) return "";
  // Only permit bare <mark>, <sub>, <sup>, <kbd> (and their ends) and <br>, with zero attributes.
  if (SAFE_TAG_RE.test(withoutComments.trim())) {
    return withoutComments.trim().toLowerCase();
  }
  // If a block contains only safe tags and plain text, allow the safe tags and escape everything else.
  return withoutComments
    .split(/(<\/?(?:mark|sub|sup|kbd)>|<br ?\/?>)/gi)
    .map((chunk) => (SAFE_TAG_RE.test(chunk) ? chunk.toLowerCase() : esc(chunk)))
    .join("");
}

/** Later entries are tried first, so a caller's list goes before these only when it should lose. */
export const blockExtensions = [callout, details, columns, deflist];
export const inlineExtensions = [highlight, emoji, dueDate];
export const sharedExtensions = [...blockExtensions, ...inlineExtensions];

// ── After lexing: captions, [toc], task and heading positions ──
const newlines = (s) => { let n = 0; for (let i = s.indexOf("\n"); i >= 0; i = s.indexOf("\n", i + 1)) n++; return n; };

const plainText = (tokens) => (tokens || []).map((t) => (t.tokens ? plainText(t.tokens) : t.type === "html" ? "" : t.char || t.date && "@" + t.date || t.label || t.text || "")).join("");

/** A "Table: …" or ": …" line after a table is its caption; a paragraph "[toc]" is the table of contents. */
export function arrange(tokens) {
  let table = null;
  for (const t of tokens) {
    if (t.type === "space") continue;
    if (t.type === "paragraph") {
      const m = table && /^(?:Table)?:[ \t]+(\S[^\n]*)\n*$/.exec(t.raw);
      if (m) {
        const inner = t.tokens;
        const cut = t.raw.indexOf(m[1]);
        if (inner[0]?.type === "text" && inner[0].raw.length >= cut) {
          inner[0] = { ...inner[0], raw: inner[0].raw.slice(cut), text: inner[0].text.slice(cut) };
          table.caption = inner;
          t.type = "space";
        }
      } else if (/^\[toc\]\s*$/i.test(t.raw)) t.type = "toc";
    }
    table = t.type === "table" ? t : null;
    for (const list of childLists(t)) arrange(list);
  }
  return tokens;
}

const childLists = (t) => (t.type === "list" ? t.items.map((i) => i.tokens) : t.type === "columns" ? t.cols.map((c) => c.tokens) : ["blockquote", "callout", "details"].includes(t.type) ? [t.tokens] : []);

/**
 * Walks the tokens in the order the renderer does and notes where things come from. `line` is where the first token
 * starts; `into`: { tasks: [{ line, checked, label }], items: [line], headings: [{ depth, text, token }], toc: [token] }.
 * Task checkboxes get `pvTask`, list items `pvItem` (their index), so the renderer can tag the elements.
 */
export function locate(tokens, line, into) {
  for (const t of tokens) {
    if (t.type === "list") {
      let at = line;
      for (const item of t.items) {
        item.pvItem = into.items.push(at) - 1;
        if (item.task) {
          const box = item.tokens[0]?.type === "checkbox" ? item.tokens[0] : item.tokens[0]?.tokens?.[0];
          if (box?.type === "checkbox") box.pvTask = into.tasks.push({ line: at, checked: !!item.checked, label: item.text.split("\n")[0] }) - 1;
        }
        locate(item.tokens, at, into);
        at += newlines(item.raw);
      }
    } else if (t.type === "blockquote") locate(t.tokens, line, into);
    else if (t.type === "callout" || t.type === "details") locate(t.tokens, line + t.bodyLine, into);
    else if (t.type === "columns") for (const c of t.cols) locate(c.tokens, line + c.bodyLine, into);
    else if (t.type === "heading") into.headings.push({ depth: t.depth, text: plainText(t.tokens).trim(), token: t });
    else if (t.type === "toc") into.toc.push(t);
    line += newlines(t.raw || "");
  }
  return into;
}

export const tocHtml = (headings) => {
  if (!headings?.length) return "";
  const top = Math.min(...headings.map((h) => h.depth));
  return `<nav class="pv-toc" aria-label="${esc(TEXT.contents)}"><ul>${headings.map((h, i) => `<li class="pv-toc-${h.depth - top + 1}"><a href="#" data-toc="${i}">${esc(h.text)}</a></li>`).join("")}</ul></nav>\n`;
};

// ── GFM Footnotes pre-processor (code-fence aware) ───────────────────────────
export function extractFootnotes(md) {
  const defs = new Map();
  const lines = md.split("\n");
  const out = [];
  const map = [];   // body line -> line of `md` (definitions are taken out)
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fMatch = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fMatch) {
      const ch = fMatch[1][0], len = fMatch[1].length;
      if (!inFence) { inFence = true; fenceChar = ch; fenceLen = len; }
      else if (ch === fenceChar && len >= fenceLen) { inFence = false; }
      map.push(i);
      out.push(line);
      continue;
    }
    if (!inFence) {
      const def = /^\[\^([^\s\]]+)\]:[ \t]*(.*)$/.exec(line);
      if (def) {
        const id = def[1];
        const body = [def[2]];
        while (i + 1 < lines.length && (/^(?:[ \t]{2,}|\t)/.test(lines[i + 1]) || (lines[i + 1].trim() === "" && i + 2 < lines.length && /^(?:[ \t]{2,}|\t)/.test(lines[i + 2])))) {
          i++;
          body.push(lines[i].replace(/^(?: {2,4}|\t)/, ""));
        }
        defs.set(id, body.join("\n").trim());
        continue;
      }
    }
    map.push(i);
    out.push(line);
  }
  return { body: out.join("\n"), defs, map };
}

// ── Source positions ──
export const FRONT = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

/**
 * Lexes `body` (the note without front matter and footnote definitions; `map`: body line -> line after the front
 * matter) and says for every top-level block where it starts, and where its tasks and list items are, as lines of
 * the note `md` counted from 1.
 */
export function positions(md, body, map, marked) {
  const tokens = arrange(marked.lexer(body));
  const front = FRONT.exec(md);
  const skip = front ? newlines(front[0]) : 0;
  const source = (i) => (map[Math.min(i, map.length - 1)] ?? i) + skip + 1;
  const headings = [], toc = [], blocks = [];
  let at = 0;
  for (const t of tokens) {
    if (t.type !== "space" && t.type !== "def") {
      const found = locate([t], at, { tasks: [], items: [], headings, toc });
      for (const task of found.tasks) task.line = source(task.line);
      blocks.push({ token: t, line: source(at), tasks: found.tasks, items: found.items.map(source) });
    }
    at += newlines(t.raw);
  }
  for (const t of toc) t.headings = headings;
  return { tokens, blocks };
}

// ── Writing back: one character for a task, ten for a date ──
const TASK_LINE = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*?[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\](?:[ \t]+(.*))?$/;
const squash = (s) => String(s).replace(/\s+/g, " ").trim();

function lineAt(text, line) {
  let from = 0;
  for (let i = 1; i < line; i++) {
    from = text.indexOf("\n", from) + 1;
    if (!from) return null;
  }
  const end = text.indexOf("\n", from);
  return { from, text: text.slice(from, end < 0 ? text.length : end).replace(/\r$/, "") };
}

/**
 * The change that toggles the task written on `line`, or null when that line is no longer the task that was shown
 * (another box state or other words): then nothing is written.
 */
export function taskChange(source, { line, checked, label }) {
  const at = lineAt(source, line);
  const m = at && TASK_LINE.exec(at.text);
  if (!m || (m[2] !== " ") !== checked || squash(m[3] || "") !== squash(label)) return null;
  const from = at.from + m[1].length + 1;
  return { from, to: from + 1, insert: checked ? " " : "x" };
}

/** The change that moves the only `@old` of `line` to `@next`. `expected` is how many the preview showed for it. */
export function dateChange(source, { line, old, next, index, expected }) {
  const at = lineAt(source, line);
  if (!at) return null;
  // dates inside inline code are not chips
  const clean = at.text.replace(/(`+)[\s\S]*?\1/g, (c) => "`".repeat(c.length));
  const found = [...clean.matchAll(new RegExp("(?<=^|[\\s([])@" + old + "(?![\\w-])", "g"))];
  if (found.length !== expected || !found[index]) return null;
  const from = at.from + found[index].index + 1;
  return { from, to: from + old.length, insert: next };
}
