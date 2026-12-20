// Rendered Markdown preview. Raw HTML is escaped, links are routed through callbacks, code blocks use the editor's code theme.
import { previewImage, hydrateImages } from "./images.js";
import { Marked } from "marked";
import { highlightInto } from "./editor.js";

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html: ({ text }) => esc(text),
    code({ text, lang }) {
      const l = (lang || "").trim().split(/\s+/)[0];
      // Render line numbers alongside code so CSS can toggle them live without re-rendering.
      const count = Math.max(1, text.replace(/\n$/, "").split("\n").length);
      const nums = Array.from({ length: count }, (_, i) => i + 1).join("\n");
      return `<pre class="pv-code"><div class="pv-lnums" aria-hidden="true">${nums}</div><code data-lang="${esc(l)}">${esc(text)}</code></pre>`;
    },
    link({ href, tokens, title }) {
      const inner = this.parser.parseInline(tokens);
      return `<a href="#" data-url="${esc(href || "")}"${title ? ` title="${esc(title)}"` : ""}>${inner}</a>`;
    },
    image({ href, text, raw }) {
      const image = previewImage(raw, esc);
      if (image) return image;
      return /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(href || "") ? `<img src="${esc(href)}" alt="${esc(text || "")}">` : esc(text || "");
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
  }],
});

function stripFront(md) {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

export function createPreview(host, { onOpenWiki, onOpenUrl, hasNote }) {
  let timer = 0;
  let token = 0;

  host.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    e.preventDefault();
    if (a.dataset.wiki) onOpenWiki?.(a.dataset.wiki);
    else if (a.dataset.url) onOpenUrl?.(a.dataset.url);
  });

  function render(md) {
    const mine = ++token;
    host.innerHTML = marked.parse(stripFront(md));
    hydrateImages(host, md);
    for (const h of host.querySelectorAll("h1,h2,h3,h4,h5,h6")) h.tabIndex = 0;
    for (const a of host.querySelectorAll("a")) a.title ||= a.dataset.wiki || a.dataset.url || "";
    for (const a of host.querySelectorAll("a.wikilink")) if (hasNote && !hasNote(a.dataset.wiki)) a.classList.add("missing");
    for (const li of host.querySelectorAll("li > input[type=checkbox]")) li.parentElement.classList.add("task");
    for (const c of host.querySelectorAll("pre.pv-code code")) {
      const text = c.textContent;
      highlightInto(c, text, c.dataset.lang).catch(() => {});
    }
    void mine;
  }

  return {
    /** Debounced while typing; immediate with `now`. */
    set(md, now = false) {
      clearTimeout(timer);
      if (now) render(md); else timer = setTimeout(() => render(md), 120);
    },
  };
}
