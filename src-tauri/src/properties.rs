//! Commands behind the properties strip. The front matter itself is read and changed by
//! the frontend with web/web/front-core.js; here it is only swapped when it is still what the frontend read.

use crate::{check, err, files, meta, sync::PROPERTIES, with, App, NoteMeta};
use tauri::State;

#[tauri::command]
pub(crate) fn note_front(app: State<App>, id: usize) -> Result<String, String> {
    with(&app, |v| {
        check(v, id)?;
        Ok(v.notes[id].front.clone())
    })
}

#[tauri::command]
pub(crate) fn set_front(app: State<App>, id: usize, expect: String, front: String) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        v.set_front(id, &expect, front).map_err(err)?;
        Ok(meta(id, &v.notes[id]))
    })
}

/// Field types and select colours of this vault (`.nib/properties.json`).
#[tauri::command]
pub(crate) fn properties_read(app: State<App>) -> Result<(usize, Option<String>), String> {
    with(&app, |v| {
        let mut text = String::new();
        let read = files::read(&v.root, &v.root.join(PROPERTIES))
            .and_then(|mut f| std::io::Read::read_to_string(&mut f, &mut text));
        match read {
            Ok(_) => Ok((v.generation, Some(text))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((v.generation, None)),
            Err(e) => Err(err(e)),
        }
    })
}

#[tauri::command]
pub(crate) fn properties_write(app: State<App>, generation: usize, json: String) -> Result<(), String> {
    if json.len() > 1 << 20 || serde_json::from_str::<serde_json::Value>(&json).is_err() {
        return Err("Invalid properties".into());
    }
    with(&app, |v| {
        if generation != v.generation {
            return Err("vault changed".into());
        }
        files::write(&v.root, &v.root.join(PROPERTIES), json.as_bytes(), false).map_err(err)
    })
}
