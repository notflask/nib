//! Desktop side of the conflict view (web: web/web/conflicts.js): the common ancestors the sync engine keeps in
//! `<vault>/.nib/merge-base/` (never synced), reading and applying a conflict, and the changes waiting to sync.
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Read,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{State, Window};

use crate::{sync::Base, vault::Vault};

type Res<T> = Result<T, String>;

fn md5_hex(data: &[u8]) -> String {
    format!("{:x}", md5::compute(data))
}

/// `.nib/merge-base` inside the vault, or None when something there is a link.
fn store(root: &Path) -> Option<PathBuf> {
    let nib = root.join(".nib");
    let dir = nib.join("merge-base");
    if crate::paths::linked(&nib) || crate::paths::linked(&dir) {
        return None;
    }
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn read(root: &Path, path: &Path) -> Option<Vec<u8>> {
    let mut data = Vec::new();
    crate::files::read(root, path).ok()?.read_to_end(&mut data).ok()?;
    Some(data)
}

fn put(root: &Path, path: &Path, data: &[u8]) -> std::io::Result<()> {
    let new = !path.exists();
    crate::files::write(root, path, data, new)
}

/// Before a sync pass resolves a conflict: the ancestor moves next to the other version that becomes the copy.
pub(crate) fn keep_ancestor(root: &Path, base_md5: &str, theirs_md5: &str) {
    let Some(dir) = store(root) else { return };
    if let Some(data) = read(root, &dir.join(base_md5)) {
        let _ = put(root, &dir.join(format!("c-{theirs_md5}")), &data);
    }
}

/// After a sync pass: remember the text of every note that now equals the other side. Best effort.
pub(crate) fn settle(root: &Path, base: &BTreeMap<String, Base>) {
    let Some(dir) = store(root) else { return };
    let mut used = BTreeSet::new();
    for (rel, b) in base {
        // the sum comes from the other side: only plain hex may become a file name
        if !rel.ends_with(".md") || b.md5.is_empty() || !b.md5.bytes().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        used.insert(b.md5.clone());
        let kept = dir.join(&b.md5);
        if kept.exists() {
            continue;
        }
        if let Some(data) = read(root, &rel.split('/').fold(root.to_owned(), |p, c| p.join(c))) {
            if md5_hex(&data) == b.md5 {
                let _ = put(root, &kept, &data);
            }
        }
    }
    for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        if let Ok(name) = entry.file_name().into_string() {
            if !name.starts_with("c-") && !used.contains(&name) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Pending {
    path: String,
    kind: &'static str,
}

pub(crate) fn pending(local: &BTreeMap<String, String>, base: &BTreeMap<String, Base>) -> Vec<Pending> {
    let mut out: Vec<Pending> = local
        .iter()
        .filter_map(|(path, sum)| {
            let kind = match base.get(path) {
                None => "new",
                Some(b) if b.md5 != *sum => "changed",
                Some(_) => return None,
            };
            Some(Pending { path: path.clone(), kind })
        })
        .chain(base.keys().filter(|p| !local.contains_key(*p)).map(|p| Pending { path: p.clone(), kind: "deleted" }))
        .filter(|c| !c.path.starts_with(".nib/"))
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

/// A note path relative to the vault: no hidden parts, nothing that climbs out.
fn local(root: &Path, rel: &str) -> Res<PathBuf> {
    let ok = rel.ends_with(".md")
        && rel.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && !p.contains(['\\', '\0']) && crate::paths::component(p));
    if !ok {
        return Err("invalid note path".into());
    }
    let path = rel.split('/').fold(root.to_owned(), |p, c| p.join(c));
    if path.ancestors().take_while(|p| *p != root).any(crate::paths::linked) {
        return Err("invalid note path".into());
    }
    Ok(path)
}

fn text(root: &Path, path: &Path) -> Res<Option<String>> {
    if !path.exists() {
        return Ok(None);
    }
    let data = read(root, path).ok_or("cannot read the note")?;
    String::from_utf8(data).map(Some).map_err(|_| "the note is not UTF-8 text".into())
}

#[derive(Serialize)]
pub struct Sides {
    ours: Option<String>,
    theirs: String,
    base: Option<String>,
}

fn sides(root: &Path, copy: &str, original: &str) -> Res<Sides> {
    let theirs = text(root, &local(root, copy)?)?.ok_or("conflict copy is gone")?;
    let ours = text(root, &local(root, original)?)?;
    let base = store(root)
        .and_then(|d| read(root, &d.join(format!("c-{}", md5_hex(theirs.as_bytes())))))
        .and_then(|d| String::from_utf8(d).ok());
    Ok(Sides { ours, theirs, base })
}

/// Writes the merged text to the original and moves the copy to the Trash. Both previous versions stay
/// restorable. Refuses when either file changed since it was read.
fn apply(v: &mut Vault, copy: &str, original: &str, result: &str, ours: Option<&str>, theirs: &str, now: u64) -> Res<()> {
    let root = v.root.clone();
    let (copy_path, path) = (local(&root, copy)?, local(&root, original)?);
    if text(&root, &copy_path)?.as_deref() != Some(theirs) || text(&root, &path)?.as_deref() != ours {
        return Err("changed".into());
    }
    let at = v.notes.iter().position(|n| !n.trashed && n.path == copy_path).ok_or("conflict copy is gone")?;
    let io = |e: std::io::Error| e.to_string();
    let mut kept = None;
    if let Some(old) = ours.filter(|o| *o != result) {
        let trash = root.join(".trash");
        if crate::paths::linked(&trash) {
            return Err("invalid trash folder".into());
        }
        let mut slot = trash.join(format!("conflict-{}", now / 1000));
        let mut n = 1;
        let target = |slot: &Path| original.split('/').fold(slot.to_owned(), |p, c| p.join(c));
        while target(&slot).exists() {
            n += 1;
            slot = trash.join(format!("conflict-{}-{n}", now / 1000));
        }
        let dest = target(&slot);
        std::fs::create_dir_all(dest.parent().ok_or("invalid note path")?).map_err(io)?;
        crate::files::write(&root, &dest, old.as_bytes(), true).map_err(io)?;
        kept = Some(dest);
    }
    if ours != Some(result) {
        std::fs::create_dir_all(path.parent().ok_or("invalid note path")?).map_err(io)?;
        put(&root, &path, result.as_bytes()).map_err(io)?;
    }
    v.trash(at).map_err(io)?;
    v.rescan(None);
    if let Some(dest) = kept {
        v.adopt_trashed(&dest);
    }
    if let Some(d) = store(&root) {
        let _ = std::fs::remove_file(d.join(format!("c-{}", md5_hex(theirs.as_bytes()))));
    }
    Ok(())
}

fn only_main(w: &Window) -> Res<()> {
    if w.label() == "main" { Ok(()) } else { Err("not allowed".into()) }
}

#[tauri::command]
pub fn conflict_read(window: Window, app: State<crate::App>, copy: String, original: String) -> Res<Sides> {
    only_main(&window)?;
    let root = app.vault.lock().map_err(|e| e.to_string())?.root.clone();
    sides(&root, &copy, &original)
}

#[tauri::command]
pub fn conflict_apply(window: Window, app: State<crate::App>, copy: String, original: String, result: String, ours: Option<String>, theirs: String) -> Res<()> {
    only_main(&window)?;
    let mut v = app.vault.lock().map_err(|e| e.to_string())?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    apply(&mut v, &copy, &original, &result, ours.as_deref(), &theirs, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault(files: &[(&str, &str)]) -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        for (rel, text) in files {
            let p = d.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        }
        let v = Vault::load(d.path()).unwrap();
        (d, v)
    }
    fn file(v: &Vault, rel: &str) -> Option<String> {
        std::fs::read_to_string(v.root.join(rel)).ok()
    }
    fn base_of(rel: &str, text: &str) -> BTreeMap<String, Base> {
        [(rel.to_owned(), Base { md5: md5_hex(text.as_bytes()), id: "1".into() })].into()
    }

    #[test]
    fn apply_keeps_both_previous_versions() {
        let (_d, mut v) = vault(&[("W/a.md", "mine\n"), ("W/a (Drive conflict 2026-12-20 1805).md", "theirs\n")]);
        let copy = "W/a (Drive conflict 2026-12-20 1805).md";
        assert!(apply(&mut v, copy, "W/a.md", "merged\n", Some("stale\n"), "theirs\n", 1000).is_err());
        assert_eq!(file(&v, "W/a.md").as_deref(), Some("mine\n"));
        apply(&mut v, copy, "W/a.md", "merged\n", Some("mine\n"), "theirs\n", 1000).unwrap();
        assert_eq!(file(&v, "W/a.md").as_deref(), Some("merged\n"));
        assert_eq!(file(&v, copy), None);
        let trashed: Vec<_> = v.notes.iter().filter(|n| n.trashed).map(|n| (n.folder.clone(), file(&v, n.path.strip_prefix(&v.root).unwrap().to_str().unwrap()).unwrap())).collect();
        assert!(trashed.contains(&("W".into(), "mine\n".into())) && trashed.contains(&("W".into(), "theirs\n".into())), "{trashed:?}");
        assert!(v.notes.iter().any(|n| !n.trashed && n.body == "merged\n"));
    }

    #[test]
    fn apply_restores_a_missing_original_and_rejects_bad_paths() {
        let (_d, mut v) = vault(&[("a (conflict).md", "kept\n")]);
        apply(&mut v, "a (conflict).md", "a.md", "kept\n", None, "kept\n", 1).unwrap();
        assert_eq!(file(&v, "a.md").as_deref(), Some("kept\n"));
        for bad in ["../x.md", ".trash/x.md", "x.txt", "a//b.md"] {
            assert!(local(&v.root, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn ancestors_follow_the_sync_base() {
        let (_d, v) = vault(&[("a.md", "one"), ("b (copy).md", "theirs")]);
        settle(&v.root, &base_of("a.md", "one"));
        let dir = v.root.join(".nib/merge-base");
        assert!(dir.join(md5_hex(b"one")).exists());
        keep_ancestor(&v.root, &md5_hex(b"one"), &md5_hex(b"theirs"));
        std::fs::write(v.root.join("a.md"), "two").unwrap();
        settle(&v.root, &base_of("a.md", "two"));
        assert!(!dir.join(md5_hex(b"one")).exists() && dir.join(md5_hex(b"two")).exists());
        assert_eq!(sides(&v.root, "b (copy).md", "a.md").unwrap().base.as_deref(), Some("one"));
    }

    #[test]
    fn pending_lists_new_changed_and_deleted() {
        let mut base = base_of("same.md", "s");
        base.extend(base_of("edit.md", "old"));
        base.extend(base_of("gone.md", "g"));
        base.extend(base_of(".nib/config.json", "c"));
        let local: BTreeMap<String, String> =
            [("same.md", "s"), ("edit.md", "new"), ("fresh.md", "f")].iter().map(|(p, t)| (p.to_string(), md5_hex(t.as_bytes()))).collect();
        let got: Vec<_> = pending(&local, &base).into_iter().map(|p| (p.path, p.kind)).collect();
        assert_eq!(got, [("edit.md".into(), "changed"), ("fresh.md".into(), "new"), ("gone.md".into(), "deleted")]);
    }
}
