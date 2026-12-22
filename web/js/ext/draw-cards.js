// Note cards on the whiteboard: the live face of a card (title, excerpt, notebook, tasks) and the panel that adds them
// (search, click or drag onto the canvas). Only the whiteboard shows more than a title; see card-model.js.
import { icon } from "../icons.js";
import { i18nObject, f } from "../i18n.js";
import { loadStyle } from "../load-style.js";
import { box } from "./draw-model.js";
import { cardOf, cardText, resolveCard } from "./card-model.js";

export const TEXT = i18nObject("draw-cards", {
  add: "Add a note (N)", title: "Add a note", search: "Search notes", close: "Close", none: "No notes found",
  missing: "Note unavailable", all: "All Notes", tasks: f("{0} of {1} tasks done"),
});

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}, text = null) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};
const ruler = document.createElement("canvas").getContext("2d");

/** `text` broken into at most `max` lines of `width` pixels, the last one ending in … when there is more. */
function wrap(text, font, width, max) {
  if (max < 1) return [];
  ruler.font = font;
  const fits = (s) => ruler.measureText(s).width <= width;
  const lines = [];
  let rest = text.replace(/\s+/g, " ").trim().slice(0, 600);
  while (rest && lines.length < max) {
    let n = rest.length;
    if (!fits(rest)) {
      while (n > 1 && !fits(rest.slice(0, n))) n = Math.floor(n * 0.9);
      while (n < rest.length && fits(rest.slice(0, n + 1))) n++;
      const space = rest.lastIndexOf(" ", n);
      if (space > n / 2) n = space;
    }
    let line = rest.slice(0, n);
    rest = rest.slice(n).trim();
    if (rest && lines.length === max - 1) {
      while (line && !fits(line + "…")) line = line.slice(0, -1);
      line += "…";
    }
    lines.push(line);
  }
  return lines;
}

const glyph = (name, x, y, size) => {
  const g = svg("g", { transform: `translate(${x} ${y})`, class: "nd-card-glyph" });
  g.innerHTML = icon(name, size);
  return g;
};

function face(s, note, color) {
  const { title } = cardOf(s), { x, y, width: w, height: h } = box(s.p);
  const g = svg("g", { class: "nd-card" + (note ? "" : " missing"), "data-id": s.id });
  const frame = svg("rect", { x, y, width: w, height: h, rx: 12, class: "nd-card-frame", "stroke-width": s.w });
  frame.style.stroke = color;
  if (s.dash || !note) frame.setAttribute("stroke-dasharray", "6 5");
  g.append(frame, glyph("noteCard", x + 12, y + 12, 16));
  const inner = w - 24;
  const write = (cls, font, lines, left, top, step) => lines.forEach((line, i) => g.append(svg("text", { x: left, y: top + i * step, class: cls, style: `font: ${font}` }, line)));
  const font = getComputedStyle(document.documentElement).getPropertyValue("--font-ui").trim() || "sans-serif";
  const heading = wrap(note?.title ?? title, `600 14px ${font}`, inner - 24, h < 100 ? 1 : 2);
  write("nd-card-title", `600 14px ${font}`, heading, x + 36, y + 25, 18);
  const top = y + 25 + heading.length * 18 + 2;
  const foot = h >= 92 ? 26 : 0;
  const room = Math.floor((y + h - foot - top + 8) / 17);
  write("nd-card-text", `12px ${font}`, wrap(note ? note.excerpt || "" : TEXT.missing, `12px ${font}`, inner, Math.min(6, room)), x + 12, top, 17);
  if (note && foot) {
    const base = y + h - 12;
    const done = note.tasksTotal ? `${note.tasksDone}/${note.tasksTotal}` : "";
    const book = wrap(note.folder.split("/").pop() || TEXT.all, `11px ${font}`, inner - (done ? 70 : 18), 1);
    g.append(glyph("notebook", x + 12, base - 10, 12));
    write("nd-card-meta", `11px ${font}`, book, x + 28, base, 0);
    if (done) {
      ruler.font = `11px ${font}`;
      const right = x + w - 12, at = right - ruler.measureText(done).width;
      g.append(glyph("tasks", at - 16, base - 10, 12));
      write("nd-card-meta", `11px ${font}`, [done], at, base, 0);
      g.append(svg("rect", { x: x + 12, y: y + h - 6, width: inner, height: 2, rx: 1, class: "nd-card-bar" }));
      g.append(svg("rect", { x: x + 12, y: y + h - 6, width: inner * (note.tasksDone / note.tasksTotal), height: 2, rx: 1, class: "nd-card-done" }));
      g.append(svg("title", {}, TEXT.tasks(note.tasksDone, note.tasksTotal)));
    }
  }
  return g;
}

export function createCards({ api, stage, canvas, toScene, add, open, elements, redraw }) {
  loadStyle("note-cards").then(redraw);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "nd-btn tool";
  button.title = TEXT.add;
  button.setAttribute("aria-label", TEXT.add);
  button.setAttribute("aria-expanded", "false");
  button.innerHTML = icon("noteCard", 18) + "<sub>N</sub>";

  let panel = null, list = null, input = null, at = 0, found = [];
  const current = (card) => resolveCard(card, api.notes());

  const insert = (note, point) => add(cardText(note.linkId, note.title), point);
  function fill() {
    const q = input.value.trim().toLowerCase();
    found = api.notes().filter((n) => !n.trashed && (!q || n.title.toLowerCase().includes(q) || n.folder.toLowerCase().includes(q)))
      .sort((a, b) => b.modified - a.modified).slice(0, 60);
    at = Math.min(at, Math.max(0, found.length - 1));
    list.replaceChildren(...found.map((note, i) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "nc-row";
      row.draggable = true;
      row.setAttribute("aria-selected", String(i === at));
      row.innerHTML = `${icon("notes", 16)}<span class="nc-name"></span><span class="nc-book"></span>`;
      row.children[1].textContent = note.title;
      row.children[2].textContent = note.folder.split("/").pop();
      row.onclick = () => insert(note);
      row.ondragstart = (e) => {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("application/x-nib-card", String(note.id));
      };
      return row;
    }));
    if (!found.length) {
      const none = list.appendChild(document.createElement("p"));
      none.innerHTML = `${icon("search", 16)}<span></span>`;
      none.lastChild.textContent = TEXT.none;
    }
  }
  function toggle(on) {
    if (!on) {
      panel?.remove();
      panel = null;
      button.setAttribute("aria-expanded", "false");
      canvas.focus();
      return;
    }
    if (!panel) {
      panel = document.createElement("div");
      panel.className = "nc-panel nd-island";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", TEXT.title);
      panel.innerHTML = `<div class="nc-head"><span class="nc-badge">${icon("noteCard", 18)}</span><strong></strong><button type="button" class="nc-close">${icon("close", 16)}</button></div>`
        + `<label class="nc-search">${icon("search", 16)}<input type="text" spellcheck="false" autocomplete="off"></label><div class="nc-list"></div>`;
      panel.querySelector("strong").textContent = TEXT.title;
      const close = panel.querySelector(".nc-close");
      close.title = TEXT.close;
      close.setAttribute("aria-label", TEXT.close);
      close.onclick = () => toggle(false);
      input = panel.querySelector("input");
      input.placeholder = TEXT.search;
      input.setAttribute("aria-label", TEXT.search);
      list = panel.querySelector(".nc-list");
      input.oninput = () => { at = 0; fill(); };
      panel.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); toggle(false); }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          at = (at + (e.key === "ArrowDown" ? 1 : -1) + found.length) % (found.length || 1);
          fill();
          list.children[at]?.scrollIntoView({ block: "nearest" });
        } else if (e.key === "Enter" && e.target === input && found[at]) { e.preventDefault(); insert(found[at]); }
      });
      stage.parentElement.append(panel);
      button.setAttribute("aria-expanded", "true");
      fill();
    }
    input.focus();
  }
  button.onclick = () => toggle(!panel);

  // Cards can be dropped from the panel, and notes dragged in from elsewhere in the app carry a nib:// link.
  const dragged = (e) => ["application/x-nib-card", "application/x-nib"].some((t) => e.dataTransfer.types.includes(t));
  canvas.addEventListener("dragover", (e) => { if (dragged(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
  canvas.addEventListener("drop", (e) => {
    if (!dragged(e)) return;
    e.preventDefault();
    const id = e.dataTransfer.getData("application/x-nib-card");
    const link = e.dataTransfer.getData("text/uri-list").replace("nib://note/", "").trim();
    const note = api.notes().find((n) => !n.trashed && (id ? String(n.id) === id : n.linkId === link));
    if (note) insert(note, toScene(e));
  });

  // What the cards show follows the notes (a sync, an agent) while the whiteboard stays open.
  let seen = "";
  const signature = () => elements().map((s) => {
    const card = cardOf(s), n = card && current(card);
    return n ? [n.title, n.excerpt, n.folder, n.tasksDone, n.tasksTotal].join("\u0001") : "";
  }).join("\u0002");
  const timer = setInterval(() => { const now = signature(); if (now !== seen) { seen = now; redraw(); } }, 1500);

  return {
    button,
    toggle,
    isOpen: () => !!panel,
    open: (s) => { const note = current(cardOf(s)); if (note) open(note.id); },
    /** The card as drawn here. A note found again keeps the stored id and title fresh for the next save. */
    node(s, color) {
      const card = cardOf(s), note = current(card);
      if (note && (note.linkId !== card.note || note.title !== card.title)) s.text = cardText(note.linkId, note.title);
      return face(s, note, color);
    },
    destroy() { clearInterval(timer); panel?.remove(); },
  };
}
