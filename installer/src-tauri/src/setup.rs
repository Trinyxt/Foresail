use flate2::read::DeflateDecoder;
use std::{
    env, fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    process::Command,
};
use windows::{
    Win32::{
        System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile},
        UI::{
            Shell::{FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, KF_FLAG_DEFAULT, SHGetKnownFolderPath, ShellExecuteW, ShellLink},
            WindowsAndMessaging::{IDOK, MB_ICONINFORMATION, MB_OKCANCEL, MessageBoxW, SW_SHOWNORMAL},
        },
    },
    core::{GUID, HSTRING, Interface, w},
};
use winreg::{RegKey, enums::*};

const APP: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/app.deflate"));
const SIZE: &str = env!("APP_SIZE");
pub const VERSION: &str = env!("APP_VERSION");

// Set when building a copy to test with, which then can't touch the real one.
pub const NAME: &str = match option_env!("SETUP_NAME") {
    Some(name) => name,
    None => "Foresail",
};
/// The app's identifier, which is where it keeps chats and settings.
const DATA: &str = match option_env!("SETUP_DATA") {
    Some(name) => name,
    None => "com.swagharness.app",
};
pub const EXE: &str = "Foresail.exe";
const REMOVER: &str = "Uninstall Foresail.exe";
const PUBLISHER: &str = "raicug";
const SITE: &str = "https://github.com/raicug/Foresail";

fn key() -> String {
    format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{NAME}")
}

fn read(name: &str) -> Option<String> {
    RegKey::predef(HKEY_CURRENT_USER).open_subkey(key()).ok()?.get_value(name).ok()
}

/// The version that's installed.
pub fn installed() -> Option<String> {
    folder().join(EXE).exists().then(|| read("DisplayVersion")).flatten()
}

/// Where it is, or where it would go.
pub fn folder() -> PathBuf {
    read("InstallLocation").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Programs").join(NAME))
}

fn known(id: &GUID) -> Result<PathBuf, String> {
    unsafe {
        let text = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).map_err(|e| e.message())?;
        let path = text.to_string().map_err(|e| e.to_string());
        CoTaskMemFree(Some(text.0 as _));
        path.map(PathBuf::from)
    }
}

fn shortcut(place: &GUID) -> Result<PathBuf, String> {
    Ok(known(place)?.join(format!("{NAME}.lnk")))
}

pub fn on_desktop() -> bool {
    shortcut(&FOLDERID_Desktop).is_ok_and(|p| p.exists())
}

fn make_shortcut(at: &Path, exe: &Path) -> windows::core::Result<()> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(exe))?;
        link.SetWorkingDirectory(&HSTRING::from(exe.parent().unwrap_or(exe)))?;
        link.SetDescription(w!("Run your coding agents in one place"))?;
        link.cast::<IPersistFile>()?.Save(&HSTRING::from(at), true)
    }
}

fn gone(done: io::Result<()>) -> io::Result<()> {
    match done {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Windows keeps the file of a running program locked. That's how to tell it's open.
fn explain(e: io::Error, what: &Path) -> String {
    match e.raw_os_error() {
        // Access denied, or in use.
        Some(5 | 32) if what.ends_with(EXE) => format!("{NAME} is open. Close it, then try again."),
        Some(112) => "There isn't enough space on this disk.".into(),
        Some(5) => format!("Windows doesn't allow writing to {}. Choose another folder.", what.display()),
        _ => format!("{}: {e}", what.display()),
    }
}

pub fn install(folder: &Path, desktop: bool) -> Result<(), String> {
    if !folder.is_absolute() {
        return Err("Choose a folder to install to.".into());
    }
    let previous = installed().map(|_| self::folder()).filter(|p| p != folder);
    if let Some(old) = &previous {
        let exe = old.join(EXE);
        gone(fs::remove_file(&exe)).map_err(|e| explain(e, &exe))?;
        let _ = fs::remove_file(old.join(REMOVER));
        let _ = fs::remove_dir(old);
    }

    fs::create_dir_all(folder).map_err(|e| explain(e, folder))?;
    let exe = folder.join(EXE);
    // Unpacked beside the old one first. If that fails, what was there still works.
    let fresh = folder.join("Foresail.new");
    let unpacked = fs::File::create(&fresh).and_then(|mut f| io::copy(&mut DeflateDecoder::new(APP), &mut f)).map_err(|e| explain(e, folder));
    match unpacked {
        Ok(n) if n.to_string() == SIZE => {}
        failed => {
            let _ = fs::remove_file(&fresh);
            return Err(failed.err().unwrap_or("This installer is damaged. Download it again.".into()));
        }
    }
    if let Err(e) = fs::rename(&fresh, &exe) {
        let _ = fs::remove_file(&fresh);
        return Err(explain(e, &exe));
    }

    let me = env::current_exe().map_err(|e| e.to_string())?;
    let remover = folder.join(REMOVER);
    if me != remover {
        fs::copy(&me, &remover).map_err(|e| explain(e, &remover))?;
    }

    make_shortcut(&shortcut(&FOLDERID_Programs)?, &exe).map_err(|e| format!("Couldn't add it to the Start menu. {}", e.message()))?;
    let at = shortcut(&FOLDERID_Desktop)?;
    if desktop {
        make_shortcut(&at, &exe).map_err(|e| format!("Couldn't add it to the desktop. {}", e.message()))?;
    } else {
        let _ = fs::remove_file(at);
    }
    register(folder, &exe, &remover).map_err(|e| format!("Couldn't add it to Windows' list of apps. {e}"))
}

/// What Settings, Apps shows.
fn register(folder: &Path, exe: &Path, remover: &Path) -> io::Result<()> {
    let (list, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(key())?;
    let remove = format!("\"{}\" --uninstall", remover.display());
    let size = [exe, remover].iter().filter_map(|p| p.metadata().ok()).map(|m| m.len() / 1024).sum::<u64>() as u32;
    list.set_value("DisplayName", &NAME)?;
    list.set_value("DisplayVersion", &VERSION)?;
    list.set_value("DisplayIcon", &exe.as_os_str())?;
    list.set_value("Publisher", &PUBLISHER)?;
    list.set_value("URLInfoAbout", &SITE)?;
    list.set_value("InstallLocation", &folder.as_os_str())?;
    list.set_value("QuietUninstallString", &format!("{remove} /S"))?;
    list.set_value("UninstallString", &remove)?;
    list.set_value("EstimatedSize", &size)?;
    list.set_value("NoModify", &1u32)?;
    list.set_value("NoRepair", &1u32)
}

/// Only takes away what it put there. Anything else in the folder stays, and so does the folder then.
pub fn uninstall(data: bool) -> Result<(), String> {
    let folder = folder();
    let exe = folder.join(EXE);
    gone(fs::remove_file(&exe)).map_err(|e| explain(e, &exe))?;
    if data {
        forget()?;
    }
    for place in [&FOLDERID_Programs, &FOLDERID_Desktop] {
        let at = shortcut(place)?;
        gone(fs::remove_file(&at)).map_err(|e| explain(e, &at))?;
    }
    let remover = folder.join(REMOVER);
    // Without a window it runs from the folder it's removing. A running program can't be deleted, only moved.
    if fs::remove_file(&remover).is_err() {
        let _ = fs::rename(&remover, env::temp_dir().join(format!("foresail-removed-{}.exe", std::process::id())));
    }
    let _ = fs::remove_dir(&folder);
    // The name and picture the app gave Windows for its alerts.
    let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(format!(r"Software\Classes\AppUserModelId\{DATA}"));
    gone(RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(key())).map_err(|e| e.to_string())
}

/// Chats, settings, and the API keys kept in Windows.
fn forget() -> Result<(), String> {
    let place = |var: &str| env::var_os(var).map(|p| PathBuf::from(p).join(DATA)).ok_or(format!("Windows didn't say where {var} is."));
    let kept = place("APPDATA")?;
    let agents = fs::read(kept.join("state.json")).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
    for id in agents.iter().flat_map(|s| s["agents"].as_array().into_iter().flatten()).filter_map(|a| a["id"].as_str()) {
        let _ = keyring::Entry::new(DATA, id).and_then(|e| e.delete_credential());
    }
    for folder in [kept, place("LOCALAPPDATA")?] {
        gone(fs::remove_dir_all(&folder)).map_err(|e| format!("Couldn't delete {}. {e}", folder.display()))?;
    }
    Ok(())
}

/// Carries on from a copy in the temporary folder. False when this already is that copy.
pub fn moved_out() -> bool {
    let Ok(me) = env::current_exe() else { return false };
    if me.parent() != Some(&folder()) {
        return false;
    }
    let copy = env::temp_dir().join("Uninstall Foresail.exe");
    let _ = fs::remove_file(&copy);
    fs::copy(&me, &copy).is_ok() && Command::new(copy).arg("--uninstall").current_dir(env::temp_dir()).spawn().is_ok()
}

/// Whether Windows has the part that draws both this window and the app. Windows 11 always does.
pub fn webview() -> bool {
    let id = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    [(HKEY_LOCAL_MACHINE, format!(r"SOFTWARE\WOW6432Node\{id}")), (HKEY_LOCAL_MACHINE, format!(r"SOFTWARE\{id}")), (HKEY_CURRENT_USER, format!(r"Software\{id}"))]
        .iter()
        .filter_map(|(root, path)| RegKey::predef(*root).open_subkey(path).ok()?.get_value::<String, _>("pv").ok())
        .any(|v| !v.is_empty() && v != "0.0.0.0")
}

pub fn offer_webview() {
    unsafe {
        let text = w!("Foresail needs Microsoft Edge WebView2, which isn't on this computer.\n\nChoose OK to download it from Microsoft. Install it, then open this again.");
        if MessageBoxW(None, text, w!("Foresail setup"), MB_OKCANCEL | MB_ICONINFORMATION) == IDOK {
            ShellExecuteW(None, w!("open"), w!("https://go.microsoft.com/fwlink/p/?LinkId=2124703"), None, None, SW_SHOWNORMAL);
        }
    }
}
