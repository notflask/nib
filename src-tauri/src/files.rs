#[cfg(unix)]
use rustix::fs::{self as at, Mode, OFlags};
use std::{
    fs,
    io::{self, Write},
    path::Path,
};

#[cfg(unix)]
pub(crate) fn parent(root: &Path, path: &Path, create: bool) -> io::Result<fs::File> {
    let flags = OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::RDONLY;
    let mut dir = at::open(root, flags, Mode::empty())?;
    let relative = path
        .parent()
        .and_then(|p| p.strip_prefix(root).ok())
        .ok_or(io::ErrorKind::InvalidInput)?;
    for c in relative.components() {
        let std::path::Component::Normal(name) = c else {
            return Err(io::ErrorKind::InvalidInput.into());
        };
        if create {
            match at::mkdirat(&dir, name, Mode::RWXU) {
                Ok(()) | Err(rustix::io::Errno::EXIST) => (),
                Err(e) => return Err(e.into()),
            }
        }
        dir = at::openat(&dir, name, flags, Mode::empty())?;
    }
    Ok(dir.into())
}

#[cfg(unix)]
pub fn read(root: &Path, path: &Path) -> io::Result<fs::File> {
    let dir = parent(root, path, false)?;
    let f: fs::File = at::openat(
        dir,
        path.file_name().ok_or(io::ErrorKind::InvalidInput)?,
        OFlags::NOFOLLOW | OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC,
        Mode::empty(),
    )?
    .into();
    if !f.metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(f)
}

#[cfg(unix)]
fn publish(
    from: &fs::File,
    source: &std::ffi::OsStr,
    to: &fs::File,
    target: &std::ffi::OsStr,
    new: bool,
) -> io::Result<()> {
    if new {
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        return Ok(at::renameat_with(
            from,
            source,
            to,
            target,
            at::RenameFlags::NOREPLACE,
        )?);
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        {
            at::linkat(from, source, to, target, at::AtFlags::empty())?;
            return Ok(at::unlinkat(from, source, at::AtFlags::empty())?);
        }
    }
    Ok(at::renameat(from, source, to, target)?)
}

pub fn write(root: &Path, path: &Path, data: &[u8], new: bool) -> io::Result<()> {
    write_checked(root, path, data, new, || Ok(()))
}

// Stage the full payload before checking the revision, minimizing the window
// between checking an externally editable file and publishing its replacement.
#[cfg(unix)]
pub fn write_checked(
    root: &Path,
    path: &Path,
    data: &[u8],
    new: bool,
    check: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let dir = parent(root, path, true)?;
    let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let mut random = [0; 16];
    getrandom::fill(&mut random).map_err(|_| io::ErrorKind::Other)?;
    let tmp = format!(".notes-{:032x}", u128::from_le_bytes(random));
    let mut f: fs::File = at::openat(
        &dir,
        &tmp,
        OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::CLOEXEC,
        Mode::RUSR | Mode::WUSR, // new files stay private (the MCP config holds tokens)
    )?
    .into();
    // The atomic save replaces the inode: carry an existing file's permissions over (shared vaults, sync daemons).
    if !new {
        if let Ok(old) = read(root, path).and_then(|o| o.metadata()) {
            let _ = f.set_permissions(old.permissions());
        }
    }
    // Atomic saves replace the inode. Keep Date created stable on macOS.
    #[cfg(target_os = "macos")]
    if !new {
        use std::os::macos::fs::FileTimesExt;
        if let Ok(created) = read(root, path).and_then(|old| old.metadata()?.created()) {
            let _ = f.set_times(fs::FileTimes::new().set_created(created));
        }
    }
    let result = f
        .write_all(data)
        .and_then(|_| check())
        .and_then(|_| publish(&dir, tmp.as_ref(), &dir, name, new));
    if result.is_err() {
        let _ = at::unlinkat(&dir, &tmp, at::AtFlags::empty());
    }
    result
}

#[cfg(unix)]
pub fn relocate(root: &Path, src: &Path, dst: &Path) -> io::Result<()> {
    relocate_entry(root, src, dst, false)
}

pub fn move_directory(root: &Path, src: &Path, dst: &Path) -> io::Result<()> {
    #[cfg(unix)]
    return relocate_entry(root, src, dst, true);
    #[cfg(not(unix))]
    relocate(root, src, dst)
}

pub fn create_directory(root: &Path, dst: &Path) -> io::Result<()> {
    #[cfg(unix)]
    return Ok(at::mkdirat(
        parent(root, dst, false)?,
        dst.file_name().ok_or(io::ErrorKind::InvalidInput)?,
        Mode::RWXU,
    )?);
    #[cfg(not(unix))]
    {
        let _parents = crate::paths::guard(root, dst, false)?;
        fs::create_dir(dst)
    }
}

#[cfg(unix)]
fn relocate_entry(root: &Path, src: &Path, dst: &Path, directory: bool) -> io::Result<()> {
    let from = parent(root, src, false)?;
    let to = parent(root, dst, true)?;
    let a = src.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let b = dst.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let info = at::statat(&from, a, at::AtFlags::SYMLINK_NOFOLLOW)?;
    let expected = if directory {
        at::FileType::Directory
    } else {
        at::FileType::RegularFile
    };
    if at::FileType::from_raw_mode(info.st_mode) != expected {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    // Case-insensitive volumes can already resolve the new spelling.
    let same = src.parent() == dst.parent()
        && (directory || info.st_nlink == 1)
        && at::statat(&to, b, at::AtFlags::SYMLINK_NOFOLLOW)
            .is_ok_and(|m| m.st_ino == info.st_ino && m.st_dev == info.st_dev);
    publish(&from, a, &to, b, !same)
}

#[cfg(not(unix))]
pub fn read(root: &Path, path: &Path) -> io::Result<fs::File> {
    crate::paths::read(root, path)
}
#[cfg(not(unix))]
pub fn write_checked(
    root: &Path,
    path: &Path,
    data: &[u8],
    new: bool,
    check: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let _parents = crate::paths::guard(root, path, true)?;
    let mut f = tempfile::NamedTempFile::new_in(dir)?;
    f.write_all(data)?;
    f.as_file().sync_all()?;
    check()?;
    if crate::paths::linked(path) { return Err(io::ErrorKind::InvalidInput.into()); }
    if new {
        f.persist_noclobber(path)
    } else {
        f.persist(path)
    }
    .map_err(|e| e.error)?;
    Ok(())
}
#[cfg(not(unix))]
pub fn relocate(root: &Path, src: &Path, dst: &Path) -> io::Result<()> {
    let _from = crate::paths::guard(root, src, false)?;
    let _to = crate::paths::guard(root, dst, true)?;
    if dst.exists() && src.canonicalize()? != dst.canonicalize()? {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(src, dst)
}

#[test]
fn conflict_discards_staged_payload() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("note.md");
    let result = write_checked(dir.path(), &path, b"stale", false, || {
        fs::write(&path, "external")?;
        Err(io::Error::other("conflict"))
    });
    assert!(result.is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), "external");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[cfg(target_os = "macos")]
#[test]
fn save_preserves_creation_date() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("created.md");
    write(dir.path(), &path, b"one", true).unwrap();
    let created = path.metadata().unwrap().created().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    write(dir.path(), &path, b"two", false).unwrap();
    assert_eq!(path.metadata().unwrap().created().unwrap(), created);
}
