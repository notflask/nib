// Pure parts of the start page: which sections show in which order, and the greeting. Tested by scripts/home-test.mjs.
export const SECTIONS = ["today", "upcoming", "recent", "pinned"];

/** Stored order and hidden list -> every known section once, in order. Unknown names are ignored, new ones go last. */
export function sections(order = [], hidden = []) {
  const known = [...new Set((Array.isArray(order) ? order : []).filter((id) => SECTIONS.includes(id)))];
  const all = [...known, ...SECTIONS.filter((id) => !known.includes(id))];
  return all.map((id) => ({ id, on: !(Array.isArray(hidden) && hidden.includes(id)) }));
}
export function moved(order, id, delta) {
  const all = sections(order).map((s) => s.id), at = all.indexOf(id), to = at + delta;
  if (at >= 0 && to >= 0 && to < all.length) [all[at], all[to]] = [all[to], all[at]];
  return all;
}
export const greetingKey = (hour) => (hour < 5 ? "night" : hour < 11 ? "morning" : hour < 18 ? "day" : hour < 23 ? "evening" : "night");
