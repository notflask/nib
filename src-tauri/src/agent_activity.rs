use crate::{mcp, Note, Vault};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::LazyLock,
};

pub fn key(path: &Path) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    URL_SAFE_NO_PAD.encode(Sha256::digest(path.as_os_str().as_encoded_bytes()))
}

fn file(root: &Path) -> Option<PathBuf> {
    #[cfg(test)]
    let dir = {
        static CONFIG: LazyLock<tempfile::TempDir> = LazyLock::new(|| tempfile::tempdir().unwrap());
        CONFIG.path().to_owned()
    };
    #[cfg(not(test))]
    let dir = crate::config_file()?.parent()?.to_owned();
    Some(dir.join(format!("unread-{}.json", key(root))))
}

pub fn load(root: &Path, notes: &mut [Note]) {
    let Some(bytes) = file(root).and_then(|p| std::fs::read(p).ok()) else {
        return;
    };
    if let Ok(ids) = serde_json::from_slice::<HashSet<String>>(&bytes) {
        for n in notes {
            n.unread = !n.trashed && ids.contains(&key(&n.path));
        }
    }
}

pub fn save(v: &Vault) {
    let Some(path) = file(&v.root) else { return };
    let ids: Vec<_> = v
        .notes
        .iter()
        .filter(|n| n.unread && !n.trashed)
        .map(|n| key(&n.path))
        .collect();
    if let Err(e) = mcp::atomic(&path, &serde_json::to_vec(&ids).unwrap()) {
        eprintln!("Unread marks: {e}")
    }
}

#[tauri::command]
pub fn template_body(body: String) -> String {
    static BLOCK: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(
        r"(?ms)^[ \t]*```agent-instructions[ \t]*\r?\n.*?^[ \t]*```[ \t]*\r?(?:\n|\z)|<!--[ \t]*agent:.*?-->"
    ).unwrap()
    });
    BLOCK.replace_all(&body, "").into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unread_is_local_and_clearable() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let mut v = Vault::load(a.path()).unwrap();
        v.create_titled("", "Test").unwrap();
        v.notes[0].unread = true;
        save(&v);
        let mut other = Vault::load(b.path()).unwrap();
        other.create_titled("", "Test").unwrap();
        assert!(!Vault::load(b.path()).unwrap().notes[0].unread);
        let mut v = Vault::load(a.path()).unwrap();
        assert!(v.notes[0].unread);
        v.notes[0].unread = false;
        save(&v);
        assert!(!Vault::load(a.path()).unwrap().notes[0].unread);
    }
    #[test]
    fn strip_only_closed_instructions() {
        assert_eq!(template_body("A\n```agent-instructions\r\nsecret\r\n```\r\nB<!-- agent: x\ny -->C\n```js\nx\n```".into()),"A\nBC\n```js\nx\n```");
        assert_eq!(
            template_body("<!-- agent: unfinished".into()),
            "<!-- agent: unfinished"
        );
    }
}
