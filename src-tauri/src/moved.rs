//! The app's data used to be under another name. This brings all of it along, once: chats, settings, undo history,
//! saved keys, and where Claude keeps the chats that work on other computers.

use std::{
    env, fs, io,
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

/// What it was called until 0.24. Only for finding what's still there.
const OLD: &str = "com.swagharness.app";
/// In the folder from before it moves until everything in it has been put right.
const UNFINISHED: &str = "moving";
/// In a folder that was copied, because something had it open. It can go.
const DONE: &str = "moved";

/// Before anything else, since all of it reads from there. An error means the app shouldn't open: it would be empty.
pub fn bring_along(new: &str) -> Result<(), String> {
    // A test copy has a name of its own, and never touches the real one's data.
    let old = if cfg!(debug_assertions) { env::var("FORESAIL_WAS").ok() } else { None }.or((new == "Foresail").then(|| OLD.into()));
    let (Some(old), Some(roaming), Some(local)) = (old, env::var_os("APPDATA"), env::var_os("LOCALAPPDATA")) else { return Ok(()) };
    let [from, to] = [&old[..], new].map(|n| Path::new(&roaming).join(n));
    folder(&from, &to).map_err(|e| format!("Foresail keeps its data in a new folder now, and your chats couldn't be moved there. Nothing has been lost. Restart your PC and open Foresail again.\n\n{e}"))?;
    let claude = env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or(env::var_os("USERPROFILE").map(|h| Path::new(&h).join(".claude")));
    if to.join(UNFINISHED).exists() {
        put_right(&from, &to, claude.map(|c| c.join("projects")).as_deref()).map_err(|e| format!("Foresail couldn't finish moving your chats to its new folder. Nothing has been lost. Open it again to carry on.\n\n{e}"))?;
    }
    // Nothing in here is needed to open, so whatever can't be moved yet is tried again next time.
    merge(&Path::new(&local).join(&old), &Path::new(&local).join(new));
    #[cfg(windows)]
    {
        keys(&old, new);
        let _ = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).delete_subkey_all(format!(r"Software\Classes\AppUserModelId\{old}"));
    }
    Ok(())
}

/// The chats and settings: all of them, or the app doesn't open.
fn folder(from: &Path, to: &Path) -> io::Result<()> {
    if !from.exists() {
        return Ok(());
    }
    if from.join(DONE).exists() {
        let _ = fs::remove_dir_all(from);
        return Ok(());
    }
    // There are chats under the new name already, so the old ones stay where they are.
    if to.join("state.json").exists() {
        return Ok(());
    }
    fs::write(from.join(UNFINISHED), "")?;
    // Only works on an empty one.
    let _ = fs::remove_dir(to);
    // Something can still have a file open for a moment, such as a virus scan or an agent that's closing.
    for _ in 0..20 {
        if fs::rename(from, to).is_ok() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(100));
    }
    copy(from, to)?;
    // Last, because it's what says the chats are here.
    if from.join("state.json").exists() {
        fs::copy(from.join("state.json"), to.join("state.new"))?;
        fs::rename(to.join("state.new"), to.join("state.json"))?;
    }
    fs::write(from.join(DONE), "")
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let at = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy(&entry.path(), &at)?;
        } else if entry.file_name() != "state.json" {
            fs::copy(entry.path(), at)?;
        }
    }
    Ok(())
}

/// Chats name the pictures that were sent in them, with the whole path.
fn put_right(from: &Path, to: &Path, claude: Option<&Path>) -> Result<(), String> {
    let text = |p: &Path| serde_json::to_string(&format!("{}\\", p.display())).unwrap_or_default().trim_matches('"').to_string();
    let (was, is) = (text(from), text(to));
    let chats = fs::read_dir(to.join("chats")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "json"));
    for file in chats.chain([to.join("state.json")]).filter(|f| f.exists()) {
        // One that isn't text is set aside later, when it's opened.
        let Ok(held) = String::from_utf8(fs::read(&file).map_err(|e| e.to_string())?) else { continue };
        if held.contains(&was) {
            crate::saved::write(&file, &held.replace(&was, &is))?;
        }
    }
    // Claude keeps a chat under the folder it was in, and wouldn't find it from another one.
    let slug = |p: &Path| p.join("away").display().to_string().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>() + "-";
    let (was, is) = (slug(from), slug(to));
    for entry in claude.and_then(|c| fs::read_dir(c).ok()).into_iter().flatten().flatten() {
        if let Some(rest) = entry.file_name().to_string_lossy().strip_prefix(&was) {
            let _ = fs::rename(entry.path(), entry.path().with_file_name(format!("{is}{rest}")));
        }
    }
    fs::remove_file(to.join(UNFINISHED)).map_err(|e| e.to_string())
}

/// Moves what it can. What's under the new name already wins.
fn merge(from: &Path, to: &Path) {
    if !from.exists() || fs::rename(from, to).is_ok() {
        return;
    }
    let _ = fs::create_dir_all(to);
    for entry in fs::read_dir(from).into_iter().flatten().flatten() {
        let (old, new) = (entry.path(), to.join(entry.file_name()));
        if !new.exists() {
            let _ = fs::rename(&old, &new);
        } else if entry.file_name() == "snapshots" {
            merge(&old, &new);
        } else if old.is_dir() {
            let _ = fs::remove_dir_all(&old);
        } else {
            let _ = fs::remove_file(&old);
        }
    }
    let _ = fs::remove_dir(from);
}

/// API keys, passwords for other computers, and the link with a phone.
#[cfg(windows)]
fn keys(old: &str, new: &str) {
    use windows::Win32::Security::Credentials::{CREDENTIALW, CredEnumerateW, CredFree};
    let mut names = vec![];
    unsafe {
        let (mut count, mut all) = (0, std::ptr::null_mut::<*mut CREDENTIALW>());
        if CredEnumerateW(None, None, &mut count, &mut all).is_err() {
            return;
        }
        for i in 0..count as usize {
            names.extend((**all.add(i)).TargetName.to_string());
        }
        CredFree(all as _);
    }
    let end = format!(".{old}");
    for name in names.iter().filter_map(|n| n.strip_suffix(&end)) {
        let (Ok(was), Ok(is)) = (keyring::Entry::new(old, name), keyring::Entry::new(new, name)) else { continue };
        let Ok(secret) = was.get_secret() else { continue };
        // The old one only goes once the new one can be read back.
        if is.get_secret().is_ok() || (is.set_secret(&secret).is_ok() && is.get_secret().is_ok_and(|s| s == secret)) {
            let _ = was.delete_credential();
        }
    }
}

/// Says why it can't open, since there's no window to say it in.
pub fn explain(why: &str) {
    #[cfg(windows)]
    unsafe {
        use windows::{Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW}, core::{HSTRING, w}};
        MessageBoxW(None, &HSTRING::from(why), w!("Foresail"), MB_OK | MB_ICONERROR);
    }
    #[cfg(not(windows))]
    eprintln!("{why}");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn made(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let base = env::temp_dir().join(format!("foresail-moved-{name}-{}", std::process::id()));
        let (from, to) = (base.join("old.name"), base.join("New"));
        fs::create_dir_all(from.join("chats")).unwrap();
        fs::create_dir_all(from.join("uploads")).unwrap();
        let path = |p: &str| serde_json::to_string(&from.join("uploads").join(p).display().to_string()).unwrap();
        fs::write(from.join("uploads/1-a.png"), "png").unwrap();
        fs::write(from.join("chats/a.json"), format!(r#"[{{"path":{},"text":"old.name stays as it is here"}}]"#, path("1-a.png"))).unwrap();
        fs::write(from.join("state.json"), r#"{"threads":[{"id":"a"}]}"#).unwrap();
        (base, from, to)
    }

    fn sound(from: &Path, to: &Path) {
        let chat: serde_json::Value = serde_json::from_slice(&fs::read(to.join("chats/a.json")).unwrap()).unwrap();
        assert_eq!(fs::read_to_string(chat[0]["path"].as_str().unwrap()).unwrap(), "png");
        assert!(chat[0]["path"].as_str().unwrap().starts_with(&*to.display().to_string()), "{chat} {}", from.display());
        assert_eq!(chat[0]["text"], "old.name stays as it is here");
        assert!(to.join("state.json").exists() && !to.join(UNFINISHED).exists());
    }

    #[test]
    fn moves_chats_and_their_pictures() {
        let (base, from, to) = made("plain");
        let claude = base.join("projects");
        let slug = |p: &Path| p.join("away/12ab").display().to_string().replace(|c: char| !c.is_ascii_alphanumeric(), "-");
        fs::create_dir_all(claude.join(slug(&from))).unwrap();
        fs::create_dir_all(claude.join("C--other")).unwrap();
        // An empty one in the way is no trouble.
        fs::create_dir_all(&to).unwrap();
        folder(&from, &to).unwrap();
        assert!(!from.exists() && to.join(UNFINISHED).exists());
        put_right(&from, &to, Some(&claude)).unwrap();
        sound(&from, &to);
        assert!(claude.join(slug(&to)).exists() && !claude.join(slug(&from)).exists() && claude.join("C--other").exists());
        // Nothing is left to do the next time.
        folder(&from, &to).unwrap();
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    #[cfg(windows)]
    fn copies_when_something_has_it_open() {
        let (base, from, to) = made("open");
        // A folder can't be moved while there's a file open in it.
        let held = fs::File::open(from.join("uploads/1-a.png")).unwrap();
        folder(&from, &to).unwrap();
        put_right(&from, &to, None).unwrap();
        sound(&from, &to);
        assert!(from.join(DONE).exists());
        drop(held);
        folder(&from, &to).unwrap();
        assert!(!from.exists());
        sound(&from, &to);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn never_replaces_chats_that_are_there() {
        let (base, from, to) = made("both");
        fs::create_dir_all(&to).unwrap();
        fs::write(to.join("state.json"), "{}").unwrap();
        folder(&from, &to).unwrap();
        assert_eq!(fs::read_to_string(to.join("state.json")).unwrap(), "{}");
        assert!(from.join("state.json").exists());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn keeps_undo_history_from_both() {
        let (base, from, to) = made("local");
        for f in [from.join("snapshots/one"), to.join("snapshots/two"), from.join("EBWebView"), to.join("EBWebView/x")] {
            fs::create_dir_all(f).unwrap();
        }
        merge(&from, &to);
        assert!(to.join("snapshots/one").exists() && to.join("snapshots/two").exists() && to.join("EBWebView/x").exists() && !from.exists());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    #[cfg(windows)]
    fn moves_saved_keys() {
        let [old, new] = ["old", "new"].map(|n| format!("foresail-test-{n}-{}", std::process::id()));
        let at = |s: &str, u: &str| keyring::Entry::new(s, u).unwrap();
        at(&old, "tool:a:B").set_password("made up").unwrap();
        keys(&old, &new);
        assert_eq!(at(&new, "tool:a:B").get_password().unwrap(), "made up");
        assert!(matches!(at(&old, "tool:a:B").get_password(), Err(keyring::Error::NoEntry)));
        at(&new, "tool:a:B").delete_credential().unwrap();
    }
}
