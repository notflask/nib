// Shared pages: the encryption format and the allow-list sanitiser.
//   node scripts/share-test.mjs
// The sanitiser also runs against real browser parsers when Playwright can be found (PLAYWRIGHT_DIR=<folder with
// node_modules/playwright>); without it that part is skipped and says so.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import * as sc from "../web/js/share-crypto.js";
import { cleanCss, safeHref, sanitize } from "../web/js/share-sanitize.js";
import { leftOut } from "../web/js/share-leftout.js";

let passed = 0;
const test = async (name, run) => { try { await run(); passed++; } catch (e) { console.error("FAIL " + name); throw e; } };
const ID = "AbCdEfGhIjKlMnOpQrStUv";
const page = { title: "Geheim ✓ 𝛼", html: "<p>Sehr privat</p>" };

await test("round trip, no plaintext in the bytes, fresh nonce", async () => {
  const key = sc.newLinkKey();
  assert.equal(sc.linkKey("#" + key).length, 32);
  const d = await sc.derive(key, "");
  const a = await sc.seal(page, ID, d), b = await sc.seal(page, ID, d);
  assert.deepEqual(await sc.open(a, ID, key), page);
  assert.notDeepEqual(a.slice(26, 38), b.slice(26, 38));
  assert.notDeepEqual(a.slice(38), b.slice(38));
  const text = Buffer.from(a).toString("latin1");
  assert.ok(!text.includes("privat") && !text.includes("Geheim") && !text.includes(key));
  assert.deepEqual(sc.inspect(a), { password: false, iterations: 0, salt: d.salt });
});

await test("wrong key, other id and every kind of tampering are refused", async () => {
  const key = sc.newLinkKey();
  const bytes = await sc.seal(page, ID, await sc.derive(key, ""));
  await assert.rejects(sc.open(bytes, ID, sc.newLinkKey()));
  await assert.rejects(sc.open(bytes, "BbCdEfGhIjKlMnOpQrStUv", key), "moved to another share");
  for (let at = 0; at < bytes.length; at += 3) {
    const bad = bytes.slice();
    bad[at] ^= 1;
    await assert.rejects(sc.open(bad, ID, key), `byte ${at}`);
  }
  await assert.rejects(sc.open(bytes.slice(0, -1), ID, key));
  assert.equal(sc.linkKey("short"), null);
  assert.equal(sc.linkKey("!".repeat(43)), null);
});

await test("password: needed in addition to the link key", async () => {
  const key = sc.newLinkKey();
  assert.ok(sc.ITERATIONS >= 600_000);
  const d = await sc.derive(key, "correct horse");
  const bytes = await sc.seal(page, ID, d);
  assert.equal(sc.inspect(bytes).password, true);
  assert.equal(sc.inspect(bytes).iterations, sc.ITERATIONS);
  assert.deepEqual(await sc.open(bytes, ID, key, "correct horse"), page);
  await assert.rejects(sc.open(bytes, ID, key, "correct horsf"));
  await assert.rejects(sc.open(bytes, ID, key, ""));
  await assert.rejects(sc.open(bytes, ID, sc.newLinkKey(), "correct horse"), "password alone is not enough");
  // the header cannot be turned into "no password"
  const bad = bytes.slice();
  bad[5] = 0; bad.set([0, 0, 0, 0], 6);
  await assert.rejects(sc.open(bad, ID, key));
});

await test("hostile header cannot ask for endless work", async () => {
  const bytes = await sc.seal(page, ID, await sc.derive(sc.newLinkKey(), ""));
  const huge = bytes.slice();
  huge[5] = 1; huge.set([255, 255, 255, 255], 6);
  assert.equal(sc.inspect(huge), null);
});

await test("links and styles", () => {
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "nib://note/a", "/v1/logout", "//evil.example", "https://user:pw@evil.example/", "https://nib.skyba.dev/?share-text=x", "https://exa\nmple.com"]) {
    assert.equal(safeHref(bad, "https://nib.skyba.dev"), null, bad);
  }
  assert.equal(safeHref("https://example.com/a?b#c", "https://nib.skyba.dev"), "https://example.com/a?b#c");
  assert.equal(safeHref("mailto:a@example.com"), "mailto:a@example.com");
  for (const bad of ["background:url(https://evil/x)", "background:url( '//evil/x')", "@import 'x'", "a{b:\\75rl(x)}", "width:expression(alert(1))", "background:image-set('x' 1x)", "</style><script>", "src:url(x)"]) {
    assert.equal(cleanCss(bad), null, bad);
  }
  for (const good of ["width:50%", "fill:url(#a)", "stroke: var(--ink)", "--ty-pad: 1.5px", "vertical-align:-0.25em"]) assert.equal(cleanCss(good), good);
});

await test("what a shared page leaves out", () => {
  const got = leftOut("![a](https://e/x.png) [doc](files/a.pdf) [n](nib://note/x) ![[Other]] [[Plan]] [ok](https://e) ![p](.attachments/" + "a".repeat(64) + ".png)\n```\n[[not this]] ![x](http://no)\n```\n`[y](z)`");
  assert.deepEqual(got, { remoteImages: 1, localFiles: 1, privateLinks: 1, embeds: 1, wikiLinks: 1 });
});

await test("sanitiser drops unknown nodes whatever the parser hands it", () => {
  // a minimal DOM, enough for the walker
  const H = "http://www.w3.org/1999/xhtml";
  const node = (tag, attrs = {}, kids = [], ns = H) => ({ nodeType: 1, localName: tag, namespaceURI: ns, childNodes: kids, textContent: "", attributes: Object.entries(attrs).map(([name, value]) => ({ name, localName: name, value })), getAttribute: (n) => attrs[n] ?? null });
  const made = (tag) => ({ tag, attrs: {}, kids: [], setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? null; }, appendChild(c) { this.kids.push(c); return c; } });
  const doc = { createDocumentFragment: () => made("#"), createElementNS: (_, tag) => made(tag), createTextNode: (text) => ({ text }) };
  const out = sanitize(node("body", {}, [node("script"), node("iframe"), node("form"), node("meta"), node("base"), node("p", { onclick: "x", id: "y", class: "ok <x>" }, [{ nodeType: 3, nodeValue: "hi" }, { nodeType: 8 }]), node("a", { href: "javascript:x" }), node("img", { src: "https://e/x.png" }), node("input", { type: "password" })]), doc);
  assert.deepEqual(out.kids.map((k) => k.tag), ["p", "a"]);
  assert.deepEqual(out.kids[0].attrs, { class: "ok" });
  assert.deepEqual(out.kids[1].attrs, {});
});

// ── real parsers ──
export const PAYLOADS = [
  `<script>parent.__xss=1;window.__xss=1</script>`,
  `<img src=x onerror="__xss=1">`,
  `<svg onload="__xss=1"><script>__xss=1</script></svg>`,
  `<svg><a href="javascript:__xss=1"><text y="20">x</text></a></svg>`,
  `<a href="javascript:__xss=1">x</a><a href="data:text/html,<script>__xss=1</script>">y</a>`,
  `<iframe srcdoc="<script>parent.__xss=1</script>"></iframe>`,
  `<object data="javascript:__xss=1"></object><embed src="javascript:__xss=1">`,
  `<form action="/v1/logout" method="post"><input type="password" name="p"><button>Sign in</button></form>`,
  `<meta http-equiv="refresh" content="0;url=https://evil.example/"><base href="https://evil.example/">`,
  `<link rel="stylesheet" href="https://evil.example/x.css"><style>@import "https://evil.example/y.css";</style>`,
  `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=__xss=1&gt;">`,
  `<math><annotation-xml encoding="text/html"><img src=x onerror="__xss=1"></annotation-xml></math>`,
  `<math href="javascript:__xss=1"><mi xlink:href="javascript:__xss=1">x</mi></math>`,
  `<svg><style>*{background:url(https://evil.example/leak)}</style><image href="https://evil.example/i.png"/><use href="https://evil.example/s.svg#a"/></svg>`,
  `<svg><foreignObject><img src=x onerror="__xss=1"></foreignObject><animate attributeName="href" values="javascript:__xss=1"/><set attributeName="onload" to="__xss=1"/></svg>`,
  `<noscript><p title="</noscript><img src=x onerror=__xss=1>"></noscript>`,
  `<template><script>__xss=1</script></template><img src="data:image/svg+xml;base64,PHN2Zy8+" onload="__xss=1">`,
  `<div style="background-image:url('https://evil.example/t.gif')">t</div><video src="https://evil.example/v" autoplay onerror="__xss=1"></video>`,
  `<p id="state" name="page" data-url="javascript:__xss=1">clobber</p><image src="https://evil.example/p.png">`,
  `<svg><path marker-end="url(https://evil.example/m.svg#a)" fill="url(//evil.example/f)"/></svg>`,
];

let playwright = null;
for (const dir of [process.env.PLAYWRIGHT_DIR, new URL("..", import.meta.url).pathname].filter(Boolean)) {
  try { playwright = createRequire(join(dir, "x.js"))("playwright"); break; } catch { /* not there */ }
}
if (!playwright) console.log("skipped: sanitiser in real browsers (set PLAYWRIGHT_DIR)");
else {
  const { build } = await import("esbuild");
  const out = await build({ entryPoints: [new URL("../web/js/share-sanitize.js", import.meta.url).pathname], bundle: true, format: "iife", globalName: "S", write: false });
  for (const engine of ["chromium", "webkit"]) {
    let browser;
    try { browser = await playwright[engine].launch(); } catch (e) { console.log(`skipped: ${engine} (${e.message.split("\n")[0]})`); continue; }
    await test(`hostile payloads in ${engine}`, async () => {
      const tab = await browser.newPage();
      const requests = [];
      await tab.route("**/*", (r) => { requests.push(r.request().url()); return r.abort(); });
      await tab.setContent("<!doctype html><body></body>");
      await tab.addScriptTag({ content: out.outputFiles[0].text });
      // inserted into a page WITHOUT sandbox or policy: the sanitiser alone has to hold
      const result = await tab.evaluate(async (payloads) => {
        for (const p of payloads) document.body.append(S.sanitize(new DOMParser().parseFromString(p, "text/html").body, document, { origin: "https://nib.skyba.dev" }));
        // and once more after a serialise/parse cycle, the way mutation XSS works
        const again = document.createElement("div");
        again.innerHTML = document.body.innerHTML;
        document.body.append(again);
        for (const a of document.querySelectorAll("a")) a.click();
        await new Promise((r) => setTimeout(r, 500));
        const bad = [...document.body.querySelectorAll("*")].filter((e) =>
          /^(script|iframe|object|embed|form|button|meta|base|link|foreignobject|animate|set|image|video|template|noscript|annotation-xml)$/i.test(e.localName) ||
          [...e.attributes].some((a) => /^on/i.test(a.name) || /javascript:|evil\.example/i.test(a.name === "title" ? "" : a.value)) ||
          (e.localName === "style" && /url\(|@import/.test(e.textContent)));
        return { ran: window.__xss === 1, bad: bad.map((e) => e.outerHTML) };
      }, PAYLOADS);
      assert.equal(result.ran, false);
      assert.deepEqual(result.bad, []);
      assert.deepEqual(requests, []);
    });
    await browser.close();
  }
}
console.log(`share: ${passed} tests passed`);
