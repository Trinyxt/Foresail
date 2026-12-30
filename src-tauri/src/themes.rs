//! Themes installed in VS Code and the editors made from it. They're only read.

use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashSet,
    env, fs,
    path::{Path, PathBuf},
};

/// Bigger than any real theme.
const LIMIT: u64 = 5 * 1024 * 1024;

#[derive(Serialize, Clone)]
pub struct Found {
    name: String,
    dark: bool,
    path: String,
    #[serde(skip)]
    extension: PathBuf,
}

/// Where the editors keep extensions: the ones that were added, and the ones they come with.
fn places() -> Vec<PathBuf> {
    let at = |var: &str| env::var_os(var).map(PathBuf::from);
    let mut all = Vec::new();
    if let Some(home) = at("USERPROFILE") {
        all.extend([".vscode", ".vscode-insiders", ".vscode-oss", ".cursor", ".windsurf"].map(|n| home.join(n).join("extensions")));
    }
    let programs = [at("LOCALAPPDATA").map(|p| p.join("Programs")), at("ProgramFiles")];
    for app in programs.into_iter().flatten().flat_map(|p| ["Microsoft VS Code", "Microsoft VS Code Insiders", "VSCodium", "cursor", "Windsurf"].map(|n| p.join(n))) {
        all.push(app.join("resources/app/extensions"));
        // Newer versions have a folder for each version.
        all.extend(fs::read_dir(app).into_iter().flatten().flatten().map(|d| d.path().join("resources/app/extensions")));
    }
    all
}

fn json(path: &Path) -> Option<Value> {
    serde_json::from_str(text(path)?.trim_start_matches('\u{feff}')).ok()
}

fn text(path: &Path) -> Option<String> {
    (fs::metadata(path).ok()?.len() <= LIMIT).then(|| fs::read_to_string(path).ok())?
}

/// A file an extension points at. Never one outside the extension.
fn inside(extension: &Path, from: &Path, to: &str) -> Option<PathBuf> {
    let path = fs::canonicalize(from.join(to)).ok()?;
    path.starts_with(fs::canonicalize(extension).ok()?).then_some(path)
}

fn themes_in(place: &Path) -> Vec<Found> {
    // Removed ones stay on disk until the editor starts again.
    let removed = json(&place.join(".obsolete")).unwrap_or_default();
    let mut all = Vec::new();
    for entry in fs::read_dir(place).into_iter().flatten().flatten() {
        let extension = entry.path();
        if removed.get(entry.file_name().to_string_lossy().as_ref()).is_some() {
            continue;
        }
        let Some(about) = json(&extension.join("package.json")) else { continue };
        let Some(themes) = about["contributes"]["themes"].as_array() else { continue };
        let words = json(&extension.join("package.nls.json")).unwrap_or_default();
        for theme in themes {
            let (Some(label), Some(path)) = (theme["label"].as_str().or(theme["id"].as_str()), theme["path"].as_str()) else { continue };
            let Some(path) = inside(&extension, &extension, path) else { continue };
            // Very old themes are in another format.
            if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) {
                continue;
            }
            let word = label.strip_prefix('%').and_then(|l| l.strip_suffix('%')).map(|key| &words[key]);
            let name = word.and_then(|w| w.as_str().or(w["message"].as_str())).unwrap_or(label).to_string();
            all.push(Found { name, dark: !matches!(theme["uiTheme"].as_str(), Some("vs" | "hc-light")), path: path.display().to_string(), extension: extension.clone() });
        }
    }
    all
}

fn find(places: Vec<PathBuf>) -> Vec<Found> {
    let mut seen = HashSet::new();
    // The same theme can be in several editors, or there in two versions.
    let mut all: Vec<Found> = places.iter().flat_map(|p| themes_in(p)).filter(|t| seen.insert(t.name.to_lowercase())).collect();
    all.sort_by_key(|t| t.name.to_lowercase());
    all
}

/// The file another theme builds on, if it does. Theme files can have comments, so they aren't plain JSON.
fn include(text: &str) -> Option<&str> {
    let rest = text.split_once("\"include\"")?.1.trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;
    Some(rest.split_once('"')?.0)
}

fn read(theme: &Found) -> Option<Vec<String>> {
    let mut path = PathBuf::from(&theme.path);
    let mut all = vec![text(&path)?];
    while all.len() < 6 {
        let Some(next) = include(&all[all.len() - 1]).and_then(|to| inside(&theme.extension, path.parent()?, to)) else { break };
        let Some(text) = text(&next) else { break };
        all.push(text);
        path = next;
    }
    Some(all)
}

#[tauri::command(async)]
pub fn editor_themes() -> Vec<Found> {
    find(places())
}

/// What's in some of the themes that were found, each followed by the files it builds on. Empty for one that can't be read.
#[tauri::command(async)]
pub fn editor_themes_read(paths: Vec<String>) -> Vec<Vec<String>> {
    let all = find(places());
    paths.iter().map(|p| all.iter().find(|t| t.path == *p).and_then(read).unwrap_or_default()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_themes_and_what_they_build_on() {
        let at = env::temp_dir().join(format!("foresail-themes-{}", std::process::id()));
        let put = |path: &str, text: &str| {
            let path = at.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        };
        put("ext/harbour-1/package.json", r#"{"contributes":{"themes":[{"label":"%night%","uiTheme":"vs-dark","path":"./themes/night.json"},{"label":"Day","uiTheme":"vs","path":"./themes/day.json"},{"label":"Old","uiTheme":"vs","path":"./old.tmTheme"},{"label":"Outside","uiTheme":"vs","path":"../../secret.json"},{"label":"Gone","path":"./none.json"}]}}"#);
        put("ext/harbour-1/package.nls.json", r#"{"night":"Harbour Night"}"#);
        put("ext/harbour-1/themes/night.json", "{ // a note\n \"include\" : \"./base.json\" }");
        put("ext/harbour-1/themes/base.json", r#"{"include":"../../../secret.json"}"#);
        put("ext/harbour-1/themes/day.json", "{}");
        put("ext/harbour-1/old.tmTheme", "<plist/>");
        put("secret.json", r#"{"secret":1}"#);
        put("ext/removed-1/package.json", r#"{"contributes":{"themes":[{"label":"Removed","path":"./a.json"}]}}"#);
        put("ext/removed-1/a.json", "{}");
        put("ext/.obsolete", r#"{"removed-1":true}"#);
        put("ext/broken/package.json", "{");
        // The same one, in another editor.
        put("ext2/harbour-1/package.json", r#"{"contributes":{"themes":[{"label":"day","uiTheme":"vs","path":"./day.json"}]}}"#);
        put("ext2/harbour-1/day.json", "{}");
        let all = find(vec![at.join("nowhere"), at.join("ext"), at.join("ext2")]);
        assert_eq!(all.iter().map(|t| (t.name.as_str(), t.dark)).collect::<Vec<_>>(), [("Day", false), ("Harbour Night", true)]);
        let night = read(&all[1]).unwrap();
        assert_eq!(night.len(), 2);
        assert!(!night.concat().contains("\"secret\""));
        fs::remove_dir_all(at).unwrap();
    }
}
