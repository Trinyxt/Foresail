//! Folders and files named in a chat, shown in File Explorer when they're clicked. Nothing is ever run or opened in another program.

use std::path::{Component, Path, PathBuf, Prefix};

/// Where a written path leads on this computer. Never to another one, since asking it for a file would tell it who's signed in here.
fn local(written: &str) -> Option<PathBuf> {
    let mut path = written.replace('/', "\\");
    if let Some(rest) = path.strip_prefix("~\\") {
        path = format!("{}\\{rest}", std::env::var("USERPROFILE").ok()?);
    } else if let Some((name, rest)) = path.strip_prefix('%').and_then(|p| p.split_once('%')) {
        path = format!("{}{rest}", std::env::var(name).ok()?);
    }
    let path = std::path::absolute(on_a_drive(Path::new(&path))?).ok()?;
    on_a_drive(&path)?;
    Some(path)
}

fn on_a_drive(path: &Path) -> Option<&Path> {
    let mut parts = path.components();
    let drive = matches!(parts.next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)));
    (drive && parts.next() == Some(Component::RootDir)).then_some(path)
}

/// "folder", "file" or nothing for each.
#[tauri::command(async)]
pub fn paths_here(paths: Vec<String>) -> Vec<Option<&'static str>> {
    let kind = |p: &String| Some(if std::fs::metadata(local(p)?).ok()?.is_dir() { "folder" } else { "file" });
    paths.iter().map(kind).collect()
}

#[tauri::command(async)]
pub fn show_path(path: String) -> Result<(), String> {
    let path = local(&path).filter(|p| p.exists()).ok_or("It isn't there any more.")?;
    if path.is_dir() {
        tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
    } else {
        tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_is_here_and_nothing_elsewhere() {
        let dir = std::env::temp_dir().join(format!("foresail paths {}", std::process::id()));
        std::fs::create_dir_all(dir.join("in side")).unwrap();
        std::fs::write(dir.join("a.txt"), "a").unwrap();
        let at = |rest: &str| format!("{}{rest}", dir.display());
        let found = paths_here(vec![
            at(""),
            at("\\in side\\").replace('\\', "/"),
            at("\\in side\\..\\a.txt"),
            at("\\missing"),
            "%SystemRoot%\\System32".into(),
            "~/".into(),
            "%NOT_A_THING%\\x".into(),
        ]);
        assert_eq!(found, [Some("folder"), Some("folder"), Some("file"), None, Some("folder"), Some("folder"), None]);
        for away in ["\\\\localhost\\C$", "//localhost/C$", "\\\\?\\C:\\", "C:", "a.txt", "", "\\Windows"] {
            assert!(local(away).is_none(), "{away}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
