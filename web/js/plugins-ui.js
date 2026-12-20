// Plugins: Settings page and sidebar sections.
import { icon } from "./icons.js";
import { plugins, setState, reload, pluginLog, pluginSections, pluginsDir, scaffold } from "./plugins.js";
import { invoke } from "@tauri-apps/api/core";
import { tx, N, locale } from "./i18n.js";
import { gear, backButton } from "./ext-ui.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const PLAIN = {
  "notes.read": N("Read your notes"),
  "notes.write": N("Create, change, move and trash your notes"),
  ui: N("Add commands and panels to the app"),
  storage: N("Keep its own data"),
  network: N("Connect to the internet"),
  process: N("Run a program on this computer, with the same access as you have"),
};
const WEB = typeof __WEB__ !== "undefined" && __WEB__;
const S = { confirm: null, open: null, dir: "", err: "", examples: [] };

export function sectionsHtml() {
  const cs = getComputedStyle(document.documentElement);
  const css = `:root{color-scheme:${cs.colorScheme || "light dark"}}body{margin:0;font:13px ${cs.getPropertyValue("--font-ui") || "system-ui"};color:${cs.getPropertyValue("--ink") || "CanvasText"};background:transparent}a{color:inherit}`;
  return pluginSections().map((s) => {
    const doc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>${css}</style>${s.html}`;
    return `<div class="section">${esc(s.title)}</div><iframe class="plg-sec" sandbox="" title="${esc(s.title)}" srcdoc="${esc(doc)}"></iframe>`;
  }).join("");
}

function settingControl(pl, f, v) {
  const k = `data-pset="${esc(pl.id)}" data-key="${esc(f.key)}"`;
  if (f.type === "switch") return `<button class="switch" role="switch" ${k} aria-checked="${!!v}" aria-label="${esc(f.label)}"></button>`;
  if (f.type === "select") return `<select class="s-input" ${k} aria-label="${esc(f.label)}">${(f.options || []).map(([a, b]) => `<option value="${esc(a)}" ${String(a) === String(v) ? "selected" : ""}>${esc(b)}</option>`).join("")}</select>`;
  return `<input class="s-input" ${k} type="${f.type === "number" ? "number" : "text"}" value="${esc(v)}" aria-label="${esc(f.label)}" spellcheck="false">`;
}

export async function pluginsPageHtml() {
  if (WEB) S.examples = await invoke("plugins_examples").catch(() => []);
  else S.dir = S.dir || (await pluginsDir().catch(() => ""));
  const list = plugins();
  let h = `<div class="s-section">${tx("Installed")}</div>`;
  if (!list.length) h += `<div class="s-block ag-hint"><p>${WEB ? tx("No plugins yet. Add one of the examples below, choose plugin files, or create one from a template.") : tx("No plugins yet. Plugins are folders you drop into the plugins folder, or create one from a template.")}</p></div>`;
  for (const pl of list) {
    if (pl.error) { h += `<div class="s-row"><div class="s-label">${esc(pl.id)}<span class="s-hint plg-err">${esc(pl.error)}</span></div></div>`; continue; }
    const perms = pl.permissions.map((p) => `<li>${esc(PLAIN[p] ? tx(PLAIN[p]) : p)}${p === "network" && pl.network?.length ? `: ${esc(pl.network.join(", "))}` : ""}</li>`).join("");
    const confirming = S.confirm === pl.id;
    h += `<div class="s-row plg-row"><div class="s-label">${esc(pl.name)} <span class="plg-ver">${esc(pl.version)}</span><span class="s-hint">${esc(pl.description || "")}${pl.author ? ` · ${esc(pl.author)}` : ""}</span>
      ${pl.needsApproval && pl.enabled ? `<span class="s-hint plg-warn">${tx("Changed since you approved it. Review its permissions again.")}</span>` : ""}</div>
      <div class="plg-actions">${WEB ? `<button class="btn quiet" data-plg-remove="${esc(pl.id)}">${tx("Remove")}</button>` : ""}${gear(`plg:${pl.id}`, pl.name)}<button class="switch" role="switch" data-plg-toggle="${esc(pl.id)}" aria-checked="${pl.enabled && !pl.needsApproval}" aria-label="${esc(tx("Enable {name}", { name: pl.name }))}"></button></div></div>`;
    if (confirming) h += `<div class="s-block plg-confirm"><p>${tx("{name} asks to:", { name: `<b>${esc(pl.name)}</b>` })}</p><ul>${perms || `<li>${tx("Run without any special access")}</li>`}</ul>
      <div class="ag-copy"><button class="btn primary" data-plg-allow="${esc(pl.id)}">${tx("Allow and enable")}</button><button class="btn quiet" data-plg-cancel>${tx("Cancel")}</button></div></div>`;
  }
  h += `<div class="s-section">${tx("Develop")}</div>`;
  if (WEB) {
    h += `<div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-1)">${icon("download", 16)}</span><span class="s-text">${tx("Add a plugin")}<span class="s-hint">${tx("Choose plugin.json and the files it needs, for example main.js.")}</span></span></div><button class="btn quiet" data-plg-install>${tx("Choose files…")}</button><input type="file" multiple hidden data-plg-files></div>`;
    for (const x of S.examples.filter((x) => !list.some((p) => p.id === x.id))) h += `<div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-2)">${icon("puzzle", 16)}</span><span class="s-text">${esc(x.name)}<span class="s-hint">${esc(x.description || "")}</span></span></div><button class="btn quiet" data-plg-example="${esc(x.id)}">${tx("Add")}</button></div>`;
  } else h += `<div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-1)">${icon("folder", 16)}</span><span class="s-text">${tx("Plugins folder")}<span class="s-hint s-path">${esc(S.dir)}</span></span></div><button class="btn quiet" data-plg-reload>${tx("Reload")}</button></div>`;
  h += `
    <div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-3)">${icon("plus", 16)}</span><span class="s-text">${tx("New plugin")}<span class="s-hint">${tx("Creates a ready folder with a command and a setting.")}</span></span></div><button class="btn primary" data-plg-new>${tx("New plugin…")}</button></div>
    ${S.err ? `<div class="s-hint plg-err">${esc(S.err)}</div>` : ""}
    <div class="s-block"><p class="s-hint">${tx("Plugins are not part of the app and run in a sandbox. They only get the access you allow here. Docs: {path} in the repository.", { path: "<code>docs/plugins.md</code>" })}</p></div>`;
  return h;
}

/** Detail page of one installed plugin: header with switch, permissions, its settings, log. */
export async function pluginDetailHtml(id) {
  const pl = plugins().find((p) => p.id === id);
  if (!pl || pl.error) return null;
  const on = pl.enabled && !pl.needsApproval;
  const cfg = on && pl.settings?.length ? await invoke("plugins_settings_get", { id: pl.id }).catch(() => ({})) : {};
  const perms = pl.permissions.map((p) => `<li>${esc(PLAIN[p] ? tx(PLAIN[p]) : p)}${p === "network" && pl.network?.length ? `: ${esc(pl.network.join(", "))}` : ""}</li>`).join("");
  let h = `<div class="plg-head">${backButton()}<span class="s-ico" style="--hue:var(--tag-3)">${icon("puzzle", 18)}</span>
    <div class="plg-head-text"><strong>${esc(pl.name)} <span class="plg-ver">${esc(pl.version)}</span></strong><span class="s-hint">${esc(pl.description || "")}${pl.author ? ` · ${esc(pl.author)}` : ""}</span></div>
    <button class="switch" role="switch" data-plg-toggle="${esc(pl.id)}" aria-checked="${on}" aria-label="${esc(tx("Enable {name}", { name: pl.name }))}"></button></div>`;
  if (S.confirm === pl.id) h += `<div class="s-block plg-confirm"><p>${tx("{name} asks to:", { name: `<b>${esc(pl.name)}</b>` })}</p><ul>${perms || `<li>${tx("Run without any special access")}</li>`}</ul>
    <div class="ag-copy"><button class="btn primary" data-plg-allow="${esc(pl.id)}">${tx("Allow and enable")}</button><button class="btn quiet" data-plg-cancel>${tx("Cancel")}</button></div></div>`;
  if (pl.needsApproval && pl.enabled) h += `<div class="s-block"><span class="s-hint plg-warn">${tx("Changed since you approved it. Review its permissions again.")}</span></div>`;
  if (S.err) h += `<div class="s-hint plg-err">${esc(S.err)}</div>`;
  h += `<div class="s-section">${tx("Permissions")}</div><div class="s-block"><ul class="plg-perms">${perms || `<li>${tx("Run without any special access")}</li>`}</ul></div>`;
  h += `<div class="s-section">${tx("Settings")}</div>`;
  if (!pl.settings?.length) h += `<div class="s-block ag-hint"><p>${tx("This plugin has no settings.")}</p></div>`;
  else if (!on) h += `<div class="s-block ag-hint"><p>${tx("Turn the plugin on to change its settings.")}</p></div>`;
  else for (const f of pl.settings) h += `<div class="s-row"><div class="s-label">${esc(f.label)}</div>${settingControl(pl, f, cfg[f.key] ?? f.default)}</div>`;
  h += `<div class="s-section">${tx("Log")}</div><pre class="plg-log">${esc(pluginLog(pl.id).map((l) => new Date(l.at).toLocaleTimeString(locale()) + "  " + l.text).join("\n") || tx("Nothing logged yet."))}</pre>`;
  return { title: pl.name, html: h };
}

function fail() { throw new Error(); }
export function wirePluginsPage(root, rerender, { ask }) {
  root.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-plg-toggle]");
    try {
      if (t) {
        const pl = plugins().find((p) => p.id === t.dataset.plgToggle);
        if (!pl) return;
        if (pl.enabled && !pl.needsApproval) { await setState(pl.id, false, pl.granted); S.confirm = null; }
        else S.confirm = pl.id;
        return rerender();
      }
      const a = e.target.closest("[data-plg-allow]");
      if (a) {
        const pl = plugins().find((p) => p.id === a.dataset.plgAllow);
        if (!pl) return;
        S.confirm = null; S.err = "";
        await setState(pl.id, true, pl.permissions, pl.hash); // the hash pins what the user just saw
        return rerender();
      }
    } catch (x) { S.err = String(x?.message || x); S.confirm = null; return rerender(); }
    if (e.target.closest("[data-plg-cancel]")) { S.confirm = null; return rerender(); }
    const ex = e.target.closest("[data-plg-example]");
    if (ex) { S.err = ""; await invoke("plugins_install_example", { id: ex.dataset.plgExample }); await reload(); return rerender(); }
    const rm = e.target.closest("[data-plg-remove]");
    if (rm) { await invoke("plugins_remove", { id: rm.dataset.plgRemove }); S.confirm = null; await reload(); return rerender(); }
    const ins = e.target.closest("[data-plg-install]");
    if (ins) { ins.parentElement.querySelector("[data-plg-files]").click(); return; }
    if (e.target.closest("[data-plg-reload]")) { await reload(); return rerender(); }
    const nw = e.target.closest("[data-plg-new]");
    if (nw) {
      const name = await ask(nw, tx("Plugin name"));
      if (!name) return;
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      try { S.err = ""; await scaffold(id || "my-plugin", name); } catch (x) { S.err = String(x); }
      return rerender();
    }
  });
  root.addEventListener("change", async (e) => {
    const pick = e.target.closest("[data-plg-files]");
    if (pick) {
      try {
        S.err = "";
        const files = {};
        for (const f of pick.files) files[f.name] = await f.text();
        const id = JSON.parse(files["plugin.json"] || fail()).id;
        await invoke("plugins_install", { id, files });
        await reload();
      } catch (x) { S.err = x?.message ? String(x.message) : tx("Choose a plugin.json together with the files it needs."); }
      return rerender();
    }
    const c = e.target.closest("[data-pset]");
    if (!c || c.matches("button")) return;
    const v = c.type === "number" ? Number(c.value) : c.value;
    await invoke("plugins_settings_set", { id: c.dataset.pset, key: c.dataset.key, value: v }).catch((x) => { S.err = String(x); });
    await reload();
    rerender();
  });
  root.addEventListener("click", async (e) => {
    const c = e.target.closest("button[data-pset]");
    if (!c) return;
    const v = c.getAttribute("aria-checked") !== "true";
    await invoke("plugins_settings_set", { id: c.dataset.pset, key: c.dataset.key, value: v }).catch((x) => { S.err = String(x); });
    await reload();
    rerender();
  });
}
