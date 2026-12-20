// Settings → Extensions: one row per extension (icon tile, name, description, size, switch).
import { icon } from "./icons.js";
import { TEXT, extensionList, setEnabled, extConfig, setExtConfig } from "./extensions.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const HUES = ["--tag-0", "--tag-1", "--tag-2", "--tag-3", "--tag-4"];

function settingRows(x) {
  if (!x.settings?.length) return "";
  const cfg = extConfig(x.id);
  return x.settings.map((st) => {
    const v = cfg[st.key];
    const ctl = st.type === "switch"
      ? `<button class="switch" role="switch" data-ext-set="${esc(x.id)}" data-key="${esc(st.key)}" data-v="${!v}" aria-checked="${v}" aria-label="${esc(st.label)}"></button>`
      : `<div class="segmented text">${st.options.map(([k, l]) => `<button data-ext-set="${esc(x.id)}" data-key="${esc(st.key)}" data-v="${esc(k)}" aria-selected="${v === k}">${esc(l)}</button>`).join("")}</div>`;
    return `<div class="s-row sub"><div class="s-label">${esc(st.label)}</div>${ctl}</div>`;
  }).join("");
}

export function extensionsPageHtml() {
  const rows = extensionList().map((x, i) => `<div class="s-row ext-row">
    <div class="s-label"><span class="s-ico" style="--hue:var(${HUES[i % HUES.length]})">${icon(x.icon, 16)}</span>
      <span class="s-text">${esc(x.name)}<span class="s-hint">${esc(x.description)}${x.size ? ` <span class="ext-size">${esc(x.size)}</span>` : ""}</span></span></div>
    <button class="switch" role="switch" data-ext-toggle="${esc(x.id)}" aria-checked="${x.enabled}" aria-label="${esc(TEXT.toggleLabel(x.name))}"></button></div>${x.enabled ? settingRows(x) : ""}`).join("");
  return `<div class="s-section">${esc(TEXT.title)}</div><div class="s-block ag-hint"><p>${esc(TEXT.intro)}</p></div>${rows}`;
}

export function wireExtensionsPage(root, rerender) {
  root.addEventListener("click", async (e) => {
    const set = e.target.closest("[data-ext-set]");
    if (set) {
      const raw = set.dataset.v;
      setExtConfig(set.dataset.extSet, set.dataset.key, raw === "true" ? true : raw === "false" ? false : raw);
      rerender();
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
