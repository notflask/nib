//! A vault is a folder of plain Markdown files. Folders are notebooks.
//! Front matter (`status`, `tags`, `pinned`) is optional and preserved on save.

use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs, io, io::Read,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};

#[derive(Clone, Debug)]
pub struct Note {
    pub unread: bool,
    pub(crate) index: crate::search::Document,
    pub path: PathBuf,
    /// Folder relative to the vault root, `/`-separated. Empty for the root.
    pub folder: String,
    pub title: String,
    pub body: String,
    pub(crate) front: String,
    pub created: SystemTime,
    pub modified: SystemTime,
    /// Mtime of the file as we last read or wrote it. Differs on external change.
    disk_mtime: SystemTime,
    revision: [u8; 32],
    /// What the file looked like when `rescan` last read it. None: read it again.
    seen: Option<Seen>,
    pub trashed: bool,
}

/// Everything a stat tells us that changes when a file is written or replaced. Unix has the change time, which no tool
/// can set back; elsewhere it is size, modification and creation time (and the slow re-reads below).
type Stamp = (u64, Option<SystemTime>, i64, i64, u64);

#[derive(Clone, Copy, Debug)]
struct Seen {
    stamp: Stamp,
    since: Instant,
    /// Read again long enough after `since`: a second write within one timestamp tick can no longer be hiding.
    settled: bool,
}

#[cfg(unix)]
fn stamp(m: &fs::Metadata) -> Stamp {
    use std::os::unix::fs::MetadataExt;
    (m.len(), m.modified().ok(), m.ctime(), m.ctime_nsec(), m.ino())
}
#[cfg(not(unix))]
fn stamp(m: &fs::Metadata) -> Stamp {
    let created = m.created().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok());
    (m.len(), m.modified().ok(), created.map_or(0, |d| d.as_secs() as i64), created.map_or(0, |d| d.subsec_nanos() as i64), 0)
}

/// Coarsest file timestamps around (FAT: 2 s), with a margin.
const TICK: Duration = Duration::from_secs(3);
/// Per `rescan`: files read again to settle their stamp, and files re-read anyway, in turn, in case a stamp lied.
const SETTLE: usize = 256;
const VERIFY: usize = 32;

/// `"two words"` in a YAML list is the tag `two words`.
fn unquoted(s: &str) -> &str {
    ['"', '\''].into_iter()
        .find_map(|q| s.strip_prefix(q)?.strip_suffix(q).filter(|inner| !inner.contains(['"', '\'', '\\'])))
        .map_or(s, str::trim)
}

fn closes_flow(item: &str) -> bool {
    item.strip_prefix(']').is_some_and(|tail| tail.is_empty() || tail.trim_start().starts_with('#'))
}

fn continues_value(line: &str) -> bool {
    let item = line.trim();
    line.starts_with([' ', '\t']) || item == "-" || item.starts_with("- ") || closes_flow(item)
}

impl Note {
    pub(crate) fn front_get(&self, key: &str) -> Option<&str> {
        self.front.lines().find_map(|line| {
            let (k, v) = line.split_once(':')?;
            (k == key).then(|| v.trim())
        })
    }

    fn front_set(&mut self, key: &str, value: Option<String>) {
        let newline = if self.front.starts_with("---\r\n") { "\r\n" } else { "\n" };
        if self.front.is_empty() && value.is_some() {
            self.front = "---\n---\n\n".into();
        }
        let mut lines = self.front.split_inclusive('\n');
        let Some(open) = lines.next() else { return };
        let mut out = open.to_owned();
        let mut pending = value.as_deref();
        let mut skipping_value = false;
        for line in lines {
            let item = line.trim();
            if item.is_empty() || item.starts_with('#') {
                out.push_str(line);
                continue;
            }
            // YAML sequence items may start at the same indentation as their key.
            if skipping_value && continues_value(line) {
                continue;
            }
            let own = line.split_once(':').is_some_and(|(k,_)| k == key);
            skipping_value = own;
            if own || line.trim_end() == "---" {
                if let Some(v) = pending.take() {
                    out.push_str(&format!("{key}: {v}{newline}"));
                }
            }
            if !own { out.push_str(line); }
        }
        if out.lines().all(|line| line == "---" || line.trim().is_empty()) {
            out.clear();
        }
        self.front = out;
    }

    /// 0 none · 1 active · 2 on hold · 3 completed · 4 dropped
    pub fn status(&self) -> i32 {
        match self.front_get("status").unwrap_or("") {
            "active" => 1,
            "hold" | "on-hold" => 2,
            "done" | "completed" => 3,
            "dropped" => 4,
            _ => 0,
        }
    }

    pub fn set_status(&mut self, s: i32) {
        let v = match s {
            1 => Some("active"),
            2 => Some("hold"),
            3 => Some("done"),
            4 => Some("dropped"),
            _ => None,
        };
        self.front_set("status", v.map(str::to_string));
    }

    pub fn pinned(&self) -> bool {
        matches!(self.front_get("pinned"), Some("true" | "yes"))
    }

    pub fn tags(&self) -> Vec<String> {
        let mut lines = self.front.lines();
        let Some(first) = lines.find_map(|line| line.strip_prefix("tags:")) else {
            return Vec::new();
        };
        let rest = lines.filter(|line| {
            let item = line.trim();
            !item.is_empty() && !item.starts_with('#')
        }).take_while(|line| continues_value(line)).map(str::trim);
        let mut parts: Vec<&str> = std::iter::once(first.trim()).chain(rest).collect();
        let last = parts.last().copied().unwrap_or("");
        // the opening bracket may sit on its own line below `tags:`
        let open = parts.iter().position(|p| !p.is_empty());
        let flow = open.is_some_and(|i| parts[i].starts_with('[')) && (last.ends_with(']') || closes_flow(last));
        if flow { if let Some(i) = open { parts[i] = &parts[i][1..]; } }
        parts.into_iter()
            .flat_map(|item| {
                let value = if let Some(tag) = item.strip_prefix("- ") {
                    tag
                } else if flow && closes_flow(item) {
                    ""
                } else if flow {
                    item.strip_suffix(']').unwrap_or(item)
                } else {
                    item
                };
                value.split(',')
            })
            .map(|t| unquoted(t.trim()).trim_start_matches('#').to_string())
            .filter(|t| !t.is_empty())
            .collect()
    }

    fn serialize(&self) -> String {
        let gap = if !self.front.is_empty() && !self.front.ends_with('\n') && !self.body.is_empty() { "\n" } else { "" };
        format!("{}{gap}{}", self.front, self.body)
    }
}

fn split_front(text: &str) -> (String, String) {
    let mut lines = text.split_inclusive('\n');
    if let Some(open @ ("---\n" | "---\r\n")) = lines.next() {
        let mut end = open.len();
        for line in lines {
            end += line.len();
            if matches!(line, "---" | "---\n" | "---\r\n") {
                let rest = &text[end..];
                let body = rest.strip_prefix("\r\n").or_else(|| rest.strip_prefix('\n')).unwrap_or(rest);
                return (text[..text.len()-body.len()].into(), body.into());
            }
        }
    }
    (String::new(), text.into())
}

/// Code fences hide their links, except ```` ```nib-table ````: the cells of a database table link to notes.
/// Feed every line; true when the line holds no links.
#[derive(Default)]
pub(crate) struct Fence {
    code: bool,
    table: bool,
}

impl Fence {
    pub(crate) fn skips(&mut self, line: &str) -> bool {
        let t = line.trim_start();
        if !t.starts_with("```") {
            return self.code;
        }
        if self.code || self.table {
            (self.code, self.table) = (false, false);
        } else if t.trim_start_matches('`').split_whitespace().next().is_some_and(|l| l.eq_ignore_ascii_case("nib-table")) {
            self.table = true;
        } else {
            self.code = true;
        }
        true
    }
}

/// `Title^block` without the block id, for a link target that ends in one (`^` is also legal in a title).
pub fn block_base(target: &str) -> Option<&str> {
    let (base, id) = target.rsplit_once('^')?;
    let base = base.trim_end();
    (!base.is_empty() && !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).then_some(base)
}

/// Whether the target of a link means the note `title` (lowercase). `is_title` says whether a note carries the
/// whole target, which then wins over reading a block id into it.
fn points_to(target: &str, title: &str, is_title: impl Fn(&str) -> bool) -> bool {
    let target = target.trim();
    target.to_lowercase() == title
        || block_base(target).is_some_and(|base| base.to_lowercase() == title && !is_title(target))
}

/// `[[Target]]`, `[[Target|alias]]`, `[[Target#heading]]`, `[[Target^block]]` (returned with its `^block`). Skips fenced code.
pub fn wikilinks(body: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut fence = Fence::default();
    for line in body.lines() {
        if fence.skips(line) {
            continue;
        }
        let mut rest = line;
        while let Some(a) = rest.find("[[") {
            let after = &rest[a + 2..];
            let Some(b) = after.find("]]") else { break };
            let inner = &after[..b];
            let target = inner.split(['|', '#']).next().unwrap_or("").trim();
            if !target.is_empty() && seen.insert(target.to_lowercase()) {
                out.push(target.to_string());
            }
            rest = &after[b + 2..];
        }
    }
    out
}

/// Rewrite links to `old` so they point to `new`. None if nothing changed.
fn rewrite_links(body: &str, old: &str, new: &str, is_title: impl Fn(&str) -> bool) -> Option<String> {
    let mut out = String::with_capacity(body.len());
    let mut changed = false;
    let mut fence = Fence::default();
    let old = old.to_lowercase();
    for line in body.split_inclusive('\n') {
        if fence.skips(line) {
            out.push_str(line);
            continue;
        }
        let mut rest = line;
        while let Some(a) = rest.find("[[") {
            out.push_str(&rest[..a + 2]);
            let after = &rest[a + 2..];
            let Some(b) = after.find("]]") else {
                rest = after;
                break;
            };
            let inner = &after[..b];
            let (target, tail) = match inner.find(['|', '#']) {
                Some(i) => (&inner[..i], &inner[i..]),
                None => (inner, ""),
            };
            if points_to(target, &old, &is_title) {
                if out.len() + new.len() > MAX_NOTE as usize { return None; }
                out.push_str(new);
                if target.trim().to_lowercase() != old {
                    out.push_str(&target[block_base(target.trim()).map_or(0, str::len) + target.len() - target.trim_start().len()..]);
                }
                out.push_str(tail);
                changed = true;
            } else {
                out.push_str(inner);
            }
            out.push_str("]]");
            rest = &after[b + 2..];
        }
        out.push_str(rest);
        if out.len() as u64 > MAX_NOTE { return None; }
    }
    changed.then_some(out)
}

/// A title that is safe as a file name: no separators or control characters, no leading dots,
/// at most 120 characters. Empty result means the name is unusable.
pub fn clean_title(raw: &str) -> String {
    let t: String = raw
        .trim()
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '-' } else { c })
        .collect();
    let t = t.trim().trim_start_matches('.').trim();
    let mut title: String = t.chars().take(120).collect();
    while title.len() > 224 { title.pop(); }
    title.trim().to_string()
}

const MAX_NOTE: u64 = 32 * 1024 * 1024;

fn notebook(root: &Path, folder: &str) -> io::Result<PathBuf> {
    let mut dir = root.to_owned();
    if !folder.is_empty() {
        for part in folder.split('/') {
            // Names that can never be valid, versus names we refuse to create but must keep working when the
            // folder already exists on disk (macOS shows "2024/25" as "2024:25"; "Misc." or "Ideas " are easy to make).
            let never = !crate::paths::component(part) || part.is_empty() || part.starts_with('.') || part.contains(['\\', '\0']);
            let odd = part.contains(':') || part.ends_with('.') || part.trim() != part;
            if never || (odd && !dir.join(part).is_dir()) {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            dir.push(part);
            if crate::paths::linked(&dir) { return Err(io::ErrorKind::InvalidInput.into()); }
        }
    }
    Ok(dir)
}

pub struct Vault {
    pub generation: usize,
    pub root: PathBuf,
    pub notes: Vec<Note>,
    verify: usize,
}

impl Vault {
    pub fn load(root: &Path) -> io::Result<Self> {
        fs::create_dir_all(root)?;
        let root = &root.canonicalize()?;
        let mut notes = Vec::new();
        walk(root, root, &mut notes)?;
        let trash = root.join(".trash");
        if !crate::paths::linked(&trash) && trash.is_dir() {
            let mut t = Vec::new();
            walk(&trash, &trash, &mut t)?;
            for mut n in t {
                n.trashed = true;
                // Each trash slot mirrors the original relative path. Legacy
                // flat entries have no notebook information.
                n.folder = n.folder.split_once('/').map_or_else(String::new, |(_, folder)| folder.into());
                notes.push(n);
            }
        }
        use std::sync::atomic::{AtomicUsize, Ordering};
        // IDs reserve 26 bits for the note index and must stay below 2^53.
        const MAX: usize = (1 << 27) - 1;
        static NEXT: std::sync::LazyLock<AtomicUsize> = std::sync::LazyLock::new(|| {
            let seed = getrandom::u32().unwrap_or_else(|_| {
                SystemTime::now().duration_since(SystemTime::UNIX_EPOCH)
                    .map_or(0, |d| d.as_nanos() as u32)
            });
            AtomicUsize::new((seed as usize & MAX).max(1))
        });
        let generation = NEXT.try_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
            Some(if n == MAX { 1 } else { n + 1 })
        }).unwrap();
        for n in &mut notes { n.reindex(); }
        crate::agent_activity::load(root, &mut notes);
        Ok(Vault { generation, root: root.to_path_buf(), notes, verify: 0 })
    }

    pub fn save(&mut self, idx: usize) -> io::Result<()> {
        self.persist(idx, false)
    }

    fn persist(&mut self, idx: usize, new: bool) -> io::Result<()> {
        let note = &mut self.notes[idx];
        if note.trashed || crate::paths::linked(&note.path) { return Err(io::ErrorKind::InvalidInput.into()); }
        notebook(&self.root, &note.folder)?;
        note.seen = None;   // memory and disk may differ if this fails
        let data = note.serialize();
        if data.len() as u64 > MAX_NOTE { return Err(io::ErrorKind::InvalidData.into()); }
        crate::files::write_checked(&self.root, &note.path, data.as_bytes(), new, || {
            if !new && !read_note(&self.root, &note.path)
                .is_ok_and(|text| Sha256::digest(text)[..] == note.revision) {
                return Err(io::Error::other("save conflict: disk version changed or unavailable"));
            }
            Ok(())
        })?;
        let m = fs::metadata(&note.path).and_then(|m| m.modified()).unwrap_or_else(|_| SystemTime::now());
        note.revision = Sha256::digest(&data).into();
        note.modified = m;
        note.disk_mtime = m;
        note.reindex();
        crate::backup::saved(&self.root, &note.path, &data);
        Ok(())
    }

    pub fn create(&mut self, folder: &str) -> io::Result<usize> {
        self.create_titled(folder, "Untitled")
    }

    pub fn create_titled(&mut self, folder: &str, base: &str) -> io::Result<usize> {
        self.create_with_content(folder, base, "", None)
    }

    pub fn create_with_content(&mut self, folder: &str, base: &str, body: &str, tags: Option<&[String]>) -> io::Result<usize> {
        let dir = notebook(&self.root, folder)?;
        let mut base = clean_title(base);
        if base.is_empty() {
            base = "Untitled".to_string();
        }
        let mut title = base.clone();
        let mut n = 1;
        while dir.join(format!("{title}.md")).exists() {
            n += 1;
            title = format!("{base} {n}");
        }
        let note = Note {
            unread: false,
            path: dir.join(format!("{title}.md")),
            folder: folder.to_string(),
            title,
            body: body.to_owned(),
            front: String::new(),
            created: SystemTime::now(),
            modified: SystemTime::now(),
            index: Default::default(),
            revision: [0; 32],
            disk_mtime: SystemTime::UNIX_EPOCH,
            seen: None,
            trashed: false,
        };
        self.notes.push(note);
        let idx = self.notes.len() - 1;
        if let Err(e) = self.apply_meta(idx, tags, None, true) {
            self.notes.pop();
            return Err(e);
        }
        Ok(idx)
    }

    /// Rename the file. Returns false (and changes nothing) if the name is empty or taken.
    pub fn rename(&mut self, idx: usize, title: &str) -> io::Result<bool> {
        let title = clean_title(title);
        let note = &mut self.notes[idx];
        if note.trashed || title.is_empty() || title == note.title {
            return Ok(false);
        }
        let target = note.path.with_file_name(format!("{title}.md"));
        if crate::files::relocate(&self.root, &note.path, &target).is_err() {
            return Ok(false);
        }
        crate::history::moved(&note.path, &target);
        note.path = target;
        let old = std::mem::replace(&mut note.title, title.clone());
        note.reindex();
        if self.find_title(&old).is_some_and(|i| i != idx) { return Ok(true); }
        let mut failed = Vec::new();
        let titles: std::collections::HashSet<String> =
            self.notes.iter().filter(|n| !n.trashed).map(|n| n.title.to_lowercase()).collect();
        let is_title = |t: &str| titles.contains(&t.to_lowercase());
        let lower = old.to_lowercase();
        for i in 0..self.notes.len() {
            if self.notes[i].trashed { continue; }
            let mut update = || -> io::Result<()> {
                let note = &mut self.notes[i];
                let text = read_note(&self.root, &note.path)?;
                let (front, body) = split_front(&text);
                // properties that are a link to the note (`parent: "[[Old]]"`) follow it too
                let relinked = crate::front::map_values(&front, |v| {
                    crate::front::link_target(v).and_then(|_| rewrite_links(v, &old, &title, is_title))
                });
                let in_body = wikilinks(&body).iter().any(|t| points_to(t, &lower, is_title));
                if !in_body && relinked.is_none() {
                    return Ok(());
                }
                let rewritten = if in_body {
                    rewrite_links(&body, &old, &title, is_title).ok_or(io::ErrorKind::InvalidData)?
                } else {
                    body.clone()
                };
                note.front = relinked.unwrap_or(front);
                note.body = body;
                note.revision = Sha256::digest(text).into();
                self.write_body(i, rewritten)
            };
            if let Err(e) = update() {
                failed.push(format!("{} ({e})", self.notes[i].path.display()));
            }
        }
        if !failed.is_empty() {
            return Err(io::Error::other(format!("Renamed, but backlink updates failed for {}", failed.join(", "))));
        }
        Ok(true)
    }

    pub fn find_title(&self, title: &str) -> Option<usize> {
        self.notes
            .iter()
            .position(|n| !n.trashed && n.title.to_lowercase() == title.trim().to_lowercase())
    }

    /// Notes (other than `idx`) that link to `idx`.
    pub fn backlinks(&self, idx: usize) -> Vec<usize> {
        let title = self.notes[idx].title.to_lowercase();
        let is_title = |t: &str| self.find_title(t).is_some();
        (0..self.notes.len())
            .filter(|&i| {
                i != idx
                    && !self.notes[i].trashed
                    && wikilinks(&self.notes[i].body).iter().any(|t| points_to(t, &title, is_title))
            })
            .collect()
    }

    /// Lists a file another part of the app just wrote into the Trash (laid out as `.trash/<slot>/<folder>/<file>`).
    pub(crate) fn adopt_trashed(&mut self, path: &Path) {
        let trash = self.root.join(".trash");
        let mut found = Vec::new();
        if walk(&trash, &trash, &mut found).is_err() { return; }
        if let Some(mut n) = found.into_iter().find(|n| n.path == path) {
            n.trashed = true;
            n.folder = n.folder.split_once('/').map_or_else(String::new, |(_, folder)| folder.into());
            n.reindex();
            self.notes.push(n);
        }
    }

    /// Every `[[link]]` between two notes outside the Trash, as (from, to): the graph view's edges.
    pub fn link_edges(&self) -> Vec<(usize, usize)> {
        let mut titles = std::collections::HashMap::new();
        for (i, n) in self.notes.iter().enumerate().filter(|(_, n)| !n.trashed) {
            titles.entry(n.title.to_lowercase()).or_insert(i);
        }
        let mut out = Vec::new();
        for (i, n) in self.notes.iter().enumerate().filter(|(_, n)| !n.trashed) {
            out.extend(wikilinks(&n.body).iter().filter_map(|t| titles.get(&t.to_lowercase()).copied()).filter(|&j| j != i).map(|j| (i, j)));
        }
        out
    }

    /// Move the file into `<vault>/.trash`. Reversible with `restore`.
    pub fn trash(&mut self, idx: usize) -> io::Result<()> {
        let dir = self.root.join(".trash");
        let note = &mut self.notes[idx];
        if note.trashed || crate::paths::linked(&dir) { return Err(io::ErrorKind::InvalidInput.into()); }
        let name = note.path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
        let mut dest = dir.join(name);
        if !note.folder.is_empty() || dest.try_exists()? {
            let mut slot = 1;
            loop {
                let base = dir.join(format!("slot-{slot}"));
                dest = notebook(&base, &note.folder)?.join(name);
                if !dest.try_exists()? { break; }
                slot += 1;
            }
        }
        crate::files::relocate(&self.root, &note.path, &dest)?;
        crate::history::moved(&note.path, &dest);
        note.path = dest;
        note.trashed = true;
        Ok(())
    }

    pub fn restore(&mut self, idx: usize) -> io::Result<()> {
        let note = &mut self.notes[idx];
        if !note.trashed || !note.path.starts_with(self.root.join(".trash")) || crate::paths::linked(&self.root.join(".trash")) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let dir = notebook(&self.root, &note.folder)?;
        let mut dest = dir.join(format!("{}.md", note.title));
        let mut n = 1;
        while dest.exists() {
            n += 1;
            dest = dir.join(format!("{} (restored {n}).md", note.title));
        }
        crate::files::relocate(&self.root, &note.path, &dest)?;
        // the file may have been renamed to avoid a clash: keep title and file name in step
        if let Some(stem) = dest.file_stem().and_then(|s| s.to_str()) {
            note.title = stem.to_string();
        }
        crate::history::moved(&note.path, &dest);
        note.path = dest;
        note.trashed = false;
        note.reindex();
        Ok(())
    }

    /// Pick up changes made outside the app. Returns indices that changed (new, reloaded, removed).
    /// `protect` is a note with unsaved edits: never overwritten from disk.
    /// Only files whose stamp changed are read, so this is cheap enough to run every second or two.
    pub fn rescan(&mut self, protect: Option<usize>) -> Vec<usize> {
        let mut changed: Vec<usize> = Vec::new();
        let mut files = Vec::new();
        if list_files(&self.root, &mut files).is_err() {
            return changed;
        }
        let mut known: HashMap<&Path, usize> = HashMap::with_capacity(self.notes.len());
        for (i, n) in self.notes.iter().enumerate() {
            if !n.trashed { known.entry(&n.path).or_insert(i); }
        }
        let found: Vec<Option<usize>> = files.iter().map(|(path, _)| known.get(path.as_path()).copied()).collect();
        let len = self.notes.len().max(1);
        let first = self.verify % len;
        self.verify = (first + VERIFY) % len;
        let mut settle = SETTLE;
        let mut present = vec![false; self.notes.len()];
        let mut fresh: Vec<Note> = Vec::new();
        for ((path, info), i) in files.into_iter().zip(found) {
            let Some(i) = i else {
                fresh.extend(read_file(&self.root, path, &info));
                continue;
            };
            present[i] = true;
            if Some(i) == protect { continue; }
            let now = stamp(&info);
            let old = self.notes[i].seen.filter(|s| s.stamp == now);
            let settling = old.is_some_and(|s| !s.settled && s.since.elapsed() >= TICK) && settle > 0;
            let verifying = (i + len - first) % len < VERIFY;
            if old.is_some() && !settling && !verifying { continue; }
            // A file that can no longer be read counts as gone, as at load.
            let Some(d) = read_file(&self.root, path, &info) else { present[i] = false; continue };
            if settling { settle -= 1; }
            let n = &mut self.notes[i];
            n.seen = Some(Seen { stamp: now, since: old.map_or_else(Instant::now, |s| s.since), settled: old.is_some_and(|s| s.settled) || settling });
            if d.disk_mtime != n.disk_mtime || d.body != n.body || d.front != n.front {
                n.body = d.body;
                n.front = d.front;
                n.modified = d.modified;
                n.disk_mtime = d.disk_mtime;
                n.revision = d.revision;
                changed.push(i);
            }
        }
        for (i, here) in present.into_iter().enumerate() {
            if !self.notes[i].trashed && !here && Some(i) != protect {
                self.notes[i].trashed = true; // deleted or moved outside the app
                changed.push(i);
            }
        }
        for n in fresh {
            self.notes.push(n);
            changed.push(self.notes.len() - 1);
        }
        for &i in &changed { self.notes[i].reindex(); }
        changed
    }

    pub fn set_status(&mut self, idx: usize, s: i32) -> io::Result<()> {
        if !(0..=4).contains(&s) { return Err(io::ErrorKind::InvalidInput.into()); }
        let old = self.notes[idx].front.clone();
        self.notes[idx].set_status(s);
        self.save(idx).inspect_err(|_| self.notes[idx].front = old)
    }

    /// Replaces the front matter, if it is still `expect` and the result cannot be mistaken for part of the body.
    pub fn set_front(&mut self, idx: usize, expect: &str, front: String) -> io::Result<()> {
        let note = &mut self.notes[idx];
        if note.front != expect { return Err(io::Error::other("save conflict: the properties changed")); }
        let old = std::mem::replace(&mut note.front, front);
        let (head, body) = split_front(&note.serialize());
        let trim = |s: &str| s.trim_end_matches(['\r', '\n']).to_owned();
        if body != note.body || trim(&head) != trim(&note.front) {
            note.front = old;
            return Err(io::ErrorKind::InvalidInput.into());
        }
        self.save(idx).inspect_err(|_| self.notes[idx].front = old)
    }

    pub fn write_body(&mut self, idx: usize, body: String) -> io::Result<()> {
        let old = std::mem::replace(&mut self.notes[idx].body, body);
        if let Err(e) = self.save(idx) { self.notes[idx].body = old; return Err(e); }
        let n = &self.notes[idx];
        crate::history::report(crate::history::changed(&self.root, &n.path, &old, &n.body));
        Ok(())
    }

    pub fn folders(&self) -> io::Result<Vec<String>> {
        fn collect(root: &Path, dir: &Path, out: &mut Vec<String>) -> io::Result<()> {
            for entry in fs::read_dir(dir)?.flatten() {
                if !entry.file_type().is_ok_and(|t| t.is_dir()) { continue; }
                let path = entry.path();
                let Some(name) = path.strip_prefix(root).unwrap().to_str() else { continue };
                let folder = name.replace(std::path::MAIN_SEPARATOR, "/");
                if notebook(root, &folder).is_err() { continue; }
                out.push(folder);
                let _ = collect(root, &path, out);
            }
            Ok(())
        }
        let mut out = Vec::new();
        collect(&self.root, &self.root, &mut out)?;
        Ok(out)
    }

    // Missing source creates a directory. Missing destination trashes the whole
    // subtree in one rename, retaining its original path below a fresh slot.
    pub fn change_folder(&mut self, from: Option<&str>, to: Option<&str>) -> io::Result<()> {
        let invalid = io::ErrorKind::InvalidInput;
        if from == Some("") || to == Some("") { return Err(invalid.into()); }
        let target = to.map(|f| notebook(&self.root, f)).transpose()?;
        let Some(folder) = from else {
            return crate::files::create_directory(&self.root, &target.ok_or(invalid)?);
        };
        let src = notebook(&self.root, folder)?;
        if !src.is_dir() { return Err(invalid.into()); }
        let dst = if let Some(path) = target {
            if path.starts_with(&src) || !path.parent().is_some_and(Path::is_dir) {
                return Err(invalid.into());
            }
            path
        } else {
            let trash = self.root.join(".trash");
            if crate::paths::linked(&trash) { return Err(invalid.into()); }
            trash.join(format!("tree-{}", getrandom::u64().map_err(|e| io::Error::other(e.to_string()))?)).join(folder)
        };
        crate::files::move_directory(&self.root, &src, &dst)?;
        // Wikilinks are title-based. Preserve indices, titles and revisions.
        for n in self.notes.iter_mut().filter(|n| !n.trashed) {
            if let Ok(rest) = n.path.strip_prefix(&src) {
                crate::history::moved(&n.path, &dst.join(rest));
                n.path = dst.join(rest);
                if to.is_some() {
                    n.folder = n.path.parent().unwrap().strip_prefix(&self.root).unwrap()
                        .to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/");
                    n.reindex();
                } else {
                    n.trashed = true;
                }
            }
        }
        Ok(())
    }

    /// Move a note into another notebook (folder relative to the vault root; "" = root).
    pub fn move_to(&mut self, idx: usize, folder: &str) -> io::Result<()> {
        let dir = notebook(&self.root, folder)?;
        if self.notes[idx].trashed { return Err(io::ErrorKind::InvalidInput.into()); }
        if self.notes[idx].folder == folder { return Ok(()); }
        let dest = dir.join(format!("{}.md", self.notes[idx].title));
        if dest.exists() {
            return Err(io::Error::new(io::ErrorKind::AlreadyExists, "a note with this title exists there"));
        }
        crate::files::relocate(&self.root, &self.notes[idx].path, &dest)?;
        crate::history::moved(&self.notes[idx].path, &dest);
        self.notes[idx].path = dest;
        self.notes[idx].folder = folder.to_owned();
        self.notes[idx].reindex();
        Ok(())
    }

    pub fn set_pinned(&mut self, idx: usize, pinned: bool) -> io::Result<()> {
        self.update_meta(idx, None, Some(pinned))
    }

    pub fn set_tags(&mut self, idx: usize, tags: &[String]) -> io::Result<()> {
        self.update_meta(idx, Some(tags), None)
    }

    pub fn update_meta(&mut self, idx: usize, tags: Option<&[String]>, pinned: Option<bool>) -> io::Result<()> {
        let old = self.notes[idx].front.clone();
        self.apply_meta(idx, tags, pinned, false).inspect_err(|_| self.notes[idx].front = old)
    }

    fn apply_meta(&mut self, idx: usize, tags: Option<&[String]>, pinned: Option<bool>, new: bool) -> io::Result<()> {
        if let Some(value) = pinned {
            self.notes[idx].front_set("pinned", value.then(|| "true".to_string()));
        }
        let Some(tags) = tags else { return self.persist(idx, new) };
        if tags.iter().any(|t| t.contains(['\r','\n'])) { return Err(io::ErrorKind::InvalidInput.into()); }
        let clean: Vec<String> = tags
            .iter()
            .map(|t| t.trim().trim_start_matches('#').replace(',', " ").trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        self.notes[idx].front_set("tags", (!clean.is_empty()).then(|| clean.join(", ")));
        self.persist(idx, new)
    }
}

pub(crate) fn read_note(root: &Path, path: &Path) -> io::Result<String> {
    let mut text = String::new();
    crate::files::read(root, path)?.take(MAX_NOTE + 1).read_to_string(&mut text)?;
    if text.len() as u64 > MAX_NOTE { return Err(io::ErrorKind::InvalidData.into()); }
    Ok(text)
}

/// Every note file below `dir`, in name order, with what a stat says about it. Nothing is opened.
fn list_files(dir: &Path, out: &mut Vec<(PathBuf, fs::Metadata)>) -> io::Result<()> {
    let mut entries: Vec<_> = fs::read_dir(dir)?.filter_map(Result::ok).map(|e| (e.file_name(), e)).collect();
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    for (name, e) in entries {
        let name = name.to_string_lossy();
        // hidden files, and symlinks (they can loop back into the vault)
        if name.starts_with('.') || !crate::paths::component(&name) {
            continue;
        }
        let Ok(kind) = e.file_type() else { continue };
        if kind.is_symlink() {
            continue;
        }
        let path = e.path();
        if kind.is_dir() {
            // an unreadable folder must not take the whole vault down
            let _ = list_files(&path, out);
        } else if path.extension().is_some_and(|x| x.eq_ignore_ascii_case("md")) {
            if let Ok(info) = e.metadata() {
                out.push((path, info));
            }
        }
    }
    Ok(())
}

/// None for a file that is not valid UTF-8 or cannot be read.
fn read_file(root: &Path, path: PathBuf, info: &fs::Metadata) -> Option<Note> {
    let text = read_note(root, &path).ok()?;
    let (front, body) = split_front(&text);
    let folder = path
        .parent()
        .and_then(|p| p.strip_prefix(root).ok())
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let mtime = info.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    Some(Note {
        unread: false,
        folder,
        title: path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default(),
        created: info.created().unwrap_or(mtime),
        modified: mtime,
        disk_mtime: mtime,
        index: Default::default(),
        revision: Sha256::digest(&text).into(),
        seen: Some(Seen { stamp: stamp(info), since: Instant::now(), settled: false }),
        trashed: false,
        path,
        body,
        front,
    })
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<Note>) -> io::Result<()> {
    let mut files = Vec::new();
    list_files(dir, &mut files)?;
    out.extend(files.into_iter().filter_map(|(path, info)| read_file(root, path, &info)));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("notes-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        p
    }

    #[test]
    fn notebook_tree_operations() {
        let d = tempfile::tempdir().unwrap();
        let mut v = Vault::load(d.path()).unwrap();
        let i = v.create_titled("A/B", "Target").unwrap();
        let j = v.create_with_content("", "Link", "[[Target]]", None).unwrap();
        v.change_folder(None, Some("Empty")).unwrap();
        assert!(v.folders().unwrap().contains(&"Empty".into()));
        for bad in ["", "../Escape", ".trash", "Empty", "A/B/C"] {
            assert!(v.change_folder(Some("A"), Some(bad)).is_err());
            assert!(v.notes[i].path.is_file());
        }
        #[cfg(unix)] {
            let outside = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(outside.path(), v.root.join("Alias")).unwrap();
            assert!(v.change_folder(Some("A"), Some("Alias/X")).is_err());
            assert!(v.change_folder(None, Some("Alias/X")).is_err());
            assert!(!outside.path().join("X").exists());
        }
        v.change_folder(Some("A"), Some("Empty/Renamed")).unwrap();
        assert_eq!(v.notes[i].folder, "Empty/Renamed/B");
        assert_eq!(v.backlinks(i), vec![j]);
        assert!(v.rescan(None).is_empty());
        v.change_folder(Some("Empty"), None).unwrap();
        assert!(v.notes[i].trashed);
        let mut v = Vault::load(d.path()).unwrap();
        let k = v.notes.iter().position(|n| n.trashed).unwrap();
        v.restore(k).unwrap();
        assert!(v.root.join("Empty/Renamed/B/Target.md").exists());
        v.change_folder(None, Some("Unused")).unwrap();
        v.change_folder(Some("Unused"), None).unwrap();
        assert!(!v.root.join("Unused").exists());
    }

    #[test]
    fn unsafe_folders_and_failed_edits() {
        let d = tempfile::tempdir().unwrap();
        let mut v = Vault::load(d.path()).unwrap();
        for bad in ["../outside", "/absolute", ".trash", "x/../y", "C:\\path"] {
            assert!(v.create(bad).is_err());
        }
        let i = v.create("work").unwrap();
        assert!(v.set_tags(i, &["bad\nstatus: done".into()]).is_err());
        assert!(v.set_status(i, 5).is_err());
        assert!(v.restore(i).is_err());
        #[cfg(unix)] {
            fs::remove_dir_all(v.root.join("work")).unwrap();
            let out = tempfile::tempdir().unwrap();
            for name in ["work", ".trash"] {
                std::os::unix::fs::symlink(out.path(), v.root.join(name)).unwrap();
            }
            assert!(v.create("work/sub").is_err());
            assert!(v.trash(i).is_err());
            assert!(v.write_body(i, "lost".into()).is_err());
            assert!(v.notes[i].body.is_empty());
            assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
        }
    }

    /// Every way another program can change a file must be seen, although unchanged files are not read again.
    #[test]
    fn rescan_reads_only_changes_but_misses_none() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("A.md"), "one").unwrap();
        fs::write(d.path().join("B.md"), "two").unwrap();
        let mut v = Vault::load(d.path()).unwrap();
        let (a, b) = (v.find_title("A").unwrap(), v.find_title("B").unwrap());
        let (pa, pb) = (v.notes[a].path.clone(), v.notes[b].path.clone());
        assert!(v.rescan(None).is_empty());
        // same size, modification time put back afterwards (rsync -t, restored backups)
        let old = fs::metadata(&pa).unwrap().modified().unwrap();
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&pa, "uno").unwrap();
        fs::File::options().write(true).open(&pa).unwrap().set_modified(old).unwrap();
        #[cfg(unix)]
        assert_eq!(v.rescan(None), [a]);
        #[cfg(not(unix))]
        v.rescan(None);
        assert_eq!(v.notes[a].body, "uno");
        // a clock that went backwards: an older modification time is a change like any other
        fs::write(&pa, "eins").unwrap();
        fs::File::options().write(true).open(&pa).unwrap().set_modified(SystemTime::UNIX_EPOCH).unwrap();
        assert_eq!(v.rescan(None), [a]);
        // two writes in one timestamp tick look like one stamp: found when the stamp is settled
        let stale = |v: &mut Vault, i: usize| {
            let s = v.notes[i].seen.unwrap();
            v.notes[i].seen = Some(Seen { since: Instant::now() - TICK, settled: false, ..s });
        };
        v.notes[b].body = "what was read between the writes".into();
        v.verify = VERIFY;
        stale(&mut v, b);
        assert_eq!(v.rescan(None), [b]);
        assert_eq!(v.notes[b].body, "two");
        assert!(v.notes[b].seen.unwrap().settled);
        // and even a settled stamp is checked again in turn
        v.notes[b].body = "lied to".into();
        v.verify = 0;
        assert_eq!(v.rescan(None), [b]);
        // rename and delete
        fs::rename(&pb, d.path().join("C.md")).unwrap();
        fs::remove_file(&pa).unwrap();
        let changed = v.rescan(None);
        assert!(v.notes[a].trashed && v.notes[b].trashed && changed.len() == 3);
        assert_eq!(v.notes[v.find_title("C").unwrap()].body, "two");
    }

    #[test]
    fn quoted_tags_lose_their_quotes() {
        let tags = |front: &str| {
            let d = tempfile::tempdir().unwrap();
            fs::write(d.path().join("A.md"), format!("---\n{front}\n---\n\ntext")).unwrap();
            Vault::load(d.path()).unwrap().notes[0].tags()
        };
        assert_eq!(tags("tags:\n  - \"two words\"\n  - 'x'\n  - plain"), ["two words", "x", "plain"]);
        assert_eq!(tags("tags: [\"#a\", b, \"it's\"]"), ["a", "b", "\"it's\""]);
    }

    #[test]
    fn collisions_and_same_time_changes() {
        let d = tempfile::tempdir().unwrap();
        let mut v = Vault::load(d.path()).unwrap();
        let i = v.create_titled("", "Foo").unwrap();
        let p = v.root.join("foo.md");
        if !p.exists() {
            fs::write(&p,"other").unwrap();
            assert!(!v.rename(i,"foo").unwrap());
            assert_eq!(fs::read_to_string(p).unwrap(),"other");
        }
        fs::write(&v.notes[i].path,"changed").unwrap();
        v.notes[i].disk_mtime = fs::metadata(&v.notes[i].path).unwrap().modified().unwrap();
        assert!(v.rescan(None).contains(&i));
        assert_eq!(v.notes[i].body,"changed");
    }

    #[test]
    fn stale_save_and_fresh_backlinks() {
        let root = tmp("stale");
        let mut v = Vault::load(&root).unwrap();
        let a = v.create_titled("", "A").unwrap();
        let b = v.create_titled("", "B").unwrap();
        v.write_body(b, "[[A]] old".into()).unwrap();
        fs::write(root.join("B.md"), "[[A]] new").unwrap();
        v.rescan(Some(b));
        assert!(v.set_pinned(b,true).unwrap_err().to_string().contains("conflict"));
        v.rename(a,"C").unwrap();
        assert_eq!(fs::read_to_string(root.join("B.md")).unwrap(), "[[C]] new");
        fs::remove_file(root.join("B.md")).unwrap();
        assert!(v.rename(a,"D").is_err());
    }

    #[test]
    fn clearing_last_key_restores_plain_note() {
        let root = tmp("empty-front");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        let n = &mut v.notes[i];
        n.body = "Body".into();
        n.front_set("pinned", Some("true".into()));
        n.front_set("pinned", None);
        assert_eq!(n.serialize(), "Body");
        (n.front, n.body) = split_front("---\n---\n\nBody");
        assert_eq!(n.body, "Body");
        n.front_set("pinned", Some("true".into()));
        assert_eq!(n.serialize(), "---\npinned: true\n---\n\nBody");
    }

    #[test]
    fn add_tag_preserves_existing_tags() {
        let root = tmp("add-tag");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        for value in [" a, b", " [a, b]", " [\n  a,\n  b\n]", "\n  - a\n  - b", "\n- a\n- b"] {
            let n = &mut v.notes[i];
            (n.front, n.body) = split_front(&format!("---\ntags:{value}\nx: keep\n---\nBody"));
            let mut tags = n.tags();
            assert_eq!(tags, ["a", "b"]);
            tags.push("new".into());
            v.set_tags(i, &tags).unwrap();
            assert_eq!(v.notes[i].serialize(), "---\ntags: a, b, new\nx: keep\n---\nBody");
        }
    }

    #[test]
    fn add_tag_preserves_block_item_brackets() {
        let root = tmp("bracket-tags");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        v.notes[i].front = "---\ntags:\n- project[1]\n- [[ref]]\n---\n".into();
        let mut tags = v.notes[i].tags();
        tags.push("new".into());
        v.set_tags(i, &tags).unwrap();
        assert_eq!(v.notes[i].tags(), ["project[1]", "[[ref]]", "new"]);
    }

    #[test]
    fn flow_tags_with_opener_on_own_line() {
        let root = tmp("flow-own-line");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        let n = &mut v.notes[i];
        (n.front, n.body) = split_front("---\ntags:\n  [\n    a,\n    b]\n---\nBody");
        assert_eq!(n.tags(), ["a", "b"]);
    }

    #[test]
    fn clear_flow_tags_with_commented_closing_bracket() {
        let root = tmp("flow-comment");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        let n = &mut v.notes[i];
        (n.front, n.body) = split_front("---\ntags: [\n  a,\n  b\n] # end\nx: keep\n---\nBody");
        assert_eq!(n.tags(), ["a", "b"]);
        n.front_set("tags", None);
        assert_eq!(n.serialize(), "---\nx: keep\n---\nBody");
    }

    #[test]
    fn unpin_preserves_non_mapping_front() {
        let root = tmp("unpin");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        let n = &mut v.notes[i];
        for line in ["# keep", "prose"] {
            (n.front, n.body) = split_front(&format!("---\n{line}\npinned: true\n---\nBody"));
            n.front_set("pinned", None);
            assert_eq!(split_front(&n.serialize()), (format!("---\n{line}\n---\n"), "Body".into()));
        }
    }

    #[test]
    fn successive_generations_are_distinct_and_in_range() {
        let root = tmp("generations");
        let a = Vault::load(&root).unwrap().generation;
        let b = Vault::load(&root).unwrap().generation;
        assert_ne!(a, b);
        assert!([a, b].iter().all(|n| (1..(1 << 27)).contains(n)));
    }

    #[test]
    fn replace_or_clear_block_tags() {
        let root = tmp("block-tags");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        let n = &mut v.notes[i];
        for value in [Some("new".to_string()), None] {
            (n.front, n.body) = split_front("---\ntags:\n  - old\n  - other\nx:\n  - keep\n---\nBody");
            let tags = if value.is_some() { "tags: new\n" } else { "" };
            n.front_set("tags", value);
            assert_eq!(n.serialize(), format!("---\n{tags}x:\n  - keep\n---\nBody"));
        }
    }

    #[test]
    fn preserve_raw_metadata() {
        let root = tmp("raw");
        let mut v = Vault::load(&root).unwrap();
        let i = v.create("").unwrap();
        for text in ["---\nx: y\n----\n", "---\r\nx:\r\n - a\r\n# c\r\ny: |\r\n  foo\r\nplain\r\nstatus: active\r\n---\r\nbody"] {
            let n = &mut v.notes[i];
            (n.front,n.body) = split_front(text);
            assert_eq!(n.serialize(), text);
            if n.status() == 1 {
                n.set_status(3);
                assert_eq!(n.serialize(), text.replace("active","done"));
            } else { assert_eq!(n.body,text); }
        }
    }

    #[test]
    fn front_matter_roundtrip_and_status() {
        let root = tmp("front");
        fs::create_dir_all(root.join("A/B")).unwrap();
        fs::write(root.join("A/B/n.md"), "---\nstatus: active\ntags: x, y\npinned: true\n---\n\nBody\n").unwrap();
        let mut v = Vault::load(&root).unwrap();
        assert_eq!(v.notes.len(), 1);
        let n = &v.notes[0];
        assert_eq!((n.folder.as_str(), n.title.as_str(), n.status(), n.pinned()), ("A/B", "n", 1, true));
        assert_eq!(n.tags(), ["x", "y"]);
        assert_eq!(n.body, "Body\n");
        v.set_status(0, 3).unwrap();
        let text = fs::read_to_string(root.join("A/B/n.md")).unwrap();
        assert!(text.contains("status: done") && text.ends_with("Body\n"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn link_edges_resolve_titles() {
        let root = tmp("edges");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("A.md"), "[[b]] [[B|again]] [[A]] [[Nowhere]]\n```\n[[C]]\n```\n").unwrap();
        fs::write(root.join("B.md"), "[[A#part]] [[C]]\n").unwrap();
        fs::write(root.join("C.md"), "[[A]]\n").unwrap();
        let mut v = Vault::load(&root).unwrap();
        let id = |v: &Vault, t: &str| v.find_title(t).unwrap();
        let (a, b, c) = (id(&v, "A"), id(&v, "B"), id(&v, "C"));
        let mut edges = v.link_edges();
        edges.sort();
        let mut want = vec![(a, b), (b, a), (b, c), (c, a)];
        want.sort();
        assert_eq!(edges, want);
        v.trash(c).unwrap();
        assert!(v.link_edges().iter().all(|&(f, t)| f != c && t != c));
    }

    #[test]
    fn wikilinks_parse_and_rewrite() {
        let body = "See [[Alpha]] and [[beta|the b]], not [[Alpha#h]].\n```\n[[Hidden]]\n```\n";
        assert_eq!(wikilinks(body), ["Alpha", "beta"]);
        let out = rewrite_links(body, "alpha", "Gamma", |_| false).unwrap();
        assert!(out.contains("[[Gamma]]") && out.contains("[[Gamma#h]]") && out.contains("[[beta|the b]]"));
        assert_eq!(wikilinks("[[Ä]] [[ä]]"), ["Ä"]);
        assert_eq!(rewrite_links("[[Ä]]\n```\n[[Ä]]\n```", "ä", "B", |_| false).unwrap(), "[[B]]\n```\n[[Ä]]\n```");
        assert!(rewrite_links("nothing here", "x", "y", |_| false).is_none());
        let table = "```nib-table\n{\"table\":1}\n{\"a\":\"[[Alpha]]\"}\n```\n```\n[[Hidden]]\n```\n[[Tail]]\n";
        assert_eq!(wikilinks(table), ["Alpha", "Tail"]);
        let out = rewrite_links(table, "alpha", "Gamma", |_| false).unwrap();
        assert!(out.contains("{\"a\":\"[[Gamma]]\"}") && out.contains("[[Hidden]]"));
    }

    #[test]
    fn restart_restores_duplicate_titles() {
        let root = tmp("restart");
        let mut v = Vault::load(&root).unwrap();
        for folder in ["Work/A", "Home", "Work/A"] {
            let i = v.create_with_content(folder, "Plan", folder, None).unwrap();
            v.trash(i).unwrap();
        }
        let mut v = Vault::load(&root).unwrap();
        assert_eq!(v.notes.len(), 3);
        for i in 0..3 {
            assert_eq!(v.notes[i].title,"Plan");
            assert_eq!(v.notes[i].folder,v.notes[i].body);
            v.restore(i).unwrap();
        }
        for file in ["Work/A/Plan.md","Home/Plan.md","Work/A/Plan (restored 2).md"] {
            assert!(root.join(file).exists());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn block_and_section_links_follow_a_rename() {
        let body = "![[Alpha#Part|a]] [[alpha^b1]] [[ Alpha ^b-2 |x]] [[x^2]]";
        assert_eq!(rewrite_links(body, "alpha", "Beta", |_| false).unwrap(), "![[Beta#Part|a]] [[Beta^b1]] [[Beta ^b-2 |x]] [[x^2]]");
        // a note really called "x^2" keeps its links when "x" is renamed
        assert!(rewrite_links("[[x^2]]", "x", "y", |t| t == "x^2").is_none());
        assert_eq!(block_base("Note^abc"), Some("Note"));
        assert_eq!(block_base("^abc"), None);
        assert_eq!(block_base("a^b c"), None);
    }

    #[test]
    fn rename_rewrites_backlinks_and_trash_restores() {
        let root = tmp("links");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("A.md"), "link to [[B]]\n").unwrap();
        fs::write(root.join("B.md"), "target\n").unwrap();
        let mut v = Vault::load(&root).unwrap();
        let (a, b) = (v.find_title("A").unwrap(), v.find_title("B").unwrap());
        assert_eq!(v.backlinks(b), [a]);
        assert!(v.rename(b, "C").unwrap());
        assert_eq!(fs::read_to_string(root.join("A.md")).unwrap(), "link to [[C]]\n");
        v.trash(b).unwrap();
        assert!(!root.join("C.md").exists() && root.join(".trash/C.md").exists());
        assert!(v.find_title("C").is_none());
        v.restore(b).unwrap();
        assert!(root.join("C.md").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rescan_sees_external_changes_but_protects_dirty() {
        let root = tmp("rescan");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("A.md"), "one\n").unwrap();
        let mut v = Vault::load(&root).unwrap();
        assert!(v.rescan(None).is_empty());
        std::thread::sleep(std::time::Duration::from_millis(1100));
        fs::write(root.join("A.md"), "two\n").unwrap();
        fs::write(root.join("New.md"), "fresh\n").unwrap();
        assert_eq!(v.rescan(Some(0)).len(), 1, "dirty note untouched, new note found");
        assert_eq!(v.notes[0].body, "one\n");
        assert_eq!(v.rescan(None).len(), 1);
        assert_eq!(v.notes[0].body, "two\n");
        fs::remove_file(root.join("New.md")).unwrap();
        assert_eq!(v.rescan(None).len(), 1);
        assert!(v.find_title("New").is_none());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn move_between_notebooks() {
        let root = tmp("move");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("A.md"), "x\n").unwrap();
        let mut v = Vault::load(&root).unwrap();
        v.move_to(0, "Work/Docs").unwrap();
        assert!(root.join("Work/Docs/A.md").exists() && !root.join("A.md").exists());
        assert_eq!(v.notes[0].folder, "Work/Docs");
        assert!(v.move_to(0, "../evil").is_err());
        v.move_to(0, "").unwrap();
        assert!(root.join("A.md").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn create_rename_and_unique_names() {
        let root = tmp("create");
        let mut v = Vault::load(&root).unwrap();
        let a = v.create("").unwrap();
        let b = v.create("").unwrap();
        assert_eq!((v.notes[a].title.as_str(), v.notes[b].title.as_str()), ("Untitled", "Untitled 2"));
        assert!(!v.rename(b, "Untitled").unwrap(), "name taken");
        assert!(v.rename(b, "Plan: v1/2").unwrap());
        assert_eq!(v.notes[b].title, "Plan- v1-2");
        assert!(root.join("Plan- v1-2.md").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn titles_are_made_safe() {
        assert_eq!(clean_title("  a/b:c  "), "a-b-c");
        assert_eq!(clean_title("..hidden"), "hidden");
        assert_eq!(clean_title("..."), "");
        assert_eq!(clean_title(&"📒".repeat(120)), "📒".repeat(56));
        assert_eq!(clean_title("what?*"), "what--");
        assert_eq!(clean_title(&"x".repeat(300)).chars().count(), 120);
    }

    #[test]
    fn rename_case_only_and_restore_keeps_title_in_step() {
        let dir = std::env::temp_dir().join(format!("notes-t-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut v = Vault::load(&dir).unwrap();
        let a = v.create_titled("", "Alpha").unwrap();
        assert!(v.rename(a, "alpha").unwrap());
        assert_eq!(v.notes[a].title, "alpha");
        assert!(v.find_title("ALPHA").is_some());
        v.trash(a).unwrap();
        let b = v.create_titled("", "alpha").unwrap();
        v.restore(a).unwrap();
        assert_ne!(v.notes[a].title, v.notes[b].title);
        assert_eq!(v.notes[a].path.file_stem().unwrap().to_str().unwrap(), v.notes[a].title);
        assert!(fs::read_dir(&dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".tmp")));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn bad_files_do_not_break_loading() {
        let dir = std::env::temp_dir().join(format!("notes-b-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("good.md"), "# hi").unwrap();
        fs::write(dir.join("bad.md"), [0xff, 0xfe, 0xfd]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&dir, dir.join("sub").join("loop")).unwrap();
        let v = Vault::load(&dir).unwrap();
        assert_eq!(v.notes.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
