use crate::{err, files, with, App, Vault};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, State, WebviewUrl, WebviewWindowBuilder};

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub(crate) struct Layout {
    order: Vec<String>,
    workspace: String,
}

fn layout(v: &Vault, update: Option<Layout>) -> Result<Layout, String> {
    let path = v.root.join(".nib/order.json");
    if let Some(data) = update {
        files::write(
            &v.root,
            &path,
            &serde_json::to_vec(&data).map_err(err)?,
            false,
        )
        .map_err(err)?;
        Ok(data)
    } else {
        Ok(files::read(&v.root, &path)
            .ok()
            .and_then(|f| serde_json::from_reader(f).ok())
            .unwrap_or_default())
    }
}

fn guard(v: &Vault, generation: usize) -> Result<(), String> {
    if generation == v.generation {
        Ok(())
    } else {
        Err("vault changed".into())
    }
}

#[tauri::command]
pub(crate) fn organization(
    app: State<App>,
    generation: Option<usize>,
    update: Option<Layout>,
) -> Result<(usize, Layout), String> {
    with(&app, |v| {
        if update.is_some() {
            guard(v, generation.ok_or("missing generation")?)?;
        }
        Ok((v.generation, layout(v, update)?))
    })
}

/// The smart folders file as text; None when there is none. The frontend owns its format.
fn smart_text(v: &Vault) -> Result<Option<String>, String> {
    let path = v.root.join(crate::sync::SMART);
    match files::read(&v.root, &path) {
        Ok(mut f) => {
            let mut bytes = Vec::new();
            std::io::Read::read_to_end(&mut f, &mut bytes).map_err(err)?;
            Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(e)),
    }
}

/// Writes only over the text the edit started from. A file that is not JSON is kept aside first.
fn smart_save(v: &Vault, json: &str, base: Option<&str>) -> Result<(), String> {
    if json.len() > 1 << 20 || serde_json::from_str::<serde_json::Value>(json).is_err() {
        return Err("invalid smart folders".into());
    }
    let old = smart_text(v)?;
    if old.as_deref() != base {
        return Err("conflict".into());
    }
    if let Some(old) = old.filter(|t| serde_json::from_str::<serde_json::Value>(t).is_err()) {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(err)?.as_millis();
        let aside = v.root.join(format!(".nib/smart-broken-{stamp}.json"));
        files::write(&v.root, &aside, old.as_bytes(), true).map_err(err)?;
    }
    let path = v.root.join(crate::sync::SMART);
    let new = !path.exists();
    files::write(&v.root, &path, json.as_bytes(), new).map_err(err)
}

#[tauri::command]
pub(crate) fn smart_read(app: State<App>) -> Result<Option<String>, String> {
    with(&app, |v| smart_text(v))
}

#[tauri::command]
pub(crate) fn smart_write(app: State<App>, json: String, base: Option<String>) -> Result<(), String> {
    with(&app, |v| smart_save(v, &json, base.as_deref()))
}

#[tauri::command]
pub(crate) async fn open_draft(
    handle: tauri::AppHandle,
    title: String,
    query: String,
) -> Result<(), String> {
    let id = getrandom::u64().map_err(err)?;
    WebviewWindowBuilder::new(
        &handle,
        format!("draft-{id}"),
        WebviewUrl::App(format!("index.html?draft&{query}").into()),
    )
    .title(title)
    .inner_size(600., 460.)
    .min_inner_size(320., 240.)
    .disable_drag_drop_handler()
    .build()
    .map_err(err)?;
    Ok(())
}

fn publish(
    v: &mut Vault,
    generation: usize,
    folder: &str,
    title: &str,
    body: &str,
) -> Result<(), String> {
    guard(v, generation)?;
    v.create_with_content(folder, title, body, None)
        .map_err(err)?;
    Ok(())
}

#[tauri::command]
pub(crate) fn publish_draft(
    app: State<App>,
    handle: tauri::AppHandle,
    generation: usize,
    folder: String,
    title: String,
    body: String,
) -> Result<(), String> {
    with(&app, |v| publish(v, generation, &folder, &title, &body))?;
    let _ = handle.emit_to("main", "draft-created", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layout_roundtrip_and_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::load(dir.path()).unwrap();
        assert!(layout(&v, None).unwrap().order.is_empty());
        for workspace in ["B", "A"] {
            layout(
                &v,
                Some(Layout {
                    order: vec!["B".into(), "A".into()],
                    workspace: workspace.into(),
                }),
            )
            .unwrap();
            let saved = layout(&v, None).unwrap();
            assert_eq!(saved.workspace, workspace);
            assert_eq!(saved.order, ["B", "A"]);
        }
        std::fs::write(dir.path().join(".nib/order.json"), "{").unwrap();
        assert!(layout(&v, None).unwrap().workspace.is_empty());
    }
    #[test]
    fn smart_folders_never_overwrite_blindly() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::load(dir.path()).unwrap();
        assert_eq!(smart_text(&v).unwrap(), None);
        smart_save(&v, r#"{"folders":[]}"#, None).unwrap();
        assert!(smart_save(&v, "{}", None).is_err());
        std::fs::write(dir.path().join(".nib/smart.json"), "{broken").unwrap();
        smart_save(&v, r#"{"folders":[]}"#, Some("{broken")).unwrap();
        let kept = std::fs::read_dir(dir.path().join(".nib")).unwrap().flatten()
            .find(|e| e.file_name().to_string_lossy().starts_with("smart-broken-")).unwrap();
        assert_eq!(std::fs::read_to_string(kept.path()).unwrap(), "{broken");
    }
    #[test]
    fn drafts_never_replace_existing_notes() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        let generation = v.generation;
        assert!(publish(&mut v, generation + 1, "", "Title", "wrong").is_err());
        for body in ["first", "second"] {
            publish(&mut v, generation, "Book", "Title", body).unwrap();
        }
        let v = Vault::load(dir.path()).unwrap();
        assert_eq!(v.notes.len(), 2);
        assert!(v
            .notes
            .iter()
            .any(|n| n.title == "Title" && n.body == "first"));
    }
}
