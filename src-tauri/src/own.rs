//! Chats in windows of their own. The main window opens them and draws what's in them, so they're
//! part of the app and can do what it can. That's why nothing else may ever get one.

use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder,
    webview::{NewWindowFeatures, NewWindowResponse},
};

const LABEL: &str = "chat-";

/// The chat whose window is about to be opened, and the address it has to ask for. Pages in the preview can open
/// windows too, but they can't know that address, so they don't get one of these.
#[derive(Default)]
pub struct Expected(Mutex<Option<(String, String)>>);

impl Expected {
    fn take(&self, url: &str) -> Option<String> {
        self.0.lock().unwrap().take_if(|(address, _)| address == url).map(|(_, id)| id)
    }
}

/// The chat a window belongs to.
pub fn chat_of(label: &str) -> Option<&str> {
    label.strip_prefix(LABEL)
}

pub fn is_open(app: &AppHandle, id: &str) -> bool {
    app.get_webview_window(&format!("{LABEL}{id}")).is_some()
}

pub fn close_all(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if chat_of(&label).is_some() {
            let _ = window.destroy();
        }
    }
}

/// The main window. Made here and not from the settings alone, so it can be asked about new ones.
pub fn make_main(app: &AppHandle) -> tauri::Result<()> {
    let at = app.clone();
    let mut config = app.config().app.windows[0].clone();
    crate::comeback::look(app, &mut config);
    WebviewWindowBuilder::from_config(app, &config)?.on_new_window(move |url, features| answer(&at, &url, features)).build()?;
    crate::comeback::settle(app);
    Ok(())
}

fn answer(app: &AppHandle, url: &Url, features: NewWindowFeatures) -> NewWindowResponse<tauri::Wry> {
    let Some(id) = app.state::<Expected>().take(url.as_str()) else { return NewWindowResponse::Allow };
    let made = WebviewWindowBuilder::new(app, format!("{LABEL}{id}"), WebviewUrl::External(url.clone()))
        .window_features(features)
        .title("Foresail")
        .inner_size(760.0, 840.0)
        .min_inner_size(460.0, 480.0)
        .decorations(false)
        .shadow(true)
        .center()
        // Shown once there's something in it.
        .visible(false)
        .on_navigation(|url| url.scheme() == "about" && url.path() == "blank")
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build();
    match made {
        Ok(window) => NewWindowResponse::Create { window },
        Err(e) => {
            eprintln!("Couldn't open a window for a chat: {e}");
            NewWindowResponse::Deny
        }
    }
}

/// Without an id it's about the main window.
#[tauri::command(async)]
pub fn chat_window(app: AppHandle, expected: State<'_, Expected>, id: String, what: String, zoom: Option<f64>, title: Option<String>, address: Option<String>) -> Result<(), String> {
    if what == "expect" {
        *expected.0.lock().unwrap() = address.map(|a| (a, id));
        return Ok(());
    }
    if id.is_empty() {
        crate::tray::show(&app);
        return Ok(());
    }
    // It may have been closed just now.
    let Some(window) = app.get_webview_window(&format!("{LABEL}{id}")) else { return Ok(()) };
    if let Some(zoom) = zoom {
        let _ = window.set_zoom(zoom);
    }
    if let Some(title) = title {
        let _ = window.set_title(&title);
    }
    match what.as_str() {
        "show" | "focus" => window.show().and_then(|_| window.unminimize()).and_then(|_| window.set_focus()),
        "minimize" => window.minimize(),
        "maximize" => window.is_maximized().and_then(|big| if big { window.unmaximize() } else { window.maximize() }),
        "drag" => window.start_dragging(),
        "above" => window.set_always_on_top(true),
        "level" => window.set_always_on_top(false),
        "close" => window.destroy(),
        _ => Ok(()),
    }
    .map_err(|e| e.to_string())
}

pub fn closed(app: &AppHandle, id: &str) {
    let _ = app.emit_to("main", "chat-window-closed", id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_address_it_gave_out_gets_a_window() {
        let expected = Expected(Mutex::new(Some(("about:blank#code".into(), "a".into()))));
        assert_eq!(expected.take("about:blank"), None);
        assert_eq!(expected.take("about:blank#other"), None);
        assert_eq!(expected.take("about:blank#code").as_deref(), Some("a"));
        assert_eq!(expected.take("about:blank#code"), None);
    }
}
