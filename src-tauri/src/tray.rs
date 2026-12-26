//! Staying in the tray when the window closes. The page isn't drawn there, but agents keep going.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, Emitter, Manager,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

/// Whether closing the window puts it in the tray.
#[derive(Default)]
pub struct Stays(AtomicBool);

pub fn stays(app: &AppHandle) -> bool {
    app.state::<Stays>().0.load(Ordering::Relaxed)
}

pub fn show(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let page: &tauri::Webview = window.as_ref();
    let _ = page.show();
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

/// Windows only stops drawing the page when that's hidden as well as the window.
pub fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.hide();
    let page: &tauri::Webview = window.as_ref();
    let _ = page.hide();
}

/// Adds or removes the icon. Not async, because icons have to be made on the main thread.
#[tauri::command]
pub fn tray_set(app: AppHandle, on: bool) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    if !on {
        app.state::<Stays>().0.store(false, Ordering::Relaxed);
        app.remove_tray_by_id("main");
        return Ok(());
    }
    if app.tray_by_id("main").is_none() {
        let open = MenuItem::with_id(&app, "open", "Open Foresail", true, None::<&str>).map_err(text)?;
        let quit = MenuItem::with_id(&app, "quit", "Quit", true, None::<&str>).map_err(text)?;
        let menu = Menu::with_items(&app, &[&open, &quit]).map_err(text)?;
        let mut tray = TrayIconBuilder::with_id("main")
            .tooltip("Foresail")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "open" => show(app),
                // The page saves first, then calls quit.
                "quit" => {
                    let _ = app.emit("quit", ());
                    let app = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(4));
                        app.exit(0);
                    });
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                    show(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(&app).map_err(text)?;
    }
    // Only now, or a window without an icon could close with no way back.
    app.state::<Stays>().0.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}
