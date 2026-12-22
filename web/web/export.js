// Export for the browser: builds the files (Markdown or standalone HTML, plus the images they use), packs several into
// a zip, and hands the result to the system share sheet. Where the browser cannot share files it downloads instead.
import { Marked } from "marked";
import { EXPORT_CSS, parseTable, staticTable } from "../js/ext/table-model.js";
import { degrade } from "../js/refs.js";

// ── zip (stored, no compression: notes are small and images are already compressed) ──
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function zip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
    head.setUint16(10, time, true); head.setUint16(12, date, true);
    head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    parts.push(new Uint8Array(head.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
}

// ── HTML page, same rules as the desktop export: raw HTML is shown as text, links stay only if safe ──
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const MIME = { jpg: "jpeg", svg: "svg+xml" };
const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

export function page(title, body, assets) {
  const m = new Marked({ gfm: true });
  m.use({
    renderer: {
      html: ({ text }) => esc(text),
      // database tables: a static table with every row (false = an ordinary code block)
      code({ text, lang }) {
        if (lang?.trim().split(/\s+/)[0] !== "nib-table") return false;
        const r = parseTable(text);
        return r.error || r.blank ? false : staticTable(r.model, { view: false, limit: Infinity });
      },
      image: ({ href, text }) => { const n = (href.split(".attachments/")[1] || ""); const src = assets.get(n); return src ? `<img src="${src}" alt="${esc(text || "")}">` : ""; },
      link({ href, tokens }) { const ok = /^(https?:\/\/|mailto:|#)/.test(href); return `<a href="${ok ? esc(href) : "#"}">${this.parser.parseInline(tokens)}</a>`; },
    },
  });
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>body{max-width:45rem;margin:4rem auto;padding:0 6%;font:17px/1.65 system-ui;color:#242424;background:white;overflow-wrap:anywhere}img{max-width:100%}pre{overflow:auto;background:#eee;padding:1em}blockquote{border-left:3px solid #ccc;padding-left:1em}${EXPORT_CSS}</style><h1>${esc(title)}</h1>${m.parse(degrade(body))}`;
}

/** The files of an export: [{ name, data: Uint8Array }]. `vault` is the web Vault. */
export async function build(vault, { id = null, folder = null, html = false }) {
  const enc = new TextEncoder();
  const notes = vault.notes.filter((n, i) => !n.trashed && (id == null || id === i) && (folder == null || n.folder === folder || n.folder.startsWith(folder + "/")));
  const out = [], seen = new Set();
  for (const n of notes) {
    const assets = new Map();
    for (const m of n.body.matchAll(/\.attachments\/([0-9a-f]{64}\.(?:png|jpg|gif|webp|svg))/g)) {
      const name = m[1];
      const data = await vault.loadBin(name);
      if (!data) continue;
      if (!seen.has(name)) { seen.add(name); out.push({ name: ".attachments/" + name, data }); }
      if (html) assets.set(name, `data:image/${MIME[name.split(".").pop()] || name.split(".").pop()};base64,${b64(data)}`);
    }
    const base = n.path.replace(/\.md$/i, "");
    if (html) out.push({ name: base + ".html", data: enc.encode(page(n.title, n.body, assets)) });
    else out.push({ name: n.path, data: enc.encode(vault.files.get(n.path)?.text ?? n.body) });
  }
  return out;
}

/** Share the files through the system share sheet, or download them. Returns what happened, for the toast. */
export async function deliver(files, label) {
  const stamp = new Date().toISOString().slice(0, 10);
  const single = files.length === 1;
  const type = (n) => (n.endsWith(".html") ? "text/html" : n.endsWith(".md") ? "text/markdown" : n.endsWith(".pdf") ? "application/pdf" : "application/octet-stream");
  let file;
  if (single) file = new File([files[0].data], files[0].name.split("/").pop(), { type: type(files[0].name) });
  else file = new File([zip(files)], `${(label || "Nib").replace(/[\\/:*?"<>|]+/g, "-")} ${stamp}.zip`, { type: "application/zip" });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: file.name }); return file.name; }
  } catch (e) {
    if (e?.name === "AbortError") return null;      // the user closed the share sheet
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement("a"), { href: url, download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return file.name;
}
