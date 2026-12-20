// Rendered Markdown preview. Raw HTML is escaped, links are routed through callbacks, code blocks use the editor's code theme.
import { previewImage, hydrateImages } from "./images.js";
import { Marked } from "marked";
import { highlightInto } from "./editor.js";
import {
  attachPreviewPower, beginParse, endParse, extractFootnotes,
  previewPowerExtensions, previewPowerRenderer, renderFootnotesHtml,
} from "./preview-power.js";

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    ...previewPowerRenderer,
    link({ href, tokens, title }) {
      const inner = this.parser.parseInline(tokens);
      return `<a href="#" data-url="${esc(href || "")}"${title ? ` title="${esc(title)}"` : ""}>${inner}</a>`;
    },
    image(tok) {
      const image = previewImage(tok.raw, esc);
      return image || previewPowerRenderer.image.call(this, tok);
    },
  },
  extensions: [{
    name: "wikilink",
    level: "inline",
    start: (src) => src.indexOf("[["),
    tokenizer(src) {
      const m = /^\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(src);
      return m ? { type: "wikilink", raw: m[0], target: m[1].trim(), label: (m[2] || m[1]).trim() } : undefined;
    },
    renderer: (t) => `<a href="#" class="wikilink${t.missing ? " missing" : ""}" data-wiki="${esc(t.target)}">${esc(t.label)}</a>`,
  }, ...previewPowerExtensions],
});

function stripFront(md) {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

/** Mark each top-level block with the source line it starts on, so split view can scroll in step with the editor. */
function tagLines(host, body, md) {
  try {
    const toks = marked.lexer(body);
    const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(md);
    let line = 1 + (front ? front[0].split("\n").length - 1 : 0);
    const starts = [];
    for (const t of toks) {
      if (t.type !== "space" && t.type !== "def") starts.push(line);
      line += (t.raw.match(/\n/g) || []).length;
    }
    const kids = [...host.children];
    if (kids.length !== starts.length && kids.length !== starts.length + 1) return;   // unknown extra blocks: fall back to proportional
    starts.forEach((l, i) => { kids[i].dataset.line = String(l); });
  } catch { /* scroll sync falls back to proportions */ }
}

export function createPreview(host, { onOpenWiki, onOpenUrl, hasNote, fetchGithubSnippet, staticView = false }) {
  let timer = 0;
  let token = 0;
  const power = attachPreviewPower(host, { fetchGithubSnippet });

  host.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a || a.dataset.fnJump) return;
    e.preventDefault();
    if (a.dataset.wiki) onOpenWiki?.(a.dataset.wiki);
    else if (a.dataset.url) onOpenUrl?.(a.dataset.url);
  });

  function render(md) {
    const mine = ++token;
    const { body, defs } = extractFootnotes(stripFront(md));
    const ctx = beginParse(defs);
    let html = marked.parse(body);
    html += renderFootnotesHtml(ctx, (s) => marked.parseInline(s));
    endParse();
    host.innerHTML = html;
    tagLines(host, body, md);
    const pending = hydrateImages(host, md, staticView);
    for (const h of host.querySelectorAll("h1,h2,h3,h4,h5,h6")) h.tabIndex = 0;
    for (const a of host.querySelectorAll("a")) a.title ||= a.dataset.wiki || a.dataset.url || "";
    for (const a of host.querySelectorAll("a.wikilink")) if (hasNote && !hasNote(a.dataset.wiki)) a.classList.add("missing");
    for (const li of host.querySelectorAll("li > input[type=checkbox]")) li.parentElement.classList.add("task");
    for (const c of host.querySelectorAll("pre.pv-code code")) {
      const text = c.textContent;
      pending.push(highlightInto(c, text, c.dataset.lang).catch(() => {}));
    }
    return Promise.all([...pending, power.enhance(ctx, mine)]);
  }

  return {
    /** Debounced while typing; immediate with `now`. */
    set(md, now = false) {
      clearTimeout(timer);
      if (now) return render(md);
      timer = setTimeout(() => render(md), 120);
      return undefined;
    },
    find: power.find,
    closeLightbox: power.closeLightbox,
  };
}
