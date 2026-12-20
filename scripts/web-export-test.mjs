// The browser export: zip validity, HTML page safety.
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zip, page } from "../web/web/export.js";

const enc = (s) => new TextEncoder().encode(s);
const dir = mkdtempSync(join(tmpdir(), "nib-zip-"));
const blob = zip([{ name: "a/One.md", data: enc("# One\n") }, { name: ".attachments/x.png", data: new Uint8Array([137, 80, 78, 71, 0, 255]) }, { name: "Zwei ä.md", data: enc("zwei") }]);
writeFileSync(join(dir, "t.zip"), Buffer.from(await blob.arrayBuffer()));
const out = execFileSync("unzip", ["-t", join(dir, "t.zip")]).toString();
assert.match(out, /No errors detected/);
assert.equal(execFileSync("unzip", ["-p", join(dir, "t.zip"), "a/One.md"]).toString(), "# One\n");

const assets = new Map([["abc.png", "data:image/png;base64,AAAA"]]);
const html = page("</title>&\"", "<script>alert(1)</script>\n\n[x](javascript:alert) [ok](https://example.com)\n\n![i](../.attachments/abc.png) ![gone](../.attachments/zzz.png)", assets);
assert.ok(html.includes("&lt;/title&gt;&amp;&quot;"));
assert.ok(!html.includes("<script"), "raw html must be escaped");
assert.ok(!html.includes('href="javascript:'));
assert.ok(html.includes('href="https://example.com"'));
assert.ok(html.includes('src="data:image/png;base64,AAAA"'));
assert.ok(!html.includes("zzz.png"));
console.log("web export: all tests passed");
