use super::{config_file, err};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};

type Result<T> = std::result::Result<T, String>;
const MB: usize = 1024 * 1024;
#[derive(Default)]
pub struct Plugins(Mutex<HashMap<String, Process>>);

fn check(ok: bool, msg: &str) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(msg.into())
    }
}
fn valid_id(id: &str) -> Result<()> {
    check(
        id.len() <= 128
            && id.split('-').all(|s| {
                !s.is_empty()
                    && s.bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            }),
        "invalid plugin id",
    )
}
fn relative(s: &str) -> Result<()> {
    check(
        !s.contains(['\\', ':', '\0']) && s.split('/').all(|p| !matches!(p, "" | "." | "..")),
        "invalid plugin path",
    )
}
fn base() -> Result<PathBuf> {
    config_file()
        .and_then(|p| p.parent().map(Path::to_owned))
        .ok_or("Missing config directory".into())
}
fn directory(root: &Path, name: &str) -> Result<PathBuf> {
    let p = root.join(name);
    fs::create_dir_all(&p).map_err(err)?;
    check(
        p.symlink_metadata().map_err(err)?.is_dir(),
        "unsafe directory",
    )?;
    Ok(p)
}
fn root() -> Result<PathBuf> {
    directory(&base()?, "plugins")
}
fn bounded(r: impl Read, max: usize) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    r.take((max + 1) as u64)
        .read_to_end(&mut data)
        .map_err(err)?;
    check(data.len() <= max, "size limit exceeded")?;
    Ok(data)
}
// Walk relative to open directories so swapping an ancestor cannot redirect a read.
fn read(dir: &Path, path: &str, max: usize) -> Result<Vec<u8>> {
    relative(path)?;
    #[cfg(unix)]
    let f = {
        use std::os::fd::{AsRawFd, FromRawFd};
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = File::options()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY)
            .open(dir)
            .map_err(err)?;
        for part in path.split('/') {
            let name = std::ffi::CString::new(part).map_err(err)?;
            // SAFETY: both the directory descriptor and C string live through openat.
            let fd = unsafe {
                libc::openat(
                    f.as_raw_fd(),
                    name.as_ptr(),
                    libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
                )
            };
            if fd < 0 {
                return Err(err(std::io::Error::last_os_error()));
            }
            // SAFETY: openat returned a new owned descriptor.
            f = unsafe { File::from_raw_fd(fd) };
        }
        f
    };
    #[cfg(not(unix))]
    let f = {
        let mut p = dir.to_owned();
        for part in path.split('/') {
            p.push(part);
            check(
                !p.symlink_metadata().map_err(err)?.is_symlink(),
                "unsafe path",
            )?;
        }
        check(
            p.canonicalize()
                .map_err(err)?
                .starts_with(dir.canonicalize().map_err(err)?),
            "unsafe path",
        )?;
        File::open(p).map_err(err)?
    };
    check(
        f.metadata().map_err(err)?.is_file(),
        "expected regular file",
    )?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        check(
            f.metadata().map_err(err)?.nlink() == 1,
            "hard links not allowed",
        )?;
    }
    bounded(f, max)
}
fn load(dir: &Path, file: &str) -> Result<V> {
    match dir.join(file).symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!({})),
        _ => {}
    }
    let v: V = serde_json::from_slice(&read(dir, file, MB)?).map_err(err)?;
    check(v.is_object(), "expected object")?;
    Ok(v)
}
fn save(dir: &Path, file: &str, v: &V) -> Result<()> {
    let data = serde_json::to_vec(v).map_err(err)?;
    check(data.len() <= MB, "size limit exceeded")?;
    crate::files::write(dir, &dir.join(file), &data, false).map_err(err)
}
fn string(v: &V) -> Result<&str> {
    v.as_str()
        .filter(|s| !s.trim().is_empty() && !s.contains('\0'))
        .ok_or("expected nonempty string".into())
}
fn array(v: &V) -> Result<&Vec<V>> {
    v.as_array().ok_or("expected array".into())
}
fn has(v: &V, s: &str) -> bool {
    v.as_array().is_some_and(|a| a.iter().any(|x| x == s))
}
fn host(h: &str) -> Result<()> {
    check(
        h == "127.0.0.1"
            || (h.len() <= 253
                && h.split('.').all(|s| {
                    !s.is_empty()
                        && s.len() <= 63
                        && !s.starts_with('-')
                        && !s.ends_with('-')
                        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                })
                && matches!(tauri::Url::parse(&format!("https://{h}/")),Ok(u) if u.domain().is_some_and(|d| d.eq_ignore_ascii_case(h)))),
        "invalid network host",
    )
}
fn setting(s: &V, v: &V) -> Result<()> {
    check(
        match s["type"].as_str() {
            Some("text") => v.is_string(),
            Some("number") => v.is_number(),
            Some("switch") => v.is_boolean(),
            Some("select") => array(&s["options"])?.iter().any(|o| o[0] == *v),
            _ => false,
        },
        "invalid setting",
    )
}
fn validate(id: &str, m: &mut V) -> Result<()> {
    valid_id(id)?;
    check(
        m["id"] == id && m["apiVersion"] == 1,
        "invalid id or apiVersion",
    )?;
    string(&m["name"])?;
    string(&m["version"])?;
    for k in ["description", "author"] {
        check(
            m.as_object()
                .and_then(|o| o.get(k))
                .is_none_or(V::is_string),
            "invalid metadata",
        )?;
        m.as_object_mut()
            .ok_or("invalid manifest")?
            .entry(k)
            .or_insert(json!(""));
    }
    for k in ["permissions", "network", "settings"] {
        m.as_object_mut()
            .ok_or("invalid manifest")?
            .entry(k)
            .or_insert(json!([]));
    }
    m.as_object_mut()
        .ok_or("invalid manifest")?
        .entry("contributes")
        .or_insert(json!({}));
    check(m["contributes"].is_object(), "invalid contributes")?;
    for p in array(&m["permissions"])? {
        check(
            matches!(
                string(p)?,
                "notes.read" | "notes.write" | "ui" | "storage" | "network" | "process"
            ),
            "unknown permission",
        )?;
    }
    for h in array(&m["network"])? {
        host(string(h)?)?;
    }
    check(
        !has(&m["permissions"], "network") || !array(&m["network"])?.is_empty(),
        "missing host allowlist",
    )?;
    match (m.get("main"), m.get("exec")) {
        (Some(p), None) => relative(string(p)?)?,
        (None, Some(a)) => {
            check(
                has(&m["permissions"], "process") && !array(a)?.is_empty(),
                "process permission and argv required",
            )?;
            for x in array(a)? {
                string(x)?;
            }
        }
        _ => return Err("expected main or exec".into()),
    }
    let mut keys = std::collections::HashSet::new();
    for s in array(&m["settings"])? {
        check(keys.insert(string(&s["key"])?), "duplicate setting")?;
        string(&s["label"])?;
        if s["type"] == "select" {
            for o in array(&s["options"])? {
                check(array(o)?.len() == 2, "invalid option")?;
                string(&o[0])?;
                string(&o[1])?;
            }
        }
        setting(s, &s["default"])?;
    }
    for k in ["commands", "sidebarSections", "noteActions"] {
        if let Some(items) = m["contributes"].get(k) {
            for c in array(items)? {
                string(&c["id"])?;
                string(&c["title"])?;
                if let Some(p) = c.get("html") {
                    relative(string(p)?)?;
                }
            }
        }
    }
    Ok(())
}
const STATE: &str = "plugins-state.json";
fn manifest(dir: &Path, id: &str) -> Result<(V, String)> {
    let (m, hash, _) = snapshot(dir, id)?;
    Ok((m, hash))
}
fn snapshot(dir: &Path, id: &str) -> Result<(V, String, Option<String>)> {
    valid_id(id)?;
    let bytes = read(dir, &format!("{id}/plugin.json"), MB)?;
    let mut m: V = serde_json::from_slice(&bytes).map_err(err)?;
    validate(id, &mut m)?;
    let main = m["main"].as_str().map(|path| plugin_file(dir,id,path)).transpose()?;
    let mut digest = Sha256::new();
    // every part is length-prefixed so different splits of the same bytes never share a digest
    let part = |d: &mut Sha256, tag: u8, name: &[u8], data: &[u8]| {
        d.update([tag]);
        d.update((name.len() as u64).to_le_bytes());
        d.update(name);
        d.update((data.len() as u64).to_le_bytes());
        d.update(data);
    };
    part(&mut digest, 9, b"", &bytes);
    if let Some(script) = &main {
        part(&mut digest, 0, b"main", script.as_bytes());
    }
    // A process plugin's entry script is part of what the user approved: hash every file named in `exec`.
    // Fails closed: a path inside the plugin folder that exists but cannot be read (too large, unsafe) is an error.
    if let Some(args) = m["exec"].as_array() {
        for arg in args.iter().filter_map(V::as_str) {
            let rel = arg.strip_prefix("./").unwrap_or(arg);
            if rel.is_empty() || rel.starts_with('/') || rel.split('/').any(|p| p == "..") || rel.contains('\\') { continue; }
            let path = dir.join(id).join(rel);
            // no component of the path may be a link
            let mut walk = dir.join(id);
            for part in rel.split('/') {
                walk.push(part);
                if walk.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) { return Err("unsafe exec path".into()); }
            }
            let meta = match path.symlink_metadata() {
                Ok(m) => m,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue, // not a file of this plugin (e.g. an interpreter flag)
                Err(e) => return Err(format!("cannot inspect {rel}: {e}")),
            };
            check(!meta.file_type().is_symlink(), "unsafe exec path")?;
            // a directory entry point (python3 ./app runs app/__main__.py) is hashed as a whole
            if meta.is_dir() {
                tree_files(&dir.join(id), rel, &mut |name, bytes| {
                    part(&mut digest, 1, name.as_bytes(), bytes);
                })?;
                continue;
            }
            let bytes = read(dir, &format!("{id}/{rel}"), MB * 2).map_err(|e| format!("cannot read {rel}: {e}"))?;
            part(&mut digest, 1, rel.as_bytes(), &bytes);
        }
    }
    Ok((m, digest.finalize().iter().map(|b| format!("{b:02x}")).collect(), main))
}
/// Feeds every file below `rel` (a folder inside the plugin) to `sink` in a stable order, read through directory
/// handles opened with O_NOFOLLOW so a folder swapped for a link mid-scan is refused instead of followed.
/// Bounded: 500 entries, depth 16, 2 MiB per file, 16 MiB in total. Only one chain of folders is open at a time.
#[cfg(unix)]
fn tree_files(root: &Path, rel: &str, sink: &mut dyn FnMut(&str, &[u8])) -> Result<()> {
    use rustix::fs::{fstat, openat, statat, AtFlags, Dir, FileType, Mode, OFlags, CWD};
    use std::io::Read;
    use std::os::fd::OwnedFd;
    const BAD: &str = "unsafe exec path";
    struct Budget { entries: usize, bytes: u64 }
    fn walk(fd: &OwnedFd, path: &str, depth: usize, b: &mut Budget, sink: &mut dyn FnMut(&str, &[u8])) -> Result<()> {
        check(depth <= 16, "exec folder too deep")?;
        let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK;
        let mut names = Vec::new();
        for entry in Dir::read_from(fd).map_err(err)? {
            let entry = entry.map_err(err)?;
            let leaf = entry.file_name().to_str().map_err(|_| BAD.to_string())?.to_string();
            if leaf == "." || leaf == ".." { continue; }
            b.entries += 1;
            check(b.entries <= 500, "exec folder too large")?;
            names.push((leaf, entry.file_type()));
        }
        names.sort_by(|a, c| a.0.cmp(&c.0));
        for (leaf, mut kind) in names {
            if kind == FileType::Unknown { kind = FileType::from_raw_mode(statat(fd, leaf.as_str(), AtFlags::SYMLINK_NOFOLLOW).map_err(|_| BAD.to_string())?.st_mode); }
            let name = format!("{path}/{leaf}");
            match kind {
                FileType::Directory => {
                    let sub = openat(fd, leaf.as_str(), flags | OFlags::DIRECTORY, Mode::empty()).map_err(|_| BAD.to_string())?;
                    walk(&sub, &name, depth + 1, b, sink)?;
                }
                FileType::RegularFile => {
                    let f = openat(fd, leaf.as_str(), flags, Mode::empty()).map_err(|_| BAD.to_string())?;
                    check(FileType::from_raw_mode(fstat(&f).map_err(err)?.st_mode) == FileType::RegularFile, BAD)?; // not a FIFO or device
                    let mut bytes = Vec::new();
                    std::fs::File::from(f).take(MB as u64 * 2 + 1).read_to_end(&mut bytes).map_err(err)?;
                    check(bytes.len() <= MB * 2, "exec file too large")?;
                    b.bytes += bytes.len() as u64;
                    check(b.bytes <= 16 * MB as u64, "exec folder too large")?;
                    sink(&name, &bytes);
                }
                _ => return Err(BAD.into()),
            }
        }
        Ok(())
    }
    let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::DIRECTORY;
    let mut cur = openat(CWD, root, flags, Mode::empty()).map_err(err)?;
    for part in rel.split('/') {
        cur = openat(&cur, part, flags, Mode::empty()).map_err(|_| BAD.to_string())?;
    }
    walk(&cur, rel, 0, &mut Budget { entries: 0, bytes: 0 }, sink)
}
#[cfg(not(unix))]
fn tree_files(_root: &Path, _rel: &str, _sink: &mut dyn FnMut(&str, &[u8])) -> Result<()> {
    Err("folder entry points are not supported on this platform".into())
}
fn reviewed(expected: Option<&str>, current: &str) -> Result<()> {
    check(expected.is_none_or(|h| h == current), "manifest changed, review again")
}
fn approved(m: &V, hash: &str, s: &V, perm: &str) -> Result<()> {
    check(
        s["hash"] == hash
            && s["enabled"] == true
            && (perm.is_empty() || (has(&m["permissions"], perm) && has(&s["granted"], perm))),
        &format!(
            "permission denied: {}",
            if perm.is_empty() { "enabled" } else { perm }
        ),
    )
}
fn authorize(id: &str, perm: &str) -> Result<(V, String)> {
    let (m, h) = manifest(&root()?, id)?;
    approved(&m, &h, &load(&base()?, STATE)?[id], perm)?;
    Ok((m, h))
}
#[tauri::command]
pub fn plugins_dir() -> Result<String> {
    Ok(root()?.display().to_string())
}
#[tauri::command]
pub fn plugins_list(state: State<Plugins>) -> Result<Vec<V>> {
    let mut procs = state.0.lock().map_err(err)?;
    let dir = root()?;
    let mut states = load(&base()?, STATE)?;
    let mut out = vec![];
    let mut dirty = false;
    for entry in fs::read_dir(&dir).map_err(err)? {
        let e = entry.map_err(err)?;
        if e.file_type().map_err(err)?.is_file() {
            continue;
        }
        let id = e.file_name().to_string_lossy().into_owned();
        let mut row = json!({"hash":null,"id":id,"name":id,"version":"","description":"","author":"","apiVersion":null,"main":null,"exec":null,"permissions":[],"network":[],"settings":[],"contributes":{},"dir":e.path().display().to_string(),"enabled":false,"granted":[],"needsApproval":true,"error":null});
        let mut current = false;
        match manifest(&dir, &id) {
            Ok((m, h)) => {
                for k in [
                    "name",
                    "version",
                    "description",
                    "author",
                    "apiVersion",
                    "main",
                    "exec",
                    "permissions",
                    "network",
                    "settings",
                    "contributes",
                ] {
                    row[k] = m[k].clone();
                }
                let s = &states[&id];
                row["hash"] = json!(h);
                current = s["hash"] == h;
                if current {
                    row["enabled"] = json!(s["enabled"] == true);
                    row["granted"] = s["granted"].clone();
                    row["needsApproval"] = json!(false);
                }
            }
            Err(e) => row["error"] = json!(e),
        }
        if !current {
            procs.remove(&id);
            dirty |= states
                .as_object_mut()
                .ok_or("invalid state")?
                .remove(&id)
                .is_some();
        }
        out.push(row);
    }
    // A removed plugin must not keep running or inherit approval on reinstall.
    let saved = states.as_object_mut().ok_or("invalid state")?;
    saved.retain(|id, _| {
        let present = out.iter().any(|row| row["id"] == *id);
        if !present {
            procs.remove(id);
            dirty = true;
        }
        present
    });
    if dirty {
        save(&base()?, STATE, &states)?;
    }
    Ok(out)
}
#[tauri::command]
pub fn plugins_set_state(
    state: State<Plugins>,
    id: String,
    enabled: bool,
    granted: Vec<String>,
    expected_hash: Option<String>,
) -> Result<()> {
    let mut procs = state.0.lock().map_err(err)?;
    let (m, h) = manifest(&root()?, &id)?;
    reviewed(expected_hash.as_deref(), &h)?;
    if !enabled { procs.remove(&id); }
    for p in &granted {
        check(
            has(&m["permissions"], p),
            &format!("permission denied: {p}"),
        )?;
    }
    let dir = base()?;
    let mut states = load(&dir, STATE)?;
    let next = json!({"enabled":enabled,"hash":h,"granted":granted});
    if states[&id] != next {
        procs.remove(&id);
    }
    states[&id] = next;
    save(&dir, STATE, &states)
}
#[tauri::command]
pub fn plugins_read_file(id: String, path: String) -> Result<String> {
    authorize(&id, "")?;
    plugin_file(&root()?, &id, &path)
}

fn plugin_file(dir: &Path, id: &str, path: &str) -> Result<String> {
    relative(path)?;
    String::from_utf8(read(dir, &format!("{id}/{path}"), 2 * MB)?).map_err(err)
}

fn plugin_main(base: &Path, id: &str) -> Result<String> {
    let dir = directory(base, "plugins")?;
    let (m, hash, main) = snapshot(&dir, id)?;
    approved(&m, &hash, &load(base, STATE)?[id], "")?;
    main.ok_or_else(|| "missing main".into())
}

fn frame_request(
    path: &str,
    base: impl FnOnce() -> Result<PathBuf>,
) -> (u16, &'static str, String) {
    const JS: &str = "text/javascript";
    let missing = (404, "text/html", String::new());
    let Some((id, file)) = path.strip_prefix('/').and_then(|p| p.split_once('/')) else {
        return missing;
    };
    if valid_id(id).is_err() {
        return missing;
    }
    match file {
        "frame.html" => (200, "text/html", r#"<!doctype html><meta charset="utf-8"><script src="boot.js"></script><script src="main.js"></script>"#.into()),
        "boot.js" => (200, JS, include_str!("../../web/plugin-boot.js").into()),
        "main.js" => match base().and_then(|dir| plugin_main(&dir, id)) {
            Ok(body) => (200, JS, body),
            Err(_) => (403, JS, String::new()),
        },
        _ => missing,
    }
}

pub fn protocol_response(request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{HeaderValue, Method, Response, StatusCode};
    let uri = request.uri();
    let path = match (request.method(), uri.scheme_str(), uri.host()) {
        (&Method::GET, Some("plugin"), Some("localhost"))
        | (&Method::GET, Some("http"), Some("plugin.localhost")) => uri.path(),
        _ => "",
    };
    let (status, mime, body) = frame_request(path, base);
    let mut response = Response::new(body.into_bytes());
    *response.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::NOT_FOUND);
    let headers = response.headers_mut();
    headers.insert("content-type", HeaderValue::from_static(mime));
    headers.insert("content-security-policy", HeaderValue::from_static("default-src 'none'; script-src plugin: http://plugin.localhost; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("cache-control", HeaderValue::from_static("no-store"));
    response
}
fn storage(state: &Plugins, id: String, key: String, change: Option<Option<V>>) -> Result<V> {
    let _guard = state.0.lock().map_err(err)?;
    authorize(&id, "storage")?;
    let dir = directory(&base()?, "plugin-data")?;
    let file = format!("{id}.json");
    let mut data = load(&dir, &file)?;
    match change {
        None => return Ok(data[&key].clone()),
        Some(Some(v)) => data[&key] = v,
        Some(None) => {
            data.as_object_mut().ok_or("invalid storage")?.remove(&key);
        }
    }
    save(&dir, &file, &data)?;
    Ok(V::Null)
}
#[tauri::command]
pub fn plugins_storage_get(state: State<Plugins>, id: String, key: String) -> Result<V> {
    storage(&state, id, key, None)
}
#[tauri::command]
pub fn plugins_storage_set(state: State<Plugins>, id: String, key: String, value: V) -> Result<()> {
    storage(&state, id, key, Some(Some(value))).map(drop)
}
#[tauri::command]
pub fn plugins_storage_delete(state: State<Plugins>, id: String, key: String) -> Result<()> {
    storage(&state, id, key, Some(None)).map(drop)
}
fn settings(state: &Plugins, id: String, change: Option<(String, V)>) -> Result<V> {
    let _guard = state.0.lock().map_err(err)?;
    let (m, _) = authorize(&id, "")?;
    let dir = directory(&base()?, "plugin-settings")?;
    let file = format!("{id}.json");
    let data = load(&dir, &file)?;
    let mut out = json!({});
    let schema = array(&m["settings"])?;
    for s in schema {
        let k = string(&s["key"])?;
        out[k] = if setting(s, &data[k]).is_ok() {
            data[k].clone()
        } else {
            s["default"].clone()
        };
    }
    if let Some((key, value)) = change {
        let s = schema
            .iter()
            .find(|s| s["key"] == key)
            .ok_or("unknown setting")?;
        setting(s, &value)?;
        out[&key] = value;
        save(&dir, &file, &out)?;
    }
    Ok(out)
}
#[tauri::command]
pub fn plugins_settings_get(state: State<Plugins>, id: String) -> Result<V> {
    settings(&state, id, None)
}
#[tauri::command]
pub fn plugins_settings_set(
    state: State<Plugins>,
    id: String,
    key: String,
    value: V,
) -> Result<()> {
    settings(&state, id, Some((key, value))).map(drop)
}

fn allowed(url: &str, hosts: &V) -> Result<tauri::Url> {
    let denied = "permission denied: network";
    let u = tauri::Url::parse(url).map_err(|_| denied)?;
    let h = u.host_str().ok_or(denied)?;
    let raw = url
        .split_once("://")
        .ok_or(denied)?
        .1
        .split(['/', '?', '#'])
        .next()
        .ok_or(denied)?;
    check(
        !url.chars().any(|c| c.is_control() || c == '\\')
            && !raw.contains('@')
            && raw
                .split(':')
                .next()
                .is_some_and(|s| s.eq_ignore_ascii_case(h))
            && u.username().is_empty()
            && u.password().is_none()
            && (u.scheme() == "https"
                || (u.scheme() == "http" && matches!(h, "localhost" | "127.0.0.1")))
            && host(h).is_ok()
            && array(hosts)?
                .iter()
                .any(|x| x.as_str().is_some_and(|s| s.eq_ignore_ascii_case(h))),
        denied,
    )?;
    Ok(u)
}
#[tauri::command]
pub async fn plugins_fetch(
    id: String,
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> Result<V> {
    tauri::async_runtime::spawn_blocking(move || {
        let (m, _) = authorize(&id, "network")?;
        let u = allowed(&url, &m["network"])?;
        let method = reqwest::Method::from_bytes(method.as_deref().unwrap_or("GET").as_bytes())
            .map_err(err)?;
        check(
            method != reqwest::Method::CONNECT,
            "permission denied: network",
        )?;
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(err)?;
        let mut request = client.request(method, u);
        for (k, v) in headers.unwrap_or_default() {
            check(
                !matches!(
                    k.to_ascii_lowercase().as_str(),
                    "host"
                        | "content-length"
                        | "transfer-encoding"
                        | "connection"
                        | "upgrade"
                        | "proxy-authorization"
                ),
                "permission denied: network",
            )?;
            request = request.header(k, v);
        }
        if let Some(b) = body {
            check(b.len() <= 5 * MB, "size limit exceeded")?;
            request = request.body(b);
        }
        let response = request.send().map_err(err)?;
        let status = response.status().as_u16();
        let headers: HashMap<_, _> = response
            .headers()
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or_default().to_owned()))
            .collect();
        let bytes = bounded(response, 5 * MB)?;
        Ok(json!({"status":status,"headers":headers,"body":String::from_utf8_lossy(&bytes)}))
    })
    .await
    .map_err(err)?
}
fn scaffold(dir: &Path, id: &str, name: &str) -> Result<String> {
    valid_id(id)?;
    check(!name.trim().is_empty(), "missing name")?;
    let m = json!({"id":id,"name":name,"version":"1.0.0","apiVersion":1,"main":"main.js","permissions":["ui"],"settings":[{"key":"greeting","label":"Greeting","type":"text","default":"Hello!"}],"contributes":{"commands":[{"id":"hello","title":"Say hello"}]}});
    let p = dir.join(id);
    fs::create_dir(&p).map_err(err)?;
    crate::files::write(
        dir,
        &p.join("main.js"),
        br#"ui.addCommand({ id: "hello", title: "Say hello", async run() {
  const { greeting } = await settings.get();
  await ui.toast(greeting);
}});
"#,
        true,
    )
    .map_err(err)?;
    crate::files::write(
        dir,
        &p.join("plugin.json"),
        &serde_json::to_vec(&m).map_err(err)?,
        true,
    )
    .map_err(err)?;
    Ok(p.display().to_string())
}
#[tauri::command]
pub fn plugins_scaffold(id: String, name: String) -> Result<String> {
    scaffold(&root()?, &id, &name)
}
type Pending = Arc<Mutex<HashMap<u64, mpsc::Sender<Result<V>>>>>;
struct Process {
    child: Child,
    input: mpsc::SyncSender<Vec<u8>>,
    pending: Pending,
    hash: String,
    next: u64,
    initialized: bool,
}
// A grandchild can keep stdout open after the plugin exits. Observe exit
// without reaping so Drop still owns the process group ID when it signals it.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn wait_exit(pid: u32) -> bool {
    loop {
        let mut info = std::mem::MaybeUninit::<libc::siginfo_t>::uninit();
        // SAFETY: waitid writes to a valid siginfo buffer; no contents are read.
        if unsafe {
            libc::waitid(
                libc::P_PID,
                pid as libc::id_t,
                info.as_mut_ptr(),
                libc::WEXITED | libc::WNOWAIT,
            )
        } == 0
        {
            return true;
        }
        if std::io::Error::last_os_error().kind() != std::io::ErrorKind::Interrupted {
            return false;
        }
    }
}
impl Drop for Process {
    fn drop(&mut self) {
        #[cfg(unix)]
        // SAFETY: the child owns a separate process group and has not been reaped.
        unsafe {
            libc::kill(-(self.child.id() as i32), libc::SIGKILL);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Ok(mut calls) = self.pending.lock() {
            calls.clear();
        }
    }
}
pub fn shutdown(app: &AppHandle) {
    if let Ok(mut procs) = app.state::<Plugins>().0.lock() {
        procs.clear();
    }
}
fn lines(r: impl Read, mut receive: impl FnMut(&[u8])) {
    let mut reader = BufReader::new(r);
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader
            .by_ref()
            .take((MB + 1) as u64)
            .read_until(b'\n', &mut line)
        {
            Ok(n) if n > 0 && n <= MB => receive(&line),
            _ => break,
        }
    }
}
fn required_permission(method: &str) -> Result<&'static str> {
    match method {
        "log" => Ok("process"),
        "toast" => Ok("ui"),
        "notes.list" | "notes.search" | "notes.read" => Ok("notes.read"),
        "notes.create" | "notes.append" | "notes.update" | "notes.move" | "notes.trash"
        | "notes.setTags" => Ok("notes.write"),
        "storage.get" | "storage.set" | "storage.delete" => Ok("storage"),
        _ => Err("unknown method".into()),
    }
}

fn finish_init(procs: &mut HashMap<String, Process>, id: &str, identity: &Pending, ok: bool) {
    if let Some(p) = procs.get_mut(id) {
        if Arc::ptr_eq(&p.pending, identity) && !p.initialized {
            if ok { p.initialized = true; } else { procs.remove(id); }
        }
    }
}

#[tauri::command]
pub fn plugins_proc_start(app: AppHandle, state: State<Plugins>, id: String) -> Result<()> {
    let mut procs = state.0.lock().map_err(err)?;
    let (m, hash) = authorize(&id, "process")?;
    let argv = array(&m["exec"])?
        .iter()
        .map(string)
        .collect::<Result<Vec<_>>>()?;
    let mut cmd = Command::new(argv.first().ok_or("missing executable")?);
    cmd.args(&argv[1..])
        .current_dir(root()?.join(&id))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    procs.remove(&id);
    let (input, rx) = mpsc::sync_channel::<Vec<u8>>(16);
    let pending = Pending::default();
    let mut p = Process {
        child: cmd.spawn().map_err(err)?,
        input,
        pending: pending.clone(),
        hash,
        next: 0,
        initialized: false,
    };
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let pid = p.child.id();
        let owner = app.clone();
        let key = id.clone();
        let identity = pending.clone();
        std::thread::Builder::new()
            .spawn(move || {
                if wait_exit(pid) {
                    if let Ok(mut map) = owner.state::<Plugins>().0.lock() {
                        if map
                            .get(&key)
                            .is_some_and(|p| Arc::ptr_eq(&p.pending, &identity))
                        {
                            map.remove(&key);
                        }
                    }
                }
            })
            .map_err(err)?;
    }
    // Also cover a caller that never sends initialize or abandons its future.
    let owner = app.clone();
    let key = id.clone();
    let identity = pending.clone();
    std::thread::Builder::new().spawn(move || {
        std::thread::sleep(Duration::from_secs(35));
        if let Ok(mut map) = owner.state::<Plugins>().0.lock() {
            finish_init(&mut map, &key, &identity, false);
        }
    }).map_err(err)?;
    let mut stdin = p.child.stdin.take().ok_or("missing stdin")?;
    let stdout = p.child.stdout.take().ok_or("missing stdout")?;
    let stderr = p.child.stderr.take().ok_or("missing stderr")?;
    std::thread::Builder::new()
        .spawn(move || {
            for line in rx {
                if stdin.write_all(&line).is_err() {
                    break;
                }
            }
        })
        .map_err(err)?;
    let logger = app.clone();
    let plugin = id.clone();
    std::thread::Builder::new()
        .spawn(move || {
            lines(stderr, |line| {
                let _ = logger.emit(
                    "plugin-log",
                    json!({"id":plugin,"line":String::from_utf8_lossy(line).trim_end()}),
                );
            })
        })
        .map_err(err)?;
    let plugin = id.clone();
    std::thread::Builder::new()
        .spawn(move || {
            lines(stdout, |line| {
                let Ok(msg) = serde_json::from_slice::<V>(line) else {
                    return;
                };
                if msg["jsonrpc"] != "2.0" {
                    return;
                }
                if let Some(method) = msg["method"].as_str() {
                    let state = app.state::<Plugins>();
                    let Ok(procs) = state.0.lock() else { return };
                    let Some(active) = procs.get(&plugin).filter(|p| Arc::ptr_eq(&p.pending,&pending)) else { return };
                    let Ok((manifest,hash)) = authorize(&plugin,"process") else { return };
                    if active.hash != hash { return }
                    let permission = required_permission(method).and_then(|perm| {
                        let states = load(&base()?,STATE)?;
                        approved(&manifest,&hash,&states[&plugin],perm)
                    });
                    if let Err(message) = permission {
                        if let Some(n) = msg.get("id").filter(|n| n.is_number() || n.is_string()) {
                            let mut reply=json!({"jsonrpc":"2.0","id":n,"error":{"code":-32000,"message":message}}).to_string().into_bytes();
                            reply.push(b'\n');
                            if reply.len()<=MB { let _=active.input.try_send(reply); }
                        }
                        return
                    }
                    drop(procs);
                    let mut event = json!({"id":plugin,"method":method,"params":msg["params"]});
                    if let Some(n) = msg.get("id") {
                        event["requestId"] = n.clone();
                    }
                    let _ = app.emit("plugin-proc", event);
                } else if let Some(n) = msg["id"].as_u64() {
                    if let Some(tx) = pending.lock().ok().and_then(|mut calls| calls.remove(&n)) {
                        let _ = tx.send(if msg["error"].is_null() && msg.get("result").is_some() {
                            Ok(msg["result"].clone())
                        } else {
                            Err(msg["error"].to_string())
                        });
                    }
                }
            });
            if let Ok(mut procs) = app.state::<Plugins>().0.lock() {
                if procs
                    .get(&plugin)
                    .is_some_and(|p| Arc::ptr_eq(&p.pending, &pending))
                {
                    procs.remove(&plugin);
                }
            }
        })
        .map_err(err)?;
    procs.insert(id, p);
    Ok(())
}
#[tauri::command]
pub async fn plugins_proc_call(
    state: State<'_, Plugins>,
    id: String,
    method: String,
    params: V,
) -> Result<V> {
    let (rx, pending, n) = {
        let mut procs = state.0.lock().map_err(err)?;
        let (_, hash) = authorize(&id, "process")?;
        let p = procs.get_mut(&id).ok_or("plugin not running")?;
        check(hash == p.hash, "permission denied: process")?;
        let mut msg = json!({"jsonrpc":"2.0","method":method,"params":params});
        let notification = method == "event" || method == "$response";
        if method == "$response" {
            msg = json!({"jsonrpc":"2.0","id":params["id"]});
            if let Some(e) = params.get("error") {
                msg["error"] = e.clone()
            } else {
                msg["result"] = params["result"].clone()
            }
        }
        p.next = p.next.checked_add(1).ok_or("request limit")?;
        let n = p.next;
        if !notification {
            msg["id"] = json!(n);
        }
        let mut bytes = serde_json::to_vec(&msg).map_err(err)?;
        bytes.push(b'\n');
        check(bytes.len() <= MB, "size limit exceeded")?;
        let (tx, rx) = mpsc::channel();
        let mut calls = p.pending.lock().map_err(err)?;
        check(calls.len() < 128, "too many calls")?;
        p.input.try_send(bytes).map_err(err)?;
        if notification {
            return Ok(V::Null);
        }
        calls.insert(n, tx);
        (rx, p.pending.clone(), n)
    };
    let identity = pending.clone();
    let reply = tauri::async_runtime::spawn_blocking(move || {
        let result = rx.recv_timeout(Duration::from_secs(30));
        pending.lock().map_err(err)?.remove(&n);
        result.map_err(err)?
    })
    .await
    .map_err(err)?;
    if method == "initialize" {
        let mut map = state.0.lock().map_err(err)?;
        finish_init(&mut map, &id, &identity, reply.is_ok());
    }
    reply
}
#[tauri::command]
pub fn plugins_proc_stop(state: State<Plugins>, id: String) -> Result<()> {
    let mut procs = state.0.lock().map_err(err)?;
    let permission = authorize(&id, "process");
    // Always clean up even when the manifest was revoked or removed.
    procs.remove(&id);
    permission?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn example() -> V {
        json!({"id":"example","name":"Example","version":"1.0.0","apiVersion":1,"main":"main.js","permissions":["storage"]})
    }
    #[test]
    fn exec_script_is_part_of_the_approval_hash() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("proc");
        fs::create_dir_all(&p).unwrap();
        let mut m = example();
        m["id"] = json!("proc");
        m.as_object_mut().unwrap().remove("main");
        m["exec"] = json!(["python3", "./main.py"]);
        m["permissions"] = json!(["process"]);
        fs::write(p.join("plugin.json"), serde_json::to_vec(&m).unwrap()).unwrap();
        fs::write(p.join("main.py"), "print(1)").unwrap();
        let first = snapshot(d.path(), "proc").unwrap().1;
        fs::write(p.join("main.py"), "print(2)").unwrap();
        assert_ne!(first, snapshot(d.path(), "proc").unwrap().1);
    }

    #[test]
    fn exec_directory_entry_point_is_hashed() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("proc");
        fs::create_dir_all(p.join("app")).unwrap();
        let mut m = example();
        m["id"] = json!("proc");
        m.as_object_mut().unwrap().remove("main");
        m["exec"] = json!(["python3", "./app"]);
        m["permissions"] = json!(["process"]);
        fs::write(p.join("plugin.json"), serde_json::to_vec(&m).unwrap()).unwrap();
        fs::write(p.join("app/__main__.py"), "print(1)").unwrap();
        let first = snapshot(d.path(), "proc").unwrap().1;
        fs::write(p.join("app/__main__.py"), "print(2)").unwrap();
        assert_ne!(first, snapshot(d.path(), "proc").unwrap().1);
    }

    #[test]
    fn manifests() {
        validate("example", &mut example()).unwrap();
        for (k, v) in [
            ("main", json!("../x")),
            ("apiVersion", json!(2)),
            ("permissions", json!(["network"])),
            ("permissions", json!(["unknown"])),
            ("exec", json!(["python"])),
            (
                "settings",
                json!([{"key":"x","type":"number","label":"X","default":false}]),
            ),
        ] {
            let mut m = example();
            m[k] = v;
            assert!(validate("example", &mut m).is_err(), "{k}");
        }
        assert!(validate("wrong", &mut example()).is_err());
    }
    #[test]
    fn traversal() {
        for p in [
            "../secret",
            "a/../b",
            "/etc/passwd",
            "C:\\file",
            "a//b",
            "a\\..\\b",
            "./x",
            "",
        ] {
            assert!(relative(p).is_err());
            assert!(valid_id(p).is_err());
        }
    }
    #[cfg(unix)]
    #[test]
    fn linked_root_and_hard_link() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        fs::write(dir.join("secret"), b"x").unwrap();
        std::os::unix::fs::symlink(dir, dir.join("root")).unwrap();
        assert!(read(&dir.join("root"), "secret", 10).is_err());
        fs::hard_link(dir.join("secret"), dir.join("alias")).unwrap();
        assert!(read(dir, "alias", 10).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn symlink_escape() {
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("x"), "secret").unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join("link")).unwrap();
        assert!(read(d.path(), "link/x", MB).is_err());
    }
    #[test]
    fn permissions() {
        assert_eq!(required_permission("notes.read").unwrap(), "notes.read");
        assert_eq!(required_permission("notes.trash").unwrap(), "notes.write");
        assert!(required_permission("plugins_set_state").is_err());
        let mut s = json!({"enabled":true,"hash":"h","granted":["network"]});
        for p in ["storage", "network"] {
            assert_eq!(
                approved(&example(), "h", &s, p),
                Err(format!("permission denied: {p}"))
            );
        }
        s["granted"] = json!(["storage"]);
        approved(&example(), "h", &s, "storage").unwrap();
        s["enabled"] = json!(false);
        assert!(approved(&example(), "h", &s, "storage").is_err());
    }
    #[test]
    fn allowlist() {
        let hosts = json!(["api.example.com", "localhost", "127.0.0.1"]);
        for u in [
            "https://API.example.com/path",
            "http://localhost:3000",
            "http://127.0.0.1",
        ] {
            allowed(u, &hosts).unwrap();
        }
        for u in [
            "http://api.example.com",
            "https://api.example.com.fake",
            "https://fake.api.example.com",
            "https://api.example.com@evil.com",
            "https://evil@api.example.com",
            "https://@api.example.com",
            "http://127.1",
            "https://2130706433",
            "https://[::1]",
            "https://127.0.0.1.evil",
            "https://%61pi.example.com",
            "https://api.example.com.",
        ] {
            assert!(allowed(u, &hosts).is_err(), "{u}");
        }
        for h in ["::1", "[::1]", "0x7f000001", "8.8.8.8", "*.example.com"] {
            assert!(host(h).is_err());
        }
    }
    #[test]
    fn protocol_headers_and_methods() {
        for (method, url, status, mime) in [
            (
                "GET",
                "plugin://localhost/example/frame.html",
                200,
                "text/html",
            ),
            (
                "GET",
                "http://plugin.localhost/example/boot.js",
                200,
                "text/javascript",
            ),
            (
                "POST",
                "plugin://localhost/example/frame.html",
                404,
                "text/html",
            ),
            ("GET", "plugin://other/example/frame.html", 404, "text/html"),
        ] {
            let request = tauri::http::Request::builder()
                .method(method)
                .uri(url)
                .body(Vec::new())
                .unwrap();
            let response = protocol_response(&request);
            assert_eq!(response.status(), status);
            let headers = response.headers();
            assert_eq!(headers["content-type"], mime);
            assert_eq!(headers["cache-control"], "no-store");
            assert_eq!(headers["x-content-type-options"], "nosniff");
            assert!(headers["content-security-policy"]
                .to_str()
                .unwrap()
                .contains("script-src plugin: http://plugin.localhost;"));
        }
    }

    #[test]
    fn frame_routes() {
        let d = tempfile::tempdir().unwrap();
        let base = d.path();
        let dir = directory(base, "plugins").unwrap();
        scaffold(&dir, "example", "Example").unwrap();
        let (_, hash) = manifest(&dir, "example").unwrap();
        let get = |path| frame_request(path, || Ok(base.to_owned()));
        for path in [
            "/../main.js",
            "/example/../main.js",
            "/example/%2e%2e/main.js",
            "/example/plugin.json",
        ] {
            assert_eq!(get(path).0, 404);
        }
        for (enabled, approved_hash) in [
            (false, hash.as_str()),
            (true, "changed"),
            (true, hash.as_str()),
        ] {
            save(
                base,
                STATE,
                &json!({"example":{"enabled":enabled,"hash":approved_hash}}),
            )
            .unwrap();
            let response = get("/example/main.js");
            if enabled && approved_hash == hash {
                assert_eq!(
                    response,
                    (
                        200,
                        "text/javascript",
                        fs::read_to_string(dir.join("example/main.js")).unwrap()
                    )
                );
            } else {
                assert_eq!(response, (403, "text/javascript", String::new()));
            }
        }
    }

    #[test]
    fn script_change_requires_review() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        scaffold(dir,"example","Example").unwrap();
        let (_,old) = manifest(dir,"example").unwrap();
        fs::write(dir.join("example/main.js"),"changed").unwrap();
        let (_,new) = manifest(dir,"example").unwrap();
        assert_eq!(reviewed(Some(&old),&new).unwrap_err(),"manifest changed, review again");
        reviewed(None,&new).unwrap();
        reviewed(Some(&new),&new).unwrap();
    }
    #[test]
    fn scaffold_and_manifest_change() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        scaffold(dir, "example", "Example").unwrap();
        assert!(scaffold(dir, "example", "Overwrite").is_err());
        let (m, h) = manifest(dir, "example").unwrap();
        assert_eq!(m["settings"][0]["key"], "greeting");
        assert_eq!(m["contributes"]["commands"][0]["id"], "hello");
        assert!(!read(dir, "example/main.js", 2 * MB).unwrap().is_empty());
        let s = json!({"hash":h,"enabled":true,"granted":["ui"]});
        approved(&m, &h, &s, "ui").unwrap();
        let mut file = fs::OpenOptions::new()
            .append(true)
            .open(dir.join("example/plugin.json"))
            .unwrap();
        file.write_all(b" ").unwrap();
        let (m, h) = manifest(dir, "example").unwrap();
        assert!(approved(&m, &h, &s, "ui").is_err());
    }
    #[test]
    fn storage_limit() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        let v = json!({"x":"a".repeat(MB-8)});
        save(dir, "data.json", &v).unwrap();
        assert!(save(dir, "data.json", &json!({"x":"a".repeat(MB)})).is_err());
        assert_eq!(load(dir, "data.json").unwrap(), v);
        fs::write(dir.join("data.json"), vec![b' '; MB + 1]).unwrap();
        assert!(load(dir, "data.json").is_err());
    }
    #[test]
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn failed_init_reaps_only_original_child() {
        use std::os::unix::process::CommandExt;
        let child = Command::new("/bin/sleep").arg("60").process_group(0).spawn().unwrap();
        let pid = child.id();
        let pending = Pending::default();
        let mut map = HashMap::from([("test".into(), Process {
            child, input: mpsc::sync_channel(1).0, pending: pending.clone(),
            hash: String::new(), next: 0, initialized: false,
        })]);
        finish_init(&mut map,"test",&Pending::default(),false);
        assert!(map.contains_key("test"));
        finish_init(&mut map,"test",&pending,false);
        assert!(map.is_empty());
        assert!(!wait_exit(pid));
    }
    #[test]
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn exit_without_pipe_eof() {
        use std::os::unix::process::CommandExt;
        let child = Command::new("/bin/sh")
            .args(["-c", "sleep 5 & exit 0"])
            .stdout(Stdio::piped())
            .process_group(0)
            .spawn()
            .unwrap();
        let pid = child.id();
        let p = Process {
            child,
            input: mpsc::sync_channel(1).0,
            pending: Pending::default(),
            hash: String::new(),
            next: 0,
        initialized: false,
        };
        assert!(wait_exit(pid));
        drop(p);
        assert!(!wait_exit(pid));
    }
    #[test]
    fn line_limit() {
        let mut count = 0;
        lines(format!("ok\n{}\n", "x".repeat(MB)).as_bytes(), |_| {
            count += 1
        });
        assert_eq!(count, 1);
    }
}
