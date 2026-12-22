// The format of a shared page: end-to-end encrypted with WebCrypto, the server only ever holds these bytes.
//
//   "NIBS" | version 1 | flags (1 = password) | PBKDF2 iterations u32 BE | salt 16 | nonce 12 | AES-256-GCM ciphertext + tag
//
// Content key = HKDF-SHA-256(link key [| PBKDF2-SHA-256(password, salt, iterations)], salt, "nib-share v1 key").
// Associated data = the header up to the nonce, then the share id: a ciphertext cannot be moved to another id, and the
// parameters cannot be changed. The 32-byte link key is in the URL fragment only.

export const ITERATIONS = 1_000_000;
const MAX_ITERATIONS = 5_000_000;   // a hostile envelope must not freeze the reader for minutes
const HEAD = 26, NONCE = 12;        // magic 4, version 1, flags 1, iterations 4, salt 16
const MAGIC = [78, 73, 66, 83, 1];  // "NIBS", 1
const enc = new TextEncoder(), dec = new TextDecoder("utf-8", { fatal: true });
const subtle = () => globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

export const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function fromB64url(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try { return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)); } catch { return null; }
}
export const newLinkKey = () => b64url(random(32));
export const validId = (id) => /^[A-Za-z0-9_-]{22}$/.test(id);
/** The key of a link fragment, or null. */
export const linkKey = (s) => { const k = fromB64url(String(s || "").replace(/^#/, "")); return k?.length === 32 ? k : null; };

/** Derives what opens a share. With a password this is the slow part; the result can be kept to update the page later. */
export async function derive(key, password, salt = random(16), iterations = ITERATIONS) {
  const raw = linkKey(key);
  if (!raw) throw new Error("bad link key");
  let extra = new Uint8Array(0);
  if (password) {
    const base = await subtle().importKey("raw", enc.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
    extra = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, 256));
  }
  const ikm = await subtle().importKey("raw", join(raw, extra), "HKDF", false, ["deriveBits"]);
  const bits = await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: enc.encode("nib-share v1 key") }, ikm, 256);
  return { bits: new Uint8Array(bits), salt, iterations: password ? iterations : 0 };
}

const aes = (bits, use) => subtle().importKey("raw", bits, "AES-GCM", false, [use]);
const aad = (head, id) => join(head.subarray(0, HEAD), enc.encode(id));

/** Encrypts `data` (any JSON value) for share `id`. `derived` comes from `derive`; a fresh nonce every time. */
export async function seal(data, id, derived) {
  const head = new Uint8Array(HEAD);
  head.set(MAGIC);
  head[5] = derived.iterations ? 1 : 0;
  new DataView(head.buffer).setUint32(6, derived.iterations);
  head.set(derived.salt, 10);
  const nonce = random(NONCE);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad(head, id) }, await aes(derived.bits, "encrypt"), enc.encode(JSON.stringify(data)));
  return join(head, nonce, new Uint8Array(ct));
}

/** Header of an envelope, or null when these bytes are not one. */
export function inspect(bytes) {
  if (bytes.length < HEAD + NONCE + 16 || MAGIC.some((b, i) => bytes[i] !== b) || bytes[5] > 1) return null;
  const iterations = new DataView(bytes.buffer, bytes.byteOffset).getUint32(6);
  const password = bytes[5] === 1;
  if (password ? iterations < 1 || iterations > MAX_ITERATIONS : iterations !== 0) return null;
  return { password, iterations, salt: bytes.slice(10, 26) };
}

/** Decrypts. Throws when the key or password is wrong or anything was changed. */
export async function open(bytes, id, key, password = "") {
  const head = inspect(bytes);
  if (!head) throw new Error("not a shared page");
  const d = await derive(key, head.password ? password : "", head.salt, head.iterations || ITERATIONS);
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: bytes.slice(HEAD, HEAD + NONCE), additionalData: aad(bytes, id) }, await aes(d.bits, "decrypt"), bytes.slice(HEAD + NONCE));
  return JSON.parse(dec.decode(plain));
}
