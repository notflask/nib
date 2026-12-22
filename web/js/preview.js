// Rendered Markdown preview. Raw HTML is escaped, links are routed through callbacks, code blocks use the editor's code theme.
import { previewImage, hydrateImages } from "./images.js";
import { Marked } from "marked";
import { highlightInto } from "./editor.js";
import {
  attachPreviewPower, beginParse, endParse, extractFootnotes,
  previewPowerExtensions, previewPowerRenderer, renderFootnotesHtml,
} from "./preview-power.js";
import { demoteHeadings, hydrateEmbeds, markBlocks } from "./embeds.js";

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
    start(src) {
      const i = src.indexOf("[[");
      return i > 0 && src[i - 1] === "!" ? i - 1 : i;
    },
    tokenizer(src) {
      const m = /^(!?)\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(src);
      return m ? { type: "wikilink", raw: m[0], embed: !!m[1], target: m[2].trim(), label: (m[3] || m[2]).trim() } : undefined;
    },
    renderer(t) {
      const a = `<a href="#" class="wikilink" data-wiki="${esc(t.target)}">${esc(t.label)}</a>`;
      // `![[…]]`: a link until embeds.js fills it (where there is no way to load notes it stays one)
      return t.embed ? `<span class="embed" data-embed="${esc(t.target)}">${a}</span>` : a;
    },
  }, ...previewPowerExtensions],
});

function stripFront(md) {
  return md.replace(FRONT_RE, "");
}

const FRONT_RE = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

/**
 * Markdown -> top-level parts, each { html, line }: the HTML of one block and the source line it starts on
 * (split view scrolls in step with the editor by it). One lexer pass; the parser runs per block, in order,
 * so footnote and equation numbering come out as they would for the whole document.
 */
function parseParts(md, body, footnotes) {
  const toks = marked.lexer(body);
  const front = FRONT_RE.exec(md);
  let line = 1 + (front ? front[0].split("\n").length - 1 : 0);
  const parts = [];
  let rawHtml = false;
  for (const t of toks) {
    if (t.type !== "space" && t.type !== "def") {
      const one = [t];
      one.links = toks.links;
      parts.push({ html: marked.parser(one), line });
      if (t.type === "html") rawHtml = true;
    }
    line += (t.raw.match(/\n/g) || []).length;
  }
  const fn = footnotes();
  if (fn) parts.push({ html: fn, line: 0 });
  return { parts, rawHtml };
}

export function createPreview(host, options) {
  // `offline`: nothing is fetched from the network (a hover card must not tell anyone it was looked at)
  const { onOpenWiki, onOpenUrl, hasNote, fetchGithubSnippet, staticView = false, offline = false } = options;
  // embeds: `loadNote` finds the note, `self` is the note being shown (null: the open one), `nested` marks a child
  const { loadNote, exists = () => false, self = null, nested = false, chain, budget } = options;
  let timer = 0;
  let token = 0;
  let rendered = Promise.resolve();
  const power = attachPreviewPower(host, { fetchGithubSnippet, nested });

  // a nested preview's clicks reach the outer one
  if (!nested) host.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a || a.dataset.fnJump) return;
    e.preventDefault();
    if (a.dataset.wiki) onOpenWiki?.(a.dataset.wiki, { newTab: e.metaKey || e.ctrlKey });
    else if (a.dataset.url) onOpenUrl?.(a.dataset.url);
  });

  host.addEventListener("auxclick", (e) => {
    const a = e.target.closest("a[data-wiki]");
    if (e.button !== 1 || !a) return;
    e.preventDefault();
    onOpenWiki?.(a.dataset.wiki, { newTab: true });
  });

  // What is on screen, per top-level part: its HTML and the nodes made from it. A later render keeps the nodes of
  // every part whose HTML did not change (highlighted code, typeset formulas, diagrams stay as they are) and only
  // builds the parts that did. Scroll position, selection and images in untouched parts are left alone.
  let shown = [];   // [{ html, nodes }]
  const tpl = document.createElement("template");
  const reusable = (html) => !html.includes("data-note-image");   // image buttons remember their source offset

  function build(html) {
    tpl.innerHTML = html;
    // still inert inside the template: a remote source removed here is never requested
    if (offline) for (const el of tpl.content.querySelectorAll("img, video, audio, source, iframe, object, embed")) {
      for (const a of ["src", "srcset", "poster", "data"]) if (/^\s*(https?:)?\/\//i.test(el.getAttribute(a) || "")) el.removeAttribute(a);
    }
    return [...tpl.content.childNodes];
  }

  /** Lays out `parts` in `host`, reusing nodes from the last render. Returns the elements that are new. */
  function reconcile(parts, full) {
    const pool = new Map();   // html -> [entries], oldest first
    if (!full) for (const e of shown) if (reusable(e.html)) { const l = pool.get(e.html); if (l) l.push(e); else pool.set(e.html, [e]); }
    const next = parts.map((p) => {
      const old = pool.get(p.html)?.shift();
      return old ? { html: p.html, nodes: old.nodes, kept: true, line: p.line } : { html: p.html, nodes: null, kept: false, line: p.line };
    });
    const keep = new Set(next.filter((e) => e.kept).flatMap((e) => e.nodes));
    for (const n of [...host.childNodes]) if (!keep.has(n)) n.remove();
    const fresh = [];
    let ref = host.firstChild;
    for (const e of next) {
      if (!e.kept) { e.nodes = build(e.html); for (const n of e.nodes) if (n.nodeType === 1) fresh.push(n); }
      const first = e.nodes.find((n) => n.nodeType === 1);
      if (first && e.line) first.dataset.line = String(e.line);
      for (const n of e.nodes) {
        if (n === ref) ref = ref.nextSibling;
        else host.insertBefore(n, ref);
      }
    }
    shown = next.map(({ html, nodes }) => ({ html, nodes }));
    return fresh;
  }

  /** querySelectorAll over the new elements only (themselves included). */
  const within = (els, sel) => els.flatMap((el) => [...(el.matches(sel) ? [el] : []), ...el.querySelectorAll(sel)]);

  function render(md, full) {
    const mine = ++token;
    const { body, defs } = extractFootnotes(stripFront(md));
    const ctx = beginParse(defs);
    let parsed;
    try { parsed = parseParts(md, body, () => renderFootnotesHtml(ctx, (s) => marked.parseInline(s))); }
    finally { endParse(); }
    let fresh;
    if (parsed.rawHtml) {
      // raw HTML may open in one block and close in another: let the browser parse the document as a whole
      host.replaceChildren(...build(parsed.parts.map((p) => p.html).join("")));
      shown = [];
      fresh = [...host.children];
      const kids = [...host.children];
      if (kids.length === parsed.parts.length) parsed.parts.forEach((p, i) => { if (p.line) kids[i].dataset.line = String(p.line); });
    } else {
      fresh = reconcile(parsed.parts, full);
    }
    if (nested) {
      demoteHeadings(fresh);
      fresh = [...host.children];
    }
    if (md.includes("^")) markBlocks(host, fresh);
    const pending = hydrateImages(host, md, staticView);
    for (const h of within(fresh, "h1,h2,h3,h4,h5,h6")) h.tabIndex = 0;
    // wiki links have the popup instead of a native tooltip
    for (const a of within(fresh, "a")) a.title ||= (loadNote ? "" : a.dataset.wiki) || a.dataset.url || "";
    if (nested) for (const a of within(fresh, "a.wikilink")) if (/^[#^]/.test(a.dataset.wiki)) a.dataset.wiki = self.title + a.dataset.wiki;
    for (const a of host.querySelectorAll("a.wikilink")) a.classList.toggle("missing", !!hasNote && !hasNote(a.dataset.wiki));
    for (const li of within(fresh, "li > input[type=checkbox]")) li.parentElement.classList.add("task");
    for (const c of within(fresh, "pre.pv-code code")) {
      const text = c.textContent;
      pending.push(highlightInto(c, text, c.dataset.lang).catch(() => {}));
    }
    if (loadNote) pending.push(refreshEmbeds(budget));
    return (rendered = Promise.all([...pending, power.enhance(ctx, mine)]));
  }

  function refreshEmbeds(budget) {
    const own = self ?? options.current?.() ?? null;
    return hydrateEmbeds(host, {
      create: createPreview, loadNote, exists, self: own, budget,
      chain: chain ?? (own ? [own.id + ":"] : []), options: { exists, hasNote, onOpenWiki, onOpenUrl, fetchGithubSnippet, offline },
    });
  }

  return {
    /** Fills embeds again after other notes changed; untouched ones keep their nodes. */
    refreshEmbeds: (budget) => (loadNote ? refreshEmbeds(budget) : Promise.resolve()),
    /** Debounced while typing; immediate with `now`. */
    /** Typing keeps unchanged blocks; `now` (note switch, settings, mode change) rebuilds everything. */
    set(md, now = false) {
      clearTimeout(timer);
      if (now) return render(md, true);
      timer = setTimeout(() => render(md, false), 120);
      return undefined;
    },
    /** Resolves when the last render (images, diagrams, embeds) is in place. */
    settled: () => rendered.catch(() => {}),
    find: power.find,
    closeLightbox: power.closeLightbox,
  };
}
