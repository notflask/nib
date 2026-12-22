// Agents: sidebar footer button, activity panel and the Settings page.
// Talks to the Rust MCP server through Tauri commands and events.
import { logoSvg, logoColor } from "./agent-logos.js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { icon } from "./icons.js";
import { tx, txn } from "./i18n.js";
import * as settings from "./settings.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const $ = (id) => document.getElementById(id);

import { TEXT, feed, updateFeed, settingsFeed, copySkill, flash } from "./agent-activity.js";
const activityHtml = () => feed(A, agentGlyph, esc, rel);
const HUES = [18, 38, 150, 200, 260, 320];
const hueOf = (name) => HUES[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 3) % HUES.length];

function rel(ms) {
  const sec = Math.max(1, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return tx("{n}s", { n: sec });
  const m = Math.floor(sec / 60);
  if (m < 60) return tx("{n}m", { n: m });
  const h = Math.floor(m / 60);
  return h < 24 ? tx("{n}h", { n: h }) : tx("{n}d", { n: Math.floor(h / 24) });
}

// Own glyph: rounded tile with the agent's initial on a tint made from its name.
export const agentGlyph = (name, size = 28) => {
  const logo = logoSvg(name, Math.round(size * 0.62));
  return `<span class="ag-glyph${logo ? " logo" : ""}" style="--h:${hueOf(name)};--lc:${(logo && logoColor(name)) || "var(--ink)"};width:${size}px;height:${size}px">${logo || esc(([...name.replace(/[^\p{L}\p{N}]/gu, "")][0] || "?").toUpperCase())}</span>`;
};

const A = { connected: [], activity: [], info: null, onOpen: null, onChanged: null, panelOpen: false };

export async function pull() {
  try {
    [A.connected, A.activity] = await Promise.all([invoke("agents_connected"), invoke("agents_activity")]);
  } catch { A.connected = []; A.activity = []; }
  renderBar();
  if (A.panelOpen) updateFeed($("panel-feed"), activityHtml());
  if ($("settings-feed")) updateFeed($("settings-feed"), activityHtml());
}

function renderBar() {
  const n = A.connected.length;
  const b = $("agents-btn");
  if (!b) return;
  b.dataset.live = n > 0;
  b.setAttribute("aria-expanded", A.panelOpen);
  b.innerHTML = `<span class="ag-stack">${n ? A.connected.slice(0, 3).map((c) => agentGlyph(c.agent, 20)).join("") : `<span class="ag-idle">${icon("bot", 20)}</span>`}</span><span class="ag-text">${n ? txn(n, "{n} agent connected", "{n} agents connected") : tx("Agents")}</span>${icon("chevronDown", 16)}`;
}

function renderPanel() {
  const p = $("agents-panel");
  p.innerHTML = `<div class="ag-list" id="panel-feed">${activityHtml()}</div>`;
}

export function togglePanel(open = !A.panelOpen) {
  A.panelOpen = open;
  const p = $("agents-panel");
  p.hidden = !open;
  if (open) renderPanel();
  else $("agents-btn").focus();
  renderBar();
}

export async function initAgents({ openNote, onChanged, openSettings }) {
  A.onOpen = openNote; A.onChanged = onChanged; A.openSettings = openSettings;
  $("agents-btn").onclick = () => togglePanel();
  $("agents-panel").addEventListener("click", (e) => {
    const it = e.target.closest(".ag-item");
    if (it && it.dataset.id) { A.onOpen(Number(it.dataset.id)); togglePanel(false); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && A.panelOpen) { e.stopPropagation(); togglePanel(false); } }, true);
  try {
    let synced;
    await listen("agent-activity", async ({payload}) => {
      await Promise.all([pull(), synced]);
      if (A.activity.some(e => e.id === payload.id)) flash(payload);
    });
    await listen("vault-changed", () => { synced = A.onChanged?.(); });
  } catch { /* not running inside Tauri */ }
  setInterval(pull, 30000); // "connected" expires after 5 min without a call
  pull();
}

// ── Settings page ────────────────────────────────────────
export async function agentsPageHtml() {
  let info, cfg, clients, suggestOnly;
  try {
    [info, cfg, clients, suggestOnly] = await Promise.all([invoke("agents_info"), invoke("agents_get_config"), invoke("agents_detect"), invoke("suggestions_mode")]);
  } catch (e) {
    return `<div class="s-empty">${esc(tx("The agent server is not available. {error}", { error: String(e) }))}</div>`;
  }
  A.info = info; A.cfg = cfg;
  const connected = A.connected.length;
  const status = info.running
    ? `<span class="ag-dot on"></span>${esc(tx("Running on 127.0.0.1:{port}", { port: info.port }))}${connected ? esc(", " + tx("{n} connected", { n: connected })) : ""}`
    : `<span class="ag-dot"></span>${tx("Not running")}`;
  const rows = clients.map((c) => `<div class="s-row"><div class="s-label">${agentGlyph(c.label, 22)}<span class="ag-lbl">${esc(c.label)}<span class="s-hint">${c.installed ? tx("Connected in its config file") : c.found ? tx("Found on this computer") : tx("Not found")}</span></span></div>
      <button class="btn ${c.installed ? "quiet" : "primary"}" data-ag-client="${esc(c.client)}" data-ag-do="${c.installed ? "uninstall" : "install"}">${c.installed ? tx("Remove") : tx("Add")}</button></div>`).join("");
  const showHint = !connected;
  const look = settings.get();
  const writing = `<div class="s-section">${tx("Writing")}</div>
    <div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-3)">${icon("edit", 16)}</span><span class="s-text">${tx("Show agents writing")}<span class="s-hint">${tx("A second cursor types an agent's changes in the open note. The note is saved at once either way.")}</span></span></div><button class="switch" role="switch" data-ag-show aria-checked="${look.agentWrite}" aria-label="${tx("Show agents writing")}"></button></div>
    ${look.agentWrite ? `<div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-4)">${icon("sparkle", 16)}</span><span class="s-text">${tx("Writing speed")}</span></div><div class="segmented text" role="group" aria-label="${tx("Writing speed")}">${[["calm", tx("Calm")], ["normal", tx("Normal")], ["instant", tx("Instant")]].map(([k, l]) => `<button data-ag-speed="${k}" aria-selected="${look.agentSpeed === k}">${l}</button>`).join("")}</div></div>` : ""}`;
  return `<div class="s-section">${tx("Server")}</div>
    <div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-1)">${icon("info", 16)}</span><span class="s-text">${tx("Status")}<span class="s-hint">${tx("Local only. Agents authenticate with a private token.")}</span></span></div><span class="s-value ag-status">${status}</span></div>
    <div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-2)">${icon("eye", 16)}</span><span class="s-text">${tx("Read-only")}<span class="s-hint">${tx("Agents can read and search, but not change notes.")}</span></span></div><button class="switch" role="switch" data-ag-readonly aria-checked="${cfg.readOnly}" aria-label="${tx("Read-only")}"></button></div>
    <div class="s-row"><div class="s-label"><span class="s-ico" style="--hue:var(--tag-3)">${icon("marker", 16)}</span><span class="s-text">${tx("Changes to notes in this vault")}<span class="s-hint">${tx("Suggest only: a note changes when you accept the suggestion. New notes are still created.")}</span></span></div><div class="segmented text" role="group" aria-label="${tx("Changes to notes in this vault")}">${[[false, "edit", tx("Edit directly")], [true, "marker", tx("Suggest only")]].map(([on, glyph, label]) => `<button data-ag-suggest="${on}" aria-selected="${suggestOnly === on}">${icon(glyph, 16)}<span>${label}</span></button>`).join("")}</div></div>
    <div class="s-section">${tx("Agents")}</div>${rows}
    ${writing}
    ${showHint ? `<div class="s-block ag-hint"><p>${tx("Add an agent above and restart it. This hint disappears once an agent connects.")}</p><p>${tx("Another client? Copy the connection details:")}</p>
      <div class="ag-copy"><button class="btn quiet" data-ag-copy="cmd">${tx("Copy Claude Code command")}</button><button class="btn quiet" data-ag-copy="url">${tx("Copy URL")}</button><button class="btn quiet" data-ag-copy="token">${tx("Copy token")}</button></div></div>` : ""}
    ${settingsFeed(activityHtml())}
    <div class="s-section">${tx("Permissions")}</div>
    ${A.connected.length ? A.connected.map((c) => `<div class="s-row"><div class="s-label">${agentGlyph(c.agent, 22)}<span class="ag-lbl">${esc(c.agent)}<span class="s-hint">${esc(tx("Last seen {time} ago", { time: rel(c.lastSeen) }))}</span></span></div>
      <button class="switch" role="switch" data-ag-write="${esc(c.agent)}" aria-checked="${cfg.agents[c.agent]?.write !== false}" aria-label="${esc(tx("Allow {name} to write", { name: c.agent }))}"></button></div>`).join("") : `<div class="s-empty ag-none">${tx("Connected agents appear here with a write switch.")}</div>`}`;
}

export function wireAgentsPage(root, rerender) {
  root.addEventListener("click", async (e) => {
    const skill = e.target.closest("[data-skill]");
    if (skill) return copySkill(skill);
    const item = e.target.closest("[data-event]");
    if (item) return A.onOpen(Number(item.dataset.id));
    const b = e.target.closest("[data-ag-client]");
    if (b) {
      b.disabled = true;
      try { await invoke(b.dataset.agDo === "install" ? "agents_install" : "agents_uninstall", { client: b.dataset.agClient }); } catch (err) {
        b.textContent = tx("Failed"); console.error(err);
        const hint = b.closest(".s-row")?.querySelector(".s-hint");   // say why, not just "Failed"
        if (hint) hint.textContent = String(err?.message || err).slice(0, 140);
        return;
      }
      return rerender();
    }
    const c = e.target.closest("[data-ag-copy]");
    if (c && A.info) {
      const v = { cmd: A.info.commandHttp.claudeCode, url: A.info.url, token: A.info.token }[c.dataset.agCopy];
      await navigator.clipboard.writeText(v).catch(() => {});
      c.dataset.orig ??= c.textContent; c.textContent = tx("Copied"); clearTimeout(c._t); c._t = setTimeout(() => (c.textContent = c.dataset.orig), 1200);
      return;
    }
    const mode = e.target.closest("[data-ag-suggest]");
    if (mode) { await invoke("suggestions_set_mode", { only: mode.dataset.agSuggest === "true" }); return rerender(); }
    if (e.target.closest("[data-ag-show]")) { settings.set({ agentWrite: !settings.get().agentWrite }); return rerender(); }
    const speed = e.target.closest("[data-ag-speed]");
    if (speed) { settings.set({ agentSpeed: speed.dataset.agSpeed }); return rerender(); }
    const ro = e.target.closest("[data-ag-readonly]");
    if (ro) { await save({ readOnly: ro.getAttribute("aria-checked") !== "true" }); return rerender(); }
    const w = e.target.closest("[data-ag-write]");
    if (w) {
      const agents = { ...A.cfg.agents, [w.dataset.agWrite]: { write: w.getAttribute("aria-checked") !== "true" } };
      await save({ agents }); return rerender();
    }
  });
}
async function save(patch) {
  const cfg = { ...A.cfg, ...patch };
  await invoke("agents_set_config", { readOnly: cfg.readOnly, agents: cfg.agents });
}
