//! The fonts on this PC, and font files someone added. Those are copied beside the saved threads, so nothing is installed.

use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, ipc::Response};
use windows::Win32::{
    Foundation::LPARAM,
    Graphics::Gdi::{DEFAULT_CHARSET, EnumFontFamiliesExW, GetDC, LOGFONTW, ReleaseDC, SYMBOL_CHARSET, TEXTMETRICW},
};

const LIMIT: u64 = 30 * 1024 * 1024;

#[derive(Serialize)]
pub struct Installed {
    name: String,
    /// Every letter is as wide as the next, as code needs.
    fixed: bool,
}

unsafe extern "system" fn found(font: *const LOGFONTW, _: *const TEXTMETRICW, _: u32, to: LPARAM) -> i32 {
    // Both are what `fonts_installed` handed over, and are only used while it waits.
    let (font, all) = unsafe { (&*font, &mut *(to.0 as *mut BTreeMap<String, bool>)) };
    let end = font.lfFaceName.iter().position(|c| *c == 0).unwrap_or(font.lfFaceName.len());
    let name = String::from_utf16_lossy(&font.lfFaceName[..end]);
    // An @ is the same font again, for writing downwards.
    if !name.is_empty() && !name.starts_with('@') && font.lfCharSet != SYMBOL_CHARSET {
        all.insert(name, font.lfPitchAndFamily & 3 == 1);
    }
    1
}

#[tauri::command(async)]
pub fn fonts_installed() -> Vec<Installed> {
    let mut all = BTreeMap::<String, bool>::new();
    let every = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
    unsafe {
        let screen = GetDC(None);
        EnumFontFamiliesExW(screen, &every, Some(found), LPARAM(&raw mut all as isize), 0);
        ReleaseDC(None, screen);
    }
    all.into_iter().map(|(name, fixed)| Installed { name, fixed }).collect()
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("fonts");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Whether a file starts the way fonts do.
fn is_font(bytes: &[u8]) -> bool {
    matches!(bytes.get(..4), Some([0, 1, 0, 0] | b"OTTO" | b"true" | b"wOFF" | b"wOF2"))
}

/// A name for the copy, with nothing in it that could lead to another folder.
fn plain(path: &Path) -> Option<String> {
    let ending = path.extension()?.to_str()?.to_lowercase();
    if !matches!(ending.as_str(), "ttf" | "otf" | "woff" | "woff2") {
        return None;
    }
    let name: String = path.file_stem()?.to_string_lossy().chars().map(|c| if c.is_alphanumeric() || matches!(c, '-' | '_') { c } else { ' ' }).collect();
    let name: String = name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
    (!name.is_empty()).then(|| format!("{name}.{ending}"))
}

fn add(dir: &Path, path: &Path) -> Result<String, String> {
    let name = plain(path).ok_or("Pick a font file that ends in .ttf, .otf, .woff or .woff2.")?;
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > LIMIT {
        return Err("That font is over 30 MB.".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if !is_font(&bytes) {
        return Err(format!("{name} isn't a font."));
    }
    fs::write(dir.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

/// One that was added. Its name can't point anywhere else.
fn own(dir: &Path, file: &str) -> Result<PathBuf, String> {
    if plain(Path::new(file)).as_deref() != Some(file) {
        return Err("There's no font called that.".into());
    }
    Ok(dir.join(file))
}

#[tauri::command(async)]
pub fn fonts_added(app: AppHandle) -> Result<Vec<String>, String> {
    let mut all: Vec<String> = fs::read_dir(folder(&app)?).map_err(|e| e.to_string())?.flatten().filter_map(|f| f.file_name().into_string().ok()).filter(|f| plain(Path::new(f)).as_deref() == Some(f)).collect();
    all.sort();
    Ok(all)
}

#[tauri::command(async)]
pub fn font_add(app: AppHandle, path: String) -> Result<String, String> {
    add(&folder(&app)?, Path::new(&path))
}

#[tauri::command(async)]
pub fn font_read(app: AppHandle, file: String) -> Result<Response, String> {
    fs::read(own(&folder(&app)?, &file)?).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn font_remove(app: AppHandle, file: String) -> Result<(), String> {
    fs::remove_file(own(&folder(&app)?, &file)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_fonts_windows_comes_with() {
        let all = fonts_installed();
        let fixed = |name: &str| all.iter().find(|f| f.name == name).map(|f| f.fixed);
        assert_eq!((fixed("Arial"), fixed("Courier New"), fixed("Wingdings")), (Some(false), Some(true), None));
        assert!(all.iter().all(|f| !f.name.starts_with('@')));
    }

    #[test]
    fn only_fonts_are_added_and_nothing_leaves_the_folder() {
        let at = std::env::temp_dir().join(format!("foresail-fonts-{}", std::process::id()));
        let dir = at.join("fonts");
        fs::create_dir_all(&dir).unwrap();
        let file = |name: &str, bytes: &[u8]| {
            fs::write(at.join(name), bytes).unwrap();
            at.join(name)
        };
        assert_eq!(add(&dir, &file("My Font[wght].TTF", &[0, 1, 0, 0, 9])).unwrap(), "My Font wght.ttf");
        assert!(dir.join("My Font wght.ttf").exists());
        assert!(add(&dir, &file("page.ttf", b"<html>")).is_err());
        assert!(add(&dir, &file("key.pem", &[0, 1, 0, 0])).is_err());
        assert!(own(&dir, "My Font wght.ttf").is_ok());
        for bad in ["../state.json", "..\\x.ttf", "C:\\x.ttf", "a/b.ttf", "state.json", ".ttf", ""] {
            assert!(own(&dir, bad).is_err(), "{bad}");
        }
        fs::remove_dir_all(at).unwrap();
    }
}
