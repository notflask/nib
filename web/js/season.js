// Seasonal (December 1 – January 31) festive effects: snow canvas, top-edge lights garland,
// and one-time glass prompt sheet. Default disabled; outside the window everything is hidden/off.
import { icon } from "./icons.js";
import { i18nObject, f, tx, txn } from "./i18n.js";

// All user-visible strings live here as plain literals for future i18n.
export const TEXT = i18nObject("season", {
  sectionTitle: "Seasonal",
  snowLabel: "Snow",
  snowHint: "Soft falling flakes across the window.",
  snowIntensityLabel: "Snow intensity",
  snowIntensityHint: "Density of falling snowflakes.",
  lightsLabel: "Christmas lights",
  lightsHint: "Warm twinkling garland along the top edge of the window.",

  promptDialogLabel: "Seasonal effects",
  promptTitle: "Happy holidays! Want some snow and lights?",
  promptLead: "Soft falling snow and warm window lights. Off by default, and adjustable any time in Settings.",
  promptSnowLabel: "Snow",
  promptSnowHint: "Soft drifting flakes",
  promptLightsLabel: "Lights",
  promptLightsHint: "Warm top-edge garland",
  promptEnable: "Enable",
  promptDismiss: "No thanks",
});

const MAX_PARTICLES = 80;
const BULB_COUNT_MIN = 14;
const BULB_COUNT_MAX = 36;
const BULB_SPACING = 46;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Parse YYYY-MM-DD into a local Date, or null if invalid. */
export function parseDateFlag(str) {
  if (typeof str !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

/** True from December 1 through January 31 inclusive. */
export function isInSeason(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const m = date.getMonth();
  return m === 11 || m === 0;
}

/** Per-season localStorage key, e.g. "season.xmas.2026" (Dec 2026 and Jan 2027 share 2026). */
export function seasonKeyFor(date = new Date()) {
  const y = date.getMonth() === 0 ? date.getFullYear() - 1 : date.getFullYear();
  return `season.xmas.${y}`;
}

let dateOverride = null;
const effectiveDate = () => dateOverride || new Date();

export const isSeasonActive = () => isInSeason(effectiveDate());
export const promptStorageKey = () => seasonKeyFor(effectiveDate());

export const SEASON_ROWS = [
  { cat: "general", get section() { return TEXT.sectionTitle; }, when: () => isSeasonActive() },
  { cat: "general", key: "seasonSnow", get label() { return TEXT.snowLabel; }, get hint() { return TEXT.snowHint; }, type: "switch", when: () => isSeasonActive() },
  { cat: "general", key: "seasonSnowIntensity", get label() { return TEXT.snowIntensityLabel; }, get hint() { return TEXT.snowIntensityHint; }, type: "slide", min: 10, max: 100, step: 10, fmt: (v) => v + " %", when: (c) => isSeasonActive() && c.seasonSnow, sub: true },
  { cat: "general", key: "seasonLights", get label() { return TEXT.lightsLabel; }, get hint() { return TEXT.lightsHint; }, type: "switch", when: () => isSeasonActive() },
];

export const SEASON_ROW_ICONS = {
  seasonSnow: ["snowflake", 0],
  seasonSnowIntensity: ["sliders", 0],
  seasonLights: ["lights", 2],
};

function motionReduced() {
  return document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function isFullscreen() {
  return !!document.fullscreenElement || matchMedia("(display-mode: fullscreen)").matches;
}

// ── Snow canvas engine ────────────────────────────────────
function createSnowEngine() {
  let canvas = null;
  let ctx = null;
  let raf = 0;
  let lastTs = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let intensity = 50;
  let active = false;
  let particles = [];
  let sprites = null;
  let spriteTheme = "";
  let windTime = 0;

  function buildSprites(theme) {
    spriteTheme = theme;
    const isDark = theme === "dark";
    const make = (size, soft) => {
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      const r = size / 2;
      const grad = g.createRadialGradient(r, r, 0, r, r, r);
      if (isDark) {
        grad.addColorStop(0, "rgba(255, 252, 246, 0.96)");
        grad.addColorStop(soft ? 0.35 : 0.55, "rgba(240, 246, 255, 0.55)");
        grad.addColorStop(1, "rgba(240, 246, 255, 0)");
      } else {
        // Subtle cool-frost tint so flakes read gently over light warm paper.
        grad.addColorStop(0, "rgba(255, 255, 255, 0.96)");
        grad.addColorStop(soft ? 0.38 : 0.52, "rgba(156, 178, 206, 0.58)");
        grad.addColorStop(1, "rgba(156, 178, 206, 0)");
      }
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
      return c;
    };
    sprites = [make(14, false), make(22, false), make(40, true)];
  }

  function targetCount() {
    return Math.min(MAX_PARTICLES, Math.max(8, Math.round(12 + (intensity / 100) * 68)));
  }

  function spawnParticle(randomY) {
    const roll = Math.random();
    let layer = 0; // 0 = far, 1 = mid, 2 = near blurry bokeh
    if (roll > 0.88) layer = 2;
    else if (roll > 0.45) layer = 1;

    const r = layer === 2 ? 7 + Math.random() * 5 : layer === 1 ? 3.2 + Math.random() * 2.2 : 1.8 + Math.random() * 1.4;
    const vy = layer === 2 ? 36 + Math.random() * 18 : layer === 1 ? 24 + Math.random() * 14 : 14 + Math.random() * 10;
    const alpha = layer === 2 ? 0.30 + Math.random() * 0.16 : layer === 1 ? 0.55 + Math.random() * 0.25 : 0.38 + Math.random() * 0.22;
    return {
      x: Math.random() * (width || window.innerWidth),
      y: randomY ? Math.random() * (height || window.innerHeight) : -r * 2 - Math.random() * 24,
      r,
      vy,
      alpha,
      layer,
      phase: Math.random() * Math.PI * 2,
      swayAmp: layer === 2 ? 18 : layer === 1 ? 12 : 7,
      swayFreq: 0.45 + Math.random() * 0.45,
    };
  }

  function syncPool() {
    const want = targetCount();
    while (particles.length < want) particles.push(spawnParticle(true));
    if (particles.length > want) particles.length = want;
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (motionReduced()) drawFrame(0);
  }

  function drawFrame(dt) {
    if (!ctx || !canvas) return;
    const theme = currentTheme();
    if (!sprites || spriteTheme !== theme) buildSprites(theme);

    ctx.clearRect(0, 0, width, height);
    windTime += dt;
    const breeze = Math.sin(windTime * 0.28) * 14;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (dt > 0) {
        p.y += p.vy * dt;
        p.x += (breeze * (0.4 + p.layer * 0.35) + Math.sin(windTime * p.swayFreq + p.phase) * p.swayAmp) * dt;
        if (p.y - p.r * 2 > height) {
          particles[i] = spawnParticle(false);
          continue;
        }
        if (p.x < -p.r * 2) p.x = width + p.r * 2;
        else if (p.x > width + p.r * 2) p.x = -p.r * 2;
      }
      const sp = sprites[p.layer];
      const d = p.r * 2;
      ctx.globalAlpha = p.alpha;
      ctx.drawImage(sp, p.x - p.r, p.y - p.r, d, d);
    }
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    if (!active || document.hidden || motionReduced()) {
      raf = 0;
      return;
    }
    const dt = lastTs ? Math.min((now - lastTs) / 1000, 0.05) : 0.016;
    lastTs = now;
    drawFrame(dt);
    raf = requestAnimationFrame(tick);
  }

  function ensureLoop() {
    if (!active) return;
    if (motionReduced()) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      drawFrame(0);
      return;
    }
    if (document.hidden) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      return;
    }
    if (!raf) {
      lastTs = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  function onVisibility() {
    if (!active) return;
    if (document.hidden) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
    } else {
      ensureLoop();
    }
  }

  function start(nextIntensity) {
    intensity = nextIntensity;
    if (!active) {
      active = true;
      canvas = document.createElement("canvas");
      canvas.id = "season-snow";
      canvas.className = "season-snow";
      canvas.setAttribute("aria-hidden", "true");
      document.body.appendChild(canvas);
      ctx = canvas.getContext("2d");
      resize();
      syncPool();
      window.addEventListener("resize", resize);
      document.addEventListener("visibilitychange", onVisibility);
    } else {
      syncPool();
    }
    ensureLoop();
  }

  function stop() {
    if (!active) return;
    active = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", onVisibility);
    canvas?.remove();
    canvas = null;
    ctx = null;
    particles = [];
  }

  function refresh() {
    if (!active) return;
    if (motionReduced()) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      drawFrame(0);
    } else {
      ensureLoop();
    }
  }

  return { start, stop, refresh, isRunning: () => active, particleCount: () => particles.length };
}

// ── Christmas lights garland ──────────────────────────────
function createLightsGarland() {
  let host = null;
  let active = false;
  let resizeTimer = 0;

  function render() {
    if (!host) return;
    const w = Math.max(320, window.innerWidth);
    const padLeft = typeof __WEB__ !== "undefined" && __WEB__ ? 8 : 82; // clear macOS window traffic lights
    const span = Math.max(200, w - padLeft - 8);
    const count = Math.max(BULB_COUNT_MIN, Math.min(BULB_COUNT_MAX, Math.round(span / BULB_SPACING)));
    const segW = span / count;

    // Gentle catenary sag per segment along the top edge, clearing macOS traffic lights on the left.
    let wireD = `M 0 1.5 Q ${(padLeft * 0.5).toFixed(1)} 2.5 ${padLeft} 2.5`;
    const bulbs = [];
    for (let i = 0; i < count; i++) {
      const x0 = padLeft + i * segW;
      const x1 = padLeft + (i + 1) * segW;
      const xm = (x0 + x1) / 2;
      const sag = 8 + (i % 2) * 2.5;
      wireD += ` Q ${xm.toFixed(1)} ${sag.toFixed(1)} ${x1.toFixed(1)} 2.5`;

      // Quadratic Bezier point at t = 0.5: y = 0.25*y0 + 0.5*yc + 0.25*y1
      const by = 0.25 * 2.2 + 0.5 * sag + 0.25 * 2.5;
      const hue = i % 5;
      const dur = (3.2 + ((i * 1.37) % 2.1)).toFixed(2);
      const delay = (-((i * 0.73) % 4.0)).toFixed(2);
      bulbs.push(
        `<g transform="translate(${xm.toFixed(1)}, ${by.toFixed(1)})" style="--bulb:var(--sl-bulb-${hue});--dur:${dur}s;--delay:${delay}s">` +
        `<circle class="season-bulb-glow" cx="0" cy="7.5" r="8.5"/>` +
        `<rect class="season-cap" x="-2" y="-0.5" width="4" height="3.2" rx="1"/>` +
        `<path class="season-bulb" d="M-2.2 2.6 C-3.6 5.2 -3.1 9.6 0 10.8 C3.1 9.6 3.6 5.2 2.2 2.6 Z"/>` +
        `<ellipse class="season-bulb-spec" cx="-0.9" cy="5.4" rx="0.7" ry="1.4"/>` +
        `</g>`
      );
    }

    host.innerHTML = `<svg class="season-lights-svg" viewBox="0 0 ${w} 36" preserveAspectRatio="none" aria-hidden="true">` +
      `<path class="season-wire" d="${wireD}"/>` +
      bulbs.join("") +
      `</svg>`;
    syncVisibility();
  }

  function syncVisibility() {
    if (!host) return;
    host.hidden = isFullscreen();
  }

  function onResize() {
    syncVisibility();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  }

  function start() {
    if (active) { syncVisibility(); return; }
    active = true;
    host = document.createElement("div");
    host.id = "season-lights";
    host.className = "season-lights";
    host.setAttribute("aria-hidden", "true");
    document.body.appendChild(host);
    render();
    window.addEventListener("resize", onResize);
    document.addEventListener("fullscreenchange", syncVisibility);
  }

  function stop() {
    if (!active) return;
    active = false;
    clearTimeout(resizeTimer);
    window.removeEventListener("resize", onResize);
    document.removeEventListener("fullscreenchange", syncVisibility);
    host?.remove();
    host = null;
  }

  return { start, stop, isRunning: () => active };
}

// ── One-time glass prompt sheet ───────────────────────────
function createSeasonPrompt({ settings }) {
  let root = null;
  let keyOff = null;
  let returnFocus = null;
  let pickSnow = true;
  let pickLights = true;

  function markSeen() {
    try { localStorage.setItem(promptStorageKey(), "1"); } catch { /* ignore storage errors */ }
  }

  function close({ remember = true } = {}) {
    if (remember) markSeen();
    keyOff?.();
    keyOff = null;
    root?.remove();
    root = null;
    if (returnFocus && document.contains(returnFocus)) returnFocus.focus?.({ preventScroll: true });
    returnFocus = null;
  }

  function open() {
    if (root || !isSeasonActive()) return;
    returnFocus = document.activeElement;
    pickSnow = true;
    pickLights = true;

    root = document.createElement("div");
    root.id = "season-prompt";
    root.className = "season-prompt-root";
    root.innerHTML = `
      <div class="season-prompt-sheet" role="dialog" aria-modal="true" aria-label="${esc(TEXT.promptDialogLabel)}">
        <div class="season-prompt-head">
          <span class="season-prompt-mark" aria-hidden="true">${icon("snowflake", 24)}</span>
          <h2 class="season-prompt-title">${esc(TEXT.promptTitle)}</h2>
          <p class="season-prompt-lead">${esc(TEXT.promptLead)}</p>
        </div>
        <div class="season-prompt-list">
          <div class="season-prompt-row">
            <div class="season-prompt-row-left">
              <span class="season-prompt-ico" style="--hue:var(--tag-0)" aria-hidden="true">${icon("snowflake", 16)}</span>
              <span class="season-prompt-text">
                <span class="season-prompt-name">${esc(TEXT.promptSnowLabel)}</span>
                <span class="season-prompt-hint">${esc(TEXT.promptSnowHint)}</span>
              </span>
            </div>
            <button class="switch" type="button" role="switch" data-sp-toggle="snow" aria-checked="true" aria-label="${esc(TEXT.promptSnowLabel)}"></button>
          </div>
          <div class="season-prompt-row">
            <div class="season-prompt-row-left">
              <span class="season-prompt-ico" style="--hue:var(--tag-2)" aria-hidden="true">${icon("lights", 16)}</span>
              <span class="season-prompt-text">
                <span class="season-prompt-name">${esc(TEXT.promptLightsLabel)}</span>
                <span class="season-prompt-hint">${esc(TEXT.promptLightsHint)}</span>
              </span>
            </div>
            <button class="switch" type="button" role="switch" data-sp-toggle="lights" aria-checked="true" aria-label="${esc(TEXT.promptLightsLabel)}"></button>
          </div>
        </div>
        <div class="season-prompt-actions">
          <button class="btn quiet season-prompt-btn" type="button" data-sp-dismiss>${esc(TEXT.promptDismiss)}</button>
          <button class="btn primary season-prompt-btn" type="button" data-sp-enable>${esc(TEXT.promptEnable)}</button>
        </div>
      </div>`;
    document.body.appendChild(root);

    root.addEventListener("mousedown", (e) => {
      if (e.target === root) close({ remember: true });
    });

    for (const tog of root.querySelectorAll("[data-sp-toggle]")) {
      tog.addEventListener("click", () => {
        if (tog.dataset.spToggle === "snow") {
          pickSnow = !pickSnow;
          tog.setAttribute("aria-checked", String(pickSnow));
        } else {
          pickLights = !pickLights;
          tog.setAttribute("aria-checked", String(pickLights));
        }
      });
    }
    root.querySelector("[data-sp-enable]")?.addEventListener("click", () => {
      settings.set({ seasonSnow: pickSnow, seasonLights: pickLights });
      close({ remember: true });
    });
    root.querySelector("[data-sp-dismiss]")?.addEventListener("click", () => {
      close({ remember: true });
    });

    const onKey = (e) => {
      if (!root) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close({ remember: true });
      }
    };
    window.addEventListener("keydown", onKey, true);
    keyOff = () => window.removeEventListener("keydown", onKey, true);

    root.querySelector("[data-sp-enable]")?.focus({ preventScroll: true });
  }

  return { open, close, isOpen: () => !!root };
}

// ── Public init hook ──────────────────────────────────────
export function initSeason({ flags = {}, settings, isOnboarded = () => true, isOnboardingOpen = () => false } = {}) {
  dateOverride = parseDateFlag(flags.date);

  const snow = createSnowEngine();
  const lights = createLightsGarland();
  const prompt = createSeasonPrompt({ settings });

  function sync() {
    const active = isSeasonActive();
    const cur = settings.get();
    if (!active) {
      snow.stop();
      lights.stop();
      if (prompt.isOpen()) prompt.close({ remember: false });
      return;
    }
    if (cur.seasonSnow) snow.start(cur.seasonSnowIntensity);
    else snow.stop();

    if (cur.seasonLights) lights.start();
    else lights.stop();
  }

  function hasSeenPrompt() {
    try { return localStorage.getItem(promptStorageKey()) !== null; } catch { return true; }
  }

  function maybeShowPrompt() {
    if (!isSeasonActive()) return false;
    if (!isOnboarded() || isOnboardingOpen()) return false;
    const cur = settings.get();
    if (cur.seasonSnow || cur.seasonLights) return false;
    if (hasSeenPrompt()) return false;
    prompt.open();
    return true;
  }

  settings.subscribe((_cur, changed) => {
    if ("seasonSnow" in changed || "seasonLights" in changed || "seasonSnowIntensity" in changed) {
      sync();
    } else if ("animations" in changed || "theme" in changed || "appearance" in changed) {
      snow.refresh();
    }
  });

  const rmq = matchMedia("(prefers-reduced-motion: reduce)");
  rmq.addEventListener("change", () => snow.refresh());

  // Watch data-theme / data-motion changes on <html> so canvas sprites & static mode stay in sync.
  const mo = new MutationObserver(() => snow.refresh());
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-motion"] });

  sync();

  if (flags.season_prompt) {
    prompt.open();
  } else if (!flags.selftest && !flags.settings && !flags.palette && !flags.welcome) {
    maybeShowPrompt();
  }

  return {
    sync,
    maybeShowPrompt,
    openPrompt: () => prompt.open(),
    closePrompt: (opts) => prompt.close(opts),
    isPromptOpen: () => prompt.isOpen(),
    hasSeenPrompt,
    isActive: isSeasonActive,
    setDateOverride(str) {
      dateOverride = parseDateFlag(str);
      sync();
    },
    snowRunning: () => snow.isRunning(),
    snowCount: () => snow.particleCount(),
    lightsRunning: () => lights.isRunning(),
  };
}
