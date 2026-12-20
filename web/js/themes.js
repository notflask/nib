import { N } from "./i18n.js";
// Colour themes. "default" is the paper/vermilion palette in tokens.css (light + dark).
// Named variants carry their own appearance. Shu follows the appearance preference.
// applyTheme() writes the result as custom properties on <html>, so the same tokens
// drive the whole app and the previews in Settings.

const P = {
  vague:    { label: "Vague",          bg: "#141415", bg2: "#18181a", raised: "#1f1f24", fg: "#cdcdcd", accent: "#7e98e8", red: "#d8647e", orange: "#e8b589", yellow: "#f3be7c", green: "#7fa563", aqua: "#9bb4bc", blue: "#6e94b2", purple: "#bb9dbd", pink: "#c48282", gray: "#606079" },
  gruvbox:  { label: "Gruvbox",        bg: "#282828", bg2: "#2c2b29", raised: "#3c3836", fg: "#ebdbb2", accent: "#fe8019", red: "#fb4934", orange: "#fe8019", yellow: "#fabd2f", green: "#b8bb26", aqua: "#8ec07c", blue: "#83a598", purple: "#d3869b", pink: "#d3869b", gray: "#928374" },
  osaka:    { label: "Solarized Osaka", bg: "#001419", bg2: "#00181f", raised: "#06262e", fg: "#a6b9bd", accent: "#2aa5b8", red: "#e0524f", orange: "#d9803d", yellow: "#c9a227", green: "#8aa628", aqua: "#2aa198", blue: "#3d95d4", purple: "#9d7fd9", pink: "#d9578f", gray: "#566f75" },
  kanagawa: { label: "Kanagawa",       bg: "#1f1f28", bg2: "#232330", raised: "#2a2a37", fg: "#dcd7ba", accent: "#7e9cd8", red: "#e46876", orange: "#ffa066", yellow: "#e6c384", green: "#98bb6c", aqua: "#7aa89f", blue: "#7e9cd8", purple: "#957fb8", pink: "#d27e99", gray: "#727169" },
  mono:     { label: "Monochrome",     bg: "#0f0f0f", bg2: "#141414", raised: "#1e1e1e", fg: "#ececec", accent: "#f2f2f2", red: "#d8d8d8", orange: "#c4c4c4", yellow: "#e2e2e2", green: "#b4b4b4", aqua: "#a0a0a0", blue: "#cfcfcf", purple: "#9a9a9a", pink: "#bdbdbd", gray: "#6b6b6b", onAccent: "#0f0f0f" },
};

// Surface, sidebar, popover, ink, accent, then semantic and syntax hues.
const keys = "bg bg2 raised fg accent red orange yellow green aqua blue purple pink gray".split(" ");
function palette(label, base, colors) {
  const values = colors.split(" ");
  return { label, base, ...Object.fromEntries(keys.map((k, i) => [k, "#" + values[i]])) };
}
const light = (name, colors) => palette(name, "light", colors);
const dark = (name, colors) => palette(name, "dark", colors);
Object.assign(P, {
  tokyoDay: light("Tokyo Night Day", "e1e2e7 d0d5e3 e9e9ed 3760bf 2e7de9 f52a65 b15c00 8c6c3e 587539 007197 2e7de9 9854f1 d20065 848cb5"),
  tokyoStorm: dark("Tokyo Night Storm", "24283b 1f2335 292e42 c0caf5 7aa2f7 f7768e ff9e64 e0af68 9ece6a 7dcfff 7aa2f7 bb9af7 ff007c 565f89"),
  tokyoNight: dark("Tokyo Night", "1a1b26 16161e 24283b c0caf5 7aa2f7 f7768e ff9e64 e0af68 9ece6a 7dcfff 7aa2f7 bb9af7 ff007c 565f89"),
  monokaiLight: light("Monokai Pro Light", "faf4f2 f2eae7 ffffff 29242a e14775 e14775 e16032 cc7a0a 269d69 1c8ca8 1c8ca8 7058be e14775 a59fa0"),
  monokai: dark("Monokai", "272822 1e1f1c 3e3d32 f8f8f2 f92672 f92672 fd971f e6db74 a6e22e 66d9ef 66d9ef ae81ff f92672 75715e"),
  lightOwl: light("Light Owl", "fbfbfb f6f6f6 ffffff 403f53 288ed7 de3d3b c96765 e0af02 08916a 2aa298 288ed7 994cc3 d6438a 90a7b2"),
  nightOwl: dark("Night Owl", "011627 01111d 0b2942 d6deeb 82aaff ef5350 f78c6c ffcb8b addb67 7fdbca 82aaff c792ea ff5874 637777"),
  latte: light("Catppuccin Latte", "eff1f5 e6e9ef dce0e8 4c4f69 8839ef d20f39 fe640b df8e1d 40a02b 179299 1e66f5 8839ef ea76cb 7c7f93"),
  mocha: dark("Catppuccin Mocha", "1e1e2e 181825 313244 cdd6f4 cba6f7 f38ba8 fab387 f9e2af a6e3a1 94e2d5 89b4fa cba6f7 f5c2e7 6c7086"),
  dawn: light("Rosé Pine Dawn", "faf4ed fffaf3 f2e9e1 575279 b4637a b4637a d7827e ea9d34 56949f 56949f 286983 907aa9 d7827e 9893a5"),
  rosePine: dark("Rosé Pine Main", "191724 1f1d2e 26233a e0def4 c4a7e7 eb6f92 ebbcba f6c177 9ccfd8 9ccfd8 31748f c4a7e7 ebbcba 6e6a86"),
  nordLight: light("Nord Light", "eceff4 e5e9f0 d8dee9 2e3440 5e81ac bf616a d08770 ebcb8b a3be8c 8fbcbb 5e81ac b48ead bf616a 4c566a"),
  nord: dark("Nord", "2e3440 3b4252 434c5e eceff4 88c0d0 bf616a d08770 ebcb8b a3be8c 8fbcbb 81a1c1 b48ead bf616a 4c566a"),
  oneLight: light("One Light", "fafafa f0f0f1 ffffff 383a42 4078f2 e45649 986801 c18401 50a14f 0184bc 4078f2 a626a4 ca1243 a0a1a7"),
  oneDark: dark("One Dark", "282c34 21252b 2c313c abb2bf 61afef e06c75 d19a66 e5c07b 98c379 56b6c2 61afef c678dd be5046 5c6370"),
});

export const THEMES = { default: { label: "Shu" }, ...Object.fromEntries(Object.entries(P).map(([k, v]) => [k, { label: v.label, base: v.base || "dark" }])) };

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => { const x = hex(a), y = hex(b); return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join(""); };

export const fields = {
  bg: N("Paper"), bg2: N("Sidebar & list"), raised: N("Popover"), fg: N("Text"), accent: N("Accent"), selection: N("Selection"),
  blue: N("Blue tag"), green: N("Green tag"), yellow: N("Amber tag"), purple: N("Violet tag"), pink: N("Rose tag"),
  active: N("Active"), hold: N("On hold"), done: N("Completed"), dropped: N("Dropped"),
};
export function newTheme(base) {
  const p = base === "light" ? P.latte : P.mocha;
  const adjust = readable(p);
  const seed = { ...p, selection: p.accent, active: p.blue, hold: p.yellow, done: p.green, dropped: p.red };
  for (const k of keys.slice(3)) seed[k] = adjust(seed[k]);
  return { name: "New theme", base, ...Object.fromEntries(Object.keys(fields).map(k => [k, seed[k]])) };
}
export function validateTheme(t) {
  if (!t || typeof t.name !== "string" || !t.name.trim() || t.name.length > 48 ||
      !["light", "dark"].includes(t.base) || Object.keys(t).length !== Object.keys(fields).length + 2)
    throw Error("Use a name of 1–48 characters, a light or dark base and all colour fields.");
  for (const k of Object.keys(fields)) {
    if (typeof t[k] !== "string" || !/^#[a-f0-9]{6}$/i.test(t[k])) throw Error("Expected #rrggbb for " + k);
  }
  return { ...t, name: t.name.trim() };
}
export const importTheme = json => validateTheme(JSON.parse(json));
const storageKey = "themes.custom.v1";
export const custom = Object.create(null);
function register(id, t) {
  custom[id] = t;
  THEMES[id] = { label: t.name, base: t.base };
}
try {
  for (const [id, t] of Object.entries(JSON.parse(localStorage.getItem(storageKey) || "{}"))) {
    if (/^custom-[a-f0-9-]{36}$/.test(id)) {
      try { register(id, validateTheme(t)); } catch { /* skip only the damaged entry */ }
    }
  }
} catch { /* unavailable or malformed storage */ }

export function saveTheme(t, id = "custom-" + crypto.randomUUID()) {
  const data = validateTheme(t);
  localStorage.setItem(storageKey, JSON.stringify({ ...custom, [id]: data }));
  register(id, data);
  return id;
}
export function deleteTheme(id) {
  const next = { ...custom };
  delete next[id];
  localStorage.setItem(storageKey, JSON.stringify(next));
  delete custom[id];
  delete THEMES[id];
}

function luminance(c) {
  const [r, g, b] = hex(c).map(n => n / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
function contrast(a, b) {
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
// Keep palette hues, moving text toward black or white only as far as necessary.
function readable(p) {
  const backgrounds = [p.bg, p.bg2, p.raised].map(luminance);
  const target = p.base === "light" ? "#000000" : "#ffffff";
  return color => {
    for (let i = 0; i < 50; i++) {
      const c = i ? mix(color, target, i / 50) : color;
      const l = luminance(c);
      if (backgrounds.every(b => contrast(l, b) >= 4.5)) return c;
    }
    return target;
  };
}

const builtInVars = new Map();

/** Custom properties for a theme, or null for the default palette. */
export function themeVars(id, draft = custom[id]) {
  if (!draft && builtInVars.has(id)) return builtInVars.get(id);
  const source = draft ? { ...draft, red: draft.dropped, orange: draft.hold, aqua: draft.done, gray: draft.fg } : Object.hasOwn(P, id) ? P[id] : null;
  if (!source) return null;
  const p = { ...source };
  const adjust = p.base && !draft ? readable(p) : c => c;
  const light = p.base === "light";
  const line = light ? "#000000" : "#FFFFFF";
  for (const k of keys.slice(3)) p[k] = adjust(p[k]);
  const onAccent = luminance(p.accent) > .179 ? "#000000" : "#ffffff";
  const soft = adjust(mix(p.fg, p.bg, 0.3)), faint = adjust(mix(p.fg, p.bg, 0.52)), ghost = adjust(mix(p.fg, p.bg, 0.7));
  const vars = {
    "--paper-c": p.bg, "--list-c": p.bg2, "--sidebar-c": p.bg2, "--raised": p.raised, "--sunken": light ? "#0000000a" : "#00000030",
    "--ink": p.fg, "--ink-soft": soft, "--ink-faint": faint, "--ink-ghost": ghost, "--ink-on-accent": p.base ? onAccent : p.onAccent || p.bg,
    "--hairline": line + "14", "--hairline-strong": line + "26", "--hover": line + "0D", "--pressed": line + "18", "--selected": p.selection ? p.selection + "33" : line + "14",
    "--accent": p.accent, "--accent-hover": mix(p.accent, onAccent === "#ffffff" ? "#000000" : "#ffffff", 0.18), "--accent-soft": p.accent + "26", "--accent-line": p.accent + "66", "--focus-ring": p.accent + "99",
    "--status-1": p.active || p.blue, "--status-2": p.hold || p.yellow, "--status-3": p.done || p.green, "--status-4": p.dropped || p.red,
    "--tag-0": p.blue, "--tag-1": p.green, "--tag-2": p.yellow, "--tag-3": p.purple, "--tag-4": p.pink,
    "--syntax-marker": ghost, "--syntax-heading": p.yellow, "--syntax-strong": p.orange, "--syntax-code": p.orange,
    "--code-keyword": p.red, "--code-string": p.green, "--code-number": p.purple, "--code-comment": p.gray,
    "--code-fn": p.blue, "--code-type": p.yellow, "--code-prop": p.aqua, "--code-op": faint,
    "--shadow-key": light ? "#00000026" : "#00000099", "--shadow-ambient": light ? "#00000018" : "#00000066", "--scrim": light ? "#00000018" : "#00000066",
  };
  if (draft) vars["--selection"] = p.selection + "33";
  else builtInVars.set(id, Object.freeze(vars));
  return vars;
}

const applied = new WeakMap();
export function applyTheme(id, root = document.documentElement, draft) {
  for (const k of applied.get(root) || []) root.style.removeProperty(k);
  applied.delete(root);
  root.dataset.palette = id;
  const v = themeVars(id, draft);
  if (!v) return false;
  applied.set(root, Object.keys(v));
  for (const [k, val] of Object.entries(v)) root.style.setProperty(k, val);
  return true;
}
