use super::*;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use tower::ServiceExt;

fn server(allow: bool, quota: u64) -> (Router, tempdir::Dir) {
    server_with(allow, quota, 0)
}
fn server_with(allow: bool, quota: u64, max_users: u64) -> (Router, tempdir::Dir) {
    let dir = tempdir::Dir::new();
    let db = open_db(&dir.path().join("t.sqlite")).unwrap();
    (app(config(dir.path(), allow, quota, max_users), db), dir)
}

fn config(dir: &std::path::Path, allow_register: bool, quota: u64, max_users: u64) -> Config {
    Config { data: dir.to_path_buf(), allow_register, quota, max_users, share_max: 1 << 20, share_quota: 3 << 20, share_web: dir.join("share-web") }
}

mod tempdir {
    use std::path::{Path, PathBuf};
    pub struct Dir(PathBuf);
    impl Dir {
        pub fn new() -> Self {
            let p = std::env::temp_dir().join(format!("nib-server-test-{}", super::new_token()));
            std::fs::create_dir_all(&p).unwrap();
            Dir(p)
        }
        pub fn path(&self) -> &Path { &self.0 }
    }
    impl Drop for Dir {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }
}

async fn call(app: &Router, method: &str, uri: &str, token: Option<&str>, body: Option<Value>, raw: Option<&[u8]>) -> (StatusCode, Vec<u8>) {
    let mut b = Request::builder().method(method).uri(uri);
    if let Some(t) = token { b = b.header("authorization", format!("Bearer {t}")); }
    let req = if let Some(j) = body {
        b.header("content-type", "application/json").body(Body::from(j.to_string())).unwrap()
    } else {
        b.body(Body::from(raw.unwrap_or_default().to_vec())).unwrap()
    };
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    (status, res.into_body().collect().await.unwrap().to_bytes().to_vec())
}
fn json(b: &[u8]) -> Value { serde_json::from_slice(b).unwrap_or(Value::Null) }

async fn signup(app: &Router, email: &str) -> String {
    let (s, b) = call(app, "POST", "/v1/register", None, Some(json!({"email": email, "password": "correct horse battery"})), None).await;
    assert_eq!(s, StatusCode::OK, "{}", String::from_utf8_lossy(&b));
    json(&b)["token"].as_str().unwrap().to_owned()
}

#[test]
fn email_and_path_rules() {
    assert_eq!(clean_email("  Me@Example.COM "), Some("me@example.com".into()));
    for bad in ["", "a", "a@b", "a@@b.c", "a b@c.de", "@x.de", "a@.de", "a@de."] { assert!(clean_email(bad).is_none(), "{bad}"); }
    assert!(clean_path("Notes/a.md").is_some());
    assert!(clean_path(".attachments/img.png").is_some());
    for bad in ["../a.md", "a/../b.md", "/etc/passwd.md", "a//b.md", ".hidden.md", "x/.git/a.md", "a.txt", "a\\b.md", ".attachments", "a/./b.md", ""] {
        assert!(clean_path(bad).is_none(), "{bad}");
    }
}

#[tokio::test]
async fn register_login_and_session() {
    let (app, _d) = server(true, 1 << 30);
    let token = signup(&app, "A@Example.com").await;
    let (s, b) = call(&app, "GET", "/v1/me", Some(&token), None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(json(&b)["email"], "a@example.com");
    // duplicate, weak password, bad email
    let (s, _) = call(&app, "POST", "/v1/register", None, Some(json!({"email":"a@example.com","password":"another long one"})), None).await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (s, _) = call(&app, "POST", "/v1/register", None, Some(json!({"email":"b@example.com","password":"short"})), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = call(&app, "POST", "/v1/register", None, Some(json!({"email":"nope","password":"long enough password"})), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // login: right and wrong
    let (s, b) = call(&app, "POST", "/v1/login", None, Some(json!({"email":"a@example.com","password":"correct horse battery"})), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_ne!(json(&b)["token"].as_str().unwrap(), token);
    let (s, _) = call(&app, "POST", "/v1/login", None, Some(json!({"email":"a@example.com","password":"wrong"})), None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _) = call(&app, "POST", "/v1/login", None, Some(json!({"email":"ghost@example.com","password":"wrong"})), None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // logout kills the token
    let (s, _) = call(&app, "POST", "/v1/logout", Some(&token), None, None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "GET", "/v1/me", Some(&token), None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _) = call(&app, "GET", "/v1/me", None, None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn login_locks_after_repeated_failures() {
    let (app, _d) = server(true, 1 << 30);
    signup(&app, "lock@example.com").await;
    for _ in 0..MAX_FAILS {
        let (s, _) = call(&app, "POST", "/v1/login", None, Some(json!({"email":"lock@example.com","password":"nope nope nope"})), None).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED);
    }
    let (s, _) = call(&app, "POST", "/v1/login", None, Some(json!({"email":"lock@example.com","password":"correct horse battery"})), None).await;
    assert_eq!(s, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn closed_registration() {
    let (app, _d) = server(false, 1 << 30);
    let (s, _) = call(&app, "POST", "/v1/register", None, Some(json!({"email":"a@example.com","password":"correct horse battery"})), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn files_round_trip_and_isolation() {
    let (app, _d) = server(true, 1 << 30);
    let a = signup(&app, "a@example.com").await;
    let b = signup(&app, "b@example.com").await;
    let (s, r) = call(&app, "PUT", "/v1/vaults/main/files/Notes/hello.md", Some(&a), None, Some(b"# Hi")).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(json(&r)["md5"], md5_hex(b"# Hi"));
    let (s, r) = call(&app, "GET", "/v1/vaults/main/files", Some(&a), None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(json(&r)["files"][0]["path"], "Notes/hello.md");
    let (s, r) = call(&app, "GET", "/v1/vaults/main/files/Notes/hello.md", Some(&a), None, None).await;
    assert_eq!((s, r.as_slice()), (StatusCode::OK, b"# Hi".as_slice()));
    // update replaces
    call(&app, "PUT", "/v1/vaults/main/files/Notes/hello.md", Some(&a), None, Some(b"# Changed")).await;
    let (_, r) = call(&app, "GET", "/v1/vaults/main/files/Notes/hello.md", Some(&a), None, None).await;
    assert_eq!(r, b"# Changed");
    // another account sees nothing and cannot read it
    let (_, r) = call(&app, "GET", "/v1/vaults/main/files", Some(&b), None, None).await;
    assert_eq!(json(&r)["files"].as_array().unwrap().len(), 0);
    let (s, _) = call(&app, "GET", "/v1/vaults/main/files/Notes/hello.md", Some(&b), None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // delete
    let (s, _) = call(&app, "DELETE", "/v1/vaults/main/files/Notes/hello.md", Some(&a), None, None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "GET", "/v1/vaults/main/files/Notes/hello.md", Some(&a), None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // no token
    let (s, _) = call(&app, "GET", "/v1/vaults/main/files", None, None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn bad_paths_and_quota_are_refused() {
    let (app, dir) = server(true, 10);
    let t = signup(&app, "q@example.com").await;
    for bad in ["../x.md", "%2e%2e/x.md", "a/%2e%2e/b.md", "note.txt", ".hidden.md"] {
        let (s, _) = call(&app, "PUT", &format!("/v1/vaults/main/files/{bad}"), Some(&t), None, Some(b"x")).await;
        assert!(s == StatusCode::BAD_REQUEST || s == StatusCode::NOT_FOUND, "{bad} -> {s}");
    }
    let (s, _) = call(&app, "PUT", "/v1/vaults/..%2Fother/files/a.md", Some(&t), None, Some(b"x")).await;
    assert!(s == StatusCode::BAD_REQUEST || s == StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "PUT", "/v1/vaults/main/files/big.md", Some(&t), None, Some(b"0123456789ABCDEF")).await;
    assert_eq!(s, StatusCode::INSUFFICIENT_STORAGE);
    // nothing escaped the data directory
    assert!(!dir.path().parent().unwrap().join("x.md").exists());
}

#[tokio::test]
async fn password_change_and_account_deletion() {
    let (app, dir) = server(true, 1 << 30);
    let t1 = signup(&app, "p@example.com").await;
    let (_, b) = call(&app, "POST", "/v1/login", None, Some(json!({"email":"p@example.com","password":"correct horse battery"})), None).await;
    let t2 = json(&b)["token"].as_str().unwrap().to_owned();
    let (s, _) = call(&app, "POST", "/v1/password", Some(&t1), Some(json!({"current":"wrong wrong wrong","new":"a brand new password"})), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "POST", "/v1/password", Some(&t1), Some(json!({"current":"correct horse battery","new":"a brand new password"})), None).await;
    assert_eq!(s, StatusCode::OK);
    // the changing device stays signed in, the other one is out
    assert_eq!(call(&app, "GET", "/v1/me", Some(&t1), None, None).await.0, StatusCode::OK);
    assert_eq!(call(&app, "GET", "/v1/me", Some(&t2), None, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(call(&app, "POST", "/v1/login", None, Some(json!({"email":"p@example.com","password":"a brand new password"})), None).await.0, StatusCode::OK);
    // deletion needs the password and removes the data
    call(&app, "PUT", "/v1/vaults/main/files/a.md", Some(&t1), None, Some(b"x")).await;
    assert_eq!(call(&app, "DELETE", "/v1/account", Some(&t1), Some(json!({"password":"nope"})), None).await.0, StatusCode::FORBIDDEN);
    assert_eq!(call(&app, "DELETE", "/v1/account", Some(&t1), Some(json!({"password":"a brand new password"})), None).await.0, StatusCode::OK);
    assert_eq!(call(&app, "GET", "/v1/me", Some(&t1), None, None).await.0, StatusCode::UNAUTHORIZED);
    assert!(!dir.path().join("users/1").exists());
}

#[tokio::test]
async fn secret_block_round_trip() {
    let (app, _d) = server(true, 1 << 30);
    let a = signup(&app, "a@example.com").await;
    let b = signup(&app, "b@example.com").await;
    assert_eq!(call(&app, "GET", "/v1/secret", Some(&a), None, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(call(&app, "PUT", "/v1/secret", Some(&a), Some(json!({"blob": "opaque-1"})), None).await.0, StatusCode::OK);
    assert_eq!(call(&app, "PUT", "/v1/secret", Some(&a), Some(json!({"blob": "opaque-2"})), None).await.0, StatusCode::OK);
    let (_, r) = call(&app, "GET", "/v1/secret", Some(&a), None, None).await;
    assert_eq!(json(&r)["blob"], "opaque-2");
    // other accounts and anonymous callers see nothing
    assert_eq!(call(&app, "GET", "/v1/secret", Some(&b), None, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(call(&app, "GET", "/v1/secret", None, None, None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(call(&app, "PUT", "/v1/secret", Some(&a), Some(json!({"blob": ""})), None).await.0, StatusCode::BAD_REQUEST);
    let big = "x".repeat(MAX_SECRET + 1);
    assert_eq!(call(&app, "PUT", "/v1/secret", Some(&a), Some(json!({"blob": big})), None).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(call(&app, "DELETE", "/v1/secret", Some(&a), None, None).await.0, StatusCode::OK);
    assert_eq!(call(&app, "GET", "/v1/secret", Some(&a), None, None).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn registration_closes_at_the_user_limit() {
    let (app, _d) = server_with(true, 1 << 30, 1);
    signup(&app, "first@example.com").await;
    let (s, _) = call(&app, "POST", "/v1/register", None, Some(json!({"email":"second@example.com","password":"correct horse battery"})), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // the first account can still sign in
    let (s, _) = call(&app, "POST", "/v1/login", None, Some(json!({"email":"first@example.com","password":"correct horse battery"})), None).await;
    assert_eq!(s, StatusCode::OK);
}

// ── shares ──────────────────────────────────────────────

fn blob(n: usize) -> Vec<u8> {
    let mut b = b"NIBS\x01".to_vec();
    b.resize(n.max(64), 7);
    b
}
async fn share(app: &Router, token: &str, days: u32) -> String {
    let (s, b) = call(app, "POST", "/v1/shares", Some(token), Some(json!({ "days": days })), None).await;
    assert_eq!(s, StatusCode::OK, "{}", String::from_utf8_lossy(&b));
    json(&b)["id"].as_str().unwrap().to_owned()
}
async fn status(app: &Router, method: &str, uri: &str, token: Option<&str>) -> StatusCode {
    call(app, method, uri, token, None, None).await.0
}

#[tokio::test]
async fn shares_round_trip_update_and_revoke() {
    let (app, dir) = server(true, 1 << 30);
    let a = signup(&app, "a@example.com").await;
    let id = share(&app, &a, 30).await;
    assert_eq!(id.len(), 22);
    let public = format!("/v1/public/shares/{id}");
    // reserved but not filled looks exactly like missing
    let (s0, b0) = call(&app, "GET", &public, None, None, None).await;
    let (s1, b1) = call(&app, "GET", "/v1/public/shares/AAAAAAAAAAAAAAAAAAAAAA", None, None, None).await;
    assert_eq!((s0, &b0), (s1, &b1));
    assert_eq!(s0, StatusCode::NOT_FOUND);

    let (s, _) = call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(100))).await;
    assert_eq!(s, StatusCode::OK);
    let (s, b) = call(&app, "GET", &public, None, None, None).await;
    assert_eq!((s, b), (StatusCode::OK, blob(100)));
    let (s, _) = call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(200))).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(call(&app, "GET", &public, None, None, None).await.1, blob(200));
    let (_, b) = call(&app, "GET", "/v1/shares", Some(&a), None, None).await;
    assert_eq!(json(&b)["shares"][0]["id"], id.as_str());
    assert_eq!(json(&b)["shares"][0]["size"], 200);
    assert!(dir.path().join("shares").join(&id).exists());

    assert_eq!(status(&app, "DELETE", &format!("/v1/shares/{id}"), Some(&a)).await, StatusCode::OK);
    assert!(!dir.path().join("shares").join(&id).exists(), "ciphertext must be gone at once");
    let (s2, b2) = call(&app, "GET", &public, None, None, None).await;
    assert_eq!((s2, b2), (s1, b1));
    // a revoked id cannot be filled again
    assert_eq!(call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(100))).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn shares_need_auth_and_belong_to_their_owner() {
    let (app, _d) = server(true, 1 << 30);
    let a = signup(&app, "a@example.com").await;
    let b = signup(&app, "b@example.com").await;
    let id = share(&app, &a, 30).await;
    call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(100))).await;
    for (m, u) in [("GET", "/v1/shares".to_owned()), ("PUT", format!("/v1/shares/{id}")), ("DELETE", format!("/v1/shares/{id}"))] {
        assert_eq!(status(&app, m, &u, None).await, StatusCode::UNAUTHORIZED, "{m} {u}");
        assert_eq!(status(&app, m, &u, Some("nonsense")).await, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(call(&app, "POST", "/v1/shares", None, Some(json!({"days": 1})), None).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&b), None, Some(&blob(70))).await.0, StatusCode::NOT_FOUND);
    assert_eq!(status(&app, "DELETE", &format!("/v1/shares/{id}"), Some(&b)).await, StatusCode::NOT_FOUND);
    assert_eq!(call(&app, "POST", &format!("/v1/shares/{id}/expiry"), Some(&b), Some(json!({"days": 0})), None).await.0, StatusCode::NOT_FOUND);
    let (_, l) = call(&app, "GET", "/v1/shares", Some(&b), None, None).await;
    assert_eq!(json(&l)["shares"].as_array().unwrap().len(), 0);
    assert_eq!(call(&app, "GET", &format!("/v1/public/shares/{id}"), None, None, None).await.1, blob(100));
}

#[tokio::test]
async fn expired_shares_are_gone_and_deleted() {
    let dir = tempdir::Dir::new();
    let file = dir.path().join("t.sqlite");
    let app = app(config(dir.path(), true, 1 << 30, 0), open_db(&file).unwrap());
    let a = signup(&app, "a@example.com").await;
    let id = share(&app, &a, 1).await;
    call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(100))).await;
    open_db(&file).unwrap().execute("UPDATE shares SET expires = 1", []).unwrap();
    let (s, b) = call(&app, "GET", &format!("/v1/public/shares/{id}"), None, None, None).await;
    let (s1, b1) = call(&app, "GET", "/v1/public/shares/AAAAAAAAAAAAAAAAAAAAAA", None, None, None).await;
    assert_eq!((s, b), (s1, b1));
    assert_eq!(call(&app, "POST", &format!("/v1/shares/{id}/expiry"), Some(&a), Some(json!({"days": 7})), None).await.0, StatusCode::NOT_FOUND, "no revival");
    status(&app, "GET", "/v1/shares", Some(&a)).await; // purges
    assert!(!dir.path().join("shares").join(&id).exists());
}

#[tokio::test]
async fn share_limits_and_validation() {
    let (app, dir) = server(true, 1 << 30);
    let a = signup(&app, "a@example.com").await;
    assert_eq!(call(&app, "POST", "/v1/shares", Some(&a), Some(json!({"days": 365})), None).await.0, StatusCode::BAD_REQUEST);
    let id = share(&app, &a, 0).await;
    let url = format!("/v1/shares/{id}");
    assert_eq!(call(&app, "PUT", &url, Some(&a), None, Some(b"<html>plain text upload is not wanted here, not at all, no</html>")).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(call(&app, "PUT", &url, Some(&a), None, Some(&blob((1 << 20) + 1))).await.0, StatusCode::PAYLOAD_TOO_LARGE);
    for n in 0..3 {
        let id = share(&app, &a, 0).await;
        assert_eq!(call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(1 << 20))).await.0, StatusCode::OK, "{n}");
    }
    assert_eq!(call(&app, "PUT", &url, Some(&a), None, Some(&blob(100))).await.0, StatusCode::INSUFFICIENT_STORAGE);
    // traversal and odd ids never reach the file system
    for bad in ["..%2F..%2Ft.sqlite", "..", "%2e%2e", "AAAAAAAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAAAAAAA.", "AAAAAAAAAAAAAAAAAAAAAAA"] {
        for (m, u) in [("GET", format!("/v1/public/shares/{bad}")), ("GET", format!("/s/{bad}")), ("GET", format!("/s/assets/{bad}"))] {
            assert_eq!(status(&app, m, &u, None).await, StatusCode::NOT_FOUND, "{u}");
        }
        assert_eq!(status(&app, "DELETE", &format!("/v1/shares/{bad}"), Some(&a)).await, StatusCode::NOT_FOUND);
    }
    assert!(dir.path().join("t.sqlite").exists());
}

#[tokio::test]
async fn share_count_and_rate_limits() {
    let (app, _d) = server(true, 1 << 30);
    let a = signup(&app, "a@example.com").await;
    let mut limited = false;
    for _ in 0..260 {
        let req = Request::builder().uri("/v1/public/shares/AAAAAAAAAAAAAAAAAAAAAA").header("x-real-ip", "203.0.113.9").body(Body::empty()).unwrap();
        limited |= app.clone().oneshot(req).await.unwrap().status() == StatusCode::TOO_MANY_REQUESTS;
    }
    assert!(limited);
    let req = Request::builder().uri("/v1/public/shares/AAAAAAAAAAAAAAAAAAAAAA").header("x-real-ip", "203.0.113.10").body(Body::empty()).unwrap();
    assert_eq!(app.clone().oneshot(req).await.unwrap().status(), StatusCode::NOT_FOUND, "another reader is not affected");
    for _ in 0..200 {
        share(&app, &a, 1).await;
    }
    assert_eq!(call(&app, "POST", "/v1/shares", Some(&a), Some(json!({"days": 1})), None).await.0, StatusCode::INSUFFICIENT_STORAGE);
}

#[tokio::test]
async fn share_responses_carry_the_security_headers() {
    let (app, dir) = server(true, 1 << 30);
    std::fs::create_dir_all(dir.path().join("share-web")).unwrap();
    std::fs::write(dir.path().join("share-web/index.html"), "<!doctype html>reader").unwrap();
    std::fs::write(dir.path().join("share-web/reader.js"), "1").unwrap();
    let a = signup(&app, "a@example.com").await;
    let id = share(&app, &a, 30).await;
    call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(100))).await;
    for uri in [format!("/s/{id}"), "/s/assets/reader.js".to_owned(), format!("/v1/public/shares/{id}"), "/v1/public/shares/AAAAAAAAAAAAAAAAAAAAAA".to_owned(), "/v1/shares".to_owned()] {
        let res = app.clone().oneshot(Request::builder().uri(&uri).body(Body::empty()).unwrap()).await.unwrap();
        let h = res.headers();
        assert_eq!(h["cache-control"], "no-store", "{uri}");
        assert_eq!(h["referrer-policy"], "no-referrer");
        assert_eq!(h["x-robots-tag"], "noindex, nofollow");
        assert_eq!(h["x-content-type-options"], "nosniff");
        assert_eq!(h["x-frame-options"], "DENY");
        let csp = h["content-security-policy"].to_str().unwrap();
        assert!(csp.contains("default-src 'none'") && csp.contains("frame-ancestors 'none'"), "{csp}");
        assert!(!csp.contains("unsafe-eval") && !csp.contains("script-src 'self' 'unsafe"), "{csp}");
    }
    let res = app.clone().oneshot(Request::builder().uri(format!("/s/{id}")).body(Body::empty()).unwrap()).await.unwrap();
    assert!(res.headers()["content-security-policy"].to_str().unwrap().contains("script-src 'self';"));
}

#[tokio::test]
async fn deleting_the_account_removes_its_shares() {
    let (app, dir) = server(true, 1 << 30);
    let a = signup(&app, "a@example.com").await;
    let id = share(&app, &a, 0).await;
    call(&app, "PUT", &format!("/v1/shares/{id}"), Some(&a), None, Some(&blob(100))).await;
    call(&app, "DELETE", "/v1/account", Some(&a), Some(json!({"password": "correct horse battery"})), None).await;
    assert!(!dir.path().join("shares").join(&id).exists());
    assert_eq!(status(&app, "GET", &format!("/v1/public/shares/{id}"), None).await, StatusCode::NOT_FOUND);
}
