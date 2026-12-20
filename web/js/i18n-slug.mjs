/** Stable key for a literal English string: "ui." + lowercase words, long strings get a hash suffix. */
export function slug(text) {
  const words = String(text).toLowerCase().replace(/\{[^}]*\}/g, " ").normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  const short = words.slice(0, 40).replace(/_+$/, "");
  return "ui." + (short || "str") + "_" + h.toString(36);
}
