//! Annotations (docs/annotations.md): one JSON record per annotation in `<vault>/.nib/annotations/`, never in the
//! note's text. The merge here and in web/js/ext/annot-core.js must give the same result
//! (scripts/fixtures/annot-merge.json is checked against both).
use std::{
    io::Read,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde_json::{json, Map, Value as V};
use tauri::{State, Window};

use crate::{err, App, Note};

type Res<T> = Result<T, String>;

pub(crate) const DIR: &str = ".nib/annotations";
const MAX_RECORD: u64 = 512 * 1024;
const MAX_TEXT: usize = 10_000;
const MAX_QUOTE: usize = 5_000;
const CONTEXT: usize = 32;
const COLORS: [&str; 5] = ["blue", "green", "amber", "violet", "rose"];
const GROUPS: [(&str, &[&str]); 6] = [
    ("noteAt", &["note"]),
    ("anchorAt", &["quote", "prefix", "suffix", "pos", "orig"]),
    ("edited", &["color", "comment"]),
    ("resolvedAt", &["resolved"]),
    ("deletedAt", &["deleted"]),
    ("shelvedAt", &["shelved"]),
];

fn valid_id(id: &str) -> bool {
    (4..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}
/// `<id>.json`, the only file names that are records.
pub(crate) fn is_record(name: &str) -> bool {
    name.strip_suffix(".json").is_some_and(valid_id)
}
pub(crate) fn is_path(rel: &str) -> bool {
    rel.strip_prefix(DIR).and_then(|r| r.strip_prefix('/')).is_some_and(is_record)
}

// ── merge ────────────────────────────────────────────────

/// JSON with sorted keys: the same record is the same bytes on every device.
pub(crate) fn canon(v: &V) -> String {
    match v {
        V::Array(a) => format!("[{}]", a.iter().map(canon).collect::<Vec<_>>().join(",")),
        V::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort();
            let fields: Vec<String> = keys.iter().map(|k| format!("{}:{}", V::from(k.as_str()), canon(&o[k.as_str()]))).collect();
            format!("{{{}}}", fields.join(","))
        }
        other => other.to_string(),
    }
}
fn number(v: &V) -> f64 {
    v.as_f64().unwrap_or(0.0)
}

fn replies(a: &V, b: &V) -> V {
    let mut by_id: Map<String, V> = Map::new();
    let mut loose: Vec<V> = Vec::new();
    for r in [a, b].into_iter().filter_map(V::as_array).flatten() {
        let Some(id) = r["id"].as_str() else {
            if !loose.iter().any(|x| canon(x) == canon(r)) {
                loose.push(r.clone());
            }
            continue;
        };
        let newer = by_id.get(id).is_none_or(|have| {
            number(&r["edited"]) > number(&have["edited"]) || number(&r["edited"]) == number(&have["edited"]) && canon(r) > canon(have)
        });
        if newer {
            by_id.insert(id.to_owned(), r.clone());
        }
    }
    let mut list: Vec<V> = by_id.into_iter().map(|(_, r)| r).collect();
    list.sort_by(|x, y| number(&x["created"]).total_cmp(&number(&y["created"])).then_with(|| x["id"].as_str().cmp(&y["id"].as_str())));
    list.extend(loose);
    V::Array(list)
}

/// Two copies of one annotation -> one that keeps every reply and the latest change of everything else.
pub(crate) fn merge(a: &V, b: &V) -> V {
    let (lo, hi) = if canon(a) <= canon(b) { (a, b) } else { (b, a) };
    let empty = Map::new();
    let (lo_map, hi_map) = (lo.as_object().unwrap_or(&empty), hi.as_object().unwrap_or(&empty));
    let mut out = lo_map.clone();
    out.extend(hi_map.clone()); // unknown fields (a newer version) survive
    for (at, fields) in GROUPS {
        let (ta, tb) = (number(&lo[at]), number(&hi[at]));
        let pick = |x: &V| canon(&V::Array(fields.iter().map(|f| x[*f].clone()).collect()));
        let win = if ta > tb || ta == tb && pick(lo) > pick(hi) { lo_map } else { hi_map };
        for key in fields.iter().chain([&at]) {
            match win.get(*key) {
                Some(value) => out.insert((*key).to_owned(), value.clone()),
                // a stamp the winner never had is kept from the other side
                None if *key == at => None,
                None => out.remove(*key),
            };
        }
    }
    if lo_map.contains_key("replies") || hi_map.contains_key("replies") {
        out.insert("replies".into(), replies(&lo["replies"], &hi["replies"]));
    }
    V::Object(out)
}

fn bytes(v: &V) -> Vec<u8> {
    format!("{}\n", canon(v)).into_bytes()
}
fn record(data: &[u8]) -> Option<V> {
    serde_json::from_slice::<V>(data).ok().filter(V::is_object)
}
/// For sync: both sides of a record changed. None when one of them is not a record (then both files are kept).
pub(crate) fn merge_bytes(a: &[u8], b: &[u8]) -> Option<Vec<u8>> {
    Some(bytes(&merge(&record(a)?, &record(b)?)))
}

// ── storage ──────────────────────────────────────────────

fn dir(root: &Path) -> Res<PathBuf> {
    let nib = root.join(".nib");
    let dir = nib.join("annotations");
    if crate::paths::linked(&nib) || crate::paths::linked(&dir) {
        return Err("annotations folder is a link".into());
    }
    Ok(dir)
}
fn read(root: &Path, path: &Path) -> Option<Vec<u8>> {
    let mut data = Vec::new();
    crate::files::read(root, path).ok()?.take(MAX_RECORD + 1).read_to_end(&mut data).ok()?;
    (data.len() as u64 <= MAX_RECORD).then_some(data)
}
/// Every readable record. A file that cannot be read is left alone and skipped.
pub(crate) fn load(root: &Path) -> Vec<V> {
    let Ok(dir) = dir(root) else { return Vec::new() };
    let mut names: Vec<String> = std::fs::read_dir(&dir).into_iter().flatten().flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| is_record(n))
        .collect();
    names.sort();
    names.iter()
        .filter_map(|n| {
            let v = record(&read(root, &dir.join(n))?)?;
            (v["id"].as_str() == n.strip_suffix(".json")).then_some(v)
        })
        .collect()
}
/// Changes whenever a record is added, removed or rewritten.
fn stamp_of(root: &Path) -> String {
    let mut entries: Vec<String> = dir(root).ok()
        .and_then(|d| std::fs::read_dir(d).ok())
        .into_iter().flatten().flatten()
        .map(|e| {
            let m = e.metadata().ok();
            let at = m.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
            format!("{:?} {at} {}", e.file_name(), m.map_or(0, |m| m.len()))
        })
        .collect();
    entries.sort();
    format!("{:x}", md5::compute(entries.join("\n")))
}
/// Saves a record, merged with what is on disk, so an edit made meanwhile (an agent, a sync) is kept.
pub(crate) fn save(root: &Path, item: &V) -> Res<V> {
    let id = item["id"].as_str().filter(|id| valid_id(id)).ok_or("invalid annotation id")?;
    if !item["note"].is_string() || !item["quote"].is_string() {
        return Err("invalid annotation".into());
    }
    let dir = dir(root)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    let path = dir.join(format!("{id}.json"));
    if crate::paths::linked(&path) {
        return Err("invalid annotation path".into());
    }
    let new = !path.exists();
    let merged = if new {
        item.clone()
    } else {
        let old = read(root, &path).and_then(|d| record(&d)).ok_or("the stored annotation cannot be read; it was not overwritten")?;
        merge(&old, item)
    };
    let data = bytes(&merged);
    if data.len() as u64 > MAX_RECORD {
        return Err("annotation too large".into());
    }
    crate::files::write(root, &path, &data, new).map_err(err)?;
    crate::backup::saved(root, &path, &String::from_utf8_lossy(&data));
    Ok(merged)
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}
fn later(previous: &V) -> u64 {
    now().max(previous.as_u64().unwrap_or(0) + 1)
}
fn fresh_id(prefix: &str) -> Res<String> {
    let mut b = [0; 8];
    getrandom::fill(&mut b).map_err(err)?;
    Ok(format!("{prefix}{:x}-{:016x}", now(), u64::from_le_bytes(b)))
}

// ── commands ─────────────────────────────────────────────

fn only_main(w: &Window) -> Res<()> {
    if w.label() == "main" { Ok(()) } else { Err("not allowed".into()) }
}
fn root(app: &State<App>) -> Res<PathBuf> {
    Ok(app.vault.lock().map_err(err)?.root.clone())
}

/// `items` is null when nothing changed since the stamp `since`.
#[tauri::command]
pub fn annot_list(window: Window, app: State<App>, since: String) -> Res<V> {
    only_main(&window)?;
    let root = root(&app)?;
    let stamp = format!("{}:{}", root.display(), stamp_of(&root));
    let items = (stamp != since).then(|| load(&root));
    Ok(json!({"root": root.display().to_string(), "stamp": stamp, "items": items}))
}
#[tauri::command]
pub fn annot_write(window: Window, app: State<App>, item: V) -> Res<V> {
    only_main(&window)?;
    save(&root(&app)?, &item)
}
/// "Export with annotations": the page is made in the webview; here it only gets a native save dialog.
#[tauri::command]
pub async fn annot_save_html(window: Window, name: String, html: String) -> Res<Option<String>> {
    only_main(&window)?;
    let name: String = name.chars().filter(|c| !"/\\:*?\"<>|\0\r\n".contains(*c)).take(120).collect();
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(name.trim_start_matches('.'))
        .add_filter("HTML", &["html"])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path();
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("html")) {
        return Err("invalid file name".into());
    }
    std::fs::write(path, html).map_err(err)?;
    Ok(Some(path.display().to_string()))
}

// ── agents (MCP) ─────────────────────────────────────────

fn tool(name: &str, description: &str, mut props: V, required: &[&str]) -> V {
    props["title"] = json!({"type":"string","description":"Exact note title or Notebook/Title"});
    props["id"] = json!({"type":"integer","minimum":0});
    json!({"name": name, "description": description, "inputSchema": {
        "type": "object", "properties": props, "required": required, "additionalProperties": false,
        "oneOf": [{"required":["title"]},{"required":["id"]}],
    }})
}
pub(crate) fn tools() -> Vec<V> {
    let text = |d: &str| json!({"type":"string","description":d});
    vec![
        tool("list_annotations", "List the highlights and comments on a note, with replies. in_note is false when the quoted passage is no longer in the text.", json!({}), &[]),
        tool("add_annotation", "Highlight a passage and comment on it, without changing the note's text. quote must be copied exactly from the note and occur only once.",
            json!({"quote": text("Exact passage from the note body"), "comment": text("Plain text"), "color": {"type":"string","enum":COLORS}}), &["quote"]),
        tool("reply_annotation", "Reply in the thread of an annotation.", json!({"annotation": text("Annotation id from list_annotations"), "text": text("Plain text")}), &["annotation", "text"]),
        tool("resolve_annotation", "Mark an annotation as resolved (or open it again with resolved: false).",
            json!({"annotation": text("Annotation id from list_annotations"), "resolved": {"type":"boolean","default":true}}), &["annotation"]),
    ]
}
pub(crate) fn handles(name: &str) -> bool {
    matches!(name, "list_annotations" | "add_annotation" | "reply_annotation" | "resolve_annotation")
}

fn relative(root: &Path, path: &Path) -> Res<String> {
    let rel = path.strip_prefix(root).map_err(err)?;
    Ok(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
}
fn summary(a: &V, body: &str) -> V {
    let quote = a["quote"].as_str().unwrap_or_default();
    let replies: Vec<V> = a["replies"].as_array().into_iter().flatten()
        .filter(|r| r["deleted"] != true)
        .map(|r| json!({"author": author(r), "text": r["text"], "created": r["created"]}))
        .collect();
    json!({
        "annotation": a["id"], "quote": quote, "comment": a["comment"], "author": author(a), "created": a["created"],
        "color": COLORS.get(a["color"].as_u64().unwrap_or(2) as usize).unwrap_or(&"amber"),
        "resolved": a["resolved"] == true, "in_note": !quote.is_empty() && body.contains(quote), "replies": replies,
    })
}
fn author(a: &V) -> &str {
    a["author"].as_str().filter(|s| !s.is_empty()).unwrap_or("user")
}
fn short<'a>(a: &'a V, key: &str) -> Res<&'a str> {
    let s = a[key].as_str().ok_or_else(|| format!("Expected string {key}"))?.trim();
    if s.is_empty() || s.chars().count() > MAX_TEXT {
        return Err(format!("{key} must have 1 to {MAX_TEXT} characters"));
    }
    Ok(s)
}
/// A new record for the one occurrence of `quote` in `body`.
fn anchored(body: &str, quote: &str) -> Res<(String, String, usize)> {
    if quote.trim().is_empty() || quote.chars().count() > MAX_QUOTE {
        return Err(format!("quote must have 1 to {MAX_QUOTE} characters"));
    }
    let mut hits = body.match_indices(quote);
    let at = hits.next().ok_or("quote not found in the note. Copy it exactly from read_note")?.0;
    // overlapping occurrences count too
    let next = at + quote.chars().next().map_or(1, char::len_utf8);
    if body[next..].contains(quote) {
        return Err("quote occurs more than once. Include more of the surrounding text".into());
    }
    let prefix: Vec<char> = body[..at].chars().rev().take(CONTEXT).collect();
    let suffix: String = body[at + quote.len()..].chars().take(CONTEXT).collect();
    Ok((prefix.into_iter().rev().collect(), suffix, body[..at].encode_utf16().count()))
}

/// The annotation tools. `note` has already passed the same checks as for every other tool.
pub(crate) fn mcp(root: &Path, note: &Note, name: &str, a: &V, agent: &str) -> Res<V> {
    let rel = relative(root, &note.path)?;
    let body = note.body.replace("\r\n", "\n");
    let mine = || load(root).into_iter().filter(|x| x["note"] == rel.as_str() && x["deleted"] != true);
    let who = if agent.is_empty() { "agent" } else { agent };
    match name {
        "list_annotations" => Ok(V::Array(mine()
            .filter(|x| x["shelved"] != true || body.contains(x["quote"].as_str().unwrap_or("\0")))
            .map(|x| summary(&x, &body))
            .collect())),
        "add_annotation" => {
            let quote = a["quote"].as_str().ok_or("Expected string quote")?.replace("\r\n", "\n");
            let quote = quote.trim();
            let (prefix, suffix, pos) = anchored(&body, quote)?;
            let color = match a["color"].as_str() {
                Some(c) => COLORS.iter().position(|x| *x == c).ok_or("Unknown color")?,
                None => 2,
            };
            let comment = if a.get("comment").is_some() { short(a, "comment")? } else { "" };
            let at = now();
            let item = json!({
                "v": 1, "id": fresh_id("a")?, "note": rel, "noteAt": at,
                "quote": quote, "prefix": prefix, "suffix": suffix, "pos": pos, "orig": quote, "anchorAt": at,
                "color": color, "comment": comment, "author": who, "agent": true, "created": at, "edited": at,
                "resolved": false, "deleted": false, "replies": [],
            });
            Ok(summary(&save(root, &item)?, &body))
        }
        "reply_annotation" | "resolve_annotation" => {
            let id = a["annotation"].as_str().ok_or("Expected string annotation")?;
            let mut item = mine().find(|x| x["id"] == id).ok_or("Annotation not found on this note")?;
            if name == "reply_annotation" {
                let text = short(a, "text")?;
                let at = now();
                let reply = json!({"id": fresh_id("r")?, "author": who, "agent": true, "text": text, "created": at, "edited": at});
                let mut list = item["replies"].as_array().cloned().unwrap_or_default();
                if list.len() >= 500 {
                    return Err("Too many replies".into());
                }
                list.push(reply);
                item["replies"] = V::Array(list);
            } else {
                item["resolved"] = a["resolved"].as_bool().unwrap_or(true).into();
                item["resolvedAt"] = later(&item["resolvedAt"]).into();
            }
            Ok(summary(&save(root, &item)?, &body))
        }
        _ => Err("Unknown tool".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_matches_the_fixtures() {
        let cases: V = serde_json::from_str(include_str!("../../scripts/fixtures/annot-merge.json")).unwrap();
        for case in cases.as_array().unwrap() {
            let (a, b, want, name) = (&case["a"], &case["b"], &case["want"], &case["name"]);
            assert_eq!(canon(&merge(a, b)), canon(want), "{name}");
            assert_eq!(canon(&merge(b, a)), canon(want), "{name} reversed");
            assert_eq!(canon(&merge(want, a)), canon(want), "{name} repeated");
        }
    }

    #[test]
    fn saving_merges_and_never_overwrites_an_unreadable_record() {
        let d = tempfile::tempdir().unwrap();
        let item = json!({"id":"a-test","note":"n.md","quote":"q","comment":"one","edited":5,"replies":[{"id":"r1","text":"x","created":1,"edited":1}]});
        save(d.path(), &item).unwrap();
        let stale = json!({"id":"a-test","note":"n.md","quote":"q","comment":"old","edited":2,"replies":[{"id":"r2","text":"y","created":2,"edited":2}]});
        let merged = save(d.path(), &stale).unwrap();
        assert_eq!(merged["comment"], "one");
        assert_eq!(merged["replies"].as_array().unwrap().len(), 2);
        assert_eq!(load(d.path()).len(), 1);
        let file = d.path().join(DIR).join("a-test.json");
        std::fs::write(&file, "{broken").unwrap();
        assert!(save(d.path(), &item).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{broken");
        assert!(load(d.path()).is_empty());
        for bad in ["../x", "A", "a b c d", ""] {
            assert!(save(d.path(), &json!({"id":bad,"note":"n.md","quote":"q"})).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_records_count_as_sync_paths() {
        assert!(is_path(".nib/annotations/a1b2-c3.json"));
        for bad in [".nib/annotations/x.json", ".nib/annotations/sub/abcd.json", ".nib/annotations/abcd (Drive conflict).json", ".nib/annotations/abcd.txt", ".nib/abcd.json"] {
            assert!(!is_path(bad), "{bad}");
        }
    }

    #[test]
    fn quotes_must_be_unique() {
        assert!(anchored("one two one", "one").is_err());
        assert!(anchored("aaa", "aa").is_err());
        assert!(anchored("one two", "three").is_err());
        assert_eq!(anchored("é 😀 two end", "two").unwrap(), ("é 😀 ".into(), " end".into(), 5));
    }
}
