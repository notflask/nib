// The web side of the replace commands: matching in a worker with a time limit, writing on the page.
import * as core from "./replace-core.js";

const LIMIT = 6000;
let worker = null, sent = new Map(), sentFor = null, seq = 0, waiting = null, journal = null;

function stop(message) {
  worker?.terminate();
  worker = null;
  sent = new Map();
  waiting?.reject(new Error(message));
  waiting = null;
}

function run(vault, message) {
  // a newer request replaces the one still running
  if (waiting) stop("superseded");
  if (!worker) {
    const url = new URL(import.meta.url.includes("/chunks/") ? "../replace-worker.js" : "./replace-worker.js", import.meta.url);
    worker = new Worker(url, { type: "module", name: "replace" });
    worker.onmessage = ({ data }) => {
      if (data.id !== waiting?.id) return;
      const w = waiting;
      waiting = null;
      data.error ? w.reject(new Error(data.error)) : w.resolve(data.result);
    };
    worker.onerror = () => stop("The search worker failed to start");
  }
  if (sentFor !== vault.generation) { sent = new Map(); sentFor = vault.generation; }   // another vault: ids mean other notes
  const docs = vault.notes.map((n, id) => ({ id, title: n.title, folder: n.folder, front: n.front, modified: n.modified, trashed: n.trashed, body: n.trashed ? "" : n.body }));
  for (const d of docs) {
    if (sent.get(d.id) === d.body) d.body = undefined;
    else sent.set(d.id, d.body);
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stop("This pattern takes too long. Simplify it."), LIMIT);
    waiting = { id, resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } };
    worker.postMessage({ id, docs, ...message });
  });
}

export async function find(vault, options) {
  const result = await run(vault, { kind: "find", options });
  return { generation: vault.generation, ...result };
}

export async function apply(vault, { options, generation, items }) {
  if (generation !== vault.generation) throw new Error("vault changed");
  const changes = await run(vault, { kind: "plan", options, items });
  const { report, entries } = core.apply(vault, changes);
  if (entries.length) journal = { generation, entries };
  return report;
}

export function undo(vault) {
  if (journal?.generation !== vault.generation) throw new Error("nothing to undo");
  const { report, rest } = core.undo(vault, journal.entries);
  journal = rest.length ? { generation: journal.generation, entries: rest } : null;
  return report;
}
