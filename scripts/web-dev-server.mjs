// Local test server for the web version: serves web/dist-web and fakes the Nib server's account API (one user) plus a Google Drive mock.
// Usage: node scripts/web-dev-server.mjs [port]      user: me@example.com / "web fixture password"
import http from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { startMockDrive } from "./mock-drive.mjs";

const root = new URL("../web/dist-web/", import.meta.url).pathname;
const blob = readFileSync(new URL("./fixtures/google-blob.json", import.meta.url), "utf8");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".ttf": "font/ttf", ".woff": "font/woff", ".woff2": "font/woff2", ".otf": "font/otf" };

export async function startDevServer(port = 0) {
  const drive = await startMockDrive(0);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const json = (code, v) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(v));
    if (url.pathname.startsWith("/v1/")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      if (url.pathname === "/v1/login") return body.email === "me@example.com" && body.password === "web fixture password" ? json(200, { token: "t0ken", email: body.email }) : json(401, { error: "Wrong e-mail or password." });
      if (req.headers.authorization !== "Bearer t0ken") return json(401, { error: "Not signed in." });
      if (url.pathname === "/v1/secret") return json(200, { blob });
      if (url.pathname === "/v1/me") return json(200, { email: "me@example.com", created: 0, used: 1234, quota: 1 << 30 });
      if (url.pathname === "/v1/logout") return json(200, {});
      return json(404, { error: "no route" });
    }
    let file = join(root, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname));
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html");
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" }).end(readFileSync(file));
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, drive, close: () => { server.close(); drive.close(); } };
}

if (process.argv[1].endsWith("web-dev-server.mjs")) {
  const s = await startDevServer(Number(process.argv[2]) || 8788);
  console.log("web dev server on", s.url, "| drive mock", s.drive.url);
  console.log(`in the browser console first run: localStorage.setItem("nib.dev.drive", JSON.stringify({api:"${s.drive.url}/drive/v3",upload:"${s.drive.url}/upload/drive/v3",token:"${s.drive.url}/token"}))`);
}
