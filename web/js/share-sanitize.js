// Allow-list sanitiser for shared pages. It runs twice: when the page is made, and again in the reader, where the
// decrypted content must be treated as hostile (anyone with an account can craft a link on this origin).
// Nothing is copied that is not named here: new nodes are built from the input, never moved over.

const HTML = "http://www.w3.org/1999/xhtml", SVG = "http://www.w3.org/2000/svg", MATH = "http://www.w3.org/1998/Math/MathML";
const set = (s) => new Set(s.split(" "));

const TAGS = {
  [HTML]: set("h1 h2 h3 h4 h5 h6 p br hr ul ol li dl dt dd blockquote pre code em strong b i u del s mark sub sup small kbd a img table thead tbody tfoot tr th td caption div span section figure figcaption input details summary"),
  [SVG]: set("svg g path rect circle ellipse line polyline polygon text tspan defs marker style title desc linearGradient radialGradient stop clipPath pattern mask use symbol textPath"),
  [MATH]: set("math semantics annotation mrow mi mn mo mtext mspace msup msub msubsup mfrac msqrt mroot munder mover munderover mtable mtr mtd mpadded mphantom mstyle menclose merror"),
};

const COMMON = set("class style aria-hidden aria-label role lang dir");
const ATTRS = {
  [HTML]: set("alt width height align colspan rowspan start value open data-lang data-eq-num"),
  [SVG]: set("id viewBox preserveAspectRatio xmlns width height x y x1 y1 x2 y2 dx dy rx ry cx cy r d points pathLength transform " +
    "fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit " +
    "opacity color font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline baseline-shift letter-spacing " +
    "marker-start marker-mid marker-end markerWidth markerHeight markerUnits refX refY orient offset stop-color stop-opacity " +
    "gradientUnits gradientTransform patternUnits patternContentUnits patternTransform clip-path clip-rule clipPathUnits mask maskUnits " +
    "vector-effect shape-rendering text-rendering lengthAdjust textLength startOffset version overflow"),
  [MATH]: set("display mathvariant mathsize mathcolor mathbackground stretchy fence separator lspace rspace width height depth voffset linethickness " +
    "columnalign columnspacing columnlines rowalign rowspacing rowlines frame framespacing accent accentunder displaystyle scriptlevel " +
    "minsize maxsize movablelimits symmetric largeop notation encoding"),
};

const MAX_NODES = 200_000, MAX_DEPTH = 200;

/** CSS that cannot fetch anything or escape: no escapes, no at-imports, `url()` only to ids of the same drawing. */
export function cleanCss(css) {
  if (/[\\<]|@import|@font-face|@namespace|expression\s*\(|javascript:|image-set|-moz-binding|behavior\s*:/i.test(css)) return null;
  if (/url\s*\(\s*(?!["']?#[\w:.-]*["']?\s*\))/i.test(css) || /(?<![\w-])(src|image|paint|element|cross-fade)\s*\(/i.test(css)) return null;
  return css;
}
const refOnly = (v) => /^#[\w:.-]+$/.test(v);
/** A link that may leave the page: absolute web or mail address, never back into the app's own origin. */
export function safeHref(href, ownOrigin = "") {
  const s = String(href || "");
  if (!/^(https?:\/\/|mailto:)/i.test(s) || /[\u0000-\u0020\u007f]/.test(s)) return null;
  if (/^mailto:/i.test(s)) return s;
  try {
    const u = new URL(s);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password && u.origin !== ownOrigin ? u.href : null;
  } catch { return null; }
}
const DATA_IMG = /^data:image\/(png|jpeg|gif|webp|svg\+xml)(;charset=utf-8)?(;base64)?,[^"<>\s]*$/i;

function attribute(ns, tag, name, value) {
  if (/^on/i.test(name)) return null;
  if (name === "style") return cleanCss(value);
  if (name === "class") return /^[\w -]*$/.test(value) ? value : value.split(/\s+/).filter((c) => /^[\w-]+$/.test(c)).join(" ");
  if (!COMMON.has(name) && !ATTRS[ns].has(name)) return null;
  if (name === "id") return /^[\w:.-]+$/.test(value) ? value : null;
  if (ns === SVG && /url\s*\(|\\/i.test(value) && cleanCss(value) === null) return null;
  return value;
}

/**
 * A copy of the children of `source` made in `doc`, holding only what is allowed. `origin`: the server's own origin,
 * links to it are dropped.
 */
export function sanitize(source, doc, { origin = "" } = {}) {
  let nodes = 0;
  const out = doc.createDocumentFragment();
  const stack = [];
  const push = (from, to, depth) => { for (let i = from.childNodes.length - 1; i >= 0; i--) stack.push([from.childNodes[i], to, depth]); };
  push(source, out, 0);
  while (stack.length) {
    const [node, parent, depth] = stack.pop();
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) break;
    if (node.nodeType === 3) { parent.appendChild(doc.createTextNode(node.nodeValue)); continue; }
    if (node.nodeType !== 1) continue;   // comments, processing instructions, CDATA
    const ns = node.namespaceURI, tag = node.localName;
    if (!Object.hasOwn(TAGS, ns) || !TAGS[ns].has(tag)) continue;   // dropped with everything inside
    if (ns === HTML && tag === "input" && node.getAttribute("type") !== "checkbox") continue;
    const el = doc.createElementNS(ns, tag);
    for (const a of Array.from(node.attributes)) {
      const name = a.localName || a.name;
      if (name === "href") {
        if (ns === HTML && tag === "a") {
          const href = safeHref(a.value, origin);
          if (href) { el.setAttribute("href", href); el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer nofollow"); }
        } else if (ns === SVG && /^(use|textPath|linearGradient|radialGradient|pattern)$/.test(tag) && refOnly(a.value)) el.setAttribute("href", a.value);
        continue;
      }
      if (name === "src") { if (ns === HTML && tag === "img" && DATA_IMG.test(a.value)) el.setAttribute("src", a.value); continue; }
      if (ns === MATH && name === "encoding" && a.value !== "application/x-tex") continue;
      const value = attribute(ns, tag, a.name, a.value);
      if (value !== null) el.setAttribute(a.name, value);
    }
    if (ns === HTML && tag === "img" && !el.getAttribute("src")) continue;
    if (ns === HTML && tag === "input") {
      el.setAttribute("type", "checkbox");
      el.setAttribute("disabled", "");
      if (node.getAttribute("checked") !== null) el.setAttribute("checked", "");
    }
    parent.appendChild(el);
    if (ns === SVG && tag === "style") {
      const css = cleanCss(node.textContent || "");
      if (css) el.appendChild(doc.createTextNode(css));
      continue;
    }
    push(node, el, depth + 1);
  }
  return out;
}
