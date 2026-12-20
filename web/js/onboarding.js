// First-run welcome sheet, spotlight walkthrough, and completion confetti.
import { invoke } from "@tauri-apps/api/core";
import { icon } from "./icons.js";
import { modKey } from "./platform.js";
import { agentGlyph } from "./agents.js";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const STORAGE_KEY = "onboarded.v1";

// All user-visible strings live here (flat keys, {placeholder} interpolation).
export const TEXT = i18nObject("onboarding", {
  appName: "Nib",
  tagline: "Plain Markdown notes. Local-first. Agent-ready.",
  paletteEntry: "Welcome tour",
  paletteHint: "Help",
  settingsRowLabel: "Welcome tour",
  settingsRowHint: "Reopen the first-run setup and interface walkthrough.",
  settingsRowBtn: "Show welcome again",

  stepWelcomeLabel: "Welcome",
  stepVaultLabel: "Vault",
  stepAgentsLabel: "AI",
  stepTourLabel: "Tour",

  welcomeLead: "Write in plain Markdown files you own, organise with notebooks and tags, and connect local AI tools whenever you want.",
  welcomeStart: "Get started",
  skip: "Skip",
  back: "Back",
  next: "Next",
  finish: "Finish",
  close: "Close",

  vaultTitle: "Choose your vault",
  vaultLead: "Your notes live as ordinary .md files in a folder on your Mac. Pick an existing folder or create a new one in the chooser.",
  vaultCurrentLabel: "Current folder",
  vaultUnknown: "Not selected",
  vaultPickBtn: "Choose or create folder…",
  vaultPicking: "Opening chooser…",
  vaultPicked: "Vault updated.",
  vaultEmptyNote: "This folder has no notes yet.",
  vaultCreateSampleBtn: "Create a welcome note",
  vaultSampleCreated: "Welcome note created.",
  vaultSampleTitle: "Welcome to Nib",
  vaultSampleBody: "# Welcome to Nib\n\nEvery note here is a plain `.md` file stored in your vault folder.\n\n- [x] Pick your vault\n- [ ] Try **Edit**, **Split**, and **Preview** modes\n- [ ] Press `{paletteKey}` to open the command palette\n",

  agentsTitle: "Connect your first AI",
  agentsLead: "Nib runs a local MCP server so your AI tools can read and edit notes with your permission.",
  agentsAdd: "Add",
  agentsAdding: "Adding…",
  agentsAdded: "Added",
  agentsFailed: "Failed",
  agentsFound: "Installed on this Mac",
  agentsNotFound: "Not detected",
  agentsConnected: "Configured",
  agentsSkipLater: "Skip, I'll do this later",

  tourIntroTitle: "Take a quick tour",
  tourIntroLead: "Ten quick stops across the real interface. You can move with arrow keys or press Escape to skip at any time.",
  tourStartBtn: "Start tour",

  tourStepCount: "{current} of {total}",
  tourSidebarTitle: "Notebooks, status, and tags",
  tourSidebarBody: "Subfolders become notebooks automatically. Filter by workflow status, tags, or pinned notes from the sidebar.",
  tourNewTitle: "Create a note",
  tourNewBody: "Start a fresh Markdown file in the current notebook, or use {newKey} from anywhere.",
  tourSearchTitle: "Filter your notes",
  tourSearchBody: "Search titles and body text instantly. Press {searchKey} to jump straight here.",
  tourRowTitle: "Notes at a glance",
  tourRowBody: "Each row shows its notebook, task progress bar, tags, and a quick excerpt.",
  tourModesTitle: "Edit, Split, and Preview",
  tourModesBody: "Write raw Markdown, preview side by side, or read cleanly. Switch views any time with {editKey}, {splitKey}, and {previewKey}.",
  tourTagsTitle: "Tag in one click",
  tourTagsBody: "Add or remove tags from the toolbar popover, or reuse tags already in your vault.",
  tourAgentsTitle: "Live AI activity",
  tourAgentsBody: "See which local AI agents are connected and every note they read or edit.",
  tourSettingsTitle: "Make Nib yours",
  tourSettingsBody: "Tune glass transparency, themes, fonts, Vim keys, plugins, and custom shortcuts here.",
  tourPaletteTitle: "Command palette",
  tourPaletteBody: "Press {paletteKey} to jump to any note or command without lifting your hands from the keyboard.",
  tourFilesTitle: "Everything is plain files",
  tourFilesBody: "Notes autosave straight to standard .md files on disk. No lock-in, no proprietary database.",

  readyTitle: "You're ready to use Nib",
  readyLead: "Your vault is set and every file stays yours. Reopen this tour any time from Settings or {paletteKey}.",
  readyStartBtn: "Start writing",

  dialogLabel: "Welcome to Nib",
  tourDialogLabel: "Nib walkthrough",
  progressLabel: "Setup progress",
});

const FALLBACK_CLIENTS = [
  { client: "claude-code", label: "Claude Code", found: false, installed: false },
  { client: "claude-desktop", label: "Claude Desktop", found: false, installed: false },
  { client: "codex", label: "Codex", found: false, installed: false },
  { client: "antigravity", label: "Antigravity", found: false, installed: false },
  { client: "cursor", label: "Cursor", found: false, installed: false },
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function t(key, vars = null) {
  let s = TEXT[key] ?? "";
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  }
  return s;
}

function motionDisabled() {
  return document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function appMarkHtml() {
  return `<span class="app-mark" aria-hidden="true"><svg viewBox="0 0 100 100" width="64" height="64"><defs><clipPath id="eq"><path d="M100.00 50.00L99.96 67.52L99.84 72.85L99.63 76.67L99.34 79.73L98.96 82.31L98.50 84.56L97.95 86.53L97.31 88.30L96.57 89.88L95.74 91.31L94.80 92.60L93.76 93.76L92.60 94.80L91.31 95.74L89.88 96.57L88.30 97.31L86.53 97.95L84.56 98.50L82.31 98.96L79.73 99.34L76.67 99.63L72.85 99.84L67.52 99.96L50.00 100.00L32.48 99.96L27.15 99.84L23.33 99.63L20.27 99.34L17.69 98.96L15.44 98.50L13.47 97.95L11.70 97.31L10.12 96.57L8.69 95.74L7.40 94.80L6.24 93.76L5.20 92.60L4.26 91.31L3.43 89.88L2.69 88.30L2.05 86.53L1.50 84.56L1.04 82.31L0.66 79.73L0.37 76.67L0.16 72.85L0.04 67.52L0.00 50.00L0.04 32.48L0.16 27.15L0.37 23.33L0.66 20.27L1.04 17.69L1.50 15.44L2.05 13.47L2.69 11.70L3.43 10.12L4.26 8.69L5.20 7.40L6.24 6.24L7.40 5.20L8.69 4.26L10.12 3.43L11.70 2.69L13.47 2.05L15.44 1.50L17.69 1.04L20.27 0.66L23.33 0.37L27.15 0.16L32.48 0.04L50.00 0.00L67.52 0.04L72.85 0.16L76.67 0.37L79.73 0.66L82.31 1.04L84.56 1.50L86.53 2.05L88.30 2.69L89.88 3.43L91.31 4.26L92.60 5.20L93.76 6.24L94.80 7.40L95.74 8.69L96.57 10.12L97.31 11.70L97.95 13.47L98.50 15.44L98.96 17.69L99.34 20.27L99.63 23.33L99.84 27.15L99.96 32.48Z"/></clipPath>
<linearGradient id="egloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".45" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></linearGradient>
<linearGradient id="erim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".4" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#fff" stop-opacity=".16"/></linearGradient>
<linearGradient id="ebg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6efe3"/><stop offset="1" stop-color="#ddd0ba"/></linearGradient>
<linearGradient id="ebar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1c2d6b"/><stop offset=".35" stop-color="#3452b8"/><stop offset="1" stop-color="#0e1740"/></linearGradient>
<linearGradient id="egrip" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2a2c33"/><stop offset=".4" stop-color="#555965"/><stop offset="1" stop-color="#16171b"/></linearGradient>
<linearGradient id="eau" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#e6bf6a"/><stop offset=".4" stop-color="#fff0c0"/><stop offset="1" stop-color="#a77a24"/></linearGradient>
<filter id="esh" x="-40%" y="-20%" width="180%" height="150%"><feDropShadow dx="1.500" dy="3" stdDeviation="2" flood-color="#2b1f08" flood-opacity=".4"/></filter><filter id="ebl"><feGaussianBlur stdDeviation="3"/></filter></defs><g clip-path="url(#eq)"><rect width="100" height="100" fill="url(#ebg)"/>
<g transform="translate(50 50) rotate(42) scale(1.2) translate(-50 -48)" filter="url(#esh)">
<rect x="42.500" y="6" width="15" height="44" rx="7.500" fill="url(#ebar)"/>
<rect x="42.500" y="9" width="15" height="2.600" fill="url(#eau)" opacity=".95"/>
<rect x="42.500" y="45" width="15" height="3" fill="url(#eau)"/>
<path d="M43.500 48H56.500L54.200 66H45.800Z" fill="url(#egrip)"/>
<path d="M45.800 66H54.200L50.500 85.500H49.500Z" fill="url(#eau)"/>
<path d="M50 70V85.500" stroke="#3a2406" stroke-width="1" stroke-linecap="round"/><circle cx="50" cy="69" r="1.800" fill="#3a2406"/>
<rect x="45" y="8" width="2.200" height="38" rx="1.100" fill="#fff" opacity=".28"/></g><path d="M100.00 50.00L99.96 67.52L99.84 72.85L99.63 76.67L99.34 79.73L98.96 82.31L98.50 84.56L97.95 86.53L97.31 88.30L96.57 89.88L95.74 91.31L94.80 92.60L93.76 93.76L92.60 94.80L91.31 95.74L89.88 96.57L88.30 97.31L86.53 97.95L84.56 98.50L82.31 98.96L79.73 99.34L76.67 99.63L72.85 99.84L67.52 99.96L50.00 100.00L32.48 99.96L27.15 99.84L23.33 99.63L20.27 99.34L17.69 98.96L15.44 98.50L13.47 97.95L11.70 97.31L10.12 96.57L8.69 95.74L7.40 94.80L6.24 93.76L5.20 92.60L4.26 91.31L3.43 89.88L2.69 88.30L2.05 86.53L1.50 84.56L1.04 82.31L0.66 79.73L0.37 76.67L0.16 72.85L0.04 67.52L0.00 50.00L0.04 32.48L0.16 27.15L0.37 23.33L0.66 20.27L1.04 17.69L1.50 15.44L2.05 13.47L2.69 11.70L3.43 10.12L4.26 8.69L5.20 7.40L6.24 6.24L7.40 5.20L8.69 4.26L10.12 3.43L11.70 2.69L13.47 2.05L15.44 1.50L17.69 1.04L20.27 0.66L23.33 0.37L27.15 0.16L32.48 0.04L50.00 0.00L67.52 0.04L72.85 0.16L76.67 0.37L79.73 0.66L82.31 1.04L84.56 1.50L86.53 2.05L88.30 2.69L89.88 3.43L91.31 4.26L92.60 5.20L93.76 6.24L94.80 7.40L95.74 8.69L96.57 10.12L97.31 11.70L97.95 13.47L98.50 15.44L98.96 17.69L99.34 20.27L99.63 23.33L99.84 27.15L99.96 32.48Z" fill="url(#egloss)"/></g><path d="M100.00 50.00L99.96 67.52L99.84 72.85L99.63 76.67L99.34 79.73L98.96 82.31L98.50 84.56L97.95 86.53L97.31 88.30L96.57 89.88L95.74 91.31L94.80 92.60L93.76 93.76L92.60 94.80L91.31 95.74L89.88 96.57L88.30 97.31L86.53 97.95L84.56 98.50L82.31 98.96L79.73 99.34L76.67 99.63L72.85 99.84L67.52 99.96L50.00 100.00L32.48 99.96L27.15 99.84L23.33 99.63L20.27 99.34L17.69 98.96L15.44 98.50L13.47 97.95L11.70 97.31L10.12 96.57L8.69 95.74L7.40 94.80L6.24 93.76L5.20 92.60L4.26 91.31L3.43 89.88L2.69 88.30L2.05 86.53L1.50 84.56L1.04 82.31L0.66 79.73L0.37 76.67L0.16 72.85L0.04 67.52L0.00 50.00L0.04 32.48L0.16 27.15L0.37 23.33L0.66 20.27L1.04 17.69L1.50 15.44L2.05 13.47L2.69 11.70L3.43 10.12L4.26 8.69L5.20 7.40L6.24 6.24L7.40 5.20L8.69 4.26L10.12 3.43L11.70 2.69L13.47 2.05L15.44 1.50L17.69 1.04L20.27 0.66L23.33 0.37L27.15 0.16L32.48 0.04L50.00 0.00L67.52 0.04L72.85 0.16L76.67 0.37L79.73 0.66L82.31 1.04L84.56 1.50L86.53 2.05L88.30 2.69L89.88 3.43L91.31 4.26L92.60 5.20L93.76 6.24L94.80 7.40L95.74 8.69L96.57 10.12L97.31 11.70L97.95 13.47L98.50 15.44L98.96 17.69L99.34 20.27L99.63 23.33L99.84 27.15L99.96 32.48Z" fill="none" stroke="url(#erim)" stroke-width=".9"/></svg></span>`;
}

// ── Confetti canvas ───────────────────────────────────────
let confettiEl = null;
let confettiRaf = 0;
let confettiTimer = 0;

export function cleanupConfetti() {
  if (confettiRaf) { cancelAnimationFrame(confettiRaf); confettiRaf = 0; }
  if (confettiTimer) { clearTimeout(confettiTimer); confettiTimer = 0; }
  if (confettiEl) { confettiEl.remove(); confettiEl = null; }
}

export function launchConfetti({ durationMs = 2400 } = {}) {
  cleanupConfetti();
  const canvas = document.createElement("canvas");
  canvas.id = "ob-confetti";
  canvas.className = "ob-confetti";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  confettiEl = canvas;

  if (motionDisabled()) {
    confettiTimer = setTimeout(cleanupConfetti, 200);
    return canvas;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) { cleanupConfetti(); return null; }
  ctx.scale(dpr, dpr);

  const rs = getComputedStyle(document.documentElement);
  const palette = ["--accent", "--tag-0", "--tag-1", "--tag-2", "--tag-3", "--tag-4", "--status-2"]
    .map((v) => rs.getPropertyValue(v).trim())
    .filter(Boolean);
  if (!palette.length) palette.push("#D6451F");

  const count = 120;
  const cx = w * 0.5;
  const cy = h * 0.42;
  const particles = Array.from({ length: count }, (_, i) => {
    const angle = (-Math.PI / 2) + (Math.random() - 0.5) * Math.PI * 1.45;
    const speed = 4.5 + Math.random() * 9.5;
    return {
      x: cx + (Math.random() - 0.5) * 48,
      y: cy + (Math.random() - 0.5) * 24,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2.2,
      w: 5 + Math.random() * 5,
      h: 3 + Math.random() * 4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.24,
      color: palette[i % palette.length],
      round: i % 5 === 0,
    };
  });

  const start = performance.now();
  const maxMs = Math.min(durationMs, 2800);
  const frame = (now) => {
    const elapsed = now - start;
    if (elapsed >= maxMs || !confettiEl) {
      cleanupConfetti();
      return;
    }
    const progress = elapsed / maxMs;
    const alpha = progress > 0.65 ? Math.max(0, 1 - (progress - 0.65) / 0.35) : 1;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = alpha;
    for (const p of particles) {
      p.vx *= 0.985;
      p.vy = p.vy * 0.988 + 0.26;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
      }
      ctx.restore();
    }
    confettiRaf = requestAnimationFrame(frame);
  };
  confettiRaf = requestAnimationFrame(frame);
  confettiTimer = setTimeout(cleanupConfetti, maxMs + 120);
  return canvas;
}

// ── Tour definitions ──────────────────────────────────────
export const TOUR_STEPS = [
  { id: "sidebar", selector: "#nav", title: "tourSidebarTitle", body: "tourSidebarBody", prefer: "right", pad: 6 },
  { id: "new-note", selector: "#btn-new", title: "tourNewTitle", body: "tourNewBody", prefer: "bottom", pad: 6 },
  { id: "search", selector: ".filter", title: "tourSearchTitle", body: "tourSearchBody", prefer: "right", pad: 6 },
  { id: "note-row", selector: "#rows .row", fallback: "#rows", title: "tourRowTitle", body: "tourRowBody", prefer: "right", pad: 4 },
  { id: "modes", selector: "#modes", fallback: ".pane-bar", title: "tourModesTitle", body: "tourModesBody", prefer: "bottom", pad: 6 },
  { id: "tags", selector: "#btn-tags", title: "tourTagsTitle", body: "tourTagsBody", prefer: "bottom", pad: 6 },
  { id: "agents", selector: "#agents-btn", title: "tourAgentsTitle", body: "tourAgentsBody", prefer: "right", pad: 6 },
  { id: "settings", selector: "#btn-settings", title: "tourSettingsTitle", body: "tourSettingsBody", prefer: "top", pad: 6 },
  { id: "palette", selector: "#btn-more", title: "tourPaletteTitle", body: "tourPaletteBody", prefer: "bottom", pad: 6 },
  { id: "files", selector: "#save-state", fallback: ".side-foot", title: "tourFilesTitle", body: "tourFilesBody", prefer: "top", pad: 8 },
];

export function resolveTourTarget(step) {
  const trySel = (sel) => {
    if (!sel) return null;
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? el : null;
  };
  return trySel(step.selector) || trySel(step.fallback) || document.querySelector(step.selector) || document.querySelector(step.fallback);
}

// ── Onboarding controller ─────────────────────────────────
const STEP_LABELS = ["stepWelcomeLabel", "stepVaultLabel", "stepAgentsLabel", "stepTourLabel"];

export function createOnboarding(host) {
  const st = {
    open: false,
    phase: "sheet", // "sheet" | "tour" | "ready"
    step: 0,        // 0..3 for sheet
    tourIdx: 0,     // 0..TOUR_STEPS.length-1
    vaultPath: "",
    vaultEmpty: false,
    vaultMsg: "",
    pickingVault: false,
    sampleCreated: false,
    clients: null,
    installing: new Set(),
    failed: new Set(),
    root: null,
    keyOff: null,
    resizeOff: null,
    returnFocus: null,
  };

  const hotkeyVars = () => ({
    paletteKey: host.getHotkey("palette") || modKey("K"),
    newKey: host.getHotkey("new") || modKey("N"),
    searchKey: host.getHotkey("search") || modKey("F"),
    editKey: host.getHotkey("edit") || modKey("1"),
    splitKey: host.getHotkey("split") || modKey("2"),
    previewKey: host.getHotkey("preview") || modKey("3"),
  });

  function markOnboarded() {
    try { localStorage.setItem(STORAGE_KEY, "1"); } catch {}
  }

  function isOnboarded() {
    try { return localStorage.getItem(STORAGE_KEY) === "1"; } catch { return false; }
  }

  async function refreshVaultInfo() {
    st.vaultPath = await host.getVaultPath().catch(() => "");
    st.vaultEmpty = host.isVaultEmpty();
    if (st.open && st.phase === "sheet" && st.step === 1) render();
  }

  async function refreshClients() {
    try {
      const list = await invoke("agents_detect");
      st.clients = Array.isArray(list) && list.length ? list : FALLBACK_CLIENTS.map((c) => ({ ...c }));
    } catch {
      st.clients = FALLBACK_CLIENTS.map((c) => ({ ...c }));
    }
    if (st.open && st.phase === "sheet" && st.step === 2) render();
  }

  function stepperHtml() {
    return `<div class="ob-stepper" role="tablist" aria-label="${esc(t("progressLabel"))}">${STEP_LABELS.map((k, i) =>
      `<button class="ob-dot" role="tab" data-ob-step="${i}" aria-selected="${i === st.step}" aria-label="${esc(t(k))}"></button>`
    ).join("")}</div>`;
  }

  function sheetBodyHtml() {
    if (st.step === 0) {
      return `<div class="ob-hero">
        ${appMarkHtml()}
        <h1 class="ob-title">${esc(t("appName"))}</h1>
        <p class="ob-tagline">${esc(t("tagline"))}</p>
        <p class="ob-lead">${esc(t("welcomeLead"))}</p>
      </div>
      <div class="ob-actions ob-actions-center">
        <button class="btn primary ob-cta" data-ob-next>${esc(t("welcomeStart"))}${icon("arrowRight", 16)}</button>
        <button class="ob-link" data-ob-skip>${esc(t("skip"))}</button>
      </div>`;
    }

    if (st.step === 1) {
      const pathText = st.vaultPath || t("vaultUnknown");
      const emptyBlock = st.vaultEmpty
        ? `<div class="ob-empty-note">
            <span>${esc(st.sampleCreated ? t("vaultSampleCreated") : t("vaultEmptyNote"))}</span>
            ${st.sampleCreated ? "" : `<button class="btn quiet" data-ob-sample>${icon("notes", 15)}${esc(t("vaultCreateSampleBtn"))}</button>`}
          </div>`
        : "";
      return `<div class="ob-step-head">
        <span class="ob-step-ico" style="--hue:var(--tag-1)">${icon("folder", 22)}</span>
        <h2 class="ob-h2">${esc(t("vaultTitle"))}</h2>
        <p class="ob-lead">${esc(t("vaultLead"))}</p>
      </div>
      <div class="ob-vault-box">
        <div class="ob-vault-meta">
          <span class="ob-vault-lbl">${esc(t("vaultCurrentLabel"))}</span>
          <span class="ob-vault-path" id="ob-vault-path">${esc(pathText)}</span>
        </div>
        <button class="btn quiet" data-ob-pick ${st.pickingVault ? "disabled" : ""}>${esc(st.pickingVault ? t("vaultPicking") : t("vaultPickBtn"))}</button>
      </div>
      ${st.vaultMsg ? `<p class="ob-status" role="status">${esc(st.vaultMsg)}</p>` : ""}
      ${emptyBlock}
      <div class="ob-footer">
        <button class="btn quiet" data-ob-back>${icon("arrowLeft", 15)}${esc(t("back"))}</button>
        <div class="ob-footer-right">
          <button class="ob-link" data-ob-skip>${esc(t("skip"))}</button>
          <button class="btn primary" data-ob-next>${esc(t("next"))}${icon("arrowRight", 15)}</button>
        </div>
      </div>`;
    }

    if (st.step === 2) {
      const list = st.clients || FALLBACK_CLIENTS;
      const rows = list.map((c) => {
        const busy = st.installing.has(c.client);
        const fail = st.failed.has(c.client);
        const hint = c.installed ? t("agentsConnected") : c.found ? t("agentsFound") : t("agentsNotFound");
        const btnLabel = busy ? t("agentsAdding") : c.installed ? t("agentsAdded") : fail ? t("agentsFailed") : t("agentsAdd");
        return `<div class="ob-agent-row">
          ${agentGlyph(c.label, 28)}
          <span class="ob-agent-info"><span class="ob-agent-name">${esc(c.label)}</span><span class="ob-agent-hint">${esc(hint)}</span></span>
          <button class="btn ${c.installed ? "quiet" : "primary"}" data-ob-install="${esc(c.client)}" ${c.installed || busy ? "disabled" : ""}>${esc(btnLabel)}</button>
        </div>`;
      }).join("");
      return `<div class="ob-step-head">
        <span class="ob-step-ico" style="--hue:var(--tag-3)">${icon("bot", 22)}</span>
        <h2 class="ob-h2">${esc(t("agentsTitle"))}</h2>
        <p class="ob-lead">${esc(t("agentsLead"))}</p>
      </div>
      <div class="ob-agent-list">${rows}</div>
      <div class="ob-footer">
        <button class="btn quiet" data-ob-back>${icon("arrowLeft", 15)}${esc(t("back"))}</button>
        <div class="ob-footer-right">
          <button class="ob-link" data-ob-next>${esc(t("agentsSkipLater"))}</button>
          <button class="btn primary" data-ob-next>${esc(t("next"))}${icon("arrowRight", 15)}</button>
        </div>
      </div>`;
    }

    return `<div class="ob-step-head ob-tour-intro">
      <span class="ob-step-ico" style="--hue:var(--accent)">${icon("sparkle", 22)}</span>
      <h2 class="ob-h2">${esc(t("tourIntroTitle"))}</h2>
      <p class="ob-lead">${esc(t("tourIntroLead"))}</p>
    </div>
    <div class="ob-footer">
      <button class="btn quiet" data-ob-back>${icon("arrowLeft", 15)}${esc(t("back"))}</button>
      <div class="ob-footer-right">
        <button class="ob-link" data-ob-skip>${esc(t("skip"))}</button>
        <button class="btn primary" data-ob-start-tour>${esc(t("tourStartBtn"))}${icon("arrowRight", 15)}</button>
      </div>
    </div>`;
  }

  function readyHtml() {
    return `<div class="ob-ready">
      <span class="ob-ready-mark">${icon("check", 24)}</span>
      <h2 class="ob-h2">${esc(t("readyTitle"))}</h2>
      <p class="ob-lead">${esc(t("readyLead", hotkeyVars()))}</p>
      <div class="ob-actions ob-actions-center">
        <button class="btn primary ob-cta" data-ob-done>${esc(t("readyStartBtn"))}</button>
      </div>
    </div>`;
  }

  function positionTour(animate = true) {
    if (!st.root || st.phase !== "tour") return;
    const step = TOUR_STEPS[st.tourIdx];
    const spot = st.root.querySelector(".ob-spot");
    const tip = st.root.querySelector(".ob-tip");
    if (!spot || !tip || !step) return;

    const el = resolveTourTarget(step);
    const pad = step.pad ?? 6;
    let rect;
    if (el) {
      const r = el.getBoundingClientRect();
      const x = Math.max(4, r.left - pad);
      const y = Math.max(4, r.top - pad);
      const w = Math.min(window.innerWidth - x - 4, r.width + pad * 2);
      const h = Math.min(window.innerHeight - y - 4, r.height + pad * 2);
      rect = { x, y, w: Math.max(24, w), h: Math.max(24, h) };
    } else {
      rect = { x: window.innerWidth / 2 - 40, y: window.innerHeight / 2 - 20, w: 80, h: 40 };
    }

    if (!animate) {
      spot.classList.add("instant");
      tip.classList.add("instant");
    }
    spot.style.width = `${Math.round(rect.w)}px`;
    spot.style.height = `${Math.round(rect.h)}px`;
    spot.style.transform = `translate3d(${Math.round(rect.x)}px, ${Math.round(rect.y)}px, 0)`;

    const tw = tip.offsetWidth || 320;
    const th = tip.offsetHeight || 168;
    const gap = 14;
    const margin = 16;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const placements = {
      right: () => ({ x: rect.x + rect.w + gap, y: rect.y + Math.min(rect.h * 0.25, 48) }),
      left: () => ({ x: rect.x - tw - gap, y: rect.y + Math.min(rect.h * 0.25, 48) }),
      bottom: () => ({ x: rect.x + rect.w / 2 - tw / 2, y: rect.y + rect.h + gap }),
      top: () => ({ x: rect.x + rect.w / 2 - tw / 2, y: rect.y - th - gap }),
    };
    const fits = (p) => p.x >= margin && p.y >= margin && p.x + tw <= vw - margin && p.y + th <= vh - margin;
    const order = [step.prefer || "right", "right", "bottom", "left", "top"];
    let pos = null;
    for (const side of order) {
      const cand = placements[side]();
      if (fits(cand)) { pos = cand; break; }
    }
    if (!pos) pos = placements[step.prefer || "bottom"]();
    const tx = Math.max(margin, Math.min(vw - tw - margin, Math.round(pos.x)));
    const ty = Math.max(margin, Math.min(vh - th - margin, Math.round(pos.y)));
    tip.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;

    if (!animate) {
      requestAnimationFrame(() => {
        spot.classList.remove("instant");
        tip.classList.remove("instant");
      });
    }
  }

  function renderTour({ initial = false } = {}) {
    const step = TOUR_STEPS[st.tourIdx];
    const isLast = st.tourIdx === TOUR_STEPS.length - 1;
    const vars = hotkeyVars();
    const counter = t("tourStepCount", { current: st.tourIdx + 1, total: TOUR_STEPS.length });

    let spot = st.root.querySelector(".ob-spot");
    let tip = st.root.querySelector(".ob-tip");
    if (!spot || !tip) {
      st.root.className = "ob-root ob-tour-mode";
      st.root.innerHTML = `<div class="ob-spot" aria-hidden="true"></div>
        <div class="ob-tip" role="dialog" aria-modal="true" aria-label="${esc(t("tourDialogLabel"))}"></div>`;
      spot = st.root.querySelector(".ob-spot");
      tip = st.root.querySelector(".ob-tip");
    }

    tip.dataset.step = step.id;
    tip.innerHTML = `<div class="ob-tip-top">
        <span class="ob-tip-count">${esc(counter)}</span>
        <button class="ob-link" data-ob-skip>${esc(t("skip"))}</button>
      </div>
      <h3 class="ob-tip-title">${esc(t(step.title, vars))}</h3>
      <p class="ob-tip-body">${esc(t(step.body, vars))}</p>
      <div class="ob-tip-actions">
        <button class="btn quiet" data-ob-back ${st.tourIdx === 0 ? "disabled" : ""}>${icon("arrowLeft", 14)}${esc(t("back"))}</button>
        <button class="btn primary" data-ob-next>${esc(isLast ? t("finish") : t("next"))}${isLast ? icon("check", 14) : icon("arrowRight", 14)}</button>
      </div>`;

    positionTour(!initial);
  }

  function render() {
    if (!st.root) return;
    if (st.phase === "tour") {
      renderTour();
      return;
    }
    st.root.className = "ob-root ob-sheet-mode";
    if (st.phase === "ready") {
      st.root.innerHTML = `<div class="ob-sheet ob-sheet-ready" role="dialog" aria-modal="true" aria-label="${esc(t("readyTitle"))}">
        ${readyHtml()}
      </div>`;
      return;
    }
    st.root.innerHTML = `<div class="ob-sheet" data-step="${st.step}" role="dialog" aria-modal="true" aria-label="${esc(t("dialogLabel"))}">
      <div class="ob-sheet-top">
        ${stepperHtml()}
        <button class="icon-btn ob-close" data-ob-skip aria-label="${esc(t("close"))}">${icon("close", 16)}</button>
      </div>
      <div class="ob-sheet-body">${sheetBodyHtml()}</div>
    </div>`;
  }

  function finishWithCelebration() {
    markOnboarded();
    st.phase = "ready";
    render();
    launchConfetti();
    st.root?.querySelector("[data-ob-done]")?.focus({ preventScroll: true });
  }

  function closeNow({ mark = true } = {}) {
    if (mark) markOnboarded();
    cleanupConfetti();
    st.open = false;
    st.keyOff?.(); st.keyOff = null;
    st.resizeOff?.(); st.resizeOff = null;
    st.root?.remove();
    st.root = null;
    if (st.returnFocus?.isConnected) st.returnFocus.focus?.({ preventScroll: true });
    st.returnFocus = null;
  }

  function handleSkip() {
    if (st.phase === "tour") {
      finishWithCelebration();
      return;
    }
    closeNow({ mark: true });
  }

  function startTour() {
    host.ensureTourChrome?.();
    st.phase = "tour";
    st.tourIdx = 0;
    renderTour({ initial: true });
    st.root?.querySelector("[data-ob-next]")?.focus({ preventScroll: true });
  }

  function next() {
    if (st.phase === "ready") { closeNow({ mark: true }); return; }
    if (st.phase === "tour") {
      if (st.tourIdx >= TOUR_STEPS.length - 1) { finishWithCelebration(); return; }
      st.tourIdx += 1;
      renderTour();
      return;
    }
    if (st.step < 3) {
      st.step += 1;
      render();
      if (st.step === 1) refreshVaultInfo();
      if (st.step === 2) refreshClients();
      return;
    }
    startTour();
  }

  function back() {
    if (st.phase === "tour") {
      if (st.tourIdx > 0) {
        st.tourIdx -= 1;
        renderTour();
      }
      return;
    }
    if (st.phase === "sheet" && st.step > 0) {
      st.step -= 1;
      render();
    }
  }

  async function handlePickVault() {
    if (st.pickingVault) return;
    st.pickingVault = true;
    st.vaultMsg = "";
    render();
    try {
      const picked = await host.pickVault();
      st.pickingVault = false;
      if (picked) {
        st.sampleCreated = false;
        st.vaultMsg = t("vaultPicked");
      }
      await refreshVaultInfo();
    } catch {
      st.pickingVault = false;
      render();
    }
  }

  async function handleCreateSample() {
    if (st.sampleCreated) return;
    try {
      await host.createSampleNote(t("vaultSampleTitle"), t("vaultSampleBody", hotkeyVars()));
      st.sampleCreated = true;
      st.vaultEmpty = false;
      st.vaultMsg = t("vaultSampleCreated");
      render();
    } catch {
      render();
    }
  }

  async function handleInstallAgent(client) {
    if (st.installing.has(client)) return;
    st.installing.add(client);
    st.failed.delete(client);
    render();
    try {
      await invoke("agents_install", { client });
      st.installing.delete(client);
      await refreshClients();
    } catch {
      st.installing.delete(client);
      st.failed.add(client);
      render();
    }
  }

  function open({ step = 0 } = {}) {
    if (st.open) closeNow({ mark: false });
    host.closeOverlays?.();
    st.returnFocus = document.activeElement;
    st.open = true;
    st.phase = "sheet";
    st.step = step;
    st.tourIdx = 0;
    st.vaultMsg = "";
    st.sampleCreated = false;

    const root = document.createElement("div");
    root.id = "onboarding";
    root.className = "ob-root ob-sheet-mode";
    document.body.appendChild(root);
    st.root = root;

    root.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.hasAttribute("data-ob-done")) { closeNow({ mark: true }); return; }
      if (b.hasAttribute("data-ob-skip")) { handleSkip(); return; }
      if (b.hasAttribute("data-ob-start-tour")) { startTour(); return; }
      if (b.hasAttribute("data-ob-next")) { next(); return; }
      if (b.hasAttribute("data-ob-back")) { back(); return; }
      if (b.hasAttribute("data-ob-pick")) { handlePickVault(); return; }
      if (b.hasAttribute("data-ob-sample")) { handleCreateSample(); return; }
      if (b.dataset.obInstall) { handleInstallAgent(b.dataset.obInstall); return; }
      if (b.dataset.obStep != null) {
        st.step = Number(b.dataset.obStep);
        render();
        if (st.step === 1) refreshVaultInfo();
        if (st.step === 2) refreshClients();
      }
    });

    const onKey = (e) => {
      if (!st.open) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        if (st.phase === "ready") closeNow({ mark: true });
        else handleSkip();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault(); e.stopPropagation();
        next();
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault(); e.stopPropagation();
        back();
        return;
      }
      if (e.key === "Enter") {
        // Let focused action buttons (pick vault, install agent, skip, back) trigger normally.
        const active = document.activeElement;
        if (active && st.root?.contains(active) && active.matches("button:not([data-ob-next]):not([data-ob-start-tour]):not([data-ob-done])")) {
          return;
        }
        e.preventDefault(); e.stopPropagation();
        next();
        return;
      }
      // Block app shortcuts while onboarding is active.
      if (e.metaKey || e.ctrlKey) { e.stopPropagation(); }
    };
    window.addEventListener("keydown", onKey, true);
    st.keyOff = () => window.removeEventListener("keydown", onKey, true);

    const onResize = () => { if (st.phase === "tour") positionTour(false); };
    window.addEventListener("resize", onResize);
    st.resizeOff = () => window.removeEventListener("resize", onResize);

    render();
    if (st.step === 1) refreshVaultInfo();
    if (st.step === 2) refreshClients();
    st.root.querySelector("[data-ob-next], [data-ob-start-tour]")?.focus({ preventScroll: true });
  }

  return {
    open,
    close: () => closeNow({ mark: false }),
    next,
    back,
    skip: handleSkip,
    startTour,
    isOpen: () => st.open,
    isOnboarded,
    state: () => ({ open: st.open, phase: st.phase, step: st.step, tourIdx: st.tourIdx }),
  };
}
