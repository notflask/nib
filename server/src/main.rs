//! Nib account and sync server.
//!
//! * Accounts: e-mail + password (argon2id). Sessions are random bearer tokens, stored only as SHA-256 hashes.
//! * Sync: per-account vaults of `*.md` notes and `.attachments/*` files, addressed by relative path. Every file
//!   carries its MD5 so the client's three-way sync engine can compare without downloading.
//! * Run it behind a TLS-terminating reverse proxy (see `server/README.md`). It never speaks TLS itself.

use std::collections::HashMap;
use std::fs;
use std::net::SocketAddr;
use std::path::{Path as FsPath, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use md5::Md5;
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const SESSION_DAYS: u64 = 60;
const MAX_FILE: usize = 25 * 1024 * 1024;
const MAX_FAILS: u32 = 8;
const FAIL_WINDOW: Duration = Duration::from_secs(15 * 60);

pub struct Config {
    pub data: PathBuf,
    pub allow_register: bool,
    pub quota: u64,
    /// Registration closes by itself once this many accounts exist (0 = no limit).
    pub max_users: u64,
    /// Largest encrypted shared page, and the space one account has for them (bytes).
    pub share_max: usize,
    pub share_quota: u64,
    /// The built reader page (`web/dist-share`).
    pub share_web: PathBuf,
}

pub struct AppState {
    db: Mutex<Connection>,
    cfg: Config,
    fails: Mutex<HashMap<String, (u32, Instant)>>,
    dummy: String,
    /// Request counters of the share routes (see `shares::allow`).
    hits: Mutex<HashMap<String, (u32, Instant)>>,
}
type Shared = Arc<AppState>;

// ── errors ──────────────────────────────────────────────

pub struct ApiError(StatusCode, &'static str);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}
type Res<T> = Result<T, ApiError>;
const BAD: fn(&'static str) -> ApiError = |m| ApiError(StatusCode::BAD_REQUEST, m);
const UNAUTH: ApiError = ApiError(StatusCode::UNAUTHORIZED, "Not signed in.");
fn internal<E: std::fmt::Display>(e: E) -> ApiError {
    eprintln!("internal error: {e}");
    ApiError(StatusCode::INTERNAL_SERVER_ERROR, "Server error.")
}

// ── helpers ─────────────────────────────────────────────

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}
fn sha_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}
fn md5_hex(data: &[u8]) -> String {
    hex::encode(Md5::digest(data))
}
fn new_token() -> String {
    let mut b = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}
fn hash_password(pw: &str) -> Result<String, ApiError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default().hash_password(pw.as_bytes(), &salt).map(|h| h.to_string()).map_err(internal)
}
fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash).map(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok()).unwrap_or(false)
}

/// Lowercased, trimmed, plausible address, or None.
pub fn clean_email(raw: &str) -> Option<String> {
    let e = raw.trim().to_lowercase();
    let (local, domain) = e.split_once('@')?;
    let ok = !local.is_empty()
        && e.len() <= 254
        && !domain.contains('@')
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !e.chars().any(|c| c.is_whitespace() || c.is_control());
    ok.then_some(e)
}

/// A relative note path we are willing to store: `*.md` or `.attachments/*`, no tricks.
pub fn clean_path(p: &str) -> Option<String> {
    if p.is_empty() || p.len() > 400 || p.contains('\\') || p.contains('\0') || p.starts_with('/') {
        return None;
    }
    let mut parts = Vec::new();
    for c in p.split('/') {
        if c.is_empty() || c == "." || c == ".." || c.len() > 200 || c.chars().any(|ch| ch.is_control()) {
            return None;
        }
        parts.push(c);
    }
    let attachment = parts.len() >= 2 && parts[0] == ".attachments";
    let note = p.ends_with(".md") && !parts.iter().any(|c| c.starts_with('.'));
    (attachment || note).then(|| p.to_owned())
}
fn clean_vault(v: &str) -> Option<String> {
    let ok = (1..=64).contains(&v.len()) && v.chars().all(|c| c.is_ascii_alphanumeric() || "._- ".contains(c)) && !v.starts_with('.');
    ok.then(|| v.to_owned())
}

fn bearer(h: &HeaderMap) -> Option<String> {
    let v = h.get(header::AUTHORIZATION)?.to_str().ok()?;
    v.strip_prefix("Bearer ").map(|t| t.trim().to_owned()).filter(|t| !t.is_empty())
}

fn auth(st: &AppState, h: &HeaderMap) -> Res<(i64, String)> {
    let token = bearer(h).ok_or(UNAUTH)?;
    let db = st.db.lock().unwrap();
    db.query_row(
        "SELECT u.id, s.hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ?1 AND s.expires > ?2",
        params![sha_hex(token.as_bytes()), now() as i64],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(internal)?
    .ok_or(UNAUTH)
}

fn start_session(db: &Connection, user: i64) -> Res<(String, u64)> {
    let token = new_token();
    let expires = now() + SESSION_DAYS * 86_400;
    db.execute("DELETE FROM sessions WHERE expires < ?1", params![now() as i64]).map_err(internal)?;
    db.execute(
        "INSERT INTO sessions (hash, user_id, expires) VALUES (?1, ?2, ?3)",
        params![sha_hex(token.as_bytes()), user, expires as i64],
    )
    .map_err(internal)?;
    Ok((token, expires))
}

fn user_dir(st: &AppState, user: i64) -> PathBuf {
    st.cfg.data.join("users").join(user.to_string())
}

// ── accounts ────────────────────────────────────────────

#[derive(Deserialize)]
struct Credentials {
    email: String,
    password: String,
}

async fn register(State(st): State<Shared>, Json(c): Json<Credentials>) -> Res<Json<Value>> {
    if !st.cfg.allow_register {
        return Err(ApiError(StatusCode::FORBIDDEN, "Registration is closed."));
    }
    if st.cfg.max_users > 0 {
        let n: i64 = st.db.lock().unwrap().query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).map_err(internal)?;
        if n as u64 >= st.cfg.max_users {
            return Err(ApiError(StatusCode::FORBIDDEN, "Registration is closed."));
        }
    }
    let email = clean_email(&c.email).ok_or(BAD("Enter a valid e-mail address."))?;
    if c.password.chars().count() < 10 {
        return Err(BAD("Use at least 10 characters for the password."));
    }
    if c.password.len() > 256 {
        return Err(BAD("The password is too long."));
    }
    let pw = c.password;
    let hash = tokio::task::spawn_blocking(move || hash_password(&pw)).await.map_err(internal)??;
    let db = st.db.lock().unwrap();
    let inserted = db.execute("INSERT INTO users (email, hash, created) VALUES (?1, ?2, ?3)", params![email, hash, now() as i64]);
    match inserted {
        Ok(_) => {}
        Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::ConstraintViolation => {
            return Err(ApiError(StatusCode::CONFLICT, "An account with this e-mail already exists."));
        }
        Err(e) => return Err(internal(e)),
    }
    let id = db.last_insert_rowid();
    let (token, expires) = start_session(&db, id)?;
    Ok(Json(json!({ "token": token, "email": email, "expires": expires })))
}

fn too_many(st: &AppState, key: &str) -> bool {
    let mut f = st.fails.lock().unwrap();
    f.retain(|_, (_, at)| at.elapsed() < FAIL_WINDOW);
    f.get(key).is_some_and(|(n, _)| *n >= MAX_FAILS)
}
fn note_fail(st: &AppState, key: &str) {
    let mut f = st.fails.lock().unwrap();
    let e = f.entry(key.to_owned()).or_insert((0, Instant::now()));
    e.0 += 1;
}

async fn login(State(st): State<Shared>, Json(c): Json<Credentials>) -> Res<Json<Value>> {
    let email = clean_email(&c.email).ok_or(ApiError(StatusCode::UNAUTHORIZED, "E-mail or password is wrong."))?;
    if too_many(&st, &email) {
        return Err(ApiError(StatusCode::TOO_MANY_REQUESTS, "Too many attempts. Try again in a few minutes."));
    }
    let row: Option<(i64, String)> = {
        let db = st.db.lock().unwrap();
        db.query_row("SELECT id, hash FROM users WHERE email = ?1", params![email], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(internal)?
    };
    // Unknown address: still spend the hashing time, so the response does not give the account away.
    let (id, hash) = match &row {
        Some((id, h)) => (Some(*id), h.clone()),
        None => (None, st.dummy.clone()),
    };
    let pw = c.password;
    let good = tokio::task::spawn_blocking(move || verify_password(&pw, &hash)).await.map_err(internal)?;
    match (id, good) {
        (Some(id), true) => {
            st.fails.lock().unwrap().remove(&email);
            let db = st.db.lock().unwrap();
            let (token, expires) = start_session(&db, id)?;
            Ok(Json(json!({ "token": token, "email": email, "expires": expires })))
        }
        _ => {
            note_fail(&st, &email);
            Err(ApiError(StatusCode::UNAUTHORIZED, "E-mail or password is wrong."))
        }
    }
}

async fn logout(State(st): State<Shared>, headers: HeaderMap) -> Res<Json<Value>> {
    let (_, hash) = auth(&st, &headers)?;
    st.db.lock().unwrap().execute("DELETE FROM sessions WHERE hash = ?1", params![hash]).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

async fn me(State(st): State<Shared>, headers: HeaderMap) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    let db = st.db.lock().unwrap();
    let (email, created, used): (String, i64, i64) = db
        .query_row(
            "SELECT email, created, COALESCE((SELECT SUM(size) FROM files WHERE user_id = ?1), 0) FROM users WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(internal)?;
    Ok(Json(json!({ "email": email, "created": created, "used": used, "quota": st.cfg.quota })))
}

#[derive(Deserialize)]
struct PasswordChange {
    current: String,
    new: String,
}

async fn change_password(State(st): State<Shared>, headers: HeaderMap, Json(c): Json<PasswordChange>) -> Res<Json<Value>> {
    let (id, keep) = auth(&st, &headers)?;
    if c.new.chars().count() < 10 || c.new.len() > 256 {
        return Err(BAD("Use 10 to 256 characters for the new password."));
    }
    let old: String = st.db.lock().unwrap().query_row("SELECT hash FROM users WHERE id = ?1", params![id], |r| r.get(0)).map_err(internal)?;
    let current = c.current;
    if !tokio::task::spawn_blocking(move || verify_password(&current, &old)).await.map_err(internal)? {
        return Err(ApiError(StatusCode::FORBIDDEN, "The current password is wrong."));
    }
    let new = c.new;
    let hash = tokio::task::spawn_blocking(move || hash_password(&new)).await.map_err(internal)??;
    let db = st.db.lock().unwrap();
    db.execute("UPDATE users SET hash = ?1 WHERE id = ?2", params![hash, id]).map_err(internal)?;
    // other devices have to sign in again with the new password
    db.execute("DELETE FROM sessions WHERE user_id = ?1 AND hash != ?2", params![id, keep]).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Confirm {
    password: String,
}

async fn delete_account(State(st): State<Shared>, headers: HeaderMap, Json(c): Json<Confirm>) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    let hash: String = st.db.lock().unwrap().query_row("SELECT hash FROM users WHERE id = ?1", params![id], |r| r.get(0)).map_err(internal)?;
    let pw = c.password;
    if !tokio::task::spawn_blocking(move || verify_password(&pw, &hash)).await.map_err(internal)? {
        return Err(ApiError(StatusCode::FORBIDDEN, "The password is wrong."));
    }
    shares::remove_all(&st, id);
    {
        let db = st.db.lock().unwrap();
        db.execute("DELETE FROM files WHERE user_id = ?1", params![id]).map_err(internal)?;
        db.execute("DELETE FROM secrets WHERE user_id = ?1", params![id]).map_err(internal)?;
        db.execute("DELETE FROM sessions WHERE user_id = ?1", params![id]).map_err(internal)?;
        db.execute("DELETE FROM users WHERE id = ?1", params![id]).map_err(internal)?;
    }
    let _ = fs::remove_dir_all(user_dir(&st, id));
    Ok(Json(json!({ "ok": true })))
}

// ── secret: one opaque, client-side encrypted block per account (the app keeps its Google Drive access in it) ──

const MAX_SECRET: usize = 16 * 1024;

#[derive(Deserialize)]
struct Secret {
    blob: String,
}

async fn get_secret(State(st): State<Shared>, headers: HeaderMap) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    let blob: Option<String> = st.db.lock().unwrap().query_row("SELECT blob FROM secrets WHERE user_id = ?1", params![id], |r| r.get(0)).optional().map_err(internal)?;
    blob.map(|b| Json(json!({ "blob": b }))).ok_or(ApiError(StatusCode::NOT_FOUND, "Nothing stored."))
}

async fn put_secret(State(st): State<Shared>, headers: HeaderMap, Json(s): Json<Secret>) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    if s.blob.is_empty() || s.blob.len() > MAX_SECRET {
        return Err(BAD("The stored block has a bad size."));
    }
    st.db
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO secrets (user_id, blob, updated) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET blob = ?2, updated = ?3",
            params![id, s.blob, now() as i64],
        )
        .map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

async fn delete_secret(State(st): State<Shared>, headers: HeaderMap) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    st.db.lock().unwrap().execute("DELETE FROM secrets WHERE user_id = ?1", params![id]).map_err(internal)?;
    Ok(Json(json!({ "ok": true })))
}

// ── files ───────────────────────────────────────────────

fn disk_path(st: &AppState, user: i64, vault: &str, rel: &str) -> PathBuf {
    let mut p = user_dir(st, user).join(vault);
    for part in rel.split('/') {
        p.push(part);
    }
    p
}

fn entry(path: &str, md5: &str, size: i64, modified: i64) -> Value {
    json!({ "path": path, "md5": md5, "size": size, "modified": modified })
}

async fn list_files(State(st): State<Shared>, headers: HeaderMap, Path(vault): Path<String>) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    let vault = clean_vault(&vault).ok_or(BAD("Bad vault name."))?;
    let db = st.db.lock().unwrap();
    let mut q = db.prepare("SELECT path, md5, size, modified FROM files WHERE user_id = ?1 AND vault = ?2 ORDER BY path").map_err(internal)?;
    let rows = q
        .query_map(params![id, vault], |r| Ok(entry(&r.get::<_, String>(0)?, &r.get::<_, String>(1)?, r.get(2)?, r.get(3)?)))
        .map_err(internal)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(internal)?;
    Ok(Json(json!({ "files": rows })))
}

async fn put_file(State(st): State<Shared>, headers: HeaderMap, Path((vault, rel)): Path<(String, String)>, body: Bytes) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    let vault = clean_vault(&vault).ok_or(BAD("Bad vault name."))?;
    let rel = clean_path(&rel).ok_or(BAD("This file name is not allowed."))?;
    if body.len() > MAX_FILE {
        return Err(ApiError(StatusCode::PAYLOAD_TOO_LARGE, "The file is too large."));
    }
    let md5 = md5_hex(&body);
    let modified = now() as i64;
    {
        let db = st.db.lock().unwrap();
        let used: i64 = db
            .query_row("SELECT COALESCE(SUM(size), 0) FROM files WHERE user_id = ?1 AND NOT (vault = ?2 AND path = ?3)", params![id, vault, rel], |r| r.get(0))
            .map_err(internal)?;
        if used as u64 + body.len() as u64 > st.cfg.quota {
            return Err(ApiError(StatusCode::INSUFFICIENT_STORAGE, "Your storage is full."));
        }
    }
    let target = disk_path(&st, id, &vault, &rel);
    let write = || -> std::io::Result<()> {
        let dir = target.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
        fs::create_dir_all(dir)?;
        let tmp = dir.join(format!(".upload-{}", new_token()));
        fs::write(&tmp, &body)?;
        fs::rename(&tmp, &target)
    };
    write().map_err(internal)?;
    st.db
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO files (user_id, vault, path, md5, size, modified) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(user_id, vault, path) DO UPDATE SET md5 = ?4, size = ?5, modified = ?6",
            params![id, vault, rel, md5, body.len() as i64, modified],
        )
        .map_err(internal)?;
    Ok(Json(entry(&rel, &md5, body.len() as i64, modified)))
}

async fn get_file(State(st): State<Shared>, headers: HeaderMap, Path((vault, rel)): Path<(String, String)>) -> Res<Response> {
    let (id, _) = auth(&st, &headers)?;
    let vault = clean_vault(&vault).ok_or(BAD("Bad vault name."))?;
    let rel = clean_path(&rel).ok_or(BAD("This file name is not allowed."))?;
    let known: bool = st
        .db
        .lock()
        .unwrap()
        .query_row("SELECT 1 FROM files WHERE user_id = ?1 AND vault = ?2 AND path = ?3", params![id, vault, rel], |_| Ok(true))
        .optional()
        .map_err(internal)?
        .is_some();
    if !known {
        return Err(ApiError(StatusCode::NOT_FOUND, "No such file."));
    }
    let data = fs::read(disk_path(&st, id, &vault, &rel)).map_err(|_| ApiError(StatusCode::NOT_FOUND, "No such file."))?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream"), (header::X_CONTENT_TYPE_OPTIONS, "nosniff")], data).into_response())
}

async fn delete_file(State(st): State<Shared>, headers: HeaderMap, Path((vault, rel)): Path<(String, String)>) -> Res<Json<Value>> {
    let (id, _) = auth(&st, &headers)?;
    let vault = clean_vault(&vault).ok_or(BAD("Bad vault name."))?;
    let rel = clean_path(&rel).ok_or(BAD("This file name is not allowed."))?;
    st.db.lock().unwrap().execute("DELETE FROM files WHERE user_id = ?1 AND vault = ?2 AND path = ?3", params![id, vault, rel]).map_err(internal)?;
    let _ = fs::remove_file(disk_path(&st, id, &vault, &rel));
    Ok(Json(json!({ "ok": true })))
}

// ── wiring ──────────────────────────────────────────────

pub fn open_db(file: &FsPath) -> rusqlite::Result<Connection> {
    let db = Connection::open(file)?;
    db.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, created INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS secrets (user_id INTEGER PRIMARY KEY, blob TEXT NOT NULL, updated INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS files (user_id INTEGER NOT NULL, vault TEXT NOT NULL, path TEXT NOT NULL, md5 TEXT NOT NULL,
            size INTEGER NOT NULL, modified INTEGER NOT NULL, PRIMARY KEY (user_id, vault, path));
         CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL,
            updated INTEGER NOT NULL, expires INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS shares_user ON shares (user_id);",
    )?;
    Ok(db)
}

pub fn app(cfg: Config, db: Connection) -> Router {
    build(cfg, db).0
}

fn build(cfg: Config, db: Connection) -> (Router, Shared) {
    let dummy = hash_password("not a real password").unwrap_or_default();
    let st = Arc::new(AppState { db: Mutex::new(db), cfg, fails: Mutex::new(HashMap::new()), dummy, hits: Mutex::new(HashMap::new()) });
    let router = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/v1/register", post(register))
        .route("/v1/login", post(login))
        .route("/v1/logout", post(logout))
        .route("/v1/me", get(me))
        .route("/v1/password", post(change_password))
        .route("/v1/account", delete(delete_account))
        .route("/v1/secret", get(get_secret).put(put_secret).delete(delete_secret))
        .route("/v1/vaults/{vault}/files", get(list_files))
        .route("/v1/vaults/{vault}/files/{*path}", get(get_file).put(put_file).delete(delete_file))
        .merge(shares::routes())
        .layer(DefaultBodyLimit::max(MAX_FILE + 1024))
        .with_state(st.clone());
    (router, st)
}

#[tokio::main]
async fn main() {
    let data = PathBuf::from(std::env::var("NIB_DATA").unwrap_or_else(|_| "data".into()));
    fs::create_dir_all(&data).expect("cannot create the data directory");
    let bind: SocketAddr = std::env::var("NIB_BIND").unwrap_or_else(|_| "127.0.0.1:8787".into()).parse().expect("NIB_BIND must look like 127.0.0.1:8787");
    let quota_mb: u64 = std::env::var("NIB_QUOTA_MB").ok().and_then(|v| v.parse().ok()).unwrap_or(1024);
    let allow_register = std::env::var("NIB_ALLOW_REGISTER").map(|v| v != "0").unwrap_or(true);
    let max_users: u64 = std::env::var("NIB_MAX_USERS").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let db = open_db(&data.join("nib.sqlite")).expect("cannot open the database");
    let mb = |name: &str, default: u64| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default) * 1024 * 1024;
    let share_max = (mb("NIB_SHARE_MAX_MB", 16) as usize).min(MAX_FILE);
    let share_quota = mb("NIB_SHARE_QUOTA_MB", 200);
    let share_web = PathBuf::from(std::env::var("NIB_SHARE_WEB").unwrap_or_else(|_| "share-web".into()));
    let (router, st) = build(Config { data, allow_register, quota: quota_mb * 1024 * 1024, max_users, share_max, share_quota, share_web }, db);
    // expired pages are deleted even when nobody asks for them
    tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_secs(600));
        loop {
            every.tick().await;
            shares::purge(&st);
        }
    });
    let listener = tokio::net::TcpListener::bind(bind).await.expect("cannot bind");
    println!("nib-server listening on http://{bind} (registration {})", if allow_register { "open" } else { "closed" });
    axum::serve(listener, router).with_graceful_shutdown(async { let _ = tokio::signal::ctrl_c().await; }).await.expect("server error");
}

mod shares;

#[cfg(test)]
mod tests;
