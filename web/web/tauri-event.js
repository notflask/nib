// Stand-in for @tauri-apps/api/event: a tiny in-page event bus (the backend emits "vault-changed" after a sync).
const handlers = new Map();
export async function listen(name, cb) {
  if (!handlers.has(name)) handlers.set(name, new Set());
  handlers.get(name).add(cb);
  return () => handlers.get(name)?.delete(cb);
}
export const once = listen;
export function emit(name, payload) {
  for (const cb of handlers.get(name) || []) { try { cb({ event: name, payload }); } catch (e) { console.error(e); } }
  return Promise.resolve();
}
