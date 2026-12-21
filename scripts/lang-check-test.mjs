// Language check: Markdown handling, built-in rules and the request queue against a fake LanguageTool server on localhost.
// Run: node scripts/lang-check-test.mjs   (never talks to any other host)
import assert from "node:assert/strict";
import http from "node:http";
import { formulaSpans } from "../web/js/math-context.js";
import { Checker, analyze, annotate, allowed, fetchTransport, localRules, maskFormulas, merge, parseMatches, parseServer, splitBlocks } from "../web/js/ext/lang-check-core.js";

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log("ok", name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Fake server: flags every "Fehlr" (spelling) and "grose" (grammar) wherever it is told text or markup is ──
const seen = [];
let mode = "ok", other = 0, delay = 0;
const redirectTarget = http.createServer((req, res) => { other++; res.end("{}"); });
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const form = new URLSearchParams(body);
  const { annotation } = JSON.parse(form.get("data"));
  const full = annotation.map((a) => a.text ?? a.markup).join("");
  seen.push({ path: req.url, form, annotation, full, read: annotation.map((a) => a.text ?? a.interpretAs ?? "").join("") });
  if (mode === "slow") return;
  if (mode === "redirect") return res.writeHead(302, { location: `http://127.0.0.1:${redirectTarget.address().port}/v2/check` }).end();
  if (mode === "error") return res.writeHead(500).end("boom");
  if (mode === "rate") return res.writeHead(429).end();
  if (mode === "garbage") return res.end("<html>");
  if (delay) await sleep(delay);
  const matches = [];
  for (const [word, type, value] of [["Fehlr", "misspelling", "Fehler"], ["grose", "grammar", "große"]]) {
    for (let at = full.indexOf(word); at >= 0; at = full.indexOf(word, at + 1)) {
      matches.push({ offset: at, length: word.length, message: "Meinten Sie …?", replacements: [{ value }], rule: { id: "R_" + word, description: word, issueType: type, category: { id: "X" } } });
    }
  }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ matches }));
});
await new Promise((r) => redirectTarget.listen(0, "127.0.0.1", r));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const target = parseServer(`http://127.0.0.1:${server.address().port}`);

/** Checks every paragraph of `doc` and returns the issues in note offsets. */
async function check(doc, { language = "auto", checker, at = target } = {}) {
  checker ||= new Checker({ send: fetchTransport });
  const blocks = splitBlocks(doc);
  checker.want(blocks.map((b) => b.text), at, language);
  while (checker.pending) await sleep(5);
  return { checker, blocks, issues: blocks.flatMap((b) => (checker.get(at, language, b.text) || []).map((i) => ({ ...i, from: i.from + b.from, to: i.to + b.from }))).sort((a, b) => a.from - b.from) };
}

await test("server address: https anywhere, http only for this computer", () => {
  assert.equal(parseServer(""), null);
  for (const [input, url] of [["http://localhost:8081", "http://localhost:8081/v2/check"], ["http://127.0.0.1:8081/v2/", "http://127.0.0.1:8081/v2/check"],
    ["http://[::1]:8081/v2/check", "http://[::1]:8081/v2/check"], ["https://example.com/lt/", "https://example.com/lt/v2/check"]]) assert.equal(parseServer(input).url, url);
  assert.equal(parseServer("http://example.com").error, "insecure");
  assert.equal(parseServer("http://localhost.example.com").error, "insecure");
  for (const bad of ["localhost:8081", "ftp://x", "https://u:p@example.com", "https://example.com?key=1", "nonsense"]) assert.equal(parseServer(bad).error, "invalid", bad);
  assert.equal(parseServer("https://api.languagetool.org/v2").public, true);
  assert.equal(parseServer("https://example.com").public, false);
});

await test("offsets stay right with umlauts, emoji and Markdown in front", async () => {
  const doc = "# Über 😀 Fehlr\n\n- [x] Ärger 👨‍👩‍👧 mit **grose** Sache und [Fehlr](https://x.example/Fehlr)\n> Zitat: 𝔘 Fehlr\n\n| Kopf | grose |\n|---|---|\n| 😀 | Fehlr |\n";
  const { issues } = await check(doc, { language: "de" });
  assert.deepEqual(issues.map((i) => doc.slice(i.from, i.to)), ["Fehlr", "grose", "Fehlr", "Fehlr", "grose", "Fehlr"]);
});

await test("code, formulas, links, front matter, tags, wikilink targets, HTML and drawings are not checked", async () => {
  const doc = [
    "---", "title: Fehlr", "---", "", "Text `Fehlr` und $Fehlr + 1$ weiter.", "", "```js", "const Fehlr = 1;", "```", "", "~~~", "Fehlr", "~~~", "",
    "```nib-draw", "[{\"text\":\"Fehlr\"}]", "```", "", "$$", "Fehlr", "$$", "", "$", "  Fehlr", "$", "", "    indented Fehlr", "",
    "<div class=\"Fehlr\">", "Fehlr", "</div>", "", "<!-- Fehlr -->", "", "%% Fehlr %%", "", "[ref]: https://x.example/Fehlr", "",
    "Siehe [[Fehlr]] und https://x.example/Fehlr sowie <https://y.example/Fehlr> #Fehlr ![Fehlr](Fehlr.png) Fehlr@x.example ./Fehlr.md <span title=\"Fehlr\">hier</span>.", "",
    "- item", "", "  ```", "  Fehlr", "  ```", "", "> ```", "> Fehlr", "> ```", "", "Ende [[Fehlr|grose]] gut.",
  ].join("\n");
  seen.length = 0;
  const { issues } = await check(doc, { language: "de" });
  assert.deepEqual(issues.map((i) => doc.slice(i.from, i.to)), ["grose"]);   // only the alias of the last wikilink is prose
  for (const s of seen) assert.ok(!s.read.includes("Fehlr"), "server was asked to read: " + s.read);
  const code = seen.map((s) => s.full).join("\n");
  assert.ok(!/const|nib-draw|indented|title:/.test(code), "blocks that are not prose are not even sent");
});

await test("embeds, block references, block ids, superscripts and formulas are not prose", async () => {
  const doc = "Text ![[Fehlr#Fehlr]] und ![[Fehlr^abc]] sowie [[Note^Fehlr]] gut. ^Fehlr\n\n> [!TIP] Hinweis\n> Ein Satz ^Fehlr\n\n^Fehlr\n\nx^Fehlr^ und H~Fehlr~O hier.\n\nMit $ Fehlr $ drin und\n$\n  Fehlr\n  Fehlr\n$\nfertig.\n\nNur $$\nFehlr\n$$ so.";
  const spans = formulaSpans(doc, true);   // the same rules the editor uses (Typst allows `$ x $` and `$` blocks)
  seen.length = 0;
  const masked = maskFormulas(doc, spans);
  assert.equal(masked.length, doc.length);
  const { issues } = await check(masked, { language: "de" });
  assert.deepEqual(issues, []);
  for (const s of seen) assert.ok(!s.read.includes("Fehlr"), "server was asked to read: " + s.read);
});

await test("annotations rebuild the paragraph exactly", () => {
  const doc = "## A\n\n- **b** _c_ ~~d~~ ==e== `f` $g$ [h](i) [[j|k]] <br> \\* :smile: @2026-01-31\n1. l";
  for (const b of splitBlocks(doc)) assert.equal(annotate(b.text, analyze(b.text)).map((a) => a.text ?? a.markup).join(""), b.text);
});

await test("a suggestion never swallows markup; a match inside markup only is dropped", async () => {
  const info = analyze("a **bold** b");
  const { fitMatches } = await import("../web/js/ext/lang-check-core.js");
  const fit = fitMatches([{ from: 0, to: 10, rule: "R", replacements: ["x"] }, { from: 2, to: 4, rule: "M", replacements: ["y"] }], 0, "a **bold** b", info);
  assert.deepEqual(fit.map((m) => [m.rule, m.replacements]), [["R", []]]);
});

await test("du/Sie rules are dropped and disabled in the request", async () => {
  assert.equal(parseMatches(JSON.stringify({ matches: [{ offset: 0, length: 2, rule: { id: "DE_DU_UPPER_LOWER" } }] })).length, 0);
  seen.length = 0;
  await check("Hallo du da.");
  assert.equal(seen[0].form.get("disabledRules"), "DE_DU_UPPER_LOWER");
  assert.equal(seen[0].path, "/v2/check");
});

await test("language: per paragraph, guessed when clear, else left to the server", async () => {
  seen.length = 0;
  await check("Das ist nicht der Weg und ich bin hier.\n\nThis is the way and it is not that.\n\nXyz.\n\nПривіт, це їжак.\n");
  assert.deepEqual(seen.map((s) => s.form.get("language")).sort(), ["auto", "de-DE", "en-US", "uk-UA"]);
  assert.equal(seen.find((s) => s.form.get("language") === "auto").form.get("preferredVariants"), "de-DE,en-US");
});

await test("language variants: Austrian and British when chosen", async () => {
  seen.length = 0;
  const checker = new Checker({ send: fetchTransport });
  checker.want(["Das ist nicht der Weg und ich bin hier.", "Xyz."], target, "auto", { de: "de-AT", en: "en-GB" });
  while (checker.pending) await sleep(5);
  assert.deepEqual(seen.map((x) => x.form.get("language")).sort(), ["auto", "de-AT"]);
  assert.equal(seen.find((x) => x.form.get("language") === "auto").form.get("preferredVariants"), "de-AT,en-GB");
  assert.ok(checker.get(target, "auto", "Xyz.", { de: "de-AT", en: "en-GB" }));
});

await test("nothing is sent without an address, with a refused address, or after switching off", async () => {
  seen.length = 0;
  const checker = new Checker({ send: () => assert.fail("must not send") });
  checker.want(["Fehlr"], null, "auto");
  checker.want(["Fehlr"], parseServer("http://example.com"), "auto");
  checker.want(["Fehlr"], parseServer(""), "auto");
  assert.equal(checker.pending, 0);
  assert.equal(seen.length, 0);
  let calls = 0, aborted = false;
  const live = new Checker({ send: (u, b, signal) => { calls++; return new Promise(() => signal.addEventListener("abort", () => (aborted = true))); } });
  live.want(["a", "b", "c", "d"].map((x) => x + " ".repeat(5000)), target, "de");
  assert.equal(calls, 2);
  live.want([], null, "de");
  await sleep(10);
  assert.ok(aborted && calls === 2 && live.pending === 0, "switching off aborts and drops the queue");
});

await test("only changed paragraphs are sent again", async () => {
  seen.length = 0;
  const { checker } = await check("Erster Fehlr.\n\nZweiter.\n", { language: "de" });
  await check("Erster Fehlr.\n\nZweiter geändert.\n", { language: "de", checker });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].full, "Zweiter geändert.");
});

await test("a stale answer is kept for the old text and never placed on the new one", async () => {
  delay = 60;
  const checker = new Checker({ send: fetchTransport });
  checker.want(["ein Fehlr"], target, "de");
  await sleep(15);
  checker.want(["gar kein Problem mehr"], target, "de");   // the paragraph was edited while the request ran
  while (checker.pending) await sleep(5);
  delay = 0;
  assert.deepEqual(checker.get(target, "de", "gar kein Problem mehr"), []);
  assert.equal(checker.get(target, "de", "ein Fehlr"), undefined, "the obsolete request was aborted");
});

await test("timeouts, broken answers, HTTP errors, rate limits and refused redirects", async () => {
  for (const [name, code] of [["slow", "timeout"], ["garbage", "answer"], ["error", "http"], ["rate", "rate"], ["redirect", "network"]]) {
    mode = name;
    const checker = new Checker({ send: fetchTransport, timeout: 150 });
    checker.want(["ein Fehlr " + name], target, "de");
    while (checker.pending) await sleep(5);
    assert.equal(checker.error?.code, code, name);
    assert.equal(checker.get(target, "de", "ein Fehlr " + name), undefined);
    assert.ok(checker.retryAt > Date.now(), "waits before trying again");
    checker.stop();
  }
  mode = "ok";
  assert.equal(other, 0, "the redirect target was never contacted");
  for (const bad of ["", "null", "[]", "{\"matches\":1}"]) assert.throws(() => parseMatches(bad), /answer/);
  const odd = parseMatches(JSON.stringify({ matches: [null, { offset: -1, length: 2 }, { offset: 0, length: 0 }, { offset: 0, length: 2, replacements: [{ value: 5 }, { value: "ok" }, {}, null] }] }));
  assert.deepEqual(odd.map((m) => m.replacements), [["ok"]]);
});

await test("built-in rules", () => {
  const run = (text, language = "auto") => localRules(text, analyze(text), language).map((i) => `${i.rule.slice(4)}:${text.slice(i.from, i.to)}`);
  assert.deepEqual(run("Das ist ist gut."), ["DOUBLE_WORD:ist ist"]);
  assert.deepEqual(run("The the cat  sat , here ."), ["DOUBLE_WORD:The the", "DOUBLE_SPACE:  ", "SPACE_BEFORE: ,", "SPACE_BEFORE: ."]);
  assert.deepEqual(run("Er kommt (vielleicht und „bleibt."), ["UNCLOSED_BRACKET:(", "UNCLOSED_QUOTE:„"]);
  assert.deepEqual(run('Er sagte "nein" zu mir und ist weg.'), ['DE_QUOTES:"nein"']);
  assert.deepEqual(run("Ich denke, das er kommt."), ["DE_DASS:das"]);
  assert.deepEqual(run("You could of been there and it is the end."), ["EN_OF_HAVE:could of"]);
  for (const fine of [
    "Die Frau, die die Tür öffnet, sagt, dass das das Beste ist.", "I had had that that is very very good.", "Er sagte „Hallo“ und ging (leise) weg.",
    "Das Buch, das er liest.", "Of course you should of course go.", "Smile :( and :-( today.", "a) erstens b) zweitens", "A 5\" disk.",
    "Ende.  Neuer Satz.", "Zeile mit Umbruch  \nweiter.", "| a | b |\n|---|---|\n| x   y | z |", "Name    Wert    Zahl", "Der Wert ist .5 und x : y.",
    "Er sagte »Hallo« und ging.", "He said “yes” and left.", "`a  a` und $x  x$ und [[ b  b ]]", "Очень очень хорошо.",
  ]) assert.deepEqual(run(fine), [], fine);
});

await test("server matches win over built-in ones; dictionary and turned-off rules", () => {
  assert.deepEqual(merge([{ from: 0, to: 5, rule: "S" }], [{ from: 2, to: 3, rule: "L" }, { from: 8, to: 9, rule: "K" }]).map((i) => i.rule), ["S", "K"]);
  const cfg = { words: new Set(["Nib", "lokal"]), rules: new Set(["OFF"]) };
  assert.equal(allowed({ rule: "A", cat: "spelling" }, "Nib", cfg), false);
  assert.equal(allowed({ rule: "A", cat: "spelling" }, "Lokal", cfg), false);
  assert.equal(allowed({ rule: "A", cat: "spelling" }, "nib", cfg), true);
  assert.equal(allowed({ rule: "OFF", cat: "style" }, "x", cfg), false);
});

await test("speed on a 5,000-line note", () => {
  const doc = Array.from({ length: 5000 }, (_, i) => (i % 5 === 4 ? "" : `Zeile ${i} mit **fettem** Text, [[Link]] und \`code\` sowie $x_${i}$ (ja).`)).join("\n");
  let t = performance.now();
  const blocks = splitBlocks(doc);
  const split = performance.now() - t;
  t = performance.now();
  for (const b of blocks) localRules(b.text, analyze(b.text), "auto");
  const all = performance.now() - t;
  console.log(`   ${doc.length} characters, ${blocks.length} paragraphs: split ${split.toFixed(1)} ms (every pass), first analysis of all ${all.toFixed(0)} ms (then cached)`);
  assert.ok(split < 100 && all < 3000);
  const long = "wort ".repeat(3000) + "\n".repeat(1) + Array(4000).fill("Eine Zeile ohne Leerzeile.").join("\n");
  assert.ok(splitBlocks(long).every((b) => b.text.length <= 16000), "a note without blank lines is cut into pieces");
});

server.closeAllConnections(); server.close(); redirectTarget.close();
console.log(`${passed} checks passed`);
