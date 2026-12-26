//! Windows alerts about chats. Clicking one brings the window up with that chat open.

use std::{collections::HashMap, fs, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
use windows::{
    Data::Xml::Dom::XmlDocument,
    Foundation::TypedEventHandler,
    UI::Notifications::{ToastNotification, ToastNotificationManager},
    core::HSTRING,
};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

/// The alerts that are out, by chat. Windows only reports a click while they're kept.
#[derive(Default)]
pub struct Alerts(Mutex<HashMap<String, ToastNotification>>);

/// Gives Windows the name and picture to show with them.
pub fn register(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let folder = app.path().app_local_data_dir()?;
    fs::create_dir_all(&folder)?;
    let icon = folder.join("alert.png");
    fs::write(&icon, include_bytes!("../icons/128x128.png"))?;
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(format!(r"Software\Classes\AppUserModelId\{}", app.config().identifier))?;
    key.set_value("DisplayName", &"Foresail")?;
    key.set_value("IconUri", &icon.as_os_str())?;
    Ok(())
}

fn escape(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            // Not allowed in XML at all.
            c if c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}') => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// One at a time for each chat. A newer one takes the place of the last.
#[tauri::command(async)]
pub fn notify(app: AppHandle, alerts: State<'_, Alerts>, chat: String, title: String, text: String) -> Result<(), String> {
    let send = || -> windows::core::Result<ToastNotification> {
        let xml = XmlDocument::new()?;
        xml.LoadXml(&HSTRING::from(format!(r#"<toast><visual><binding template="ToastGeneric"><text hint-maxLines="1">{}</text><text>{}</text></binding></visual></toast>"#, escape(&title), escape(&text))))?;
        let toast = ToastNotification::CreateToastNotification(&xml)?;
        toast.SetTag(&HSTRING::from(&chat))?;
        let (at_click, id) = (app.clone(), chat.clone());
        toast.Activated(&TypedEventHandler::new(move |_, _| {
            show_window(&at_click);
            let _ = at_click.emit("open-chat", &id);
            Ok(())
        }))?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(&app.config().identifier))?.Show(&toast)?;
        Ok(toast)
    };
    let toast = send().map_err(|e| e.message())?;
    alerts.0.lock().unwrap().insert(chat, toast);
    Ok(())
}

/// Takes them all away, once they've been seen or can't be clicked any more.
pub fn clear(app: &AppHandle) {
    let gone = std::mem::take(&mut *app.state::<Alerts>().0.lock().unwrap());
    if !gone.is_empty() {
        let _ = ToastNotificationManager::History().and_then(|h| h.ClearWithId(&HSTRING::from(&app.config().identifier)));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn escapes_what_xml_cant_hold() {
        assert_eq!(super::escape("a<b> & \u{0}\"c\"\n"), "a&lt;b&gt; &amp;  \"c\" ");
    }
}
