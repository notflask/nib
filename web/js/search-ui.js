import { reveal } from "./smooth-scroll.js";
export function fuzzyMatch(text, query) {
  const q = query.trim().toLowerCase();
  if (!q) return { ok: true, score: 0, indices: [] };
  const s = String(text);
  const lower = s.toLowerCase();
  const sub = lower.indexOf(q);
  if (sub >= 0) {
    const indices = [];
    for (let i = sub; i < sub + q.length; i++) indices.push(i);
    const boundary = sub === 0 || /[\s/_\-.]/.test(lower[sub - 1]) ? 20 : 0;
    return { ok: true, score: 100 + boundary - sub, indices };
  }
  const indices = [];
  let qi = 0;
  for (let i = 0; i < lower.length && qi < q.length; i++) {
    if (lower[i] === q[qi]) { indices.push(i); qi++; }
  }
  if (qi < q.length) return { ok: false, score: -1, indices: [] };
  const span = indices[indices.length - 1] - indices[0] + 1;
  return { ok: true, score: 50 - (span - q.length), indices };
}

import { invoke } from "@tauri-apps/api/core";
import { STATUS_EN } from "./icons.js";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("search-ui", {
  suggestions: "Search filters",
  empty: 'No notes match. Try book:Work, tag:ideas, status:Active, title:"weekly plan" or body:meeting. Use - to exclude a word.',
  relevance: "Relevance",
});

let generation = 0;
export async function search(state, query, render) {
  const request = ++generation;
  if (state.query !== query) document.getElementById("rows").scrollTop = 0;
  state.query = query;
  const hits = query.trim() ? await invoke("search", { query }) : null;
  if (request !== generation || query !== state.query) return;
  state.matches = hits && new Map(hits.map(hit => [hit.id, hit]));
  render();
}

export function marked(value, ranges, escape) {
  if (!ranges?.length) return escape(value);
  let html = "", cursor = 0;
  for (const [a, b] of ranges.sort(([x], [y]) => x - y)) {
    if (b <= cursor) continue;
    html += escape(value.slice(cursor, a)) + '<mark class="p-hl">' +
      escape(value.slice(Math.max(cursor, a), b)) + '</mark>';
    cursor = b;
  }
  return html + escape(value.slice(cursor));
}

// Keep initial DOM work independent of the number of matches.
// The list is redrawn often (opening a note moves the selection, a save updates a time), so rows are compared
// with what is shown and only the ones whose HTML changed are replaced: selection, focus and scroll stay put.
let observer;
const shownRows = new WeakMap();   // box -> HTML of each row element, in order
const tpl = document.createElement("template");
function patchRows(box, html) {
  const old = shownRows.get(box);
  const kids = box.children;
  if (old && old.length === kids.length) {
    let changed = 0;
    const n = Math.min(old.length, html.length);
    for (let i = 0; i < n; i++) if (old[i] !== html[i]) changed++;
    if (changed + Math.abs(old.length - html.length) <= Math.max(8, html.length / 4)) {
      for (let i = 0; i < n; i++) {
        if (old[i] === html[i]) continue;
        tpl.innerHTML = html[i];
        kids[i].replaceWith(tpl.content);
      }
      while (kids.length > html.length) box.lastElementChild.remove();
      if (html.length > n) box.insertAdjacentHTML("beforeend", html.slice(n).join(""));
      shownRows.set(box, html);
      return;
    }
  }
  box.innerHTML = html.join("");
  shownRows.set(box, html);
}

export function renderResults(box, rows, row, empty) {
  observer?.disconnect();
  if (!rows.length) {
    box.innerHTML = '<div class="rows-empty"></div>';
    box.firstChild.textContent = empty;
    shownRows.delete(box);
    return;
  }
  const top = box.scrollTop;
  const count = top ? Math.max(50, box.childElementCount) : 50;
  patchRows(box, rows.slice(0, count).map(n => row(n)));
  if (box.scrollTop !== top) box.scrollTop = top;
  if (rows.length <= count) return;
  let offset = count;
  observer = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting && e.target === box.lastElementChild)) return;
    observer.disconnect();
    const more = rows.slice(offset, offset + 50).map(n => row(n));
    box.insertAdjacentHTML("beforeend", more.join(""));
    shownRows.set(box, [...(shownRows.get(box) || []), ...more]);
    offset += 50;
    if (offset < rows.length) observer.observe(box.lastElementChild);
  }, { root: box, rootMargin: "400px" });
  observer.observe(box.lastElementChild);
}

const fields = ["book", "tag", "status", "modified"];
export function installSearch(input, state, apply, open) {
  const pop = document.createElement("div");
  pop.id = "search-options";
  pop.className = "menu";
  pop.setAttribute("role", "listbox");
  pop.setAttribute("aria-label", TEXT.suggestions);
  document.body.append(pop);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", pop.id);
  input.setAttribute("aria-autocomplete", "list");
  let active, choices, timer, values, navigated;
  function close() {
    pop.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  close();
  function select(index) {
    active = index;
    [...pop.children].forEach((el, i) => {
      el.classList.toggle("checked", i === active);
      el.setAttribute("aria-selected", String(i === active));
    });
    input.setAttribute("aria-activedescendant", pop.children[index].id);
    reveal(pop.children[index]);
  }
  function accept(index) {
    input.value = choices[index].next;
    input.dispatchEvent(new Event("input"));
  }
  function suggest() {
    close();
    if (document.activeElement !== input || input.selectionStart !== input.value.length) return;
    if (/\s$/.test(input.value)) return;
    const match = input.value.match(/(?:^|\s)(-?)([a-z]*)(?::("[^"]*|[^"\s]*))?$/i);
    if (!match) return;
    const [, minus, name, raw] = match;
    const key = name.toLowerCase();
    const prefix = input.value.slice(0, input.value.length - name.length - (raw == null ? 0 : raw.length + 1));
    if (raw == null) {
      choices = fields.filter(f => f.startsWith(key)).map(f => ({ label: f + ":", next: prefix + f + ":" }));
    } else {
      if (!fields.includes(key) || (!raw.startsWith('"') && /\s/.test(raw))) return;
      const q = raw.replace(/^"/, "");
      choices = values[key].map(label => ({ label, ...fuzzyMatch(label, q) }))
        .filter(m => m.ok).sort((a,b) => b.score - a.score).slice(0, 7)
        .map(({ label }) => ({ label, next: prefix + key + ":" + (/\s/.test(label) ? '"' + label + '"' : label) + " " }));
    }
    if (!choices.length) return;
    pop.replaceChildren(...choices.map(({ label }, i) => {
      const el = document.createElement("div");
      el.className = "menu-item";
      el.id = "search-option-" + i;
      el.setAttribute("role", "option");
      const chip = document.createElement("span");
      chip.className = "pill";
      chip.style.setProperty("--hue", "var(--accent)");
      chip.textContent = minus + (raw == null ? label : key + ":");
      el.append(chip);
      if (raw != null) {
        const value = document.createElement("span");
        value.className = "m-label";
        value.textContent = label;
        el.append(value);
      }
      el.onmousedown = e => e.preventDefault();
      el.onclick = () => accept(i);
      return el;
    }));
    const r = input.parentElement.getBoundingClientRect();
    Object.assign(pop.style, { left: r.left + "px", top: r.bottom + 5 + "px", width: r.width + "px" });
    pop.hidden = false;
    input.setAttribute("aria-expanded", "true");
    navigated = false;
    select(0);
  }
  input.addEventListener("focus", () => {
    values = { book: state.folders.filter(Boolean), tag: [...new Set(state.notes.flatMap(n => n.tags))], status: STATUS_EN, modified: ["1", "7", "30"] };
    suggest();
  });
  input.addEventListener("blur", close);
  input.addEventListener("input", () => {
    clearTimeout(timer);
    close();
    const q = input.value;
    timer = setTimeout(() => {
      if (input.value !== q) return;
      suggest();
      apply(q);
    }, 80);
  });
  input.addEventListener("keydown", async e => {
    if (e.isComposing || (e.key === "Tab" && e.shiftKey)) return;
    if (e.key === "Enter" && !navigated && !input.value.includes(":")) close();
    if (!pop.hidden && ["ArrowUp","ArrowDown","Enter","Escape","Tab"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") close();
      else if (e.key.startsWith("Arrow")) {
        navigated = true;
        select((active + (e.key === "ArrowUp" ? -1 : 1) + choices.length) % choices.length);
      }
      else accept(active);
    } else if (e.key === "Escape") {
      clearTimeout(timer);
      input.value = "";
      input.blur();
      apply("");
    } else if (e.key === "Enter") {
      clearTimeout(timer);
      await apply(input.value);
      if (document.activeElement === input && state.query === input.value) open();
    }
  });
}

export async function searchTests(check, input, state, apply, sleep) {
  await apply('title:"Self test" body:bold tag:alpha status:"On Hold" -tag:missing');
  check("combined search finds body text", state.matches.has(state.current));
  check("search highlights title and excerpt", document.querySelector("#rows .row-title mark") && document.querySelector("#rows .row-excerpt mark"));
  await apply("tag:alpha -body:bold");
  check("excluded body and empty help", !state.matches.has(state.current) && document.querySelector("#rows .rows-empty")?.textContent.includes("book:"));
  input.focus();
  input.value = "tag:alh";
  input.dispatchEvent(new Event("input"));
  await sleep(150);
  input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true}));
  check("fuzzy tag completion", input.value === "tag:alpha ");
  input.blur();
  input.value = "";
  await apply("");
}
