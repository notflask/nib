// Colour themes. "default" is the paper/vermilion palette in tokens.css (light + dark).
// Every other theme is a dark palette: a handful of base colours, the rest derived.
// applyTheme() writes the result as custom properties on <html>, so the same tokens
// drive the whole app and the previews in Settings.

const P = {
  vague:    { label: "Vague",          bg: "#141415", bg2: "#18181a", raised: "#1f1f24", fg: "#cdcdcd", accent: "#7e98e8", red: "#d8647e", orange: "#e8b589", yellow: "#f3be7c", green: "#7fa563", aqua: "#9bb4bc", blue: "#6e94b2", purple: "#bb9dbd", pink: "#c48282", gray: "#606079" },
  gruvbox:  { label: "Gruvbox",        bg: "#282828", bg2: "#2c2b29", raised: "#3c3836", fg: "#ebdbb2", accent: "#fe8019", red: "#fb4934", orange: "#fe8019", yellow: "#fabd2f", green: "#b8bb26", aqua: "#8ec07c", blue: "#83a598", purple: "#d3869b", pink: "#d3869b", gray: "#928374" },
  osaka:    { label: "Solarized Osaka", bg: "#001419", bg2: "#00181f", raised: "#06262e", fg: "#a6b9bd", accent: "#2aa5b8", red: "#e0524f", orange: "#d9803d", yellow: "#c9a227", green: "#8aa628", aqua: "#2aa198", blue: "#3d95d4", purple: "#9d7fd9", pink: "#d9578f", gray: "#566f75" },
  kanagawa: { label: "Kanagawa",       bg: "#1f1f28", bg2: "#232330", raised: "#2a2a37", fg: "#dcd7ba", accent: "#7e9cd8", red: "#e46876", orange: "#ffa066", yellow: "#e6c384", green: "#98bb6c", aqua: "#7aa89f", blue: "#7e9cd8", purple: "#957fb8", pink: "#d27e99", gray: "#727169" },
  mono:     { label: "Monochrome",     bg: "#0f0f0f", bg2: "#141414", raised: "#1e1e1e", fg: "#ececec", accent: "#f2f2f2", red: "#d8d8d8", orange: "#c4c4c4", yellow: "#e2e2e2", green: "#b4b4b4", aqua: "#a0a0a0", blue: "#cfcfcf", purple: "#9a9a9a", pink: "#bdbdbd", gray: "#6b6b6b", onAccent: "#0f0f0f" },
};

export const THEMES = { default: { label: "Shu" }, ...Object.fromEntries(Object.entries(P).map(([k, v]) => [k, { label: v.label }])) };

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => { const x = hex(a), y = hex(b); return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join(""); };

/** Custom properties for a theme, or null for the default palette. */
export function themeVars(id) {
  const p = P[id];
  if (!p) return null;
  const soft = mix(p.fg, p.bg, 0.3), faint = mix(p.fg, p.bg, 0.52), ghost = mix(p.fg, p.bg, 0.7);
  return {
    "--paper-c": p.bg, "--list-c": p.bg2, "--sidebar-c": p.bg2, "--raised": p.raised, "--sunken": "#00000030",
    "--ink": p.fg, "--ink-soft": soft, "--ink-faint": faint, "--ink-ghost": ghost, "--ink-on-accent": p.onAccent || p.bg,
    "--hairline": "#FFFFFF14", "--hairline-strong": "#FFFFFF26", "--hover": "#FFFFFF0D", "--pressed": "#FFFFFF18", "--selected": "#FFFFFF14",
    "--accent": p.accent, "--accent-hover": mix(p.accent, "#ffffff", 0.18), "--accent-soft": p.accent + "26", "--accent-line": p.accent + "66", "--focus-ring": p.accent + "99",
    "--status-1": p.blue, "--status-2": p.yellow, "--status-3": p.green, "--status-4": p.red,
    "--tag-0": p.blue, "--tag-1": p.green, "--tag-2": p.yellow, "--tag-3": p.purple, "--tag-4": p.pink,
    "--syntax-marker": ghost, "--syntax-heading": p.yellow, "--syntax-strong": p.orange, "--syntax-code": p.orange,
    "--code-keyword": p.red, "--code-string": p.green, "--code-number": p.purple, "--code-comment": p.gray,
    "--code-fn": p.blue, "--code-type": p.yellow, "--code-prop": p.aqua, "--code-op": faint,
    "--shadow-key": "#00000099", "--shadow-ambient": "#00000066", "--scrim": "#00000066",
  };
}

const applied = new Set();
export function applyTheme(id, root = document.documentElement) {
  for (const k of applied) root.style.removeProperty(k);
  applied.clear();
  root.dataset.palette = id;
  const v = themeVars(id);
  if (!v) return false;
  for (const [k, val] of Object.entries(v)) { root.style.setProperty(k, val); applied.add(k); }
  return true;
}
