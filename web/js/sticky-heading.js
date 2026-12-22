// The path of headings you are inside, as a slim glass bar on top of the editor and the preview. Positions are
// measured when the text or the size changes; scrolling only reads how far it is.
import { EditorView } from "@codemirror/view";
import { icon } from "./icons.js";
import { i18nObject } from "./i18n.js";

export const TEXT = i18nObject("sticky-heading", { label: "Current section" });

const BAR = 36;    // the bar with its gap: under CARET_ROOM in editor.js, so it never covers the caret line
const DEPTH = 3;

/** ATX headings of a note: [{ depth, text, from }]. Front matter and fenced code are skipped. */
export function headingsOf(body) {
  const out = [];
  let at = 0, fence = "";
  const front = /^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/.exec(body);
  if (front) at = front[0].length;
  for (const line of body.slice(at).split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) { if (!fence) fence = f[1]; else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = ""; }
    else if (!fence) {
      const h = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*\r?$/.exec(line);
      if (h && h[2]) out.push({ depth: h[1].length, text: h[2].replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]|\[([^\]]*)\]\([^)]*\)/g, "$1$2").replace(/(\*\*|__|~~|==|`|\*)/g, ""), from: at });
    }
    at += line.length + 1;
  }
  return out;
}

/** The headings above `before` (by `key`) that enclose it, outermost first. */
export function pathAt(list, key, before) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][key] <= before) lo = mid + 1; else hi = mid; }
  const path = [];
  for (let i = lo - 1, depth = 7; i >= 0 && depth > 1; i--) if (list[i].depth < depth) { path.unshift(list[i]); depth = list[i].depth; }
  return path.slice(-DEPTH);
}

export function createStickyHeadings({ scroller, column, body, preview, getView, enabled }) {
  const still = () => document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;

  const side = (name, jump) => {
    const slot = document.createElement("div");
    slot.className = "sh-slot sh-" + name;
    const nav = document.createElement("nav");
    nav.className = "sh-bar";
    nav.setAttribute("aria-label", TEXT.label);
    nav.hidden = true;
    slot.append(nav);
    const state = { slot, nav, list: [], offset: 0, key: "", on: false, scroller: null };
    nav.addEventListener("mousedown", (e) => e.preventDefault());
    nav.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) jump(state.shown[Number(b.dataset.i)]); });
    return state;
  };
  const ed = side("editor", (h) => {
    const view = getView();
    view.dispatch({ selection: { anchor: view.state.doc.lineAt(h.from).to }, effects: EditorView.scrollIntoView(h.from, { y: "start", yMargin: BAR + 8 }) });
    view.focus();
  });
  const pv = side("preview", (h) => {
    h.el.style.scrollMarginTop = BAR + 8 + "px";
    h.el.scrollIntoView({ block: "start", behavior: still() ? "auto" : "smooth" });
  });

  function paint(s, path) {
    const key = path.map((h) => h.depth + h.text).join("\n") + "|" + path.map((h) => h.from ?? h.top).join();
    if (key === s.key) return;
    s.key = key;
    s.shown = path;
    s.nav.hidden = !path.length;
    s.nav.innerHTML = path.length ? `<span class="sh-mark">${icon("hash", 14)}</span>` : "";
    path.forEach((h, i) => {
      if (i) s.nav.insertAdjacentHTML("beforeend", `<span class="sh-sep">${icon("chevronRight", 12)}</span>`);
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.i = i;
      b.textContent = h.text;
      s.nav.append(b);
    });
  }

  function follow(s) {
    if (!s.on) return;
    const top = s.scroller.scrollTop;
    if (s === pv) return paint(s, pathAt(s.list, "top", top + BAR - s.offset));
    const view = getView(), y = top + BAR - s.offset;
    paint(s, y <= 0 ? [] : pathAt(s.list, "from", view.lineBlockAtHeight(y).from));
  }

  let doc = null;
  function measure() {
    const mode = column.dataset.mode, split = mode === "split", view = getView();
    ed.on = enabled() && mode !== "preview";
    pv.on = enabled() && mode !== "source";
    for (const s of [ed, pv]) {
      s.slot.hidden = !s.on;
      const home = split ? body : scroller;
      if (s.on && s.slot.parentNode !== home) home.prepend(s.slot);
    }
    if (ed.on) {
      ed.scroller = split ? view.scrollDOM : scroller;
      if (view.state.doc !== doc) { doc = view.state.doc; ed.list = headingsOf(doc.toString()); }
      ed.offset = view.documentTop - ed.scroller.getBoundingClientRect().top + ed.scroller.scrollTop;
    }
    if (pv.on) {
      pv.scroller = split ? preview : scroller;
      const base = pv.scroller.getBoundingClientRect().top - pv.scroller.scrollTop;
      pv.offset = 0;
      pv.list = [...preview.querySelectorAll("h1,h2,h3,h4,h5,h6")]
        .filter((el) => !el.closest(".embed-body, .pv-folded") && el.getClientRects().length)
        .map((el) => ({ el, depth: Number(el.tagName[1]), text: el.firstChild && el.querySelector("button, .pv-prog") ? [...el.childNodes].filter((n) => !n.matches?.("button, .pv-prog")).map((n) => n.textContent).join("").trim() : el.textContent, top: el.getBoundingClientRect().top - base }));
    }
    ed.key = pv.key = null;
    follow(ed);
    follow(pv);
  }

  // one measure after things settle, one follow per frame while scrolling
  let timer = 0, frame = 0;
  const later = () => { clearTimeout(timer); timer = setTimeout(measure, 200); };
  const onScroll = () => { frame ||= requestAnimationFrame(() => { frame = 0; follow(ed); follow(pv); }); };
  const view = getView();
  for (const el of [scroller, preview, view.scrollDOM]) el.addEventListener("scroll", onScroll, { passive: true });
  const sizes = new ResizeObserver(later);
  for (const el of [column, preview, view.contentDOM]) sizes.observe(el);
  new MutationObserver(later).observe(view.contentDOM, { childList: true, subtree: true, characterData: true });
  new MutationObserver(later).observe(preview, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  new MutationObserver(measure).observe(column, { attributes: true, attributeFilter: ["data-mode"] });
  later();
  return { refresh: measure };
}
