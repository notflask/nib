//! Safe, explicit-click fetcher for GitHub line-range snippets.
//! Only fetches from `https://raw.githubusercontent.com/...`, never sends auth tokens,
//! disables redirects, enforces a 512 KiB body cap and 10 s timeout.

use std::io::Read;
use std::time::Duration;

use serde::Serialize;

const MAX_BYTES: usize = 512 * 1024;
const MAX_SNIPPET_LINES: usize = 200;

#[derive(Debug, PartialEq, Eq)]
pub struct GithubRef {
    pub owner: String,
    pub repo: String,
    pub git_ref: String,
    pub path: String,
    pub start_line: usize,
    pub end_line: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubSnippet {
    pub owner: String,
    pub repo: String,
    pub git_ref: String,
    pub path: String,
    pub start_line: usize,
    pub end_line: usize,
    pub code: String,
    pub total_lines: usize,
}

fn is_safe_segment(s: &str) -> bool {
    !s.is_empty()
        && s != "."
        && s != ".."
        && !s.chars().any(|c| c.is_control() || c.is_whitespace() || c == '?' || c == '#' || c == '\\')
}

fn is_safe_ident(s: &str) -> bool {
    !s.is_empty()
        && s != "."
        && s != ".."
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Parse `https://github.com/<owner>/<repo>/blob/<ref>/<path>#L<start>(-L?<end>)?`.
pub fn parse_github_url(raw: &str) -> Result<GithubRef, String> {
    let trimmed = raw.trim();
    let rest = trimmed
        .strip_prefix("https://github.com/")
        .ok_or_else(|| "URL must start with https://github.com/".to_string())?;
    let (path_part, frag) = rest
        .split_once('#')
        .ok_or_else(|| "URL must include a #L<line> fragment".to_string())?;
    if path_part.contains('?') || path_part.contains('@') {
        return Err("URL must not contain query parameters or credentials".into());
    }

    let mut segs = path_part.split('/');
    let owner = segs.next().unwrap_or("");
    let repo = segs.next().unwrap_or("");
    let blob = segs.next().unwrap_or("");
    let git_ref = segs.next().unwrap_or("");
    let file_segs: Vec<&str> = segs.collect();

    if blob != "blob" {
        return Err("URL must be a GitHub /blob/ file link".into());
    }
    if !is_safe_ident(owner) || !is_safe_ident(repo) || !is_safe_ident(git_ref) {
        return Err("Invalid owner, repository, or git ref".into());
    }
    if file_segs.is_empty() || !file_segs.iter().all(|s| is_safe_segment(s)) {
        return Err("Invalid file path in GitHub URL".into());
    }

    let (start_line, end_line) = parse_line_fragment(frag)?;
    Ok(GithubRef {
        owner: owner.to_string(),
        repo: repo.to_string(),
        git_ref: git_ref.to_string(),
        path: file_segs.join("/"),
        start_line,
        end_line,
    })
}

fn parse_line_fragment(frag: &str) -> Result<(usize, usize), String> {
    let rest = frag
        .strip_prefix('L')
        .ok_or_else(|| "Line fragment must start with #L".to_string())?;
    let (a, b) = match rest.split_once('-') {
        Some((left, right)) => {
            let right = right.strip_prefix('L').unwrap_or(right);
            (left, Some(right))
        }
        None => (rest, None),
    };
    let start: usize = a.parse().map_err(|_| "Invalid start line".to_string())?;
    if start == 0 {
        return Err("Line numbers are 1-based".into());
    }
    let end = match b {
        Some(r) => r.parse::<usize>().map_err(|_| "Invalid end line".to_string())?,
        None => start,
    };
    if end < start {
        return Err("End line must be >= start line".into());
    }
    Ok((start, end))
}

impl GithubRef {
    pub fn raw_url(&self) -> String {
        format!(
            "https://raw.githubusercontent.com/{}/{}/{}/{}",
            self.owner, self.repo, self.git_ref, self.path
        )
    }
}

/// Slice 1-based inclusive `[start..=end]` from `text`, clamped to available lines and `MAX_SNIPPET_LINES`.
pub fn slice_lines(text: &str, start: usize, end: usize) -> (String, usize, usize, usize) {
    let all: Vec<&str> = text.lines().collect();
    let total = all.len();
    if total == 0 || start > total {
        return (String::new(), start, start, total);
    }
    let s = start.max(1);
    let e = end.min(total).min(s.saturating_add(MAX_SNIPPET_LINES - 1));
    let out = all[(s - 1)..e].join("\n");
    (out, s, e, total)
}

#[tauri::command]
pub async fn fetch_github_snippet(url: String) -> Result<GithubSnippet, String> {
    let parsed = parse_github_url(&url)?;
    let raw_url = parsed.raw_url();

    tauri::async_runtime::spawn_blocking(move || {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("Nib-Preview/0.1")
            .build()
            .map_err(|e| format!("HTTP client error: {e}"))?;

        let resp = client
            .get(&raw_url)
            .send()
            .map_err(|e| format!("Network error: {e}"))?;

        let status = resp.status();
        if !status.is_success() {
            return Err(format!("GitHub returned HTTP {}", status.as_u16()));
        }

        let mut buf = Vec::new();
        let mut limited = resp.take((MAX_BYTES + 1) as u64);
        limited
            .read_to_end(&mut buf)
            .map_err(|e| format!("Failed reading response: {e}"))?;
        if buf.len() > MAX_BYTES {
            return Err("File exceeds 512 KiB preview limit".into());
        }

        let text = String::from_utf8(buf).map_err(|_| "File is not valid UTF-8 text".to_string())?;
        let (code, start_line, end_line, total_lines) =
            slice_lines(&text, parsed.start_line, parsed.end_line);

        Ok(GithubSnippet {
            owner: parsed.owner,
            repo: parsed.repo,
            git_ref: parsed.git_ref,
            path: parsed.path,
            start_line,
            end_line,
            code,
            total_lines,
        })
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_range_and_single_line() {
        let r = parse_github_url("https://github.com/rust-lang/rust/blob/abc1234/src/main.rs#L10-L20").unwrap();
        assert_eq!(r.owner, "rust-lang");
        assert_eq!(r.repo, "rust");
        assert_eq!(r.git_ref, "abc1234");
        assert_eq!(r.path, "src/main.rs");
        assert_eq!(r.start_line, 10);
        assert_eq!(r.end_line, 20);
        assert_eq!(
            r.raw_url(),
            "https://raw.githubusercontent.com/rust-lang/rust/abc1234/src/main.rs"
        );

        let s = parse_github_url("https://github.com/o/r/blob/main/a/b/c.ts#L7").unwrap();
        assert_eq!((s.start_line, s.end_line), (7, 7));

        let s2 = parse_github_url("https://github.com/o/r/blob/main/a.js#L3-5").unwrap();
        assert_eq!((s2.start_line, s2.end_line), (3, 5));
    }

    #[test]
    fn rejects_unsafe_and_invalid_urls() {
        for bad in [
            "http://github.com/o/r/blob/sha/a.rs#L1-L2",
            "https://evil.com/o/r/blob/sha/a.rs#L1-L2",
            "https://github.com/o/r/tree/sha/a.rs#L1-L2",
            "https://github.com/o/r/blob/sha/../secret#L1-L2",
            "https://github.com/o/r/blob/sha/a.rs",
            "https://github.com/o/r/blob/sha/a.rs#L0-L2",
            "https://github.com/o/r/blob/sha/a.rs#L10-L5",
            "https://github.com/o/r/blob/sha/a.rs?token=abc#L1-L2",
            "https://github.com/user@evil/r/blob/sha/a.rs#L1-L2",
        ] {
            assert!(parse_github_url(bad).is_err(), "should reject: {bad}");
        }
    }

    #[test]
    fn slices_lines_with_clamping_and_crlf() {
        let src = "one\r\ntwo\r\nthree\r\nfour\r\nfive\r\n";
        let (code, s, e, total) = slice_lines(src, 2, 4);
        assert_eq!(code, "two\nthree\nfour");
        assert_eq!((s, e, total), (2, 4, 5));

        let (code2, s2, e2, _) = slice_lines(src, 4, 99);
        assert_eq!(code2, "four\nfive");
        assert_eq!((s2, e2), (4, 5));

        let (empty, _, _, _) = slice_lines(src, 10, 12);
        assert_eq!(empty, "");
    }
}
