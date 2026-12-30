//! Coming back after an update the way the app was left: the window where it was, and what the page wants back.
//! When nobody asked for the update, it also comes back without getting in front of anything.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs, path::PathBuf, sync::Mutex, thread, time::Duration};
use tauri::{AppHandle, Manager, State, WebviewWindow, utils::config::WindowConfig};
use windows::{
    Win32::{
        Foundation::{POINT, RECT},
        Graphics::Dwm::{DWMWA_CLOAK, DwmSetWindowAttribute},
        UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowPlacement, HWND_BOTTOM, SHOW_WINDOW_CMD, SW_HIDE, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED, SW_SHOWMINNOACTIVE, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetForegroundWindow, SetWindowPlacement, SetWindowPos, ShowWindow,
            WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED,
        },
    },
    core::BOOL,
};

#[derive(Serialize, Deserialize, Clone)]
pub struct Kept {
    /// The version it should be by then.
    version: String,
    quiet: bool,
    page: Value,
    place: Option<Place>,
}

#[derive(Serialize, Deserialize, Clone, Copy)]
struct Place {
    /// Left, top, right and bottom when it's neither maximized nor minimized.
    normal: [i32; 4],
    big: bool,
    small: bool,
    shown: bool,
    front: bool,
}

#[derive(Default)]
pub struct Comeback {
    /// Until the window is showing.
    window: Mutex<Option<Kept>>,
    /// Until the page has asked.
    page: Mutex<Option<Kept>>,
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("comeback.json"))
}

fn place_of(window: &WebviewWindow) -> Option<Place> {
    let hwnd = window.hwnd().ok()?;
    let mut now = WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
    unsafe { GetWindowPlacement(hwnd, &mut now).ok()? };
    let small = now.showCmd == SW_SHOWMINIMIZED.0 as u32;
    let r = now.rcNormalPosition;
    Some(Place {
        normal: [r.left, r.top, r.right, r.bottom],
        big: now.showCmd == SW_SHOWMAXIMIZED.0 as u32 || (small && now.flags.contains(WPF_RESTORETOMAXIMIZED)),
        small,
        shown: window.is_visible().unwrap_or(true),
        // A minimized window can still count as focused.
        front: !small && unsafe { GetForegroundWindow() } == hwnd,
    })
}

/// Puts the window where it was. Windows moves it onto a screen if the one it was on is gone.
fn put(window: &WebviewWindow, at: &Place, show: SHOW_WINDOW_CMD) {
    let [left, top, right, bottom] = at.normal;
    if right - left < 100 || bottom - top < 100 {
        return;
    }
    let flags = if at.big { WPF_RESTORETOMAXIMIZED } else { Default::default() };
    let there = WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, flags, showCmd: show.0 as u32, ptMinPosition: POINT { x: -1, y: -1 }, ptMaxPosition: POINT { x: -1, y: -1 }, rcNormalPosition: RECT { left, top, right, bottom } };
    if let Ok(hwnd) = window.hwnd() {
        let _ = unsafe { SetWindowPlacement(hwnd, &there) };
    }
}

/// There as far as Windows is concerned, but not drawn.
fn cloak(window: &WebviewWindow, on: bool) {
    let on = BOOL::from(on);
    if let Ok(hwnd) = window.hwnd() {
        let _ = unsafe { DwmSetWindowAttribute(hwnd, DWMWA_CLOAK, (&raw const on).cast(), size_of::<BOOL>() as u32) };
    }
}

/// Before the app closes for an update.
pub fn keep(app: &AppHandle, version: String, quiet: bool, page: Value) -> Result<(), String> {
    let kept = Kept { version, quiet, page, place: app.get_webview_window("main").as_ref().and_then(place_of) };
    crate::saved::write(&file(app)?, &serde_json::to_string(&kept).map_err(|e| e.to_string())?)
}

/// Changes how the window is made if the app was left for an update. Then `settle` has the rest.
pub fn look(app: &AppHandle, window: &mut WindowConfig) {
    let Ok(file) = file(app) else { return };
    let Some(kept) = fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Kept>(&b).ok()) else { return };
    // Only once, whatever happens next.
    let _ = fs::remove_file(&file);
    if kept.aside() {
        // Only a window made this way never takes the keyboard. It starts off the screen, until it can be put in its place unseen.
        window.focus = false;
        window.center = false;
        (window.x, window.y) = (Some(-32000.0), Some(-32000.0));
    } else {
        window.visible = false;
    }
    let back = app.state::<Comeback>();
    *back.page.lock().unwrap() = Some(kept.clone());
    *back.window.lock().unwrap() = Some(kept);
}

impl Kept {
    /// Whether it comes back behind what someone is doing now.
    fn aside(&self) -> bool {
        self.quiet && self.place.is_some_and(|p| p.shown && !p.front)
    }
}

pub fn settle(app: &AppHandle) {
    let Some(kept) = app.state::<Comeback>().window.lock().unwrap().clone() else { return };
    let Some(window) = app.get_webview_window("main") else { return };
    match &kept.place {
        Some(place) if kept.aside() => aside(&window, place),
        Some(place) => put(&window, place, SW_HIDE),
        None => {}
    }
    if !kept.quiet {
        return show(app);
    }
    // Something may have gone wrong in the page. An app that's nowhere to be seen would be worse.
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(12));
        let at = app.clone();
        let _ = app.run_on_main_thread(move || show(&at));
    });
}

fn aside(window: &WebviewWindow, place: &Place) {
    cloak(window, true);
    if place.small {
        return put(window, place, SW_SHOWMINNOACTIVE);
    }
    put(window, place, SW_SHOWNOACTIVATE);
    let Ok(hwnd) = window.hwnd() else { return };
    unsafe {
        if place.big {
            // There's no way to maximize a window that doesn't also bring it to the front.
            let before = GetForegroundWindow();
            let _ = ShowWindow(hwnd, SW_SHOWMAXIMIZED);
            let _ = SetForegroundWindow(before);
        }
        let _ = SetWindowPos(hwnd, Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE);
    }
}

fn show(app: &AppHandle) {
    let Some(kept) = app.state::<Comeback>().window.lock().unwrap().take() else { return };
    let Some(window) = app.get_webview_window("main") else { return };
    if kept.aside() {
        return cloak(&window, false);
    }
    // Someone may have opened it from the tray or the desktop meanwhile.
    if window.is_visible().unwrap_or(false) {
        return;
    }
    if kept.quiet && kept.place.is_some_and(|p| !p.shown) {
        return crate::tray::hide(app);
    }
    let _ = window.show();
    if kept.place.is_some_and(|p| p.big) {
        let _ = window.maximize();
    }
    let _ = window.set_focus();
}

/// What the page wanted back. Nothing if it wasn't left for an update.
#[tauri::command]
pub fn came_back(back: State<'_, Comeback>) -> Option<Kept> {
    back.page.lock().unwrap().take()
}

/// The page is ready to be seen.
#[tauri::command]
pub fn arrived(app: AppHandle) {
    show(&app);
}
