//! Calendar: find events and dated tasks in the notes. The line format is in docs/calendar.md; this mirrors the parser
//! in web/js/calendar/model.js (both are tested against scripts/fixtures/calendar.json). Recurrence is expanded in the UI.

use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;
use tauri::State;

#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub note: usize,
    pub line: usize,
    pub raw: String,
    pub kind: &'static str,
    pub date: String,
    pub end: String,
    pub time: Option<String>,
    pub end_time: Option<String>,
    pub repeat: String,
    pub until: Option<String>,
    pub except: Vec<String>,
    pub tags: Vec<String>,
    pub title: String,
    pub raw_title: String,
    pub done: bool,
}

macro_rules! re {
    ($name:ident, $pattern:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).expect("calendar pattern"));
    };
}
re!(LIST, r"^[ \t]*(?:>[ \t]*)*(?:[-*+]|[0-9]{1,9}[.)])[ \t]+(\[([ xX])\][ \t]+)?(.*)$");
re!(DATE_TOKEN, r"^@([0-9]{4}-[0-9]{2}-[0-9]{2})(?:\.\.([0-9]{4}-[0-9]{2}-[0-9]{2}))?$");
re!(TIME_TOKEN, r"^((?:[01]?[0-9]|2[0-3]):[0-5][0-9])(?:(?:-|–)((?:[01]?[0-9]|2[0-3]):[0-5][0-9])|\.\.([0-9]{4}-[0-9]{2}-[0-9]{2}))?$");
re!(TIME_ONLY, r"^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]$");
re!(TAG, r"^#([\p{L}_][\p{L}\p{N}_/\-]*)$");
re!(ISO_AT, r"(?:^|[ \t])@([0-9]{4}-[0-9]{2}-[0-9]{2})");
re!(ISO_BARE, r"(?-u:\b)([0-9]{4}-[0-9]{2}-[0-9]{2})(?-u:\b)");
re!(GERMAN, r"(?i)((?-u:\b)bis|(?-u:\b)due:?|@|📅)[ \t]*(([0-9]{1,2})\.([0-9]{1,2})\.([0-9]{4}))");
re!(MARKER, r"(?i)(?:@|📅|(?-u:\b)due:?|(?-u:\b)bis)[ \t]*$");
re!(ESCAPE, r"\\([!-/:-@\[-`\{-~])");

fn month_length(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        _ => 0,
    }
}
fn valid(y: i32, m: u32, d: u32) -> bool {
    (1..=9999).contains(&y) && (1..=12).contains(&m) && d >= 1 && d <= month_length(y, m)
}
/// A valid "YYYY-MM-DD" (shape already matched by the caller's pattern or checked here). Sorts like the date it names.
fn date(s: &str) -> Option<&str> {
    let mut p = s.split('-');
    let (y, m, d) = (p.next()?, p.next()?, p.next()?);
    if p.next().is_some() || y.len() != 4 || m.len() != 2 || d.len() != 2 || !s.bytes().all(|b| b.is_ascii_digit() || b == b'-') {
        return None;
    }
    valid(y.parse().ok()?, m.parse().ok()?, d.parse().ok()?).then_some(s)
}
fn next_day(s: &str) -> String {
    let (mut y, mut m, mut d): (i32, u32, u32) = (s[..4].parse().unwrap_or(0), s[5..7].parse().unwrap_or(0), s[8..].parse().unwrap_or(0));
    d += 1;
    if d > month_length(y, m) {
        d = 1;
        m += 1;
        if m > 12 { m = 1; y += 1; }
    }
    format!("{y:04}-{m:02}-{d:02}")
}
fn norm_time(s: &str) -> String {
    if s.len() == 4 { format!("0{s}") } else { s.to_string() }
}
fn unescape(s: &str) -> String {
    ESCAPE.replace_all(s, "$1").into_owned()
}
fn words(s: &str) -> Vec<&str> {
    s.split([' ', '\t']).filter(|w| !w.is_empty()).collect()
}

fn event(rest: &str) -> Option<Item> {
    let tk = words(rest);
    let d = DATE_TOKEN.captures(tk.first()?)?;
    let start = date(d.get(1)?.as_str())?;
    let mut end = match d.get(2) { Some(e) => date(e.as_str())?.to_string(), None => start.to_string() };
    if end.as_str() < start { return None; }
    let (mut time, mut end_time, mut next) = (None, None, 1);
    let t = if d.get(2).is_none() { tk.get(1).and_then(|w| TIME_TOKEN.captures(w)) } else { None };
    if let Some(t) = t {
        let from = norm_time(&t[1]);
        match t.get(3) {
            None => {
                end_time = t.get(2).map(|m| norm_time(m.as_str()));
                if end_time.as_ref().is_some_and(|e| *e < from) { end = next_day(start); }
                time = Some(from);
                next = 2;
            }
            Some(last) if tk.get(2).is_some_and(|w| TIME_ONLY.is_match(w)) => {
                let to = norm_time(tk[2]);
                end = date(last.as_str())?.to_string();
                if end.as_str() < start || (end == start && to < from) { return None; }
                time = Some(from);
                end_time = Some(to);
                next = 3;
            }
            Some(_) => {}
        }
    }
    let mut item = Item { kind: "event", date: start.to_string(), end, time, end_time, ..Item::default() };
    let mut title = Vec::new();
    let mut i = next;
    while i < tk.len() {
        let word = tk[i];
        if let Some(tag) = TAG.captures(word) {
            item.tags.push(tag[1].to_string());
        } else if item.repeat.is_empty() && matches!(word, "!daily" | "!weekly" | "!monthly" | "!yearly") {
            item.repeat = word[1..].to_string();
            while let (Some(&key), Some(&value)) = (tk.get(i + 1), tk.get(i + 2)) {
                if key == "until" && date(value).is_some() {
                    item.until = Some(value.to_string());
                } else if key == "except" && value.split(',').all(|x| date(x).is_some()) {
                    item.except.extend(value.split(',').map(str::to_string));
                } else {
                    break;
                }
                i += 2;
            }
        } else {
            title.push(word);
        }
        i += 1;
    }
    item.raw_title = title.join(" ");
    item.title = unescape(&item.raw_title);
    Some(item)
}

/// (date as ISO, start of the marker or date, end of the date) of a task's due date.
fn due(text: &str) -> Option<(String, usize, usize)> {
    for (re, at_only) in [(&*ISO_AT, true), (&*ISO_BARE, false)] {
        for c in re.captures_iter(text) {
            let m = c.get(1)?;
            if at_only && !matches!(text[m.end()..].chars().next(), None | Some(' ' | '\t')) { continue; }
            if date(m.as_str()).is_none() { continue; }
            let cut = MARKER.find(&text[..m.start()]).map_or(m.start(), |x| x.start());
            return Some((m.as_str().to_string(), cut, m.end()));
        }
    }
    for c in GERMAN.captures_iter(text) {
        let (d, m, y): (u32, u32, i32) = (c[3].parse().ok()?, c[4].parse().ok()?, c[5].parse().ok()?);
        if !valid(y, m, d) { continue; }
        let all = c.get(0)?;
        return Some((format!("{y:04}-{m:02}-{d:02}"), all.start(), all.end()));
    }
    None
}

fn task(text: &str, done: bool, undated: bool) -> Option<Item> {
    let (day, rest) = match due(text) {
        Some((day, cut, end)) => (day, format!("{} {}", &text[..cut], &text[end..])),
        None if undated => (String::new(), text.to_string()),
        None => return None,
    };
    let mut tags = Vec::new();
    let mut title = Vec::new();
    for w in words(&rest) {
        match TAG.captures(w) {
            Some(t) => tags.push(t[1].to_string()),
            None => title.push(w),
        }
    }
    let raw_title = title.join(" ");
    Some(Item { kind: "task", date: day.clone(), end: day, tags, title: unescape(&raw_title), raw_title, done, ..Item::default() })
}

/// One Markdown line: an event, a task with a due date, or nothing.
pub fn parse_line(line: &str) -> Option<Item> {
    let line = line.trim_end_matches(['\r', '\n']);
    let m = LIST.captures(line)?;
    let text = m.get(3)?.as_str();
    match m.get(2) {
        Some(mark) => task(text, mark.as_str() != " ", false),
        None if text.starts_with('@') => event(text),
        None => None,
    }
}

/// Calls `visit(line without its newline, index)` for every line outside code fences and HTML comments.
fn each_prose_line(body: &str, mut visit: impl FnMut(&str, usize)) {
    let mut fence: Option<(char, usize)> = None;
    let mut comment = false;
    for (i, line) in body.split('\n').enumerate() {
        let s = line.strip_suffix('\r').unwrap_or(line);
        let t = s.trim_start();
        let run = |c: char| t.chars().take_while(|&x| x == c).count();
        if let Some((c, n)) = fence {
            if run(c) >= n && t.trim_start_matches(c).trim_matches([' ', '\t']).is_empty() { fence = None; }
            continue;
        }
        if comment { comment = !s.contains("-->"); continue; }
        if t.starts_with("<!--") { comment = !s.contains("-->"); continue; }
        if let Some(c) = ['`', '~'].into_iter().find(|&c| run(c) >= 3) {
            fence = Some((c, run(c)));
            continue;
        }
        visit(s, i);
    }
}

/// Every event and dated task of a note body. Code fences and HTML comments are skipped.
pub fn scan_body(body: &str) -> Vec<Item> {
    let mut out = Vec::new();
    each_prose_line(body, |s, i| {
        if !s.contains(['-', '.']) { return; }
        if let Some(mut item) = parse_line(s) {
            item.line = i;
            item.raw = s.to_string();
            out.push(item);
        }
    });
    out
}

/// Every checkbox task of a note body; `date` is empty for a task without one.
pub fn scan_task_body(body: &str) -> Vec<Item> {
    let mut out = Vec::new();
    each_prose_line(body, |s, i| {
        if !s.contains('[') { return; }
        let Some(m) = LIST.captures(s) else { return };
        let (Some(mark), Some(text)) = (m.get(2), m.get(3)) else { return };
        if let Some(mut item) = task(text.as_str(), mark.as_str() != " ", true) {
            if item.title.is_empty() && item.date.is_empty() { return; }
            item.line = i;
            item.raw = s.to_string();
            out.push(item);
        }
    });
    out
}

fn is_template(folder: &str) -> bool {
    folder == "Templates" || folder.starts_with("Templates/")
}

fn scan_vault(app: &State<'_, crate::App>, scan: fn(&str) -> Vec<Item>) -> Result<Vec<Item>, String> {
    crate::with(app, |v| {
        let mut out = Vec::new();
        for (id, n) in v.notes.iter().enumerate() {
            if n.trashed || is_template(&n.folder) { continue; }
            out.extend(scan(&n.body).into_iter().map(|mut item| { item.note = id; item }));
        }
        Ok(out)
    })
}

#[tauri::command]
pub async fn calendar_scan(app: State<'_, crate::App>) -> Result<Vec<Item>, String> {
    scan_vault(&app, scan_body)
}

#[tauri::command]
pub async fn tasks_scan(app: State<'_, crate::App>) -> Result<Vec<Item>, String> {
    scan_vault(&app, scan_task_body)
}

/// Save an .ics export where the user chooses. None when cancelled.
#[tauri::command]
pub async fn calendar_export(text: String) -> Result<Option<String>, String> {
    let Some(file) = rfd::AsyncFileDialog::new().set_file_name("calendar.ics").add_filter("iCalendar", &["ics"]).save_file().await else {
        return Ok(None);
    };
    std::fs::write(file.path(), text).map_err(|e| e.to_string())?;
    Ok(Some(file.path().to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn agrees_with_the_shared_fixtures() {
        let fx: Value = serde_json::from_str(include_str!("../../scripts/fixtures/calendar.json")).unwrap();
        let strip = |item: Item| {
            let mut v = serde_json::to_value(item).unwrap();
            for k in ["note", "line", "raw"] { v.as_object_mut().unwrap().remove(k); }
            v
        };
        for case in fx["lines"].as_array().unwrap() {
            let line = case[0].as_str().unwrap();
            assert_eq!(parse_line(line).map_or(Value::Null, strip), case[1], "{line:?}");
        }
        for case in fx["bodies"].as_array().unwrap() {
            let body = case[0].as_str().unwrap();
            let got: Vec<_> = scan_body(body).iter().map(|i| serde_json::json!([i.line, i.kind, i.date, i.title])).collect();
            assert_eq!(Value::Array(got), case[1], "{body:?}");
        }
    }

    #[test]
    fn scans_every_task_of_the_shared_fixtures() {
        let fx: Value = serde_json::from_str(include_str!("../../scripts/fixtures/calendar.json")).unwrap();
        for case in fx["tasks"].as_array().unwrap() {
            let body = case[0].as_str().unwrap();
            let got: Vec<_> = scan_task_body(body).iter().map(|i| serde_json::json!([i.line, i.date, i.title, i.done, i.tags])).collect();
            assert_eq!(Value::Array(got), case[1], "{body:?}");
        }
    }

    #[test]
    fn scans_thousands_of_events_quickly() {
        let body: String = (0..5000).map(|i| format!("- @2026-{:02}-{:02} {:02}:00 Event {i} #work\n", i % 12 + 1, i % 28 + 1, i % 24)).collect();
        let t = std::time::Instant::now();
        assert_eq!(scan_body(&body).len(), 5000);
        eprintln!("calendar: 5000 events scanned in {:?}", t.elapsed());
    }
}
