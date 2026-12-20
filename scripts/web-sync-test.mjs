// Tests for the web sync engine: the plan, the cycle against a fake Drive, two devices converging. Run: node scripts/web-sync-test.mjs
import assert from "node:assert/strict";
import { plan, conflictName, wanted, runCycle, LocalFiles, Drive, GoogleAuth } from "../web/web/sync.js";
import { Vault, MemStore } from "../web/web/vault.js";
import { md5 } from "../web/web/vault-core.js";
import { startMockDrive } from "./mock-drive.mjs";

// wanted
assert.ok(wanted("a.md") && wanted("Work/Plan.md") && wanted(".nib/config.json") && wanted(".attachments/x.png"));
assert.ok(!wanted(".trash/a.md") && !wanted("a.txt") && !wanted(".nib/order.json") && !wanted("A/.hid/b.md") && !wanted("a:b.md") && !wanted(".attachments/x.exe"));

// plan: every row of the three-way table
const R = (md5, id = "r") => ({ md5, id });
const kinds = (l, r, b) => plan(l, r, b).map((a) => a.kind);
assert.deepEqual(kinds({ p: "1" }, { p: R("1") }, {}), ["link"]);
assert.deepEqual(kinds({ p: "2" }, { p: R("1") }, { p: R("1") }), ["updateRemote"]);
assert.deepEqual(kinds({ p: "1" }, { p: R("2") }, { p: R("1") }), ["download"]);
assert.deepEqual(kinds({ p: "2" }, { p: R("3") }, { p: R("1") }), ["conflict"]);
assert.deepEqual(kinds({ p: "2" }, { p: R("3") }, {}), ["conflict"]);
assert.deepEqual(kinds({ p: "1" }, {}, { p: R("1") }), ["deleteLocal"]);
assert.deepEqual(kinds({ p: "2" }, {}, { p: R("1") }), ["upload"]);
assert.deepEqual(kinds({ p: "1" }, {}, {}), ["upload"]);
assert.deepEqual(kinds({}, { p: R("1") }, { p: R("1") }), ["trashRemote"]);
assert.deepEqual(kinds({}, { p: R("2") }, { p: R("1") }), ["download"]);
assert.deepEqual(kinds({}, { p: R("1") }, {}), ["download"]);
assert.deepEqual(kinds({}, {}, { p: R("1") }), ["forget"]);
assert.equal(conflictName("Notes/Plan.md", Date.UTC(2026, 11, 20, 18, 5), () => false).replace(/\d{4}-\d\d-\d\d \d{4}/, "STAMP"), "Notes/Plan (Drive conflict STAMP).md");

// cycle against a fake Drive, two devices
const drive = await startMockDrive();
globalThis.__NIB_DRIVE__ = { api: drive.url + "/drive/v3", upload: drive.url + "/upload/drive/v3", token: drive.url + "/token" };
const auth = () => new GoogleAuth({ clientId: "id", clientSecret: "s", refreshToken: "r" });
const device = async () => ({ v: await Vault.open("Notes", new MemStore()), base: {}, remote: await new Drive(auth()).open("Notes") });
const sync = async (d) => { const rep = await runCycle(new LocalFiles(d.v), d.remote, d.base); d.v.stale = true; d.v.rescan(); return rep; };

const A = await device(), B = await device();
A.v.createWithContent("", "Hello", "from A");
A.v.changeFolder(null, "Work");
A.v.createWithContent("Work", "Plan", "plan v1");
let rep = await sync(A);
assert.equal(rep.uploaded, 2); assert.deepEqual(rep.errors, []);
assert.equal(drive.text("Work/Plan.md"), "plan v1");

rep = await sync(B);
assert.equal(rep.downloaded, 2);
assert.equal(B.v.readText("Work/Plan.md"), "plan v1");
assert.deepEqual(B.v.folders(), ["Work"]);
assert.ok(B.v.notes.some((n) => n.title === "Plan" && n.folder === "Work"));

// edit on B, sync, A gets it
B.v.writeBody(B.v.findTitle("Plan"), "plan v2");
await sync(B); await sync(A);
assert.equal(A.v.readText("Work/Plan.md"), "plan v2");

// both edit: conflict keeps both
A.v.writeBody(A.v.findTitle("Plan"), "plan A");
B.v.writeBody(B.v.findTitle("Plan"), "plan B");
await sync(A);
rep = await sync(B);
assert.equal(rep.conflicts, 1);
assert.equal(B.v.readText("Work/Plan.md"), "plan B");
const copy = [...B.v.files.keys()].find((p) => p.includes("Drive conflict"));
assert.equal(B.v.readText(copy), "plan A");
await sync(A);
assert.equal(A.v.readText("Work/Plan.md"), "plan B");

// delete on A: B moves it to its .trash, Drive trashes it
const planIdx = A.v.findTitle("Plan");
A.v.trash(planIdx);
await sync(A);
await sync(B);
assert.ok(!B.v.files.has("Work/Plan.md"));
assert.ok([...B.v.files.keys()].some((p) => p.startsWith(".trash/sync-") && p.endsWith("Plan.md")));
assert.equal(drive.text("Work/Plan.md"), null);

// attachments
await A.v.saveBin("a".repeat(64) + ".png", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]));
rep = await sync(A);
assert.equal(rep.uploaded, 1);
await sync(B);
assert.deepEqual([...await B.v.loadBin("a".repeat(64) + ".png")], [137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

// settings file: last writer wins
A.v.writeText(".nib/config.json", '{"a":1}');
await sync(A); await sync(B);
B.v.writeText(".nib/config.json", '{"b":2}');
A.v.writeText(".nib/config.json", '{"a":3}');
await sync(A);
rep = await sync(B);
assert.deepEqual(rep.errors, []);
assert.ok(![...B.v.files.keys()].some((p) => p.includes("config (Drive conflict")));

// the deletion brake: a mass delete is held back
const C = await device();
for (let i = 0; i < 15; i++) C.v.createWithContent("", "N" + i, "x");
await sync(C);
for (const [i, n] of C.v.notes.entries()) if (n.title.startsWith("N")) C.v.trash(i);
rep = await sync(C);
assert.match(rep.warning, /deletions were not applied/);

// listing vault folders
assert.deepEqual(await Drive.vaults(auth()), ["Notes"]);

// a revoked token surfaces as expired
const bad = new GoogleAuth({ clientId: "id", clientSecret: "s", refreshToken: "" });
await assert.rejects(() => bad.access(), /Not connected/);
drive.close();
console.log("web sync: all tests passed");
