//! What Foresail keeps between runs. Each conversation has a file of its own, so a new message only rewrites
//! the one it's in.

use serde::de::IgnoredAny;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, ipc::Response};

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn plain(id: &str) -> bool {
    !id.is_empty() && id.len() < 100 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Written beside the real file and swapped in, so a crash can't leave half a file.
pub fn write(file: &Path, text: &str) -> Result<(), String> {
    let temp = file.with_extension("json.tmp");
    let mut done = fs::write(&temp, text).and_then(|_| fs::rename(&temp, file));
    // Windows won't replace a file while something else has it open, such as a virus scan. That's over in a moment.
    for _ in 0..20 {
        if done.is_ok() {
            break;
        }
        thread::sleep(Duration::from_millis(50));
        done = fs::write(&temp, text).and_then(|_| fs::rename(&temp, file));
    }
    done.map_err(|e| format!("{}: {e}", file.display()))
}

/// A file that can't be read is set aside rather than saved over.
fn read(file: &Path) -> Result<Option<String>, String> {
    if !file.exists() {
        return Ok(None);
    }
    let bytes = fs::read(file).map_err(|e| e.to_string())?;
    match String::from_utf8(bytes) {
        Ok(text) if serde_json::from_str::<IgnoredAny>(&text).is_ok() => Ok(Some(text)),
        _ => {
            let _ = fs::rename(file, file.with_extension("broken"));
            Ok(None)
        }
    }
}

fn load(dir: &Path) -> Result<String, String> {
    let mut all = String::from("{\"state\":");
    all.push_str(read(&dir.join("state.json"))?.as_deref().unwrap_or("null"));
    all.push_str(",\"chats\":{");
    let mut first = true;
    for entry in fs::read_dir(dir.join("chats")).into_iter().flatten().flatten() {
        let path = entry.path();
        let id = path.file_stem().unwrap_or_default().to_string_lossy();
        if path.extension().is_none_or(|e| e != "json") || !plain(&id) {
            continue;
        }
        if let Some(chat) = read(&path)? {
            if !std::mem::take(&mut first) {
                all.push(',');
            }
            all.push_str(&format!("\"{id}\":"));
            all.push_str(&chat);
        }
    }
    all.push_str("}}");
    Ok(all)
}

fn save(dir: &Path, state: Option<String>, chats: HashMap<String, String>, gone: Vec<String>) -> Result<(), String> {
    let place = dir.join("chats");
    let main = dir.join("state.json");
    if !place.exists() {
        // Conversations used to be in the main file. That one is kept, in case anything goes wrong with the move.
        if main.exists() {
            fs::copy(&main, dir.join("state-before-chats.json")).map_err(|e| e.to_string())?;
        }
        fs::create_dir_all(&place).map_err(|e| e.to_string())?;
    }
    // Conversations go first, so the list never names one that isn't there.
    for (id, chat) in chats.iter().filter(|(id, _)| plain(id)) {
        write(&place.join(format!("{id}.json")), chat)?;
    }
    if let Some(state) = state {
        write(&main, &state)?;
    }
    for id in gone.iter().filter(|id| plain(id)) {
        let _ = fs::remove_file(place.join(format!("{id}.json")));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn load_state(app: AppHandle) -> Result<Response, String> {
    load(&folder(&app)?).map(Response::new)
}

#[tauri::command(async)]
pub fn save_state(app: AppHandle, state: Option<String>, chats: HashMap<String, String>, gone: Vec<String>) -> Result<(), String> {
    save(&folder(&app)?, state, chats, gone)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(windows)]
    fn waits_for_a_file_in_use() {
        use std::os::windows::fs::OpenOptionsExt;
        let file = std::env::temp_dir().join(format!("foresail-busy-{}.json", std::process::id()));
        fs::write(&file, "1").unwrap();
        // Open without letting anyone replace it, for a while.
        let held = fs::OpenOptions::new().read(true).share_mode(1).open(&file).unwrap();
        thread::spawn(move || (thread::sleep(Duration::from_millis(200)), drop(held)));
        write(&file, "2").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "2");
        assert!(!file.with_extension("json.tmp").exists());
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn saves_each_chat_on_its_own() {
        let dir = std::env::temp_dir().join(format!("foresail-saved-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let one = |id: &str, text: &str| HashMap::from([(id.to_string(), text.to_string())]);
        assert_eq!(load(&dir).unwrap(), r#"{"state":null,"chats":{}}"#);

        // The older way, with everything in one file.
        fs::write(dir.join("state.json"), r#"{"threads":[{"id":"a","items":[1]}]}"#).unwrap();
        save(&dir, Some(r#"{"threads":[{"id":"a"}]}"#.into()), one("a", "[1]"), vec![]).unwrap();
        assert!(fs::read_to_string(dir.join("state-before-chats.json")).unwrap().contains("items"));
        assert_eq!(load(&dir).unwrap(), r#"{"state":{"threads":[{"id":"a"}]},"chats":{"a":[1]}}"#);

        // Only a conversation, and one with a name that would land somewhere else.
        save(&dir, None, one("a", "[1,2]"), vec![]).unwrap();
        save(&dir, None, one("../b", "[]"), vec!["../state".into()]).unwrap();
        assert!(!dir.join("b.json").exists() && dir.join("state.json").exists());
        assert!(load(&dir).unwrap().ends_with(r#""chats":{"a":[1,2]}}"#));

        // A damaged file is set aside, and the rest still opens.
        save(&dir, None, one("c", "[3"), vec![]).unwrap();
        assert!(load(&dir).unwrap().ends_with(r#""chats":{"a":[1,2]}}"#));
        assert!(dir.join("chats/c.broken").exists());

        save(&dir, None, HashMap::new(), vec!["a".into()]).unwrap();
        assert!(load(&dir).unwrap().ends_with(r#""chats":{}}"#));
        fs::remove_dir_all(dir).unwrap();
    }
}
