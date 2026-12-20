# Languages

Nib speaks English (default), German (Deutsch), Ukrainian (Українська) and Russian (Русский).
Settings → General → Language: *Automatic (system)* or one fixed language. The choice is the setting
`language` (`auto | en | de | uk | ru`) in the shared settings storage (`settings.v1`). Switching applies live:
sidebar, list, settings, palette, toolbar labels and previews re-render without a restart. The menu-bar popup is a
second webview and follows through the `storage` event. *Automatic* picks the first entry of `navigator.languages`
whose base is `uk`, `ru` or `de`; anything else is English.

Not translated on purpose: the built-in template library text, Rust-side error strings and MCP tool descriptions, theme and
font names, and notes you create (for example the "Untitled" title and the "(conflict)" copy name).

## How it works

`web/js/i18n.js`

| API | Use |
| --- | --- |
| `t(key, vars, fallback)` | lookup by key; chain current language → English → fallback → key; `{name}` interpolation |
| `tx("English text", vars)` | lookup by the literal itself; the key is derived (`slug`) |
| `txn(n, "{n} note", "{n} notes")` | plural; uses `Intl.PluralRules` (`.one/.few/.many/.other`) |
| `N("English text")` | mark a literal for extraction only; translate at render time with `tx(value)` |
| `i18nObject("ns", {...})` | a `TEXT` object whose values follow the language; keys become `ns.key` |
| `f("Show {0}")` | inside `i18nObject`: a function entry (positional `{0}`, `{1}`) |
| `setLanguage(code\|"auto")`, `getLanguage()`, `onLanguageChange(fn)`, `locale()` | switching and Intl locale |

Dictionaries are flat objects: `web/js/lang/en.js` (generated, source of truth), `de.js`, `uk.js`, `ru.js` (lazy chunks).
Values are strings or arrays of strings. `setState("literal")` also translates its argument and is extracted.

## Add or change a string

1. Write the English text in code: a key in an `i18nObject` `TEXT`, or `tx("…")` / `N("…")` / `txn(…)` / `setState("…")`,
   or `data-i18n`, `data-i18n-aria`, `data-i18n-ph`, `data-i18n-title` in `index.html`.
2. `node scripts/i18n-extract.mjs` regenerates `lang/en.js` (`--check` only verifies it; the selftest checks it too).
3. Add the key to `de.js`, `uk.js`, `ru.js` (same name). Placeholders (`{n}`) must match exactly.
   Plural groups need `.one` and `.other` in English and German, and `.one/.few/.many/.other` in Ukrainian and Russian.

Do not cache a translated string in a module-level constant; use a getter, a function or render it at use time.

## Add a language

1. Copy `lang/en.js` to `lang/<code>.js` and translate the values.
2. Register it in `i18n.js` (`SUPPORTED`, `loaders`, `LANGUAGES`, `locale()`), in `settings.js` (`pick("language", …)`), and in the language
   row in `main.js` (`ROWS`).
3. If the language has plural forms beyond one/other, extend the plural check in `web/js/i18n-test.js`.

## Tests

`i18nSelftest` (run from the main selftest): auto-detection mapping, fallback chain and interpolation, plural forms for
de/uk/ru, every `en` key present in de/uk/ru with no extras or empty values and matching placeholders, `en.js` in step with the
source, live switching of sidebar and an open settings page, persistence of the setting.
Dev: `NOTES_SET='{"language":"de"}'` starts the app in a language.
