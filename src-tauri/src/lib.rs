mod paths;
mod front;
mod properties;
mod organize;
mod templates;
mod search;
mod replace;
mod backup;
mod calendar;
mod export;
mod draw;
mod kanban;
mod history;
mod import;
mod images;
mod files;
mod github_snippet;
mod mcp;
mod agent_activity;
mod note_links;
mod tray;
mod plugins;
mod langcheck;
mod md;
mod vault;
mod vaults;
mod links;
mod sync;
mod conflicts;
mod annot;
mod suggest;
mod table;
mod account;

use std::{path::PathBuf, sync::Mutex, time::UNIX_EPOCH};

use serde::Serialize;
use tauri::{
    State,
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
    kanban: bool,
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
        kanban: kanban::enabled(n.front_get("kanban")),
        tags: n.tags(),
        trashed: n.trashed,
        tasks_done,
        tasks_total,
    }
}

fn config_file() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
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

/// Who links to whom, for the graph view.
#[tauri::command]
async fn note_graph(app: State<'_, App>) -> Result<Vec<(usize, usize)>, String> {
    with(&app, |v| Ok(v.link_edges()))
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

const STALE: &str = "save conflict: the note changed since it was opened";

/// Save a note body. `base` is the text the edit started from: an agent may have written in between.
/// Does nothing (and keeps the mtime) when the text is unchanged.
#[tauri::command]
async fn write(app: State<'_, App>, id: usize, body: String, base: Option<String>) -> Result<NoteMeta, String> {
    with(&app, |v| {
        check(v, id)?;
        if v.notes[id].body != body {
            if base.is_some_and(|b| b != v.notes[id].body) { return Err(STALE.into()); }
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
/// Async so the folder walk (it runs every second or so) is not done on the main thread, where it would stall the window.
#[tauri::command]
async fn rescan(app: State<'_, App>, protect: Option<usize>) -> Result<Vec<usize>, String> {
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
fn flags(_window: tauri::WebviewWindow) -> std::collections::HashMap<String, String> {
    let flags = ["theme", "mode", "select", "nav", "palette", "palette_q", "sidebar", "selftest", "settings", "codetheme", "set", "focus", "picker", "agents", "tagmenu", "welcome", "date", "season_prompt", "traypopup", "present", "extcfg"]
        .iter()
        .filter_map(|k| std::env::var(format!("NOTES_{}", k.to_uppercase())).ok().map(|v| (k.to_string(), v)))
        .collect::<std::collections::HashMap<_, _>>();
    #[cfg(windows)]
    if window_vibrancy::apply_acrylic(&_window, Some((110, 110, 110, 45))).is_err() {
        let mut fallback = flags;
        fallback.insert("solidWindow".into(), "1".into());
        return fallback;
    }
    flags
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

pub fn run() {
    if std::env::args_os().nth(1).is_some_and(|a| a == "--mcp") {
        std::panic::set_hook(Box::new(|info| mcp::log_failure(&format!("panic: {info}"))));
        if let Err(e) = mcp::stdio() {
            eprintln!("{e}");
            mcp::log_failure(&format!("stdio server stopped: {e}"));
            std::process::exit(1);
        }
        return;
    }
    let root = default_vault();
    let vault = Vault::load(&root).unwrap_or_else(|e| {
        eprintln!("cannot open vault {}: {e}", root.display());
        std::process::exit(1);
    });
    vaults::migrate(&root, sync::is_enabled());
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .register_uri_scheme_protocol("plugin", |_, request| {
            plugins::protocol_response(&request)
        })
        .manage(plugins::Plugins::default())
        .manage(App { vault: Mutex::new(vault) })
        .setup(|app| {
            mcp::start(app.handle().clone());
            sync::start(app.handle().clone());
            // Windows: own caption buttons (web/js/wincontrols.js) instead of the native title bar.
            #[cfg(windows)]
            if let Some(w) = tauri::Manager::get_webview_window(app, "main") {
                let _ = w.set_decorations(false);
                let _ = w.set_shadow(true);
            }
            if let Err(e) = tray::setup(app) {
                eprintln!("tray: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            properties::note_front, properties::set_front, properties::properties_read, properties::properties_write,
            organize::organization, organize::smart_read, organize::smart_write, organize::open_draft, organize::publish_draft,
            history::history, history::history_checkpoint, history::activity_log, export::export_notes, export::save_pdf, draw::export_drawing, backup::backup,
            import::preview_import, import::finish_import,
            images::save_image, images::read_image, images::image_cleanup,
            links::page_title, links::link_preview, links::note_body,
            calendar::calendar_scan, calendar::tasks_scan, calendar::calendar_export,
            vault_path, folders, change_folder, search::search, replace::replace_find, replace::replace_apply, replace::replace_undo, list, note_graph, read, write, create, rename, set_status, move_note, set_pinned, set_tags, trash, restore,
            rescan, conflicts::conflict_read, conflicts::conflict_apply, annot::annot_list, annot::annot_write, annot::annot_save_html, sync::sync_pending, sync::sync_status, sync::sync_set, sync::sync_now, sync::config_read, sync::config_write, sync::sync_connect, sync::sync_disconnect, account::account_status, account::account_register, account::account_login, account::account_logout, account::account_set_enabled, account::account_change_password, account::account_delete, account::account_usage, account::share_request, vaults::vaults_list, vaults::vault_switch, vaults::vault_create, vaults::vault_set_sync, vaults::vault_rename, vaults::vault_forget, vaults::vault_new_window, resolve_link, pick_vault, open_url, flags, log, tray::tray_status, tray::tray_action, tray::tray_theme,
            github_snippet::fetch_github_snippet,
            agent_activity::template_body,
            note_links::take_note_link,
            mcp::agents_info, mcp::agents_activity, mcp::agents_connected,
            mcp::agents_get_config, mcp::agents_set_config, mcp::agents_detect,
            mcp::agents_install, mcp::agents_uninstall,
            suggest::suggestions_list, suggest::suggestions_counts, suggest::suggestions_remove,
            suggest::suggestions_restore, suggest::suggestions_mode, suggest::suggestions_set_mode,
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
            langcheck::langcheck_request,
            langcheck::langcheck_cancel,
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
            // The hidden tray window keeps the process alive after the main window is closed: hide the main
            // window instead of destroying it, so the tray and the Dock icon can bring it back.
            if let tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::CloseRequested { api, .. }, .. } = &event {
                if label == "main" {
                    api.prevent_close();
                    if let Some(w) = tauri::Manager::get_webview_window(app, "main") { let _ = w.hide(); }
                }
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = &event { tray::show_main(app); }
            if matches!(event, tauri::RunEvent::Exit) { plugins::shutdown(app); history::flush(); }
        });
}
