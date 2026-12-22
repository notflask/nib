// Language check without the DOM: Markdown -> annotated paragraphs, the built-in offline rules, the server address,
// the answer parser and the request queue with its cache. Tested by scripts/lang-check-test.mjs.

// ── Server address ──────────────────────────────────────────────────────────
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PUBLIC_HOSTS = /(^|\.)languagetool(plus)?\.(org|com)$/i;

/** What the user typed -> { url, local, public } of the check endpoint, or { error: "invalid" | "insecure" }, or null when empty. */
export function parseServer(input) {
  const s = String(input || "").trim();
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { return { error: "invalid" }; }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || u.search || u.hash) return { error: "invalid" };
  const local = LOOPBACK.has(u.hostname.toLowerCase());
  if (u.protocol === "http:" && !local) return { error: "insecure" };
  const base = u.pathname.replace(/\/+$/, "").replace(/\/check$/, "").replace(/\/v2$/, "");
  return { url: `${u.origin}${base}/v2/check`, local, public: PUBLIC_HOSTS.test(u.hostname) };
}

// ── Markdown -> paragraphs ──────────────────────────────────────────────────
const SPLIT_AT = 1500, MAX_LINE = 12000;
const PREFIX = /^[ \t]*(?:>[ \t]?)*(?:[ \t]*\[![A-Za-z]+\][+-]?[ \t]*)?[ \t]*(?:#{1,6}(?:[ \t]+|$)|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX/-]\][ \t]+)?|\[\^[^\]\n]+\]:[ \t]*)?/;
const BARE = /^[ \t]*(?:>[ \t]?)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?/;
const HTML_BLOCK = /^<\/?(address|article|aside|blockquote|body|br|caption|center|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|iframe|img|li|link|main|menu|meta|nav|ol|optgroup|option|p|picture|pre|script|section|source|style|summary|svg|table|tbody|td|textarea|tfoot|th|thead|tr|track|ul|video)(\s|\/?>|$)/i;

const HIDDEN = "\uE000";   // stands for a formula: never sent, never checked, same length
/** `doc` with the given [{ from, to }] formulas (math-context.js, which knows the LaTeX and Typst rules) blanked out. */
export function maskFormulas(doc, spans) {
  let out = "", at = 0;
  for (const s of spans) { out += doc.slice(at, s.from) + doc.slice(s.from, s.to).replace(/[^\n]/g, HIDDEN); at = s.to; }
  return out + doc.slice(at);
}

/** Splits a note into the paragraphs worth checking: [{ from, text }]. Code, formulas, front matter and HTML blocks are left out. */
export function splitBlocks(doc) {
  const out = [];
  let from = -1, end = 0;
  const flush = () => {
    if (from >= 0) { const text = doc.slice(from, end); if (/\p{L}/u.test(text)) out.push({ from, text }); }   // nothing to check without a letter
    from = -1;
  };
  let fence = null, until = null, front = false, indented = false, blank = true, inList = false;
  for (let pos = 0, n = 0; pos <= doc.length; n++) {
    let nl = doc.indexOf("\n", pos);
    if (nl < 0) nl = doc.length;
    const line = doc.slice(pos, nl), start = pos, t = line.trim();
    pos = nl + 1;
    if (n === 0 && t === "---" && doc.indexOf("\n---", nl) >= 0) { front = true; continue; }
    if (front) { if (t === "---" || t === "...") front = false; continue; }
    if (fence) {
      const c = line.replace(BARE, "").trim();
      if (c.startsWith(fence) && /^(`+|~+)$/.test(c)) { fence = null; blank = true; }
      continue;
    }
    if (until) { if (until.test(line)) { until = null; blank = true; } continue; }
    if (!t) { flush(); blank = true; continue; }
    const c = line.replace(BARE, "");
    const open = /^(`{3,}(?=[^`]*$)|~{3,})/.exec(c);
    if (open) { flush(); fence = open[1]; continue; }
    const deep = /^(\t| {4})/.test(line);
    if (deep && !inList && (blank || indented)) { flush(); indented = true; continue; }
    indented = false;
    if (c.startsWith("$$")) { flush(); if (c.indexOf("$$", 2) < 0) until = /\$\$/; continue; }
    if (t === "$") { flush(); until = /^\s*\$\s*$/; continue; }
    if (c.startsWith("<!--") && !c.includes("-->")) { flush(); until = /-->/; continue; }
    if (c === "%%") { flush(); until = /^\s*%%\s*$/; continue; }
    const tag = HTML_BLOCK.exec(c);
    if (tag) {
      flush();
      const name = tag[1].toLowerCase();
      if (/^(pre|script|style|textarea|svg)$/.test(name)) { if (!new RegExp(`</${name}>`, "i").test(c)) until = new RegExp(`</${name}>`, "i"); }
      else until = /^\s*$/;
      continue;
    }
    if (line.length > MAX_LINE || /^\[[^\]^\n]+\]:\s*\S+/.test(t) || /^([-*_])([ \t]*\1){2,}$/.test(t)) { flush(); blank = false; continue; }
    const heading = /^#{1,6}\s/.test(c);
    const item = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/.test(line);
    if (item) inList = true; else if (blank && !/^\s/.test(line)) inList = false;
    if (heading || (from >= 0 && end - from > SPLIT_AT && (item || /[.!?…]["“”»)]?\s*$/.test(doc.slice(from, end)) || end - from > 3 * SPLIT_AT))) flush();
    if (from < 0) from = start;
    end = nl;
    if (heading) flush();
    blank = false;
  }
  flush();
  return out;
}

// Inline things that are not prose. [regex, kind, what the server reads instead]
const OPAQUE = 2, MARK = 1;
const INLINE = [
  [/\uE000+(?:\n\uE000+)*/g, "X"],
  [/(?<!\\)(`+)(?!`)(?:[\s\S]*?[^`])?\1(?!`)/g, "X"],
  [/<(code|kbd|pre|script|style)\b[^<>]*>[\s\S]*?<\/\1>/gi, "X"],
  [/\$\$[\s\S]+?\$\$/g, "X"],
  [/(?<![\\$])\$(?!\$)(?:\\.|[^$\\\n])+\$(?![\d$])/g, "X"],
  [/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, ""],
  [/<(?:[a-z][a-z0-9+.-]+:|[^\s<>@]+@)[^\s<>]*>/gi, "X"],
  [/!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ""],
];
const LATER = [
  [/\[\^[^\]\n]+\]/g, ""],
  [/(?<![^\s])\^[A-Za-z0-9-]+(?=[ \t]*$)/gm, ""],                   // block id: paragraph ^id
  [/\^[^\s^]+\^|(?<!~)~[^\s~]+~(?!~)/g, ""],                        // ^superscript^ and ~subscript~
  [/\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>()\]]*[^\s<>()\].,;:!?'"“”»]/g, "X"],
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, "X"],
  [/(?<![^\s(])(?:~|\.{1,2})?\/[^\s()]*[\p{L}\p{N}_/]|(?<![^\s(])[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_.-]+)*\.(?:js|ts|rs|py|md|json|css|html|sh|toml|yml|yaml|txt|pdf|png|jpg)(?![\p{L}\p{N}])/gu, "X"],
  [/(?<![^\s(])#[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*/gu, ""],
  [/(?<![^\s(])@\d{4}-\d{2}-\d{2}/g, ""],
  [/:[a-z0-9_+-]*[a-z][a-z0-9_+-]*:/g, ""],
];

/**
 * One paragraph -> { tokens: [{ s, e, kind, as }] (not prose, sorted), mask (same length; markup \x01, opaque \x02),
 * items: offsets where a list item or table cell starts }.
 */
export function analyze(text) {
  const used = new Uint8Array(text.length), tokens = [], items = new Set();
  const take = (s, e, kind, as = "") => {
    if (e <= s) return;
    for (let i = s; i < e; i++) if (used[i]) return;
    used.fill(kind, s, e);
    tokens.push({ s, e, kind, as });
  };
  const view = () => { let v = "", at = 0; for (const t of [...tokens].sort((a, b) => a.s - b.s)) { v += text.slice(at, t.s) + (t.kind === OPAQUE ? "\x02" : "\x01").repeat(t.e - t.s); at = t.e; } return v + text.slice(at); };

  for (const [re, as] of INLINE) for (const m of view().matchAll(re)) take(m.index, m.index + m[0].length, OPAQUE, as);

  // Line starts: list, quote and heading markers, table pipes.
  const lines = text.split("\n");
  const table = lines.length > 1 && /^[\s>]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-*:?[ \t]*)*$/.test(lines[1]) && lines[1].includes("|") || /^[\s>]*\|/.test(lines[0]);
  for (let i = 0, at = 0; i < lines.length; at += lines[i].length + 1, i++) {
    const line = lines[i];
    const p = PREFIX.exec(line)[0];
    const starts = /[-*+#|]|\d[.)]/.test(p);
    if (table) {
      if (i) take(at - 1, at, MARK, "\n\n");
      if (/^[\s>|:-]+$/.test(line) && line.includes("-")) { take(at, at + line.length, MARK); continue; }
      for (const m of line.matchAll(/(?<!\\)[ \t]*\|[ \t]*/g)) { take(at + m.index, at + m.index + m[0].length, MARK, "\n\n"); items.add(at + m.index + m[0].length); }
      continue;
    }
    if (i && starts) take(at - 1, at, MARK, "\n\n");
    if (p) { take(at, at + p.length, MARK); if (starts) items.add(at + p.length); }
  }

  // Links: the text is prose, the target is not.
  for (const m of view().matchAll(/\[\[([^\]\n|]*\|)?([^\]\n]*)\]\]/g)) {
    const e = m.index + m[0].length;
    if (m[1]) { take(m.index, m.index + 2 + m[1].length, MARK); take(e - 2, e, MARK); }
    else take(m.index, e, OPAQUE, "X");
  }
  for (const m of view().matchAll(/\[((?:[^\[\]\n]|\[[^\]\n]*\])*)\](\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]\n]*\])/g)) {
    take(m.index, m.index + 1, MARK);
    take(m.index + 1 + m[1].length, m.index + m[0].length, MARK);
  }
  for (const [re, as] of LATER) for (const m of view().matchAll(re)) take(m.index, m.index + m[0].length, OPAQUE, as);
  for (const m of view().matchAll(/<\/?[A-Za-z][^<>\n]*>/g)) take(m.index, m.index + m[0].length, MARK, /^<br/i.test(m[0]) ? "\n" : "");
  for (const m of view().matchAll(/(?:\*{1,3}|~~|==|(?<![\p{L}\p{N}])_{1,3}|_{1,3}(?![\p{L}\p{N}]))/gu)) {
    const e = m.index + m[0].length;
    if (/\S/.test(text[m.index - 1] || "") || /\S/.test(text[e] || "")) take(m.index, e, MARK);
  }
  for (const m of view().matchAll(/\\(?=[^\s\p{L}\p{N}])/gu)) take(m.index, m.index + 1, MARK);

  tokens.sort((a, b) => a.s - b.s);
  return { tokens, mask: view(), items };
}

/** LanguageTool's `data.annotation`: text and markup in order, so offsets stay those of the paragraph. */
export function annotate(text, { tokens }) {
  const out = [];
  let at = 0;
  for (const t of tokens) {
    if (t.s > at) out.push({ text: text.slice(at, t.s) });
    out.push(t.as ? { markup: text.slice(t.s, t.e), interpretAs: t.as } : { markup: text.slice(t.s, t.e) });
    at = t.e;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

// ── Language guess (only to pick rules and to batch requests; the server detects what is unclear) ──
const WORDS = {
  de: new Set("der die das und ist nicht ich ein eine mit für auf auch dass sich den dem wir sie es zu von im sind wird oder aber wenn noch wie bei einen einer kann".split(" ")),
  en: new Set("the and is are of to in it you that this for with was be have not on as at but they we can will an or if from by".split(" ")),
};
/** "de", "en", "uk", "ru" or null when unsure. */
export function guessLanguage(text) {
  const cyr = (text.match(/\p{Script=Cyrillic}/gu) || []).length, lat = (text.match(/\p{Script=Latin}/gu) || []).length;
  if (cyr > lat) return /[іїєґ]/i.test(text) ? "uk" : /[ыэъё]/i.test(text) ? "ru" : null;
  let de = /[äöüß]/i.test(text) ? 1 : 0, en = 0;
  for (const [w] of text.toLowerCase().matchAll(/\p{L}+/gu)) { if (WORDS.de.has(w)) de++; if (WORDS.en.has(w)) en++; }
  return de >= 2 && de > 2 * en ? "de" : en >= 2 && en > 2 * de ? "en" : null;
}

// ── Built-in rules: few, and only where a false alarm is very unlikely ──
// Words that legitimately come twice in a row ("die, die …", "I had had …", "очень очень").
const DOUBLE_OK = new Set("die der das den dem sie that had is bye ha no so very much more la na new sehr ganz viel nun очень дуже ну да так".split(" "));

export function localRules(text, { mask }, language) {
  const out = [];
  const add = (from, to, rule, message, replacements, cat = "grammar") => out.push({ from, to, rule, message, replacements, cat, local: true });
  for (const m of mask.matchAll(/(?<![\p{L}\p{N}'’.-])(\p{L}{2,}) +(\1)(?![\p{L}\p{N}'’-]|\.\p{L})/giu)) {
    if (m[2] !== m[2].toLowerCase() || DOUBLE_OK.has(m[2].toLowerCase())) continue;
    add(m.index, m.index + m[0].length, "NIB_DOUBLE_WORD", "doubleWord", [text.slice(m.index, m.index + m[1].length)]);
  }
  for (const m of mask.matchAll(/(?<=[\p{L}\p{N},;)])  (?=[\p{L}\p{N}(„“«])/gu)) {
    const a = mask.lastIndexOf("\n", m.index) + 1, b = mask.indexOf("\n", m.index);
    const line = mask.slice(a, b < 0 ? mask.length : b);
    if (line.includes("\t") || (line.match(/\S {2,}(?=\S)/g) || []).length > 1) continue;   // aligned columns
    add(m.index, m.index + 2, "NIB_DOUBLE_SPACE", "doubleSpace", [" "], "style");
  }
  for (const m of mask.matchAll(/(?<=[\p{L}\p{N}])( +)([,;.!?])(?=\s|$)/gu)) add(m.index, m.index + m[0].length, "NIB_SPACE_BEFORE", "spaceBefore", [m[2]], "style");

  // Opening brackets and quotes that are never closed in the paragraph. A lone closing one is often a list mark: ignored.
  if (text.length <= SPLIT_AT) {
    for (const [open, close] of [["(", ")"], ["[", "]"]]) {
      const stack = [];
      for (let i = 0; i < mask.length; i++) {
        if (mask[i] === open && !/[:;=8][-^']?$/.test(mask.slice(0, i))) stack.push(i);
        else if (mask[i] === close) stack.pop();
      }
      if (stack.length) add(stack.at(-1), stack.at(-1) + 1, "NIB_UNCLOSED_BRACKET", "unclosedBracket", []);
    }
    const lone = (at) => add(at, at + 1, "NIB_UNCLOSED_QUOTE", "unclosedQuote", []);
    const low = mask.lastIndexOf("„");
    if (low >= 0 && !/[“”"]/.test(mask.slice(low + 1))) lone(low);
    else if (mask.includes("«") && !mask.includes("»")) lone(mask.indexOf("«"));
    else if (mask.includes("“") && !mask.includes("”") && low < 0) lone(mask.indexOf("“"));
    const straight = [...mask.matchAll(/(?<!\p{N})"/gu)];
    if (straight.length === 1 && low < 0 && (mask.match(/"/g) || []).length === 1) lone(straight[0].index);
  }

  const lang = language === "auto" ? guessLanguage(mask) : language;
  if (lang && lang.startsWith("de") && lang !== "de-CH") {
    for (const m of mask.matchAll(/(?<![^\s(\[–—])"(?=[^\s"])([^"\n]{0,200}[^\s"])"(?![\p{L}\p{N}"])/gu)) {
      const to = m.index + m[0].length;
      add(m.index, to, "NIB_DE_QUOTES", "germanQuotes", ["„" + text.slice(m.index + 1, to - 1) + "“"], "style");
    }
    for (const m of mask.matchAll(/(?<!\p{L})((?:[Ii]ch|[Ww]ir) (?:denke|denken|glaube|glauben|hoffe|hoffen), )das(?= (?:ich|du|er|wir|ihr|es|man) )/gu)) {
      add(m.index + m[1].length, m.index + m[1].length + 3, "NIB_DE_DASS", "dass", ["dass"]);
    }
  }
  if (!lang || lang.startsWith("en")) {
    for (const m of mask.matchAll(/\b(could|should|would|must|might) of(?= (?:been|had|done|gone|seen|made|taken|known)\b)/gi)) add(m.index, m.index + m[0].length, "NIB_EN_OF_HAVE", "ofHave", [m[1] + " have"]);
  }
  return out;
}

// ── Server answer ───────────────────────────────────────────────────────────
const DU_SIE = /DU_UPPER|DUZEN|SIEZEN|DU_SIE|SIE_DU/;
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

/** Matches of one request, in offsets of the text that was sent. Throws Error("answer") on anything unexpected. */
export function parseMatches(body) {
  let data;
  try { data = JSON.parse(body); } catch { throw new Error("answer"); }
  if (!Array.isArray(data?.matches)) throw new Error("answer");
  const out = [];
  for (const m of data.matches.slice(0, 2000)) {
    if (!Number.isInteger(m?.offset) || !Number.isInteger(m.length) || m.offset < 0 || m.length <= 0) continue;
    const rule = str(m.rule?.id, 100), type = str(m.rule?.issueType, 40).toLowerCase(), group = str(m.rule?.category?.id, 60);
    if (DU_SIE.test(rule)) continue;
    const cat = type === "misspelling" || group === "TYPOS" ? "spelling"
      : /style|register|typographical|locale/.test(type) || /STYLE|REDUNDANCY|TYPOGRAPHY|PLAIN_ENGLISH/.test(group) ? "style" : "grammar";
    out.push({
      from: m.offset, to: m.offset + m.length, rule, cat,
      ruleName: str(m.rule?.description, 120), message: str(m.message, 500),
      replacements: (Array.isArray(m.replacements) ? m.replacements : []).map((r) => str(r?.value, 100)).filter((v, i) => i < 5 && typeof m.replacements[i]?.value === "string"),
    });
  }
  return out;
}

/** The matches that fall into one paragraph at `base`, without those about things the server never saw as prose. */
export function fitMatches(matches, base, text, info) {
  const out = [];
  for (const m of matches) {
    const from = m.from - base, to = m.to - base;
    if (from < 0 || to > text.length) continue;
    let marked = 0, opaque = false;
    for (const t of info.tokens) {
      const n = Math.min(to, t.e) - Math.max(from, t.s);
      if (n <= 0) continue;
      if (t.kind === OPAQUE) opaque = true; else marked += n;
    }
    if (opaque || marked >= to - from) continue;
    if (/WHITESPACE|CONSECUTIVE_SPACES|COMMA_PARENTHESIS/.test(m.rule) && /[\x01\x02]/.test(info.mask.slice(Math.max(0, from - 1), to + 1))) continue;
    if (m.rule === "UPPERCASE_SENTENCE_START" && info.items.has(from)) continue;
    out.push({ ...m, from, to, replacements: marked ? [] : m.replacements });   // a replacement must not swallow markup
  }
  return out;
}

/** Server matches win; a built-in one stays only where the server said nothing. */
export const merge = (server, local) => [...server, ...local.filter((l) => !server.some((s) => s.from < l.to && l.from < s.to))];

/** Drops what the user turned off or added to the dictionary. */
export function allowed(issue, word, { words, rules }) {
  if (rules.has(issue.rule)) return false;
  return issue.cat !== "spelling" || !(words.has(word) || words.has(word.toLowerCase()));
}

// ── Transport and queue ─────────────────────────────────────────────────────
const MAX_ANSWER = 2 * 1024 * 1024;

/** The browser's own request: no redirects, no cookies, no referrer. */
export async function fetchTransport(url, body, signal) {
  const r = await fetch(url, {
    method: "POST", body, signal, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
  });
  const text = await r.text();
  if (text.length > MAX_ANSWER) throw new Error("size");
  return { status: r.status, body: text };
}

const BATCH = 4000, CODES = /^(network|timeout|redirect|size|address|answer|rate|http|blocked)$/;
const FIXED = { de: "de-DE", en: "en-US", uk: "uk-UA", ru: "ru-RU" };
export const VARIANTS = { de: "de-DE", en: "en-US" };
const guessed = new Map();   // paragraph -> guess: asked for every paragraph on every pass
/** The code sent for a paragraph. `language` is "auto", "de", "en", "uk" or "ru"; `variants` picks DE/AT/CH and US/GB. */
export function blockLanguage(text, language, variants = VARIANTS) {
  let g = language;
  if (g === "auto") {
    g = guessed.get(text);
    if (g === undefined) { if (guessed.size > 5000) guessed.clear(); guessed.set(text, g = guessLanguage(text) || "auto"); }
  }
  return variants[g] || FIXED[g] || "auto";
}

/**
 * Asks the server about paragraphs, two requests at a time, and remembers the answers per paragraph.
 * Nothing leaves unless want() is called with a parsed server address.
 */
export class Checker {
  constructor({ send, onUpdate = () => {}, cache = new Map(), timeout = 15000, pause = 3200 }) {
    Object.assign(this, { send, onUpdate, cache, timeout, pause });
    this.queue = []; this.running = new Set(); this.server = null;
    this.error = null; this.retryAt = 0; this.ok = false; this.last = 0; this.timer = 0;
  }
  key(server, language, text, variants) {
    const code = blockLanguage(text, language, variants);
    return server.url + "\n" + (code === "auto" ? code + variants.de + variants.en : code) + "\n" + text;
  }
  get(server, language, text, variants = VARIANTS) { return server && !server.error ? this.cache.get(this.key(server, language, text, variants)) : undefined; }
  get pending() { return this.queue.length + this.running.size; }

  /** `texts`: paragraphs still to be checked, the most urgent first. Replaces what was queued before. */
  want(texts, server, language, variants = VARIANTS) {
    if (!server || server.error) { this.stop(); return; }
    if (this.server !== server.url) { this.stop(); this.server = server.url; }
    this.opts = { server, language, variants };
    const wanted = new Set(texts);
    for (const job of this.running) if (!job.texts.some((t) => wanted.has(t))) job.abort.abort();
    const busy = new Set([...this.running].flatMap((j) => (j.abort.signal.aborted ? [] : j.texts)));
    this.queue = [...wanted].filter((t) => !busy.has(t) && !this.cache.has(this.key(server, language, t, variants)));
    this.pump();
  }
  stop() {
    this.queue = []; this.server = null; this.error = null; this.retryAt = 0; this.ok = false;
    clearTimeout(this.timer); this.timer = 0;
    for (const job of this.running) job.abort.abort();
  }
  pump() {
    const { server, language, variants } = this.opts || {};
    const gap = server?.public ? this.pause : 0;   // the public service allows only a few requests per minute
    while (this.server && this.queue.length && this.running.size < (server.public ? 1 : 2)) {
      const wait = Math.max(this.retryAt, this.last + gap) - Date.now();
      if (wait > 0) { if (!this.timer) this.timer = setTimeout(() => { this.timer = 0; this.pump(); }, wait); return; }
      const lang = blockLanguage(this.queue[0], language, variants), texts = [this.queue.shift()];
      for (let size = texts[0].length; lang !== "auto" && this.queue.length && blockLanguage(this.queue[0], language, variants) === lang && size + this.queue[0].length < BATCH;) { size += this.queue[0].length; texts.push(this.queue.shift()); }
      this.run(server, lang, texts, variants);
    }
  }
  async run(server, language, texts, variants) {
    const keys = texts.map((t) => this.key(server, this.opts.language, t, variants));
    const job = { texts, abort: new AbortController() };
    this.running.add(job);
    this.last = Date.now();
    let late = false;
    const timer = setTimeout(() => { late = true; job.abort.abort(); }, this.timeout);
    try {
      const annotation = [], parts = [];
      let base = 0;
      for (const text of texts) {
        if (base) { annotation.push({ markup: "\n\n", interpretAs: "\n\n" }); base += 2; }
        const info = analyze(text);
        annotation.push(...annotate(text, info));
        parts.push({ text, base, info });
        base += text.length;
      }
      const form = new URLSearchParams({ data: JSON.stringify({ annotation }), language, disabledRules: "DE_DU_UPPER_LOWER" });
      if (language === "auto") form.set("preferredVariants", variants.de + "," + variants.en);
      const aborted = new Promise((_, no) => job.abort.signal.addEventListener("abort", () => no(new Error("aborted")), { once: true }));
      const res = await Promise.race([this.send(server.url, form.toString(), job.abort.signal), aborted]);
      if (job.abort.signal.aborted) return;
      if (res.status === 429) throw new Error("rate");
      if (res.status >= 300 && res.status < 400) throw new Error("redirect");
      if (res.status !== 200) throw Object.assign(new Error("http"), { status: res.status });
      const matches = parseMatches(res.body);
      parts.forEach((p, i) => this.cache.set(keys[i], fitMatches(matches, p.base, p.text, p.info)));
      while (this.cache.size > 5000) this.cache.delete(this.cache.keys().next().value);
      this.ok = true; this.error = null;
    } catch (e) {
      if (job.abort.signal.aborted && !late) return;
      const code = late ? "timeout" : String(e?.message ?? e);
      this.error = { code: CODES.test(code) ? code : "network", status: e?.status };
      this.ok = false;
      this.queue = [];
      this.retryAt = Date.now() + (this.error.code === "rate" ? 60000 : 10000);
    } finally {
      clearTimeout(timer);
      this.running.delete(job);
      if (this.server === server.url) { this.pump(); this.onUpdate(); }
    }
  }
}
