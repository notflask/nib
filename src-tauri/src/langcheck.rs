//! Language check: the one network request of the extension, to the LanguageTool server the user entered.
//! https anywhere, plain http only to this computer; redirects are never followed.

use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tauri::async_runtime::JoinHandle;

const MAX_BODY: usize = 200 * 1024;
const MAX_ANSWER: usize = 2 * 1024 * 1024;

type Abort = Box<dyn Fn() + Send>;
static RUNNING: Mutex<Option<HashMap<u64, Abort>>> = Mutex::new(None);

fn running<T>(f: impl FnOnce(&mut HashMap<u64, Abort>) -> T) -> T {
    let mut map = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    f(map.get_or_insert_with(HashMap::new))
}

/// The address must be a `/v2/check` endpoint without credentials, query or fragment.
fn endpoint(url: &str) -> Result<reqwest::Url, String> {
    let u = reqwest::Url::parse(url).map_err(|_| "address")?;
    let local = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    let scheme = u.scheme() == "https" || (u.scheme() == "http" && local);
    let plain = u.username().is_empty()
        && u.password().is_none()
        && u.query().is_none()
        && u.fragment().is_none();
    if scheme && plain && u.path().ends_with("/v2/check") {
        Ok(u)
    } else {
        Err("address".into())
    }
}

async fn post(url: reqwest::Url, body: String, timeout: Duration) -> Result<Value, String> {
    let code = |e: reqwest::Error| String::from(if e.is_timeout() { "timeout" } else { "network" });
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(code)?;
    let mut response = client
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .body(body)
        .send()
        .await
        .map_err(code)?;
    let status = response.status().as_u16();
    if response.status().is_redirection() {
        return Err("redirect".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(code)? {
        if bytes.len() + chunk.len() > MAX_ANSWER {
            return Err("size".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(json!({ "status": status, "body": String::from_utf8_lossy(&bytes) }))
}

#[tauri::command]
pub async fn langcheck_request(id: u64, url: String, body: String) -> Result<Value, String> {
    let url = endpoint(&url)?;
    if body.len() > MAX_BODY {
        return Err("size".into());
    }
    let task: JoinHandle<_> = tauri::async_runtime::spawn(post(url, body, Duration::from_secs(15)));
    let handle = task.inner().abort_handle();
    running(|m| m.insert(id, Box::new(move || handle.abort())));
    let result = task.await;
    running(|m| m.remove(&id));
    result.map_err(|_| String::from("aborted"))?
}

#[tauri::command]
pub fn langcheck_cancel(id: u64) {
    if let Some(abort) = running(|m| m.remove(&id)) {
        abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn only_https_or_this_computer() {
        for ok in [
            "https://lt.example.com/v2/check",
            "http://localhost:8081/v2/check",
            "http://127.0.0.1/lt/v2/check",
            "http://[::1]:8081/v2/check",
        ] {
            assert!(endpoint(ok).is_ok(), "{ok}");
        }
        for bad in [
            "http://lt.example.com/v2/check",
            "http://localhost.example.com/v2/check",
            "https://user:pw@lt.example.com/v2/check",
            "https://lt.example.com/v2/check?x=1",
            "https://lt.example.com/other",
            "file:///v2/check",
        ] {
            assert!(endpoint(bad).is_err(), "{bad}");
        }
    }

    fn serve(answer: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v2/check", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 4096]);
            if answer.is_empty() {
                std::thread::sleep(Duration::from_secs(2));
            }
            let _ = stream.write_all(answer.as_bytes());
        });
        url
    }

    fn run(url: &str, timeout_ms: u64) -> Result<Value, String> {
        tauri::async_runtime::block_on(post(
            endpoint(url).unwrap(),
            "language=auto".into(),
            Duration::from_millis(timeout_ms),
        ))
    }

    #[test]
    fn answers_redirects_and_timeouts() {
        let ok = serve("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}");
        assert_eq!(run(&ok, 2000).unwrap()["body"], "{}");
        let moved = serve(
            "HTTP/1.1 302 Found\r\nlocation: http://example.invalid/\r\ncontent-length: 0\r\n\r\n",
        );
        assert_eq!(run(&moved, 2000).unwrap_err(), "redirect");
        assert_eq!(run(&serve(""), 200).unwrap_err(), "timeout");
    }
}
