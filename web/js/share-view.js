// The reading page itself, inside a sandboxed frame: used by the reader and by the preview in the share dialog.
// The frame runs no scripts (no allow-scripts) and has its own, stricter policy on top of the page's. It keeps
// "same origin" only so this side can put the sanitised nodes in and size the frame; without scripts that grants the
// content nothing.
import { sanitize } from "./share-sanitize.js";

export const SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const shell = (css, lang, theme) => `<!doctype html><html lang="${esc(lang)}"${theme ? ` data-theme="${theme}"` : ""}><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src ${css.origin} 'unsafe-inline'; img-src data:; font-src ${css.origin}; form-action 'none'; base-uri 'none'">
<link rel="stylesheet" href="${esc(css.href)}"></head><body><main><article><header><h1 class="title"></h1><p class="when"></p></header><div class="doc"></div></article></main></body></html>`;

/**
 * Shows `page` ({ title, html }) in `frame`. `cssUrl`: reader.css. `when`: a line under the title. `fit`: size the
 * frame to its content (the reader scrolls the page itself). Resolves once the content is in.
 */
export function showPage(frame, page, { cssUrl, when = "", origin = location.origin, lang = "en", theme = "", fit = false, inert = false } = {}) {
  const url = new URL(cssUrl, location.href);
  // custom app schemes have no usable origin in a policy: name the file's scheme there
  const css = { href: url.href, origin: url.origin === "null" ? url.protocol : url.origin };
  frame.setAttribute("sandbox", SANDBOX);
  frame.setAttribute("referrerpolicy", "no-referrer");
  return new Promise((resolve) => {
    frame.addEventListener("load", () => {
      const doc = frame.contentDocument;
      const parsed = new DOMParser().parseFromString(String(page.html ?? ""), "text/html");   // inert: nothing loads or runs
      doc.querySelector(".title").textContent = String(page.title ?? "");
      doc.querySelector(".when").textContent = when;
      doc.querySelector(".doc").append(sanitize(parsed.body, doc, { origin }));
      if (inert) doc.body.classList.add("preview");
      if (fit) {
        const size = () => { frame.style.height = Math.min(1e6, Math.ceil(doc.querySelector("main").getBoundingClientRect().height)) + "px"; };
        new ResizeObserver(size).observe(doc.querySelector("main"));
        addEventListener("resize", size);
        size();
      }
      resolve(doc);
    }, { once: true });
    frame.srcdoc = shell(css, lang, theme);
  });
}
