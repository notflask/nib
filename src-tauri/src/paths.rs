use std::path::Path;

pub fn linked(path: &Path) -> bool {
    #[cfg(windows)]
    {
        match path.symlink_metadata() {
            Ok(m) => reparse(&m),
            Err(e) => e.kind() != std::io::ErrorKind::NotFound,
        }
    }
    #[cfg(not(windows))]
    path.is_symlink()
}

#[cfg(windows)]
fn reparse(m: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    // Only symlinks and junctions redirect the path. Cloud-sync placeholders (OneDrive, Dropbox, iCloud) also carry
    // the reparse attribute but are ordinary files, so they must stay readable and writable.
    m.file_attributes() & 0x400 != 0 && m.file_type().is_symlink()
}

pub fn component(s: &str) -> bool {
    !cfg!(windows) || windows_name(s)
}

fn windows_name(s: &str) -> bool {
    if s.is_empty()
        || s.ends_with(['.', ' '])
        || s.chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
    {
        return false;
    }
    let stem = s.split('.').next().unwrap().trim_end().to_ascii_uppercase();
    !matches!(
        stem.as_str(),
        "CON" | "NUL" | "AUX" | "PRN" | "CONIN$" | "CONOUT$"
    ) && !["COM", "LPT"].iter().any(|p| {
        stem.strip_prefix(p)
            .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
    })
}

#[test]
fn rejects_windows_aliases() {
    for name in [
        "",
        ".",
        "..",
        "aux.txt",
        "CON .md",
        "prn",
        "NuL",
        "com1",
        "LPT².log",
        "x.",
        "x ",
        "a:b",
        r"C:foo",
        r"\\?\C:\foo",
        r"..\x",
        "a/b",
        "a\0",
    ] {
        assert!(!windows_name(name), "{name}");
    }
    for name in ["notes.md", "com10", ".trash", "Résumé"] {
        assert!(windows_name(name));
    }
}

// Hold ancestor handles without FILE_SHARE_DELETE across the operation.
// OPEN_REPARSE_POINT avoids following a junction while acquiring a handle.
#[cfg(windows)]
pub fn guard(root: &Path, path: &Path, create: bool) -> std::io::Result<Vec<std::fs::File>> {
    use std::{fs, io::ErrorKind, os::windows::fs::OpenOptionsExt, path::Component};
    let bad = ErrorKind::InvalidInput;
    let relative = path.strip_prefix(root).map_err(|_| bad)?;
    if relative.as_os_str().is_empty()
        || !relative
            .components()
            .all(|c| matches!(c, Component::Normal(s) if s.to_str().is_some_and(windows_name)))
    {
        return Err(bad.into());
    }
    let mut handles = Vec::new();
    let mut dir = root.to_owned();
    for part in std::iter::once(None).chain(relative.parent().ok_or(bad)?.iter().map(Some)) {
        if let Some(name) = part {
            dir.push(name);
            if create {
                match fs::create_dir(&dir) {
                    Err(e) if e.kind() != ErrorKind::AlreadyExists => return Err(e),
                    _ => {}
                }
            }
        }
        let h = fs::File::options()
            .access_mode(0x80)
            .share_mode(3)
            .custom_flags(0x02000000 | 0x00200000)
            .open(&dir)?;
        let m = h.metadata()?;
        if !m.is_dir() || reparse(&m) {
            return Err(bad.into());
        }
        handles.push(h);
    }
    let base = root.canonicalize()?;
    if !dir.canonicalize()?.starts_with(&base)
        || linked(path)
        || (path.try_exists()? && !path.canonicalize()?.starts_with(&base))
    {
        return Err(bad.into());
    }
    Ok(handles)
}

#[cfg(windows)]
pub fn read(root: &Path, path: &Path) -> std::io::Result<std::fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    let _parents = guard(root, path, false)?;
    let f = std::fs::File::options()
        .read(true)
        .custom_flags(0x00200000)
        .open(path)?;
    let m = f.metadata()?;
    if !m.is_file() || reparse(&m) {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    Ok(f)
}
