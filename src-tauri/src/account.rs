//! Nib account: register and sign in against the Nib server (e-mail + password) and sync the vault through it.
//!
//! The sync engine in `sync.rs` talks to a [`Remote`]; [`NibRemote`] is the one backed by the Nib server. Drive and the Nib
//! account are alternatives: Drive wins when both are connected, so a vault never has two remotes with different file ids.
//!
//! The session token lives in the private config file `account.json`. The password is sent once over HTTPS and never stored.

use std::collections::BTreeMap;
use std::time::Duration;

use argon2::Argon2;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};

use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{State, Window};

use crate::sync::{Remote, RemoteFile};

type Res<T> = Result<T, String>;

const DEFAULT_SERVER: &str = "https://nib.skyba.dev";
/// Everything except unreserved characters and `/` is escaped in file paths.
const PATH: &AsciiSet = &CONTROLS.add(b' ').add(b'"').add(b'#').add(b'%').add(b'<').add(b'>').add(b'?').add(b'`').add(b'{').add(b'}').add(b'\\').add(b'^').add(b'|').add(b'[').add(b']');

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct Config {
    /// Empty: the default server. Only `https://` (or `http://` for localhost) is accepted.
    server: String,
    token: String,
    email: String,
    /// Sync notes through the Nib server (off by default: the notes live in Google Drive).
    enabled: bool,
    /// Key (base64) derived from the password, and its salt. Lets this device re-encrypt the Google access without the password.
    key: String,
    salt: String,
}

fn path() -> Option<std::path::PathBuf> {
    crate::sync::config_dir().map(|d| d.join("account.json"))
}

fn load() -> Config {
    path().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn save(c: &Config) -> Res<()> {
    let p = path().ok_or("No config directory")?;
    crate::mcp::atomic(&p, &serde_json::to_vec(c).map_err(|e| e.to_string())?)
}

/// Validated base URL without a trailing slash.
fn base_url(c: &Config) -> Res<String> {
    let mut url = c.server.trim().to_owned();
    if url.is_empty() {
        #[cfg(debug_assertions)]
        if let Ok(v) = std::env::var("NIB_SERVER") {
            url = v;
        }
    }
    if url.is_empty() {
        url = DEFAULT_SERVER.into();
    }
    let url = url.trim_end_matches('/').to_owned();
    let local = ["http://localhost", "http://127.0.0.1", "http://[::1]"].iter().any(|p| url.starts_with(p));
    if !url.starts_with("https://") && !local {
        return Err("The server address must start with https://".into());
    }
    Ok(url)
}

fn client() -> Res<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .user_agent("Nib")
        .timeout(Duration::from_secs(60))
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

/// Reads `{"error": "..."}` from a failed reply, falls back to the status line.
fn failure(res: reqwest::blocking::Response) -> String {
    let status = res.status();
    let msg = res.json::<Value>().ok().and_then(|v| v["error"].as_str().map(str::to_owned));
    msg.unwrap_or_else(|| format!("The server answered {status}"))
}

fn call(c: &Config, method: reqwest::Method, route: &str, body: Option<Value>, token: Option<&str>) -> Res<Value> {
    let mut req = client()?.request(method, format!("{}{route}", base_url(c)?));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req.send().map_err(|e| format!("Cannot reach the Nib server ({})", e.without_url()))?;
    if !res.status().is_success() {
        return Err(failure(res));
    }
    res.json::<Value>().map_err(|e| e.to_string())
}

/// Signed in and sync switched on.
pub fn active() -> bool {
    let c = load();
    c.enabled && !c.token.is_empty()
}

// ── the Remote for the sync engine ──────────────────────

pub struct NibRemote {
    http: reqwest::blocking::Client,
    files: String,
    token: String,
}

/// Opens the remote for `vault` (folder name) and returns it with the key that identifies this account in the per-vault state.
pub fn open(vault: &str) -> Res<(NibRemote, String)> {
    let c = load();
    if c.token.is_empty() {
        return Err("Not signed in to Nib".into());
    }
    let name: String = vault.chars().map(|ch| if ch.is_ascii_alphanumeric() || "._- ".contains(ch) { ch } else { '_' }).collect();
    let name = name.trim_start_matches('.');
    let name = if name.is_empty() { "Vault" } else { &name[..name.len().min(64)] };
    let files = format!("{}/v1/vaults/{}/files", base_url(&c)?, utf8_percent_encode(name, PATH));
    Ok((NibRemote { http: client()?, files, token: c.token.clone() }, format!("nib:{}@{}", c.email, base_url(&c)?)))
}

impl NibRemote {
    fn url(&self, rel: &str) -> String {
        format!("{}/{}", self.files, utf8_percent_encode(rel, PATH))
    }
    fn send(&self, req: reqwest::blocking::RequestBuilder) -> Res<reqwest::blocking::Response> {
        let res = req.bearer_auth(&self.token).send().map_err(|e| format!("Cannot reach the Nib server ({})", e.without_url()))?;
        if res.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Err("Your Nib session expired. Sign in again.".into());
        }
        if !res.status().is_success() {
            return Err(failure(res));
        }
        Ok(res)
    }
    fn put(&self, rel: &str, data: &[u8]) -> Res<RemoteFile> {
        let v: Value = self.send(self.http.put(self.url(rel)).body(data.to_vec()))?.json().map_err(|e| e.to_string())?;
        Ok(RemoteFile { id: rel.to_owned(), md5: v["md5"].as_str().unwrap_or_default().to_owned() })
    }
}

impl Remote for NibRemote {
    fn list(&mut self) -> Res<BTreeMap<String, RemoteFile>> {
        let v: Value = self.send(self.http.get(&self.files))?.json().map_err(|e| e.to_string())?;
        let mut out = BTreeMap::new();
        for f in v["files"].as_array().ok_or("Unexpected reply from the Nib server")? {
            if let (Some(p), Some(m)) = (f["path"].as_str(), f["md5"].as_str()) {
                out.insert(p.to_owned(), RemoteFile { id: p.to_owned(), md5: m.to_owned() });
            }
        }
        Ok(out)
    }
    fn create(&mut self, rel: &str, data: &[u8]) -> Res<RemoteFile> {
        self.put(rel, data)
    }
    fn update(&mut self, id: &str, data: &[u8]) -> Res<RemoteFile> {
        self.put(id, data)
    }
    fn download(&mut self, id: &str) -> Res<Vec<u8>> {
        Ok(self.send(self.http.get(self.url(id)))?.bytes().map_err(|e| e.to_string())?.to_vec())
    }
    fn trash(&mut self, id: &str) -> Res<()> {
        self.send(self.http.delete(self.url(id))).map(|_| ())
    }
}

// ── the Google Drive access carried by the account ──────
//
// The account stores one opaque block on the server: the Google connection, encrypted on the device with a key derived from the
// account password (argon2id + ChaCha20-Poly1305). The server never sees the password or the plaintext. Every device that signs
// in decrypts it and is connected to Google Drive without another Google sign-in.

const AAD: &[u8] = b"nib-secret-v1";

fn derive(password: &str, salt: &[u8]) -> Res<[u8; 32]> {
    let mut key = [0u8; 32];
    Argon2::default().hash_password_into(password.as_bytes(), salt, &mut key).map_err(|e| e.to_string())?;
    Ok(key)
}

fn random<const N: usize>() -> Res<[u8; N]> {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(b)
}

fn seal(key: &[u8; 32], salt: &[u8], plain: &[u8]) -> Res<String> {
    let nonce = random::<12>()?;
    let ct = ChaCha20Poly1305::new(Key::from_slice(key))
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: plain, aad: AAD })
        .map_err(|_| "Could not encrypt the Google access")?;
    Ok(json!({ "v": 1, "salt": B64.encode(salt), "nonce": B64.encode(nonce), "ct": B64.encode(ct) }).to_string())
}

/// Decrypts a block with a key (the salt inside the block is returned so the caller can keep using the same key).
fn open_block(blob: &str, key_for: impl FnOnce(&[u8]) -> Res<[u8; 32]>) -> Res<(Vec<u8>, [u8; 32], Vec<u8>)> {
    let v: Value = serde_json::from_str(blob).map_err(|_| "The stored Google access is unreadable")?;
    let part = |k: &str| B64.decode(v[k].as_str().unwrap_or_default()).map_err(|_| "The stored Google access is unreadable".to_string());
    let (salt, nonce, ct) = (part("salt")?, part("nonce")?, part("ct")?);
    if v["v"] != 1 || nonce.len() != 12 {
        return Err("The stored Google access has an unknown format".into());
    }
    let key = key_for(&salt)?;
    let plain = ChaCha20Poly1305::new(Key::from_slice(&key))
        .decrypt(Nonce::from_slice(&nonce), Payload { msg: &ct, aad: AAD })
        .map_err(|_| "The stored Google access does not match this password")?;
    Ok((plain, key, salt))
}

fn stored_key(c: &Config) -> Option<([u8; 32], Vec<u8>)> {
    let key: [u8; 32] = B64.decode(&c.key).ok()?.try_into().ok()?;
    let salt = B64.decode(&c.salt).ok()?;
    (!salt.is_empty()).then_some((key, salt))
}

/// Uploads the local Google connection, encrypted. No-op without a key or without a Google connection.
fn push(c: &Config) -> Res<()> {
    let (Some((key, salt)), Some(g)) = (stored_key(c), crate::sync::google_export()) else { return Ok(()) };
    let blob = seal(&key, &salt, g.to_string().as_bytes())?;
    call(c, reqwest::Method::PUT, "/v1/secret", Some(json!({ "blob": blob })), Some(&c.token)).map(|_| ())
}

/// After connecting Google on this device: hand the connection to the account (best effort, in the background).
pub(crate) fn push_google() {
    let c = load();
    if c.token.is_empty() {
        return;
    }
    std::thread::spawn(move || {
        let _ = push(&c);
    });
}

/// After signing out of Google (which revokes the token): remove the now useless copy.
pub(crate) fn clear_google() {
    let c = load();
    if c.token.is_empty() {
        return;
    }
    std::thread::spawn(move || {
        let _ = call(&c, reqwest::Method::DELETE, "/v1/secret", None, Some(&c.token));
    });
}

/// Right after signing in: take over the Google access stored in the account, or store this device's.
/// Returns "adopted", "pushed", "none" or "unreadable".
fn after_sign_in(c: &mut Config, password: &str) -> Res<&'static str> {
    let remote = match call(c, reqwest::Method::GET, "/v1/secret", None, Some(&c.token)) {
        Ok(v) => v["blob"].as_str().map(str::to_owned),
        Err(e) if e.contains("Nothing stored") => None,
        Err(e) => return Err(e),
    };
    let local = crate::sync::google_export().is_some();
    let adopt = match (&remote, local) {
        (Some(blob), false) => match open_block(blob, |salt| derive(password, salt)) {
            Ok((plain, key, salt)) => {
                let v: Value = serde_json::from_slice(&plain).map_err(|_| "The stored Google access is unreadable")?;
                crate::sync::google_import(&v)?;
                c.key = B64.encode(key);
                c.salt = B64.encode(salt);
                Some("adopted")
            }
            Err(_) => Some("unreadable"),
        },
        _ => None,
    };
    if let Some(done) = adopt {
        return Ok(done);
    }
    // Nothing to adopt (or this device already has Google): this device's access becomes the account's.
    let salt = random::<16>()?;
    c.key = B64.encode(derive(password, &salt)?);
    c.salt = B64.encode(salt);
    if local {
        save(c)?;
        push(c)?;
        return Ok("pushed");
    }
    Ok("none")
}

// ── commands (main window only) ─────────────────────────

fn only_main(w: &Window) -> Res<()> {
    if w.label() == "main" { Ok(()) } else { Err("not allowed".into()) }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn account_status(window: Window) -> Res<Value> {
    only_main(&window)?;
    let c = load();
    Ok(json!({ "signedIn": !c.token.is_empty(), "email": c.email, "enabled": c.enabled, "server": base_url(&c).unwrap_or_default() }))
}

async fn sign_in(route: &'static str, email: String, password: String) -> Res<Value> {
    blocking(move || {
        let mut c = load();
        let v = call(&c, reqwest::Method::POST, route, Some(json!({ "email": email, "password": password })), None)?;
        c.token = v["token"].as_str().ok_or("Unexpected reply from the Nib server")?.to_owned();
        c.email = v["email"].as_str().unwrap_or(&email).to_owned();
        c.enabled = false;
        save(&c)?;
        let google = after_sign_in(&mut c, &password);
        save(&c)?;
        crate::sync::force_now();
        Ok(json!({ "email": c.email, "google": google.unwrap_or("none") }))
    })
    .await
}

#[tauri::command]
pub async fn account_register(window: Window, email: String, password: String) -> Res<Value> {
    only_main(&window)?;
    sign_in("/v1/register", email, password).await
}

#[tauri::command]
pub async fn account_login(window: Window, email: String, password: String) -> Res<Value> {
    only_main(&window)?;
    sign_in("/v1/login", email, password).await
}

fn forget(app: &State<crate::App>) {
    let c = load();
    let _ = save(&Config { server: c.server, ..Default::default() });
    if let Ok(v) = app.vault.lock() {
        crate::sync::forget_vault_state(&v.root);
    }
}

#[tauri::command]
pub async fn account_logout(window: Window, app: State<'_, crate::App>) -> Res<()> {
    only_main(&window)?;
    let c = load();
    if !c.token.is_empty() {
        // Best effort: signing out must work offline too.
        let _ = blocking(move || call(&c, reqwest::Method::POST, "/v1/logout", None, Some(&c.token)).map(|_| ())).await;
    }
    forget(&app);
    Ok(())
}

#[tauri::command]
pub fn account_set_enabled(window: Window, enabled: bool) -> Res<()> {
    only_main(&window)?;
    let mut c = load();
    if c.token.is_empty() {
        return Err("Not signed in to Nib".into());
    }
    c.enabled = enabled;
    save(&c)?;
    if enabled {
        crate::sync::force_now();
    }
    Ok(())
}

#[tauri::command]
pub async fn account_change_password(window: Window, current: String, new: String) -> Res<()> {
    only_main(&window)?;
    blocking(move || {
        let mut c = load();
        call(&c, reqwest::Method::POST, "/v1/password", Some(json!({ "current": current, "new": new })), Some(&c.token))?;
        // The Google access is encrypted with the password: encrypt it again with the new one.
        let salt = random::<16>()?;
        c.key = B64.encode(derive(&new, &salt)?);
        c.salt = B64.encode(salt);
        save(&c)?;
        push(&c)
    })
    .await
}

#[tauri::command]
pub async fn account_delete(window: Window, app: State<'_, crate::App>, password: String) -> Res<()> {
    only_main(&window)?;
    blocking(move || {
        let c = load();
        call(&c, reqwest::Method::DELETE, "/v1/account", Some(json!({ "password": password })), Some(&c.token)).map(|_| ())
    })
    .await?;
    forget(&app);
    Ok(())
}

/// Storage in use, fetched on demand (needs the network).
#[tauri::command]
pub async fn account_usage(window: Window) -> Res<Value> {
    only_main(&window)?;
    blocking(|| {
        let c = load();
        call(&c, reqwest::Method::GET, "/v1/me", None, Some(&c.token))
    })
    .await
}

/// The share routes of the server, and nothing else: the window's page cannot reach the network itself.
fn share_route(method: &str, path: &str) -> Res<reqwest::Method> {
    let id = |s: &str| s.len() == 22 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_');
    let parts: Vec<&str> = path.strip_prefix("/v1/shares").ok_or("not allowed")?.split('/').collect();
    match (method, parts.as_slice()) {
        ("GET", [""]) => Ok(reqwest::Method::GET),
        ("POST", [""]) => Ok(reqwest::Method::POST),
        ("PUT", ["", i]) if id(i) => Ok(reqwest::Method::PUT),
        ("DELETE", ["", i]) if id(i) => Ok(reqwest::Method::DELETE),
        ("POST", ["", i, "expiry"]) if id(i) => Ok(reqwest::Method::POST),
        _ => Err("not allowed".into()),
    }
}

/// Share management for the app (see `web/js/share-api.js`). `data`: the encrypted page, base64. It is encrypted by the
/// frontend; the key never comes here.
#[tauri::command]
pub async fn share_request(window: Window, method: String, path: String, json: Option<Value>, data: Option<String>) -> Res<Value> {
    only_main(&window)?;
    let method = share_route(&method, &path)?;
    blocking(move || {
        let c = load();
        if c.token.is_empty() {
            return Err("Not signed in to Nib".into());
        }
        let mut req = client()?.request(method, format!("{}{path}", base_url(&c)?)).bearer_auth(&c.token);
        if let Some(j) = json {
            req = req.json(&j);
        }
        if let Some(d) = data {
            req = req.header("content-type", "application/octet-stream").body(B64.decode(d).map_err(|e| e.to_string())?);
        }
        let res = req.send().map_err(|e| format!("Cannot reach the Nib server ({})", e.without_url()))?;
        if !res.status().is_success() {
            return Err(failure(res));
        }
        res.json::<Value>().map_err(|e| e.to_string())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_share_routes_are_forwarded() {
        let id = "AbCdEfGhIjKlMnOpQrStUv";
        assert!(share_route("GET", "/v1/shares").is_ok());
        assert!(share_route("PUT", &format!("/v1/shares/{id}")).is_ok());
        assert!(share_route("POST", &format!("/v1/shares/{id}/expiry")).is_ok());
        for (m, p) in [("GET", "/v1/secret"), ("DELETE", "/v1/account"), ("DELETE", "/v1/shares"), ("PUT", "/v1/shares/../secret"), ("GET", "/v1/shares?x"), ("PUT", "/v1/shares/short"), ("GET", "/v1/sharesX")] {
            assert!(share_route(m, p).is_err(), "{m} {p}");
        }
    }

    #[test]
    fn server_address_must_be_https_or_local() {
        let mk = |s: &str| Config { server: s.into(), ..Default::default() };
        assert!(base_url(&mk("http://evil.example")).is_err());
        assert!(base_url(&mk("ftp://x")).is_err());
        assert_eq!(base_url(&mk("https://nib.example/")).unwrap(), "https://nib.example");
        assert!(base_url(&mk("http://127.0.0.1:8787")).is_ok());
        assert_eq!(base_url(&mk("")).unwrap(), DEFAULT_SERVER);
    }

    #[test]
    fn google_access_round_trips_and_needs_the_right_password() {
        let salt = [7u8; 16];
        let key = derive("correct horse battery", &salt).unwrap();
        let blob = seal(&key, &salt, br#"{"refreshToken":"abc"}"#).unwrap();
        assert!(!blob.contains("abc"));
        let (plain, k2, s2) = open_block(&blob, |s| derive("correct horse battery", s)).unwrap();
        assert_eq!(plain, br#"{"refreshToken":"abc"}"#);
        assert_eq!((k2, s2), (key, salt.to_vec()));
        assert!(open_block(&blob, |s| derive("another password!", s)).is_err());
        let mut broken: Value = serde_json::from_str(&blob).unwrap();
        broken["ct"] = json!(B64.encode(b"tampered tampered tampered"));
        assert!(open_block(&broken.to_string(), |s| derive("correct horse battery", s)).is_err());
        assert!(open_block("not json", |s| derive("x", s)).is_err());
    }

    /// The web version decrypts the same blob in the browser. `scripts/fixtures/google-blob.json` was written by this
    /// test (`NIB_WRITE_FIXTURE=1 cargo test fixture`) and is checked by both sides, so the formats cannot drift apart.
    #[test]
    fn fixture_is_readable_by_both_sides() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/fixtures/google-blob.json");
        let plain = br#"{"clientId":"cid","clientSecret":"sec","refreshToken":"refresh-123","email":"me@example.com","name":"Me"}"#;
        if std::env::var_os("NIB_WRITE_FIXTURE").is_some() {
            let salt = [7u8; 16];
            let key = derive("web fixture password", &salt).unwrap();
            let blob = seal(&key, &salt, plain).unwrap();
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, blob).unwrap();
        }
        let blob = std::fs::read_to_string(&path).unwrap();
        let (got, _, _) = open_block(&blob, |s| derive("web fixture password", s)).unwrap();
        assert_eq!(got, plain);
    }

    #[test]
    fn vault_names_are_made_safe() {
        // can't call open() without a signed-in config; check the escaping used for URLs instead
        assert_eq!(utf8_percent_encode("Notes/a b#c.md", PATH).to_string(), "Notes/a%20b%23c.md");
    }
}
