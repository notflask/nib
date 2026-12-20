//! Nib account: register and sign in against the Nib server (e-mail + password) and sync the vault through it.
//!
//! The sync engine in `sync.rs` talks to a [`Remote`]; [`NibRemote`] is the one backed by the Nib server. Drive and the Nib
//! account are alternatives: Drive wins when both are connected, so a vault never has two remotes with different file ids.
//!
//! The session token lives in the private config file `account.json`. The password is sent once over HTTPS and never stored.

use std::collections::BTreeMap;
use std::time::Duration;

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
    enabled: bool,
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
        c.enabled = true;
        save(&c)?;
        crate::sync::force_now();
        Ok(json!({ "email": c.email }))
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
        let c = load();
        call(&c, reqwest::Method::POST, "/v1/password", Some(json!({ "current": current, "new": new })), Some(&c.token)).map(|_| ())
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn vault_names_are_made_safe() {
        // can't call open() without a signed-in config; check the escaping used for URLs instead
        assert_eq!(utf8_percent_encode("Notes/a b#c.md", PATH).to_string(), "Notes/a%20b%23c.md");
    }
}
