//! Copies of pasted and dropped images, kept beside the saved threads until their thread is deleted.

use base64::{Engine, prelude::BASE64_STANDARD};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

const LIMIT: u64 = 40 * 1024 * 1024;

fn uploads(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("uploads");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Saves a file that has no place on disk yet, and says where it went.
#[tauri::command(async)]
pub fn save_upload(app: AppHandle, name: String, data: String) -> Result<String, String> {
    let bytes = BASE64_STANDARD.decode(data).map_err(|e| e.to_string())?;
    let safe: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' })
        .collect();
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let path = uploads(&app)?.join(format!("{stamp}-{safe}"));
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command(async)]
pub fn read_upload(path: String) -> Result<String, String> {
    if let Some(at) = crate::ssh::place(&path) {
        return crate::ssh::read(&at, LIMIT).map(|b| BASE64_STANDARD.encode(b));
    }
    if fs::metadata(&path).map_err(|e| e.to_string())?.len() > LIMIT {
        return Err("That file is too large to load.".into());
    }
    fs::read(path).map(|b| BASE64_STANDARD.encode(b)).map_err(|e| e.to_string())
}

/// Deletes every copy no thread uses any more, such as pictures that were never sent.
#[tauri::command(async)]
pub fn prune_uploads(app: AppHandle, keep: Vec<String>) -> Result<(), String> {
    for entry in fs::read_dir(uploads(&app)?).map_err(|e| e.to_string())?.flatten() {
        if !keep.iter().any(|k| Path::new(k) == entry.path()) {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}

/// Deletes copies made by `save_upload`. Anything outside that folder is left alone.
#[tauri::command(async)]
pub fn remove_uploads(app: AppHandle, paths: Vec<String>) -> Result<(), String> {
    let dir = uploads(&app)?;
    for path in paths {
        let path = Path::new(&path);
        if path.parent() == Some(dir.as_path()) {
            let _ = fs::remove_file(path);
        }
    }
    Ok(())
}
