// Dictation: joining phrases to the text, choosing a language, reading errors. Usage: node scripts/dictation-test.mjs
import assert from "node:assert/strict";
import { errorKind, joined, preferredLanguage, systemName } from "../web/js/dictation-model.js";

assert.equal(joined("", " hello there ", "", "en-US"), "hello there");
assert.equal(joined("d", "and more", "", "en-US"), " and more");
assert.equal(joined(" ", "word", "", "en-US"), "word");
assert.equal(joined("\n", "word", "", "en-US"), "word");
assert.equal(joined("(", "word", "", "en-US"), "word");
assert.equal(joined("d", ", then", "", "en-US"), ", then");
assert.equal(joined("", "before", "after", "de-DE"), "before ");
assert.equal(joined("a", "  ", "b", "en-US"), "");
assert.equal(joined("好", "你好", "", "zh-CN"), "你好");

assert.equal(preferredLanguage(["de-AT", "en-US"]), "de-DE");
assert.equal(preferredLanguage(["en-GB"]), "en-GB");
assert.equal(preferredLanguage(["uk"]), "uk-UA");
assert.equal(preferredLanguage(["nl-NL", ""]), "en-US");

assert.deepEqual(["no-speech", "aborted", "not-allowed", "audio-capture", "network", "service-not-allowed"].map(errorKind),
  ["ignore", "ignore", "blocked", "nomic", "offline", "unavailable"]);
assert.equal(systemName("MacIntel", 0), "mac");
assert.equal(systemName("MacIntel", 5), "ios");
assert.equal(systemName("iPhone", 5), "ios");
assert.equal(systemName("Win32", 0), "windows");
assert.equal(systemName("Linux x86_64", 0), "elsewhere");
console.log("dictation: ok");
