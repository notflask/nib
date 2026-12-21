// Web Worker that owns the Typst compiler, so typesetting never blocks typing, scrolling or slide changes.
// Messages in:  { id, type: "warm" } | { id, type: "batch", group, items }
//              | { id, type: "pdf", source, files }
// Messages out: { id, started: true } before a batch is compiled (engine.js times it from then), and
//              { id, ok: true, result } | { id, ok: false, error }
import { compileBatch, compilePdf, warmUp } from "./core.js";

let chain = Promise.resolve();   // one compile at a time: the compiler is a single instance
self.onmessage = (e) => {
  const { id, type, group, items, source, files } = e.data || {};
  chain = chain.then(async () => {
    try {
      if (type === "batch") { await warmUp(); self.postMessage({ id, started: true }); }   // loading does not count
      const result = type === "warm" ? await warmUp() : type === "pdf" ? await compilePdf(source, files) : await compileBatch(group, items);
      self.postMessage({ id, ok: true, result });
    } catch (err) {
      self.postMessage({ id, ok: false, error: err?.message || String(err) });
    }
  });
};
