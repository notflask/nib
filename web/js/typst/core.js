// The Typst compiler (typst.ts, a WebAssembly build of the real compiler) and the batch compile on top of it.
// Normally loaded inside the worker (worker.js); engine.js falls back to loading it on the main thread if workers fail.
//
// A batch is any number of formulas sharing one text size, colour and preamble. They become the pages of one
// document, so the compiler runs once for all of them; splitPages() cuts the result back into one SVG per formula.
// If the document does not compile, the batch is halved until the formulas that fail are found, so one typo
// costs a few extra compiles instead of hiding every formula of the note.
import { MARK, splitPages, typstMessage } from "./svg.js";

export const OFFLINE = "nib:typst-offline";   // engine.js puts it into words

// The engine and its fonts are many megabytes. In the browser they are downloaded when first needed and kept in a
// cache of their own, which app updates leave alone: their names carry a hash of their content (see sw.template.js).
// Stored from here rather than by the service worker, which may not control the page yet on a first visit.
async function asset(url) {
  const cache = typeof __WEB__ !== "undefined" && __WEB__ ? await globalThis.caches?.open("nib-lazy").catch(() => null) : null;
  const hit = await cache?.match(url);
  if (hit) return hit;
  const res = await fetch(url).catch(() => null);
  // a server that answers a missing file with index.html must not get that cached as the engine
  if (!res?.ok || res.headers.get("content-type")?.startsWith("text/html")) throw new Error(OFFLINE);
  if (!cache) return res;
  try {
    await cache.put(url, res);   // resolves once the whole body has arrived
    return await cache.match(url);
  } catch {
    return fetch(url).catch(() => { throw new Error(OFFLINE); });   // no room to keep it, or the download broke off
  }
}

let typstP = null;
function typst() {
  return (typstP ||= (async () => {
    const [ts, comp, rend] = await Promise.all([
      import("@myriaddreamin/typst.ts"),
      import("@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm"),
      import("@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm"),
    ]);
    const $t = ts.$typst;
    // Fonts ship with the app: no download from a CDN (the app is offline-first and its CSP forbids it).
    // Everything is fetched before typst.ts sees any of it: a download that fails can be tried again later.
    const at = async (m) => asset(new URL((await m).default, import.meta.url).href);
    const fonts = Promise.all([
      import("../../fonts/typst/NewCMMath-Regular.otf"), import("../../fonts/typst/NewCM10-Regular.otf"), import("../../fonts/typst/NewCM10-Italic.otf"),
      import("../../fonts/typst/NewCM10-Bold.otf"), import("../../fonts/typst/NewCM10-BoldItalic.otf"), import("../../fonts/typst/DejaVuSansMono.ttf"),
    ].map(async (m) => new Uint8Array(await (await at(m)).arrayBuffer())));
    const [compiler, renderer, loaded] = await Promise.all([at(comp), at(rend), fonts]);
    $t.setCompilerInitOptions({ beforeBuild: [ts.loadFonts(loaded, { assets: false })], getModule: () => ({ module_or_path: compiler }) });
    $t.setRendererInitOptions({ getModule: () => ({ module_or_path: renderer }) });
    await $t.svg({ mainContent: "$x$" });   // instantiate both WebAssembly modules now
    return $t;
  })().catch((e) => { typstP = null; throw e; }));
}

export const warmUp = () => typst().then(() => true);

const head = ({ px, color }) =>
  `#set page(width: auto, height: auto, margin: 0pt, fill: none)\n#set text(size: ${px}pt, fill: rgb("${color}"))\n#set par(leading: 0pt, spacing: 0pt)\n`;

// Inline formulas start with a tiny box sitting on the baseline: the splitter finds it and measures the descent.
const body = ({ expr, display }) => display
  ? `$ ${expr} $`
  : `#box(width: 0.2pt, height: 0.2pt, fill: rgb("${MARK}"), baseline: 0pt)#h(-0.2pt)$${expr}$`;

/** Compiles one document holding `items` as pages. Resolves to page results, or throws the compiler's message. */
async function compile(group, items) {
  const $t = await typst();
  const src = head(group) + (group.preamble || "") + "\n" + items.map(body).join("\n#pagebreak()\n");
  let svg;
  try { svg = await $t.svg({ mainContent: src }); } catch (e) { throw new Error(typstMessage(e)); }
  const pages = splitPages(svg, { pad: Math.max(2, group.px * 0.3) });
  // A formula that opens a page of its own (#pagebreak, #set page) would shift every result after it.
  if (pages.length !== items.length) throw new Error(`Typst made ${pages.length} pages for ${items.length} formulas`);
  return pages;
}

/**
 * group: { px, color, preamble }, items: [{ expr, display }]
 * -> [{ svg, width, height, drop, pad } | { error }] in the same order.
 */
export async function compileBatch(group, items) {
  const pad = Math.max(2, group.px * 0.3);
  await typst();   // an engine that cannot load is not the formulas' fault: do not go hunting for the broken one
  const run = async (list) => {
    if (!list.length) return [];
    try {
      return (await compile(group, list)).map((p) => ({ ...p, pad }));
    } catch (e) {
      if (list.length === 1) return [{ error: e?.message || String(e) }];
      const mid = list.length >> 1;
      return [...await run(list.slice(0, mid)), ...await run(list.slice(mid))];
    }
  };
  return run(items);
}

const VECTOR = 0, PDF = 1;   // CompileFormatEnum of the compiler; it does not take the names

/**
 * A whole document as PDF (the PDF export). files: { "/img/name.png": Uint8Array } it may refer to.
 * -> { pdf, dropped: paths of pictures Typst cannot read (they are left out) }, or throws the compiler's message.
 */
export async function compilePdf(source, files = {}) {
  const $t = await typst();
  const compiler = await $t.getCompiler();
  const main = "/nib-export.typ";
  const run = async (text, format) => {
    compiler.addSource(main, text);
    try {
      const r = await compiler.compile({ mainFilePath: main, format, diagnostics: "unix" });
      // "unix" diagnostics are lines of "file:line:column: error: message"
      if (!r.result) throw new Error(String([].concat(r.diagnostics ?? [])[0] ?? "Typst error").replace(/^\S+:\d+:\d+: error: /, "").split("\n")[0]);
      return r.result;
    } finally { compiler.unmapShadow(main); }
  };
  const mapped = [], dropped = [];
  const map = (path, data) => { compiler.mapShadow(path, data); mapped.push(path); };
  try {
    for (const [path, data] of Object.entries(files)) {
      map(path, data);
      // one damaged picture must not stop the whole export: an empty frame takes its place
      try { await run(`#image("${path}")`, VECTOR); } catch {
        dropped.push(path);
        const blank = `/img/blank-${dropped.length}.svg`;
        map(blank, new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect x="1" y="1" width="118" height="38" fill="none" stroke="#888" stroke-dasharray="4"/></svg>'));
        source = source.replaceAll(`"${path}"`, `"${blank}"`);
      }
    }
    return { pdf: await run(source, PDF), dropped };
  } finally {
    for (const path of mapped) compiler.unmapShadow(path);
  }
}
