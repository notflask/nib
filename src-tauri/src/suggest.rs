//! Suggestion mode: edits an agent proposes wait in `<vault>/.nib/suggestions/` until the user accepts them.
//! One JSON file per note, named after the note's path in the vault; the note file itself is never touched here.
//! `.nib` is not synced (except `config.json`), so suggestions stay on this device. They follow in-app renames,
//! moves and trashing through `history::moved`; a note renamed outside the app is found again by its text.
//! A suggestion finds its place by the text around it (`locate`, mirrored in web/js/suggest.js).

use crate::{mcp::Entry, meta, vault::Vault, App};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;

type Res<T> = Result<T, String>;

const CONTEXT: usize = 64;
const MAX_CONTEXT: usize = 512;
/// How much of the adjacent context has to survive on one side (UTF-16 units).
const KEY: usize = 16;
const MAX_TEXT: usize = 100_000;
const MAX_REASON: usize = 300;
const PER_NOTE: usize = 50;
const PER_VAULT: usize = 500;
const MAX_FILE: u64 = 16 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Suggestion {
    pub id: String,
    pub agent: String,
    #[serde(default)]
    pub reason: String,
    pub created: u64,
    pub old: String,
    pub new: String,
    #[serde(default)]
    pub before: String,
    #[serde(default)]
    pub after: String,
    /// An append: its place is always the end of the note.
    #[serde(default)]
    pub end: bool,
    /// SHA-256 of the body the suggestion was made against.
    pub base: String,
}

#[derive(Serialize, Deserialize)]
struct Store {
    path: String,
    items: Vec<Suggestion>,
}

fn hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

fn lf(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}

// ── Storage ──────────────────────────────────────────────
/// `.nib/suggestions` inside the vault; refused when something on the way is a link.
fn dir(root: &Path) -> Res<PathBuf> {
    let nib = root.join(".nib");
    let dir = nib.join("suggestions");
    if crate::paths::linked(&nib) || crate::paths::linked(&dir) {
        return Err("Invalid suggestions folder".into());
    }
    Ok(dir)
}

fn rel(root: &Path, path: &Path) -> Option<String> {
    let parts: Vec<_> = path.strip_prefix(root).ok()?.components().map(|c| c.as_os_str().to_str()).collect::<Option<_>>()?;
    Some(parts.join("/"))
}

fn file(root: &Path, rel: &str) -> Res<PathBuf> {
    Ok(dir(root)?.join(format!("{}.json", hex(rel.as_bytes()))))
}

fn read_json(root: &Path, path: &Path) -> Res<Option<Vec<u8>>> {
    let mut data = Vec::new();
    match crate::files::read(root, path) {
        Ok(f) => f.take(MAX_FILE).read_to_end(&mut data).map_err(crate::err)?,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(crate::err(e)),
    };
    Ok(Some(data))
}

fn load(root: &Path, rel: &str) -> Res<Vec<Suggestion>> {
    let path = file(root, rel)?;
    if !path.exists() {
        return Ok(vec![]);
    }
    let Some(data) = read_json(root, &path)? else { return Ok(vec![]) };
    Ok(serde_json::from_slice::<Store>(&data).map_err(|_| "Unreadable suggestions file")?.items)
}

fn put(root: &Path, path: &Path, data: &[u8]) -> Res<()> {
    fs::create_dir_all(path.parent().ok_or("Missing parent")?).map_err(crate::err)?;
    let new = !path.exists();
    crate::files::write(root, path, data, new).map_err(crate::err)
}

fn save(root: &Path, rel: &str, items: Vec<Suggestion>) -> Res<()> {
    let path = file(root, rel)?;
    if items.is_empty() {
        return match fs::remove_file(path) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(crate::err(e)),
            _ => Ok(()),
        };
    }
    let data = serde_json::to_vec(&Store { path: rel.into(), items }).map_err(crate::err)?;
    put(root, &path, &data)
}

fn stores(root: &Path) -> Vec<Store> {
    let Ok(entries) = dir(root).and_then(|d| fs::read_dir(d).map_err(crate::err)) else { return vec![] };
    entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| read_json(root, &e.path()).ok().flatten())
        .filter_map(|d| serde_json::from_slice(&d).ok())
        .collect()
}

/// A note file moved inside its vault (rename, move, trash, restore): its suggestions go along.
pub fn moved(old: &Path, new: &Path) {
    let Some(root) = old.ancestors().skip(1).find(|a| a.join(".nib/suggestions").is_dir()) else { return };
    let (Some(from), Some(to)) = (rel(root, old), rel(root, new)) else { return };
    if from == to {
        return;
    }
    let result = load(root, &from).and_then(|items| {
        if items.is_empty() {
            return Ok(());
        }
        let mut all = load(root, &to)?;
        all.extend(items);
        save(root, &to, all)?;
        save(root, &from, vec![])
    });
    if let Err(e) = result {
        eprintln!("suggestions: {e}");
    }
}

/// Renamed or moved outside the app: suggestions whose file is gone join the note that still has their base text.
fn adopt(v: &Vault) {
    let all = stores(&v.root);
    for s in &all {
        if s.path.split('/').any(|p| p == ".." || p.is_empty()) || v.root.join(&s.path).exists() {
            continue;
        }
        // Runs on every refresh while a suggestion has no home: look for a line of its text first, hash only those notes.
        let home = s.items.iter().find_map(|i| {
            let line = [&i.before, &i.old, &i.after].into_iter().flat_map(|t| t.lines()).max_by_key(|l| l.len()).unwrap_or_default();
            v.notes
                .iter()
                .filter(|n| !n.trashed && n.body.contains(line) && hex(lf(&n.body).as_bytes()) == i.base)
                .find_map(|n| rel(&v.root, &n.path))
        });
        if let Some(to) = home.filter(|to| !all.iter().any(|x| &x.path == to)) {
            let _ = save(&v.root, &to, s.items.clone()).and_then(|()| save(&v.root, &s.path, vec![]));
        }
    }
}

// ── Mode ─────────────────────────────────────────────────
/// Whether agents may only suggest in this vault. A file that cannot be read counts as yes.
pub fn suggest_only(root: &Path) -> bool {
    let path = root.join(".nib/agents.json");
    if !path.exists() {
        return false;
    }
    let value = read_json(root, &path).ok().flatten().and_then(|d| serde_json::from_slice::<V>(&d).ok());
    value.and_then(|v| v["suggestOnly"].as_bool()).unwrap_or(true)
}

fn set_suggest_only(root: &Path, on: bool) -> Res<()> {
    dir(root)?; // refuses a linked .nib
    put(root, &root.join(".nib/agents.json"), json!({ "suggestOnly": on }).to_string().as_bytes())
}

// ── Finding the place ────────────────────────────────────
fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// Where `s.old` is in `body` now (UTF-16 offset), or None: the place is gone or no longer certain.
/// Nothing is guessed: the full surroundings match once, or one occurrence keeps the text directly on one side,
/// or a long passage occurs exactly once.
pub fn locate(body: &str, s: &Suggestion) -> Option<usize> {
    let body = units(body);
    if s.end {
        return Some(body.len());
    }
    let (old, new, before, after) = (units(&s.old), units(&s.new), units(&s.before), units(&s.after));
    if old.is_empty() || old.len() > body.len() {
        return None;
    }
    let found: Vec<usize> = (0..=body.len() - old.len()).filter(|&i| body[i] == old[0] && body[i..i + old.len()] == old[..]).collect();
    let full: Vec<usize> = found.iter().copied().filter(|&i| body[..i].ends_with(&before) && body[i + old.len()..].starts_with(&after)).collect();
    let at = if let [one] = full[..] {
        one
    } else {
        let score = |i: usize| {
            let head = &body[..i];
            let tail = &body[i + old.len()..];
            let b = if before.len() < KEY { head == &before[..] } else { head.ends_with(&before[before.len() - KEY..]) };
            let a = if after.len() < KEY { tail == &after[..] } else { tail.starts_with(&after[..KEY]) };
            b as u8 + a as u8
        };
        let best = found.iter().map(|&i| score(i)).max()?;
        let top: Vec<usize> = found.iter().copied().filter(|&i| score(i) == best).collect();
        match top[..] {
            [one] if best > 0 || found.len() == 1 && s.old.chars().filter(|c| !c.is_whitespace()).count() >= 32 => one,
            _ => return None,
        }
    };
    // the new text already stands there: applying again would double it
    let applied = new.len() > old.len()
        && (new.starts_with(&old) && body[at..].starts_with(&new)
            || new.ends_with(&old) && body[..at + old.len()].ends_with(&new));
    (!applied).then_some(at)
}

/// The suggestion for replacing `body[from..to]` (bytes), with enough surroundings to be found again.
fn make(body: &str, from: usize, to: usize, new: &str, agent: &str, reason: &str) -> Res<Suggestion> {
    let mut id = [0; 8];
    getrandom::fill(&mut id).map_err(crate::err)?;
    let mut size = CONTEXT;
    let (before, after) = loop {
        let start = body[..from].char_indices().rev().nth(size - 1).map_or(0, |(i, _)| i);
        let stop = body[to..].char_indices().nth(size).map_or(body.len(), |(i, _)| to + i);
        let needle = &body[start..stop];
        let unique = body.find(needle).is_some_and(|i| !body[i + needle.chars().next().map_or(1, char::len_utf8)..].contains(needle));
        if unique || needle.is_empty() || size >= MAX_CONTEXT {
            break (body[start..from].to_owned(), body[to..stop].to_owned());
        }
        size *= 2;
    };
    Ok(Suggestion {
        id: id.iter().map(|b| format!("{b:02x}")).collect(),
        agent: agent.into(),
        reason: reason.into(),
        created: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64,
        old: body[from..to].into(),
        new: new.into(),
        before,
        after,
        end: false,
        base: hex(body.as_bytes()),
    })
}

/// Changed line ranges (bytes of `old`, replacement) between two texts. Every range keeps at least one
/// old line, so there is something to find it by.
fn hunks(old: &str, new: &str) -> Vec<(usize, usize, String)> {
    let a: Vec<&str> = old.split_inclusive('\n').collect();
    let b: Vec<&str> = new.split_inclusive('\n').collect();
    // only the lengths of the operations are used: the positions follow from them
    let (mut i, mut j) = (0, 0);
    let mut ranges = vec![];
    for op in similar::capture_diff_slices(similar::Algorithm::Myers, &a, &b) {
        let (n, m) = (op.old_range().len(), op.new_range().len());
        if op.tag() != similar::DiffTag::Equal {
            ranges.push([i, i + n, j, j + m]);
        }
        i += n;
        j += m;
    }
    // join what touches (a removal next to an insertion), then give pure insertions a neighbour, then join again
    let join = |ranges: Vec<[usize; 4]>| {
        let mut out: Vec<[usize; 4]> = Vec::new();
        for r in ranges {
            match out.last_mut() {
                Some(last) if r[0] <= last[1] => { last[1] = last[1].max(r[1]); last[3] = last[3].max(r[3]) }
                _ => out.push(r),
            }
        }
        out
    };
    let mut ranges = join(ranges);
    for r in &mut ranges {
        if r[0] == r[1] && !a.is_empty() {
            // the line before (or after) is unchanged, so both sides take it
            if r[0] > 0 { r[0] -= 1; r[2] -= 1 } else { r[1] += 1; r[3] += 1 }
        }
    }
    let merged = join(ranges);
    let at = |lines: &[&str], i: usize| lines[..i].iter().map(|l| l.len()).sum::<usize>();
    merged.iter().map(|r| (at(&a, r[0]), at(&a, r[1]), b[r[2]..r[3]].concat())).collect()
}

fn add(root: &Path, rel: &str, fresh: Vec<Suggestion>) -> Res<Vec<String>> {
    let mut items = load(root, rel)?;
    let mut ids = vec![];
    for s in fresh {
        // asked twice: the open one stands
        if let Some(same) = items.iter().find(|x| x.agent == s.agent && x.old == s.old && x.new == s.new && x.before == s.before && x.after == s.after && x.end == s.end) {
            ids.push(same.id.clone());
            continue;
        }
        ids.push(s.id.clone());
        items.push(s);
    }
    if items.len() > PER_NOTE {
        return Err(format!("This note already has too many open suggestions (limit {PER_NOTE}). Withdraw some or wait for the user"));
    }
    if stores(root).iter().filter(|s| s.path != rel).map(|s| s.items.len()).sum::<usize>() + items.len() > PER_VAULT {
        return Err(format!("This vault already has too many open suggestions (limit {PER_VAULT})"));
    }
    save(root, rel, items)?;
    Ok(ids)
}

// ── MCP ──────────────────────────────────────────────────
pub(crate) fn tools(add: &mut dyn FnMut(&str, &str, &str)) {
    add(
        "suggest_edit",
        "Propose replacing one exact passage; the note only changes when the user accepts. old_text must occur exactly once; new_text is what should stand there. reason is one short sentence shown to the user.",
        "@ old_text new_text reason?",
    );
    add("list_suggestions", "List the open suggestions of a note. outdated means the passage changed and it can no longer be applied.", "@");
    add("withdraw_suggestion", "Withdraw one of your own open suggestions.", "@ suggestion_id");
}

fn check_size(old: &str, new: &str, reason: &str) -> Res<()> {
    if old.len() > MAX_TEXT || new.len() > MAX_TEXT {
        return Err(format!("Suggestion too large (limit {MAX_TEXT} bytes per text)"));
    }
    if reason.chars().count() > MAX_REASON {
        return Err(format!("reason is too long (limit {MAX_REASON} characters)"));
    }
    Ok(())
}

/// Runs the suggestion tools, and in suggest-only vaults turns the write tools into suggestions.
/// None: not ours, carry on as usual. The caller has checked permissions and resolved the note.
pub(crate) fn tool(v: &Vault, id: usize, external: usize, name: &str, a: &V, e: &mut Entry) -> Option<Res<V>> {
    let only = suggest_only(&v.root);
    let ours = matches!(name, "suggest_edit" | "list_suggestions" | "withdraw_suggestion");
    let direct = matches!(name, "edit_note" | "append_to_note" | "replace_note_body");
    if only && matches!(name, "set_note_meta" | "move_note" | "trash_note") {
        return Some(Err("In this vault agents may only suggest text changes. Ask the user to do this".into()));
    }
    (ours || only && direct).then(|| run(v, id, external, name, a, e))
}

fn run(v: &Vault, id: usize, external: usize, name: &str, a: &V, e: &mut Entry) -> Res<V> {
    let n = &v.notes[id];
    let rel = rel(&v.root, &n.path).ok_or("Invalid note path")?;
    let body = lf(&n.body);
    let text = |k: &str| a[k].as_str().map(lf).ok_or_else(|| format!("Expected string {k}"));
    let agent = e.agent.clone();
    let fresh = match name {
        "list_suggestions" => {
            adopt(v);
            let list: Vec<V> = load(&v.root, &rel)?
                .iter()
                .map(|s| json!({"suggestion_id":s.id,"agent":s.agent,"yours":s.agent == agent,"reason":s.reason,"old_text":s.old,"new_text":s.new,"append":s.end,"outdated":locate(&body, s).is_none()}))
                .collect();
            return Ok(json!(list));
        }
        "withdraw_suggestion" => {
            let wanted = text("suggestion_id")?;
            let mut items = load(&v.root, &rel)?;
            let at = items.iter().position(|s| s.id == wanted).ok_or("Unknown suggestion")?;
            if items[at].agent != agent {
                return Err("Only the agent that made a suggestion can withdraw it".into());
            }
            items.remove(at);
            save(&v.root, &rel, items)?;
            e.action = "suggest";
            return Ok(json!({"withdrawn": wanted}));
        }
        "suggest_edit" | "edit_note" => {
            let (old, new) = (text("old_text")?, text("new_text")?);
            let reason = a["reason"].as_str().unwrap_or_default().trim();
            check_size(&old, &new, reason)?;
            crate::mcp::replace_once(&body, &old, &new)?;
            if old == new {
                return Err("new_text is the same as old_text".into());
            }
            let at = body.find(&old).ok_or("old_text was not found")?;
            vec![make(&body, at, at + old.len(), &new, &agent, reason)?]
        }
        "append_to_note" => {
            let new = text("text")?;
            check_size("", &new, "")?;
            if new.is_empty() {
                return Err("text is empty".into());
            }
            let mut s = make(&body, body.len(), body.len(), &new, &agent, "")?;
            s.end = true;
            vec![s]
        }
        _ => {
            let new = text("body")?;
            let mut parts = hunks(&body, &new);
            if parts.len() > 12 {
                // a rewrite, not a dozen cards
                let (from, to) = (parts[0].0, parts[parts.len() - 1].1);
                parts = vec![(from, to, new[from..new.len() - (body.len() - to)].to_owned())];
            }
            let mut fresh = vec![];
            for (from, to, insert) in parts {
                check_size(&body[from..to], &insert, "")?;
                let mut s = make(&body, from, to, &insert, &agent, "")?;
                s.end = body.is_empty();
                fresh.push(s);
            }
            fresh
        }
    };
    if fresh.is_empty() {
        return Ok(json!({"suggested":false,"message":"Nothing differs from the note"}));
    }
    let ids = add(&v.root, &rel, fresh)?;
    e.action = "suggest";
    let mut out = json!(meta(external, n));
    out["suggested"] = json!(true);
    out["suggestion_ids"] = json!(ids);
    out["message"] = json!("Saved as a suggestion. The note is unchanged until the user accepts it.");
    Ok(out)
}

// ── App commands ─────────────────────────────────────────
fn note_rel(v: &Vault, id: usize) -> Res<String> {
    crate::check(v, id)?;
    rel(&v.root, &v.notes[id].path).ok_or_else(|| "Invalid note path".into())
}

#[tauri::command]
pub fn suggestions_list(app: State<App>, id: usize) -> Res<Vec<Suggestion>> {
    crate::with(&app, |v| {
        adopt(v);
        load(&v.root, &note_rel(v, id)?)
    })
}

/// Open suggestions per note, for the badges in the note list.
#[tauri::command]
pub fn suggestions_counts(app: State<App>) -> Res<HashMap<usize, V>> {
    crate::with(&app, |v| {
        adopt(v);
        let all = stores(&v.root);
        if all.is_empty() {
            return Ok(HashMap::new());
        }
        let by_path: HashMap<_, _> = all.into_iter().map(|s| (s.path, s.items)).collect();
        Ok(v.notes
            .iter()
            .enumerate()
            .filter(|(_, n)| !n.trashed)
            .filter_map(|(i, n)| {
                let items = by_path.get(&rel(&v.root, &n.path)?).filter(|x| !x.is_empty())?;
                Some((i, json!({"count":items.len(),"agent":items[0].agent})))
            })
            .collect())
    })
}

/// Accepted or rejected.
#[tauri::command]
pub fn suggestions_remove(app: State<App>, id: usize, ids: Vec<String>) -> Res<()> {
    crate::with(&app, |v| {
        let rel = note_rel(v, id)?;
        let mut items = load(&v.root, &rel)?;
        items.retain(|s| !ids.contains(&s.id));
        save(&v.root, &rel, items)
    })
}

/// An accepted suggestion comes back (undo).
#[tauri::command]
pub fn suggestions_restore(app: State<App>, id: usize, items: Vec<Suggestion>) -> Res<()> {
    crate::with(&app, |v| restore(v, id, items))
}

fn restore(v: &Vault, id: usize, back: Vec<Suggestion>) -> Res<()> {
    let rel = note_rel(v, id)?;
    let mut items = load(&v.root, &rel)?;
    for s in back {
        check_size(&s.old, &s.new, &s.reason)?;
        if s.before.len() > 4 * MAX_CONTEXT || s.after.len() > 4 * MAX_CONTEXT || s.id.len() > 32 {
            return Err("Invalid suggestion".into());
        }
        if !items.iter().any(|x| x.id == s.id) {
            items.push(s);
        }
    }
    items.sort_by_key(|s| s.created);
    if items.len() > PER_NOTE {
        return Err("Too many suggestions".into());
    }
    save(&v.root, &rel, items)
}

#[tauri::command]
pub fn suggestions_mode(app: State<App>) -> Res<bool> {
    crate::with(&app, |v| Ok(suggest_only(&v.root)))
}

#[tauri::command]
pub fn suggestions_set_mode(app: State<App>, only: bool) -> Res<()> {
    crate::with(&app, |v| set_suggest_only(&v.root, only))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault(body: &str) -> (tempfile::TempDir, Vault, usize) {
        let d = tempfile::tempdir().unwrap();
        let mut v = Vault::load(d.path()).unwrap();
        let i = v.create_with_content("", "Doc", body, None).unwrap();
        (d, v, i)
    }
    fn call(v: &Vault, i: usize, agent: &str, name: &str, a: V) -> (Res<V>, &'static str) {
        let mut e = Entry::test(agent);
        let r = tool(v, i, i, name, &a, &mut e).expect("handled");
        (r, e.action)
    }
    fn items(v: &Vault, i: usize) -> Vec<Suggestion> {
        load(&v.root, &note_rel(v, i).unwrap()).unwrap()
    }
    fn apply(body: &str, s: &Suggestion) -> Option<String> {
        let at = locate(body, s)?;
        let mut u = units(body);
        u.splice(at..at + units(&s.old).len(), units(&s.new));
        Some(String::from_utf16(&u).unwrap())
    }

    #[test]
    fn places_match_the_shared_cases() {
        let cases: V = serde_json::from_str(include_str!("../../scripts/fixtures/suggest-places.json")).unwrap();
        for c in cases.as_array().unwrap() {
            let s: Suggestion = serde_json::from_value(c["s"].clone()).unwrap();
            assert_eq!(json!(locate(c["body"].as_str().unwrap(), &s)), c["at"], "{}", c["name"]);
        }
    }

    #[test]
    fn suggesting_leaves_the_note_and_checks_input() {
        let (_d, v, i) = vault("alpha\nbeta\nbeta\ngamma\n");
        let file = fs::read(&v.notes[i].path).unwrap();
        for (old, new) in [("beta", "x"), ("delta", "x"), ("", "x"), ("alpha", "alpha")] {
            assert!(call(&v, i, "codex", "suggest_edit", json!({"old_text":old,"new_text":new})).0.is_err(), "{old}");
        }
        assert!(call(&v, i, "codex", "suggest_edit", json!({"old_text":"alpha","new_text":"x".repeat(MAX_TEXT + 1)})).0.is_err());
        assert!(call(&v, i, "codex", "suggest_edit", json!({"old_text":"alpha","new_text":"x","reason":"r".repeat(301)})).0.is_err());
        let (r, action) = call(&v, i, "codex", "suggest_edit", json!({"old_text":"gamma","new_text":"delta","reason":" why "}));
        assert_eq!((r.unwrap()["suggested"] == true, action), (true, "suggest"));
        assert_eq!(fs::read(&v.notes[i].path).unwrap(), file);
        assert_eq!(items(&v, i)[0].reason, "why");
        // the same again is one suggestion; only the author withdraws it
        call(&v, i, "codex", "suggest_edit", json!({"old_text":"gamma","new_text":"delta"})).0.unwrap();
        assert_eq!(items(&v, i).len(), 1);
        let sid = items(&v, i)[0].id.clone();
        assert!(call(&v, i, "cursor", "withdraw_suggestion", json!({"suggestion_id":sid})).0.is_err());
        let listed = call(&v, i, "cursor", "list_suggestions", json!({})).0.unwrap();
        assert_eq!((listed[0]["yours"].as_bool(), listed[0]["outdated"].as_bool()), (Some(false), Some(false)));
        call(&v, i, "codex", "withdraw_suggestion", json!({"suggestion_id":sid})).0.unwrap();
        assert!(items(&v, i).is_empty());
        assert_eq!(fs::read_dir(dir(&v.root).unwrap()).unwrap().count(), 0);
        for k in 0..PER_NOTE {
            call(&v, i, "codex", "suggest_edit", json!({"old_text":"alpha","new_text":format!("n{k}")})).0.unwrap();
        }
        assert!(call(&v, i, "codex", "suggest_edit", json!({"old_text":"alpha","new_text":"one more"})).0.unwrap_err().contains("too many"));
    }

    #[test]
    fn suggest_only_turns_writes_into_suggestions() {
        let (_d, mut v, i) = vault("# Title\none\ntwo\nthree\nfour\nfive\n");
        let body = v.notes[i].body.clone();
        assert!(tool(&v, i, i, "edit_note", &json!({}), &mut Entry::test("a")).is_none());
        set_suggest_only(&v.root, true).unwrap();
        for name in ["set_note_meta", "move_note", "trash_note"] {
            assert!(call(&v, i, "a", name, json!({})).0.is_err(), "{name}");
        }
        call(&v, i, "a", "append_to_note", json!({"text":"\nsix\n"})).0.unwrap();
        let r = call(&v, i, "a", "replace_note_body", json!({"body":"# Title\none\n1.5\ntwo\nthree\nfour\n5\n"})).0.unwrap();
        assert_eq!(r["suggestion_ids"].as_array().unwrap().len(), 2);
        assert_eq!(v.notes[i].body, body);
        // accepting the two hunks in either order gives the proposed text
        let list = items(&v, i);
        for order in [[1, 2], [2, 1]] {
            let out = order.iter().fold(body.clone(), |b, &k| apply(&b, &list[k]).unwrap());
            assert_eq!(out, "# Title\none\n1.5\ntwo\nthree\nfour\n5\n");
        }
        // unreadable setting fails closed, turning it off restores direct writes
        fs::write(v.root.join(".nib/agents.json"), "{").unwrap();
        assert!(suggest_only(&v.root));
        set_suggest_only(&v.root, false).unwrap();
        assert!(!suggest_only(&v.root));
        v.notes[i].body.push('x');
    }

    #[test]
    fn suggestions_follow_the_note() {
        let (_d, mut v, i) = vault("hello world\n");
        call(&v, i, "a", "suggest_edit", json!({"old_text":"world","new_text":"there"})).0.unwrap();
        let sid = items(&v, i)[0].id.clone();
        let follows = |v: &Vault| assert_eq!(items(v, i)[0].id, sid);
        v.rename(i, "Renamed").unwrap();
        follows(&v);
        v.move_to(i, "Book").unwrap();
        follows(&v);
        v.change_folder(Some("Book"), Some("Shelf")).unwrap();
        follows(&v);
        v.trash(i).unwrap();
        follows(&v);
        v.restore(i).unwrap();
        follows(&v);
        // renamed outside the app
        let new = v.root.join("Elsewhere.md");
        fs::rename(&v.notes[i].path, &new).unwrap();
        let v = Vault::load(&v.root).unwrap();
        adopt(&v);
        assert_eq!(items(&v, 0)[0].id, sid);
        // undo puts an accepted one back
        let back = items(&v, 0);
        save(&v.root, "Elsewhere.md", vec![]).unwrap();
        restore(&v, 0, back).unwrap();
        assert_eq!(items(&v, 0)[0].id, sid);
    }

    #[test]
    fn hunks_reproduce_random_texts() {
        let mut seed = 7u64;
        let mut rnd = |k: u64| {
            seed = seed * 48271 % 2147483647;
            seed % k
        };
        for _ in 0..1500 {
            let mut text = |len: u64| (0..len).map(|_| ["a\n", "b\n", "c\n", "\n", "- [ ] x\n", "é😀\n", "end"][rnd(7) as usize]).collect::<String>();
            let (a, b) = (text(12), text(12));
            let mut out = a.clone();
            let parts = hunks(&a, &b);
            for (from, to, insert) in parts.iter().rev() {
                assert!(a.is_empty() || from < to, "{a:?} {b:?}");
                out.replace_range(from..to, insert);
            }
            assert_eq!(out, b, "{a:?}");
        }
    }
}
