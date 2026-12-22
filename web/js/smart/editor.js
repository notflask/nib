// The dialog that creates or edits a smart folder.
import { icon } from "../icons.js";
import { i18nObject, f, txn } from "../i18n.js";
import { esc } from "../calendar/ui.js";
import { DAYS, ICONS } from "./model.js";
import { TEXT as SMART } from "./index.js";

const TEXT = i18nObject("smartEditor", {
  name: "Name", namePlaceholder: "e.g. Open ideas", query: "Search", queryPlaceholder: "tag:idea book:Work status:Active",
  within: "Changed within", any: "Any time", day: "1 day", days: f("{0} days"), icon: "Icon",
  save: "Save", cancel: "Cancel", remove: "Delete", close: "Close",
});

/** { folder, query, days, count(q), onSave(values) -> bool, onDelete() } */
export function openEditor({ folder, query, days, count, onSave, onDelete }) {
  const back = document.activeElement;
  const scrim = document.createElement("div");
  scrim.className = "smart-scrim ext-view";
  let glyph = folder?.icon || "filter", within = days, seq = 0;
  const label = folder ? SMART.edit : SMART.create;
  const field = (ic, cls, title, value, placeholder) => `<label class="smart-label"><span>${esc(title)}</span><span class="smart-field">${icon(ic, 16)}<input class="${cls}" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off"></span></label>`;
  scrim.innerHTML = `<form class="smart-dialog" role="dialog" aria-modal="true" aria-label="${esc(label)}" novalidate>
    <header><i class="smart-badge"></i><h2>${esc(label)}</h2><span class="smart-count" aria-live="polite"></span><button type="button" class="smart-x" aria-label="${esc(TEXT.close)}">${icon("close", 16)}</button></header>
    ${field("edit", "smart-name", TEXT.name, folder?.name || "", TEXT.namePlaceholder)}
    ${field("search", "smart-query", TEXT.query, query, TEXT.queryPlaceholder)}
    <div class="smart-label"><span>${esc(TEXT.within)}</span><div class="smart-seg" role="radiogroup" aria-label="${esc(TEXT.within)}">${DAYS.map((d) => `<button type="button" role="radio" data-days="${d}">${icon(d ? "clock" : "layers", 14)}${esc(!d ? TEXT.any : d === 1 ? TEXT.day : TEXT.days(d))}</button>`).join("")}</div></div>
    <div class="smart-label"><span>${esc(TEXT.icon)}</span><div class="smart-icons" role="radiogroup" aria-label="${esc(TEXT.icon)}">${ICONS.map((n) => `<button type="button" role="radio" data-icon="${n}" aria-label="${n}">${icon(n, 17)}</button>`).join("")}</div></div>
    <footer>${onDelete ? `<button type="button" class="smart-btn danger">${icon("trash", 15)}${esc(TEXT.remove)}</button>` : ""}<span></span>
      <button type="button" class="smart-btn cancel">${icon("close", 15)}${esc(TEXT.cancel)}</button><button type="submit" class="smart-btn primary">${icon("check", 15)}${esc(TEXT.save)}</button></footer>
  </form>`;
  document.body.append(scrim);
  const q = (s) => scrim.querySelector(s);
  const name = q(".smart-name"), search = q(".smart-query"), ok = q(".primary");

  function sync() {
    q(".smart-badge").innerHTML = icon(glyph, 18);
    for (const b of scrim.querySelectorAll("[data-icon]")) b.setAttribute("aria-checked", String(b.dataset.icon === glyph));
    for (const b of scrim.querySelectorAll("[data-days]")) b.setAttribute("aria-checked", String(+b.dataset.days === within));
    ok.disabled = !name.value.trim() || !(search.value.trim() || within);
  }
  async function recount() {
    const run = ++seq;
    const n = await count([search.value.trim(), within ? "modified:" + within : ""].filter(Boolean).join(" "));
    if (run === seq) q(".smart-count").textContent = search.value.trim() || within ? txn(n, "{n} note", "{n} notes") : "";
  }
  const close = () => { scrim.remove(); if (back?.isConnected) back.focus?.({ preventScroll: true }); };
  name.oninput = sync;
  search.oninput = () => { sync(); recount(); };
  scrim.addEventListener("pointerdown", (e) => { if (e.target === scrim) close(); });
  scrim.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === "Tab") {
      const all = [...scrim.querySelectorAll("button, input")].filter((x) => !x.disabled);
      const edge = e.shiftKey ? all[0] : all.at(-1);
      if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
    }
  });
  scrim.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.icon) { glyph = b.dataset.icon; sync(); }
    else if (b.dataset.days) { within = +b.dataset.days; sync(); recount(); }
    else if (b.matches(".smart-x, .cancel")) close();
    else if (b.matches(".danger")) { close(); onDelete(); }
  });
  q("form").onsubmit = async (e) => {
    e.preventDefault();
    if (ok.disabled) return;
    ok.disabled = true;
    if (await onSave({ name: name.value.trim(), icon: glyph, query: search.value.trim(), days: within })) close(); else sync();
  };
  sync();
  recount();
  name.focus();
}
