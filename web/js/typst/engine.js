// Main-thread side of the Typst formula engine: a cache, a queue and a worker.
//
// - Results are cached by everything that changes the picture (formula, block or inline, size, colour, definitions),
//   and a cached formula is placed synchronously: re-rendering a preview while typing costs no compile at all.
// - Missing formulas are queued, the newest request first (what the reader is looking at now), and sent to the
//   worker in batches of up to BATCH formulas that share a size and colour: one compile per batch.
// - Requests whose preview is gone by the time their turn comes are dropped unsent.
// - A batch that does not finish in time gets the worker ended and started anew (nothing inside it can interrupt
//   the compiler), then its formulas are tried one by one, so only the one that never finishes fails.
// - Each formula ends up as one small <img> of a self-contained SVG: a single DOM node, no stylesheet, no script,
//   nothing a formula could run, and no layout read to align it (the baseline is measured inside the worker).
import { i18nObject } from "../i18n.js";

export const TEXT = i18nObject("typst", { offline: "Typst is downloaded once, on first use. Connect to the internet, then open the note again." });
const OFFLINE = "nib:typst-offline";   // as core.js throws it
const readable = (message) => (message === OFFLINE ? TEXT.offline : message);

const BATCH = 48;
const CACHE_MAX = 1500;
const BATCH_MS = 15000, ONE_MS = 8000;   // generous: a first @preview package of the definitions downloads in here
const BROKEN = /^unreachable|recursive use of an object|out of memory/i;   // the compiler trapped: do not reuse it

const cache = new Map();     // key -> result ({ src, width, height, drop, pad } | { error })
const waiting = new Map();   // key -> { key, group, item, waiters: [{ resolve, alive }] }
let queue = [];              // keys, next first
let pumping = false;

// Formulas are typeset once, at BASE pt, and drawn at any text size by scaling the picture (it is vector art and
// Typst lays math out in proportion to the font size). So a heading, a slide or a plot label reuses what the
// note preview already typeset, and the size is not part of the cache key.
export const BASE = 16;
export const typstKey = (j) => JSON.stringify([j.preamble || "", j.color, j.display ? 1 : 0, j.expr]);
const groupKey = (j) => JSON.stringify([j.preamble || "", j.color]);

/** The cached result for a job, or undefined. Never compiles. */
export function peekTypst(job) {
  const key = typstKey(job);
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); }   // keep recently used entries
  return hit;
}

// ── transport: a module worker, or the same code on the main thread if workers are unavailable ──
let worker = null, workerBroken = false, seq = 0;
const calls = new Map();
function workerUrl() {
  // The worker is its own entry point next to app.js; this module may sit in chunks/ or next to it.
  return new URL(import.meta.url.includes("/chunks/") ? "../typst-worker.js" : "./typst-worker.js", import.meta.url);
}
function getWorker() {
  if (worker || workerBroken || typeof Worker === "undefined") return worker;
  try {
    worker = new Worker(workerUrl(), { type: "module", name: "typst" });
    worker.onmessage = (e) => {
      const c = calls.get(e.data?.id);
      if (!c) return;
      if (e.data.started) { c.timer = setTimeout(expire, c.ms, e.data.id); return; }
      clearTimeout(c.timer);
      calls.delete(e.data.id);
      e.data.ok ? c.resolve(e.data.result) : c.reject(new Error(readable(e.data.error)));
    };
    worker.onerror = (e) => {
      // The script itself failed to load or start: use the main thread from now on, and retry what was pending there.
      e.preventDefault?.();
      workerBroken = true; worker = null;
      const pending = [...calls.values()]; calls.clear();
      for (const c of pending) local(c.msg).then(c.resolve, c.reject);
    };
  } catch { workerBroken = true; worker = null; }
  return worker;
}
let coreP = null;
async function local(msg) {
  const core = await (coreP ||= import("./core.js"));
  const run = msg.type === "warm" ? core.warmUp() : msg.type === "pdf" ? core.compilePdf(msg.source, msg.files) : core.compileBatch(msg.group, msg.items);
  return run.catch((e) => { throw new Error(readable(e?.message || String(e))); });
}
/** Ends the worker; whatever else was waiting on it goes to a new one. */
function restart() {
  worker?.terminate();
  worker = null;
  const pending = [...calls]; calls.clear();
  for (const [, c] of pending) { clearTimeout(c.timer); call(c.msg, c.ms).then(c.resolve, c.reject); }
}
function expire(id) {
  const c = calls.get(id);
  if (!c) return;
  calls.delete(id);
  restart();
  c.reject(Object.assign(new Error("Typst took too long"), { timeout: true }));
}
function call(msg, ms = BATCH_MS) {
  const w = getWorker();
  if (!w) return local(msg);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    calls.set(id, { resolve, reject, msg, ms });
    w.postMessage({ id, ...msg });
  });
}

/** Starts the compiler in the background: the first formula otherwise waits for it (a second or two, once). */
let warmed = null;
export function warmUpTypst() {
  return (warmed ||= call({ type: "warm" }).catch(() => { warmed = null; }));
}

/** A whole document as PDF: see compilePdf in core.js. */
export const typstPdf = (source, files) => call({ type: "pdf", source, files });

/** One batch; if it runs out of time, each formula on its own with a limit of its own. */
async function batch(group, items) {
  try {
    const results = await call({ type: "batch", group, items }, items.length > 1 ? BATCH_MS : ONE_MS);
    if (worker && results.some((r) => BROKEN.test(r.error || ""))) restart();
    return results;
  } catch (e) {
    if (!e.timeout) throw e;
    if (items.length === 1) return [{ error: e.message }];
    const out = [];
    for (const item of items) out.push(...await batch(group, [item]));
    return out;
  }
}

// ── queue ──
function remember(key, r) {
  cache.set(key, r);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}
const toSrc = (svg) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    await new Promise((r) => setTimeout(r, 0));   // let the whole render queue its formulas first
    while (queue.length) {
      // drop requests nobody waits for any more
      queue = queue.filter((k) => {
        const w = waiting.get(k);
        if (!w) return false;
        w.waiters = w.waiters.filter((x) => { if (x.alive()) return true; x.resolve(undefined); return false; });
        if (!w.waiters.length) { waiting.delete(k); return false; }
        return true;
      });
      if (!queue.length) break;
      const g = waiting.get(queue[0]).group;
      const take = [];
      for (const k of queue) { if (waiting.get(k).group === g) take.push(k); if (take.length >= BATCH) break; }
      const taken = new Set(take);
      queue = queue.filter((k) => !taken.has(k));
      const jobs = take.map((k) => waiting.get(k));
      const first = jobs[0].item;
      let results;
      try {
        results = await batch({ px: BASE, color: first.color, preamble: first.preamble || "" }, jobs.map((j) => ({ expr: j.item.expr, display: !!j.item.display })));
      } catch (e) {
        results = jobs.map(() => ({ error: e?.message || String(e), transient: true }));
      }
      jobs.forEach((j, i) => {
        const r = results[i] || { error: "Typst error" };
        const out = r.error ? { error: r.error } : { src: toSrc(r.svg), width: r.width, height: r.height, drop: r.drop, pad: r.pad };
        if (!r.transient) remember(j.key, out);   // a failed start is retried next time, a formula error is not
        waiting.delete(j.key);
        for (const x of j.waiters) x.resolve(out);
      });
    }
  } finally {
    pumping = false;
    if (queue.length) pump();
  }
}

/**
 * Typesets formulas. jobs: [{ expr, display, px, color, preamble }], most urgent first (px only matters when drawing).
 * Returns one promise per job, resolving to the result, or to undefined if `alive()` turned false before it was sent.
 * `urgent` puts these jobs ahead of everything already queued (a fresh preview); otherwise they queue behind.
 */
export function requestTypst(jobs, { alive = () => true, urgent = true } = {}) {
  const fresh = [];
  const promises = jobs.map((job) => {
    const hit = peekTypst(job);
    if (hit) return Promise.resolve(hit);
    const key = typstKey(job);
    return new Promise((resolve) => {
      let w = waiting.get(key);
      if (!w) { w = { key, group: groupKey(job), item: job, waiters: [] }; waiting.set(key, w); }
      w.waiters.push({ resolve, alive });
      fresh.push(key);
    });
  });
  if (fresh.length) {
    const front = new Set(fresh);
    queue = urgent ? [...new Set(fresh), ...queue.filter((k) => !front.has(k))] : [...queue.filter((k) => !front.has(k)), ...new Set(fresh)];
    pump();
  }
  return promises;
}

export const renderTypst = (job) => requestTypst([job], { urgent: false })[0];

/**
 * An <img> for a result. Inline images sit on the text baseline; the padding around the ink is cancelled by margins.
 * `lazy` (the note preview): off-screen formulas are fetched and decoded only as they come near the viewport; their size
 * is set already, so nothing moves. Slides load theirs at once, decoded before they paint, so a slide never shows a gap.
 * The element is built once per result and cloned after that.
 */
export function typstImage(r, expr, display, { lazy = false, px = BASE } = {}) {
  let byKind = protos.get(r);
  if (!byKind) protos.set(r, (byKind = new Map()));
  const k = Math.round((px / BASE) * 1000) / 1000;
  const kind = (lazy ? "lazy " : "eager ") + k;
  let proto = byKind.get(kind);
  if (!proto) {
    proto = document.createElement("img");
    // loading and decoding come before src: a copy starts (or defers) its load by them
    proto.loading = lazy ? "lazy" : "eager";
    proto.decoding = lazy ? "async" : "sync";
    proto.className = "pv-typst";
    proto.alt = expr;
    proto.draggable = false;
    // Block formulas may shrink to fit (aspect ratio kept).
    const w = (r.width + 2 * r.pad) * k, h = (r.height + 2 * r.pad) * k;
    proto.style.width = `${w.toFixed(2)}px`;
    if (display) proto.style.aspectRatio = `${w.toFixed(2)} / ${h.toFixed(2)}`; else proto.style.height = `${h.toFixed(2)}px`;
    proto.style.setProperty("--ty-pad", `${(r.pad * k).toFixed(2)}px`);
    if (!display) proto.style.setProperty("--ty-drop", `${(r.drop * k).toFixed(2)}px`);
    proto.src = r.src;
    byKind.set(kind, proto);
  }
  return proto.cloneNode(false);
}
const protos = new WeakMap();   // result -> Map(kind and scale -> <img> to clone)

export const typstStats = () => ({ cached: cache.size, queued: queue.length, worker: !!worker && !workerBroken });
