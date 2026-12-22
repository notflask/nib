// Dictation, the pure part: how recognised phrases are joined to the text, and what to make of an error.
// Tested by scripts/dictation-test.mjs.
export const LANGUAGES = ["en-US", "en-GB", "de-DE", "uk-UA", "ru-RU", "fr-FR", "es-ES", "it-IT", "pt-BR", "pl-PL", "tr-TR", "zh-CN", "ja-JP"];

/** The listed language closest to what the system or the app speaks. */
export function preferredLanguage(wanted) {
  for (const tag of wanted) {
    const [base, region] = String(tag || "").split("-");
    const hit = LANGUAGES.find((l) => region && l.toLowerCase() === `${base}-${region}`.toLowerCase()) || LANGUAGES.find((l) => l.startsWith(base.toLowerCase() + "-"));
    if (hit) return hit;
  }
  return LANGUAGES[0];
}

/** A phrase as it goes in at the caret, given the characters around it. */
export function joined(before, phrase, after, lang) {
  let text = phrase.trim();
  if (!text || /^(zh|ja)/.test(lang)) return text;
  if (before && !/[\s([{"'„«“-]$/.test(before) && !/^[.,;:!?…%)\]}»”]/.test(text)) text = " " + text;
  if (/^[^\s.,;:!?…)\]}]/.test(after)) text += " ";
  return text;
}

/** "ignore" (listening goes on), "blocked", "nomic", "offline" or "unavailable". */
export function errorKind(code) {
  if (code === "no-speech" || code === "aborted") return "ignore";
  if (code === "not-allowed") return "blocked";
  if (code === "audio-capture") return "nomic";
  if (code === "network") return "offline";
  return "unavailable";   // service-not-allowed, language-not-supported, anything new
}

export function systemName(platform, touch) {
  if (/iPhone|iPad|iPod/.test(platform) || (/Mac/.test(platform) && touch > 1)) return "ios";
  if (/Mac/.test(platform)) return "mac";
  return /Win/.test(platform) ? "windows" : "elsewhere";
}
