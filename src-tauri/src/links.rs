use super::{check, with, App, Note};
use regex::Regex;
use std::io::Read;

pub(super) fn snippet(body: &str, title: &str) -> String {
    let target = title.to_lowercase();
    let mut fenced = false;
    for line in body.lines() {
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
        } else if !fenced {
            for (i, _) in line.match_indices("[[") {
                let name = line[i + 2..].split(['|', '#', ']']).next().unwrap_or_default().trim();
                if name.to_lowercase() == target
                    || crate::vault::block_base(name).is_some_and(|base| base.to_lowercase() == target)
                {
                    let start = line[..i].char_indices().rev().nth(39).map_or(0, |p| p.0);
                    return line[start..].chars().take(140).collect();
                }
            }
        }
    }
    String::new()
}

fn count(body: &str, pattern: &Regex) -> usize {
    let mut fenced = false;
    let mut total = 0;
    for line in body.lines() {
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
        } else if !fenced {
            let mut rest = line;
            while let Some((before, after)) = rest.split_once("[[") {
                let Some((_, tail)) = after.split_once("]]") else {
                    break;
                };
                total += pattern.find_iter(before).count();
                rest = tail;
            }
            total += pattern.find_iter(rest).count();
        }
    }
    total
}

pub(super) fn mentions(notes: &[Note], id: usize) -> usize {
    let title = &notes[id].title;
    let Ok(pattern) = Regex::new(&format!(
        r"(?i){}{}{}",
        if title.starts_with(char::is_alphanumeric) {
            r"\b"
        } else {
            ""
        },
        regex::escape(title),
        if title.ends_with(char::is_alphanumeric) {
            r"\b"
        } else {
            ""
        }
    )) else {
        return 0;
    };
    notes
        .iter()
        .enumerate()
        .filter(|(i, n)| *i != id && !n.trashed)
        .map(|(_, n)| count(&n.body, &pattern))
        .sum()
}

/// The whole body, for section embeds and previews (`read` also scans the vault for backlinks).
#[tauri::command]
pub(super) fn note_body(app: tauri::State<App>, id: usize) -> Result<String, String> {
    with(&app, |v| {
        check(v, id)?;
        Ok(v.notes[id].body.clone())
    })
}

#[tauri::command]
pub(super) fn link_preview(app: tauri::State<App>, id: usize) -> Result<String, String> {
    with(&app, |v| {
        check(v, id)?;
        Ok(v.notes[id].body.chars().take(1200).collect())
    })
}

fn title(html: &str) -> Option<String> {
    let re = Regex::new(r"(?is)<title(?:\s[^>]*)?>(.*?)</title\s*>").ok()?;
    let value = re.captures(html)?[1]
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    (!value.is_empty()).then(|| value.chars().take(300).collect())
}

#[tauri::command]
pub(super) async fn page_title(url: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let url = reqwest::Url::parse(&url).ok()?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return None;
        }
        let client = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(6))
            .redirect(reqwest::redirect::Policy::limited(4))
            .build()
            .ok()?;
        let response = client.get(url).send().ok()?.error_for_status().ok()?;
        let mut bytes = Vec::new();
        response.take(262144).read_to_end(&mut bytes).ok()?;
        title(&String::from_utf8_lossy(&bytes))
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn context_and_mentions() {
        let body = "Cat cats [[Cat#L2|Cat]] cat\n```\nCat\n```";
        assert_eq!(count(body, &Regex::new(r"(?i)\bcat\b").unwrap()), 2);
        assert_eq!(snippet(body, "cat"), body.lines().next().unwrap());
    }
    #[test]
    fn extracts_title() {
        assert_eq!(
            title("<TITLE id='t'> a\n b </title>").as_deref(),
            Some("a b")
        );
        assert_eq!(title("<title>unfinished"), None);
    }
}
