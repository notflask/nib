use crate::{vault::Note, App};
use serde::Serialize;

#[derive(Default, Clone, Debug)]
pub(crate) struct Document {
    title: String,
    body: String,
    pairs: [u64; 16],
    book: String,
    tags: Vec<String>,
    status: i32,
    props: Vec<(String, String)>,
}
impl Note {
    pub(crate) fn reindex(&mut self) {
        // Cheap negative test before scanning potentially long Markdown bodies.
        let body = self.body.to_lowercase();
        let mut pairs = [0; 16];
        for pair in body.as_bytes().windows(2) {
            let (slot, bit) = fingerprint(pair);
            pairs[slot] |= bit;
        }
        self.index = Document {
            title: self.title.to_lowercase(),
            body,
            pairs,
            book: self.folder.to_lowercase(),
            tags: self.tags().iter().map(|t| t.to_lowercase()).collect(),
            status: self.status(),
            props: crate::front::pairs(&self.front),
        };
    }
}

fn fingerprint(bytes: &[u8]) -> (usize, u64) {
    let key = (bytes[0] as usize * 37 + bytes[1] as usize) % 1024;
    (key / 64, 1 << (key % 64))
}

#[derive(Debug)]
struct Term {
    field: &'static str,
    value: String,
    negative: bool,
    finder: memchr::memmem::Finder<'static>,
}
fn parse(q: &str) -> Vec<Term> {
    let mut tokens = vec![];
    let mut word = String::new();
    let mut quoted = false;
    for c in q.trim().chars() {
        match c {
            '"' => {
                if !quoted && (word.is_empty() || word == "-") {
                    word.push_str("any:")
                }
                quoted = !quoted
            }
            c if c.is_whitespace() && !quoted => {
                if !word.is_empty() {
                    tokens.push(std::mem::take(&mut word))
                }
            }
            _ => word.push(c),
        }
    }
    tokens.push(word);
    tokens
        .into_iter()
        .filter_map(|raw| {
            let lower = raw.to_lowercase();
            let negative = lower.starts_with('-');
            let s = lower.strip_prefix('-').unwrap_or(&lower);
            let (field, value) = if let Some(tag) = s.strip_prefix('#') {
                ("tag", tag)
            } else {
                ["book", "tag", "status", "title", "body", "modified", "any"]
                    .into_iter()
                    .find_map(|f| s.strip_prefix(f)?.strip_prefix(':').map(|v| (f, v)))
                    .unwrap_or(("any", s))
            };
            (!value.is_empty()).then(|| Term {
                field,
                finder: memchr::memmem::Finder::new(value).into_owned(),
                value: value.into(),
                negative,
            })
        })
        .collect()
}

#[derive(Serialize, Default)]
pub(crate) struct Hit {
    id: usize,
    title: Vec<(usize, usize)>,
    body: Vec<(usize, usize)>,
    excerpt: Option<String>,
    #[serde(skip)]
    score: usize,
}

// Convert lowercase UTF-8 byte offsets back to original byte boundaries.
fn original(s: &str, start: usize, len: usize) -> (usize, usize) {
    if s.is_ascii() {
        return (start, start + len);
    }
    let (mut offset, mut a) = (0, 0);
    for (i, c) in s.char_indices() {
        if offset <= start {
            a = i
        }
        offset += c.to_lowercase().map(char::len_utf8).sum::<usize>();
        if offset >= start + len {
            return (a, i + c.len_utf8());
        }
    }
    (a, s.len())
}
fn units(s: &str, (a, b): (usize, usize)) -> (usize, usize) {
    if s.is_ascii() {
        return (a, b);
    }
    (s[..a].encode_utf16().count(), s[..b].encode_utf16().count())
}
fn evaluate(id: usize, n: &Note, terms: &[Term]) -> Option<Hit> {
    let d = &n.index;
    let mut h = Hit {
        id,
        ..Default::default()
    };
    for t in terms {
        let v = t.value.as_str();
        let mut weight = 1;
        let found = match t.field {
            "book" => d.book == v || d.book.strip_prefix(v).is_some_and(|s| s.starts_with('/')),
            "status" => {
                ["no status", "active", "on hold", "completed", "dropped"].get(d.status as usize)
                    == Some(&v)
                    || matches!(
                        (d.status, v),
                        (0, "none") | (2, "hold" | "on-hold") | (3, "done")
                    )
                    || v.parse::<i32>() == Ok(d.status)
            }
            "tag" => d.tags.iter().any(|tag| tag == v),
            // "modified:7" or "7d": changed within the last 7 days
            "modified" => v.strip_suffix('d').unwrap_or(v).parse::<u64>().ok().is_some_and(|days| {
                n.modified.elapsed().map_or(true, |age| age.as_secs() <= days.saturating_mul(86400))
            }),
            // `priority:high`: a property, and otherwise still the literal text
            "any" if crate::front::matches(&d.props, v) => {
                weight = 3;
                true
            }
            _ => {
                let find = |s: &str| t.finder.find(s.as_bytes());
                let title = (t.field != "body").then(|| find(&d.title)).flatten();
                let possible = v.len() < 2 || {
                    let (slot, bit) = fingerprint(v.as_bytes());
                    d.pairs[slot] & bit != 0
                };
                let body = (possible && t.field != "title")
                    .then(|| find(&d.body))
                    .flatten();
                weight = if title.is_some() {
                    9
                } else if t.field == "any" && d.tags.iter().any(|tag| tag.contains(v)) {
                    3
                } else {
                    1
                };
                if !t.negative {
                    if let Some(i) = title {
                        h.title
                            .push(units(&n.title, original(&n.title, i, v.len())))
                    }
                    if let Some(i) = body {
                        h.body.push(original(&n.body, i, v.len()))
                    }
                }
                weight > 1 || body.is_some()
            }
        };
        if found == t.negative {
            return None;
        }
        if found {
            h.score += weight
        }
    }
    if let Some(&(i, last)) = h.body.iter().min() {
        let start = n.body.floor_char_boundary(i.saturating_sub(36));
        let end = n
            .body
            .ceil_char_boundary((i + 200).max(last).min(n.body.len()));
        let snippet = &n.body[start..end];
        h.body.retain_mut(|r| {
            if r.1 > end {
                return false;
            }
            *r = units(snippet, (r.0 - start, r.1 - start));
            true
        });
        h.excerpt = Some(snippet.into());
    }
    Some(h)
}
fn ranked(notes: &[Note], q: &str) -> Vec<Hit> {
    let terms = parse(q);
    let mut hits: Vec<_> = notes
        .iter()
        .enumerate()
        .filter_map(|(i, n)| evaluate(i, n, &terms))
        .collect();
    hits.sort_by_key(|h| std::cmp::Reverse((h.score, notes[h.id].modified)));
    hits
}
#[tauri::command]
pub(crate) fn search(app: tauri::State<App>, query: String) -> Result<Vec<Hit>, String> {
    crate::with(&app, |v| Ok(ranked(&v.notes, &query)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::Vault;
    #[test]
    fn phrases_and_exclusions() {
        let terms = parse(r#"book:"A B" -tag:x "two words" -body:"a b" #foo"#);
        assert_eq!(terms.len(), 5);
        assert_eq!(terms[0].value, "a b");
        assert!(terms[1].negative && terms[3].negative);
        assert_eq!(terms[2].value, "two words");
        assert_eq!(terms[4].field, "tag");
    }
    #[test]
    fn ranking_and_updates() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        v.create_with_content("", "first", "rust", None).unwrap();
        v.create_with_content("", "second", "", Some(&["rust".into()]))
            .unwrap();
        v.create_with_content("", "🦀 Rust", "", None).unwrap();
        let hits = ranked(&v.notes, "rust");
        assert_eq!(hits.iter().map(|h| h.id).collect::<Vec<_>>(), [2, 1, 0]);
        assert_eq!(hits[0].title, [(3, 7)]);
        v.write_body(0, "new content".into()).unwrap();
        assert!(ranked(&v.notes, "body:rust").is_empty());
        std::fs::write(&v.notes[0].path, "external text").unwrap();
        v.rescan(None);
        assert_eq!(ranked(&v.notes, "external text -tag:rust").len(), 1);
    }
    #[test]
    fn scope_and_recency() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        v.create_titled("", "Plan A").unwrap();
        v.create_titled("", "Plan B").unwrap();
        v.notes[1].modified = std::time::UNIX_EPOCH;
        assert_eq!(ranked(&v.notes, "plan")[0].id, 0);
        v.notes[0].modified = std::time::UNIX_EPOCH;
        v.notes[1].modified = std::time::SystemTime::now();
        assert_eq!(ranked(&v.notes, "plan")[0].id, 1);
        v.change_folder(None, Some("My Book")).unwrap();
        v.move_to(0, "My Book").unwrap();
        v.set_status(0, 2).unwrap();
        assert_eq!(
            ranked(&v.notes, r#"book:"My Book" status:on-hold title:plan"#).len(),
            1
        );
        assert!(ranked(&v.notes, "book:My").is_empty());
    }
    /// Vault timings for scripts/perf-test.mjs: `NIB_PERF_N=10000 cargo test --release -- --ignored perf_vault --nocapture`.
    #[test]
    #[ignore = "timing"]
    fn perf_vault() {
        let n: usize = std::env::var("NIB_PERF_N").ok().and_then(|v| v.parse().ok()).unwrap_or(1000);
        let dir = tempfile::tempdir().unwrap();
        for i in 0..n {
            let folder = dir.path().join(format!("Book {}", i % 20));
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join(format!("Note {i}.md")), format!(
                "---\ntags: topic{}, work\n---\n\n# Note {i}\n\nSee [[Note {}]] and [[Note {}]].\n\n- [x] done\n- [ ] open\n\n{}",
                i % 30, (i * 7 + 1) % n, (i / 2) % n, "Weekly planning and project updates, with a few details about the work. ".repeat(24))).unwrap();
        }
        let best = |name: &str, runs: usize, f: &mut dyn FnMut()| {
            let t = (0..runs).map(|_| { let t = std::time::Instant::now(); f(); t.elapsed() }).min().unwrap();
            println!("perf {name} {:.3}", t.as_secs_f64() * 1000.0);
        };
        best("load", 3, &mut || { Vault::load(dir.path()).unwrap(); });
        let mut v = Vault::load(dir.path()).unwrap();
        best("rescan_first", 1, &mut || { v.rescan(None); });
        std::thread::sleep(std::time::Duration::from_millis(3100));
        v.rescan(None);
        best("rescan_idle", 7, &mut || assert!(v.rescan(None).is_empty()));
        let mut k = 0;
        let path = v.notes[n / 2].path.clone();
        best("rescan_one_changed", 5, &mut || {
            k += 1;
            std::fs::write(&path, format!("changed {k} {}", "x".repeat(k))).unwrap();
            assert_eq!(v.rescan(None).len(), 1);
        });
        best("search_keystrokes", 5, &mut || for q in ["p", "pl", "pla", "plan", "plann"] { assert!(!ranked(&v.notes, q).is_empty()); });
        best("search_rare", 7, &mut || { ranked(&v.notes, "note 77"); });
        best("list", 5, &mut || { let _: Vec<_> = v.notes.iter().enumerate().map(|(i, n)| crate::meta(i, n)).collect(); });
        best("open_note", 5, &mut || { v.backlinks(3); crate::links::mentions(&v.notes, 3); });
    }
    #[test]
    #[ignore = "timing"]
    fn benchmark() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        v.create("").unwrap();
        let notes: Vec<_> = (0..20000)
            .map(|i| {
                let mut n = v.notes[0].clone();
                n.title = format!("Memo {i}");
                n.body = "Weekly planning and project updates. ".repeat(28);
                if i % 5 == 0 {
                    n.body.push_str("UX")
                }
                n.reindex();
                n
            })
            .collect();
        let mut times = vec![];
        for _ in 0..21 {
            let start = std::time::Instant::now();
            let hits = ranked(&notes, "ux");
            times.push(start.elapsed());
            assert_eq!(hits.len(), 4000);
        }
        times.sort();
        println!("median {:?}", times[10]);
    }
}
