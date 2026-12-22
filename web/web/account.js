// Nib account in the browser: sign in with e-mail + password, then decrypt the Google Drive access the account carries.
// The blob is made by the desktop app (src-tauri/src/account.rs): argon2id(password, salt) -> ChaCha20-Poly1305, AAD "nib-secret-v1".
import { argon2id } from "hash-wasm";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";

const AAD = new TextEncoder().encode("nib-secret-v1");
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Same parameters as Rust's `Argon2::default()`: argon2id v1.3, 19 MiB, 2 passes, 1 lane, 32-byte key. */
export const deriveKey = (password, salt) =>
  argon2id({ password, salt, parallelism: 1, iterations: 2, memorySize: 19456, hashLength: 32, outputType: "binary" });

/** Decrypts the account's Google block. Throws a readable error when the password does not fit. */
export async function openBlock(blob, password) {
  let v;
  try { v = JSON.parse(blob); } catch { throw new Error("The stored Google access is unreadable"); }
  if (v.v !== 1) throw new Error("The stored Google access has an unknown format");
  const salt = b64(v.salt), nonce = b64(v.nonce), ct = b64(v.ct);
  if (nonce.length !== 12) throw new Error("The stored Google access is unreadable");
  const key = await deriveKey(password, salt);
  try {
    return JSON.parse(new TextDecoder().decode(chacha20poly1305(key, nonce, AAD).decrypt(ct)));
  } catch {
    throw new Error("The stored Google access does not match this password");
  }
}

async function call(path, { method = "GET", body, bytes, token } = {}) {
  const r = await fetch(path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(bytes ? { "Content-Type": "application/octet-stream" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : bytes || undefined,
  }).catch(() => { throw new Error("Cannot reach the Nib server. Check your connection."); });
  const v = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(v.error || `The Nib server answered ${r.status}`); e.status = r.status; throw e; }
  return v;
}

export const signIn = (email, password) => call("/v1/login", { method: "POST", body: { email, password } });
export const signOut = (token) => call("/v1/logout", { method: "POST", token }).catch(() => {});
export const usage = (token) => call("/v1/me", { token });
export const shareRequest = (token, method, path, { json, bytes } = {}) => call(path, { method, body: json || undefined, bytes, token });

/** The Google connection of the account, or null when the desktop app has not stored one. */
export async function googleOf(token, password) {
  let r;
  try { r = await call("/v1/secret", { token }); } catch (e) { if (e.status === 404) return null; throw e; }
  const g = await openBlock(r.blob, password);
  if (!g.refreshToken) throw new Error("The stored Google access is empty");
  return { clientId: g.clientId || "", clientSecret: g.clientSecret || "", refreshToken: g.refreshToken, email: g.email || "", name: g.name || "" };
}
