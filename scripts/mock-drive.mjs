// A tiny fake of the parts of the Google Drive v3 API that Nib uses, for tests (CORS enabled so a browser can talk to it too).
// Usage: node scripts/mock-drive.mjs [port]   or   import { startMockDrive } from "./mock-drive.mjs"
import http from "node:http";
import { md5 } from "../web/web/vault-core.js";

export function startMockDrive(port = 0) {
  const files = new Map();   // id -> { id, name, mimeType, parents, data, trashed, created }
  let n = 0;
  const calls = [];
  const folder = (name, parent) => { const id = "f" + ++n; files.set(id, { id, name, mimeType: "application/vnd.google-apps.folder", parents: [parent], trashed: false, created: n }); return id; };
  const view = (f, fields) => ({ id: f.id, name: f.name, mimeType: f.mimeType, ...(f.data ? { md5Checksum: md5(f.data) } : {}) });
  const server = http.createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    const url = new URL(req.url, "http://x");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    calls.push(`${req.method} ${url.pathname}`);
    const json = (code, v) => { res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(v)); };
    if (url.pathname === "/token") { return json(200, { access_token: "tok", expires_in: 3600 }); }
    if (req.headers.authorization !== "Bearer tok") return json(401, { error: { message: "bad token" } });
    const m = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname);
    if (!m) return json(404, { error: { message: "no route" } });
    const [, upload, id] = m;
    if (req.method === "GET" && !id) {
      const q = url.searchParams.get("q") || "";
      const parent = /'([^']*)' in parents/.exec(q)?.[1];
      const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
      const onlyFolders = q.includes("mimeType = 'application/vnd.google-apps.folder'");
      let list = [...files.values()].filter((f) => !f.trashed && (!parent || f.parents.includes(parent)) && (!name || f.name === name) && (!onlyFolders || f.mimeType.endsWith("folder")));
      list.sort((a, b) => a.created - b.created);
      return json(200, { files: list.map((f) => view(f)) });
    }
    if (req.method === "GET" && id && url.searchParams.get("alt") === "media") {
      const f = files.get(id);
      return f && f.data ? res.writeHead(200).end(Buffer.from(f.data)) : json(404, { error: { message: "gone" } });
    }
    if (req.method === "POST" && !upload) {
      const b = JSON.parse(body.toString());
      if (b.mimeType?.endsWith("folder")) return json(200, { id: folder(b.name, b.parents[0]) });
    }
    if (req.method === "POST" && upload) {
      const ct = req.headers["content-type"] || "";
      const boundary = /boundary=(.+)$/.exec(ct)[1];
      const text = body.toString("latin1");
      const parts = text.split(`--${boundary}`).filter((p) => p.trim() && p.trim() !== "--");
      const meta = JSON.parse(Buffer.from(parts[0].split("\r\n\r\n")[1].replace(/\r\n$/, ""), "latin1").toString());
      const raw = parts[1].slice(parts[1].indexOf("\r\n\r\n") + 4).replace(/\r\n$/, "");
      const fid = "f" + ++n;
      files.set(fid, { id: fid, name: meta.name, mimeType: "application/octet-stream", parents: meta.parents, data: new Uint8Array(Buffer.from(raw, "latin1")), trashed: false, created: n });
      return json(200, { id: fid, md5Checksum: md5(files.get(fid).data) });
    }
    if (req.method === "PATCH" && id) {
      const f = files.get(id);
      if (!f) return json(404, { error: { message: "gone" } });
      if (upload) f.data = new Uint8Array(body); else if (JSON.parse(body.toString()).trashed) f.trashed = true;
      return json(200, { id: f.id, md5Checksum: f.data ? md5(f.data) : undefined });
    }
    json(400, { error: { message: "unsupported" } });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({
    url: `http://127.0.0.1:${server.address().port}`,
    files, calls, close: () => server.close(),
    /** Reads a file by its path below Nib/<vault>. */
    text(path) { const f = [...files.values()].find((x) => x.name === path.split("/").pop() && !x.trashed && x.data); return f ? Buffer.from(f.data).toString() : null; },
    put(vaultName, path, text) {
      let app = [...files.values()].find((f) => f.name === "Nib" && f.parents[0] === "root")?.id ?? folder("Nib", "root");
      let cur = [...files.values()].find((f) => f.name === vaultName && f.parents[0] === app)?.id ?? folder(vaultName, app);
      const parts = path.split("/");
      for (const d of parts.slice(0, -1)) cur = [...files.values()].find((f) => f.name === d && f.parents[0] === cur)?.id ?? folder(d, cur);
      const fid = "f" + ++n;
      files.set(fid, { id: fid, name: parts.at(-1), mimeType: "application/octet-stream", parents: [cur], data: new Uint8Array(Buffer.from(text)), trashed: false, created: n });
    },
  })));
}

if (process.argv[1].endsWith("mock-drive.mjs")) {
  const d = await startMockDrive(Number(process.argv[2]) || 8799);
  console.log("mock drive on", d.url);
}
