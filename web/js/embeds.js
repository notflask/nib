// The preview side of block and section references: hides `^id` markers (keeping them findable as data-block) and
// fills `![[Note#Heading]]` embeds. preview.js passes its own renderer in, so this module does not import it back.
import { extract, parseRef } from "./refs.js";
import { i18nObject } from "./i18n.js";

export const TEXT = i18nObject("embeds", {
  noNote: "Note not found", noSection: "Section not found", loop: "Not shown: the embed contains itself",
  open: "Open note", newId: "Adds a block ID", failed: "Couldn’t add the block ID",
});

const MARK = /(^|[ \t\n])\^([A-Za-z0-9-]+)\s*$/;
const SKIP = "code, pre, .katex, svg, .embed, .pv-ext-block";

export function markBlocks(host, fresh) {
  for (const root of fresh) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.includes("^")) nodes.push(n);
    for (const node of nodes) {
      const m = MARK.exec(node.data), next = node.nextSibling;
      const skip = node.parentElement.closest(SKIP);
      // (skipped only inside this block: the whole preview may itself sit in an embed)
      if (!m || (next && !/^(UL|OL|BR)$/.test(next.nodeName)) || (skip && root.contains(skip))) continue;
      const el = node.parentElement.closest("p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, div");
      if (!el) continue;
      node.data = node.data.slice(0, m.index);
      if (!el.textContent.trim() && !el.querySelector("img, input, .note-image")) { el.hidden = true; el.dataset.blockFor = m[2]; }
      else el.dataset.block = m[2];
    }
  }
  // a `^id` on a line of its own names the block before it
  for (const el of host.querySelectorAll("[data-block-for]")) {
    if (el.previousElementSibling) el.previousElementSibling.dataset.block = el.dataset.blockFor;
  }
}

/** Embedded headings must not count as headings of this note (outline, section links, scroll spy). */
export function demoteHeadings(els) {
  for (const root of els) for (const h of [...(root.matches("h1,h2,h3,h4,h5,h6") ? [root] : []), ...root.querySelectorAll("h1,h2,h3,h4,h5,h6")]) {
    const div = document.createElement("div");
    div.className = "embed-h embed-" + h.tagName.toLowerCase();
    for (const a of h.attributes) if (a.name !== "class") div.setAttribute(a.name, a.value);
    div.append(...h.childNodes);
    h.replaceWith(div);
  }
}

const MAX_DEPTH = 3, MAX_EMBEDS = 30;

const link = (target, label) => {
  const a = document.createElement("a");
  a.href = "#"; a.className = "wikilink embed-src"; a.dataset.wiki = target; a.textContent = label;
  return a;
};

const note = (text) => Object.assign(document.createElement("span"), { className: "embed-note", textContent: text });

/** "Note › Heading" for a parsed reference. */
export const refLabel = (title, ref) => title + (ref.block ? " › ^" + ref.block : ref.heading ? " › " + ref.heading : "");

/**
 * Fills the embeds of this preview (not those of embeds inside it). Embeds whose source text is unchanged keep their
 * nodes. `ctx`: { create, loadNote, exists, self: {id,title}|null, chain: [keys], budget, options }.
 */
export function hydrateEmbeds(host, ctx) {
  const level = host.closest(".embed-body");
  const spans = [...host.querySelectorAll("span.embed[data-embed]")].filter((s) => s.parentElement.closest(".embed-body") === level);
  if (!spans.length) return Promise.resolve();
  const budget = ctx.budget || { left: MAX_EMBEDS };
  return Promise.all(spans.map((span) => fill(span, { ...ctx, budget }).catch(() => {})));
}

async function fill(span, ctx) {
  const token = span.embedToken = (span.embedToken || 0) + 1;
  const raw = span.dataset.embed;
  const ref = parseRef(raw, ctx.exists);
  const found = await ctx.loadNote(ref, ctx.self);
  if (span.embedToken !== token) return;
  const title = found?.title ?? ref.name;
  const target = ref.name ? raw : title + raw;
  const show = (sig, ...nodes) => {
    if (span.embedSig === sig) return false;
    span.embedSig = sig;
    span.embedChild = null;
    span.classList.add("embed-on");
    span.replaceChildren(...nodes);
    return true;
  };
  const head = () => link(target, refLabel(title, ref));
  if (!found) {
    const a = head();
    a.classList.add("missing");
    return void show("missing", a, note(TEXT.noNote));
  }
  const key = found.id + ":" + (ref.block ? "^" + ref.block : ref.heading || "");
  if (ctx.chain.includes(key) || ctx.chain.length > MAX_DEPTH || --ctx.budget.left < 0)
    return void show("loop:" + key, head(), note(TEXT.loop));
  const md = extract(found.body, ref);
  if (md == null) return void show("section:" + key, head(), note(TEXT.noSection));
  const body = document.createElement("div");
  body.className = "preview embed-body";
  if (!show(JSON.stringify([key, title, md]), head(), body)) return span.embedChild?.refreshEmbeds(ctx.budget);
  const child = ctx.create(body, {
    ...ctx.options, loadNote: ctx.loadNote, nested: true, staticView: true,
    self: { id: found.id, title }, chain: [...ctx.chain, key], budget: ctx.budget,
  });
  span.embedChild = child;
  await child.set(md, true);
}
