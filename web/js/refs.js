// Block and section references: `[[Note#Heading]]`, `[[Note^block]]` (also `#^block`, `#L2-L5`) and `![[…]]` embeds.
// Pure Markdown helpers, no DOM, so they run under node (scripts/refs-test.mjs). The link rules for renaming live
// next to the other link code (vault.rs and web/vault-core.js).

export const slug = (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, "").replace(/\s+/g, "-") || "section";

/** Names for headings in order, as the preview's section links use them: duplicates get -1, -2 … */
export function uniqueSlugs(texts) {
  const used = new Set();
  return texts.map((text) => {
    const base = slug(text);
    let name = base, i = 1;
    while (used.has(name) || /^l\d+(?:-l\d+)?$/i.test(name)) name = base + "-" + i++;
    used.add(name);
    return name;
  });
}

/**
 * The inside of a link -> { name, heading?, block? }. An empty name means this note. `^` is a legal character in a
 * title, so it only starts a block id when no note carries the whole text and one carries the part before it.
 */
export function parseRef(raw, exists = () => false) {
  const target = String(raw).split("|")[0].trim();
  const hash = target.indexOf("#");
  if (hash >= 0) {
    const name = target.slice(0, hash).trim(), frag = target.slice(hash + 1).trim();
    if (frag.startsWith("^")) return { name, block: frag.slice(1) };
    return frag ? { name, heading: frag } : { name };
  }
  const m = /^(.*?)\s*\^([A-Za-z0-9-]+)$/.exec(target);
  if (m && !exists(target) && (!m[1] || exists(m[1]))) return { name: m[1], block: m[2] };
  return { name: target };
}

/** What is being typed after `[[`, if it is past a `#` or `^`: { name, sep, query }. */
export function refContext(typed, exists) {
  const hash = typed.indexOf("#");
  if (hash >= 0) {
    const block = typed[hash + 1] === "^", sep = block ? "#^" : "#";
    return { name: typed.slice(0, hash), sep, query: typed.slice(hash + sep.length) };
  }
  const m = /^(.*?)\^([^^]*)$/.exec(typed);
  if (!m || (m[1].trim() && !exists(m[1].trim()))) return null;
  return { name: m[1], sep: "^", query: m[2] };
}

const FRONT = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const ID_AT_END = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/;
const ID_LINE = /^[ \t]*\^([A-Za-z0-9-]+)[ \t]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

/** Lines of the body (front matter removed) and, per line, whether it belongs to a fenced code block. */
function scan(md) {
  const lines = String(md).replace(/\r\n?/g, "\n").replace(FRONT, "").split("\n");
  const code = [];
  let fence = null;
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (fence) {
      code.push(true);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = null;
    } else {
      code.push(!!m);
      if (m) fence = m[1];
    }
  }
  return { lines, code };
}

const plain = (s) => s.replace(ID_AT_END, "")
  .replace(/!?\[\[([^\]|\n]+\|)?([^\]\n]+)\]\]/g, "$2")
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/[*`~]|==/g, "")
  .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "")
  .trim();

function headingsIn({ lines, code }) {
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    if (code[i]) continue;
    const atx = HEADING.exec(lines[i]);
    if (atx) found.push({ line: i, level: atx[1].length, text: plain(atx[2] || "") });
    else if (i && /^ {0,3}(=+|-+)[ \t]*$/.test(lines[i]) && !code[i - 1] && lines[i - 1].trim() && !ITEM.test(lines[i - 1]) && !/^ {0,3}[#>|]/.test(lines[i - 1]))
      found.push({ line: i - 1, level: lines[i].trim()[0] === "=" ? 1 : 2, text: plain(lines[i - 1]) });
  }
  const names = uniqueSlugs(found.map((h) => h.text));
  return found.map((h, i) => ({ ...h, name: names[i] }));
}

export const headings = (md) => headingsIn(scan(md));

/**
 * The blocks a `^id` can name: paragraphs, list items (with their children), quotes, tables, code blocks, headings.
 * { from, to, end, kind, id, text }: lines from..to (inclusive); `end` is the line the id is written on.
 */
function blocksIn({ lines, code }) {
  const out = [];
  const blank = (i) => !lines[i].trim();
  const starts = (i) => code[i] || HEADING.test(lines[i]) || ITEM.test(lines[i]) || ID_LINE.test(lines[i]);
  const indent = (i) => /^[ \t]*/.exec(lines[i])[0].length;
  for (let i = 0; i < lines.length;) {
    if (blank(i)) { i++; continue; }
    const alone = !code[i] && ID_LINE.exec(lines[i]);
    if (alone) { if (out.length) out[out.length - 1].id = alone[1]; i++; continue; }
    let end = i, to = i, kind = "text";
    if (code[i]) {
      kind = "code";
      const fence = FENCE.exec(lines[i])[1];
      while (end + 1 < lines.length && code[end + 1]) {
        end++;
        const close = FENCE.exec(lines[end]);
        if (close && close[1][0] === fence[0] && close[1].length >= fence.length && !lines[end].slice(close[0].length).trim()) break;
      }
      to = end;
    } else if (HEADING.test(lines[i])) {
      kind = "heading";
    } else {
      const item = ITEM.test(lines[i]);
      if (item) kind = "item";
      else if (/^ {0,3}>/.test(lines[i])) kind = "quote";
      else if (/^ {0,3}\|/.test(lines[i])) kind = "table";
      while (end + 1 < lines.length && !blank(end + 1) && !starts(end + 1)) end++;
      to = end;
      if (item) {
        for (let j = end + 1; j < lines.length; j++) {
          if (blank(j)) continue;
          if (indent(j) <= indent(i)) break;
          to = j;
        }
      }
    }
    const last = end;   // nested items and continuation paragraphs become blocks of their own
    const id = kind !== "code" ? ID_AT_END.exec(lines[last])?.[1] ?? null : null;
    out.push({ from: i, to, end: last, kind, id });
    i = last + 1;
  }
  for (const b of out) b.text = lines.slice(b.from, b.end + 1).join("\n");
  return out;
}

export const blocks = (md) => blocksIn(scan(md));

/** Reference definitions (footnotes, `[x]: url`) outside the cut, so links inside an embedded section still work. */
function withDefinitions({ lines, code }, from, to) {
  const part = lines.slice(from, to + 1);
  const defs = lines.filter((l, i) => (i < from || i > to) && !code[i] && /^ {0,3}\[[^\]]+\]:[ \t]*\S/.test(l));
  return (defs.length ? [...part, "", ...defs] : part).join("\n").replace(/\n+$/, "");
}

/** The Markdown a reference points at (the whole body without a fragment), or null when it is not there. */
export function extract(md, ref) {
  const doc = scan(md);
  if (ref.block) {
    const b = blocksIn(doc).find((x) => x.id === ref.block);
    if (!b) return null;
    const cut = doc.lines.slice(b.from, b.to + 1);
    const lead = /^[ \t]*/.exec(cut[0])[0].length;
    return cut.map((l) => (l.slice(0, lead).trim() ? l : l.slice(lead))).join("\n");
  }
  if (!ref.heading) return doc.lines.join("\n");
  const range = /^L(\d+)(?:-L?(\d+))?$/i.exec(ref.heading);
  if (range) {
    // line numbers count the body as the editor shows it
    const all = String(md).split(/\r?\n/), a = Math.max(1, Number(range[1])), b = Number(range[2] || range[1]);
    return a > all.length ? null : all.slice(a - 1, Math.max(a, b)).join("\n");
  }
  const list = headingsIn(doc), want = slug(ref.heading);
  const at = list.findIndex((h) => h.name === want);
  if (at < 0) return null;
  const next = list.slice(at + 1).find((h) => h.level <= list[at].level);
  return withDefinitions(doc, list[at].line, (next ? next.line : doc.lines.length) - 1);
}

/** For exported files: no block ids, and an embed becomes a note of what it pointed at. */
export function degrade(md) {
  let fence = false;
  return String(md).split("\n").map((line) => {
    if (FENCE.test(line)) { fence = !fence; return line; }
    if (fence) return line;
    if (ID_LINE.test(line)) return "";
    return line.replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*(?=\r?$)/, "").replace(/!\[\[([^\]\n]+)\]\]/g, (_, x) => "↪ " + x.split("|")[0]);
  }).join("\n");
}
