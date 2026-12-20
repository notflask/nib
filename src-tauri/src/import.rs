use crate::{err, files, images, vault::clean_title, with, App};
use base64::Engine;
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{self, Read, Result},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use tauri::State;

const FILE: u64 = 25 << 20;
const TOTAL: u64 = 128 << 20;
const COUNT: usize = 4096;
fn require(ok: bool) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(io::ErrorKind::InvalidData.into())
    }
}
fn ext(p: &Path) -> String {
    p.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
}
fn valid(p: &Path) -> Result<()> {
    let s = p.to_str().unwrap_or("");
    #[cfg(windows)]
    let s = s.replace('\\', "/");
    require(
        s.len() <= 1024
            && s.split('/').count() <= 32
            && s.split('/').all(|c| {
                crate::paths::component(c) && !c.is_empty()
                    && !c.starts_with('.')
                    && !c.contains([':', '\\', '\0'])
                    && !c.ends_with('.')
                    && c.trim() == c
            }),
    )
}
#[derive(Default)]
struct Sources {
    entries: usize,
    size: u64,
    data: BTreeMap<PathBuf, Vec<u8>>,
}
impl Sources {
    fn count(&mut self) -> Result<()> {
        self.entries += 1;
        require(self.entries <= COUNT)
    }
    fn add(&mut self, p: PathBuf, r: impl Read, limit: u64) -> Result<()> {
        valid(&p)?;
        let mut b = vec![];
        let n = r.take(limit + 1).read_to_end(&mut b)? as u64;
        self.size += n;
        require(n <= limit && self.size <= TOTAL && self.data.insert(p, b).is_none())
    }
    // A standalone note may carry images below its own directory. Never
    // resolve parent references, absolute URLs or symlinks on the host.
    fn referenced_images(&mut self, root: &Path, rel: &Path) -> Result<()> {
        let kind = ext(rel);
        if !matches!(kind.as_str(), "md" | "markdown" | "html" | "htm") {
            return Ok(());
        }
        let source = std::str::from_utf8(&self.data[rel]).map_err(io::Error::other)?;
        let converted;
        let body = if matches!(kind.as_str(), "html" | "htm") {
            converted = html(source, &HashMap::new())?;
            &converted
        } else {
            source
        };
        static IMAGE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"!\[[^\]\n]*\]\(([^)\n]+)\)").unwrap());
        let mut paths = HashSet::new();
        for caps in IMAGE.captures_iter(body) {
            let raw = caps[1].trim_matches(['<', '>']).trim_start_matches("./");
            let path = PathBuf::from(
                percent_encoding::percent_decode_str(raw)
                    .decode_utf8_lossy()
                    .as_ref(),
            );
            if valid(&path).is_ok()
                && matches!(
                    ext(&path).as_str(),
                    "png" | "jpeg" | "jpg" | "webp" | "gif" | "svg"
                )
            {
                paths.insert(path);
                require(paths.len() <= COUNT)?;
            }
        }
        for path in paths {
            if self.data.contains_key(&path) {
                continue;
            }
            self.count()?;
            if let Ok(file) = files::read(root, &root.join(&path)) {
                self.add(path.clone(), file, FILE)?;
                if images::name(&self.data[&path]).is_none() {
                    self.data.remove(&path);
                }
            }
        }
        Ok(())
    }
    fn visit(&mut self, root: &Path, p: &Path, selected: bool) -> Result<()> {
        self.count()?;
        let rel = p.strip_prefix(root).map_err(io::Error::other)?;
        valid(rel)?;
        require(!crate::paths::linked(p))?;
        let m = p.symlink_metadata()?;
        if m.is_dir() {
            for child in fs::read_dir(p)? {
                let child = child?;
                if !child.file_name().to_string_lossy().starts_with('.') {
                    self.visit(root, &child.path(), false)?
                } else {
                    self.count()?
                }
            }
            return Ok(());
        }
        require(m.is_file() && m.len() <= TOTAL)?;
        let f = files::read(root, p)?;
        if selected && ext(p) == "zip" {
            let mut zip = zip::ZipArchive::new(f)?;
            require(zip.len() <= COUNT)?;
            for i in 0..zip.len() {
                self.count()?;
                let entry = zip.by_index(i)?;
                let name = entry.name().trim_end_matches('/');
                require(
                    !name.starts_with('/')
                        && !name.contains('\\')
                        && !name.split('/').any(|x| x == "..")
                        && !entry.is_symlink(),
                )?;
                if entry.is_dir()
                    || name.starts_with("__MACOSX/")
                    || name.split('/').any(|x| x.starts_with('.'))
                {
                    continue;
                }
                let path = PathBuf::from(name);
                let limit = FILE.min(entry.compressed_size().saturating_mul(200));
                require(entry.size() <= limit)?;
                self.add(path, entry, limit)?;
            }
        } else {
            self.add(rel.to_owned(), f, FILE)?;
            if selected {
                self.referenced_images(root, rel)?
            }
        }
        Ok(())
    }
}

fn url(s: &str) -> String {
    let s = s.trim();
    if s.contains(':')
        && !["https://", "http://", "mailto:"]
            .iter()
            .any(|x| s.starts_with(x))
    {
        return String::new();
    }
    s.replace(' ', "%20")
        .replace('(', "%28")
        .replace(')', "%29")
}
fn html(input: &str, media: &HashMap<String, String>) -> Result<String> {
    fn walk(
        n: ego_tree::NodeRef<scraper::Node>,
        out: &mut String,
        depth: usize,
        media: &HashMap<String, String>,
        pre: bool,
    ) -> Result<()> {
        require(depth < 96 && out.len() <= FILE as usize)?;
        if let Some(t) = n.value().as_text() {
            if pre {
                out.push_str(t)
            } else {
                out.push_str(&t.replace('<', "&lt;"))
            }
            return Ok(());
        }
        let el = n.value().as_element();
        let tag = el.map_or("", |e| e.name());
        let attr = |k| el.and_then(|e| e.attr(k)).unwrap_or("");
        let mut end = String::new();
        match tag {
            "script" | "style" | "head" | "iframe" | "object" | "template" => return Ok(()),
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                out.push_str(&format!(
                    "\n\n{} ",
                    "#".repeat((tag.as_bytes()[1] - b'0') as usize)
                ));
                end = "\n\n".into()
            }
            "div" | "p" | "ul" | "ol" | "table" => {
                out.push('\n');
                end = "\n".into()
            }
            "br" => out.push('\n'),
            "li" => out.push_str(
                if n.parent()
                    .and_then(|p| p.value().as_element())
                    .is_some_and(|e| e.name() == "ol")
                {
                    "\n1. "
                } else {
                    "\n- "
                },
            ),
            "strong" | "b" => end = "**".into(),
            "i" | "em" => end = "*".into(),
            "pre" => {
                out.push_str("\n```\n");
                end = "\n```\n".into()
            }
            "code" if !pre => end = "`".into(),
            "a" => {
                out.push('[');
                end = format!("]({})", url(attr("href")))
            }
            "img" => out.push_str(&format!(
                "![{}]({})",
                attr("alt").replace(']', ""),
                url(attr("src"))
            )),
            "en-media" => {
                if let Some(link) = media.get(attr("hash")) {
                    out.push_str(link)
                }
            }
            "tr" => {
                out.push('|');
                end = "\n".into();
                if !n.prev_siblings().any(|s| s.value().is_element())
                    && !n.parent().is_some_and(|p| {
                        p.prev_siblings()
                            .any(|s| s.value().as_element().is_some_and(|e| e.name() == "thead"))
                    })
                {
                    end.push('|');
                    end.push_str(
                        &" --- |".repeat(n.children().filter(|c| c.value().is_element()).count()),
                    );
                    end.push('\n')
                }
            }
            "th" | "td" => {
                out.push(' ');
                end = " |".into()
            }
            _ => {}
        }
        if matches!(end.as_str(), "*" | "**" | "`") {
            out.push_str(&end)
        }
        for c in n.children() {
            walk(c, out, depth + 1, media, pre || tag == "pre")?
        }
        out.push_str(&end);
        Ok(())
    }
    require(input.bytes().filter(|b| *b == b'<').take(250001).count() <= 250000)?;
    let doc = scraper::Html::parse_fragment(input);
    let mut out = String::new();
    walk(doc.tree.root(), &mut out, 0, media, false)?;
    Ok(out.trim().to_owned())
}
#[derive(Default)]
struct Plan {
    root: PathBuf,
    assets: BTreeMap<String, Vec<u8>>,
    notes: Vec<Draft>,
    taken: HashSet<String>,
    conflicts: Vec<String>,
    links: HashMap<PathBuf, PathBuf>,
    bytes: u64,
}
struct Draft {
    path: PathBuf,
    body: String,
    source: Option<PathBuf>,
    previous: Option<[u8; 32]>,
    times: Option<fs::FileTimes>,
}
fn timestamp(value: &str) -> Option<std::time::SystemTime> {
    let fmt = time::macros::format_description!("[year][month][day]T[hour][minute][second]Z");
    Some(
        time::PrimitiveDateTime::parse(value, fmt)
            .ok()?
            .assume_utc()
            .into(),
    )
}
fn strip(s: &str) -> String {
    static ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i) [a-f0-9]{32}$").unwrap());
    ID.replace(s, "").into_owned()
}
fn metadata(tags: Vec<&str>, dates: String, body: String) -> String {
    if tags.is_empty() && dates.is_empty() {
        return body;
    }
    let tags = tags
        .into_iter()
        .map(|t| {
            t.trim()
                .trim_start_matches('#')
                .replace([',', '\r', '\n'], " ")
        })
        .collect::<Vec<_>>()
        .join(", ");
    format!("---\n{dates}tags: {tags}\n---\n{body}")
}
impl Plan {
    fn asset(&mut self, b: Vec<u8>) -> Result<String> {
        require(self.assets.len() < COUNT)?;
        let n = images::name(&b).unwrap_or_else(|| format!("{}.bin", hex(&b)));
        self.assets.entry(n.clone()).or_insert(b);
        Ok(format!(".attachments/{n}"))
    }
    fn reserve(
        &mut self,
        dir: &Path,
        title: &str,
        body: String,
        source: Option<PathBuf>,
        book: Option<&str>,
    ) -> Result<()> {
        require(self.notes.len() < COUNT)?;
        let mut title = clean_title(title);
        if title.is_empty() {
            title = "Untitled".into()
        }
        let mut path = dir.join(format!("{title}.md"));
        let mut i = 1;
        let mut previous = None;
        let mut body = body;
        loop {
            valid(&path)?;
            let key = path.to_string_lossy().to_lowercase();
            let full = self.root.join(&path);
            if !self.taken.contains(&key) {
                if !full.try_exists()? {
                    self.taken.insert(key);
                    break;
                }
                if let Some(marker) = book {
                    let mut old = String::new();
                    files::read(&self.root, &full)?
                        .take(FILE + 1)
                        .read_to_string(&mut old)?;
                    require(old.len() <= FILE as usize)?;
                    if old.starts_with(marker) {
                        let known: HashSet<_> = old.lines().collect();
                        let new = body
                            .lines()
                            .filter(|l| !l.is_empty() && !known.contains(l))
                            .collect::<Vec<_>>()
                            .join("\n\n");
                        if new.is_empty() {
                            return Ok(());
                        }
                        previous = Some(Sha256::digest(old.as_bytes()).into());
                        body = format!("{old}\n\n{new}");
                        self.taken.insert(key);
                        break;
                    }
                }
            }
            i += 1;
            path = dir.join(format!("{title} {i}.md"));
        }
        if i > 1 && previous.is_none() {
            self.conflicts.push(format!("{title} → {}", path.display()))
        }
        if let Some(src) = &source {
            self.links.insert(src.clone(), path.clone());
        }
        if let Some(marker) = book.filter(|_| previous.is_none()) {
            body = format!("{marker}\n\n{body}")
        }
        self.bytes += body.len() as u64;
        require(self.bytes <= TOTAL && body.len() <= FILE as usize)?;
        self.notes.push(Draft {
            path,
            body,
            source,
            previous,
            times: None,
        });
        Ok(())
    }
    fn kindle(&mut self, dir: &Path, s: &str) -> Result<()> {
        let mut books: BTreeMap<&str, Vec<String>> = BTreeMap::new();
        let mut seen = HashSet::new();
        for block in s.split("==========") {
            let mut lines = block.trim().trim_start_matches('\u{feff}').lines();
            let (Some(title), Some(info)) = (lines.next(), lines.next()) else {
                continue;
            };
            if info.to_lowercase().contains("bookmark") {
                continue;
            }
            let quote = lines.collect::<Vec<_>>().join(" ");
            let quote = quote.trim();
            if !quote.is_empty() && seen.insert((title, quote.to_owned())) {
                books.entry(title).or_default().push(format!("> {quote}"))
            }
        }
        for (title, quotes) in books {
            self.reserve(
                dir,
                title,
                quotes.join("\n\n"),
                None,
                Some(&format!("<!-- kindle:{} -->", hex(title.as_bytes()))),
            )?
        }
        Ok(())
    }
    fn enex(&mut self, dir: &Path, s: &str) -> Result<()> {
        let start = s.find("<en-export").ok_or(io::ErrorKind::InvalidData)?;
        let xml = roxmltree::Document::parse_with_options(
            &s[start..],
            roxmltree::ParsingOptions {
                nodes_limit: 250000,
                ..Default::default()
            },
        )
        .map_err(io::Error::other)?;
        for note in xml
            .root_element()
            .children()
            .filter(|n| n.has_tag_name("note"))
        {
            let field = |key: &str| {
                note.children()
                    .find(|c| c.has_tag_name(key))
                    .and_then(|c| c.text())
                    .unwrap_or("")
            };
            let mut media = HashMap::new();

            for r in note.children().filter(|c| c.has_tag_name("resource")) {
                let data = r
                    .children()
                    .find(|c| c.has_tag_name("data"))
                    .and_then(|c| c.text())
                    .unwrap_or("");
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(data.split_whitespace().collect::<String>())
                    .map_err(io::Error::other)?;
                let hash = format!("{:x}", md5::compute(&bytes));
                let path = self.asset(bytes)?;
                let link = format!(
                    "{}[resource]({}{path})",
                    if path.ends_with(".bin") { "" } else { "!" },
                    "../".repeat(dir.components().count())
                );

                media.insert(hash, link);
            }
            let mut body = html(field("content"), &media)?;
            for (hash, link) in media {
                if !field("content").contains(&hash) {
                    body.push_str(&format!("\n\n{link}"))
                }
            }
            let tags = note
                .children()
                .filter(|c| c.has_tag_name("tag"))
                .filter_map(|c| c.text())
                .collect();
            let mut dates = String::new();
            for key in ["created", "updated"] {
                if !field(key).is_empty() {
                    dates.push_str(&format!("{key}: {}\n", serde_json::json!(field(key))))
                }
            }
            self.reserve(dir, field("title"), metadata(tags, dates, body), None, None)?;
            let mut times = fs::FileTimes::new();
            if let Some(t) = timestamp(field("updated")) {
                times = times.set_modified(t)
            }
            #[cfg(target_os = "macos")]
            if let Some(t) = timestamp(field("created")) {
                use std::os::macos::fs::FileTimesExt;
                times = times.set_created(t)
            }
            self.notes.last_mut().unwrap().times = Some(times);
        }
        Ok(())
    }
    fn prepare(root: PathBuf, folder: &str, sources: Sources) -> Result<Self> {
        if !folder.is_empty() {
            valid(Path::new(folder))?
        }
        let mut plan = Self {
            root,
            ..Default::default()
        };
        static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|\s)#([\w/-]+)").unwrap());
        for (p, b) in sources.data {
            let mut dir = PathBuf::from(folder);
            let mut title = strip(&p.file_stem().unwrap().to_string_lossy());
            for part in p.parent().unwrap().iter() {
                let part = part.to_string_lossy();
                if let Some(bundle) = part.strip_suffix(".textbundle") {
                    title = bundle.into()
                } else {
                    dir.push(strip(&part))
                }
            }
            let kind = ext(&p);
            if !matches!(
                kind.as_str(),
                "md" | "markdown" | "html" | "htm" | "txt" | "enex"
            ) {
                if images::name(&b).is_some() {
                    let target = plan.asset(b)?;
                    plan.links.insert(p, target.into());
                }
                continue;
            }
            let s = String::from_utf8(b).map_err(io::Error::other)?;
            let body = match kind.as_str() {
                "enex" => {
                    plan.enex(&dir, &s)?;
                    continue;
                }
                "txt"
                    if p.file_name()
                        .unwrap()
                        .eq_ignore_ascii_case("My Clippings.txt") =>
                {
                    plan.kindle(&dir, &s)?;
                    continue;
                }
                "html" | "htm" => html(&s, &HashMap::new())?,
                "md" | "markdown" if !s.starts_with("---") => {
                    let mut seen = HashSet::new();
                    let tags = TAG
                        .captures_iter(&s)
                        .map(|c| c.get(1).unwrap().as_str())
                        .filter(|t| seen.insert(*t))
                        .collect();
                    metadata(tags, String::new(), s.clone())
                }
                _ => s,
            };
            plan.reserve(&dir, &title, body, Some(p), None)?;
        }
        plan.relink()?;
        Ok(plan)
    }
    fn relink(&mut self) -> Result<()> {
        let link = Regex::new(r"\]\(([^)\n]+)\)").unwrap();
        let mut total = 0;
        for note in &mut self.notes {
            let Some(src) = &note.source else { continue };
            let dir = note.path.parent().unwrap();
            let mut out = String::new();
            let mut last = 0;
            'links: for c in link.captures_iter(&note.body) {
                let m = c.get(1).unwrap();
                let (raw, anchor) = m.as_str().split_at(m.as_str().find('#').unwrap_or(m.len()));
                let decoded = percent_encoding::percent_decode_str(raw.trim_matches(['<', '>']))
                    .decode_utf8_lossy();
                if decoded.starts_with('/') || decoded.contains(':') {
                    continue;
                }
                let mut key = src.parent().unwrap().to_owned();
                for part in decoded.split('/') {
                    match part {
                        ".." => {
                            if !key.pop() {
                                continue 'links;
                            }
                        }
                        "." => {}
                        _ => key.push(part),
                    }
                }
                if let Some(target) = self.links.get(&key) {
                    let shared = dir
                        .iter()
                        .zip(target.iter())
                        .take_while(|(a, b)| a == b)
                        .count();
                    let rest: PathBuf = target.iter().skip(shared).collect();
                    out.push_str(&note.body[last..m.start()]);
                    out.push_str(&"../".repeat(dir.iter().count() - shared));
                    out.push_str(&url(&rest
                        .to_string_lossy()
                        .replace('\\', "/").replace('%', "%25")
                        .replace('#', "%23")));
                    out.push_str(anchor);
                    last = m.end();
                    require(out.len() <= FILE as usize)?;
                }
            }
            out.push_str(&note.body[last..]);
            total += out.len() as u64;
            require(total <= TOTAL && out.len() <= FILE as usize)?;
            note.body = out;
        }
        Ok(())
    }
    fn write(self) -> Result<()> {
        for (name, b) in self.assets {
            if name.ends_with(".bin") {
                let p = self.root.join(".attachments").join(name);
                if p.try_exists()? {
                    let mut old = vec![];
                    files::read(&self.root, &p)?
                        .take(FILE + 1)
                        .read_to_end(&mut old)?;
                    require(old == b)?
                } else {
                    files::write(&self.root, &p, &b, true)?
                }
            } else {
                images::save(&self.root, &b)?;
            }
        }
        for note in self.notes {
            let p = self.root.join(note.path);
            files::write_checked(
                &self.root,
                &p,
                note.body.as_bytes(),
                note.previous.is_none(),
                || {
                    if let Some(hash) = note.previous {
                        let mut h = Vec::new();
                        io::copy(&mut files::read(&self.root, &p)?.take(FILE + 1), &mut h)?;
                        require(hash == <[u8; 32]>::from(Sha256::digest(h)))?
                    }
                    Ok(())
                },
            )?;
            if let Some(times) = note.times {
                files::read(&self.root, &p)?.set_times(times)?
            }
        }
        Ok(())
    }
}
static PENDING: Mutex<Option<(u64, Plan)>> = Mutex::new(None);
#[tauri::command]
pub async fn preview_import(
    app: State<'_, App>,
    folder: String,
    directory: bool,
) -> std::result::Result<Option<serde_json::Value>, String> {
    let root = with(&app, |v| Ok(v.root.clone()))?;
    let dialog = rfd::AsyncFileDialog::new();
    let paths = if directory {
        dialog.pick_folder().await.map(|p| vec![p])
    } else {
        dialog
            .add_filter(
                "Import",
                &[
                    "md",
                    "markdown",
                    "html",
                    "htm",
                    "txt",
                    "enex",
                    "zip",
                    "textbundle",
                ],
            )
            .pick_files()
            .await
    };
    let Some(paths) = paths else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || build_preview(paths, folder, root))
        .await
        .map_err(err)?
        .map_err(err)
}
fn build_preview(
    paths: Vec<rfd::FileHandle>,
    folder: String,
    root: PathBuf,
) -> Result<Option<serde_json::Value>> {
    let mut src = Sources::default();
    for handle in paths {
        let p = handle.path();
        if p.is_dir() && ext(p) != "textbundle" {
            require(!crate::paths::linked(p))?;
            for child in fs::read_dir(p)? {
                let child = child?;
                if child.file_name().to_string_lossy().starts_with('.') {
                    src.count()?
                } else {
                    src.visit(p, &child.path(), false)?
                }
            }
        } else {
            src.visit(p.parent().ok_or(io::ErrorKind::InvalidInput)?, p, true)?
        }
    }
    let plan = Plan::prepare(root, &folder, src)?;
    let id = getrandom::u64().map_err(|_| io::ErrorKind::Other)?;
    let summary = serde_json::json!({
        "id": id.to_string(),
        "notes": plan.notes.len(),
        "updates": plan.notes.iter().filter(|n|n.previous.is_some()).count(),
        "assets": plan.assets.len(),
        "conflicts": plan.conflicts
    });
    *PENDING.lock().unwrap() = Some((id, plan));
    Ok(Some(summary))
}
#[tauri::command]
pub async fn finish_import(
    app: State<'_, App>,
    id: String,
    commit: bool,
) -> std::result::Result<(), String> {
    let mut pending = PENDING.lock().map_err(err)?;
    require(
        pending
            .as_ref()
            .is_some_and(|(token, _)| id == token.to_string()),
    )
    .map_err(err)?;
    let (_, plan) = pending.take().ok_or_else(|| err(io::ErrorKind::NotFound))?;
    drop(pending);
    with(&app, |v| {
        require(v.root == plan.root).map_err(err)?;
        if commit {
            plan.write().map_err(err)?
        }
        Ok(())
    })
}
fn hex(b: &[u8]) -> String {
    use std::fmt::Write;
    let mut s = String::new();
    for byte in Sha256::digest(b) {
        write!(s, "{byte:02x}").unwrap()
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    const PNG: &[u8] = include_bytes!("../tests/fixtures/pic.png");
    fn prepare(root: &Path, entries: &[(&str, &[u8])]) -> Plan {
        let mut s = Sources::default();
        for (name, data) in entries {
            s.add(name.into(), *data, FILE).unwrap()
        }
        Plan::prepare(root.into(), "Work", s).unwrap()
    }
    #[test]
    fn formats() {
        let tmp = tempfile::tempdir().unwrap();
        let p = prepare(
            tmp.path(),
            &[
                (
                    "sample.html",
                    include_bytes!("../tests/fixtures/sample.html"),
                ),
                (
                    "sample.enex",
                    include_bytes!("../tests/fixtures/sample.enex"),
                ),
                ("pic.png", PNG),
                (
                    "Bear.textbundle/text.md",
                    b"# Heading\n#tag ![](assets/p.png)",
                ),
                ("Bear.textbundle/assets/p.png", PNG),
                ("Apple/Plain.txt", b"Hello"),
            ],
        );
        assert_eq!(p.assets.len(), 1);
        assert_eq!(p.notes.len(), 4);
        assert!(!tmp.path().join("Work").exists());
        p.write().unwrap();
        let read = |name: &str| fs::read_to_string(tmp.path().join("Work").join(name)).unwrap();
        let web = read("sample.md");
        for text in [
            "## Heading",
            "**Bold**",
            "*Italic*",
            "[Link](https://example.org)",
            "1. one",
            "```\na < b",
            "![image](../.attachments/",
            "| --- | --- |",
        ] {
            assert!(web.contains(text), "{web}")
        }
        assert!(!web.contains("secret"));
        let vault = crate::vault::Vault::load(tmp.path()).unwrap();
        let trip = vault.notes.iter().find(|n| n.title == "Trip").unwrap();
        assert_eq!(trip.tags(), ["travel"]);
        assert_eq!(trip.modified, timestamp("20200102T010000Z").unwrap());
        let en = read("Trip.md");
        for text in [
            "travel",
            "**Paris**",
            "20200101T010000Z",
            "20200102T010000Z",
            "![resource](../.attachments/",
        ] {
            assert!(en.contains(text), "{en}")
        }
        assert!(read("Bear.md").contains("tags: tag"));
        assert!(read("Bear.md").contains("../.attachments/"));
        assert_eq!(read("Apple/Plain.md"), "Hello");
    }
    #[test]
    fn kindle_repeat_and_race() {
        let tmp = tempfile::tempdir().unwrap();
        let run = |s: &str| prepare(tmp.path(), &[("My Clippings.txt", s.as_bytes())]);
        let s = include_str!("../tests/fixtures/My Clippings.txt");
        run(s).write().unwrap();
        assert!(run(s).notes.is_empty());
        let more = format!("{s}A Book (Author)\n- Your Highlight\n\nSecond.\n==========");
        run(&more).write().unwrap();
        let path = tmp.path().join("Work/A Book (Author).md");
        let body = fs::read_to_string(&path).unwrap();
        assert_eq!(body.matches("Read this.").count(), 1);
        assert!(body.contains("Second."));
        let stale = run(&more.replace("Second.", "Third."));
        fs::write(&path, "edited").unwrap();
        assert!(stale.write().is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "edited");
    }
    #[test]
    fn notion_links_and_conflicts() {
        let tmp = tempfile::tempdir().unwrap();
        prepare(tmp.path(), &[("Sub/Page.md", b"keep")])
            .write()
            .unwrap();
        let p=prepare(tmp.path(),&[
 ("Sub 1234567890abcdef1234567890abcdef/Page 1234567890abcdef1234567890abcdef.md",b"new"),
 ("Index.md",b"[page](Sub%201234567890abcdef1234567890abcdef/Page%201234567890abcdef1234567890abcdef.md#top)")]);
        assert_eq!(p.conflicts.len(), 1);
        p.write().unwrap();
        assert_eq!(
            fs::read_to_string(tmp.path().join("Work/Index.md")).unwrap(),
            "[page](Sub/Page%202.md#top)"
        );
        assert_eq!(
            fs::read_to_string(tmp.path().join("Work/Sub/Page.md")).unwrap(),
            "keep"
        );
    }
    #[test]
    fn standalone_html() {
        let mut src = Sources::default();
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
        src.visit(&root, &root.join("sample.html"), true).unwrap();
        assert_eq!(src.data.len(), 2);
    }
    #[cfg(unix)]
    #[test]
    fn symlinks_and_late_conflicts() {
        let tmp = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let target = tmp.path().join("Work");
        let plan = prepare(tmp.path(), &[("New.md", b"incoming")]);
        std::os::unix::fs::symlink(other.path(), &target).unwrap();
        assert!(Sources::default()
            .visit(tmp.path(), &target, false)
            .is_err());
        assert!(plan.write().is_err());
        assert!(!other.path().join("New.md").exists());
        let plan = prepare(other.path(), &[("New.md", b"incoming")]);
        fs::create_dir(other.path().join("Work")).unwrap();
        let file = other.path().join("Work/New.md");
        fs::write(&file, b"local").unwrap();
        assert!(plan.write().is_err());
        assert_eq!(fs::read(file).unwrap(), b"local");
    }
    #[test]
    fn archive_limits() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("archive.zip");
        for (name, bytes, ok) in [
            ("../bad.md", vec![1], false),
            ("/abs.md", vec![1], false),
            ("bomb.md", vec![0; 100000], false),
            ("Folder/Good.md", vec![65], true),
        ] {
            let mut z = zip::ZipWriter::new(fs::File::create(&path).unwrap());
            z.start_file(
                name,
                zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated),
            )
            .unwrap();
            z.write_all(&bytes).unwrap();
            z.finish().unwrap();
            assert_eq!(
                Sources::default().visit(tmp.path(), &path, true).is_ok(),
                ok,
                "{name}"
            );
        }
        assert!(Sources::default().add("x".into(), &b"xx"[..], 1).is_err());
        assert!(Sources {
            entries: COUNT,
            ..Default::default()
        }
        .count()
        .is_err());
    }
}
