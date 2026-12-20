use crate::{err, export, files, history, images, vault, App, Vault};
use sha2::{Digest, Sha256};
use std::{
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::State;
static LAST_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn setting(root: &Path) -> io::Result<(PathBuf, PathBuf)> {
    let cfg = history::config()?;
    let key = cfg.join(format!("backup-{}", history::hash(root)));
    Ok((cfg, key))
}
fn folder(root: &Path) -> io::Result<Option<PathBuf>> {
    let (cfg, key) = setting(root)?;
    if !key.try_exists()? {
        return Ok(None);
    }
    let raw = history::read(&cfg, &key)?;
    if raw.is_empty() {
        return Ok(None);
    }
    let dst = export::destination(root, Path::new(&raw))?;
    if dst != Path::new(&raw) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(Some(dst))
}
fn mirror(root: &Path, dst: &Path, path: &Path, data: &str) -> io::Result<()> {
    let target = dst.join(path.strip_prefix(root).map_err(io::Error::other)?);
    for name in images::candidates(data) {
        if !dst.join(".attachments").join(&name).try_exists()? {
            match export::copy_image(root, dst, &name) {
                Ok(_) => {}
                // Missing or unverifiable attachments are skipped, so one dangling mention cannot block every backup.
                Err(e) if matches!(e.kind(), io::ErrorKind::NotFound | io::ErrorKind::InvalidData | io::ErrorKind::InvalidInput) => {}
                Err(e) => return Err(e),
            }
        } else if crate::paths::linked(&dst.join(".attachments"))
            || crate::paths::linked(&dst.join(".attachments").join(&name))
        {
            return Err(io::ErrorKind::InvalidInput.into());
        }
    }
    if history::read(dst, &target).is_ok_and(|s| s == data) {
        return Ok(());
    }
    files::write(dst, &target, data.as_bytes(), false)
}
pub fn saved(root: &Path, path: &Path, data: &str) {
    if cfg!(test) {
        return;
    }
    let result = folder(root).and_then(|dst| match dst {
        Some(d) => mirror(root, &d, path, data),
        None => Ok(()),
    });
    if let Err(e) = result {
        *LAST_ERROR.lock().unwrap() = Some(e.to_string());
        eprintln!("backup: {e}")
    }
}
#[derive(serde::Serialize, Default)]
struct Plan {
    create: usize,
    replace: usize,
    same: usize,
    token: String,
}
fn previous(root: &Path, path: &Path) -> io::Result<Option<String>> {
    match vault::read_note(root, path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}
// Bind confirmation to both sides. A change between preview and commit invalidates it.
fn restore(root: &Path, src: &Path, token: Option<String>) -> io::Result<Plan> {
    let backup = Vault::load(src)?;
    let mut plan = Plan::default();
    let mut digest = Sha256::new();
    let mut changes = Vec::new();
    for n in backup.notes.iter().filter(|n| !n.trashed) {
        let dest = root.join(n.path.strip_prefix(src).map_err(io::Error::other)?);
        let data = vault::read_note(src, &n.path)?;
        let old = previous(root, &dest)?;
        match &old {
            Some(s) if *s == data => {
                plan.same += 1;
            }
            Some(_) => plan.replace += 1,
            None => plan.create += 1,
        }
        digest.update(history::hash(&dest));
        digest.update(Sha256::digest(&data));
        digest.update([old.is_some() as u8]);
        digest.update(Sha256::digest(old.as_deref().unwrap_or_default()));
        changes.push((dest, data, old));
    }
    plan.token = base64::Engine::encode(
        &base64::engine::general_purpose::STANDARD,
        digest.finalize(),
    );
    if let Some(t) = token {
        if t != plan.token {
            return Err(io::ErrorKind::InvalidData.into());
        }
        for (_, data, _) in &changes {
            for name in images::candidates(data) {
                export::copy_image(src, root, &name)?;
            }
        }
        for (path, data, old) in changes {
            if old.as_ref() == Some(&data) {
                continue;
            }
            files::write_checked(root, &path, data.as_bytes(), old.is_none(), || {
                if previous(root, &path)? != old {
                    return Err(io::ErrorKind::AlreadyExists.into());
                }
                Ok(())
            })?;
        }
    }
    Ok(plan)
}
#[tauri::command]
pub async fn backup(
    app: State<'_, App>,
    action: String,
    token: Option<String>,
) -> Result<serde_json::Value, String> {
    let picked = if action == "pick" {
        let Some(p) = rfd::AsyncFileDialog::new().pick_folder().await else {
            return Ok(serde_json::Value::Null);
        };
        Some(p.path().to_path_buf())
    } else {
        None
    };
    let v = app.vault.lock().map_err(err)?;
    run(&v, &action, picked, token).map_err(err)
}
fn run(
    v: &Vault,
    action: &str,
    picked: Option<PathBuf>,
    token: Option<String>,
) -> io::Result<serde_json::Value> {
    let root = &v.root;
    let (cfg, key) = setting(root)?;
    if action == "pick" || action == "off" {
        let dst = picked
            .map(|p| export::destination(root, &p))
            .transpose()?
            .unwrap_or_default();
        files::write(
            &cfg,
            &key,
            dst.to_str().ok_or(io::ErrorKind::InvalidInput)?.as_bytes(),
            false,
        )?;
        *LAST_ERROR.lock().unwrap() = None;
    }
    let dst = history::read(&cfg, &key).unwrap_or_default();
    let mut count = 0;
    if action == "now" || action == "restore" {
        let dir = folder(root)?.ok_or(io::ErrorKind::NotFound)?;
        if action == "restore" {
            return Ok(serde_json::json!(restore(root, &dir, token)?));
        }
        for n in v.notes.iter().filter(|n| !n.trashed) {
            mirror(root, &dir, &n.path, &vault::read_note(root, &n.path)?)?;
            count += 1;
        }
        *LAST_ERROR.lock().unwrap() = None;
    }
    Ok(serde_json::json!({"folder":dst,"count":count,"error":*LAST_ERROR.lock().unwrap()}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_round_trip_includes_attachments() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let c = tempfile::tempdir().unwrap();
        let src = a.path().canonicalize().unwrap();
        let dst = b.path().canonicalize().unwrap();
        let recovered = c.path().canonicalize().unwrap();
        let data = b"GIF89atest";
        let name = images::save(&src, data).unwrap().unwrap();
        let body = format!("![test](../.attachments/{name})");
        let p = src.join("sub/test.md");
        mirror(&src, &dst, &p, &body).unwrap();
        let file = dst.join("sub/test.md");
        let before = file.metadata().unwrap().modified().unwrap();
        mirror(&src, &dst, &p, &body).unwrap();
        assert_eq!(before, file.metadata().unwrap().modified().unwrap());
        let plan = restore(&recovered, &dst, None).unwrap();
        assert!(!recovered.join("sub/test.md").exists());
        restore(&recovered, &dst, Some(plan.token)).unwrap();
        assert_eq!(images::load(&recovered, &name).unwrap(), data);
        assert_eq!(
            history::read(&recovered, &recovered.join("sub/test.md")).unwrap(),
            body
        );
    }

    #[cfg(unix)]
    #[test]
    fn mirror_and_restore_reject_symlink_parents() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let c = tempfile::tempdir().unwrap();
        let root = a.path().canonicalize().unwrap();
        let dst = b.path().canonicalize().unwrap();
        let path = root.join("sub/test.md");
        files::write(&root, &path, b"test", true).unwrap();
        std::os::unix::fs::symlink(c.path(), dst.join("sub")).unwrap();
        assert!(mirror(&root, &dst, &path, "test").is_err());
        assert!(restore(&dst, &root, None).is_err());
        assert!(!c.path().join("test.md").exists());
    }
    #[test]
    fn restore_requires_current_preview() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let root = a.path().canonicalize().unwrap();
        let dst = b.path().canonicalize().unwrap();
        let p = root.join("sub/a.md");
        mirror(&root, &dst, &p, "saved").unwrap();
        let first = restore(&root, &dst, None).unwrap();
        assert_eq!(first.create, 1);
        files::write(&root, &p, b"changed", true).unwrap();
        assert!(restore(&root, &dst, Some(first.token)).is_err());
        let next = restore(&root, &dst, None).unwrap();
        assert_eq!(next.replace, 1);
        restore(&root, &dst, Some(next.token)).unwrap();
        assert_eq!(history::read(&root, &p).unwrap(), "saved");
        assert!(mirror(&root, &dst, &root.join("../bad.md"), "bad").is_err());
    }
}
