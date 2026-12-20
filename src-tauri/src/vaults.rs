//! Vault registry: the vaults this app knows, which of them sync to Google Drive, and window management.
//!
//! A vault is a plain folder. Syncing is a property of a vault, not of the app: only vaults marked
//! `sync` talk to Drive, so notes that were there before an account was connected stay local.
//! Each extra window is its own process (`NOTES_VAULT=<folder> <this exe>`), because the vault
//! lives in process-wide state.

use crate::{err, remember_vault, App};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{State, Window};

type Res<T> = Result<T, String>;

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Entry {
    pub path: String,
    pub name: String,
    pub sync: bool,
}

fn file() -> Option<PathBuf> {
    crate::config_file().and_then(|p| p.parent().map(|d| d.join("vaults.json")))
}

fn load() -> Vec<Entry> {
    file().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn save(list: &[Entry]) -> Res<()> {
    let f = file().ok_or("no config folder")?;
    let b = serde_json::to_vec_pretty(list).map_err(err)?;
    crate::mcp::atomic(&f, &b).map_err(err)
}

fn same(a: &str, b: &Path) -> bool {
    let a = Path::new(a);
    a == b || (a.canonicalize().ok().zip(b.canonicalize().ok())).is_some_and(|(x, y)| x == y)
}

fn folder_name(p: &Path) -> String {
    p.file_name().and_then(|n| n.to_str()).filter(|n| !n.is_empty()).unwrap_or("Vault").to_owned()
}

/// Registers `root` if it is new. A vault the user already had while Drive sync was on keeps syncing.
fn ensure(list: &mut Vec<Entry>, root: &Path, legacy_sync: bool) {
    if !list.iter().any(|e| same(&e.path, root)) {
        list.push(Entry { path: root.to_string_lossy().into(), name: folder_name(root), sync: legacy_sync });
    }
}

/// Whether the vault at `root` should sync. Called by the sync loop.
pub fn sync_on(root: &Path) -> bool {
    load().iter().find(|e| same(&e.path, root)).is_some_and(|e| e.sync)
}

/// First start after the registry was introduced: the open vault inherits the old global switch.
pub fn migrate(root: &Path, sync_was_on: bool) {
    if file().is_some_and(|f| f.exists()) {
        return;
    }
    let mut l = load();
    ensure(&mut l, root, sync_was_on);
    let _ = save(&l);
}

fn active(app: &State<App>) -> Res<PathBuf> {
    Ok(app.vault.lock().map_err(err)?.root.clone())
}

fn only_main(w: &Window) -> Res<()> {
    if w.label() == "main" { Ok(()) } else { Err("not allowed".into()) }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    path: String,
    name: String,
    sync: bool,
    exists: bool,
    active: bool,
}

#[tauri::command]
pub fn vaults_list(window: Window, app: State<App>) -> Res<Vec<Item>> {
    only_main(&window)?;
    let root = active(&app)?;
    let mut l = load();
    let before = l.len();
    ensure(&mut l, &root, false);
    if l.len() != before {
        save(&l)?;
    }
    Ok(l.into_iter()
        .map(|e| Item { exists: Path::new(&e.path).is_dir(), active: same(&e.path, &root), path: e.path, name: e.name, sync: e.sync })
        .collect())
}

fn switch_to(app: &State<App>, path: &Path) -> Res<()> {
    let loaded = crate::vault::Vault::load(path).map_err(err)?;
    remember_vault(path);
    *app.vault.lock().map_err(err)? = loaded;
    Ok(())
}

#[tauri::command]
pub fn vault_switch(window: Window, app: State<App>, path: String) -> Res<String> {
    only_main(&window)?;
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("This folder no longer exists.".into());
    }
    switch_to(&app, &p)?;
    let mut l = load();
    ensure(&mut l, &p, false);
    save(&l)?;
    Ok(path)
}

fn clean(name: &str) -> String {
    let n: String = name.chars().map(|c| if "/\\:*?\"<>|".contains(c) || c.is_control() { '-' } else { c }).collect();
    n.trim().trim_matches('.').to_owned()
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

/// Creates `~/Nib/<name>`, registers it and opens it. `synced` marks it for Drive.
#[tauri::command]
pub fn vault_create(window: Window, app: State<App>, name: String, synced: bool) -> Res<String> {
    only_main(&window)?;
    let name = clean(&name);
    if name.is_empty() {
        return Err("Give the vault a name.".into());
    }
    let parent = home().ok_or("no home folder")?.join("Nib");
    std::fs::create_dir_all(&parent).map_err(err)?;
    let mut dir = parent.join(&name);
    let mut n = 2;
    while dir.exists() {
        dir = parent.join(format!("{name} {n}"));
        n += 1;
    }
    std::fs::create_dir(&dir).map_err(err)?;
    let mut l = load();
    l.push(Entry { path: dir.to_string_lossy().into(), name: folder_name(&dir), sync: synced });
    save(&l)?;
    switch_to(&app, &dir)?;
    Ok(dir.to_string_lossy().into())
}

#[tauri::command]
pub fn vault_set_sync(window: Window, path: String, on: bool) -> Res<()> {
    only_main(&window)?;
    let mut l = load();
    let e = l.iter_mut().find(|e| same(&e.path, Path::new(&path))).ok_or("unknown vault")?;
    e.sync = on;
    save(&l)?;
    crate::sync::force_now();
    Ok(())
}

#[tauri::command]
pub fn vault_rename(window: Window, path: String, name: String) -> Res<()> {
    only_main(&window)?;
    let name = name.trim().to_owned();
    if name.is_empty() {
        return Err("Give the vault a name.".into());
    }
    let mut l = load();
    l.iter_mut().find(|e| same(&e.path, Path::new(&path))).ok_or("unknown vault")?.name = name;
    save(&l)
}

/// Removes a vault from the list. The folder and its notes stay untouched.
#[tauri::command]
pub fn vault_forget(window: Window, app: State<App>, path: String) -> Res<()> {
    only_main(&window)?;
    if same(&path, &active(&app)?) {
        return Err("Switch to another vault first.".into());
    }
    let mut l = load();
    l.retain(|e| !same(&e.path, Path::new(&path)));
    save(&l)
}

/// Opens another vault in its own window (a new process of this app).
#[tauri::command]
pub fn vault_new_window(window: Window, app: State<App>, path: String) -> Res<()> {
    only_main(&window)?;
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("This folder no longer exists.".into());
    }
    if same(&path, &active(&app)?) {
        return Err("This vault is already open in this window.".into());
    }
    let exe = std::env::current_exe().map_err(err)?;
    std::process::Command::new(exe)
        .env("NOTES_VAULT", &p)
        .env_remove("NOTES_SELFTEST")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_made_safe() {
        assert_eq!(clean(" a/b:c "), "a-b-c");
        assert_eq!(clean("..."), "");
        assert_eq!(clean("Work"), "Work");
    }

    #[test]
    fn new_vaults_do_not_inherit_sync() {
        let mut l = Vec::new();
        ensure(&mut l, Path::new("/tmp/a-vault"), true);
        ensure(&mut l, Path::new("/tmp/a-vault"), false);
        assert_eq!(l.len(), 1);
        assert!(l[0].sync);
    }
}
