//! Read-only share links. The server only ever holds ciphertext: the app encrypts the rendered note with a random key that
//! lives in the link's `#fragment` (never sent by a browser). See `web/js/share-crypto.js` for the format.
//!
//! * Owner routes (bearer token, checked per owner): `GET|POST /v1/shares`, `PUT|DELETE /v1/shares/{id}`,
//!   `POST /v1/shares/{id}/expiry`.
//! * Public: `GET /v1/public/shares/{id}` (the ciphertext), `GET /s/{id}` (the reader page), `GET /s/assets/{file}`.
//! * Missing, expired, revoked and never-filled shares all answer with the same 404.

use super::*;
use axum::extract::{Query, Request};
use axum::middleware::Next;

const MAGIC: &[u8] = b"NIBS\x01";
const MIN_BLOB: usize = 5 + 1 + 4 + 16 + 12 + 16;
const MAX_SHARES: i64 = 200;
const RESERVE_SECS: i64 = 3600;
const WINDOW: Duration = Duration::from_secs(10 * 60);
const PUBLIC_HITS: u32 = 240;
const OWNER_HITS: u32 = 240;
const GONE: ApiError = ApiError(StatusCode::NOT_FOUND, "This page is not available.");

const PAGE_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'";
const DATA_CSP: &str = "default-src 'none'; frame-ancestors 'none'; sandbox";

/// 128 random bits, 22 characters of base64url.
fn new_id() -> String {
    let mut b = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}

/// The only ids that ever touch the file system.
pub fn clean_id(id: &str) -> Option<&str> {
    (id.len() == 22 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')).then_some(id)
}

fn blob_path(st: &AppState, id: &str) -> PathBuf {
    st.cfg.data.join("shares").join(id)
}

/// Fixed window counter. `false` once `key` has used up `max` hits.
fn allow(st: &AppState, key: String, max: u32) -> bool {
    let mut h = st.hits.lock().unwrap();
    if h.len() > 4096 {
        h.retain(|_, (_, at)| at.elapsed() < WINDOW);
        if h.len() > 100_000 {
            h.clear();
        }
    }
    let e = h.entry(key).or_insert((0, Instant::now()));
    if e.1.elapsed() >= WINDOW {
        *e = (0, Instant::now());
    }
    e.0 += 1;
    e.0 <= max
}

const SLOW_DOWN: ApiError = ApiError(StatusCode::TOO_MANY_REQUESTS, "Too many requests. Try again in a few minutes.");

/// The reader's address as the reverse proxy reports it (the server itself listens on localhost).
fn client_ip(h: &HeaderMap) -> String {
    let get = |n: &str| h.get(n).and_then(|v| v.to_str().ok());
    get("x-real-ip")
        .or_else(|| get("x-forwarded-for").and_then(|v| v.rsplit(',').next()))
        .map(|v| v.trim().chars().take(64).collect())
        .unwrap_or_default()
}

fn owner(st: &AppState, h: &HeaderMap) -> Res<i64> {
    let (user, _) = auth(st, h)?;
    if !allow(st, format!("u{user}"), OWNER_HITS) {
        return Err(SLOW_DOWN);
    }
    Ok(user)
}

/// Removes expired shares and reservations that were never filled.
pub fn purge(st: &AppState) {
    let db = st.db.lock().unwrap();
    let now = now() as i64;
    let dead: Vec<String> = db
        .prepare("SELECT id FROM shares WHERE (expires > 0 AND expires <= ?1) OR (size = 0 AND created <= ?2)")
        .and_then(|mut q| q.query_map(params![now, now - RESERVE_SECS], |r| r.get(0))?.collect())
        .unwrap_or_default();
    for id in dead {
        remove(st, &db, &id);
    }
}

/// Ciphertext first, then the row. Call with the database lock held, so an upload cannot slip in between.
fn remove(st: &AppState, db: &Connection, id: &str) {
    if clean_id(id).is_some() {
        match fs::remove_file(blob_path(st, id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                eprintln!("cannot delete a share file: {e}");
                return; // keep the row, so the next purge or revoke tries again
            }
            _ => {}
        }
    }
    if let Err(e) = db.execute("DELETE FROM shares WHERE id = ?1", params![id]) {
        eprintln!("cannot delete a share: {e}");
    }
}

pub fn remove_all(st: &AppState, user: i64) {
    let db = st.db.lock().unwrap();
    let ids: Vec<String> = db
        .prepare("SELECT id FROM shares WHERE user_id = ?1")
        .and_then(|mut q| q.query_map(params![user], |r| r.get(0))?.collect())
        .unwrap_or_default();
    for id in ids {
        remove(st, &db, &id);
    }
}

fn expiry(days: u32) -> Res<i64> {
    match days {
        0 => Ok(0),
        1 | 7 | 30 => Ok(now() as i64 + i64::from(days) * 86_400),
        _ => Err(BAD("Choose 1, 7 or 30 days, or never.")),
    }
}

#[derive(Deserialize)]
struct Days {
    days: Option<u32>,
}

async fn create(State(st): State<Shared>, headers: HeaderMap, Json(d): Json<Days>) -> Res<Json<Value>> {
    let user = owner(&st, &headers)?;
    let expires = expiry(d.days.unwrap_or(30))?;
    purge(&st);
    let id = new_id();
    let db = st.db.lock().unwrap();
    let count: i64 = db.query_row("SELECT COUNT(*) FROM shares WHERE user_id = ?1", params![user], |r| r.get(0)).map_err(internal)?;
    if count >= MAX_SHARES {
        return Err(ApiError(StatusCode::INSUFFICIENT_STORAGE, "You have too many shared pages. Stop sharing one first."));
    }
    let t = now() as i64;
    db.execute("INSERT INTO shares (id, user_id, size, created, updated, expires) VALUES (?1, ?2, 0, ?3, ?3, ?4)", params![id, user, t, expires]).map_err(internal)?;
    Ok(Json(json!({ "id": id, "expires": expires })))
}

async fn list(State(st): State<Shared>, headers: HeaderMap) -> Res<Json<Value>> {
    let user = owner(&st, &headers)?;
    purge(&st);
    let db = st.db.lock().unwrap();
    let mut q = db.prepare("SELECT id, size, created, updated, expires FROM shares WHERE user_id = ?1 AND size > 0 ORDER BY created DESC").map_err(internal)?;
    let rows = q
        .query_map(params![user], |r| {
            Ok(json!({ "id": r.get::<_, String>(0)?, "size": r.get::<_, i64>(1)?, "created": r.get::<_, i64>(2)?, "updated": r.get::<_, i64>(3)?, "expires": r.get::<_, i64>(4)? }))
        })
        .map_err(internal)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(internal)?;
    Ok(Json(json!({ "shares": rows })))
}

/// The share `id` of this user that has not expired: its expiry. Someone else's share looks like a missing one.
fn owned(db: &Connection, user: i64, id: &str) -> Res<i64> {
    db.query_row("SELECT expires FROM shares WHERE id = ?1 AND user_id = ?2 AND (expires = 0 OR expires > ?3)", params![id, user, now() as i64], |r| r.get(0))
        .optional()
        .map_err(internal)?
        .ok_or(GONE)
}

/// Creates or replaces the ciphertext. The file is written next to its place and renamed into it.
async fn upload(State(st): State<Shared>, headers: HeaderMap, Path(id): Path<String>, Query(d): Query<Days>, body: Bytes) -> Res<Json<Value>> {
    let user = owner(&st, &headers)?;
    let id = clean_id(&id).ok_or(GONE)?;
    let expires = d.days.map(expiry).transpose()?;
    if body.len() > st.cfg.share_max {
        return Err(ApiError(StatusCode::PAYLOAD_TOO_LARGE, "This note is too large to share."));
    }
    if body.len() < MIN_BLOB || !body.starts_with(MAGIC) {
        return Err(BAD("This is not an encrypted page."));
    }
    let db = st.db.lock().unwrap();
    let expires = expires.map_or_else(|| owned(&db, user, id), |e| owned(&db, user, id).map(|_| e))?;
    let used: i64 = db.query_row("SELECT COALESCE(SUM(size), 0) FROM shares WHERE user_id = ?1 AND id != ?2", params![user, id], |r| r.get(0)).map_err(internal)?;
    if used as u64 + body.len() as u64 > st.cfg.share_quota {
        return Err(ApiError(StatusCode::INSUFFICIENT_STORAGE, "Your space for shared pages is full."));
    }
    let dir = st.cfg.data.join("shares");
    let tmp = dir.join(format!(".upload-{}", new_id()));
    let write = || -> std::io::Result<()> {
        fs::create_dir_all(&dir)?;
        let mut f = fs::File::create(&tmp)?;
        std::io::Write::write_all(&mut f, &body)?;
        f.sync_all()?;
        fs::rename(&tmp, blob_path(&st, id))
    };
    if let Err(e) = write() {
        let _ = fs::remove_file(&tmp);
        return Err(internal(e));
    }
    let t = now() as i64;
    db.execute("UPDATE shares SET size = ?1, updated = ?2, expires = ?3 WHERE id = ?4", params![body.len() as i64, t, expires, id]).map_err(internal)?;
    Ok(Json(json!({ "id": id, "size": body.len(), "updated": t, "expires": expires })))
}

async fn set_expiry(State(st): State<Shared>, headers: HeaderMap, Path(id): Path<String>, Json(d): Json<Days>) -> Res<Json<Value>> {
    let user = owner(&st, &headers)?;
    let id = clean_id(&id).ok_or(GONE)?;
    let expires = expiry(d.days.ok_or(BAD("Choose 1, 7 or 30 days, or never."))?)?;
    let db = st.db.lock().unwrap();
    owned(&db, user, id)?;
    db.execute("UPDATE shares SET expires = ?1 WHERE id = ?2", params![expires, id]).map_err(internal)?;
    Ok(Json(json!({ "id": id, "expires": expires })))
}

async fn revoke(State(st): State<Shared>, headers: HeaderMap, Path(id): Path<String>) -> Res<Json<Value>> {
    let user = owner(&st, &headers)?;
    let id = clean_id(&id).ok_or(GONE)?;
    let db = st.db.lock().unwrap();
    let mine: bool = db.query_row("SELECT 1 FROM shares WHERE id = ?1 AND user_id = ?2", params![id, user], |_| Ok(true)).optional().map_err(internal)?.is_some();
    if !mine {
        return Err(GONE);
    }
    remove(&st, &db, id);
    if blob_path(&st, id).exists() {
        return Err(ApiError(StatusCode::INTERNAL_SERVER_ERROR, "Server error."));
    }
    Ok(Json(json!({ "ok": true })))
}

// ── public ──────────────────────────────────────────────

async fn read(State(st): State<Shared>, headers: HeaderMap, Path(id): Path<String>) -> Res<Response> {
    if !allow(&st, format!("ip{}", client_ip(&headers)), PUBLIC_HITS) {
        return Err(SLOW_DOWN);
    }
    let id = clean_id(&id).ok_or(GONE)?;
    let data = {
        let db = st.db.lock().unwrap();
        let live: bool = db
            .query_row("SELECT 1 FROM shares WHERE id = ?1 AND size > 0 AND (expires = 0 OR expires > ?2)", params![id, now() as i64], |_| Ok(true))
            .optional()
            .map_err(internal)?
            .is_some();
        if !live {
            return Err(GONE);
        }
        fs::read(blob_path(&st, id)).map_err(|_| GONE)?
    };
    Ok(([(header::CONTENT_TYPE, "application/octet-stream"), (header::CONTENT_DISPOSITION, "attachment")], data).into_response())
}

/// A file of the built reader (`web/dist-share`). Single plain names only.
fn asset(st: &AppState, name: &str, csp: &'static str) -> Res<Response> {
    let ok = !name.is_empty() && !name.starts_with('.') && name.len() <= 100 && name.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c));
    let kind = match name.rsplit_once('.').map(|x| x.1) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        _ => return Err(GONE),
    };
    if !ok {
        return Err(GONE);
    }
    let data = fs::read(st.cfg.share_web.join(name)).map_err(|_| GONE)?;
    Ok(([(header::CONTENT_TYPE, kind), (header::CONTENT_SECURITY_POLICY, csp)], data).into_response())
}

/// The same page for every well-formed id: whether a share exists is only answered by the data route.
async fn page(State(st): State<Shared>, Path(id): Path<String>) -> Res<Response> {
    clean_id(&id).ok_or(GONE)?;
    asset(&st, "index.html", PAGE_CSP)
}

async fn page_asset(State(st): State<Shared>, Path(file): Path<String>) -> Res<Response> {
    asset(&st, &file, DATA_CSP)
}

/// Headers of everything that has to do with shares, errors included.
async fn harden(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    for (name, value) in [
        ("cache-control", "no-store"),
        ("referrer-policy", "no-referrer"),
        ("x-robots-tag", "noindex, nofollow"),
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("cross-origin-opener-policy", "same-origin"),
        ("cross-origin-resource-policy", "same-origin"),
    ] {
        h.insert(name, axum::http::HeaderValue::from_static(value));
    }
    if !h.contains_key(header::CONTENT_SECURITY_POLICY) {
        h.insert(header::CONTENT_SECURITY_POLICY, axum::http::HeaderValue::from_static(DATA_CSP));
    }
    res
}

pub fn routes() -> Router<Shared> {
    Router::new()
        .route("/v1/shares", get(list).post(create))
        .route("/v1/shares/{id}", axum::routing::put(upload).delete(revoke))
        .route("/v1/shares/{id}/expiry", post(set_expiry))
        .route("/v1/public/shares/{id}", get(read))
        .route("/s/{id}", get(page))
        .route("/s/assets/{file}", get(page_asset))
        .layer(axum::middleware::from_fn(harden))
}
