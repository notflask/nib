// Rendered Markdown preview. Raw HTML is escaped, links are routed through callbacks, code blocks use the editor's code theme.
import { previewImage, hydrateImages } from "./images.js";
import { Marked, Renderer } from "marked";
import { highlightInto } from "./editor.js";
import {
  attachPreviewPower, beginParse, endParse, extractFootnotes,
  previewPowerExtensions, previewPowerRenderer, renderFootnotesHtml,
} from "./preview-power.js";
import { FRONT, dueDate, positions, sharedExtensions, tocHtml } from "./md-ext.js";
import { attachInteract } from "./preview-interact.js";
import { icon } from "./icons.js";
import { demoteHeadings, hydrateEmbeds, markBlocks } from "./embeds.js";

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    ...previewPowerRenderer,
    // what the preview can be used for is tagged by position, not by line: edits above must not rebuild the block
    checkbox({ checked, pvTask }) {
      return `<input type="checkbox" class="pv-task"${pvTask == null ? "" : ` data-task="${pvTask}"`}${checked ? " checked" : ""} disabled> `;
    },
    listitem(item) {
      const html = Renderer.prototype.listitem.call(this, item);
      return item.pvItem == null ? html : html.replace("<li", `<li data-li="${item.pvItem}"`);
    },
    table(token) {
      let html = Renderer.prototype.table.call(this, token);
      if (token.caption) html = html.replace("<table>", `<table><caption>${this.parser.parseInline(token.caption)}</caption>`);
      return `<div class="pv-table"><div class="pv-table-scroll">${html}</div></div>\n`;
    },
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
  }, ...sharedExtensions, ...previewPowerExtensions,
  { ...dueDate, renderer: (t) => `<button type="button" class="pv-due" data-date="${t.date}" disabled>${icon("calendar", 13)}<span>${t.date}</span></button>` },
  { name: "toc", renderer: (t) => tocHtml(t.headings) },
  ],
});

/**
 * Markdown -> top-level parts, each { html, line, tasks, items }: the HTML of one block, the source line it starts on
 * (split view scrolls in step with the editor by it) and the lines of the tasks and list items in it. One lexer pass;
 * the parser runs per block, in order, so footnote and equation numbering come out as they would for the whole document.
 */
function parseParts(md, body, map, footnotes) {
  const { tokens, blocks } = positions(md, body, map, marked);
  const parts = [];
  let rawHtml = false;
  for (const { token, line, tasks, items } of blocks) {
    const one = [token];
    one.links = tokens.links;
    const html = marked.parser(one);
    parts.push({ html, line, tasks, items });
    // raw HTML that opens here and closes in another block (allowed tags only, everything else is escaped)
    if (token.type === "html" && unbalanced(html)) rawHtml = true;
  }
  const fn = footnotes();
  if (fn) parts.push({ html: fn, line: 0, tasks: [], items: [] });
  return { parts, rawHtml };
}

const unbalanced = (html) => ["mark", "sub", "sup", "kbd"].some((tag) => html.split(`<${tag}>`).length !== html.split(`</${tag}>`).length);

export function createPreview(host, options) {
  // `offline`: nothing is fetched from the network (a hover card must not tell anyone it was looked at)
  const { onOpenWiki, onOpenUrl, hasNote, fetchGithubSnippet, staticView = false, offline = false } = options;
  // embeds: `loadNote` finds the note, `self` is the note being shown (null: the open one), `nested` marks a child
  const { loadNote, exists = () => false, self = null, nested = false, chain, budget, interact: app = null } = options;
  let timer = 0;
  let token = 0;
  let rendered = Promise.resolve();
  let source = "";   // the text the preview on screen was made from
  const power = attachPreviewPower(host, { fetchGithubSnippet, nested });
  const interact = attachInteract(host, nested || staticView ? null : app, { get: () => source, set: (s) => { source = s; } }, () => render(app.source(), false));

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
  // a ticked box is state, not markup: it must not rebuild its block (place() sets it)
  const keyOf = (html) => html.replace(/(<input type="checkbox" class="pv-task" data-task="\d+") checked/g, "$1");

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
    if (!full) for (const e of shown) if (reusable(e.html)) { const k = keyOf(e.html), l = pool.get(k); if (l) l.push(e); else pool.set(k, [e]); }
    const next = parts.map((p) => {
      const old = pool.get(keyOf(p.html))?.shift();
      return { ...p, nodes: old ? old.nodes : null, kept: !!old };
    });
    const keep = new Set(next.filter((e) => e.kept).flatMap((e) => e.nodes));
    for (const n of [...host.childNodes]) if (!keep.has(n)) n.remove();
    const fresh = [];
    let ref = host.firstChild;
    for (const e of next) {
      if (!e.kept) { e.nodes = build(e.html); for (const n of e.nodes) if (n.nodeType === 1) fresh.push(n); }
      place(e.nodes, e);
      for (const n of e.nodes) {
        if (n === ref) ref = ref.nextSibling;
        else host.insertBefore(n, ref);
      }
    }
    shown = next.map(({ html, nodes }) => ({ html, nodes }));
    return fresh;
  }

  /** Puts the source positions of a part on its elements (they move when text above changes). */
  function place(nodes, part) {
    const first = nodes.find((n) => n.nodeType === 1);
    if (first && part.line) first.dataset.line = String(part.line);
    if (!part.tasks.length && !part.items.length) return;
    const level = host.closest(".embed-body");
    for (const el of within(nodes.filter((n) => n.nodeType === 1), "[data-task], [data-li]")) {
      if (el.closest(".embed-body") !== level) continue;
      if (el.dataset.li !== undefined) el.srcLine = part.items[el.dataset.li];
      else {
        el.task = part.tasks[el.dataset.task];
        if (el.task) el.checked = el.task.checked;   // the markup of a kept block may be older than the note
      }
    }
  }

  /** querySelectorAll over the new elements only (themselves included). */
  const within = (els, sel) => els.flatMap((el) => [...(el.matches(sel) ? [el] : []), ...el.querySelectorAll(sel)]);

  function render(md, full) {
    const mine = ++token;
    source = md;
    const { body, defs, map } = extractFootnotes(md.replace(/\r\n?/g, "\n").replace(FRONT, ""));
    const ctx = beginParse(defs);
    ctx.doc = md;
    let parsed;
    try { parsed = parseParts(md, body, map, () => renderFootnotesHtml(ctx, (s) => marked.parseInline(s))); }
    finally { endParse(); }
    let fresh;
    if (parsed.rawHtml) {
      // raw HTML may open in one block and close in another: let the browser parse the document as a whole
      host.replaceChildren(...build(parsed.parts.map((p) => p.html).join("")));
      shown = [];
      fresh = [...host.children];
      const kids = [...host.children];
      if (kids.length === parsed.parts.length) parsed.parts.forEach((p, i) => place([kids[i]], p));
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
    for (const box of within(fresh, "input.pv-task")) box.closest("li")?.classList.add("task");
    for (const c of within(fresh, "pre.pv-code code")) {
      const text = c.textContent;
      pending.push(highlightInto(c, text, c.dataset.lang).catch(() => {}));
    }
    interact.after(fresh);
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
    closeLightbox: () => { power.closeLightbox(); interact.close(); },
  };
}
