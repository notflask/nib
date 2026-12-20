// The browser decrypts what the desktop app (Rust) encrypted. Run: node scripts/web-account-test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { argon2Sync } from "node:crypto";
import { openBlock, deriveKey } from "../web/web/account.js";

const blob = readFileSync(new URL("./fixtures/google-blob.json", import.meta.url), "utf8");
const g = await openBlock(blob, "web fixture password");
assert.deepEqual(g, { clientId: "cid", clientSecret: "sec", refreshToken: "refresh-123", email: "me@example.com", name: "Me" });
await assert.rejects(() => openBlock(blob, "wrong password"), /does not match/);
await assert.rejects(() => openBlock("nope", "x"), /unreadable/);
await assert.rejects(() => openBlock(JSON.stringify({ ...JSON.parse(blob), v: 2 }), "x"), /unknown format/);
const t = JSON.parse(blob); t.ct = t.ct.replace(/^./, t.ct[0] === "A" ? "B" : "A");
await assert.rejects(() => openBlock(JSON.stringify(t), "web fixture password"), /does not match/);

// the key derivation is plain argon2id: Node's own implementation agrees
const salt = Buffer.alloc(16, 7);
const mine = Buffer.from(await deriveKey("web fixture password", salt));
const node = argon2Sync("argon2id", { message: "web fixture password", nonce: salt, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 });
assert.ok(mine.equals(node));
console.log("web account: all tests passed");
