//! The keys paired phones use. Kept by Windows Credential Manager, like API keys.

use tauri::AppHandle;

fn entry(app: &AppHandle) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, "remote control").map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn remote_load(app: AppHandle) -> Result<Option<String>, String> {
    match entry(&app)?.get_password() {
        Ok(text) => Ok(Some(text)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command(async)]
pub fn remote_save(app: AppHandle, secret: Option<String>) -> Result<(), String> {
    match secret {
        Some(text) => entry(&app)?.set_password(&text).map_err(|e| e.to_string()),
        None => match entry(&app)?.delete_credential() {
            Err(keyring::Error::NoEntry) | Ok(()) => Ok(()),
            Err(e) => Err(e.to_string()),
        },
    }
}
