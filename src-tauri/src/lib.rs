mod organize;
mod templates;
mod search;
mod backup;
mod export;
mod history;
mod import;
mod images;
mod files;
mod github_snippet;
mod mcp;
mod agent_activity;
mod note_links;
mod plugins;
mod md;
mod vault;
mod links;

use std::{path::PathBuf, sync::Mutex, time::UNIX_EPOCH};

use serde::Serialize;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    Manager, State,
};
use vault::{Note, Vault};

struct App {
    vault: Mutex<Vault>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NoteMeta {
    unread: bool,
    link_id: String,
    id: usize,
    title: String,
    folder: String,
    excerpt: String,
    created: i64,
    modified: i64,
    status: i32,
    pinned: bool,
    tags: Vec<String>,
    trashed: bool,
    tasks_done: usize,
    tasks_total: usize,
}

#[derive(Serialize)]
struct Link {
    snippet: String,
    id: usize,
    title: String,
}

#[derive(Serialize)]
struct Opened {
    template: Option<templates::Fields>,
    meta: NoteMeta,
    body: String,
    backlinks: Vec<Link>,
    mentions: usize,
}

fn meta(id: usize, n: &Note) -> NoteMeta {
    let (tasks_done, tasks_total) = md::tasks(&n.body);
    NoteMeta {
        unread: n.unread,
        link_id: agent_activity::key(&n.path),
        id,
        title: n.title.clone(),
        folder: n.folder.clone(),
        excerpt: md::excerpt(&n.body),
        created: n.created.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0),
        modified: n.modified.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0),
        status: n.status(),
        pinned: n.pinned(),
        tags: n.tags(),
        trashed: n.trashed,
        tasks_done,
        tasks_total,
    }
}

fn config_file() -> Option<PathBuf> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from))
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("notes-app").join("vault"))
}

fn remembered_vault() -> Option<PathBuf> {
    let t = std::fs::read_to_string(config_file()?).ok()?;
    let p = PathBuf::from(t.trim());
    p.is_dir().then_some(p)
}

fn remember_vault(p: &std::path::Path) {
    if let Some(f) = config_file() {
        let _ = mcp::atomic(&f, p.to_string_lossy().as_bytes());
    }
}

fn default_vault() -> PathBuf {
    if let Some(p) = std::env::var_os("NOTES_VAULT") {
        return PathBuf::from(p);
    }
    if let Some(p) = remembered_vault() {
        return p;
    }
    #[cfg(debug_assertions)]
    {
        let sample = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("vault");
        if sample.is_dir() {
            return sample;
        }
    }
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(|h| PathBuf::from(h).join("Notes"))
        .unwrap_or_else(|| PathBuf::from("Notes"))
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn with<T>(app: &State<App>, f: impl FnOnce(&mut Vault) -> Result<T, String>) -> Result<T, String> {
    let mut v = app.vault.lock().map_err(err)?;
    f(&mut v)
}

fn check(v: &Vault, id: usize) -> Result<(), String> {
    if id < v.notes.len() { Ok(()) } else { Err("unknown note".into()) }
}

#[tauri::command]
fn vault_path(app: State<App>) -> Result<String, String> {
    with(&app, |v| Ok(v.root.to_string_lossy().to_string()))
}

/// All notes, newest first is the caller's job. `query` filters by title and text.
#[tauri::command]
fn list(app: State<App>, query: String) -> Result<Vec<NoteMeta>, String> {
    let q = query.trim().to_lowercase();
    with(&app, |v| {
        Ok(v.notes
            .iter()
            .enumerate()
            .filter(|(_, n)| q.is_empty() || n.title.to_lowercase().contains(&q) || n.body.to_lowercase().contains(&q))
            .map(|(i, n)| meta(i, n))
            .collect())
    })
}

#[tauri::command]
fn read(app: State<App>, id: usize, opened: Option<bool>) -> Result<Opened, String> {
    with(&app, |v| {
        check(v, id)?;
        if opened == Some(true) && v.notes[id].unread { v.notes[id].unread = false; agent_activity::save(v); }
        let backlinks = v
            .backlinks(id)
            .into_iter()
            .map(|i| Link { snippet: links::snippet(&v.notes[i].body, &v.notes[id].title), id: i, title: v.notes[i].title.clone() })
            .collect();
        Ok(Opened { template: templates::fields(&v.notes[id].folder, &v.notes[id].front), meta: meta(id, &v.notes[id]), body: v.notes[id].body.clone(), backlinks, mentions: links::mentions(&v.notes, id) })
    })
}

/// Save a note body. Does nothing (and keeps the mtime) when the text is unchanged.
#[tauri::command]
async fn write(app: State<'_, App>, id: usize, body: String) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        if v.notes[id].body != body {
            v.write_body(id, body).map_err(err)?;
        }
        Ok(meta(id, &v.notes[id]))
    })
}

#[tauri::command]
fn create(app: State<App>, folder: String, title: Option<String>) -> Result<usize, String> {
    with(&app, |v| match title {
        Some(t) => v.create_titled(&folder, &t),
        None => v.create(&folder),
    }
    .map_err(err))
}

#[tauri::command]
fn rename(app: State<App>, id: usize, title: String) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        if v.rename(id, &title).map_err(|e| e.to_string())? { if v.notes[id].unread { agent_activity::save(v); } Ok(meta(id, &v.notes[id])) } else { Err("name unavailable".into()) }
    })
}

#[tauri::command]
fn set_status(app: State<App>, id: usize, status: i32) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        v.set_status(id, status).map_err(err)?;
        Ok(meta(id, &v.notes[id]))
    })
}

#[tauri::command]
fn folders(app: State<App>) -> Result<Vec<String>, String> {
    with(&app, |v| v.folders().map_err(err))
}

#[tauri::command]
fn change_folder(app: State<App>, from: Option<String>, to: Option<String>) -> Result<(), String> {
    with(&app, |v| { v.change_folder(from.as_deref(), to.as_deref()).map_err(err)?; agent_activity::save(v); Ok(()) })
}

#[tauri::command]
fn move_note(app: State<App>, id: usize, folder: String) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        v.move_to(id, &folder).map_err(err)?;
        if v.notes[id].unread { agent_activity::save(v); }
        Ok(meta(id, &v.notes[id]))
    })
}

#[tauri::command]
fn set_pinned(app: State<App>, id: usize, pinned: bool) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        v.set_pinned(id, pinned).map_err(err)?;
        Ok(meta(id, &v.notes[id]))
    })
}

#[tauri::command]
fn set_tags(app: State<App>, id: usize, tags: Vec<String>) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        v.set_tags(id, &tags).map_err(err)?;
        Ok(meta(id, &v.notes[id]))
    })
}

#[tauri::command]
fn trash(app: State<App>, id: usize) -> Result<(), String> {
    with(&app, |v| {
        check(v, id)?;
        v.trash(id).map_err(err)?;
        if v.notes[id].unread { v.notes[id].unread = false; agent_activity::save(v); }
        Ok(())
    })
}

#[tauri::command]
fn restore(app: State<App>, id: usize) -> Result<(), String> {
    with(&app, |v| {
        check(v, id)?;
        v.restore(id).map_err(err)
    })
}

/// Pick up changes made outside the app. `protect` is the note with unsaved edits.
#[tauri::command]
fn rescan(app: State<App>, protect: Option<usize>) -> Result<Vec<usize>, String> {
    with(&app, |v| Ok(v.rescan(protect)))
}

/// Id of the note titled `title`; creates it next to `from` if missing.
#[tauri::command]
fn resolve_link(app: State<App>, title: String, from: Option<usize>) -> Result<usize, String> {
    with(&app, |v| {
        if let Some(i) = v.find_title(&title) {
            return Ok(i);
        }
        let folder = from.and_then(|f| v.notes.get(f)).map(|n| n.folder.clone()).unwrap_or_default();
        v.create_titled(&folder, &title).map_err(err)
    })
}

/// Ask for a folder and switch to it. None when cancelled.
#[tauri::command]
async fn pick_vault(app: State<'_, App>) -> Result<Option<String>, String> {
    let Some(dir) = rfd::AsyncFileDialog::new().set_title("Open vault folder").pick_folder().await else {
        return Ok(None);
    };
    let path = dir.path().to_path_buf();
    let loaded = Vault::load(&path).map_err(err)?;
    remember_vault(&path);
    *app.vault.lock().map_err(err)? = loaded;
    Ok(Some(path.to_string_lossy().to_string()))
}

/// Dev/test switches from the environment: NOTES_THEME, NOTES_MODE, NOTES_SELECT, NOTES_NAV,
/// NOTES_PALETTE, NOTES_PALETTE_Q, NOTES_SIDEBAR. Lets screenshots start in a given state.
#[tauri::command]
fn flags() -> std::collections::HashMap<String, String> {
    ["theme", "mode", "select", "nav", "palette", "palette_q", "sidebar", "selftest", "settings", "codetheme", "set", "focus", "picker", "agents", "tagmenu", "welcome", "date", "season_prompt"]
        .iter()
        .filter_map(|k| std::env::var(format!("NOTES_{}", k.to_uppercase())).ok().map(|v| (k.to_string(), v)))
        .collect()
}

#[tauri::command]
fn log(msg: String) {
    eprintln!("[ui] {msg}");
}

#[tauri::command]
fn open_url(url: String) {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) || url.chars().any(|c| c.is_control() || c == ' ') {
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &url]).spawn(); // no shell: `&` in a URL cannot run commands
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(&url).spawn();
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let status_label = match mcp::running_port(app.handle()) {
        Some(port) => format!("Nib MCP: running on 127.0.0.1:{port}"),
        None => "Nib MCP: not running".into(),
    };
    let status = MenuItem::with_id(app, "mcp-status", status_label, false, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let open = MenuItem::with_id(app, "open", "Open Nib", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Nib", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&status, &sep, &open, &quit])?;
    let icon = Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
    let builder = TrayIconBuilder::with_id("nib-tray")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        });
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(icon);
    builder.build(app)?;
    Ok(())
}

pub fn run() {
    if std::env::args_os().nth(1).is_some_and(|a| a == "--mcp") {
        if let Err(e) = mcp::stdio() {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }
    let root = default_vault();
    let vault = Vault::load(&root).unwrap_or_else(|e| {
        eprintln!("cannot open vault {}: {e}", root.display());
        std::process::exit(1);
    });
    tauri::Builder::default()
        .register_uri_scheme_protocol("plugin", |_, request| {
            plugins::protocol_response(&request)
        })
        .manage(plugins::Plugins::default())
        .manage(App { vault: Mutex::new(vault) })
        .setup(|app| {
            mcp::start(app.handle().clone());
            if let Err(e) = setup_tray(app) {
                eprintln!("tray: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            organize::organization, organize::open_draft, organize::publish_draft,
            history::history, history::activity_log, export::export_notes, backup::backup,
            import::preview_import, import::finish_import,
            images::save_image, images::read_image, images::image_cleanup,
            links::page_title, links::link_preview,
            vault_path, folders, change_folder, search::search, list, read, write, create, rename, set_status, move_note, set_pinned, set_tags, trash, restore,
            rescan, resolve_link, pick_vault, open_url, flags, log,
            github_snippet::fetch_github_snippet,
            agent_activity::template_body,
            note_links::take_note_link,
            mcp::agents_info, mcp::agents_activity, mcp::agents_connected,
            mcp::agents_get_config, mcp::agents_set_config, mcp::agents_detect,
            mcp::agents_install, mcp::agents_uninstall,
            plugins::plugins_dir,
            plugins::plugins_list,
            plugins::plugins_set_state,
            plugins::plugins_read_file,
            plugins::plugins_storage_get,
            plugins::plugins_storage_set,
            plugins::plugins_storage_delete,
            plugins::plugins_settings_get,
            plugins::plugins_settings_set,
            plugins::plugins_fetch,
            plugins::plugins_scaffold,
            plugins::plugins_proc_start,
            plugins::plugins_proc_call,
            plugins::plugins_proc_stop,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event { note_links::opened(app, urls); }
            if matches!(event, tauri::RunEvent::Exit) { plugins::shutdown(app); history::flush(); }
        });
}
