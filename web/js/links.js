import { reveal } from "./smooth-scroll.js";
import { MOD } from "./platform.js";
import { invoke } from "@tauri-apps/api/core";
import { hoverTooltip, EditorView, tooltips } from "@codemirror/view";
import { autocompletion } from "@codemirror/autocomplete";
import { api } from "./api.js";
import { createPreview } from "./preview.js";
import { refCard, refCompletion, noteExists } from "./refs-ui.js";
import { parseRef, refContext, slug, uniqueSlugs } from "./refs.js";
import { i18nObject, f, t, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("links", {
  create: "Create and link", line: "Copy note link to line", section: "Copy note link to section",
  paste: ["Plain URL", "With page title", "[](url) empty title", "<url> angle brackets"],
  linked: "Linked from", mentions: "Unlinked mentions", empty: "Empty note",
  failed: "Couldn’t create link", copyFailed: "Couldn’t copy link", open: "{mod}-click to open",
});

function rank(title, query) {
  const name = title.toLowerCase();
  if (name === query) return -2;
  if (name.startsWith(query)) return -1;
  let at = 0;
  for (const c of query) {
    at = name.indexOf(c, at) + 1;
    if (!at) return Infinity;
  }
  return at;
}

async function candidate(id) {
  const dom = document.createElement("div");
  dom.className = "preview link-preview";
  const md = await invoke("link_preview", { id }).catch(() => "");
  createPreview(dom, {}).set(md || TEXT.empty, true);
  dom.inert = true;
  return dom;
}

export function linkExtensions(S, refresh, setState, extraComplete = [], refs = null) {
  async function complete(ctx) {
    const m = ctx.matchBefore(/\[\[[^\[\]\n|#]*$/);
    if (!m || refContext(m.text.slice(2), noteExists(S))) return null;   // past `#` or `^`: refs-ui completes
    const query = m.text.slice(2).trim();
    const lower = query.toLowerCase();
    // Bound each slice, cancel stale queries and keep only the best visible candidates.
    ctx.addEventListener("abort", () => {}, {onDocChange: true});
    const notes = S.notes, best = [];
    for (let i = 0; i < notes.length; i++) {
      if (i && i % 512 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (ctx.aborted) return null;
      }
      const n = notes[i];
      if (n.trashed) continue;
      const score = rank(n.title, lower);
      if (!Number.isFinite(score) || (best.length === 60 && best[59].score <= score)) continue;
      let at = best.length;
      while (at && best[at - 1].score > score) at--;
      best.splice(at, 0, {n, score});
      if (best.length > 60) best.pop();
      if (!query && best.length === 60) break;
    }
    const options = best.map(({n}) => ({
      label: n.title, detail: n.folder, info: () => candidate(n.id),
      apply: (view, _, from, to) => insert(view, from, to, n.title),
    }));
    if (!options.length && query) options.push({
      label: TEXT.create, detail: query,
      async apply(view, _, from, to) {
        const {doc} = view.state;
        try {
          const id = await api.resolveLink(query, S.current);
          await refresh();
          const note = S.notes.find(n => n.id === id);
          if (doc === view.state.doc && note) insert(view, from, to, note.title);
        } catch { setState(TEXT.failed); }
      },
    });
    return { from: m.from + 2, filter: false, options };
  }
  function insert(view, from, to, title) {
    const end = to + (/^\]{1,2}/.exec(view.state.sliceDoc(to, to + 2))?.[0].length || 0);
    view.dispatch({ changes: { from, to: end, insert: title + "]]" }, selection: {anchor: from + title.length + 2} });
  }
  return [
    tooltips({parent: document.body}),
    autocompletion({ override: [complete, refCompletion(S, setState), ...extraComplete], icons: false, interactionDelay: 0, activateOnTypingDelay: 90 }),
    hoverTooltip((view, pos) => {
      const line = view.state.doc.lineAt(pos);
      for (const m of line.text.matchAll(/\[\[([^\]]+)\]\]|\[[^\]]*\]\(([^)]+)\)|https?:\/\/[^\s>]+/g)) {
        const start = line.from + m.index, end = start + m[0].length;
        if (pos < start || pos > end) continue;
        return { pos: start, end, above: true, create() {
          const dom = document.createElement("div");
          dom.className = "link-tip";
          dom.textContent = (m[1]?.split("|")[0] || m[2] || m[0]) + " · " + t("links.open", { mod: MOD });
          if (m[1] && refs) {
            const hint = dom.textContent;
            refCard(m[1].split("|")[0].trim(), { S, ...refs }).then((card) => {
              const foot = Object.assign(document.createElement("small"), { textContent: hint });
              dom.textContent = "";
              dom.append(card, foot);
            });
          }
          return {dom};
        }};
      }
      return null;
    }),
  ];
}

const headings = "h1,h2,h3,h4,h5,h6";
function sections(root) {
  // headings of embeds are not headings (embeds.js), so only this note's count
  const nodes = [...root.querySelectorAll(headings)];
  const names = uniqueSlugs(nodes.map(node => node.textContent));
  return nodes.map((node, i) => ({ node, name: names[i] }));
}

export function jump(editor, S, setMode, fragment, settled) {
  if (!fragment) return;
  const view = editor.view, doc = view.state.doc;
  // embeds above the target arrive later and push it down: scroll to it again once they are in
  function show(node) {
    if (!node) return;
    node.focus({preventScroll: true});
    reveal(node, "center");
    settled?.().then(() => { if (document.activeElement === node) reveal(node, "center"); });
  }
  const range = /^L(\d+)(?:-L?(\d+))?$/i.exec(fragment);
  let anchor, head;
  if (range) {
    if (S.mode === "preview") setMode("split");
    const line = n => doc.line(Math.max(1, Math.min(doc.lines, Number(n))));
    anchor = line(range[1]).from;
    head = line(range[2] || range[1]).to;
  } else if (fragment.startsWith("^")) {
    if (S.mode === "source") setMode("split");
    const block = [...document.getElementById("preview").querySelectorAll("[data-block]")]
      .find(el => el.dataset.block === fragment.slice(1) && !el.closest(".embed-body"));
    if (!block) return;
    block.tabIndex = -1;
    show(block);
    return;
  } else {
    if (S.mode === "source") setMode("split");
    const section = sections(document.getElementById("preview")).find(h => h.name === slug(fragment));
    show(section?.node);
    return;
  }
  view.dispatch({selection: {anchor, head}, effects: EditorView.scrollIntoView(anchor, {y:"center"})});
  view.focus();
}

function pageLink(title, url) {
  const area = document.createElement("textarea");
  area.innerHTML = title.replaceAll("<", "&lt;");
  return "[" + area.value.replace(/[\\[\]]/g, "\\$&") + "](" + url.replaceAll("(", "%28").replaceAll(")", "%29") + ")";
}

export function installLinks({editor, S, byId, showMenu, setState}) {
  const view = editor.view, preview = document.getElementById("preview");
  function copy(anchor, fragment, label) {
    const value = "[[" + byId(S.current).title + "#" + fragment + "]]";
    showMenu(anchor, [{label, run: () => navigator.clipboard.writeText(value).catch(() => setState(TEXT.copyFailed))}]);
  }
  function copyLine(anchor, number) {
    const {doc, selection: {main}} = view.state;
    const first = doc.lineAt(main.from).number, last = doc.lineAt(Math.max(main.from, main.to - 1)).number;
    const fragment = first < last && first <= number && number <= last ? "L" + first + "-L" + last : "L" + number;
    copy(anchor, fragment, TEXT.line);
  }
  view.dom.addEventListener("contextmenu", e => {
    const el = e.target.closest(".cm-numbers .cm-gutterElement");
    if (!el) return;
    e.preventDefault();
    const block = view.lineBlockAtHeight(el.getBoundingClientRect().top + 2 - view.documentTop);
    copyLine(el, view.state.doc.lineAt(block.from).number);
  });
  const caret = () => ({getBoundingClientRect: () => view.coordsAtPos(view.state.selection.main.head) || view.dom.getBoundingClientRect()});
  view.dom.addEventListener("keydown", e => {
    if (e.shiftKey && e.key === "F10") {
      e.preventDefault();
      copyLine(caret(), view.state.doc.lineAt(view.state.selection.main.head).number);
    }
  }, true);
  function sectionMenu(e) {
    const el = e.target.closest(headings);
    if (!el) return;
    e.preventDefault();
    copy(el, sections(preview).find(h => h.node === el).name, TEXT.section);
  }
  preview.addEventListener("contextmenu", sectionMenu);
  preview.addEventListener("keydown", e => { if (e.shiftKey && e.key === "F10") sectionMenu(e); });
  view.dom.addEventListener("paste", e => {
    const url = e.clipboardData?.getData("text/plain").trim();
    const {main, ranges} = view.state.selection;
    if (!main.empty || ranges.length !== 1 || !/^https?:\/\/[^\s<>]+$/i.test(url)) return;
    try { new URL(url); } catch { return; }
    e.preventDefault();
    e.stopPropagation();
    const from = main.from;
    view.dispatch({ changes: {from, insert: url}, selection: {anchor: from + url.length}, userEvent: "input.paste" });
    const doc = view.state.doc;
    showMenu(caret(), TEXT.paste.map((label, index) => ({label, async run() {
      view.focus();
      if (!index) return;
      const title = index === 1 ? await invoke("page_title", {url}).catch(() => null) : "";
      if (view.state.doc !== doc || title === null) return;
      const insert = index === 3 ? "<" + url + ">" : pageLink(title, url);
      const selection = index === 2 ? {anchor: from + 1} : undefined;
      view.dispatch({changes: {from, to: from + url.length, insert}, selection});
    }})));
  }, true);
}

export function backlinks({backlinks, mentions}, esc, icon) {
  const rows = backlinks.map(l => '<button class="backlink" data-open="' + l.id + '">' + icon("link",14)
    + '<span>' + esc(l.title) + '<small>' + esc(l.snippet) + '</small></span></button>').join("");
  return (rows ? "<h3>" + TEXT.linked + "</h3>" + rows : "")
    + (mentions || rows ? "<h3>" + TEXT.mentions + " · " + mentions + "</h3>" : "");
}
