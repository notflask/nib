import { appearanceRows, appearanceDefaults } from "./appearance.js";
// Editor and app settings. One place for defaults, validation, storage and change events.
// UI lives in settings-panel (main.js); Vim `:set` commands write here too.
import { THEMES } from "./themes.js";
import { N } from "./i18n.js";
import { vimAvailable } from "./vim/available.js";

const SYSTEM = '-apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SERIF = '"Iowan Old Style", Georgia, serif';

/** Every font the dropdowns offer. Bundled ones always work; the rest depend on what is installed. */
export const FAMILIES = {
  geist:      { label: "Geist",         group: N("Bundled"), css: '"Geist", ' + SYSTEM },
  geistmono:  { label: "Geist Mono",    group: N("Bundled"), css: '"Geist Mono", ' + MONO },
  newsreader: { label: "Newsreader",    group: N("Bundled"), css: '"Newsreader", ' + SERIF },
  system:     { label: "System UI",     group: N("Sans"),    css: SYSTEM },
  helvetica:  { label: "Helvetica Neue", group: N("Sans"),   css: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  avenir:     { label: "Avenir Next",   group: N("Sans"),    css: '"Avenir Next", Avenir, ' + SYSTEM },
  verdana:    { label: "Verdana",       group: N("Sans"),    css: 'Verdana, Geneva, sans-serif' },
  georgia:    { label: "Georgia",       group: N("Serif"),   css: 'Georgia, "Times New Roman", serif' },
  palatino:   { label: "Palatino",      group: N("Serif"),   css: 'Palatino, "Palatino Linotype", Georgia, serif' },
  times:      { label: "Times New Roman", group: N("Serif"), css: '"Times New Roman", Times, serif' },
  sfmono:     { label: "SF Mono",       group: N("Mono"),    css: '"SF Mono", ' + MONO },
  menlo:      { label: "Menlo",         group: N("Mono"),    css: 'Menlo, "SF Mono", Consolas, monospace' },
  monaco:     { label: "Monaco",        group: N("Mono"),    css: 'Monaco, Menlo, Consolas, monospace' },
  consolas:   { label: "Consolas",      group: N("Mono"),    css: 'Consolas, "Cascadia Mono", Menlo, monospace' },
  courier:    { label: "Courier New",   group: N("Mono"),    css: '"Courier New", Courier, monospace' },
};
export const WEIGHTS = [[300, N("Light")], [400, N("Regular")], [500, N("Medium")], [600, N("Semibold")], [700, N("Bold")]];
const FALLBACK = { ui: SYSTEM, editor: MONO, code: MONO, preview: SYSTEM, previewHead: SERIF };

/** CSS font-family for one target ("ui" | "editor" | "code" | "preview" | "previewHead"). */
export function fontCss(s, t) {
  const id = s[t + "Font"], custom = s[t + "Custom"];
  if (id === "custom" && custom) return `"${custom}", ${FALLBACK[t]}`;
  return (FAMILIES[id] || FAMILIES.geist).css;
}

export const CODE_THEMES = { shu: "Shu", quiet: "Quiet" };

export const DEFAULTS = Object.freeze({
  ...appearanceDefaults,
  appearance: "auto",      // auto | light | dark
  codeTheme: "shu",        // key of CODE_THEMES
  defaultMode: "source",   // source | split | preview
  theme: "osaka",          // key of THEMES; "default" (Shu) follows `appearance`
  uiFont: "geist",
  editorFont: "geistmono",
  codeFont: "geistmono",
  previewFont: "geist",
  previewHeadFont: "newsreader",
  uiCustom: "", editorCustom: "", codeCustom: "", previewCustom: "", previewHeadCustom: "",  // used when the font is "custom"
  editorWeight: 400, codeWeight: 400, previewWeight: 400,
  previewSize: 17,         // px
  previewLineHeight: 1.7,
  ligatures: true,
  fontSize: 16,            // px
  lineHeight: 1.7,         // unitless
  lineNumbers: "absolute", // off | absolute | relative
  inlineImages: true,
  wordWrap: true,
  vim: false,
  vimNavigation: false,
  vimStatus: true,         // status line while Vim keys are on
  vimLeap: false,          // s + two characters jumps (g s always does)
  vimrc: "",               // the user's .vimrc, parsed as data (web/js/vim/vimrc.js)
  cursorMotion: "calm",    // calm (glide) | elastic | trail | off
  cursorSpeed: "normal",   // slow | normal | fast
  modeColors: true,        // each Vim mode has its own cursor colour
  landingFlash: true,      // light up the line a jump lands on
  glidingText: true,       // lines slide after delete, paste, move, fold
  activeLine: true,        // highlight the caret line
  spellcheck: true,
  tabSize: 2,              // 2 | 4 | 8 spaces per tab
  indentWithTabs: false,   // insert literal tabs instead of spaces
  autoPair: true,          // close brackets, quotes and Markdown pairs
  continueLists: true,     // Enter continues lists and task items
  pasteUrlAsLink: true,    // pasting a URL over selected text creates a link
  blockHandle: true,       // + and grip beside a hovered block
  cursorStyle: "line",     // block | line | underline
  cursorBlink: "smooth",   // smooth | classic | off
  stickyHeading: true,     // the path of headings you are in, on top of the text
  scrollPastEnd: true,     // extra space after the last line
  editorWidth: "full",     // full | readable
  previewWidth: 760,       // px, max width of rendered preview
  previewProgress: true,   // task progress rings beside preview headings
  previewCodeNumbers: false, // line numbers in preview code blocks
  glass: 55,               // % see-through when transparency is on
  transparency: true,      // translucent window, macOS style
  animations: true,
  agentWrite: true,        // show an MCP agent typing into the open note
  agentSpeed: "normal",    // calm | normal | instant
  seasonSnow: false,       // December–January falling snow (off by default)
  seasonLights: false,     // December–January top-edge garland (off by default)
  seasonSnowIntensity: 50, // % snow particle density (10..100)
  language: "auto",        // auto | en | de | uk | ru
  calendarNote: "",        // note new calendar entries go to ("" = "Calendar")
  calendarDaily: false,    // ...or the daily note of the day instead
  calendarCreated: false,  // show notes on the day they were created
  calendarWeekNumbers: false,
  startView: "tabs",       // what opens at start: "tabs" (the last tabs) | "home"
  homeOrder: [],           // start page sections in the user's order
  homeHidden: [],          // ...and the ones switched off
});

export const RANGE = { fontSize: [11, 28], lineHeight: [1.2, 2.4], previewLineHeight: [1.2, 2.4], previewSize: [12, 28], previewWidth: [560, 1100], glass: [10, 85], seasonSnowIntensity: [10, 100] };
const KEY = "settings.v1";

function clamp(v, [lo, hi]) { return Math.min(hi, Math.max(lo, v)); }

/** Returns a complete, valid settings object; unknown or bad values fall back to defaults. */
export function sanitize(input = {}, base = DEFAULTS) {
  const o = { ...base };
  const pick = (k, ok) => { if (k in input && ok(input[k])) o[k] = input[k]; };
  for (const { key, options } of appearanceRows) {
    if (key) pick(key, v => options ? options.some(([id]) => id === v) : typeof v === "boolean");
  }
  pick("appearance", (v) => ["auto", "light", "dark"].includes(v));
  pick("language", (v) => ["auto", "en", "de", "uk", "ru"].includes(v));
  pick("codeTheme", (v) => v in CODE_THEMES);
  if (input.defaultMode === "live") input = { ...input, defaultMode: "source" };
  pick("defaultMode", (v) => ["source", "split", "preview"].includes(v));
  pick("theme", (v) => typeof v === "string" && Object.hasOwn(THEMES, v));
  for (const t of ["ui", "editor", "code", "preview", "previewHead"]) {
    pick(t + "Font", (v) => v in FAMILIES || v === "custom");
    if (typeof input[t + "Custom"] === "string") o[t + "Custom"] = input[t + "Custom"].replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 48).trim();
  }
  for (const k of ["editorWeight", "codeWeight", "previewWeight"]) pick(k, (v) => WEIGHTS.some(([w]) => w === v));
  pick("ligatures", (v) => typeof v === "boolean");
  if (Number.isFinite(input.glass)) o.glass = Math.round(clamp(input.glass, RANGE.glass));
  if (Number.isFinite(input.previewSize)) o.previewSize = Math.round(clamp(input.previewSize, RANGE.previewSize));
  if (Number.isFinite(input.previewLineHeight)) o.previewLineHeight = Math.round(clamp(input.previewLineHeight, RANGE.previewLineHeight) * 20) / 20;
  pick("lineNumbers", (v) => ["off", "absolute", "relative"].includes(v));
  pick("inlineImages", (v) => typeof v === "boolean");
  pick("wordWrap", (v) => typeof v === "boolean");
  pick("vimNavigation", (v) => typeof v === "boolean");
  pick("vim", (v) => typeof v === "boolean");
  pick("vimStatus", (v) => typeof v === "boolean");
  pick("vimLeap", (v) => typeof v === "boolean");
  pick("vimrc", (v) => typeof v === "string" && v.length <= 20000);
  // Without a hardware keyboard there is no Esc key, and a synced desktop setting must not trap the editor.
  if (!vimAvailable()) { o.vim = false; o.vimNavigation = false; }
  pick("cursorMotion", (v) => ["calm", "elastic", "trail", "off"].includes(v));
  pick("cursorSpeed", (v) => ["slow", "normal", "fast"].includes(v));
  for (const k of ["modeColors", "landingFlash", "glidingText"]) pick(k, (v) => typeof v === "boolean");
  pick("activeLine", (v) => typeof v === "boolean");
  pick("spellcheck", (v) => typeof v === "boolean");
  // Segmented controls pass dataset strings, so coerce numeric tab sizes before checking.
  if (typeof input.tabSize === "number" || typeof input.tabSize === "string") {
    const ts = Number(input.tabSize);
    if ([2, 4, 8].includes(ts)) o.tabSize = ts;
  }
  pick("indentWithTabs", (v) => typeof v === "boolean");
  pick("autoPair", (v) => typeof v === "boolean");
  pick("continueLists", (v) => typeof v === "boolean");
  pick("pasteUrlAsLink", (v) => typeof v === "boolean");
  pick("cursorStyle", (v) => ["block", "line", "underline"].includes(v));
  pick("cursorBlink", (v) => ["smooth", "classic", "off"].includes(v));
  pick("scrollPastEnd", (v) => typeof v === "boolean");
  pick("stickyHeading", (v) => typeof v === "boolean");
  pick("editorWidth", (v) => ["full", "readable"].includes(v));
  if (Number.isFinite(input.previewWidth)) o.previewWidth = Math.round(clamp(input.previewWidth, RANGE.previewWidth) / 20) * 20;
  pick("previewCodeNumbers", (v) => typeof v === "boolean");
  pick("previewProgress", (v) => typeof v === "boolean");
  for (const k of ["calendarDaily", "calendarCreated", "calendarWeekNumbers"]) pick(k, (v) => typeof v === "boolean");
  pick("startView", (v) => ["tabs", "home"].includes(v));
  for (const k of ["homeOrder", "homeHidden"]) pick(k, (v) => Array.isArray(v) && v.length <= 16 && v.every((x) => typeof x === "string"));
  if (typeof input.calendarNote === "string") o.calendarNote = input.calendarNote.replace(/[\r\n/\\]+/g, " ").slice(0, 120);
  pick("transparency", (v) => typeof v === "boolean");
  pick("animations", (v) => typeof v === "boolean");
  pick("blockHandle", (v) => typeof v === "boolean");
  pick("agentWrite", (v) => typeof v === "boolean");
  pick("agentSpeed", (v) => ["calm", "normal", "instant"].includes(v));
  pick("seasonSnow", (v) => typeof v === "boolean");
  pick("seasonLights", (v) => typeof v === "boolean");
  if (Number.isFinite(input.seasonSnowIntensity)) o.seasonSnowIntensity = Math.round(clamp(input.seasonSnowIntensity, RANGE.seasonSnowIntensity) / 10) * 10;
  if (Number.isFinite(input.fontSize)) o.fontSize = Math.round(clamp(input.fontSize, RANGE.fontSize));
  if (Number.isFinite(input.lineHeight)) o.lineHeight = Math.round(clamp(input.lineHeight, RANGE.lineHeight) * 20) / 20;
  return o;
}

/** Settings saved by earlier versions: one editor font + one mono font + preset preview fonts. */
function migrate(i) {
  const o = { ...i };
  if ("fontFamily" in o && !("editorFont" in o)) {
    o.editorFont = { mono: o.monoFont || "geistmono", sans: "geist", serif: "newsreader", system: "system" }[o.fontFamily] || "geistmono";
    o.codeFont = o.monoFont || "geistmono";
    if (o.customMono) { o.codeFont = "custom"; o.codeCustom = o.customMono; }
  }
  const pv = { mixed: ["geist", "newsreader"], sans: ["geist", "geist"], serif: ["newsreader", "newsreader"], system: ["system", "system"], mono: ["geistmono", "geistmono"] }[o.previewFont];
  if (pv) [o.previewFont, o.previewHeadFont] = pv;
  // "Smooth cursor" was a switch: on is today's Calm, off stays off.
  if ("smoothCursor" in o && !("cursorMotion" in o)) o.cursorMotion = o.smoothCursor === false ? "off" : "calm";
  return o;
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    if (raw.__v !== 2) delete raw.lineNumbers;   // v2: line numbers are on by default
    return sanitize(migrate(raw));
  } catch { return { ...DEFAULTS }; }
}

let state = load();
const subs = new Set();

export const get = () => state;

/** Merge a patch, persist, notify. Subscribers get (state, patch). */
export function set(patch) {
  const next = sanitize(patch, state);
  const changed = {};
  for (const k of Object.keys(next)) if (next[k] !== state[k]) changed[k] = next[k];
  if (!Object.keys(changed).length) return;
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify({ ...state, __v: 2 })); } catch { /* storage full or blocked: keep in memory */ }
  for (const f of subs) f(state, changed);
}

export function reset() { set({ ...DEFAULTS }); }

export function subscribe(f) { subs.add(f); return () => subs.delete(f); }

/** Push values the CSS needs into custom properties on <html>. */
export function applyCss(s = state, root = document.documentElement) {
  const set = (k, v) => root.style.setProperty(k, v);
  set("--font-ui", fontCss(s, "ui"));
  set("--font-mono", fontCss(s, "code"));
  set("--code-weight", String(s.codeWeight));
  set("--editor-font", fontCss(s, "editor"));
  set("--editor-weight", String(s.editorWeight));
  set("--editor-size", s.fontSize + "px");
  set("--editor-lh", String(s.lineHeight));
  set("--preview-font", fontCss(s, "preview"));
  set("--preview-head-font", fontCss(s, "previewHead"));
  set("--preview-weight", String(s.previewWeight));
  set("--preview-size", s.previewSize + "px");
  set("--preview-lh", String(s.previewLineHeight));
  set("--ligatures", s.ligatures ? "normal" : "none");
  set("--liga-feat", s.ligatures ? '"calt" 1, "liga" 1' : '"calt" 0, "liga" 0');
  root.dataset.codeTheme = s.codeTheme;
  root.dataset.cursor = s.cursorStyle;
  root.dataset.cursorBlink = s.cursorBlink;
  // Keep data-smooth="on" driving the smooth caret CSS, gated by cursorBlink === "smooth".
  root.dataset.smooth = s.cursorMotion !== "off" && s.cursorBlink === "smooth" ? "on" : "off";
  set("--cursor-ms", Math.round(95 * ({ slow: 1.6, fast: 0.65 }[s.cursorSpeed] || 1)) + "ms");
  root.dataset.modeColors = s.modeColors ? "on" : "off";
  root.dataset.scrollPastEnd = s.scrollPastEnd ? "on" : "off";
  root.dataset.editorWidth = s.editorWidth;
  set("--editor-max", s.editorWidth === "readable" ? "760px" : "none");
  set("--preview-max", s.previewWidth + "px");
  root.dataset.previewCodeNumbers = s.previewCodeNumbers ? "on" : "off";
  root.dataset.glass = s.transparency ? "on" : "off";
  // layered glass like Inkdrop: sidebar most see-through, list in between, editor mostly solid
  set("--a-paper", Math.round(100 - s.glass * 0.3) + "%");
  set("--a-list", Math.round(100 - s.glass * 0.85) + "%");
  set("--a-sidebar", Math.max(14, 85 - s.glass) + "%");
  set("--a-pop", Math.round(100 - s.glass * 0.5) + "%");
  root.dataset.smoothScroll = s.smoothScroll ? "on" : "off";
  root.dataset.motion = s.animations ? "on" : "off";
}
