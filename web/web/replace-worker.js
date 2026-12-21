// Runs the matching of replace-core.js off the page. Note texts are kept between requests: only changed ones are sent.
import { find, plan } from "./replace-core.js";

const bodies = new Map();
self.onmessage = ({ data }) => {
  const { id, kind, options, docs, items } = data;
  try {
    for (const d of docs) {
      if (d.body === undefined) d.body = bodies.get(d.id);
      else bodies.set(d.id, d.body);
    }
    self.postMessage({ id, result: kind === "find" ? find(docs, options) : plan(docs, options, items) });
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
