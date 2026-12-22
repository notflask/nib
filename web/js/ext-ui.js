// Settings → Extensions: one row per extension (icon tile, name, description, size, switch).
import { icon } from "./icons.js";
import { TEXT, extensionList, setEnabled, extConfig, setExtConfig } from "./extensions.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const HUES = ["--tag-0", "--tag-1", "--tag-2", "--tag-3", "--tag-4"];

/** Gear button that opens a detail page (handled in main.js). */
export const gear = (target, name) => `<button class="icon-btn plg-gear" data-open-detail="${esc(target)}" aria-label="${esc(TEXT.settingsOf(name))}" title="${esc(TEXT.settingsOf(name))}">${icon("gear", 17)}</button>`;
export const backButton = () => `<button class="icon-btn plg-back" data-detail-back aria-label="${esc(TEXT.back)}" title="${esc(TEXT.back)}">${icon("arrowLeft", 18)}</button>`;

/** Detail page of one built-in extension: header with switch, then its settings. */
export function extensionDetailHtml(id) {
  const x = extensionList().find((e) => e.id === id);
  if (!x) return null;
  return { title: x.name, html: `<div class="plg-head">${backButton()}<span class="s-ico" style="--hue:var(--tag-1)">${icon(x.icon, 18)}</span>
    <div class="plg-head-text"><strong>${esc(x.name)}</strong><span class="s-hint">${esc(x.description)}</span></div>
    <button class="switch" role="switch" data-ext-toggle="${esc(x.id)}" aria-checked="${x.enabled}" aria-label="${esc(TEXT.toggleLabel(x.name))}"></button></div>
    ${x.enabled ? "" : `<div class="s-block ag-hint"><p>${esc(TEXT.offHint)}</p></div>`}
    <div class="s-section">${esc(TEXT.settings)}</div>${settingRows(x, "s-row")}` };
}

function settingRows(x, cls = "s-row sub") {
  if (!x.settings?.length) return "";
  const cfg = extConfig(x.id);
  return x.settings.filter((st) => !st.when || st.when(cfg)).map((st) => {
    const v = cfg[st.key];
    const ico = st.icon ? `<span class="s-ico" style="--hue:var(--tag-1)">${icon(st.icon, 16)}</span>` : "";
    const label = `${ico}<span class="s-text">${esc(st.label)}`;
    const hint = st.type !== "text" && st.hint ? `<span class="s-hint">${esc(st.hint)}</span>` : "";
    if (st.type === "input") {
      return `<div class="s-block ext-input"><div class="s-label">${label}${hint}</span></div>
        <input class="s-input" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" data-ext-input="${esc(x.id)}" data-key="${esc(st.key)}" value="${esc(v)}" placeholder="${esc(st.placeholder || "")}" aria-label="${esc(st.label)}">
        <p class="ext-note" aria-live="polite">${esc(st.note?.(v) || "")}</p></div>`;
    }
    if (st.type === "list") {
      const chips = v.map((item, i) => { const name = item.split("|").pop(); return `<span class="ext-chip"><span>${esc(name)}</span><button type="button" data-ext-drop="${esc(x.id)}" data-key="${esc(st.key)}" data-i="${i}" aria-label="${esc(TEXT.removeItem(name))}">${icon("close", 12)}</button></span>`; }).join("");
      return `<div class="s-block ext-list"><div class="s-label">${label}${v.length ? "" : hint}</span></div>${v.length ? `<div class="ext-chips">${chips}</div>` : ""}</div>`;
    }
    if (st.type === "text") {
      return `<div class="s-block ext-text"><div class="ext-text-head"><span class="s-label">${esc(st.label)}</span>
        ${st.starter ? `<button class="btn quiet" data-ext-starter="${esc(x.id)}" data-key="${esc(st.key)}">${esc(TEXT.insertExamples)}</button>` : ""}</div>
        ${st.hint ? `<p class="s-hint">${esc(st.hint)}</p>` : ""}
        <div class="ext-editor" data-ext-code="${esc(x.id)}" data-key="${esc(st.key)}" data-lang="${esc(st.lang || "latex")}" data-ph="${esc(st.placeholder || "")}" role="group" aria-label="${esc(st.label)}"></div></div>`;
    }
    const ctl = st.type === "switch"
      ? `<button class="switch" role="switch" data-ext-set="${esc(x.id)}" data-key="${esc(st.key)}" data-v="${!v}" aria-checked="${v}" aria-label="${esc(st.label)}"></button>`
      : `<div class="segmented text">${st.options.map(([k, l]) => `<button data-ext-set="${esc(x.id)}" data-key="${esc(st.key)}" data-v="${esc(k)}" aria-selected="${v === k}">${esc(l)}</button>`).join("")}</div>`;
    return `<div class="${cls}${st.options?.length > 4 ? " wide" : ""}"><div class="s-label">${label}${hint}</span></div>${ctl}</div>`;
  }).join("");
}

export function extensionsPageHtml() {
  const rows = extensionList().map((x, i) => `<div class="s-row ext-row">
    <div class="s-label"><span class="s-ico" style="--hue:var(${HUES[i % HUES.length]})">${icon(x.icon, 16)}</span>
      <span class="s-text">${esc(x.name)}<span class="s-hint">${esc(x.description)}${x.size ? ` <span class="ext-size">${esc(x.size)}</span>` : ""}</span></span></div>
    <div class="plg-actions">${x.settings?.length ? gear(`ext:${x.id}`, x.name) : ""}<button class="switch" role="switch" data-ext-toggle="${esc(x.id)}" aria-checked="${x.enabled}" aria-label="${esc(TEXT.toggleLabel(x.name))}"></button></div></div>`).join("");
  return `<div class="s-section">${esc(TEXT.title)}</div><div class="s-block ag-hint"><p>${esc(TEXT.intro)}</p></div>${rows}`;
}

const codeViews = new Map(); // "ext:key" -> EditorView of the code field currently on screen
const saveTimers = new Map();

/** Call after the settings body was rendered: turns every code placeholder into a CodeMirror editor. */
const pendingSaves = new Map(); // "ext:key" -> function that writes the unsaved text now

export async function mountExtEditors(root) {
  for (const flush of [...pendingSaves.values()]) flush(); // a redraw must not lose the last keystrokes
  for (const [k, v] of codeViews) if (!v.dom.isConnected) { v.destroy(); codeViews.delete(k); }
  const hosts = [...root.querySelectorAll("[data-ext-code]")];
  if (!hosts.length) return;
  const { mountCodeField } = await import("./code-field.js");
  for (const h of hosts) {
    const id = h.dataset.extCode, key = h.dataset.key, k = id + ":" + key;
    if (!h.isConnected || h.firstChild) continue;
    codeViews.get(k)?.destroy();
    const view = mountCodeField(h, {
      value: extConfig(id)[key] || "", lang: h.dataset.lang, placeholderText: h.dataset.ph,
      onChange: (text) => { // saved while typing, without redrawing the page, so the caret stays put
        clearTimeout(saveTimers.get(k));
        const write = () => { clearTimeout(saveTimers.get(k)); pendingSaves.delete(k); setExtConfig(id, key, text); };
        pendingSaves.set(k, write);
        saveTimers.set(k, setTimeout(write, 450));
      },
    });
    codeViews.set(k, view);
  }
}

export function wireExtensionsPage(root, rerender) {
  // A typed address is saved when the field is left or Enter is pressed, so half an address is never used.
  root.addEventListener("input", (e) => {
    const field = e.target.closest("[data-ext-input]");
    if (!field) return;
    const def = extensionList().find((d) => d.id === field.dataset.extInput)?.settings.find((s) => s.key === field.dataset.key);
    field.nextElementSibling.textContent = def?.note?.(field.value) || "";
  });
  root.addEventListener("change", (e) => {
    const field = e.target.closest("[data-ext-input]");
    if (!field) return;
    const { extInput: id, key } = field.dataset, value = field.value.trim();
    if (value === extConfig(id)[key]) return;
    // A new address has to be switched on again: nothing goes to a server the user has not agreed to.
    const resets = extensionList().find((d) => d.id === id)?.settings.find((s) => s.key === key)?.resets;
    if (resets && extConfig(id)[resets]) {
      setExtConfig(id, resets, false);
      const toggle = root.querySelector(`[data-ext-set="${id}"][data-key="${resets}"]`);
      toggle?.setAttribute("aria-checked", "false");
      if (toggle) toggle.dataset.v = "true";
    }
    setExtConfig(id, key, value);
  });
  root.addEventListener("click", async (e) => {
    const drop = e.target.closest("[data-ext-drop]");
    if (drop) {
      const { extDrop: id, key, i } = drop.dataset;
      setExtConfig(id, key, extConfig(id)[key].filter((_, n) => n !== Number(i)));
      rerender();
      return;
    }
    const st = e.target.closest("[data-ext-starter]");
    if (st) {
      const x = extensionList().find((d) => d.id === st.dataset.extStarter);
      const def = x?.settings?.find((d) => d.key === st.dataset.key);
      const view = codeViews.get(st.dataset.extStarter + ":" + st.dataset.key);
      if (def?.starter && view) {
        const cur = view.state.doc.toString().replace(/\s+$/, "");
        const text = (cur ? cur + "\n\n" : "") + def.starter;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length }, scrollIntoView: true });
        view.focus();
      }
      return;
    }
    const set = e.target.closest("[data-ext-set]");
    if (set) {
      const raw = set.dataset.v;
      setExtConfig(set.dataset.extSet, set.dataset.key, raw === "true" ? true : raw === "false" ? false : raw);
      // Math swaps the macro editor when switching engines.
      if (set.dataset.extSet === "math" && set.dataset.key === "mode") {
        rerender();
        return;
      }
      if (set.matches(".switch")) {
        set.setAttribute("aria-checked", raw);
        set.dataset.v = String(raw !== "true");
      } else {
        for (const button of set.parentElement.children) button.setAttribute("aria-selected", String(button === set));
      }
      return;
    }
    const t = e.target.closest("[data-ext-toggle]");
    if (!t) return;
    const on = t.getAttribute("aria-checked") !== "true";
    t.setAttribute("aria-checked", String(on));
    await setEnabled(t.dataset.extToggle, on);
    rerender();
  });
}

// Settings rebuilds the tab buttons on selection. Capture the old pill before
// dispatch and animate only the new button's background, keeping text still.
if (typeof document !== "undefined") document.addEventListener("click", event => {
  const button = event.target.closest?.(".pref-tabs button, .segmented button");
  if (!button || document.documentElement.dataset.motion === "off" ||
      matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const group = button.parentElement;
  const old = group.querySelector('[aria-selected="true"]');
  if (!old || old === button) return;
  const from = old.getBoundingClientRect();
  requestAnimationFrame(() => {
    const current = group.querySelector('[aria-selected="true"]');
    if (!current || current === old || !current.offsetWidth) return;
    const to = current.getBoundingClientRect();
    current.style.setProperty("--pill-x", (from.left - to.left) + "px");
    current.style.setProperty("--pill-k", String(from.width / to.width));
    current.classList.add("moving-pill");
    const clear = () => current.classList.remove("moving-pill");
    current.addEventListener("animationend", clear, { once: true });
    current.addEventListener("animationcancel", clear, { once: true });
  });
}, true);
