// One icon language: 24-unit grid, round caps and joins, optical weight 1.5.
// Every glyph is an authored SVG path; colour comes from `currentColor`.
const P = {
  graph: "M7 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M17.5 11a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M10 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M9.4 7l5.7 1.2 M7.6 9l1.7 6.1 M15.7 10.3L11.6 15.7",
  chart: "M3 3v18h18 M5 16l5-7 4 4 6-9",
  notes: "M7 3.5h7l4.5 4.5v11A1.5 1.5 0 0 1 17 20.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z M14 3.5V8h4.5 M8.8 12.5h6.4 M8.8 16h4.2",
  notebook: "M5.5 5A1.5 1.5 0 0 1 7 3.5h11.5v17H7A1.5 1.5 0 0 1 5.5 19z M5.5 19A1.5 1.5 0 0 1 7 17.5h11.5 M9.5 8h5",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z M15.5 15.5L20 20",
  compose: "M11.5 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5V12.5 M17.2 4.3l2.5 2.5-8 8-3.2.7.7-3.2z",
  plus: "M12 5v14 M5 12h14",
  globe: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M3.5 12h17 M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z",
  sidebar: "M5 5.5h14A1.5 1.5 0 0 1 20.5 7v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17V7A1.5 1.5 0 0 1 5 5.5z M9.5 5.5v13",
  edit: "M15.5 5l3.5 3.5L8.5 19H5v-3.5z M13.5 7l3.5 3.5",
  focusIn: "M5 19l5.5-5.5 M10.5 17.5v-4h-4 M19 5l-5.5 5.5 M13.5 6.5v4h4",
  focusOut: "M13.5 10.5L19 5 M14.5 5H19v4.5 M10.5 13.5L5 19 M9.5 19H5v-4.5",
  hash: "M9.5 4.5l-2 15 M16.5 4.5l-2 15 M4.5 9h15.5 M4 15h15.5",
  more: "M12 5.5h.01 M12 12h.01 M12 18.5h.01",
  type: "M5 7V5.5h14V7 M12 5.5V19 M9 19h6",
  infoMark: "M12 11v5.5 M12 7.5h.01",
  info: "M12 21a9 9 0 100-18 9 9 0 000 18z M12 11v5.5 M12 7.5h.01",
  keyboard: "M3.5 7.5a2 2 0 012-2h13a2 2 0 012 2v9a2 2 0 01-2 2h-13a2 2 0 01-2-2z M7 10h.01 M10.5 10h.01 M14 10h.01 M17 10h.01 M8 14h8",
  palette: "M12 3.5a8.5 8.5 0 100 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1-1.5-1-2.6 0-.9.7-1.6 1.7-1.6h2A3.5 3.5 0 0020.5 11 8.5 8.5 0 0012 3.5z M7.5 11h.01 M10 7.5h.01 M14.5 7.5h.01",
  split: "M4.5 6.5a1.5 1.5 0 011.5-1.5h12a1.5 1.5 0 011.5 1.5v11a1.5 1.5 0 01-1.5 1.5H6a1.5 1.5 0 01-1.5-1.5z M12 5v14",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z M12 14.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
  code: "M8.5 7.5L4 12l4.5 4.5 M15.5 7.5L20 12l-4.5 4.5 M13.5 5.5l-3 13",
  arrowLeft: "M19 12H5.5 M11 6.5L5.5 12l5.5 5.5",
  arrowRight: "M5 12h13.5 M13 6.5l5.5 5.5-5.5 5.5",
  pin: "M9 4.5h6l-1 5.2 3 3.3H7l3-3.3z M12 13v7",
  tasks: "M8.5 4.5h7A1.5 1.5 0 0 1 17 6v1.5H7V6a1.5 1.5 0 0 1 1.5-1.5z M7 6H6A1.5 1.5 0 0 0 4.5 7.5v11A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-11A1.5 1.5 0 0 0 18 6h-1 M9 13.5l2.2 2.2 3.8-4",
  window: "M5 5.5h14A1.5 1.5 0 0 1 20.5 7v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17V7A1.5 1.5 0 0 1 5 5.5z M3.5 9.5h17",
  drop: "M12 4.5c3 3.6 5 6.2 5 9a5 5 0 0 1-10 0c0-2.8 2-5.4 5-9z",
  sparkle: "M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z M18 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z",
  contrast: "M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M12 4.5v15",
  ruler: "M8 5.5h8 M8 18.5h8 M12 5.5v13 M9.5 8L12 5.5 14.5 8 M9.5 16l2.5 2.5 2.5-2.5",
  outline: "M4 5h16 M4 10h2 M10 10h10 M4 15h2 M10 15h10 M4 20h16",
  listNum: "M10 7h9 M10 12h9 M10 17h9 M5.5 6.5L7 6v3 M5.2 14.5c.2-1 1.8-1 1.8 0 0 .8-1.8 1.5-1.8 2.5H7",
  caret: "M12 4v16 M9 4h6 M9 20h6",
  activeLine: "M5 7.5h14 M5 16.5h14 M4 10.5h16v3H4z",
  wrap: "M4.5 7h15 M4.5 12h12a2.5 2.5 0 0 1 0 5H13 M15 14.5l-2.5 2.5 2.5 2.5 M4.5 17h4",
  spell: "M5 17l4-10 4 10 M6.5 13h5 M14.5 15.5l2.2 2.2 4-4.7",
  width: "M4.5 6v12 M19.5 6v12 M8 12h8 M10.5 9.5L8 12l2.5 2.5 M13.5 9.5L16 12l-2.5 2.5",
  scrollEnd: "M12 4.5v12 M7.5 12l4.5 4.5 4.5-4.5 M5 20h14",
  tabKey: "M4.5 12h13 M13.5 8l4 4-4 4 M19.5 6v12",
  indent: "M4.5 6.5h15 M11 11h8.5 M11 15.5h8.5 M4.5 20h15 M4.5 10l3 2.5-3 2.5",
  braces: "M9 5.5c-2 0-3 1-3 3v1.5c0 1.5-.8 2-2 2 1.2 0 2 .5 2 2v1.5c0 2 1 3 3 3 M15 5.5c2 0 3 1 3 3v1.5c0 1.5.8 2 2 2-1.2 0-2 .5-2 2v1.5c0 2-1 3-3 3",
  bullets: "M9 7h10 M9 12h10 M9 17h6 M5.2 7h.1 M5.2 12h.1 M5.2 17h.1",
  cloud: "M7.5 18.5a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17.4 9.6a4.45 4.45 0 0 1-.4 8.9z",
  clock: "M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M12 8v4.2l2.8 1.8",
  check: "M5.5 12.5l4.2 4.2 8.8-9.4",
  copy: "M9.5 8.5h8A1.5 1.5 0 0 1 19 10v8a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 8 18v-8a1.5 1.5 0 0 1 1.5-1.5z M5 15.5V6a1.5 1.5 0 0 1 1.5-1.5H15",
  lock: "M7 10.5h10a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 18v-6A1.5 1.5 0 0 1 7 10.5z M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5",
  folder: "M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z",
  trash: "M4.5 7h15 M9.5 7V4.8h5V7 M6.8 7l.8 12.2h8.8L17.2 7 M10 11v5 M14 11v5",
  link: "M10.2 13.8a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1 1 M13.8 10.2a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1-1",
  moon: "M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 3.5v2 M12 18.5v2 M3.5 12h2 M18.5 12h2 M6 6l1.4 1.4 M16.6 16.6L18 18 M6 18l1.4-1.4 M16.6 7.4L18 6",
  close: "M6.5 6.5l11 11 M17.5 6.5l-11 11",
  template: "M5.5 3.5h13a1 1 0 011 1v15a1 1 0 01-1 1h-13a1 1 0 01-1-1v-15a1 1 0 011-1z M8 8h8 M8 12h8 M8 16h4",
  board: "M5 4.5h4.5a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1v-13a1 1 0 011-1z M14.5 4.5H19a1 1 0 011 1v7a1 1 0 01-1 1h-4.5a1 1 0 01-1-1v-7a1 1 0 011-1z",
  flow: "M9 4.5h6v4H9z M4 15.5h6v4H4z M14 15.5h6v4h-6z M12 8.5v3.5 M7 15.5V12h10v3.5",
  sigma: "M17.5 5.5h-11l5.5 6.5-5.5 6.5h11",
  pen: "M4.5 19.5l1-4L16 5l3 3L8.5 18.5z M14 7l3 3",
  scribble: "M4 17c3-7 6-11 8-10s-3 9-1 10 4-5 6-5-1 5 1 5 2-1 2.5-1.5",
  marker: "M9 14.5l-1.5-1.5L15 4.5l4.5 4.5-8.5 7.5z M7.5 13l-2 4.5 5 .5.5-2 M4 21h16",
  eraser: "M8.5 19l-4-4a1.5 1.5 0 010-2l8-8a1.5 1.5 0 012 0l5 5a1.5 1.5 0 010 2l-7 7z M8 10l6.5 6.5 M8.5 19H20",
  paperRuled: "M5.5 4.5h13v15h-13z M5.5 9.5h13 M5.5 14.5h13",
  paperGrid: "M5.5 4.5h13v15h-13z M5.5 9.5h13 M5.5 14.5h13 M9.8 4.5v15 M14.2 4.5v15",
  hand: "M9 11V6a1.5 1.5 0 013 0v4 M12 10V5a1.5 1.5 0 013 0v5 M15 10V7a1.5 1.5 0 013 0v7a6 6 0 01-6 6 5 5 0 01-4-2l-3-4.5a1.4 1.4 0 012.2-1.6L9 14z",
  square: "M5.5 5.5h13v13h-13z",
  circle: "M12 4.5a7.5 7.5 0 100 15 7.5 7.5 0 000-15z",
  diamond: "M12 4l8 8-8 8-8-8z",
  minus: "M5 12h14",
  pointer: "M6 4l12 7-5.5 1.5L10 18z",
  table: "M5 4.5h14A1.5 1.5 0 0 1 20.5 6v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5z M3.5 9.5h17 M3.5 14.5h17 M9.5 9.5v10",
  filter: "M4 6.5h16 M7 12h10 M10 17.5h4",
  layers: "M12 4l8.5 4.5L12 13 3.5 8.5z M3.5 12.5L12 17l8.5-4.5 M3.5 16L12 20.5l8.5-4.5",
  sort: "M8 19V5 M4.5 8.5L8 5l3.5 3.5 M16 5v14 M12.5 15.5L16 19l3.5-3.5",
  grip: "M9 6h.01 M9 12h.01 M9 18h.01 M15 6h.01 M15 12h.01 M15 18h.01",
  eyeOff: "M4 4l16 16 M9.9 5.8A9 9 0 0 1 12 5.5c6 0 9.500 6.5 9.5 6.5a17 17 0 0 1-2.800 3.500 M6.200 7.200C3.800 9 2.5 12 2.5 12S6 18.500 12 18.500a9 9 0 0 0 3.800-.8 M10.200 10.200a2.500 2.500 0 0 0 3.600 3.600",
  arrowUp: "M12 19V5.5 M6.500 11L12 5.5l5.5 5.5",
  arrowDown: "M12 5v13.5 M6.500 13l5.5 5.5 5.5-5.5",
  calendar: "M5.5 5.5h13a1.5 1.5 0 0 1 1.5 1.5v11.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5V7a1.5 1.5 0 0 1 1.500-1.500z M4 10h16 M8.5 3.5v4 M15.5 3.5v4",
  undo: "M9 8L5 12l4 4 M5 12h9a4.5 4.5 0 010 9h-3",
  download: "M12 4.5v10 M7.5 10.5L12 15l4.5-4.5 M5 19.5h14",
  share: "M12 15.5v-11 M7.5 8.5L12 4l4.5 4.5 M6 11.5H5.5a1 1 0 00-1 1v6a1 1 0 001 1h13a1 1 0 001-1v-6a1 1 0 00-1-1H18",
  puzzle: "M10 4.5a2 2 0 114 0V6h3.5a1 1 0 011 1v3.5H19a2 2 0 110 4h-1.5V18a1 1 0 01-1 1H13v-1.5a2 2 0 10-4 0V19H6a1 1 0 01-1-1v-3.5h1.5a2 2 0 100-4H5V7a1 1 0 011-1h4z",
  bot: "M12 4v3 M6.5 7h11a2 2 0 012 2v7a2 2 0 01-2 2h-11a2 2 0 01-2-2V9a2 2 0 012-2z M9 12.5v1.2 M15 12.5v1.2 M2.5 12v3 M21.5 12v3",
  gear: "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  chevronRight: "M9.5 6l6 6-6 6",
  sliders: "M4 8h8 M16 8h4 M4 16h4 M12 16h8 M14 5.5v5 M10 13.5v5",
  chevronDown: "M6.5 9.5l5.5 5.5 5.5-5.5",
  restore: "M5 9a7.5 7.5 0 1 1-.5 6 M5 4.5V9h4.5",
  snowflake: "M12 3.5v17 M4.6 7.75l14.8 8.5 M19.4 7.75l-14.8 8.5 M9.5 5.2L12 7l2.5-1.8 M9.5 18.8L12 17l2.5 1.8 M5.5 11.2L7.7 9.5 6.8 6.8 M18.5 12.8L16.3 14.5l.9 2.7 M18.5 11.2L16.3 9.5l.9-2.7 M5.5 12.8L7.7 14.5 6.8 17.2",
  lights: "M3 7.5c4.5 3 13.5 3 18 0 M7.5 9.2v2 M12 10v2 M16.5 9.2v2 M6 13.5a1.5 1.5 0 1 0 3 0c0-1-.7-2.3-1.5-2.3S6 12.5 6 13.5z M10.5 14.3a1.5 1.5 0 1 0 3 0c0-1-.7-2.3-1.5-2.3s-1.5 1.3-1.5 2.3z M15 13.5a1.5 1.5 0 1 0 3 0c0-1-.7-2.3-1.5-2.3s-1.5 1.3-1.5 2.3z",
};

/** Inline SVG string. `size` in px. */
import { glyphPath } from "./glyphs.js";
import { N, tx } from "./i18n.js";

export function icon(name, size = 16) {
  if (name === "nib") {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11.35 3.1V11.35A1.75 1.75 0 1 0 12.65 11.35V3.1C14.45 6.05 17.4 9.55 18.65 12.45C18.98 13.2 18.85 14.02 18.32 14.74L15.62 18.55C15.35 18.92 14.95 19.15 14.48 19.15H9.52C9.05 19.15 8.65 18.92 8.38 18.55L5.68 14.74C5.15 14.02 5.02 13.2 5.35 12.45C6.6 9.55 9.55 6.05 11.35 3.1Z"/><rect x="8.4" y="20.3" width="7.2" height="1.8" rx="0.9"/></svg>`;
  }
  const w = name === "more" ? 3.4 : name === "grip" ? 2.4 : size <= 16 ? 1.4 : 1.5;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[name] ?? glyphPath(name) ?? ""}"/></svg>`;
}

/** Status mark: 1 active · 2 on hold · 3 completed · 4 dropped. Colour from --st. */
export function statusMark(s, size = 14) {
  const body = {
    1: '<circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10 8l6 4-6 4z" fill="currentColor"/>',
    2: '<circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10 9v6M14 9v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    3: '<circle cx="12" cy="12" r="9" fill="currentColor"/><path d="M7.8 12.4l2.9 2.9 5.5-6" fill="none" stroke="var(--paper)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    4: '<circle cx="12" cy="12" r="9" fill="currentColor"/><path d="M9 9l6 6M15 9l-6 6" fill="none" stroke="var(--paper)" stroke-width="2" stroke-linecap="round"/>',
  }[s] ?? "";
  return `<svg class="st" style="--st:var(--status-${s})" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

/** English status names: the stable tokens of the search syntax (status:Active). */
export const STATUS_EN = [N("No status"), N("Active"), N("On Hold"), N("Completed"), N("Dropped")];
/** Translated status names, indexable and iterable like an array. */
export const STATUS_NAMES = new Proxy(STATUS_EN, { get: (t, p, r) => (typeof p === "string" && /^\d+$/.test(p) ? tx(t[p]) : Reflect.get(t, p, r)) });
