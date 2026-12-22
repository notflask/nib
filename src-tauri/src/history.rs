use crate::{check, err, files, md, with, App};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::State;

pub fn config() -> io::Result<PathBuf> {
    let root = crate::config_file()
        .ok_or(io::ErrorKind::NotFound)?
        .with_file_name("revisions");
    fs::create_dir_all(&root)?;
    if crate::paths::linked(&root) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(root)
}
pub fn hash(p: &Path) -> String {
    Sha256::digest(p.as_os_str().as_encoded_bytes())
        .iter()
        .fold(String::new(), |mut s, b| {
            use std::fmt::Write;
            write!(s, "{b:02x}").unwrap();
            s
        })
}
pub fn read(root: &Path, path: &Path) -> io::Result<String> {
    let mut s = String::new();
    files::read(root, path)?
        .take(33554433)
        .read_to_string(&mut s)?;
    if s.len() > 33554432 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(s)
}
fn identity(root: &Path, path: &Path) -> io::Result<String> {
    let key = root.join("keys").join(hash(path));
    match read(root, &key) {
        Ok(id) if id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()) => Ok(id),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let mut bytes = [0; 16];
            getrandom::fill(&mut bytes).map_err(|_| io::ErrorKind::Other)?;
            let id = format!("{:032x}", u128::from_le_bytes(bytes));
            files::write(root, &key, id.as_bytes(), true)?;
            Ok(id)
        }
        _ => Err(io::ErrorKind::InvalidData.into()),
    }
}
pub fn moved(old: &Path, new: &Path) {
    crate::suggest::moved(old, new);
    if cfg!(test) {
        return;
    }
    report((|| {
        let root = config()?;
        let id = identity(&root, old)?;
        let keys = root.join("keys");
        files::write(&root, &keys.join(hash(new)), id.as_bytes(), false)?;
        if old != new {
            fs::remove_file(keys.join(hash(old)))?
        }
        Ok(())
    })())
}
pub fn report(result: io::Result<()>) {
    if let Err(e) = result {
        eprintln!("history: {e}")
    }
}
fn list(dir: &Path) -> io::Result<Vec<u64>> {
    if crate::paths::linked(dir) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    if !dir.try_exists()? {
        return Ok(vec![]);
    }
    let mut dates: Vec<u64> = fs::read_dir(dir)?
        .filter_map(|e| e.ok()?.file_name().to_str()?.parse().ok())
        .collect();
    dates.sort_unstable_by(|a, b| b.cmp(a));
    Ok(dates)
}
fn expired(dates: &[u64]) -> Vec<u64> {
    let mut days = HashSet::new();
    dates
        .iter()
        .skip(50)
        .copied()
        .filter(|d| !days.insert(d / 86400000) || days.len() > 365)
        .collect()
}
fn snapshot(root: &Path, id: &str, body: &str) -> io::Result<()> {
    let dir = root.join(id);
    let mut dates = list(&dir)?;
    let last = dates.first().copied().unwrap_or_default();
    if last != 0 && read(root, &dir.join(last.to_string()))? == body {
        return Ok(());
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let date = now.max(last.saturating_add(1));
    files::write(root, &dir.join(date.to_string()), body.as_bytes(), true)?;
    dates.insert(0, date);
    for d in expired(&dates) {
        fs::remove_file(dir.join(d.to_string()))?
    }
    Ok(())
}

type Queue = HashMap<String, (Instant, String)>;
static QUEUE: LazyLock<Mutex<Queue>> = LazyLock::new(|| {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_millis(250));
        QUEUE.lock().unwrap().retain(|id, (t, s)| {
            if t.elapsed() < Duration::from_secs(5) {
                return true;
            }
            report(config().and_then(|r| snapshot(&r, id, s)));
            false
        });
    });
    Mutex::default()
});

// Preserve the final edit when the app exits before its idle deadline.
pub fn flush() {
    for (id, (_, body)) in QUEUE.lock().unwrap().drain() {
        report(config().and_then(|root| snapshot(&root, &id, &body)));
    }
}

/// Records `body` as a history entry right away, before a bulk operation overwrites it.
pub fn checkpoint(path: &Path, body: &str) -> io::Result<()> {
    if cfg!(test) {
        return Ok(());
    }
    let root = config()?;
    let id = identity(&root, path)?;
    let mut queue = QUEUE.lock().unwrap();
    snapshot(&root, &id, body)?;
    queue.remove(&id);
    Ok(())
}

pub fn changed(vault: &Path, path: &Path, old: &str, new: &str) -> io::Result<()> {
    if cfg!(test) || old == new {
        return Ok(());
    }
    let root = config()?;
    let id = identity(&root, path)?;
    let mut queue = QUEUE.lock().unwrap();
    if !root.join(&id).exists() {
        snapshot(&root, &id, old)?
    }
    queue.insert(id, (Instant::now(), new.to_owned()));
    drop(queue);
    let delta = md::tasks(new).0.saturating_sub(md::tasks(old).0);
    if delta > 0 {
        let p = root.join(format!("activity-{}", hash(vault)));
        let mut log = activity(&root, &p)?;
        let hour = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()
            / 3600;
        *log.entry(hour).or_default() += delta;
        files::write(&root, &p, &serde_json::to_vec(&log)?, false)?;
    }
    Ok(())
}
fn activity(root: &Path, p: &Path) -> io::Result<BTreeMap<u64, usize>> {
    if !p.try_exists()? {
        return Ok(BTreeMap::new());
    }
    Ok(serde_json::from_str(&read(root, p)?)?)
}
#[tauri::command]
pub fn activity_log(app: State<App>) -> Result<BTreeMap<u64, usize>, String> {
    with(&app, |v| {
        let root = config().map_err(err)?;
        activity(&root, &root.join(format!("activity-{}", hash(&v.root)))).map_err(err)
    })
}
/// Keeps the note's saved text as a version now, before the editor replaces it with an older one.
#[tauri::command]
pub fn history_checkpoint(app: State<App>, id: usize) -> Result<(), String> {
    with(&app, |v| {
        check(v, id)?;
        let n = &v.notes[id];
        checkpoint(&n.path, &n.body).map_err(err)
    })
}
fn diff(old: &str, new: &str) -> Vec<(char, String)> {
    use similar::{ChangeTag, TextDiff};
    TextDiff::configure()
        .timeout(Duration::from_millis(150))
        .diff_lines(old, new)
        .iter_all_changes()
        .map(|c| {
            (
                match c.tag() {
                    ChangeTag::Insert => '+',
                    ChangeTag::Delete => '-',
                    _ => ' ',
                },
                c.value().into(),
            )
        })
        .collect()
}
#[tauri::command]
pub async fn history(
    app: State<'_, App>,
    id: usize,
    date: Option<u64>,
    restore: bool,
) -> Result<serde_json::Value, String> {
    with(&app, |v| {
        check(v, id)?;
        let n = &v.notes[id];
        let root = config().map_err(err)?;
        let key = identity(&root, &n.path).map_err(err)?;
        let dir = root.join(&key);
        let Some(date) = date else {
            return Ok(serde_json::json!(list(&dir).map_err(err)?));
        };
        let body = read(&root, &dir.join(date.to_string())).map_err(err)?;
        if !restore {
            return Ok(serde_json::json!(diff(&body, &n.body)));
        }
        {
            let mut q = QUEUE.lock().unwrap();
            snapshot(&root, &key, &n.body).map_err(err)?;
            q.remove(&key);
        }
        // Apply through the normal guarded save, without counting restored
        // checkboxes as newly completed tasks.
        let old = std::mem::replace(&mut v.notes[id].body, body);
        v.save(id)
            .inspect_err(|_| v.notes[id].body = old)
            .map_err(err)?;
        QUEUE
            .lock()
            .unwrap()
            .insert(key, (Instant::now(), v.notes[id].body.clone()));
        Ok(serde_json::Value::Null)
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retention() {
        let dates: Vec<_> = (1..=100).rev().collect();
        assert_eq!(expired(&dates), (1..50).rev().collect::<Vec<_>>());
        let days: Vec<_> = (1..=420).rev().map(|d| d * 86400000).collect();
        assert_eq!(expired(&days).len(), 5);
        let dir = tempfile::tempdir().unwrap();
        for s in ["a", "b", "b"] {
            snapshot(dir.path(), "x", s).unwrap()
        }
        assert_eq!(list(&dir.path().join("x")).unwrap().len(), 2)
    }
    #[test]
    fn line_changes() {
        assert_eq!(
            diff("a\nb", "a\nc"),
            vec![(' ', "a\n".into()), ('-', "b".into()), ('+', "c".into())]
        )
    }
}
