//! Google Drive sync.
//!
//! * Sign-in: OAuth 2.0 for installed apps (PKCE, loopback redirect). Scope `drive.file`: the app only sees files
//!   it created itself, in a folder `Nib/<vault name>` on the user's Drive.
//! * Engine: three-way comparison between the local vault, Drive and the state of the last successful sync.
//!   Local edits upload, Drive edits download, edits on both sides keep the local file and save the Drive version
//!   next to it as a conflict copy. Deletions propagate (Drive: trash, local: the vault's `.trash`), with a brake
//!   against mass deletion.
//! * The engine talks to a [`Remote`], so it is tested against an in-memory fake and never needs Google.
//!
//! Only `*.md` notes and `.attachments/*` images are synced. Tokens live in the private config file `sync.json`.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State, Window};

type Res<T> = Result<T, String>;

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const API_URL: &str = "https://www.googleapis.com/drive/v3";
const UPLOAD_URL: &str = "https://www.googleapis.com/upload/drive/v3";

/// Debug builds can point the Drive calls at a local mock (`NIB_DRIVE_MOCK=http://127.0.0.1:PORT`) for testing.
fn base(real: &'static str, tail: &str) -> String {
    #[cfg(debug_assertions)]
    if let Ok(m) = std::env::var("NIB_DRIVE_MOCK") {
        return format!("{}{tail}", m.trim_end_matches('/'));
    }
    let _ = tail;
    real.to_owned()
}
fn api() -> String { base(API_URL, "/drive/v3") }
fn upload() -> String { base(UPLOAD_URL, "/upload/drive/v3") }
const SCOPE: &str = "openid email profile https://www.googleapis.com/auth/drive.file";
const FOLDER: &str = "application/vnd.google-apps.folder";
const MAX_FILE: u64 = 50 * 1024 * 1024;
/// Skipped when a cycle would delete more than this share of what is synced (and more than `DELETE_FLOOR` files).
const DELETE_FLOOR: usize = 10;

// ───────────────────────────── configuration and status ─────────────────────────────

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct Config {
    client_id: String,
    client_secret: String,
    enabled: bool,
    interval: u64,
    refresh_token: String,
    email: String,
    name: String,
}

impl Config {
    fn interval(&self) -> u64 {
        if self.interval == 0 { 60 } else { self.interval.clamp(15, 3600) }
    }
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Status {
    state: String,
    last_sync: Option<u64>,
    last_error: String,
    uploaded: u32,
    downloaded: u32,
    conflicts: u32,
    deleted: u32,
    warning: String,
}

static STATUS: Mutex<Option<Status>> = Mutex::new(None);
static TOKEN: Mutex<Option<(String, Instant)>> = Mutex::new(None);
static FORCE: AtomicBool = AtomicBool::new(false);
static CONNECTING: AtomicBool = AtomicBool::new(false);

fn lock<T>(m: &'static Mutex<T>) -> MutexGuard<'static, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn status_update(f: impl FnOnce(&mut Status)) {
    let mut g = lock(&STATUS);
    f(g.get_or_insert_with(|| Status { state: "off".into(), ..Default::default() }));
}

pub(crate) fn config_dir() -> Option<PathBuf> {
    crate::config_file().and_then(|p| p.parent().map(Path::to_owned))
}

fn config_path() -> Option<PathBuf> {
    config_dir().map(|d| d.join("sync.json"))
}

fn load_config() -> Config {
    config_path()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_config(c: &Config) -> Res<()> {
    let p = config_path().ok_or("No config directory")?;
    let bytes = serde_json::to_vec_pretty(c).map_err(|e| e.to_string())?;
    crate::mcp::atomic(&p, &bytes).map_err(|e| e.to_string())
}

/// Client ID/secret: the user's own entry wins, then a build-time value, then the environment.
fn credentials(c: &Config) -> Option<(String, String)> {
    let id = [c.client_id.as_str(), option_env!("NIB_GOOGLE_CLIENT_ID").unwrap_or(""), &std::env::var("NIB_GOOGLE_CLIENT_ID").unwrap_or_default()]
        .into_iter()
        .find(|s| !s.trim().is_empty())?
        .trim()
        .to_owned();
    let secret = [c.client_secret.as_str(), option_env!("NIB_GOOGLE_CLIENT_SECRET").unwrap_or(""), &std::env::var("NIB_GOOGLE_CLIENT_SECRET").unwrap_or_default()]
        .into_iter()
        .find(|s| !s.trim().is_empty())
        .unwrap_or("")
        .trim()
        .to_owned();
    Some((id, secret))
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn http() -> Res<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .user_agent("Nib")
        .timeout(Duration::from_secs(60))
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())
}

fn form(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", utf8_percent_encode(k, NON_ALPHANUMERIC), utf8_percent_encode(v, NON_ALPHANUMERIC)))
        .collect::<Vec<_>>()
        .join("&")
}

fn random_b64(n: usize) -> Res<String> {
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}

// ───────────────────────────── sign-in (OAuth, PKCE, loopback) ─────────────────────────────

fn token_request(body: String) -> Res<Value> {
    let r = http()?
        .post(TOKEN_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .map_err(|e| e.to_string())?;
    let ok = r.status().is_success();
    let v: Value = serde_json::from_slice(&r.bytes().map_err(|e| e.to_string())?).unwrap_or(Value::Null);
    if ok {
        Ok(v)
    } else {
        Err(v["error"].as_str().unwrap_or("token request failed").to_owned())
    }
}

/// Account name and address from the ID token. It comes straight from Google's token endpoint over TLS.
fn identity(id_token: &str) -> (String, String) {
    let claims = id_token
        .split('.')
        .nth(1)
        .and_then(|p| URL_SAFE_NO_PAD.decode(p).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .unwrap_or(Value::Null);
    (claims["email"].as_str().unwrap_or_default().to_owned(), claims["name"].as_str().unwrap_or_default().to_owned())
}

fn query_param(line: &str, key: &str) -> Option<String> {
    let target = line.split_whitespace().nth(1)?;
    let query = target.split_once('?')?.1;
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| percent_decode_str(&v.replace('+', " ")).decode_utf8_lossy().into_owned())
    })
}

fn reply(mut s: TcpStream, code: &str, title: &str, text: &str) {
    let page = format!(
        "<!doctype html><meta charset=utf-8><title>{title}</title><style>body{{font:16px -apple-system,Segoe UI,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#101820;color:#dfe8ea}}div{{text-align:center}}h1{{font-weight:600}}</style><div><h1>{title}</h1><p>{text}</p></div>"
    );
    let _ = write!(s, "HTTP/1.1 {code}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{page}", page.len());
}

/// Waits for Google's redirect to the loopback port and returns the authorisation code.
fn wait_for_code(listener: &TcpListener, state: &str) -> Res<String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(180);
    while Instant::now() < deadline {
        let (mut stream, _) = match listener.accept() {
            Ok(c) => c,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(150));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut buf = [0u8; 8192];
        let n = stream.read(&mut buf).unwrap_or(0);
        let head = String::from_utf8_lossy(&buf[..n]).into_owned();
        let line = head.lines().next().unwrap_or_default().to_owned();
        if !line.starts_with("GET /") {
            reply(stream, "404 Not Found", "Not found", "");
            continue;
        }
        if let Some(err) = query_param(&line, "error") {
            reply(stream, "400 Bad Request", "Sign-in cancelled", "You can close this tab and return to Nib.");
            return Err(if err == "access_denied" { "Sign-in was cancelled".into() } else { err });
        }
        match (query_param(&line, "code"), query_param(&line, "state")) {
            (Some(code), Some(s)) if subtle::ConstantTimeEq::ct_eq(s.as_bytes(), state.as_bytes()).into() => {
                reply(stream, "200 OK", "Nib is connected", "You can close this tab and return to Nib.");
                return Ok(code);
            }
            _ => reply(stream, "400 Bad Request", "Invalid request", "This link does not belong to the current sign-in."),
        }
    }
    Err("Sign-in timed out".into())
}

fn finish_connect(listener: TcpListener, state: String, verifier: String, redirect: String, id: String, secret: String) -> Res<()> {
    let code = wait_for_code(&listener, &state)?;
    let mut pairs = vec![
        ("code", code.as_str()),
        ("client_id", id.as_str()),
        ("redirect_uri", redirect.as_str()),
        ("grant_type", "authorization_code"),
        ("code_verifier", verifier.as_str()),
    ];
    if !secret.is_empty() {
        pairs.push(("client_secret", secret.as_str()));
    }
    let v = token_request(form(&pairs))?;
    let refresh = v["refresh_token"].as_str().ok_or("Google did not return a refresh token. Remove Nib from your Google account's third-party access and connect again.")?;
    let (email, name) = identity(v["id_token"].as_str().unwrap_or_default());
    let mut c = load_config();
    c.refresh_token = refresh.to_owned();
    c.email = email;
    c.name = name;
    c.enabled = true;
    save_config(&c)?;
    if let Some(t) = v["access_token"].as_str() {
        *lock(&TOKEN) = Some((t.to_owned(), Instant::now() + Duration::from_secs(v["expires_in"].as_u64().unwrap_or(3000).saturating_sub(60))));
    }
    FORCE.store(true, Ordering::SeqCst);
    crate::account::push_google(); // best effort: other devices signed in to the Nib account get this connection
    Ok(())
}

fn access_token() -> Res<String> {
    if let Some((t, until)) = lock(&TOKEN).as_ref() {
        if Instant::now() < *until {
            return Ok(t.clone());
        }
    }
    let c = load_config();
    if c.refresh_token.is_empty() {
        return Err("Not connected".into());
    }
    let (id, secret) = credentials(&c).ok_or("Missing Google client ID")?;
    let mut pairs = vec![("client_id", id.as_str()), ("grant_type", "refresh_token"), ("refresh_token", c.refresh_token.as_str())];
    if !secret.is_empty() {
        pairs.push(("client_secret", secret.as_str()));
    }
    match token_request(form(&pairs)) {
        Ok(v) => {
            let t = v["access_token"].as_str().ok_or("No access token")?.to_owned();
            *lock(&TOKEN) = Some((t.clone(), Instant::now() + Duration::from_secs(v["expires_in"].as_u64().unwrap_or(3000).saturating_sub(60))));
            Ok(t)
        }
        Err(e) if e == "invalid_grant" => {
            // Revoked, or a test-mode refresh token that expired after seven days.
            let mut c = load_config();
            c.refresh_token.clear();
            c.enabled = false;
            let _ = save_config(&c);
            Err("Google sign-in expired. Connect again.".into())
        }
        Err(e) => Err(e),
    }
}

// ───────────────────────────── the engine ─────────────────────────────

#[derive(Clone, Debug, PartialEq)]
pub struct RemoteFile {
    pub id: String,
    pub md5: String,
}

pub trait Remote {
    /// All synced files below the vault folder, by relative path with `/` separators.
    fn list(&mut self) -> Res<BTreeMap<String, RemoteFile>>;
    fn create(&mut self, rel: &str, data: &[u8]) -> Res<RemoteFile>;
    fn update(&mut self, id: &str, data: &[u8]) -> Res<RemoteFile>;
    fn download(&mut self, id: &str) -> Res<Vec<u8>>;
    fn trash(&mut self, id: &str) -> Res<()>;
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Base {
    pub md5: String,
    pub id: String,
}

#[derive(Debug, PartialEq, Clone)]
pub enum Action {
    Link { path: String, file: RemoteFile },
    Upload { path: String },
    UpdateRemote { path: String, id: String },
    Download { path: String, file: RemoteFile },
    Conflict { path: String, file: RemoteFile },
    DeleteLocal { path: String },
    TrashRemote { path: String, id: String },
    Forget { path: String },
}

/// Decides what to do for every path. `local` maps path → md5 of the file, `base` is the state after the last sync.
pub fn plan(local: &BTreeMap<String, String>, remote: &BTreeMap<String, RemoteFile>, base: &BTreeMap<String, Base>) -> Vec<Action> {
    let paths: BTreeSet<&String> = local.keys().chain(remote.keys()).chain(base.keys()).collect();
    let mut out = Vec::new();
    for p in paths {
        let (l, r, b) = (local.get(p), remote.get(p), base.get(p));
        let path = p.clone();
        out.push(match (l, r, b) {
            (Some(l), Some(r), _) if *l == r.md5 => Action::Link { path, file: r.clone() },
            (Some(l), Some(r), Some(b)) => match (*l != b.md5, r.md5 != b.md5) {
                (true, false) => Action::UpdateRemote { path, id: r.id.clone() },
                (false, true) => Action::Download { path, file: r.clone() },
                _ => Action::Conflict { path, file: r.clone() },
            },
            (Some(_), Some(r), None) => Action::Conflict { path, file: r.clone() },
            (Some(l), None, Some(b)) => {
                // Gone from Drive: delete here only if this side did not change since the last sync.
                if *l == b.md5 { Action::DeleteLocal { path } } else { Action::Upload { path } }
            }
            (Some(_), None, None) => Action::Upload { path },
            (None, Some(r), Some(b)) => {
                if r.md5 == b.md5 { Action::TrashRemote { path, id: r.id.clone() } } else { Action::Download { path, file: r.clone() } }
            }
            (None, Some(r), None) => Action::Download { path, file: r.clone() },
            (None, None, _) => Action::Forget { path },
        });
    }
    out
}

#[derive(Default, Debug, Clone)]
pub struct Report {
    pub uploaded: u32,
    pub downloaded: u32,
    pub conflicts: u32,
    pub deleted: u32,
    pub errors: Vec<String>,
    pub warning: String,
}

fn md5_hex(data: &[u8]) -> String {
    format!("{:x}", md5::compute(data))
}

/// App settings shared between devices (written by the frontend, see web/js/config-sync.js).
pub const CONFIG: &str = ".nib/config.json";
/// Types and select colours of note properties (web/js/properties).
pub const PROPERTIES: &str = ".nib/properties.json";
/// The saved searches of the sidebar (web/js/smart).
pub const SMART: &str = ".nib/smart.json";

/// Files of the app itself that are shared: the last writer wins, there is never a conflict copy.
fn shared(rel: &str) -> bool {
    rel == CONFIG || rel == PROPERTIES || rel == SMART
}

/// Notes, image attachments, the shared settings and the smart folders. Everything else in the vault stays local.
pub fn wanted(rel: &str) -> bool {
    if shared(rel) {
        return true;
    }
    if crate::annot::is_path(rel) {
        return true;
    }
    let parts: Vec<&str> = rel.split('/').collect();
    if parts.iter().any(|p| p.is_empty() || !crate::paths::component(p) || *p == "." || *p == ".." || p.contains(['\\', ':', '\0'])) {
        return false;
    }
    let name = parts[parts.len() - 1].to_ascii_lowercase();
    if parts[0] == ".attachments" {
        return parts.len() == 2 && [".png", ".jpg", ".webp", ".gif", ".svg"].iter().any(|e| name.ends_with(e));
    }
    !parts.iter().any(|p| p.starts_with('.')) && name.ends_with(".md")
}

fn local_path(root: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(root.to_owned(), |p, c| p.join(c))
}

fn walk_local(root: &Path, dir: &Path, rel: &str, out: &mut BTreeMap<String, String>) -> io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else { continue };
        let path = entry.path();
        if crate::paths::linked(&path) {
            continue;
        }
        let child = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        let ft = entry.file_type()?;
        if ft.is_dir() {
            if rel.is_empty() && (name == ".attachments" || name == ".nib") || !name.starts_with('.') {
                walk_local(root, &path, &child, out)?;
            }
        } else if ft.is_file() && wanted(&child) && entry.metadata()?.len() <= MAX_FILE {
            let mut data = Vec::new();
            crate::files::read(root, &path)?.read_to_end(&mut data)?;
            out.insert(child, md5_hex(&data));
        }
    }
    Ok(())
}

pub fn scan_local(root: &Path) -> io::Result<BTreeMap<String, String>> {
    let mut out = BTreeMap::new();
    walk_local(root, root, "", &mut out)?;
    Ok(out)
}

fn read_local(root: &Path, rel: &str) -> io::Result<Vec<u8>> {
    let mut data = Vec::new();
    crate::files::read(root, &local_path(root, rel))?.read_to_end(&mut data)?;
    Ok(data)
}

/// Whether the file is no longer what `scan_local` saw.
fn changed_since_scan(root: &Path, rel: &str, scanned: &BTreeMap<String, String>) -> bool {
    read_local(root, rel).ok().map(|d| md5_hex(&d)).as_ref() != scanned.get(rel)
}

fn write_local(root: &Path, rel: &str, data: &[u8]) -> io::Result<()> {
    let path = local_path(root, rel);
    let new = !path.exists();
    crate::files::write(root, &path, data, new)
}

fn stamp(ms: u64) -> String {
    let t = time::OffsetDateTime::from_unix_timestamp((ms / 1000) as i64).unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    format!("{:04}-{:02}-{:02} {:02}{:02}", t.year(), t.month() as u8, t.day(), t.hour(), t.minute())
}

/// `Notes/Plan.md` → `Notes/Plan (Drive conflict 2026-12-20 1805).md`, unique among `taken`.
fn conflict_name(rel: &str, ms: u64, taken: &dyn Fn(&str) -> bool) -> String {
    let (dir, file) = rel.rsplit_once('/').map_or(("", rel), |(d, f)| (d, f));
    let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
    let ext = file.rsplit_once('.').map_or("", |(_, e)| e);
    for n in 0.. {
        let tag = if n == 0 { String::new() } else { format!(" {}", n + 1) };
        let name = format!("{stem} (Drive conflict {}{tag}).{ext}", stamp(ms));
        let full = if dir.is_empty() { name } else { format!("{dir}/{name}") };
        if !taken(&full) {
            return full;
        }
    }
    unreachable!()
}

/// One sync pass. `base` is updated in place for every path that finished cleanly.
pub fn run_cycle(root: &Path, remote: &mut dyn Remote, base: &mut BTreeMap<String, Base>, now_ms: u64) -> Res<Report> {
    let local = scan_local(root).map_err(|e| format!("Cannot read the vault: {e}"))?;
    let listed = remote.list()?;
    let actions = plan(&local, &listed, base);
    let mut rep = Report::default();

    let deletions = actions.iter().filter(|a| matches!(a, Action::DeleteLocal { .. } | Action::TrashRemote { .. })).count();
    let tracked = base.len().max(1);
    let brake = deletions > DELETE_FLOOR && deletions * 3 > tracked;
    if brake {
        rep.warning = format!("{deletions} deletions were not applied because they would remove most of your notes. Check both sides, then sync again.");
    }

    // Conflict view: keep the common ancestor of every conflict (and, below, the text of everything in step).
    for action in &actions {
        if let Action::Conflict { path, file } = action {
            if let Some(b) = base.get(path) {
                crate::conflicts::keep_ancestor(root, &b.md5, &file.md5);
            }
        }
    }

    let mut taken: BTreeSet<String> = local.keys().cloned().collect();
    for action in actions {
        let outcome: Res<()> = (|| -> Res<()> {
            match &action {
                Action::Link { path, file } => {
                    base.insert(path.clone(), Base { md5: file.md5.clone(), id: file.id.clone() });
                }
                Action::Upload { path } => {
                    let data = read_local(root, path).map_err(|e| format!("{path}: {e}"))?;
                    let f = remote.create(path, &data)?;
                    base.insert(path.clone(), Base { md5: md5_hex(&data), id: f.id });
                    rep.uploaded += 1;
                }
                Action::UpdateRemote { path, id } => {
                    let data = read_local(root, path).map_err(|e| format!("{path}: {e}"))?;
                    let f = remote.update(id, &data)?;
                    base.insert(path.clone(), Base { md5: md5_hex(&data), id: f.id });
                    rep.uploaded += 1;
                }
                Action::Download { path, file } => {
                    let data = remote.download(&file.id)?;
                    if md5_hex(&data) != file.md5 {
                        return Err(format!("{path}: download was corrupted"));
                    }
                    // Edited while we were busy: leave it. The next pass sees both sides changed and keeps both.
                    if changed_since_scan(root, path, &local) {
                        if !local.contains_key(path) {
                            return Err(format!("{path}: a file appeared here while syncing; it was not overwritten"));
                        }
                        return Ok(());
                    }
                    write_local(root, path, &data).map_err(|e| format!("{path}: {e}"))?;
                    base.insert(path.clone(), Base { md5: file.md5.clone(), id: file.id.clone() });
                    rep.downloaded += 1;
                }
                Action::Conflict { path, file } if shared(path) => {
                    // Settings: last writer wins, no conflict copy.
                    let data = read_local(root, path).map_err(|e| format!("{path}: {e}"))?;
                    let f = remote.update(&file.id, &data)?;
                    base.insert(path.clone(), Base { md5: md5_hex(&data), id: f.id });
                    rep.uploaded += 1;
                }
                Action::Conflict { path, file } => {
                    // Keep this side at the path, save the Drive version next to it, then upload this side.
                    let theirs = remote.download(&file.id)?;
                    if md5_hex(&theirs) != file.md5 {
                        return Err(format!("{path}: download was corrupted"));
                    }
                    // Annotation records merge field by field: nothing is lost and no copy is needed.
                    if crate::annot::is_path(path) {
                        let ours = read_local(root, path).map_err(|e| format!("{path}: {e}"))?;
                        if let Some(merged) = crate::annot::merge_bytes(&ours, &theirs) {
                            if changed_since_scan(root, path, &local) {
                                return Ok(());
                            }
                            write_local(root, path, &merged).map_err(|e| format!("{path}: {e}"))?;
                            let f = remote.update(&file.id, &merged)?;
                            base.insert(path.clone(), Base { md5: md5_hex(&merged), id: f.id });
                            rep.uploaded += 1;
                            return Ok(());
                        }
                    }
                    let copy = conflict_name(path, now_ms, &|p| taken.contains(p) || local_path(root, p).exists());
                    write_local(root, &copy, &theirs).map_err(|e| format!("{copy}: {e}"))?;
                    taken.insert(copy);
                    let data = read_local(root, path).map_err(|e| format!("{path}: {e}"))?;
                    let f = remote.update(&file.id, &data)?;
                    base.insert(path.clone(), Base { md5: md5_hex(&data), id: f.id });
                    rep.conflicts += 1;
                }
                Action::DeleteLocal { path } => {
                    if brake || changed_since_scan(root, path, &local) {
                        return Ok(());
                    }
                    let dst = local_path(&root.join(".trash"), &format!("sync-{}/{path}", now_ms / 1000));
                    crate::files::relocate(root, &local_path(root, path), &dst).map_err(|e| format!("{path}: {e}"))?;
                    base.remove(path);
                    rep.deleted += 1;
                }
                Action::TrashRemote { path, id } => {
                    if brake {
                        return Ok(());
                    }
                    remote.trash(id)?;
                    base.remove(path);
                    rep.deleted += 1;
                }
                Action::Forget { path } => {
                    base.remove(path);
                }
            }
            Ok(())
        })();
        if let Err(e) = outcome {
            rep.errors.push(e);
        }
    }
    crate::conflicts::settle(root, base);
    Ok(rep)
}

// ───────────────────────────── Google Drive ─────────────────────────────

struct Drive {
    http: reqwest::blocking::Client,
    token: String,
    root: String,
    dirs: BTreeMap<String, String>,
}

fn q(s: &str) -> String {
    utf8_percent_encode(s, NON_ALPHANUMERIC).to_string()
}

fn lit(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\'', "\\'")
}

impl Drive {
    fn send(&self, build: impl Fn(&reqwest::blocking::Client) -> reqwest::blocking::RequestBuilder) -> Res<reqwest::blocking::Response> {
        let mut wait = 500;
        for attempt in 0..4 {
            let r = build(&self.http).bearer_auth(&self.token).send();
            match r {
                Ok(r) if r.status().as_u16() == 429 || r.status().is_server_error() => {
                    if attempt == 3 {
                        return Err(format!("Google Drive is unavailable ({})", r.status()));
                    }
                }
                Ok(r) if r.status().as_u16() == 401 => return Err("Google rejected the sign-in. Connect again.".into()),
                Ok(r) if !r.status().is_success() => {
                    let code = r.status();
                    let body: Value = serde_json::from_slice(&r.bytes().unwrap_or_default()).unwrap_or(Value::Null);
                    return Err(format!("Google Drive error {code}: {}", body["error"]["message"].as_str().unwrap_or("request failed")));
                }
                Ok(r) => return Ok(r),
                Err(e) if attempt == 3 => return Err(e.to_string()),
                Err(_) => {}
            }
            std::thread::sleep(Duration::from_millis(wait));
            wait *= 3;
        }
        Err("Google Drive request failed".into())
    }

    fn json(&self, build: impl Fn(&reqwest::blocking::Client) -> reqwest::blocking::RequestBuilder) -> Res<Value> {
        let r = self.send(build)?;
        serde_json::from_slice(&r.bytes().map_err(|e| e.to_string())?).map_err(|e| e.to_string())
    }

    fn list_children(&self, parent: &str) -> Res<Vec<Value>> {
        let mut out = Vec::new();
        let mut page = String::new();
        loop {
            let query = format!("'{}' in parents and trashed = false", lit(parent));
            let url = format!(
                "{}/files?q={}&fields={}&pageSize=1000&orderBy=createdTime{}",
                api(),
                q(&query),
                q("nextPageToken,files(id,name,mimeType,md5Checksum)"),
                if page.is_empty() { String::new() } else { format!("&pageToken={}", q(&page)) }
            );
            let v = self.json(|c| c.get(&url))?;
            out.extend(v["files"].as_array().cloned().unwrap_or_default());
            match v["nextPageToken"].as_str() {
                Some(t) => page = t.to_owned(),
                None => return Ok(out),
            }
        }
    }

    fn find_folder(&self, parent: &str, name: &str) -> Res<Option<String>> {
        let query = format!("'{}' in parents and name = '{}' and mimeType = '{FOLDER}' and trashed = false", lit(parent), lit(name));
        let url = format!("{}/files?q={}&fields={}&pageSize=1", api(), q(&query), q("files(id)"));
        Ok(self.json(|c| c.get(&url))?["files"][0]["id"].as_str().map(str::to_owned))
    }

    fn make_folder(&self, parent: &str, name: &str) -> Res<String> {
        let body = json!({"name": name, "mimeType": FOLDER, "parents": [parent]}).to_string();
        let url = format!("{}/files?fields=id", api());
        let v = self.json(|c| c.post(&url).header("Content-Type", "application/json").body(body.clone()))?;
        v["id"].as_str().map(str::to_owned).ok_or_else(|| "Drive returned no folder id".into())
    }

    fn folder(&self, parent: &str, name: &str) -> Res<String> {
        match self.find_folder(parent, name)? {
            Some(id) => Ok(id),
            None => self.make_folder(parent, name),
        }
    }

    /// `Nib/<vault name>` on the user's Drive (created on first use, shared by every device with the same vault name).
    fn open(token: String, vault_name: &str) -> Res<Drive> {
        let mut d = Drive { http: http()?, token, root: String::new(), dirs: BTreeMap::new() };
        let app = d.folder("root", "Nib")?;
        d.root = d.folder(&app, vault_name)?;
        Ok(d)
    }

    fn ensure_dir(&mut self, rel_dir: &str) -> Res<String> {
        if rel_dir.is_empty() {
            return Ok(self.root.clone());
        }
        if let Some(id) = self.dirs.get(rel_dir) {
            return Ok(id.clone());
        }
        let (parent, name) = rel_dir.rsplit_once('/').map_or(("", rel_dir), |(p, n)| (p, n));
        let parent_id = self.ensure_dir(parent)?;
        let id = self.folder(&parent_id, name)?;
        self.dirs.insert(rel_dir.to_owned(), id.clone());
        Ok(id)
    }

    fn file_of(v: &Value) -> Res<RemoteFile> {
        Ok(RemoteFile {
            id: v["id"].as_str().ok_or("Drive returned no file id")?.to_owned(),
            md5: v["md5Checksum"].as_str().unwrap_or_default().to_owned(),
        })
    }
}

impl Remote for Drive {
    fn list(&mut self) -> Res<BTreeMap<String, RemoteFile>> {
        let mut files: BTreeMap<String, RemoteFile> = BTreeMap::new();
        let mut queue = vec![(self.root.clone(), String::new())];
        self.dirs.clear();
        while let Some((id, rel)) = queue.pop() {
            for f in self.list_children(&id)? {
                let Some(name) = f["name"].as_str() else { continue };
                let path = if rel.is_empty() { name.to_owned() } else { format!("{rel}/{name}") };
                if f["mimeType"].as_str() == Some(FOLDER) {
                    if !name.contains('/') && crate::paths::component(name) && name != "." && name != ".." {
                        self.dirs.entry(path.clone()).or_insert_with(|| f["id"].as_str().unwrap_or_default().to_owned());
                        queue.push((f["id"].as_str().unwrap_or_default().to_owned(), path));
                    }
                } else if wanted(&path) && !f["md5Checksum"].is_null() {
                    // Drive allows duplicate names: the oldest file wins (listed by creation time).
                    files.entry(path).or_insert(Self::file_of(&f)?);
                }
            }
        }
        Ok(files)
    }

    fn create(&mut self, rel: &str, data: &[u8]) -> Res<RemoteFile> {
        let (dir, name) = rel.rsplit_once('/').map_or(("", rel), |(d, n)| (d, n));
        let parent = self.ensure_dir(dir)?;
        let boundary = random_b64(18)?;
        let meta = json!({"name": name, "parents": [parent]}).to_string();
        let mut body = format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{boundary}\r\nContent-Type: application/octet-stream\r\n\r\n").into_bytes();
        body.extend_from_slice(data);
        body.extend_from_slice(format!("\r\n--{boundary}--").as_bytes());
        let url = format!("{}/files?uploadType=multipart&fields=id,md5Checksum", upload());
        let ctype = format!("multipart/related; boundary={boundary}");
        let v = self.json(|c| c.post(&url).header("Content-Type", &ctype).body(body.clone()))?;
        Self::file_of(&v)
    }

    fn update(&mut self, id: &str, data: &[u8]) -> Res<RemoteFile> {
        let url = format!("{}/files/{}?uploadType=media&fields=id,md5Checksum", upload(), q(id));
        let v = self.json(|c| c.patch(&url).header("Content-Type", "application/octet-stream").body(data.to_vec()))?;
        Self::file_of(&v)
    }

    fn download(&mut self, id: &str) -> Res<Vec<u8>> {
        let url = format!("{}/files/{}?alt=media", api(), q(id));
        let bytes = self.send(|c| c.get(&url))?.bytes().map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_FILE {
            return Err("File is too large to sync".into());
        }
        Ok(bytes.to_vec())
    }

    fn trash(&mut self, id: &str) -> Res<()> {
        let url = format!("{}/files/{}?fields=id", api(), q(id));
        self.json(|c| c.patch(&url).header("Content-Type", "application/json").body(r#"{"trashed":true}"#))?;
        Ok(())
    }
}

// ───────────────────────────── per-vault state and the background loop ─────────────────────────────

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct VaultState {
    email: String,
    base: BTreeMap<String, Base>,
}

fn state_path(root: &Path) -> Option<PathBuf> {
    let h = Sha256::digest(root.to_string_lossy().as_bytes());
    let tag: String = h.iter().take(6).map(|b| format!("{b:02x}")).collect();
    config_dir().map(|d| d.join(format!("sync-{tag}.json")))
}

fn load_state(root: &Path, email: &str) -> VaultState {
    let s: VaultState = state_path(root)
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    // A different account has different file ids: start from scratch.
    if s.email == email { s } else { VaultState { email: email.to_owned(), base: BTreeMap::new() } }
}

fn save_state(root: &Path, s: &VaultState) {
    if let (Some(p), Ok(b)) = (state_path(root), serde_json::to_vec(s)) {
        let _ = crate::mcp::atomic(&p, &b);
    }
}

/// Conflict view: what differs from the last sync, empty while nothing syncs this vault.
#[tauri::command(async)]
pub fn sync_pending(window: Window, app: State<crate::App>) -> Res<Vec<crate::conflicts::Pending>> {
    only_main(&window)?;
    let root = app.vault.lock().map_err(|e| e.to_string())?.root.clone();
    if !(google_on(&load_config()) || crate::account::active()) || !crate::vaults::sync_on(&root) {
        return Ok(Vec::new());
    }
    let base = state_path(&root).and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice::<VaultState>(&b).ok()).unwrap_or_default().base;
    let local = scan_local(&root).map_err(|e| e.to_string())?;
    Ok(crate::conflicts::pending(&local, &base))
}

/// Drops the remembered sync state of a vault (after signing out, so the next account starts from scratch).
pub(crate) fn forget_vault_state(root: &Path) {
    if let Some(p) = state_path(root) {
        let _ = std::fs::remove_file(p);
    }
}

/// The Google connection as JSON (what the Nib account carries to other devices), or None when not connected.
pub(crate) fn google_export() -> Option<Value> {
    let c = load_config();
    (!c.refresh_token.is_empty()).then(|| json!({
        "clientId": c.client_id, "clientSecret": c.client_secret, "refreshToken": c.refresh_token, "email": c.email, "name": c.name,
    }))
}

/// Adopts a Google connection exported on another device.
pub(crate) fn google_import(v: &Value) -> Res<()> {
    let s = |k: &str| v[k].as_str().unwrap_or_default().to_owned();
    if s("refreshToken").is_empty() {
        return Err("The stored Google access is empty".into());
    }
    let mut c = load_config();
    c.client_id = s("clientId");
    c.client_secret = s("clientSecret");
    c.refresh_token = s("refreshToken");
    c.email = s("email");
    c.name = s("name");
    c.enabled = true;
    save_config(&c)?;
    *lock(&TOKEN) = None;
    FORCE.store(true, Ordering::SeqCst);
    Ok(())
}

fn google_on(c: &Config) -> bool {
    c.enabled && !c.refresh_token.is_empty()
}

fn run_once(root: &Path) -> Res<Report> {
    let c = load_config();
    let name = root.file_name().and_then(|n| n.to_str()).filter(|n| !n.is_empty()).unwrap_or("Vault");
    // Google Drive wins when both are connected: one vault, one remote.
    let (mut remote, key): (Box<dyn Remote>, String) = if google_on(&c) {
        (Box::new(Drive::open(access_token()?, name)?), c.email.clone())
    } else {
        let (r, key) = crate::account::open(name)?;
        (Box::new(r), key)
    };
    let mut state = load_state(root, &key);
    let rep = run_cycle(root, remote.as_mut(), &mut state.base, now_ms());
    save_state(root, &state); // keep what finished cleanly even if the pass failed half-way
    rep
}

/// Whether Drive sync is switched on globally (used once to migrate the vault registry).
pub fn is_enabled() -> bool {
    let c = load_config();
    c.enabled && !c.refresh_token.is_empty()
}

pub fn force_now() {
    FORCE.store(true, Ordering::SeqCst);
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Option<Instant> = None;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let c = load_config();
            if !google_on(&c) && !crate::account::active() {
                status_update(|s| if s.state != "off" { s.state = "off".into() });
                last = None;
                continue;
            }
            let due = FORCE.swap(false, Ordering::SeqCst) || last.is_none_or(|t| t.elapsed() >= Duration::from_secs(c.interval()));
            if !due {
                continue;
            }
            last = Some(Instant::now());
            let root = {
                let st = app.state::<crate::App>();
                let r = st.vault.lock().map(|v| v.root.clone()).ok();
                r
            };
            let Some(root) = root else { continue };
            if !crate::vaults::sync_on(&root) {
                status_update(|s| if s.state != "local" { s.state = "local".into() });
                continue;
            }
            status_update(|s| s.state = "syncing".into());
            match run_once(&root) {
                Ok(r) => status_update(|s| {
                    s.state = if r.errors.is_empty() { "idle".into() } else { "error".into() };
                    s.last_sync = Some(now_ms());
                    s.last_error = r.errors.first().cloned().unwrap_or_default();
                    s.uploaded = r.uploaded;
                    s.downloaded = r.downloaded;
                    s.conflicts = r.conflicts;
                    s.deleted = r.deleted;
                    s.warning = r.warning;
                }),
                Err(e) => status_update(|s| {
                    s.state = "error".into();
                    s.last_error = e;
                }),
            }
        }
    });
}

// ───────────────────────────── commands (main window only) ─────────────────────────────

fn only_main(w: &Window) -> Res<()> {
    if w.label() == "main" { Ok(()) } else { Err("not allowed".into()) }
}

#[tauri::command]
pub fn sync_status(window: Window, app: State<crate::App>) -> Res<Value> {
    only_main(&window)?;
    let vault_sync = app.vault.lock().map(|v| crate::vaults::sync_on(&v.root)).unwrap_or(false);
    let c = load_config();
    let s = lock(&STATUS).clone().unwrap_or_else(|| Status { state: "off".into(), ..Default::default() });
    Ok(json!({
        "clientId": c.client_id,
        "hasSecret": !c.client_secret.is_empty(),
        "configured": credentials(&c).is_some(),
        "connected": !c.refresh_token.is_empty(),
        "connecting": CONNECTING.load(Ordering::SeqCst),
        "enabled": c.enabled,
        "vaultSync": vault_sync,
        "interval": c.interval(),
        "email": c.email,
        "name": c.name,
        "status": s,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    client_id: Option<String>,
    client_secret: Option<String>,
    interval: Option<u64>,
    enabled: Option<bool>,
}

fn clean_field(s: &str) -> Res<String> {
    let t = s.trim();
    if t.len() > 256 || t.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid value".into());
    }
    Ok(t.to_owned())
}

#[tauri::command]
pub fn sync_set(window: Window, patch: Patch) -> Res<()> {
    only_main(&window)?;
    let mut c = load_config();
    if let Some(v) = &patch.client_id {
        c.client_id = clean_field(v)?;
    }
    if let Some(v) = &patch.client_secret {
        c.client_secret = clean_field(v)?;
    }
    if let Some(v) = patch.interval {
        c.interval = v.clamp(15, 3600);
    }
    if let Some(v) = patch.enabled {
        c.enabled = v && !c.refresh_token.is_empty();
    }
    save_config(&c)?;
    FORCE.store(c.enabled, Ordering::SeqCst);
    Ok(())
}

/// Shared settings file inside the vault (`.nib/config.json`). Read/write for the frontend.
#[tauri::command]
pub fn config_read(window: Window, app: State<crate::App>) -> Res<Option<String>> {
    only_main(&window)?;
    let root = app.vault.lock().map_err(|e| e.to_string())?.root.clone();
    match read_local(&root, CONFIG) {
        Ok(b) => Ok(String::from_utf8(b).ok()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn config_write(window: Window, app: State<crate::App>, json: String) -> Res<()> {
    only_main(&window)?;
    if json.len() > 1 << 20 || serde_json::from_str::<Value>(&json).is_err() {
        return Err("Invalid settings".into());
    }
    let root = app.vault.lock().map_err(|e| e.to_string())?.root.clone();
    let dir = root.join(".nib");
    if crate::paths::linked(&dir) {
        return Err("Invalid settings folder".into());
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_local(&root, CONFIG, json.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sync_now(window: Window) -> Res<()> {
    only_main(&window)?;
    FORCE.store(true, Ordering::SeqCst);
    Ok(())
}

/// Starts the sign-in and returns the Google URL for the browser. A background thread waits for the redirect.
#[tauri::command]
pub fn sync_connect(window: Window) -> Res<String> {
    only_main(&window)?;
    if CONNECTING.swap(true, Ordering::SeqCst) {
        return Err("A sign-in is already running".into());
    }
    let setup = (|| -> Res<(String, TcpListener, String, String, String, String)> {
        let c = load_config();
        let (id, secret) = credentials(&c).ok_or("Enter your Google client ID first")?;
        let verifier = random_b64(48)?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let state = random_b64(18)?;
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let redirect = format!("http://127.0.0.1:{port}");
        let url = format!(
            "{AUTH_URL}?{}",
            form(&[
                ("client_id", &id),
                ("redirect_uri", &redirect),
                ("response_type", "code"),
                ("scope", SCOPE),
                ("code_challenge", &challenge),
                ("code_challenge_method", "S256"),
                ("state", &state),
                ("access_type", "offline"),
                ("prompt", "consent"),
            ])
        );
        Ok((url, listener, state, verifier, redirect, format!("{id}\n{secret}")))
    })();
    match setup {
        Ok((url, listener, state, verifier, redirect, creds)) => {
            let (id, secret) = creds.split_once('\n').map_or((String::new(), String::new()), |(a, b)| (a.to_owned(), b.to_owned()));
            std::thread::spawn(move || {
                let r = finish_connect(listener, state, verifier, redirect, id, secret);
                CONNECTING.store(false, Ordering::SeqCst);
                if let Err(e) = r {
                    status_update(|s| {
                        s.state = "error".into();
                        s.last_error = e;
                    });
                }
            });
            Ok(url)
        }
        Err(e) => {
            CONNECTING.store(false, Ordering::SeqCst);
            Err(e)
        }
    }
}

#[tauri::command]
pub fn sync_disconnect(window: Window, app: State<crate::App>) -> Res<()> {
    only_main(&window)?;
    let c = load_config();
    if !c.refresh_token.is_empty() {
        // Best effort: tell Google to forget the token. Failing offline must not block signing out.
        if let Ok(h) = http() {
            let _ = h.post(REVOKE_URL).header("Content-Type", "application/x-www-form-urlencoded").body(form(&[("token", &c.refresh_token)])).send();
        }
    }
    save_config(&Config { client_id: c.client_id, client_secret: c.client_secret, interval: c.interval, ..Default::default() })?;
    *lock(&TOKEN) = None;
    if let Ok(v) = app.vault.lock() {
        if let Some(p) = state_path(&v.root) {
            let _ = std::fs::remove_file(p);
        }
    }
    *lock(&STATUS) = None;
    crate::account::clear_google(); // the token is revoked everywhere, so the copy in the Nib account is dead too
    Ok(())
}

// ───────────────────────────── tests (against an in-memory Drive) ─────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Fake {
        files: BTreeMap<String, (String, Vec<u8>)>,
        next: u32,
        fail: BTreeSet<String>,
        /// Written to disk during the next download, like typing while a sync runs.
        during: Vec<(PathBuf, String)>,
    }

    impl Remote for Fake {
        fn list(&mut self) -> Res<BTreeMap<String, RemoteFile>> {
            Ok(self.files.iter().map(|(p, (id, d))| (p.clone(), RemoteFile { id: id.clone(), md5: md5_hex(d) })).collect())
        }
        fn create(&mut self, rel: &str, data: &[u8]) -> Res<RemoteFile> {
            if self.fail.contains(rel) {
                return Err("boom".into());
            }
            self.next += 1;
            let id = format!("id{}", self.next);
            self.files.insert(rel.to_owned(), (id.clone(), data.to_vec()));
            Ok(RemoteFile { id, md5: md5_hex(data) })
        }
        fn update(&mut self, id: &str, data: &[u8]) -> Res<RemoteFile> {
            let e = self.files.values_mut().find(|(i, _)| i == id).ok_or("unknown id")?;
            e.1 = data.to_vec();
            Ok(RemoteFile { id: id.into(), md5: md5_hex(data) })
        }
        fn download(&mut self, id: &str) -> Res<Vec<u8>> {
            for (path, text) in self.during.drain(..) { std::fs::write(path, text).unwrap(); }
            self.files.values().find(|(i, _)| i == id).map(|(_, d)| d.clone()).ok_or_else(|| "unknown id".into())
        }
        fn trash(&mut self, id: &str) -> Res<()> {
            self.files.retain(|_, (i, _)| i != id);
            Ok(())
        }
    }

    fn setup() -> (tempfile::TempDir, Fake, BTreeMap<String, Base>) {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().canonicalize().unwrap();
        std::fs::write(root.join("a.md"), "alpha").unwrap();
        std::fs::create_dir(root.join("Work")).unwrap();
        std::fs::write(root.join("Work/b.md"), "beta").unwrap();
        (d, Fake::default(), BTreeMap::new())
    }

    fn root(d: &tempfile::TempDir) -> PathBuf {
        d.path().canonicalize().unwrap()
    }

    #[test]
    fn first_sync_uploads_then_is_idle() {
        let (d, mut r, mut base) = setup();
        let rep = run_cycle(&root(&d), &mut r, &mut base, 1_000).unwrap();
        assert_eq!((rep.uploaded, rep.downloaded, rep.errors.len()), (2, 0, 0));
        assert_eq!(r.files.keys().cloned().collect::<Vec<_>>(), ["Work/b.md", "a.md"]);
        let again = run_cycle(&root(&d), &mut r, &mut base, 2_000).unwrap();
        assert_eq!((again.uploaded, again.downloaded, again.conflicts, again.deleted), (0, 0, 0, 0));
    }

    #[test]
    fn local_edit_uploads_and_remote_edit_downloads() {
        let (d, mut r, mut base) = setup();
        run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        std::fs::write(root(&d).join("a.md"), "alpha 2").unwrap();
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 2).unwrap().uploaded, 1);
        assert_eq!(r.files["a.md"].1, b"alpha 2");
        let id = r.files["Work/b.md"].0.clone();
        r.update(&id, b"beta 2").unwrap();
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 3).unwrap().downloaded, 1);
        assert_eq!(std::fs::read_to_string(root(&d).join("Work/b.md")).unwrap(), "beta 2");
    }

    #[test]
    fn new_remote_file_in_new_folder_downloads() {
        let (d, mut r, mut base) = setup();
        run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        r.create("Ideas/Deep/c.md", b"gamma").unwrap();
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 2).unwrap().downloaded, 1);
        assert_eq!(std::fs::read_to_string(root(&d).join("Ideas/Deep/c.md")).unwrap(), "gamma");
    }

    #[test]
    fn edits_on_both_sides_keep_both() {
        let (d, mut r, mut base) = setup();
        run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        std::fs::write(root(&d).join("a.md"), "local edit").unwrap();
        let id = r.files["a.md"].0.clone();
        r.update(&id, b"drive edit").unwrap();
        let rep = run_cycle(&root(&d), &mut r, &mut base, 1_766_253_900_000).unwrap();
        assert_eq!(rep.conflicts, 1);
        assert_eq!(std::fs::read_to_string(root(&d).join("a.md")).unwrap(), "local edit");
        assert_eq!(r.files["a.md"].1, b"local edit");
        let copy = std::fs::read_dir(root(&d)).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).find(|n| n.contains("Drive conflict")).unwrap();
        assert!(copy.starts_with("a (Drive conflict 2025-12-20 "), "{copy}");
        assert_eq!(std::fs::read_to_string(root(&d).join(&copy)).unwrap(), "drive edit");
        // the copy is a normal note and uploads on the next pass
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 1_766_253_960_000).unwrap().uploaded, 1);
    }

    #[test]
    fn deletions_propagate_both_ways() {
        let (d, mut r, mut base) = setup();
        run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        std::fs::remove_file(root(&d).join("a.md")).unwrap();
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 2).unwrap().deleted, 1);
        assert!(!r.files.contains_key("a.md"));
        let id = r.files["Work/b.md"].0.clone();
        r.trash(&id).unwrap();
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 3_000).unwrap().deleted, 1);
        assert!(!root(&d).join("Work/b.md").exists());
        let slot = root(&d).join(".trash/sync-3/Work/b.md");
        assert_eq!(std::fs::read_to_string(slot).unwrap(), "beta");
    }

    #[test]
    fn edited_file_survives_a_remote_delete() {
        let (d, mut r, mut base) = setup();
        run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        let id = r.files["a.md"].0.clone();
        r.trash(&id).unwrap();
        std::fs::write(root(&d).join("a.md"), "still mine").unwrap();
        run_cycle(&root(&d), &mut r, &mut base, 2).unwrap();
        assert_eq!(r.files["a.md"].1, b"still mine");
    }

    #[test]
    fn mass_deletion_is_held_back() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().canonicalize().unwrap();
        let (mut r, mut base) = (Fake::default(), BTreeMap::new());
        for i in 0..20 {
            std::fs::write(root.join(format!("n{i}.md")), format!("note {i}")).unwrap();
        }
        run_cycle(&root, &mut r, &mut base, 1).unwrap();
        for i in 0..20 {
            std::fs::remove_file(root.join(format!("n{i}.md"))).unwrap();
        }
        let rep = run_cycle(&root, &mut r, &mut base, 2).unwrap();
        assert_eq!(rep.deleted, 0);
        assert!(rep.warning.contains("20 deletions"));
        assert_eq!(r.files.len(), 20, "Drive keeps everything");
    }

    #[test]
    fn edits_made_during_a_pass_are_not_overwritten_or_trashed() {
        let (d, mut r, mut base) = setup();
        run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        let id = r.files["Work/b.md"].0.clone();
        r.update(&id, b"drive edit").unwrap();
        let gone = r.files["a.md"].0.clone();
        r.trash(&gone).unwrap();
        // "Work/b.md" sorts first: both files are edited while it downloads
        r.during = vec![(root(&d).join("Work/b.md"), "typed b".into()), (root(&d).join("a.md"), "typed a".into())];
        let rep = run_cycle(&root(&d), &mut r, &mut base, 2).unwrap();
        assert_eq!(std::fs::read_to_string(root(&d).join("Work/b.md")).unwrap(), "typed b");
        assert_eq!(std::fs::read_to_string(root(&d).join("a.md")).unwrap(), "typed a");
        assert_eq!((rep.downloaded, rep.deleted), (0, 0));
        // the next pass keeps both versions of b and uploads the edited a
        let next = run_cycle(&root(&d), &mut r, &mut base, 3_000).unwrap();
        assert_eq!((next.conflicts, next.uploaded), (1, 1));
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn a_drive_file_differing_only_in_case_does_not_replace_the_local_one() {
        let (d, mut r, mut base) = setup();
        r.create("A.md", b"from the web").unwrap();
        let rep = run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        assert_eq!(std::fs::read_to_string(root(&d).join("a.md")).unwrap(), "alpha");
        assert_eq!(rep.errors.len(), 1, "{:?}", rep.errors);
    }

    #[test]
    fn one_failing_file_does_not_stop_the_rest() {
        let (d, mut r, mut base) = setup();
        r.fail.insert("a.md".into());
        let rep = run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        assert_eq!((rep.uploaded, rep.errors.len()), (1, 1));
        assert!(!base.contains_key("a.md") && base.contains_key("Work/b.md"));
        r.fail.clear();
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 2).unwrap().uploaded, 1);
    }

    #[test]
    fn annotations_from_both_sides_merge_without_a_copy() {
        let (d, mut r, mut base) = setup();
        let rel = ".nib/annotations/a-both.json";
        std::fs::create_dir_all(root(&d).join(".nib/annotations")).unwrap();
        std::fs::write(root(&d).join(rel), r#"{"id":"a-both","note":"a.md","quote":"alpha","replies":[]}"#).unwrap();
        run_cycle(&root(&d), &mut r, &mut base, 1).unwrap();
        let id = r.files[rel].0.clone();
        std::fs::write(root(&d).join(rel), r#"{"id":"a-both","note":"a.md","quote":"alpha","replies":[{"id":"r1","text":"here","created":1,"edited":1}]}"#).unwrap();
        r.update(&id, br#"{"id":"a-both","note":"a.md","quote":"alpha","replies":[{"id":"r2","text":"there","created":2,"edited":2}]}"#).unwrap();
        let report = run_cycle(&root(&d), &mut r, &mut base, 2).unwrap();
        assert_eq!(report.conflicts, 0);
        let merged = std::fs::read_to_string(root(&d).join(rel)).unwrap();
        assert!(merged.contains("here") && merged.contains("there"));
        assert_eq!(r.files[rel].1, merged.as_bytes());
        assert_eq!(std::fs::read_dir(root(&d).join(".nib/annotations")).unwrap().count(), 1);
    }

    #[test]
    fn only_notes_and_attachments_sync() {
        for ok in ["a.md", "Work/Deep/b.MD", ".attachments/aa.png"] {
            assert!(wanted(ok), "{ok}");
        }
        for bad in ["a.txt", ".trash/x.md", ".hidden/x.md", "../x.md", "a/../x.md", ".attachments/sub/x.png", ".attachments/x.exe", "a\\b.md", "a:b.md", "", "a//b.md"] {
            assert!(!wanted(bad), "{bad}");
        }
        let d = tempfile::tempdir().unwrap();
        let root = d.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join(".trash")).unwrap();
        std::fs::write(root.join(".trash/x.md"), "t").unwrap();
        std::fs::write(root.join("notes.txt"), "t").unwrap();
        std::fs::write(root.join("n.md"), "t").unwrap();
        assert_eq!(scan_local(&root).unwrap().keys().cloned().collect::<Vec<_>>(), ["n.md"]);
    }

    #[test]
    fn settings_file_syncs_and_never_conflicts() {
        let (d, mut r, mut base) = setup();
        std::fs::create_dir_all(root(&d).join(".nib")).unwrap();
        std::fs::write(root(&d).join(CONFIG), r#"{"updated":1}"#).unwrap();
        assert_eq!(run_cycle(&root(&d), &mut r, &mut base, 1).unwrap().uploaded, 3);
        assert!(r.files.contains_key(CONFIG));
        let id = r.files[CONFIG].0.clone();
        r.update(&id, br#"{"updated":2}"#).unwrap();
        std::fs::write(root(&d).join(CONFIG), r#"{"updated":3}"#).unwrap();
        let rep = run_cycle(&root(&d), &mut r, &mut base, 2).unwrap();
        assert_eq!(rep.conflicts, 0);
        assert_eq!(r.files[CONFIG].1, br#"{"updated":3}"#);
        assert!(!wanted(".nib/other.json") && !wanted(".nib/sub/config.json"));
    }

    #[test]
    fn plan_table() {
        let f = |id: &str, m: &str| RemoteFile { id: id.into(), md5: m.into() };
        let b = |id: &str, m: &str| Base { id: id.into(), md5: m.into() };
        let l = |m: &str| m.to_owned();
        let one = |loc: Option<&str>, rem: Option<RemoteFile>, base: Option<Base>| {
            let lm: BTreeMap<_, _> = loc.map(|m| ("p".to_owned(), l(m))).into_iter().collect();
            let rm: BTreeMap<_, _> = rem.map(|r| ("p".to_owned(), r)).into_iter().collect();
            let bm: BTreeMap<_, _> = base.map(|x| ("p".to_owned(), x)).into_iter().collect();
            plan(&lm, &rm, &bm).remove(0)
        };
        assert!(matches!(one(Some("1"), None, None), Action::Upload { .. }));
        assert!(matches!(one(None, Some(f("i", "1")), None), Action::Download { .. }));
        assert!(matches!(one(Some("1"), Some(f("i", "1")), None), Action::Link { .. }));
        assert!(matches!(one(Some("1"), Some(f("i", "2")), None), Action::Conflict { .. }));
        assert!(matches!(one(Some("2"), Some(f("i", "1")), Some(b("i", "1"))), Action::UpdateRemote { .. }));
        assert!(matches!(one(Some("1"), Some(f("i", "2")), Some(b("i", "1"))), Action::Download { .. }));
        assert!(matches!(one(Some("3"), Some(f("i", "2")), Some(b("i", "1"))), Action::Conflict { .. }));
        assert!(matches!(one(Some("1"), None, Some(b("i", "1"))), Action::DeleteLocal { .. }));
        assert!(matches!(one(Some("2"), None, Some(b("i", "1"))), Action::Upload { .. }));
        assert!(matches!(one(None, Some(f("i", "1")), Some(b("i", "1"))), Action::TrashRemote { .. }));
        assert!(matches!(one(None, Some(f("i", "2")), Some(b("i", "1"))), Action::Download { .. }));
        assert!(matches!(one(None, None, Some(b("i", "1"))), Action::Forget { .. }));
    }

    #[test]
    fn oauth_helpers() {
        let line = "GET /?state=abc%20d&code=4%2F0Ab HTTP/1.1";
        assert_eq!(query_param(line, "code").as_deref(), Some("4/0Ab"));
        assert_eq!(query_param(line, "state").as_deref(), Some("abc d"));
        assert_eq!(query_param(line, "error"), None);
        let tok = format!("x.{}.y", URL_SAFE_NO_PAD.encode(br#"{"email":"a@b.c","name":"A B"}"#));
        assert_eq!(identity(&tok), ("a@b.c".into(), "A B".into()));
        assert_eq!(form(&[("a b", "c&d")]), "a%20b=c%26d");
        assert!(clean_field("abc.apps.googleusercontent.com").is_ok());
        assert!(clean_field("a b").is_err() && clean_field(&"x".repeat(300)).is_err());
    }

    /// Runs the real Drive client against `NIB_DRIVE_MOCK` (see scripts/drive-mock.py). Ignored by default.
    #[test]
    #[ignore]
    fn drive_client_against_mock() {
        let (d, _, mut base) = setup();
        let r = root(&d);
        std::fs::create_dir_all(r.join(".attachments")).unwrap();
        std::fs::write(r.join(".attachments/p.png"), [137u8, 80, 78, 71, 0, 255, 1]).unwrap();
        let mut drive = Drive::open("mock-token".into(), "vault").unwrap();
        let rep = run_cycle(&r, &mut drive, &mut base, 1).unwrap();
        assert_eq!((rep.uploaded, rep.errors.len()), (3, 0), "{:?}", rep.errors);
        let again = run_cycle(&r, &mut Drive::open("mock-token".into(), "vault").unwrap(), &mut base, 2).unwrap();
        assert_eq!((again.uploaded, again.downloaded, again.conflicts), (0, 0, 0));
        // a second "device": empty vault, same Drive folder
        let d2 = tempfile::tempdir().unwrap();
        let r2 = d2.path().canonicalize().unwrap();
        let mut b2 = BTreeMap::new();
        let rep2 = run_cycle(&r2, &mut Drive::open("mock-token".into(), "vault").unwrap(), &mut b2, 3).unwrap();
        assert_eq!((rep2.downloaded, rep2.errors.len()), (3, 0), "{:?}", rep2.errors);
        assert_eq!(std::fs::read_to_string(r2.join("Work/b.md")).unwrap(), "beta");
        assert_eq!(std::fs::read(r2.join(".attachments/p.png")).unwrap(), [137u8, 80, 78, 71, 0, 255, 1]);
        // edit on device 2, deletion on device 1
        std::fs::write(r2.join("a.md"), "alpha from 2").unwrap();
        std::fs::remove_file(r2.join("Work/b.md")).unwrap();
        run_cycle(&r2, &mut Drive::open("mock-token".into(), "vault").unwrap(), &mut b2, 4).unwrap();
        let rep1 = run_cycle(&r, &mut Drive::open("mock-token".into(), "vault").unwrap(), &mut base, 5).unwrap();
        assert_eq!((rep1.downloaded, rep1.deleted), (1, 1), "{:?}", rep1.errors);
        assert_eq!(std::fs::read_to_string(r.join("a.md")).unwrap(), "alpha from 2");
        assert!(!r.join("Work/b.md").exists());
    }

    #[test]
    fn conflict_names_are_unique() {
        let taken = |p: &str| p == "n (Drive conflict 1970-01-01 0000).md";
        assert_eq!(conflict_name("n.md", 0, &taken), "n (Drive conflict 1970-01-01 0000 2).md");
        assert_eq!(conflict_name("A/n.md", 0, &|_| false), "A/n (Drive conflict 1970-01-01 0000).md");
    }
}
