// Keep the most recent launch URL until the webview has installed its listener.
static PENDING: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

#[tauri::command]
pub fn take_note_link() -> Option<String> {
    PENDING.lock().ok()?.take()
}

#[cfg(target_os = "macos")]
pub fn opened(app: &tauri::AppHandle, urls: &[tauri::Url]) {
    use tauri::{Emitter, Manager};
    let Some(url) = urls
        .iter()
        .rev()
        .find(|url| url.as_str().starts_with("nib://note/"))
    else {
        return;
    };
    if let Ok(mut pending) = PENDING.lock() {
        *pending = Some(url.to_string());
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("note-link", ());
    }
}
