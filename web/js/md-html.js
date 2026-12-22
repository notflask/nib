// Markdown -> the body of an exported HTML page: the same syntax as the preview, as plain static markup with its own
// small stylesheet. Raw HTML is shown as text, links survive only when harmless, nothing needs a script.
import { Marked, Renderer } from "marked";
import {
  esc, extractFootnotes, FRONT, inlineFootnote, renderSafeHtml, sharedExtensions, subscript, superscript,
  arrange, locate, tocHtml,
} from "./md-ext.js";
import { blockMath, inlineMath } from "./math-syntax.js";
import { degrade } from "./refs.js";
import { staticChart } from "./ext/chart-svg.js";
import { redactCards } from "./ext/card-model.js";
import { EXPORT_CSS, parseTable, staticTable } from "./ext/table-model.js";

const STYLE = `<style>
table{border-collapse:collapse;margin:1em 0}th,td{padding:5px 12px;border-bottom:1px solid #ddd;text-align:left}th[align=center],td[align=center]{text-align:center}th[align=right],td[align=right]{text-align:right}caption{caption-side:bottom;text-align:left;color:#777;font-size:.9em}
.pv-cols{container-type:inline-size;margin:1em 0}.pv-cols-row{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));gap:2em}.pv-col>:first-child{margin-top:0}.pv-col>:last-child{margin-bottom:0}@container (max-width:30rem){.pv-cols-row{grid-template-columns:1fr;gap:1em}}
mark{background:#ffe9a8;color:inherit}kbd{font:.85em ui-monospace,monospace;border:1px solid #bbb;border-bottom-width:2px;border-radius:4px;padding:0 5px}
dt{font-weight:600;margin-top:.8em}dd{margin:0 0 0 1.5em}li:has(>input),li:has(>p>input){list-style:none;margin-left:-1.4em}
.callout,.pv-details{--c:#2f6fdb;margin:1em 0;padding:.7em 1em;border-radius:10px;border:1px solid color-mix(in srgb,var(--c) 30%,transparent);background:color-mix(in srgb,var(--c) 7%,transparent)}
.pv-details{--c:#888}.callout-tip,.callout-success{--c:#1f8a55}.callout-important,.callout-example{--c:#7d55c7}.callout-warning,.callout-question{--c:#b7791f}.callout-caution,.callout-failure,.callout-danger,.callout-bug{--c:#c53d3d}.callout-quote{--c:#888}
.callout-title{display:flex;align-items:center;gap:.5em;font-weight:600}.callout-icon{color:var(--c);flex:none}.callout-chevron{display:none}summary{cursor:pointer}
.callout-body>:last-child,.pv-details-body>:last-child{margin-bottom:0}.pv-toc ul{list-style:none;padding:0}.pv-toc-2{margin-left:1.2em}.pv-toc-3{margin-left:2.4em}.pv-toc-4,.pv-toc-5,.pv-toc-6{margin-left:3.6em}
</style>`;

const SAFE_URL = /^(https?:\/\/|mailto:|#)/i;
const ATTACHMENT = /\.attachments\/([\w.-]+)$/;

/** `image(name)` is the URL to write for an attachment ("" leaves the picture out). */
export function exportBody(markdown, image = () => "") {
  const md = degrade(redactCards(String(markdown))).replace(/\r\n?/g, "\n").replace(FRONT, "");
  const { body, defs } = extractFootnotes(md);
  const order = [];
  let inline = 0;
  const ref = (id) => {
    let n = order.indexOf(id) + 1;
    if (!n) n = order.push(id);
    return `<sup><a href="#fn-${n}">[${n}]</a></sup>`;
  };
  const math = (name, level, start, read) => ({
    name, level, start: (src) => { const i = src.indexOf(start); return i < 0 ? undefined : i; },
    tokenizer(src) { const t = read(src, false); return t && { type: name, raw: t.raw }; },
    renderer: (t) => (level === "block" ? `<p>${esc(t.raw.trim())}</p>\n` : esc(t.raw)),
  });
  const marked = new Marked({
    gfm: true,
    renderer: {
      html: ({ text }) => renderSafeHtml(text),
      // database tables: a static table with every row (false = an ordinary code block)
      code({ text, lang }) {
        const kind = lang?.trim().split(/\s+/)[0];
        if (kind === "nib-chart") { const svg = staticChart(text, md); return svg ? `<figure class="nib-chart">${svg}</figure>\n` : false; }
        if (kind !== "nib-table") return false;
        const r = parseTable(text);
        return r.error || r.blank ? false : staticTable(r.model, { view: false, limit: Infinity });
      },
      link({ href, tokens }) { return `<a href="${SAFE_URL.test(href) ? esc(href) : "#"}">${this.parser.parseInline(tokens)}</a>`; },
      image({ href, text }) {
        const name = ATTACHMENT.exec(href || "")?.[1];
        const src = name && image(name);
        return src ? `<img src="${esc(src)}" alt="${esc(text || "")}">` : "";
      },
      table(token) {
        const html = Renderer.prototype.table.call(this, token);
        return token.caption ? html.replace("<table>", `<table><caption>${this.parser.parseInline(token.caption)}</caption>`) : html;
      },
    },
  });
  marked.use({ extensions: [
    math("mathBlock", "block", "$$", blockMath), math("math", "inline", "$", inlineMath),
    { name: "wikilink", level: "inline", start: (src) => { const i = src.indexOf("[["); return i < 0 ? undefined : i; },
      tokenizer(src) { const m = /^\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(src); return m ? { type: "wikilink", raw: m[0], label: (m[2] || m[1]).trim() } : undefined; },
      renderer: (t) => esc(t.label) },
    ...sharedExtensions, superscript, subscript,
    { name: "footnoteRef", level: "inline", start: (src) => { const i = src.indexOf("[^"); return i < 0 ? undefined : i; },
      tokenizer(src) { const m = /^\[\^([^\s\]]+)\]/.exec(src); return m && defs.has(m[1]) ? { type: "footnoteRef", raw: m[0], id: m[1] } : undefined; },
      renderer: (t) => ref(t.id) },
    { ...inlineFootnote, renderer(t) { const id = "\u00a7" + inline++; defs.set(id, t.text); return ref(id); } },
    { name: "toc", renderer: (t) => tocHtml(t.headings).replace(/ href="#" data-toc="(\d+)"/g, ' href="#h-$1"') },
  ] });

  const tokens = arrange(marked.lexer(body));
  const { headings, toc } = locate(tokens, 0, { tasks: [], items: [], headings: [], toc: [] });
  for (const t of toc) t.headings = headings;
  let heading = 0;
  // ids in the order the contents list counts them (only headings become <hN> here)
  const html = marked.parser(tokens).replace(/<h([1-6])>/g, (_, d) => `<h${d} id="h-${heading++}">`);
  const notes = [];
  for (let i = 0; i < order.length; i++) notes.push(`<li id="fn-${i + 1}">${marked.parseInline(defs.get(order[i]) || "")}</li>`);
  return STYLE.replace("</style>", () => EXPORT_CSS + "</style>") + html + (notes.length ? `<hr><ol>${notes.join("")}</ol>` : "");
}
