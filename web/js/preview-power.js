// Preview Power: Mermaid diagrams (lazy, themed, zoom/pan/fullscreen), KaTeX math
// (lazy, inline & block with equation numbering), inline color swatches, enhanced code
// blocks (lang badge, filename/title, line highlights, line numbers, hover copy),
// explicit-click GitHub snippet cards, find-in-preview (cross-element), image viewer,
// <mark>, hidden HTML comments, GFM footnotes, and sub/superscript.

import { highlightInto, guessLanguage } from "./editor.js";
import { icon } from "./icons.js";

/** All user-visible strings for i18n. */
export const TEXT = {
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Copy failed",
  loadSnippet: "Load snippet",
  loadingSnippet: "Loading…",
  retrySnippet: "Retry",
  openOnGithub: "Open on GitHub",
  snippetEmpty: "No lines found in requested range.",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Reset zoom",
  fullscreen: "Full screen",
  closeViewer: "Close viewer",
  imagePreview: "Inspect image",
  diagramPreview: "Mermaid diagram",
  diagramError: "Diagram syntax error",
  mathError: "Math syntax error",
  findPlaceholder: "Find in preview…",
  findPrev: "Previous match",
  findNext: "Next match",
  findClose: "Close find",
  findNoMatches: "0 / 0",
  footnotesLabel: "Footnotes",
  backToRef: "Back to reference",
  lineRange: (a, b) => (a === b ? `L${a}` : `L${a}–L${b}`),
};

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ── Language metadata (label + glyph) ────────────────────────────────────────
const LANG_MAP = {
  js: ["JavaScript", "js"], javascript: ["JavaScript", "js"], mjs: ["JavaScript", "js"], cjs: ["JavaScript", "js"],
  ts: ["TypeScript", "ts"], typescript: ["TypeScript", "ts"], tsx: ["TSX", "ts"], jsx: ["JSX", "js"],
  rs: ["Rust", "rs"], rust: ["Rust", "rs"],
  py: ["Python", "py"], python: ["Python", "py"],
  go: ["Go", "go"], golang: ["Go", "go"],
  sh: ["Shell", "sh"], bash: ["Bash", "sh"], zsh: ["Zsh", "sh"], shell: ["Shell", "sh"],
  json: ["JSON", "json"], jsonc: ["JSON", "json"],
  html: ["HTML", "html"], xml: ["XML", "html"], svg: ["SVG", "html"],
  css: ["CSS", "css"], scss: ["SCSS", "css"],
  sql: ["SQL", "sql"],
  md: ["Markdown", "md"], markdown: ["Markdown", "md"],
  yaml: ["YAML", "cfg"], yml: ["YAML", "cfg"], toml: ["TOML", "cfg"],
  c: ["C", "c"], h: ["C", "c"], cpp: ["C++", "c"], cxx: ["C++", "c"], cc: ["C++", "c"],
  java: ["Java", "code"], kt: ["Kotlin", "code"], swift: ["Swift", "code"], rb: ["Ruby", "code"],
  lua: ["Lua", "code"], php: ["PHP", "code"], diff: ["Diff", "code"], dockerfile: ["Docker", "cfg"],
};

function langInfo(rawLang, text) {
  const key = (rawLang || guessLanguage(text) || "").toLowerCase();
  if (!key) return { id: "", label: "Text", glyph: "code" };
  const hit = LANG_MAP[key];
  if (hit) return { id: key, label: hit[0], glyph: hit[1] };
  return { id: key, label: key.toUpperCase(), glyph: "code" };
}

function langFromPath(path) {
  const ext = (path.split(".").pop() || "").toLowerCase();
  return LANG_MAP[ext] ? ext : "";
}

function langIconSvg(glyph) {
  const paths = {
    js: "M5 5h14v14H5z M10 15.5c0 .9-.6 1.5-1.6 1.5-.7 0-1.2-.3-1.5-.8 M10 10v5.5 M16.5 11.2c-.3-.6-.9-1-1.6-1-1 0-1.6.5-1.6 1.3 0 .8.5 1.1 1.7 1.5 1.2.4 1.8.8 1.8 1.8 0 1-.8 1.7-2 1.7-1 0-1.8-.4-2.2-1.2",
    ts: "M5 5h14v14H5z M7.5 10.5h4.5 M9.75 10.5v6 M16.5 11.5c-.3-.6-.9-1-1.6-1-1 0-1.6.5-1.6 1.3 0 .8.5 1.1 1.7 1.4 1.1.3 1.7.8 1.7 1.7 0 1-.8 1.6-1.9 1.6-1 0-1.7-.4-2.1-1.1",
    rs: "M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M9 15V9h3.2a2 2 0 0 1 0 4H9 M12.2 13L15 15",
    py: "M9 5.5h5a2.5 2.5 0 0 1 2.5 2.5v3H9.5A2.5 2.5 0 0 0 7 13.5V16a2.5 2.5 0 0 0 2.5 2.5h5A2.5 2.5 0 0 0 17 16v-2 M10.5 8h.01 M13.5 16h.01",
    go: "M4 10h3.5 M3.5 13h3 M12.5 8.5a3.5 3.5 0 1 0 0 7h1.5v-3h-2 M18.5 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z",
    sh: "M4.5 6.5h15a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z M7.5 10l2.5 2-2.5 2 M12 14h4",
    json: "M9 5.5c-1.5 0-2.5 1-2.5 2.5v2c0 1-.6 1.5-1.5 2 .9.5 1.5 1 1.5 2v2c0 1.5 1 2.5 2.5 2.5 M15 5.5c1.5 0 2.5 1 2.5 2.5v2c0 1 .6 1.5 1.5 2-.9.5-1.5 1-1.5 2v2c0 1.5-1 2.5-2.5 2.5",
    html: "M8.5 7.5L4 12l4.5 4.5 M15.5 7.5L20 12l-4.5 4.5 M13.5 6l-3 12",
    css: "M6 5h12l-1.2 12.2L12 19l-4.8-1.8z M8.5 9.5h7 M9 13h6",
    sql: "M5.5 7.5c0-1.4 2.9-2.5 6.5-2.5s6.5 1.1 6.5 2.5-2.9 2.5-6.5 2.5-6.5-1.1-6.5-2.5z M5.5 7.5v9c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5v-9 M5.5 12c0 1.4 2.9 2.5 6.5 2.5s6.5-1.1 6.5-2.5",
    md: "M4.5 7h15v10h-15z M7 14.5v-5l2.2 2.5L11.5 9.5v5 M15.5 9.5v5 M13.8 12.8l1.7 1.7 1.7-1.7",
    cfg: "M6 6h12 M6 12h12 M6 18h8 M16 16l2 2 3-3",
    c: "M15.5 8.5a5 5 0 1 0 0 7",
    code: "M8.5 7.5L4 12l4.5 4.5 M15.5 7.5L20 12l-4.5 4.5 M13.5 5.5l-3 13",
    github: "M9 18.5c-4 .9-4-2-5.5-2.5 M14.5 20v-3.2a2.8 2.8 0 0 0-.8-2.2c2.7-.3 5.5-1.3 5.5-6a4.7 4.7 0 0 0-1.2-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.3 1.2a11.4 11.4 0 0 0-6 0C6.3 2.9 5.3 3.2 5.3 3.2a4.3 4.3 0 0 0-.1 3.2A4.7 4.7 0 0 0 4 9.6c0 4.7 2.8 5.7 5.5 6a2.8 2.8 0 0 0-.8 2.2V20",
  };
  const d = paths[glyph] || paths.code;
  return `<svg class="pv-lang-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}

// ── Code fence meta parser ───────────────────────────────────────────────────
/** Parse `js filename="a.js" title="Demo" line=15-20` or `{1,3-5}`. */
export function parseCodeMeta(rawLang = "") {
  const s = (rawLang || "").trim();
  if (!s) return { lang: "", filename: "", title: "", hlLines: new Set() };
  const parts = s.match(/^([^\s{]+)/);
  const lang = parts ? parts[1] : "";
  const rest = parts ? s.slice(parts[0].length) : s;

  const readAttr = (name) => {
    const re = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)'|([^\\s]+))`, "i");
    const m = re.exec(rest);
    return m ? (m[1] ?? m[2] ?? m[3] ?? "").trim() : "";
  };

  const filename = readAttr("filename") || readAttr("file");
  const title = readAttr("title");
  const lineSpec = readAttr("line") || readAttr("lines") || (rest.match(/\{([0-9,\s-]+)\}/)?.[1] || "");
  const hlLines = parseLineSpec(lineSpec);
  return { lang, filename, title, hlLines };
}

export function parseLineSpec(spec) {
  const out = new Set();
  if (!spec) return out;
  for (const part of spec.split(",")) {
    const p = part.trim();
    if (!p) continue;
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(p);
    if (range) {
      const a = Number(range[1]), b = Number(range[2]);
      if (a > 0 && b >= a && b - a < 500) {
        for (let i = a; i <= b; i++) out.add(i);
      }
    } else if (/^\d+$/.test(p)) {
      const n = Number(p);
      if (n > 0) out.add(n);
    }
  }
  return out;
}

// ── Color swatch detection ───────────────────────────────────────────────────
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_RE = /^rgba?\(\s*(?:\d{1,3}%?|\d*\.\d+%?)\s*[,\s]\s*(?:\d{1,3}%?|\d*\.\d+%?)\s*[,\s]\s*(?:\d{1,3}%?|\d*\.\d+%?)(?:\s*[,/]\s*(?:\d*(?:\.\d+)?%?))?\s*\)$/i;
const HSL_RE = /^hsla?\(\s*-?\d+(?:\.\d+)?(?:deg|rad|grad|turn)?\s*[,\s]\s*\d+(?:\.\d+)?%\s*[,\s]\s*\d+(?:\.\d+)?%(?:\s*[,/]\s*(?:\d*(?:\.\d+)?%?))?\s*\)$/i;

export function isCssColor(text) {
  const t = text.trim();
  return HEX_RE.test(t) || RGB_RE.test(t) || HSL_RE.test(t);
}

// ── Safe HTML token handling (<mark>, <sub>, <sup>, hidden <!-- -->) ─────────
const SAFE_TAG_RE = /^<\/?(mark|sub|sup)>$/i;
const COMMENT_RE = /<!--[\s\S]*?-->/g;

export function renderSafeHtml(raw) {
  // Strip HTML comments completely so they stay hidden.
  const withoutComments = raw.replace(COMMENT_RE, "");
  if (!withoutComments) return "";
  // Only permit bare <mark>, </mark>, <sub>, </sub>, <sup>, </sup> with zero attributes.
  if (SAFE_TAG_RE.test(withoutComments.trim())) {
    return withoutComments.trim().toLowerCase();
  }
  // If a block contains only safe tags and plain text, allow the safe tags and escape everything else.
  return withoutComments
    .split(/(<\/?(?:mark|sub|sup)>)/gi)
    .map((chunk) => (SAFE_TAG_RE.test(chunk) ? chunk.toLowerCase() : esc(chunk)))
    .join("");
}

// ── GFM Footnotes pre-processor (code-fence aware) ───────────────────────────
export function extractFootnotes(md) {
  const defs = new Map();
  const lines = md.split("\n");
  const out = [];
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
    out.push(line);
  }
  return { body: out.join("\n"), defs };
}

// ── GitHub standalone line-range URL matcher ─────────────────────────────────
const GH_LINE_RE = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/blob\/([A-Za-z0-9._-]+)\/([^\s#?]+)#L(\d+)(?:-L?(\d+))?[ \t]*(?:\n|$)/;

// ── Render state per parse pass ──────────────────────────────────────────────
let parseCtx = null;

export function beginParse(defs) {
  parseCtx = {
    defs,
    fnOrder: [],
    fnIndex: new Map(),
    mermaids: [],
    maths: [],
    eqNum: 0,
  };
  return parseCtx;
}

export function endParse() {
  const ctx = parseCtx;
  parseCtx = null;
  return ctx;
}

// ── Marked renderer overrides & extensions ───────────────────────────────────
export const previewPowerRenderer = {
  html({ text }) {
    return renderSafeHtml(text);
  },

  codespan({ text }) {
    if (isCssColor(text)) {
      const color = text.trim();
      return `<code class="pv-color-code"><span class="pv-swatch" style="--swatch:${esc(color)}" aria-hidden="true"></span>${esc(text)}</code>`;
    }
    return `<code>${esc(text)}</code>`;
  },

  code({ text, lang }) {
    const meta = parseCodeMeta(lang);
    if (meta.lang.toLowerCase() === "mermaid" && parseCtx) {
      const idx = parseCtx.mermaids.push(text) - 1;
      return `<div class="pv-mermaid" data-mermaid-idx="${idx}" tabindex="0" aria-label="${esc(TEXT.diagramPreview)}">
        <div class="pv-mermaid-bar">
          <span class="pv-mermaid-label">Mermaid</span>
          <div class="pv-mermaid-actions">
            <button type="button" class="pv-mini-btn" data-m-act="out" aria-label="${esc(TEXT.zoomOut)}" title="${esc(TEXT.zoomOut)}">−</button>
            <button type="button" class="pv-mini-btn pv-m-pct" data-m-act="reset" aria-label="${esc(TEXT.zoomReset)}" title="${esc(TEXT.zoomReset)}">100%</button>
            <button type="button" class="pv-mini-btn" data-m-act="in" aria-label="${esc(TEXT.zoomIn)}" title="${esc(TEXT.zoomIn)}">+</button>
            <button type="button" class="pv-mini-btn" data-m-act="full" aria-label="${esc(TEXT.fullscreen)}" title="${esc(TEXT.fullscreen)}">${icon("focusOut", 13)}</button>
          </div>
        </div>
        <div class="pv-mermaid-stage"><div class="pv-mermaid-canvas"></div></div>
      </div>`;
    }

    const info = langInfo(meta.lang, text);
    const trimmed = text.replace(/\n$/, "");
    const lines = trimmed.split("\n");
    const count = Math.max(1, lines.length);
    const hasHl = meta.hlLines.size > 0;
    const nums = Array.from({ length: count }, (_, i) => {
      const n = i + 1;
      return `<span class="pv-lnum${meta.hlLines.has(n) ? " is-hl" : ""}">${n}</span>`;
    }).join("\n");

    const hlLayer = hasHl
      ? `<div class="pv-code-hl" aria-hidden="true">${Array.from({ length: count }, (_, i) =>
          `<div class="pv-hl-line${meta.hlLines.has(i + 1) ? " is-hl" : ""}">&nbsp;</div>`
        ).join("")}</div>`
      : "";

    const fileHtml = meta.filename ? `<span class="pv-code-file">${esc(meta.filename)}</span>` : "";
    const titleHtml = meta.title ? `<span class="pv-code-title">${esc(meta.title)}</span>` : "";

    return `<div class="pv-code-wrap${hasHl ? " has-hl" : ""}" data-lang="${esc(info.id)}">
      <div class="pv-code-head">
        <div class="pv-code-meta">
          <span class="pv-code-lang">${langIconSvg(info.glyph)}<span>${esc(info.label)}</span></span>
          ${fileHtml}${titleHtml}
        </div>
        <button type="button" class="pv-code-copy" aria-label="${esc(TEXT.copy)}">${esc(TEXT.copy)}</button>
      </div>
      <pre class="pv-code"><div class="pv-lnums" aria-hidden="true">${nums}</div><div class="pv-code-body">${hlLayer}<code data-lang="${esc(info.id)}">${esc(text)}</code></div></pre>
    </div>`;
  },

  image({ href, text, title }) {
    if (!/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(href || "")) {
      return esc(text || "");
    }
    return `<img class="pv-img" src="${esc(href)}" alt="${esc(text || "")}"${title ? ` title="${esc(title)}"` : ""} tabindex="0" role="button" aria-label="${esc(text || TEXT.imagePreview)}">`;
  },
};

export const previewPowerExtensions = [
  // Block math: $$ ... $$
  {
    name: "mathBlock",
    level: "block",
    start: (src) => src.indexOf("$$"),
    tokenizer(src) {
      const m = /^\$\$([ \t]*\*?)[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src)
        || /^\$\$([^\n$]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
      if (!m) return undefined;
      const isSingle = m.length === 2;
      const unnumbered = !isSingle && m[1].trim() === "*";
      const expr = (isSingle ? m[1] : m[2]).trim();
      return { type: "mathBlock", raw: m[0], expr, unnumbered };
    },
    renderer(t) {
      if (!parseCtx) return esc(t.raw);
      const hasExplicitTag = /\\tag\*?\{|\\nonumber\b|\\notag\b/.test(t.expr);
      const num = !t.unnumbered && !hasExplicitTag ? ++parseCtx.eqNum : 0;
      const idx = parseCtx.maths.push({ expr: t.expr, display: true, num }) - 1;
      return `<div class="pv-math-block" data-math-idx="${idx}"${num ? ` data-eq-num="${num}"` : ""}><span class="pv-math-src">${esc(t.expr)}</span>${num ? `<span class="pv-eq-num">(${num})</span>` : ""}</div>`;
    },
  },

  // Inline math: $...$
  {
    name: "mathInline",
    level: "inline",
    start: (src) => src.indexOf("$"),
    tokenizer(src) {
      if (src.startsWith("$$")) return undefined;
      // Opening $ not followed by whitespace; closing $ not preceded by whitespace and not followed by digit.
      const m = /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(src);
      if (!m) return undefined;
      return { type: "mathInline", raw: m[0], expr: m[1].trim() };
    },
    renderer(t) {
      if (!parseCtx) return esc(t.raw);
      const idx = parseCtx.maths.push({ expr: t.expr, display: false, num: 0 }) - 1;
      return `<span class="pv-math-inline" data-math-idx="${idx}">${esc(t.expr)}</span>`;
    },
  },

  // Standalone GitHub line-range link -> snippet card (explicit click only)
  {
    name: "githubSnippet",
    level: "block",
    start: (src) => src.indexOf("https://github.com/"),
    tokenizer(src) {
      const m = GH_LINE_RE.exec(src);
      if (!m) return undefined;
      const startLine = Number(m[5]);
      const endLine = m[6] ? Number(m[6]) : startLine;
      if (!startLine || endLine < startLine) return undefined;
      return {
        type: "githubSnippet",
        raw: m[0],
        url: m[0].trim(),
        owner: m[1],
        repo: m[2],
        gitRef: m[3],
        path: m[4],
        startLine,
        endLine,
      };
    },
    renderer(t) {
      const rangeLabel = TEXT.lineRange(t.startLine, t.endLine);
      return `<div class="pv-gh-card" data-gh-url="${esc(t.url)}" data-gh-path="${esc(t.path)}" data-gh-start="${t.startLine}" data-gh-end="${t.endLine}">
        <div class="pv-gh-head">
          <div class="pv-gh-meta">
            ${langIconSvg("github")}
            <a href="#" class="pv-gh-link" data-url="${esc(t.url)}" title="${esc(TEXT.openOnGithub)}">
              <span class="pv-gh-repo">${esc(t.owner)}/${esc(t.repo)}</span>
              <span class="pv-gh-sep">/</span>
              <span class="pv-gh-path">${esc(t.path)}</span>
            </a>
            <span class="pv-gh-lines">${esc(rangeLabel)}</span>
          </div>
          <button type="button" class="pv-gh-load">${esc(TEXT.loadSnippet)}</button>
        </div>
        <div class="pv-gh-body" hidden></div>
      </div>`;
    },
  },

  // GFM Footnote reference: [^id]
  {
    name: "footnoteRef",
    level: "inline",
    start: (src) => src.indexOf("[^"),
    tokenizer(src) {
      const m = /^\[\^([^\s\]]+)\]/.exec(src);
      if (!m || !parseCtx?.defs.has(m[1])) return undefined;
      return { type: "footnoteRef", raw: m[0], id: m[1] };
    },
    renderer(t) {
      let num = parseCtx.fnIndex.get(t.id);
      if (!num) {
        num = parseCtx.fnOrder.push(t.id);
        parseCtx.fnIndex.set(t.id, num);
      }
      const safeId = encodeURIComponent(t.id);
      return `<sup class="pv-fn-ref"><a href="#" id="pv-fnref-${safeId}" data-fn-jump="pv-fn-${safeId}">[${num}]</a></sup>`;
    },
  },

  // Superscript: ^text^
  {
    name: "superscript",
    level: "inline",
    start: (src) => src.indexOf("^"),
    tokenizer(src) {
      const m = /^\^([^\s^](?:[^^\n]*?[^\s^])?)\^/.exec(src);
      if (!m) return undefined;
      return { type: "superscript", raw: m[0], text: m[1] };
    },
    renderer(t) {
      return `<sup>${esc(t.text)}</sup>`;
    },
  },

  // Subscript: ~text~ (does not match GFM ~~strikethrough~~)
  {
    name: "subscript",
    level: "inline",
    start: (src) => src.indexOf("~"),
    tokenizer(src) {
      if (src.startsWith("~~")) return undefined;
      const m = /^~([^\s~](?:[^~\n]*?[^\s~])?)~(?!~)/.exec(src);
      if (!m) return undefined;
      return { type: "subscript", raw: m[0], text: m[1] };
    },
    renderer(t) {
      return `<sub>${esc(t.text)}</sub>`;
    },
  },
];

export function renderFootnotesHtml(ctx, parseInline) {
  if (!ctx || !ctx.fnOrder.length) return "";
  const items = ctx.fnOrder.map((id) => {
    const safeId = encodeURIComponent(id);
    const raw = ctx.defs.get(id) || "";
    const html = parseInline(raw);
    return `<li id="pv-fn-${safeId}">${html} <a href="#" class="pv-fn-back" data-fn-jump="pv-fnref-${safeId}" aria-label="${esc(TEXT.backToRef)}">↩</a></li>`;
  }).join("");
  return `<section class="pv-footnotes" aria-label="${esc(TEXT.footnotesLabel)}"><hr><ol>${items}</ol></section>`;
}

// ── Lazy loaders: KaTeX & Mermaid ────────────────────────────────────────────
let katexPromise = null;
async function loadKatex() {
  if (!katexPromise) katexPromise = import("katex").then((m) => m.default || m);
  return katexPromise;
}

let mermaidPromise = null;
async function loadMermaid() {
  if (!mermaidPromise) mermaidPromise = import("mermaid").then((m) => m.default || m);
  return mermaidPromise;
}

function readMermaidTheme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k, fallback) => cs.getPropertyValue(k).trim() || fallback;
  const dark = document.documentElement.dataset.theme === "dark";
  return {
    darkMode: dark,
    background: v("--paper-c", dark ? "#161513" : "#FDFCFA"),
    primaryColor: v("--raised", dark ? "#2A2825" : "#FFFFFF"),
    primaryTextColor: v("--ink", dark ? "#EDEAE4" : "#1D1B18"),
    primaryBorderColor: v("--accent", dark ? "#F2693F" : "#D6451F"),
    secondaryColor: v("--list-c", dark ? "#1C1B18" : "#F7F5F1"),
    secondaryTextColor: v("--ink", dark ? "#EDEAE4" : "#1D1B18"),
    secondaryBorderColor: v("--hairline-strong", dark ? "#444" : "#ccc"),
    tertiaryColor: v("--sidebar-c", dark ? "#23211E" : "#F4F1EC"),
    tertiaryTextColor: v("--ink-soft", dark ? "#B0AAA0" : "#5E594F"),
    lineColor: v("--ink-faint", dark ? "#8E887E" : "#787268"),
    textColor: v("--ink", dark ? "#EDEAE4" : "#1D1B18"),
    mainBkg: v("--raised", dark ? "#2A2825" : "#FFFFFF"),
    nodeBorder: v("--hairline-strong", dark ? "#555" : "#bbb"),
    clusterBkg: v("--list-c", dark ? "#1C1B18" : "#F7F5F1"),
    clusterBorder: v("--hairline-strong", dark ? "#555" : "#bbb"),
    edgeLabelBackground: v("--paper-c", dark ? "#161513" : "#FDFCFA"),
    fontFamily: v("--font-ui", "system-ui, sans-serif"),
    fontSize: "14px",
  };
}

/** Strip any active content from SVG output as defense-in-depth. */
function sanitizeSvg(svgHtml) {
  const tpl = document.createElement("template");
  tpl.innerHTML = svgHtml;
  const root = tpl.content;
  for (const bad of root.querySelectorAll("script, iframe, object, embed")) bad.remove();
  for (const el of root.querySelectorAll("*")) {
    for (const attr of [...el.attributes]) {
      const n = attr.name.toLowerCase();
      if (n.startsWith("on") || ((n === "href" || n === "xlink:href") && /^\s*javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return root;
}

// ── Pan/Zoom controller (shared by inline Mermaid and Lightbox) ──────────────
function attachPanZoom(stage, canvas, onScaleChange) {
  const state = { scale: 1, x: 0, y: 0, dragging: false, sx: 0, sy: 0, ox: 0, oy: 0 };
  const apply = () => {
    canvas.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`;
    onScaleChange?.(state.scale);
  };
  const setScale = (next) => {
    state.scale = Math.max(0.25, Math.min(5, Math.round(next * 100) / 100));
    apply();
  };
  const reset = () => { state.scale = 1; state.x = 0; state.y = 0; apply(); };

  stage.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey && !stage.classList.contains("pv-lb-stage")) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setScale(state.scale * factor);
  }, { passive: false });

  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, a")) return;
    state.dragging = true;
    state.sx = e.clientX; state.sy = e.clientY;
    state.ox = state.x; state.oy = state.y;
    stage.setPointerCapture?.(e.pointerId);
    stage.classList.add("is-dragging");
  });
  stage.addEventListener("pointermove", (e) => {
    if (!state.dragging) return;
    state.x = state.ox + (e.clientX - state.sx);
    state.y = state.oy + (e.clientY - state.sy);
    apply();
  });
  const endDrag = () => { state.dragging = false; stage.classList.remove("is-dragging"); };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  apply();
  return {
    zoomIn: () => setScale(state.scale * 1.25),
    zoomOut: () => setScale(state.scale / 1.25),
    reset,
    getScale: () => state.scale,
  };
}

// ── Lightbox modal (for both images and full-screen Mermaid diagrams) ────────
let activeLightbox = null;

function openLightbox({ title, contentEl, returnFocus }) {
  closeLightbox();
  const scrim = document.createElement("div");
  scrim.className = "pv-lb-scrim";
  scrim.setAttribute("role", "dialog");
  scrim.setAttribute("aria-modal", "true");
  scrim.setAttribute("aria-label", title || TEXT.imagePreview);

  scrim.innerHTML = `
    <div class="pv-lb-bar">
      <span class="pv-lb-title">${esc(title || "")}</span>
      <div class="pv-lb-controls">
        <button type="button" class="pv-mini-btn" data-lb="out" aria-label="${esc(TEXT.zoomOut)}">−</button>
        <button type="button" class="pv-mini-btn pv-lb-pct" data-lb="reset" aria-label="${esc(TEXT.zoomReset)}">100%</button>
        <button type="button" class="pv-mini-btn" data-lb="in" aria-label="${esc(TEXT.zoomIn)}">+</button>
        <button type="button" class="pv-mini-btn" data-lb="close" aria-label="${esc(TEXT.closeViewer)}">${icon("close", 14)}</button>
      </div>
    </div>
    <div class="pv-lb-stage"><div class="pv-lb-canvas"></div></div>
  `;

  const stage = scrim.querySelector(".pv-lb-stage");
  const canvas = scrim.querySelector(".pv-lb-canvas");
  const pct = scrim.querySelector(".pv-lb-pct");
  canvas.append(contentEl);

  const pz = attachPanZoom(stage, canvas, (s) => { pct.textContent = `${Math.round(s * 100)}%`; });

  scrim.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-lb]");
    if (btn) {
      const a = btn.dataset.lb;
      if (a === "in") pz.zoomIn();
      else if (a === "out") pz.zoomOut();
      else if (a === "reset") pz.reset();
      else if (a === "close") closeLightbox();
      return;
    }
    if (e.target === scrim || e.target === stage) closeLightbox();
  });

  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
    else if (e.key === "+" || e.key === "=") { e.preventDefault(); pz.zoomIn(); }
    else if (e.key === "-") { e.preventDefault(); pz.zoomOut(); }
    else if (e.key === "0") { e.preventDefault(); pz.reset(); }
  };
  window.addEventListener("keydown", onKey, true);

  document.body.append(scrim);
  scrim.querySelector('[data-lb="close"]').focus();
  activeLightbox = { el: scrim, onKey, returnFocus };
}

export function closeLightbox() {
  if (!activeLightbox) return;
  window.removeEventListener("keydown", activeLightbox.onKey, true);
  activeLightbox.el.remove();
  activeLightbox.returnFocus?.focus?.();
  activeLightbox = null;
}

// ── Find-in-preview controller ───────────────────────────────────────────────
function createFindInPreview(host) {
  let bar = null;
  let input = null;
  let countEl = null;
  let hits = []; // Array of <mark class="pv-find-hit"> groups (each hit is an array of mark spans)
  let activeIdx = -1;
  let query = "";
  let debounce = 0;

  function clearMarks() {
    for (const m of host.querySelectorAll("mark.pv-find-hit")) {
      const p = m.parentNode;
      if (!p) continue;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      p.removeChild(m);
      p.normalize();
    }
    hits = [];
    activeIdx = -1;
  }

  function updateCount() {
    if (!countEl) return;
    countEl.textContent = hits.length ? `${activeIdx + 1} / ${hits.length}` : TEXT.findNoMatches;
  }

  function highlightActive(scroll = true) {
    for (let i = 0; i < hits.length; i++) {
      for (const el of hits[i]) el.classList.toggle("is-active", i === activeIdx);
    }
    if (scroll && activeIdx >= 0 && hits[activeIdx]?.[0]) {
      hits[activeIdx][0].scrollIntoView({ block: "center", behavior: "smooth" });
    }
    updateCount();
  }

  function runSearch(q, scroll = true) {
    clearMarks();
    query = q;
    const needle = q.toLowerCase();
    if (!needle) { updateCount(); return; }

    // Walk all visible text nodes inside preview, skipping chrome/line-numbers/aria-hidden.
    const nodes = [];
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const el = node.parentElement;
        if (!el) return NodeFilter.FILTER_REJECT;
        if (el.closest(".pv-lnums, .pv-code-head, .pv-mermaid-bar, .pv-gh-load, [aria-hidden='true']")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let full = "";
    const map = []; // { node, start, end }
    let n;
    while ((n = walker.nextNode())) {
      const start = full.length;
      full += n.nodeValue;
      map.push({ node: n, start, end: full.length });
    }

    const lower = full.toLowerCase();
    const ranges = [];
    let pos = 0;
    const MAX_HITS = 500;
    while (ranges.length < MAX_HITS) {
      const idx = lower.indexOf(needle, pos);
      if (idx === -1) break;
      ranges.push([idx, idx + needle.length]);
      pos = idx + needle.length;
    }

    // Wrap from end to start so DOM mutations never invalidate earlier text node offsets.
    const hitGroups = new Array(ranges.length);
    for (let r = ranges.length - 1; r >= 0; r--) {
      const [a, b] = ranges[r];
      const marks = [];
      for (let i = map.length - 1; i >= 0; i--) {
        const entry = map[i];
        if (entry.end <= a || entry.start >= b) continue;
        const localA = Math.max(0, a - entry.start);
        const localB = Math.min(entry.node.nodeValue.length, b - entry.start);
        if (localB <= localA) continue;

        let target = entry.node;
        if (localB < target.nodeValue.length) target.splitText(localB);
        if (localA > 0) target = target.splitText(localA);
        const mark = document.createElement("mark");
        mark.className = "pv-find-hit";
        mark.dataset.hitIdx = String(r);
        target.parentNode.insertBefore(mark, target);
        mark.appendChild(target);
        marks.unshift(mark);
      }
      hitGroups[r] = marks;
    }

    hits = hitGroups.filter((g) => g && g.length);
    activeIdx = hits.length ? 0 : -1;
    highlightActive(scroll);
  }

  function step(dir) {
    if (!hits.length) return;
    activeIdx = (activeIdx + dir + hits.length) % hits.length;
    highlightActive(true);
  }

  function ensureBar() {
    if (bar) return bar;
    bar = document.createElement("div");
    bar.className = "pv-find";
    bar.hidden = true;
    bar.setAttribute("role", "search");
    bar.innerHTML = `
      <span class="pv-find-ic">${icon("search", 13)}</span>
      <input type="text" class="pv-find-input" placeholder="${esc(TEXT.findPlaceholder)}" aria-label="${esc(TEXT.findPlaceholder)}" spellcheck="false" autocomplete="off">
      <span class="pv-find-count" aria-live="polite">${esc(TEXT.findNoMatches)}</span>
      <button type="button" class="pv-mini-btn" data-f="prev" aria-label="${esc(TEXT.findPrev)}" title="${esc(TEXT.findPrev)}">↑</button>
      <button type="button" class="pv-mini-btn" data-f="next" aria-label="${esc(TEXT.findNext)}" title="${esc(TEXT.findNext)}">↓</button>
      <button type="button" class="pv-mini-btn" data-f="close" aria-label="${esc(TEXT.findClose)}" title="${esc(TEXT.findClose)}">${icon("close", 12)}</button>
    `;
    input = bar.querySelector(".pv-find-input");
    countEl = bar.querySelector(".pv-find-count");

    input.addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => runSearch(input.value, true), 50);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    });
    bar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-f]");
      if (!btn) return;
      if (btn.dataset.f === "prev") step(-1);
      else if (btn.dataset.f === "next") step(1);
      else if (btn.dataset.f === "close") close();
    });

    const mount = host.closest(".pane") || document.body;
    mount.append(bar);
    return bar;
  }

  function open() {
    ensureBar();
    bar.hidden = false;
    input.focus();
    input.select();
    if (input.value) runSearch(input.value, true);
  }

  function close() {
    if (!bar || bar.hidden) return;
    bar.hidden = true;
    clearMarks();
    query = "";
  }

  return {
    open,
    close,
    isOpen: () => !!bar && !bar.hidden,
    refresh: () => { if (bar && !bar.hidden && query) runSearch(query, false); },
    search: (q) => { ensureBar(); bar.hidden = false; input.value = q; runSearch(q, false); },
    next: () => step(1),
    prev: () => step(-1),
    state: () => ({ open: !!bar && !bar.hidden, query, count: hits.length, active: activeIdx }),
  };
}

// ── Main controller attached to a preview host ───────────────────────────────
let mermaidCounter = 0;

export function attachPreviewPower(host, { fetchGithubSnippet }) {
  const find = createFindInPreview(host);
  let lastMermaids = [];
  let lastToken = 0;
  let themeObserver = null;

  async function renderMermaids(mermaids, token) {
    if (!mermaids.length) return;
    const mermaid = await loadMermaid();
    if (token !== lastToken) return;

    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: readMermaidTheme(),
    });

    const nodes = host.querySelectorAll(".pv-mermaid");
    for (const box of nodes) {
      if (token !== lastToken) return;
      const idx = Number(box.dataset.mermaidIdx);
      const src = mermaids[idx];
      if (typeof src !== "string") continue;
      const canvas = box.querySelector(".pv-mermaid-canvas");
      const stage = box.querySelector(".pv-mermaid-stage");
      const pct = box.querySelector(".pv-m-pct");
      if (!canvas || !stage) continue;

      try {
        const id = `nib-mmd-${++mermaidCounter}`;
        const { svg } = await mermaid.render(id, src);
        if (token !== lastToken) return;
        canvas.textContent = "";
        canvas.append(sanitizeSvg(svg));
        box.dataset.rendered = "1";
        if (!box._pz) {
          box._pz = attachPanZoom(stage, canvas, (s) => { if (pct) pct.textContent = `${Math.round(s * 100)}%`; });
        } else {
          box._pz.reset();
        }
      } catch (err) {
        canvas.innerHTML = `<div class="pv-error">${esc(TEXT.diagramError)}: ${esc(err?.message || String(err))}</div>`;
      }
    }

    if (!themeObserver) {
      let reTimer = 0;
      themeObserver = new MutationObserver(() => {
        if (!lastMermaids.length) return;
        clearTimeout(reTimer);
        reTimer = setTimeout(() => renderMermaids(lastMermaids, lastToken).catch(() => {}), 80);
      });
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    }
  }

  async function renderMaths(maths, token) {
    if (!maths.length) return;
    const katex = await loadKatex();
    if (token !== lastToken) return;

    for (const el of host.querySelectorAll("[data-math-idx]")) {
      const idx = Number(el.dataset.mathIdx);
      const item = maths[idx];
      if (!item) continue;
      try {
        const html = katex.renderToString(item.expr, {
          displayMode: item.display,
          throwOnError: false,
          strict: false,
          trust: false,
        });
        if (item.display) {
          el.innerHTML = `<div class="pv-math-inner">${html}</div>${item.num ? `<span class="pv-eq-num">(${item.num})</span>` : ""}`;
        } else {
          el.innerHTML = html;
        }
        el.dataset.rendered = "1";
      } catch (err) {
        el.innerHTML = `<span class="pv-error">${esc(TEXT.mathError)}</span>`;
      }
    }
  }

  async function loadGithubCard(card, btn) {
    const url = card.dataset.ghUrl;
    const body = card.querySelector(".pv-gh-body");
    if (!url || !body || !fetchGithubSnippet) return;

    btn.disabled = true;
    btn.textContent = TEXT.loadingSnippet;
    try {
      const data = await fetchGithubSnippet(url);
      const lines = data.code ? data.code.split("\n") : [];
      if (!lines.length) {
        body.hidden = false;
        body.innerHTML = `<div class="pv-gh-msg">${esc(TEXT.snippetEmpty)}</div>`;
        btn.textContent = TEXT.loadSnippet;
        btn.disabled = false;
        return;
      }
      const nums = lines.map((_, i) => `<span class="pv-lnum">${data.startLine + i}</span>`).join("\n");
      const lang = langFromPath(data.path || card.dataset.ghPath || "");
      body.hidden = false;
      body.innerHTML = `<pre class="pv-code pv-gh-pre"><div class="pv-lnums" aria-hidden="true">${nums}</div><div class="pv-code-body"><code data-lang="${esc(lang)}">${esc(data.code)}</code></div></pre>`;
      const codeEl = body.querySelector("code");
      highlightInto(codeEl, data.code, lang).catch(() => {});
      btn.textContent = TEXT.copy;
      btn.disabled = false;
      btn.dataset.ghCopy = "1";
      card.dataset.ghLoaded = "1";
      card._ghCode = data.code;
    } catch (err) {
      body.hidden = false;
      body.innerHTML = `<div class="pv-error">${esc(err?.message || String(err))}</div>`;
      btn.textContent = TEXT.retrySnippet;
      btn.disabled = false;
    }
  }

  // Delegated click handler for preview-power controls
  host.addEventListener("click", (e) => {
    // Footnote jump
    const fnLink = e.target.closest("a[data-fn-jump]");
    if (fnLink) {
      e.preventDefault();
      e.stopPropagation();
      const target = host.querySelector(`[id="${CSS.escape(fnLink.dataset.fnJump)}"]`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    // Code block copy button
    const copyBtn = e.target.closest(".pv-code-copy");
    if (copyBtn) {
      e.preventDefault();
      const code = copyBtn.closest(".pv-code-wrap")?.querySelector("code")?.textContent ?? "";
      navigator.clipboard?.writeText(code).then(() => {
        copyBtn.textContent = TEXT.copied;
        copyBtn.classList.add("is-copied");
        setTimeout(() => { copyBtn.textContent = TEXT.copy; copyBtn.classList.remove("is-copied"); }, 1400);
      }).catch(() => {
        copyBtn.textContent = TEXT.copyFailed;
        setTimeout(() => { copyBtn.textContent = TEXT.copy; }, 1400);
      });
      return;
    }

    // Mermaid toolbar actions
    const mBtn = e.target.closest("[data-m-act]");
    if (mBtn) {
      e.preventDefault();
      const box = mBtn.closest(".pv-mermaid");
      const act = mBtn.dataset.mAct;
      if (act === "in") box?._pz?.zoomIn();
      else if (act === "out") box?._pz?.zoomOut();
      else if (act === "reset") box?._pz?.reset();
      else if (act === "full") {
        const svg = box?.querySelector(".pv-mermaid-canvas svg");
        if (svg) openLightbox({ title: TEXT.diagramPreview, contentEl: svg.cloneNode(true), returnFocus: mBtn });
      }
      return;
    }

    // GitHub snippet card load / copy
    const ghBtn = e.target.closest(".pv-gh-load");
    if (ghBtn) {
      e.preventDefault();
      const card = ghBtn.closest(".pv-gh-card");
      if (!card) return;
      if (ghBtn.dataset.ghCopy === "1" && typeof card._ghCode === "string") {
        navigator.clipboard?.writeText(card._ghCode).then(() => {
          ghBtn.textContent = TEXT.copied;
          setTimeout(() => { ghBtn.textContent = TEXT.copy; }, 1400);
        }).catch(() => {});
      } else {
        loadGithubCard(card, ghBtn);
      }
      return;
    }

    // Zoomable image viewer
    const img = e.target.closest("img.pv-img");
    if (img) {
      e.preventDefault();
      const clone = document.createElement("img");
      clone.src = img.src;
      clone.alt = img.alt;
      clone.className = "pv-lb-img";
      openLightbox({ title: img.alt || TEXT.imagePreview, contentEl: clone, returnFocus: img });
    }
  });

  // Keyboard support on images & mermaid blocks
  host.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      const img = e.target.closest("img.pv-img");
      if (img) { e.preventDefault(); img.click(); return; }
    }
    const box = e.target.closest(".pv-mermaid");
    if (box?._pz) {
      if (e.key === "+" || e.key === "=") { e.preventDefault(); box._pz.zoomIn(); }
      else if (e.key === "-") { e.preventDefault(); box._pz.zoomOut(); }
      else if (e.key === "0") { e.preventDefault(); box._pz.reset(); }
    }
  });

  return {
    /** Run async enhancements (Mermaid, KaTeX, active find re-highlight) after innerHTML is set. */
    enhance(ctx, token) {
      lastToken = token;
      lastMermaids = ctx?.mermaids || [];
      if (ctx?.maths?.length) renderMaths(ctx.maths, token).catch(() => {});
      if (ctx?.mermaids?.length) renderMermaids(ctx.mermaids, token).catch(() => {});
      find.refresh();
    },
    find,
    closeLightbox,
  };
}

// ── Selftest suite (called from main.js selftest) ────────────────────────────
export async function selftestPreviewPower({ preview, host, setMode, check, sleep }) {
  const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const sample = [
    "# Preview Power",
    "",
    "<!-- secret html comment -->",
    "<script>window.__pvXss=1</script><img src=x onerror=\"window.__pvXss=2\"><mark onclick=\"window.__pvXss=3\">bad</mark>",
    "",
    "Highlight <mark>important span</mark>, water H~2~O, energy E=mc^2^, and ~~struck~~.",
    "",
    "Cross **element** match test and ref[^n1].",
    "",
    "Swatches: `#D6451F`, `rgb(42, 120, 200)`, `hsl(140 50% 45%)`, plain `token`.",
    "",
    "- [x] Completed task",
    "- [ ] Pending task",
    "",
    "Inline math $a^2 + b^2 = c^2$ and numbered block:",
    "",
    "$$",
    "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
    "$$",
    "",
    "```js filename=\"demo.js\" title=\"Greeting\" line=2-3",
    "const name = 'Nib';",
    "function greet(who) {",
    "  return `Hello ${who}`;",
    "}",
    "```",
    "",
    "```mermaid",
    "graph LR",
    "  A[Start] --> B[End]",
    "```",
    "",
    "https://github.com/rust-lang/rust/blob/main/README.md#L1-L5",
    "",
    `![Pixel sample](${TINY_PNG})`,
    "",
    "[^n1]: Footnote explanation here.",
  ].join("\n");

  setMode("preview");
  preview.set(sample, true);
  await sleep(1200);

  check("preview-power sanitizes scripts and event handlers", !window.__pvXss && !host.querySelector("script"));
  check("preview-power hides HTML comments", !(host.textContent || "").includes("secret html comment"));
  check("preview-power renders <mark> highlight", host.querySelector("mark")?.textContent === "important span");
  check("preview-power renders sub, sup, strikethrough, task list",
    host.querySelector("sub")?.textContent === "2"
    && host.querySelector("sup:not(.pv-fn-ref)")?.textContent === "2"
    && host.querySelector("del")?.textContent === "struck"
    && host.querySelectorAll("li.task input[type=checkbox]").length === 2);
  check("preview-power renders GFM footnotes",
    !!host.querySelector(".pv-fn-ref a[data-fn-jump]")
    && (host.querySelector(".pv-footnotes li")?.textContent || "").includes("Footnote explanation here."));
  check("preview-power renders color swatches for hex/rgb/hsl only",
    host.querySelectorAll("code.pv-color-code .pv-swatch").length === 3);

  const wrap = host.querySelector(".pv-code-wrap");
  check("preview-power code block meta, line highlights, copy button",
    !!wrap
    && (wrap.querySelector(".pv-code-lang")?.textContent || "").includes("JavaScript")
    && wrap.querySelector(".pv-code-file")?.textContent === "demo.js"
    && wrap.querySelector(".pv-code-title")?.textContent === "Greeting"
    && wrap.querySelectorAll(".pv-hl-line.is-hl").length === 2
    && wrap.querySelectorAll(".pv-lnum.is-hl").length === 2
    && !!wrap.querySelector(".pv-code-copy"));

  check("preview-power lazy-loads KaTeX inline + numbered block",
    !!host.querySelector(".pv-math-inline .katex")
    && !!host.querySelector(".pv-math-block .katex")
    && host.querySelector(".pv-eq-num")?.textContent === "(1)");

  const mmd = host.querySelector(".pv-mermaid");
  const mmdSvg = mmd?.querySelector(".pv-mermaid-canvas svg");
  check("preview-power lazy-loads Mermaid SVG without scripts", !!mmdSvg && !mmdSvg.querySelector("script"));
  mmd?.querySelector('[data-m-act="in"]')?.click();
  const zoomedPct = mmd?.querySelector(".pv-m-pct")?.textContent;
  mmd?.querySelector('[data-m-act="reset"]')?.click();
  const resetPct = mmd?.querySelector(".pv-m-pct")?.textContent;
  mmd?.querySelector('[data-m-act="full"]')?.click();
  await sleep(60);
  const lbHasSvg = !!document.querySelector(".pv-lb-scrim .pv-lb-canvas svg");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await sleep(40);
  check("preview-power Mermaid zoom, reset, fullscreen viewer",
    zoomedPct === "125%" && resetPct === "100%" && lbHasSvg && !document.querySelector(".pv-lb-scrim"));

  const ghCard = host.querySelector(".pv-gh-card");
  check("preview-power GitHub card renders without auto-fetching",
    !!ghCard && ghCard.querySelector(".pv-gh-load")?.textContent === TEXT.loadSnippet && ghCard.querySelector(".pv-gh-body")?.hidden === true);

  host.querySelector("img.pv-img")?.click();
  await sleep(60);
  const lbHasImg = !!document.querySelector(".pv-lb-scrim .pv-lb-img");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await sleep(40);
  check("preview-power image click opens zoomable lightbox", lbHasImg && !document.querySelector(".pv-lb-scrim"));

  // Find-in-preview across elements and inside syntax-highlighted code blocks
  preview.find.search("Cross element");
  const crossHits = preview.find.state().count;
  preview.find.search("who");
  const codeHits = preview.find.state().count;
  const hitInCode = !!host.querySelector("pre.pv-code mark.pv-find-hit");
  preview.find.next();
  const nextActive = preview.find.state().active;
  preview.find.prev();
  const prevActive = preview.find.state().active;
  preview.find.close();
  check("preview-power find-in-preview across elements + code blocks",
    crossHits >= 1 && codeHits >= 2 && hitInCode && nextActive === 1 && prevActive === 0 && !host.querySelector("mark.pv-find-hit"));

  // Performance: 500-line note renders fast synchronously
  const bigLines = [];
  for (let i = 1; i <= 100; i++) {
    bigLines.push(`## Section ${i}`, "", `Paragraph ${i} with <mark>highlight</mark>, \`#D6451F\`, and H~2~O.`, "", `- [x] Task ${i}`);
  }
  const t0 = performance.now();
  preview.set(bigLines.join("\n"), true);
  const dt = performance.now() - t0;
  check(`preview-power 500-line note renders fast (${Math.round(dt)}ms)`, dt < 250);
  setMode("source");
}
