use super::*;

// Match the Unix digest order and enforce the same limits before allocating.
pub(super) fn tree_files(root: &Path, rel: &str, sink: &mut dyn FnMut(&str, &[u8])) -> Result<()> {
    fn walk(
        root: &Path,
        rel: &str,
        depth: usize,
        remaining: &mut (usize, usize),
        sink: &mut dyn FnMut(&str, &[u8]),
    ) -> Result<()> {
        check(depth <= 16, "exec folder too deep")?;
        relative(rel)?;
        let dir = root.join(rel);
        #[cfg(windows)]
        let _parents = crate::paths::guard(root, &dir.join("probe"), false).map_err(err)?;
        let mut names = Vec::new();
        for entry in fs::read_dir(dir).map_err(err)? {
            remaining.0 = remaining.0.checked_sub(1).ok_or("exec folder too large")?;
            names.push(
                entry
                    .map_err(err)?
                    .file_name()
                    .into_string()
                    .map_err(|_| "invalid filename")?,
            );
        }
        names.sort();
        for leaf in names {
            let name = format!("{rel}/{leaf}");
            relative(&name)?;
            let p = root.join(&name);
            check(!crate::paths::linked(&p), "unsafe exec path")?;
            if p.is_dir() {
                walk(root, &name, depth + 1, remaining, sink)?;
            } else {
                let bytes = read(root, &name, remaining.1.min(2 * MB))?;
                remaining.1 -= bytes.len();
                sink(&name, &bytes);
            }
        }
        Ok(())
    }
    walk(root, rel, 0, &mut (500, 16 * MB), sink)
}

#[test]
fn same_digest_order() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("app/a")).unwrap();
    for file in ["app/b", "app/a/c"] {
        fs::write(dir.path().join(file), file).unwrap();
    }
    let mut names = vec![];
    tree_files(dir.path(), "app", &mut |name, bytes| {
        assert_eq!(name.as_bytes(), bytes);
        names.push(name.to_string());
    })
    .unwrap();
    assert_eq!(names, ["app/a/c", "app/b"]);
}
