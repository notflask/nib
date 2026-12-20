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
