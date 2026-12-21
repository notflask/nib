//! Search and replace across the whole vault (bodies; titles are searched, never replaced).
//! The `regex` crate matches in linear time, so no pattern can freeze the app; the commands are async and
//! a newer search makes an older one stop. Every replacement is guarded by the revision the search saw.
//! The web version does the same in web/web/replace-core.js.

use crate::{vault::Vault, with, App};
use regex::{Captures, Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::{
    hash::{Hash, Hasher},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

const MAX_SHOWN: usize = 1000;
const PER_NOTE: usize = 100;
const MAX_BODY: usize = 32 * 1024 * 1024;
const BUDGET: Duration = Duration::from_secs(10);

static LATEST: AtomicU64 = AtomicU64::new(0);
/// The last replace-all, for undo.
static JOURNAL: Mutex<Option<Journal>> = Mutex::new(None);

struct Journal {
    generation: usize,
    entries: Vec<Entry>,
}
struct Entry {
    id: usize,
    before: String,
    after: String,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
pub(crate) struct Options {
    query: String,
    case: bool,
    word: bool,
    regex: bool,
    folder: String,
    tag: String,
    replacement: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Match {
    n: usize,
    line: usize,
    col: usize,
    end_line: usize,
    end_col: usize,
    pre: String,
    hit: String,
    post: String,
    rep: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoteHit {
    id: usize,
    title: String,
    folder: String,
    rev: String,
    count: usize,
    title_ranges: Vec<(usize, usize)>,
    matches: Vec<Match>,
}

#[derive(Serialize, Default)]
pub(crate) struct Found {
    generation: usize,
    hits: Vec<NoteHit>,
    total: usize,
    truncated: bool,
}

#[derive(Deserialize)]
pub(crate) struct Item {
    id: usize,
    rev: String,
    #[serde(default)]
    skip: Vec<usize>,
}

#[derive(Serialize)]
pub(crate) struct Failure {
    title: String,
    error: String,
}

#[derive(Serialize, Default)]
pub(crate) struct Report {
    replaced: usize,
    notes: usize,
    skipped: Vec<String>,
    failed: Vec<Failure>,
}

fn revision(body: &str) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    body.hash(&mut h);
    format!("{:016x}", h.finish())
}

fn compile(o: &Options) -> Result<Regex, String> {
    let build = |p: &str| {
        RegexBuilder::new(p)
            .case_insensitive(!o.case)
            .multi_line(true)
            .crlf(true)
            .size_limit(1 << 21)
            .build()
            .map_err(|e| e.to_string().lines().last().unwrap_or_default().trim().to_string())
    };
    let pattern = if o.regex { o.query.clone() } else { regex::escape(&o.query) };
    let plain = build(&pattern)?;
    if !o.word {
        return Ok(plain);
    }
    build(&format!(r"\b{{start-half}}(?:{pattern})\b{{end-half}}"))
}

/// `$1`, `$12`, `${name}`, `$<name>`, `$&`, `$$`, and in the template `\n`, `\t`, `\\`. Unknown references stay as typed.
fn expand(template: &str, re: &Regex, caps: &Captures, out: &mut String) {
    let group = |name: &str| -> Option<&str> {
        let index = match name.parse::<usize>() {
            Ok(i) => (i < caps.len()).then_some(i),
            Err(_) => re.capture_names().position(|n| n == Some(name)),
        }?;
        Some(caps.get(index).map_or("", |m| m.as_str()))
    };
    let mut rest = template;
    while let Some(at) = rest.find(['$', '\\']) {
        out.push_str(&rest[..at]);
        let tail = &rest[at + 1..];
        let used = if rest.as_bytes()[at] == b'\\' {
            match tail.chars().next() {
                Some('n') => Some(("\n", 1)),
                Some('t') => Some(("\t", 1)),
                Some('\\') => Some(("\\", 1)),
                _ => None,
            }
        } else if tail.starts_with('$') {
            Some(("$", 1))
        } else if tail.starts_with('&') {
            group("0").map(|v| (v, 1))
        } else if let Some(close) = tail.starts_with('{').then(|| tail.find('}')).flatten() {
            group(&tail[1..close]).map(|v| (v, close + 1))
        } else if let Some(close) = tail.starts_with('<').then(|| tail.find('>')).flatten() {
            group(&tail[1..close]).map(|v| (v, close + 1))
        } else {
            let digits = tail.bytes().take(2).take_while(u8::is_ascii_digit).count();
            (1..=digits).rev().find_map(|n| group(&tail[..n]).map(|v| (v, n)))
        };
        match used {
            Some((value, length)) => {
                out.push_str(value);
                rest = &tail[length..];
            }
            None => {
                out.push_str(&rest[at..at + 1]);
                rest = tail;
            }
        }
    }
    out.push_str(rest);
}

fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

fn clip(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

/// Position of byte offset `at` as (line, UTF-16 column), continuing from an earlier offset.
struct Cursor {
    at: usize,
    line: usize,
    start: usize,
}
impl Cursor {
    fn seek(&mut self, body: &str, at: usize) -> (usize, usize) {
        for (i, _) in body.as_bytes()[self.at..at].iter().enumerate().filter(|(_, b)| **b == b'\n') {
            self.line += 1;
            self.start = self.at + i + 1;
        }
        self.at = at;
        (self.line, units(&body[self.start..at]))
    }
}

fn describe(o: &Options, re: &Regex, body: &str, caps: &Captures, n: usize, cursor: &mut Cursor) -> Match {
    let m = caps.get(0).unwrap();
    let (line, col) = cursor.seek(body, m.start());
    let line_start = cursor.start;
    let (end_line, end_col) = cursor.seek(body, m.end());
    let from = body.floor_char_boundary(m.start().saturating_sub(40)).max(line_start);
    let stop = body[m.end()..].find(['\n', '\r']).map_or(body.len(), |i| m.end() + i);
    let pre = &body[from..m.start()];
    let mut rep = String::new();
    if o.regex {
        expand(&o.replacement, re, caps, &mut rep);
    } else {
        rep.push_str(&o.replacement);
    }
    Match {
        n,
        line,
        col,
        end_line,
        end_col,
        pre: if from > line_start { format!("…{pre}") } else { pre.to_string() },
        hit: clip(m.as_str(), 200),
        post: clip(&body[m.end()..stop], 80),
        rep: clip(&rep, 200),
    }
}

fn find(v: &Vault, o: &Options, superseded: impl Fn() -> bool) -> Result<Found, String> {
    let mut out = Found { generation: v.generation, ..Default::default() };
    if o.query.is_empty() {
        return Ok(out);
    }
    let re = compile(o)?;
    let started = Instant::now();
    let tag = o.tag.to_lowercase();
    let mut order: Vec<usize> = (0..v.notes.len())
        .filter(|&i| {
            let n = &v.notes[i];
            !n.trashed
                && (o.folder.is_empty() || n.folder.strip_prefix(&o.folder).is_some_and(|r| r.is_empty() || r.starts_with('/')))
                && (tag.is_empty() || n.tags().iter().any(|t| t.to_lowercase() == tag))
        })
        .collect();
    order.sort_by_key(|&i| std::cmp::Reverse(v.notes[i].modified));
    let mut shown = 0;
    for id in order {
        if superseded() {
            break;
        }
        if started.elapsed() > BUDGET {
            out.truncated = true;
            break;
        }
        let note = &v.notes[id];
        let body = note.body.as_str();
        let room = PER_NOTE.min(MAX_SHOWN - shown);
        let mut matches = Vec::new();
        let mut count = 0;
        let mut cursor = Cursor { at: 0, line: 0, start: 0 };
        for m in re.find_iter(body).filter(|m| !m.is_empty()) {
            if matches.len() < room {
                // captures are only needed for the matches that are shown
                if let Some(caps) = re.captures_at(body, m.start()) {
                    matches.push(describe(o, &re, body, &caps, count, &mut cursor));
                }
            }
            count += 1;
        }
        let title_ranges: Vec<_> = re
            .find_iter(&note.title)
            .filter(|m| !m.is_empty())
            .map(|m| (units(&note.title[..m.start()]), units(&note.title[..m.end()])))
            .collect();
        if count == 0 && title_ranges.is_empty() {
            continue;
        }
        shown += matches.len();
        out.total += count;
        out.hits.push(NoteHit {
            id,
            title: note.title.clone(),
            folder: note.folder.clone(),
            rev: revision(body),
            count,
            title_ranges,
            matches,
        });
    }
    Ok(out)
}

/// The body with every match replaced except the ordinals in `skip`, and how many were replaced.
fn replaced(o: &Options, re: &Regex, body: &str, skip: &[usize]) -> Result<(String, usize), String> {
    let skip: std::collections::HashSet<_> = skip.iter().collect();
    let mut out = String::with_capacity(body.len());
    let (mut last, mut done) = (0, 0);
    for (n, caps) in re.captures_iter(body).filter(|c| !c[0].is_empty()).enumerate() {
        if skip.contains(&n) {
            continue;
        }
        let m = caps.get(0).unwrap();
        out.push_str(&body[last..m.start()]);
        if o.regex {
            expand(&o.replacement, re, &caps, &mut out);
        } else {
            out.push_str(&o.replacement);
        }
        last = m.end();
        done += 1;
        if out.len() > MAX_BODY {
            return Err("the note would be too large".into());
        }
    }
    out.push_str(&body[last..]);
    Ok((out, done))
}

fn apply(v: &mut Vault, o: &Options, generation: usize, items: &[Item]) -> Result<(Report, Vec<Entry>), String> {
    if v.generation != generation {
        return Err("vault changed".into());
    }
    let re = compile(o)?;
    let mut report = Report::default();
    let mut journal = Vec::new();
    for item in items {
        let Some(note) = v.notes.get(item.id) else { continue };
        let title = note.title.clone();
        if note.trashed || revision(&note.body) != item.rev {
            report.skipped.push(title);
            continue;
        }
        let before = note.body.clone();
        match replaced(o, &re, &before, &item.skip) {
            Ok((after, count)) if after != before => {
                // a history entry of the old text first: the normal save only records it for notes without one
                crate::history::report(crate::history::checkpoint(&v.notes[item.id].path, &before));
                match v.write_body(item.id, after.clone()) {
                    Ok(()) => {
                        report.replaced += count;
                        report.notes += 1;
                        journal.push(Entry { id: item.id, before, after });
                    }
                    Err(e) => report.failed.push(Failure { title, error: e.to_string() }),
                }
            }
            Ok(_) => {}
            Err(error) => report.failed.push(Failure { title, error }),
        }
    }
    Ok((report, journal))
}

/// Puts back every note the replace changed. A note edited since is left alone and reported.
fn undo(v: &mut Vault, journal: &mut Vec<Entry>) -> Report {
    let mut report = Report::default();
    journal.retain(|e| {
        let Some(note) = v.notes.get(e.id) else { return false };
        let title = note.title.clone();
        if note.trashed || note.body != e.after {
            report.skipped.push(title);
            return false;
        }
        match v.write_body(e.id, e.before.clone()) {
            Ok(()) => {
                report.notes += 1;
                false
            }
            Err(error) => {
                report.failed.push(Failure { title, error: error.to_string() });
                true // can be retried
            }
        }
    });
    report
}

#[tauri::command]
pub(crate) async fn replace_find(app: tauri::State<'_, App>, options: Options) -> Result<Found, String> {
    let mine = LATEST.fetch_add(1, Ordering::SeqCst) + 1;
    with(&app, |v| find(v, &options, || LATEST.load(Ordering::SeqCst) != mine))
}

#[tauri::command]
pub(crate) async fn replace_apply(app: tauri::State<'_, App>, options: Options, generation: usize, items: Vec<Item>) -> Result<Report, String> {
    with(&app, |v| {
        let (report, entries) = apply(v, &options, generation, &items)?;
        if !entries.is_empty() {
            *JOURNAL.lock().map_err(crate::err)? = Some(Journal { generation, entries });
        }
        Ok(report)
    })
}

#[tauri::command]
pub(crate) async fn replace_undo(app: tauri::State<'_, App>) -> Result<Report, String> {
    with(&app, |v| {
        let mut slot = JOURNAL.lock().map_err(crate::err)?;
        let Some(journal) = slot.as_mut().filter(|j| j.generation == v.generation) else {
            return Err("nothing to undo".into());
        };
        let report = undo(v, &mut journal.entries);
        if journal.entries.is_empty() {
            *slot = None;
        }
        Ok(report)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options(query: &str, replacement: &str) -> Options {
        Options { query: query.into(), replacement: replacement.into(), ..Default::default() }
    }
    fn run(o: &Options, body: &str) -> String {
        replaced(o, &compile(o).unwrap(), body, &[]).unwrap().0
    }
    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::load(dir.path()).unwrap();
        (dir, v)
    }
    fn items(found: &Found) -> Vec<Item> {
        found.hits.iter().map(|h| Item { id: h.id, rev: h.rev.clone(), skip: vec![] }).collect()
    }

    #[test]
    fn options_and_expansion() {
        assert_eq!(run(&options("a.c", "x"), "a.c abc A.C"), "x abc x");
        assert_eq!(run(&Options { case: true, ..options("a", "x") }, "aA"), "xA");
        assert_eq!(run(&Options { word: true, ..options("cat", "dog") }, "cat concat cat_ Cat."), "dog concat cat_ dog.");
        assert_eq!(run(&Options { word: true, ..options("кот", "пёс") }, "кот который"), "пёс который");
        assert_eq!(run(&Options { regex: true, ..options(r"(\w+)@(?<host>\w+)", r"${host} at $1 $$ $9 $<host>\n$&") }, "me@here"), "here at me $ $9 here\nme@here");
        assert_eq!(run(&options("a", r"$1\n"), "a"), r"$1\n");
        assert_eq!(run(&Options { regex: true, ..options("^- ", "* ") }, "- a\r\n- b\n"), "* a\r\n* b\n");
        assert_eq!(run(&Options { regex: true, ..options("a$", "b") }, "a\r\na"), "b\r\nb");
        assert_eq!(run(&Options { regex: true, ..options("x*", "y") }, "axxb"), "ayb", "empty matches are ignored");
        assert!(compile(&Options { regex: true, ..options("(", "") }).is_err());
        assert!(compile(&Options { regex: true, word: true, ..options("a)|(b", "") }).is_err());
        let re = compile(&options("a", "-")).unwrap();
        assert_eq!(replaced(&options("a", "-"), &re, "aaaa", &[0, 2]).unwrap(), ("a-a-".into(), 2));
    }

    #[test]
    fn catastrophic_patterns_stay_linear() {
        let o = Options { regex: true, ..options("(a+)+$", "") };
        let body = "a".repeat(100_000) + "!";
        let started = Instant::now();
        assert_eq!(run(&o, &body), body);
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(compile(&Options { regex: true, ..options("(a{1000}){1000}", "") }).is_err(), "size limit");
    }

    #[test]
    fn positions_filters_and_trash() {
        let (_d, mut v) = vault();
        let a = v.create_with_content("Work/Sub", "Needle note", "first\r\n🦀 ä needle here", Some(&["Code".into()])).unwrap();
        v.create_with_content("Workshop", "other", "needle", None).unwrap();
        let t = v.create_with_content("", "gone", "needle", None).unwrap();
        v.trash(t).unwrap();
        let found = find(&v, &options("needle", "pin"), || false).unwrap();
        assert_eq!((found.total, found.hits.len()), (2, 2));
        let scoped = find(&v, &Options { folder: "Work".into(), tag: "code".into(), ..options("needle", "pin") }, || false).unwrap();
        assert_eq!(scoped.hits.len(), 1);
        let h = &scoped.hits[0];
        assert_eq!((h.id, h.count, h.title_ranges.clone()), (a, 1, vec![(0, 6)]));
        let m = &h.matches[0];
        assert_eq!((m.line, m.col, m.end_col), (1, 5, 11));
        assert_eq!((m.pre.as_str(), m.hit.as_str(), m.post.as_str(), m.rep.as_str()), ("🦀 ä ", "needle", " here", "pin"));
    }

    #[test]
    fn replace_all_and_undo() {
        let (_d, mut v) = vault();
        let a = v.create_with_content("", "a", "old old", Some(&["x".into()])).unwrap();
        let b = v.create_with_content("", "b", "old", None).unwrap();
        let c = v.create_with_content("", "c", "old", None).unwrap();
        let d = v.create_with_content("", "d", "old", None).unwrap();
        let o = options("old", "new");
        let found = find(&v, &o, || false).unwrap();
        // b changed in memory since the search, c changed on disk behind our back
        v.write_body(b, "old, edited".into()).unwrap();
        std::fs::write(&v.notes[c].path, "external old").unwrap();
        let (report, mut journal) = apply(&mut v, &o, found.generation, &items(&found)).unwrap();
        assert_eq!((report.replaced, report.notes), (3, 2));
        assert_eq!(report.skipped, ["b"]);
        assert_eq!(report.failed.len(), 1);
        assert_eq!(std::fs::read_to_string(&v.notes[a].path).unwrap(), "---\ntags: x\n---\n\nnew new");
        assert_eq!(std::fs::read_to_string(&v.notes[c].path).unwrap(), "external old", "no lost write");
        assert_eq!(v.notes[c].body, "old");
        v.write_body(d, "new and more".into()).unwrap();
        let report = undo(&mut v, &mut journal);
        assert_eq!(report.notes, 1);
        assert_eq!(report.skipped, ["d"], "edited since: left alone");
        assert_eq!(v.notes[a].body, "old old");
        assert_eq!(v.notes[d].body, "new and more");
        assert!(journal.is_empty());
        assert!(apply(&mut v, &o, found.generation + 1, &[]).is_err());
    }

    #[test]
    #[ignore = "timing"]
    fn benchmark() {
        let (_d, mut v) = vault();
        v.create("").unwrap();
        let note = v.notes[0].clone();
        v.notes = (0..3000)
            .map(|i| {
                let mut n = note.clone();
                n.title = format!("Memo {i}");
                n.body = "Weekly planning and project updates.\n".repeat(80);
                n
            })
            .collect();
        for o in [options("project", "x"), Options { regex: true, word: true, ..options(r"pro\w+", "x") }, options("nothing", "x")] {
            let started = Instant::now();
            let found = find(&v, &o, || false).unwrap();
            println!("{:?}: {} matches in {:?}", o.query, found.total, started.elapsed());
        }
    }
}
