// Splits the SVG that Typst writes for a multi-page document into one small, self-contained SVG per page.
// Pure string work (no DOM), so it runs inside the compiler's worker and under plain node for tests.
//
// What goes, compared with the compiler's own output:
// - the two <style> blocks and the <script> (about 14 KB per formula; in a note they piled up in the document's styles),
// - the invisible text layer (one <foreignObject> per glyph), data-tid attributes and empty content hints,
// - every glyph, gradient or clip path the page does not use.
// What is measured: the inline baseline, from a 0.2pt marker box placed at the start of the line (fill MARK).

export const MARK = "#010203";

const TAG = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;

/** Top-level children of the root <svg>: [{ name, attrs, start, end, innerStart, innerEnd }]. */
function topLevel(svg) {
  const out = [];
  let depth = 0, cur = null;
  TAG.lastIndex = 0;
  for (let m; (m = TAG.exec(svg)); ) {
    if (m[0].startsWith("<!--")) continue;
    const [all, close, name, attrs, self] = m;
    const lower = name.toLowerCase();
    if (!close && (lower === "script" || lower === "style") && !self) {
      // raw text: jump to its end tag
      const endTag = svg.indexOf(`</${name}>`, TAG.lastIndex);
      const stop = endTag < 0 ? svg.length : endTag + name.length + 3;
      if (depth === 1) out.push({ name: lower, attrs, start: m.index, end: stop, innerStart: TAG.lastIndex, innerEnd: endTag < 0 ? svg.length : endTag });
      TAG.lastIndex = stop;
      continue;
    }
    if (close) {
      depth--;
      if (depth === 1 && cur) { cur.innerEnd = m.index; cur.end = m.index + all.length; out.push(cur); cur = null; }
      continue;
    }
    if (depth === 1) {
      const el = { name: lower, attrs, start: m.index, end: m.index + all.length, innerStart: m.index + all.length, innerEnd: m.index + all.length };
      if (self) out.push(el); else cur = el;
    }
    if (!self) depth++;
  }
  return out;
}

const attr = (attrs, name) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(attrs);
  return m ? m[1] : null;
};

/** id -> element source, for every direct child of the <defs> blocks. */
function collectDefs(svg, defsBlocks) {
  const map = new Map();
  for (const d of defsBlocks) {
    const wrapped = `<svg>${svg.slice(d.innerStart, d.innerEnd)}</svg>`;
    for (const el of topLevel(wrapped)) {
      const id = attr(el.attrs, "id");
      if (id) map.set(id, wrapped.slice(el.start, el.end));
    }
  }
  return map;
}

const REF = /(?:href="#|url\(#)([^")]+)/g;
const refsOf = (s) => [...s.matchAll(REF)].map((m) => m[1]);

// ── transforms: enough of SVG's grammar for what Typst writes (translate, scale, matrix) ──
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const ID = [1, 0, 0, 1, 0, 0];
function parseTransform(t) {
  let m = ID;
  if (!t) return m;
  for (const [, fn, args] of t.matchAll(/(translate|scale|matrix)\s*\(([^)]*)\)/g)) {
    const n = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (fn === "translate") m = mul(m, [1, 0, 0, 1, n[0] || 0, n[1] || 0]);
    else if (fn === "scale") m = mul(m, [n[0], 0, 0, n.length > 1 ? n[1] : n[0], 0, 0]);
    else if (n.length === 6) m = mul(m, n);
  }
  return m;
}

/** Bottom of the baseline marker in page coordinates, or null when the page has none (display formulas). */
function markerBottom(page) {
  const stack = [ID];
  TAG.lastIndex = 0;
  for (let m; (m = TAG.exec(page)); ) {
    if (m[0].startsWith("<!--")) continue;
    const [, close, name, attrs, self] = m;
    if (close) { if (stack.length > 1) stack.pop(); continue; }
    const here = mul(stack[stack.length - 1], parseTransform(attr(attrs, "transform")));
    if (name === "path" && attr(attrs, "fill") === MARK) {
      const nums = (attr(attrs, "d") || "").match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) || [];
      let bottom = -Infinity;
      for (let i = 0; i + 1 < nums.length; i += 2) bottom = Math.max(bottom, here[1] * nums[i] + here[3] * nums[i + 1] + here[5]);
      return Number.isFinite(bottom) ? bottom : null;
    }
    if (!self) stack.push(here);
  }
  return null;
}

/** Drops the text layer, ids that only the compiler's script uses, empty hints and the baseline marker. */
function slim(page) {
  return page
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/g, "")
    .replace(/\sdata-tid="[^"]*"/g, "")
    .replace(/<g class="typst-content-hint"[^>]*><\/g>/g, "")
    .replace(/<g transform="scale\(16,-16\)"><\/g>/g, "")
    .replace(new RegExp(`<path [^>]*fill="${MARK}"[^>]*/>`, "g"), "")
    .replace(/\s+xlink:href="[^"]*"/g, "");    // `href` is always written next to it
}

const fmt = (n) => String(Math.round(n * 1000) / 1000);

/**
 * Typst SVG (any number of pages) -> [{ svg, width, height, drop }], one per page.
 * `pad` (in SVG units) widens each page's view on every side: big operators and accents draw a little past the frame Typst reports.
 * `drop` is how far the page bottom lies below the text baseline (0 without a marker).
 */
export function splitPages(svg, { pad = 0 } = {}) {
  const kids = topLevel(svg);
  const defs = collectDefs(svg, kids.filter((k) => k.name === "defs"));
  const pages = kids.filter((k) => k.name === "g" && /class="typst-page"/.test(k.attrs));
  return pages.map((p) => {
    const width = Number(attr(p.attrs, "data-page-width")) || 0;
    const height = Number(attr(p.attrs, "data-page-height")) || 0;
    const raw = svg.slice(p.innerStart, p.innerEnd);
    const base = markerBottom(raw);
    const body = slim(raw);
    // the definitions this page needs, and those they need in turn (a gradient can point to another)
    const need = new Set(refsOf(body));
    for (const id of need) { const d = defs.get(id); if (d) for (const r of refsOf(d)) need.add(r); }
    const used = [...need].map((id) => defs.get(id)).filter(Boolean).map(slim).join("");
    const vb = [-pad, -pad, width + 2 * pad, height + 2 * pad].map(fmt).join(" ");
    const out = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${vb}" width="${fmt(width + 2 * pad)}" height="${fmt(height + 2 * pad)}">` +
      (used ? `<defs>${used}</defs>` : "") + body + "</svg>";
    return { svg: out, width, height, drop: base == null ? 0 : Math.max(0, height - base) };
  });
}

/** First line of a compiler error, without the Rust debug wrapping ("[SourceDiagnostic { …, message: "…", … }]"). */
export function typstMessage(e) {
  const first = Array.isArray(e) ? e[0] : e;
  const raw = typeof first === "string" ? first : first?.message || first?.diagnostics?.[0]?.message || String(first ?? "");
  const m = /message:\s*"((?:[^"\\]|\\.)*)"/.exec(raw);
  return (m ? m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\") : raw).split("\n")[0].slice(0, 160) || "Typst error";
}
