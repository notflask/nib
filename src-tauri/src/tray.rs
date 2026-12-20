//! Menu-bar / system-tray popup: a small borderless webview window (label "tray", tray.html)
//! that opens on tray click, sits next to the icon, and hides on blur, Esc or after an action.
//! macOS: menu bar on top, popup opens below the icon. Windows/Linux: the taskbar is usually at
//! the bottom, so the popup opens above the icon. Positions are physical pixels, clamped to the
//! monitor work area.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{
    image::Image,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window,
};

/// Logical size of the popup content (CSS px). Keep in sync with web/css/tray.css (.tray-panel).
const PANEL_W: f64 = 244.0;
const PANEL_H: f64 = 230.0;
/// Extra transparent margin around the panel for a CSS shadow where the OS draws none (Windows).
#[cfg(target_os = "windows")]
const PAD: f64 = 12.0;
#[cfg(not(target_os = "windows"))]
const PAD: f64 = 0.0;
/// Gap between the tray icon and the popup, and the minimum distance to the screen edge (px).
const GAP: i32 = 4;
const EDGE: i32 = 8;

#[derive(Default)]
pub struct TrayState {
    /// When the popup last hid itself because it lost focus: the tray click that caused the blur
    /// must not immediately reopen it.
    hidden_at: Mutex<Option<Instant>>,
}

/// Pure placement: centre the popup horizontally on the icon, open below it (`below`) or above it,
/// then clamp into the work area. All values are physical pixels; `work` = (x, y, w, h).
pub fn place(
    anchor: (i32, i32, i32, i32),
    win: (i32, i32),
    work: (i32, i32, i32, i32),
    below: bool,
) -> (i32, i32) {
    let (ax, ay, aw, ah) = anchor;
    let (w, h) = win;
    let (wx, wy, ww, wh) = work;
    let x = ax + aw / 2 - w / 2;
    let y = if below { ay + ah + GAP } else { ay - h - GAP };
    let clamp = |v: i32, lo: i32, size: i32, avail: i32| {
        let (min, max) = (lo + EDGE, lo + avail - size - EDGE);
        if max < min { lo } else { v.clamp(min, max) }
    };
    (clamp(x, wx, w, ww), clamp(y, wy, h, wh))
}

/// Taskbar at the bottom (icon in the lower half of the monitor) -> open above; else below.
pub fn opens_below(anchor_cy: i32, work: (i32, i32, i32, i32)) -> bool {
    anchor_cy < work.1 + work.3 / 2
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    version: String,
    mcp_running: bool,
    port: Option<u16>,
    address: Option<String>,
    /// Plain text for the copy button: version and address only, never a token.
    diagnostics: String,
}

fn status(app: &AppHandle) -> Status {
    let version = app.package_info().version.to_string();
    let port = crate::mcp::running_port(app);
    let address = port.map(|p| format!("127.0.0.1:{p}"));
    let diagnostics = format!(
        "Nib {version}\nMCP server: {}\nPlatform: {} {}",
        address.as_deref().unwrap_or("not running"),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    Status { version, mcp_running: port.is_some(), port, address, diagnostics }
}

fn only_tray(w: &Window) -> Result<(), String> {
    if w.label() == "tray" { Ok(()) } else { Err("not allowed".into()) }
}

#[tauri::command]
pub fn tray_status(window: Window, app: AppHandle) -> Result<Status, String> {
    only_tray(&window)?;
    Ok(status(&app))
}

/// Match the vibrancy material to the app theme ("light" | "dark" | anything else = system).
#[tauri::command]
pub fn tray_theme(window: Window, theme: String) -> Result<(), String> {
    only_tray(&window)?;
    let t = match theme.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    };
    window.set_theme(t).map_err(|e| e.to_string())
}

/// Actions the popup may trigger. Anything else is rejected.
#[tauri::command]
pub fn tray_action(window: Window, app: AppHandle, kind: String) -> Result<(), String> {
    only_tray(&window)?;
    match kind.as_str() {
        "hide" => hide(&app),
        "quit" => app.exit(0),
        "open" | "new" | "settings" | "agents" => {
            hide(&app);
            show_main(&app);
            let _ = app.emit_to("main", "tray-action", kind);
        }
        _ => return Err("unknown action".into()),
    }
    Ok(())
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("tray") {
        let _ = w.hide();
    }
}

fn dev_pinned() -> bool {
    std::env::var_os("NOTES_TRAYPOPUP").is_some()
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let b = WebviewWindowBuilder::new(app, "tray", WebviewUrl::App("tray.html".into()))
        .title("Nib")
        .inner_size(PANEL_W + 2.0 * PAD, PANEL_H + 2.0 * PAD)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(true)
        .shadow(PAD == 0.0)
        .visible_on_all_workspaces(true)
        .disable_drag_drop_handler();
    #[cfg(target_os = "macos")]
    let b = b.effects(tauri::utils::config::WindowEffectsConfig {
        effects: vec![tauri::utils::WindowEffect::Popover],
        state: Some(tauri::utils::WindowEffectState::Active),
        radius: Some(14.0),
        color: None,
        interactive: false,
    });
    let w = b.build()?;
    let handle = app.clone();
    w.on_window_event(move |e| {
        if let tauri::WindowEvent::Focused(false) = e {
            if dev_pinned() {
                return;
            }
            if let Some(t) = handle.get_webview_window("tray") {
                if t.is_visible().unwrap_or(false) {
                    let _ = t.hide();
                    if let Some(s) = handle.try_state::<TrayState>() {
                        *s.hidden_at.lock().unwrap() = Some(Instant::now());
                    }
                }
            }
        }
    });
    Ok(w)
}

/// Show the popup next to `anchor` (physical x, y, w, h of the tray icon).
fn show_at(app: &AppHandle, anchor: (i32, i32, i32, i32)) {
    let Ok(w) = app.get_webview_window("tray").map(Ok).unwrap_or_else(|| create(app)) else { return };
    let cx = anchor.0 + anchor.2 / 2;
    let cy = anchor.1 + anchor.3 / 2;
    let mon = app.monitor_from_point(cx as f64, cy as f64).ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    let Some(mon) = mon else { return };
    let s = mon.scale_factor();
    let wa = mon.work_area();
    let work = (wa.position.x, wa.position.y, wa.size.width as i32, wa.size.height as i32);
    let size = ((PANEL_W + 2.0 * PAD) * s).round() as i32;
    let height = ((PANEL_H + 2.0 * PAD) * s).round() as i32;
    let below = cfg!(target_os = "macos") || opens_below(cy, work);
    let (x, y) = place(anchor, (size, height), work, below);
    let _ = w.set_size(PhysicalSize::new(size as u32, height as u32));
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.show();
    let _ = w.set_focus();
    let _ = w.emit("tray-show", ());
}

fn toggle(app: &AppHandle, anchor: (i32, i32, i32, i32)) {
    if let Some(w) = app.get_webview_window("tray") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
            return;
        }
        let recent = app
            .try_state::<TrayState>()
            .and_then(|s| *s.hidden_at.lock().unwrap())
            .is_some_and(|t| t.elapsed() < Duration::from_millis(300));
        if recent {
            return;
        }
    }
    show_at(app, anchor);
}

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    app.manage(TrayState::default());
    let handle = app.handle().clone();
    if let Err(e) = create(&handle) {
        eprintln!("tray popup: {e}");
    }
    #[cfg(target_os = "macos")]
    let icon = Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
    #[cfg(not(target_os = "macos"))]
    let icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
    let builder = TrayIconBuilder::with_id("nib-tray")
        .tooltip("Nib")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button, button_state: MouseButtonState::Up, rect, .. } = event {
                if !matches!(button, MouseButton::Left | MouseButton::Right) {
                    return;
                }
                let app = tray.app_handle();
                let s = app
                    .monitor_from_point(rect.position.to_physical::<f64>(1.0).x, rect.position.to_physical::<f64>(1.0).y)
                    .ok()
                    .flatten()
                    .map_or(1.0, |m| m.scale_factor());
                let p = rect.position.to_physical::<f64>(s);
                let z = rect.size.to_physical::<f64>(s);
                toggle(app, (p.x as i32, p.y as i32, z.width as i32, z.height as i32));
            }
        });
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(icon);
    let tray = builder.build(app)?;
    if dev_pinned() {
        // Screenshot mode: open at a fixed spot near the top right of the primary monitor.
        let h = handle.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(1200));
            let hh = h.clone();
            let _ = h.run_on_main_thread(move || {
                if let Some(m) = hh.primary_monitor().ok().flatten() {
                    let s = m.scale_factor();
                    let wa = m.work_area();
                    let x = wa.position.x + wa.size.width as i32 - (160.0 * s) as i32;
                    show_at(&hh, (x, wa.position.y, (24.0 * s) as i32, (24.0 * s) as i32));
                }
            });
        });
    }
    let _ = tray; // keep the icon alive for the app's lifetime
    std::mem::forget(tray);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const WORK: (i32, i32, i32, i32) = (0, 25, 1920, 1055);

    #[test]
    fn opens_below_and_centres_on_the_icon() {
        let (x, y) = place((1000, 0, 24, 24), (300, 292), WORK, true);
        assert_eq!((x, y), (1000 + 12 - 150, 25 + EDGE)); // pushed below the menu bar edge by EDGE
    }

    #[test]
    fn clamps_to_the_right_and_left_edges() {
        let (x, _) = place((1900, 0, 24, 24), (300, 292), WORK, true);
        assert_eq!(x, 1920 - 300 - EDGE);
        let (x, _) = place((0, 0, 24, 24), (300, 292), WORK, true);
        assert_eq!(x, EDGE);
    }

    #[test]
    fn taskbar_at_the_bottom_opens_above_and_clamps() {
        let work = (0, 0, 1920, 1040);
        assert!(!opens_below(1060, work));
        let (x, y) = place((1880, 1040, 32, 40), (300, 292), work, false);
        assert_eq!(y, 1040 - 292 - EDGE); // GAP would reach 744, the edge margin wins
        assert_eq!(x, 1920 - 300 - EDGE);
        assert!(opens_below(10, work));
    }

    #[test]
    fn handles_secondary_monitors_and_hidpi() {
        // second monitor to the left with a negative origin, 2x scale
        let work = (-3840, 0, 3840, 2100);
        let (x, y) = place((-60, 2100, 64, 60), (600, 584), work, false);
        assert_eq!(x, -8 - 600);
        assert_eq!(y, 2100 - 584 - EDGE);
    }

    #[test]
    fn popup_larger_than_work_area_pins_to_origin() {
        let (x, y) = place((50, 50, 20, 20), (400, 400), (0, 0, 300, 300), true);
        assert_eq!((x, y), (0, 0));
    }
}
