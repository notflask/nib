// Selftests for translations: detection, fallback chain, plurals, dictionary completeness, live switching.
import { detectLanguage, dictionary, getLanguage, getPreference, registeredObjects, setLanguage, slug, t, tn, tx, txn, SUPPORTED } from "./i18n.js";
import { sanitize } from "./settings.js";

const holes = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join();
const same = (a, b) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length : typeof b === "string") && (typeof a === "string" ? holes(a) === holes(b) : true);

export async function i18nSelftest({ check, sleep, settings, $, openSettings, closeSettings, setCat }) {
  // auto-detection
  check("i18n: auto maps uk/ru/de, else English",
    detectLanguage(["uk-UA", "en"]) === "uk" && detectLanguage(["ru"]) === "ru" && detectLanguage(["de-AT"]) === "de"
    && detectLanguage(["fr-FR", "de"]) === "de" && detectLanguage(["fr", "es"]) === "en" && detectLanguage([]) === "en" && detectLanguage(["EN-us"]) === "en");

  // fallback chain, interpolation, plurals (inject test-only keys, removed again below)
  const en = await dictionary("en"), de = await dictionary("de"), ru = await dictionary("ru"), uk = await dictionary("uk");
  Object.assign(en, { "test.only_en": "Only English", "test.hi": "Hello {name}", "test.pl.one": "{n} file", "test.pl.other": "{n} files" });
  de["test.hi"] = "Hallo {name}";
  for (const d of [ru, uk]) Object.assign(d, { "test.pl.one": "{n} файл", "test.pl.few": "{n} файли", "test.pl.many": "{n} файлів", "test.pl.other": "{n} файлу" });
  await setLanguage("de");
  check("i18n: t falls back lang -> en -> key", t("test.hi", { name: "Ada" }) === "Hallo Ada" && t("test.only_en") === "Only English" && t("test.nothing") === "test.nothing" && t("test.nothing", undefined, "Fallback") === "Fallback");
  check("i18n: tx without translation returns the English text, with interpolation", tx("Totally new {x} text", { x: 1 }) === "Totally new 1 text", tx("Totally new {x} text", { x: 1 }));
  check("i18n: de plural one/other", tn("test.pl", 1) === "1 file" && tn("test.pl", 2) === "2 files");
  await setLanguage("ru");
  const ruForms = [1, 2, 4, 5, 11, 12, 21, 22, 25, 101].map((n) => tn("test.pl", n));
  check("i18n: ru plural one/few/many", ruForms.join("|") === "1 файл|2 файли|4 файли|5 файлів|11 файлів|12 файлів|21 файл|22 файли|25 файлів|101 файл", ruForms.join("|"));
  await setLanguage("uk");
  check("i18n: uk plural one/few/many/other", [1, 3, 7, 21, 1.5].map((n) => tn("test.pl", n)).join("|") === "1 файл|3 файли|7 файлів|21 файл|1.5 файлу");
  for (const k of Object.keys(en)) if (k.startsWith("test.")) delete en[k];
  for (const d of [de, ru, uk]) for (const k of Object.keys(d)) if (k.startsWith("test.")) delete d[k];
  await setLanguage("en");
  check("i18n: txn picks the plural by Intl rules", txn(1, "{n} note", "{n} notes") === "1 note" && txn(2, "{n} note", "{n} notes") === "2 notes");

  // dictionaries: complete, no extras, no empty values, same placeholders
  const codes = ["de", "uk", "ru"];
  for (const c of codes) {
    const d = await dictionary(c);
    const missing = Object.keys(en).filter((k) => !(k in d));
    const plural = (k) => /\.(few|many)$/.test(k) && `${k.replace(/\.(few|many)$/, "")}.other` in en;   // uk/ru add few/many forms
    const extra = Object.keys(d).filter((k) => !(k in en) && !plural(k));
    const lacking = c === "uk" || c === "ru" ? Object.keys(en).filter((k) => k.endsWith(".other") && !((k.replace(/\.other$/, ".few")) in d && (k.replace(/\.other$/, ".many")) in d)) : [];
    check(`i18n: ${c} has few/many plural forms where English has plurals`, !lacking.length, lacking.slice(0, 5).join(", "));
    const empty = Object.keys(d).filter((k) => (Array.isArray(d[k]) ? d[k].some((x) => !String(x).trim()) || !d[k].length : !String(d[k]).trim()));
    const broken = Object.keys(d).filter((k) => k in en && !same(en[k], d[k]));
    check(`i18n: ${c} has every en key (${Object.keys(en).length})`, !missing.length, missing.slice(0, 5).join(", "));
    check(`i18n: ${c} has no extra keys`, !extra.length, extra.slice(0, 5).join(", "));
    check(`i18n: ${c} has no empty values`, !empty.length, empty.slice(0, 5).join(", "));
    check(`i18n: ${c} keeps {placeholders} and array lengths`, !broken.length, broken.slice(0, 5).join(", "));
  }
  // the generated English file matches the strings in the source
  const stale = [];
  for (const [ns, defaults] of registeredObjects()) for (const [k, v] of Object.entries(defaults)) {
    const e = en[`${ns}.${k}`];
    if (typeof v === "string" && e !== v) stale.push(`${ns}.${k}`);
  }
  check("i18n: lang/en.js matches the source strings", !stale.length, stale.slice(0, 5).join(", "));
  check("i18n: supported languages", SUPPORTED.join() === "en,de,uk,ru");

  // live switching
  settings.set({ language: "de" });
  await sleep(400);
  const navAll = () => document.querySelector('#nav [data-nav="all"] .label')?.textContent;
  check("i18n: switching to German relabels the sidebar live", getLanguage() === "de" && navAll() === de[slug("All Notes")] && navAll() !== "All Notes", navAll());
  check("i18n: static toolbar labels follow", $("btn-settings").getAttribute("aria-label") === de[slug("Settings")]);
  openSettings(); setCat("general"); await sleep(250);
  check("i18n: settings title follows (German)", $("pref-title").textContent === de[slug("General")] && $("pref-title").textContent !== "General", $("pref-title").textContent);
  settings.set({ language: "ru" });
  await sleep(400);
  check("i18n: open settings re-renders live (Russian)", $("pref-title").textContent === ru[slug("General")] && navAll() === ru[slug("All Notes")]);
  check("i18n: language is persisted", JSON.parse(localStorage.getItem("settings.v1")).language === "ru" && settings.get().language === "ru");
  check("i18n: persisted value survives re-init", sanitize(JSON.parse(localStorage.getItem("settings.v1"))).language === "ru" && sanitize({ language: "xx" }).language === "auto" && getPreference() === "ru");
  settings.set({ language: "auto" });
  await sleep(300);
  check("i18n: Automatic follows the system language", getPreference() === "auto" && getLanguage() === detectLanguage());
  closeSettings();
  settings.set({ language: "en" });
  await sleep(400);
  check("i18n: back to English", navAll() === "All Notes" && getLanguage() === "en");
}
