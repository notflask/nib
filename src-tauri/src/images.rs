use crate::{check, err, files, with, App};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    io::{self, Read},
    path::Path,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    State,
};
const MAX: usize = 25 * 1024 * 1024;
const DIR: &str = ".attachments";

fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("png");
    }
    if b.starts_with(&[255, 216, 255]) {
        return Some("jpg");
    }
    if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        return Some("gif");
    }
    if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        return Some("webp");
    }
    let mut s = std::str::from_utf8(b)
        .ok()?
        .trim_start_matches('\u{feff}')
        .trim_start();
    if s.starts_with("<?xml ") {
        s = s.split_once("?>")?.1.trim_start()
    }
    while s.starts_with("<!--") {
        s = s.split_once("-->")?.1.trim_start()
    }
    let rest = s.strip_prefix("<svg")?;
    (rest.starts_with([' ', '\t', '\n', '\r', '>', '/'])
        && (rest.contains("</svg>") || rest.trim_end().ends_with("/>")))
    .then_some("svg")
}
pub(crate) fn name(b: &[u8]) -> Option<String> {
    if b.len() > MAX {
        return None;
    }
    let ext = sniff(b)?;
    let mut n = String::with_capacity(69);
    for byte in Sha256::digest(b) {
        use std::fmt::Write;
        write!(n, "{byte:02x}").unwrap();
    }
    Some(format!("{n}.{ext}"))
}
fn valid(n: &str) -> bool {
    n.split_once('.').is_some_and(|(h, e)| {
        h.len() == 64
            && h.bytes().all(|c| c.is_ascii_hexdigit())
            && matches!(e, "jpg" | "png" | "webp" | "gif" | "svg")
    })
}
pub(crate) fn load(root: &Path, n: &str) -> io::Result<Vec<u8>> {
    if !valid(n) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut b = Vec::new();
    files::read(root, &root.join(DIR).join(n))?
        .take(MAX as u64 + 1)
        .read_to_end(&mut b)?;
    if name(&b).as_deref() != Some(n) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(b)
}
pub(crate) fn save(root: &Path, b: &[u8]) -> io::Result<Option<String>> {
    let Some(n) = name(b) else { return Ok(None) };
    if let Err(e) = files::write(root, &root.join(DIR).join(&n), b, true) {
        if e.kind() != io::ErrorKind::AlreadyExists {
            return Err(e);
        }
        load(root, &n)?;
    }
    Ok(Some(n))
}
#[tauri::command]
pub async fn save_image(
    app: State<'_, App>,
    request: Request<'_>,
) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("binary".into());
    };
    with(&app, |v| save(&v.root, bytes).map_err(err))
}
#[tauri::command]
pub async fn read_image(app: State<'_, App>, name: String) -> Result<Response, String> {
    with(&app, |v| {
        load(&v.root, &name).map(Response::new).map_err(err)
    })
}

// Treat even plain mentions in other notes (including trash) as references.
pub(crate) fn candidates(body: &str) -> BTreeSet<String> {
    body.split(".attachments/")
        .skip(1)
        .filter_map(|s| {
            let n = s
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '.')
                .next()?;
            valid(n).then(|| n.to_owned())
        })
        .collect()
}
fn protect(root: &Path, dir: &Path, skip: &Path, set: &mut BTreeSet<String>) -> io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if crate::paths::linked(&path) { continue; }
        let kind = entry.file_type()?;
        if kind.is_dir() && path != root.join(DIR) {
            protect(root, &path, skip, set)?
        } else if kind.is_file()
            && path != skip
            && path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("md"))
        {
            let mut text = String::new();
            files::read(root, &path)?
                .take(32 * 1024 * 1024 + 1)
                .read_to_string(&mut text)?;
            if text.len() > 32 * 1024 * 1024 {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let text = text.to_ascii_lowercase();
            set.retain(|n| !text.contains(&n[..64]));
        }
        if set.is_empty() {
            break;
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn image_cleanup(
    app: State<'_, App>,
    id: usize,
    remove: Vec<String>,
) -> Result<Vec<String>, String> {
    with(&app, |v| {
        check(v, id)?;
        cleanup(v, id, remove)
    })
}
fn cleanup(v: &crate::Vault, id: usize, remove: Vec<String>) -> Result<Vec<String>, String> {
    let note = &v.notes[id];
    if !note.trashed {
        return Ok(vec![]);
    }
    let mut set = candidates(&note.body);
    if !set.is_empty() {
        protect(&v.root, &v.root, &note.path, &mut set).map_err(err)?
    }
    set.retain(|n| load(&v.root, n).is_ok());
    for n in remove {
        if !set.remove(&n) {
            continue;
        }
        let path = v.root.join(DIR).join(&n);
        #[cfg(unix)]
        rustix::fs::unlinkat(
            files::parent(&v.root, &path, false).map_err(err)?,
            n.as_str(),
            rustix::fs::AtFlags::empty(),
        )
        .map_err(err)?;
        #[cfg(not(unix))]
        {
            let _parents = crate::paths::guard(&v.root, &path, false).map_err(err)?;
            std::fs::remove_file(path).map_err(err)?;
        }
    }
    Ok(set.into_iter().collect())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn types() {
        for (b, e) in [
            (b"GIF89a".as_slice(), "gif"),
            (b"\x89PNG\r\n\x1a\n", "png"),
            (b"\xff\xd8\xff", "jpg"),
            (b"RIFF1234WEBP", "webp"),
            (b"<?xml version='1.0'?><svg/>", "svg"),
        ] {
            assert_eq!(sniff(b), Some(e))
        }
        assert_eq!(sniff(b"<html><svg/>"), None);
        assert!(name(&vec![0; MAX + 1]).is_none());
    }
    #[test]
    fn hash_and_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        let r = tmp.path();
        let n = save(r, b"<svg/>").unwrap().unwrap();
        assert_eq!(save(r, b"<svg/>").unwrap().unwrap(), n);
        assert_ne!(name(b"<svg />").unwrap(), n);
        assert!(load(r, &format!("../{n}")).is_err());
        #[cfg(unix)]
        {
            let other = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(r.join(DIR), other.path().join(DIR)).unwrap();
            assert!(load(other.path(), &n).is_err());
            assert!(save(other.path(), b"<svg />").is_err());
        }
    }
    #[test]
    fn orphans() {
        let tmp = tempfile::tempdir().unwrap();
        let r = tmp.path();
        let a = name(b"<svg/>").unwrap();
        let b = name(b"<svg />").unwrap();
        let mut set = candidates(&format!("![](../.attachments/{a}) ![](.attachments/{b})"));
        std::fs::write(r.join("other.md"), format!("[link](.attachments/{b})")).unwrap();
        protect(r, r, &r.join("deleted.md"), &mut set).unwrap();
        assert_eq!(set, BTreeSet::from([a]));
    }

    #[test]
    fn confirmation_rechecks_other_notes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let n = save(root, b"<svg/>").unwrap().unwrap();
        let body = format!("![](.attachments/{n})");
        std::fs::write(root.join("a.md"), &body).unwrap();
        let mut v = crate::Vault::load(root).unwrap();
        assert!(cleanup(&v, 0, vec![n.clone()]).unwrap().is_empty());
        v.trash(0).unwrap();
        let listed = cleanup(&v, 0, vec![]).unwrap();
        assert_eq!(listed, std::slice::from_ref(&n));
        std::fs::write(root.join("b.md"), &body).unwrap();
        cleanup(&v, 0, listed.clone()).unwrap();
        assert!(load(root, &n).is_ok());
        std::fs::write(root.join("b.md"), "").unwrap();
        cleanup(&v, 0, listed).unwrap();
        assert!(!root.join(DIR).join(n).exists());
    }
}
