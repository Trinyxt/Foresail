//! Keeps Foresail up to date. A new version is downloaded while the app is in use, and its installer
//! runs once the app closes, so nothing is ever interrupted.

use crate::agents::quiet;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

const NEWEST: &str = match option_env!("UPDATES_FROM") {
    // For testing with a server on this computer.
    Some(url) => url,
    None => "https://api.github.com/repos/raicug/Foresail/releases/latest",
};
/// The page GitHub sends people to for the newest version. Looking there every minute is fine, while the address above only answers 60 times an hour.
const PAGE: &str = match option_env!("UPDATES_PAGE") {
    Some(url) => url,
    None => "https://github.com/raicug/Foresail/releases/latest",
};
const FILES: &str = match option_env!("UPDATES_FROM") {
    Some(_) => "http://127.0.0.1:",
    None => "https://github.com/raicug/Foresail/releases/download/",
};
const TOO_BIG: u64 = 300_000_000;

#[derive(Clone)]
struct Release {
    version: String,
    url: String,
    /// What the file has to add up to, from GitHub.
    sum: String,
}

#[derive(Default)]
pub struct Updates(Mutex<Known>);

#[derive(Default)]
struct Known {
    newest: Option<Release>,
    /// Downloaded and checked, waiting for the app to close.
    ready: Option<(Release, PathBuf)>,
    reopen: bool,
}

#[derive(Serialize)]
pub struct Update {
    version: String,
    /// This copy can replace itself. One that wasn't installed can't.
    automatic: bool,
    ready: bool,
}

/// The installer leaves the remover next to the app.
fn installed() -> bool {
    env::current_exe().is_ok_and(|exe| exe.with_file_name("Uninstall Foresail.exe").exists())
}

fn newer(a: &str, b: &str) -> bool {
    let numbers = |v: &str| v.split('.').map(|n| n.parse::<u64>().ok()).collect::<Option<Vec<_>>>();
    matches!((numbers(a), numbers(b)), (Some(a), Some(b)) if a > b)
}

fn agent(seconds: u64) -> ureq::Agent {
    ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(seconds))).http_status_as_error(false).build().into()
}

const UNREACHABLE: &str = "Couldn't reach GitHub. Check your connection and try again.";

fn newest() -> Result<Option<Release>, String> {
    let mut answer = agent(20).get(NEWEST).header("User-Agent", "Foresail").header("Accept", "application/vnd.github+json").call().map_err(|_| UNREACHABLE)?;
    match answer.status().as_u16() {
        200 => {}
        404 => return Ok(None),
        403 | 429 => return Err("GitHub is getting too many requests from your connection. Try again in an hour.".into()),
        other => return Err(format!("GitHub couldn't answer (error {other}). Try again later.")),
    }
    let about: Value = serde_json::from_str(&answer.body_mut().read_to_string().map_err(|_| UNREACHABLE)?).map_err(|e| e.to_string())?;
    let Some(version) = about["tag_name"].as_str().map(|t| t.trim_start_matches('v').to_string()) else { return Ok(None) };
    let file = about["assets"].as_array().into_iter().flatten().find(|a| a["name"] == "Foresail-Setup.exe");
    let text = |key: &str| file.and_then(|f| f[key].as_str()).unwrap_or_default();
    Ok(Some(Release { version, url: text("browser_download_url").into(), sum: text("digest").strip_prefix("sha256:").unwrap_or_default().to_lowercase() }))
}

/// The newest version's number. It's in the address the page sends you on to.
fn newest_number() -> Result<Option<String>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).http_status_as_error(false).max_redirects(0).max_redirects_will_error(false).build().into();
    let answer = agent.head(PAGE).header("User-Agent", "Foresail").call().map_err(|_| UNREACHABLE)?;
    match answer.status().as_u16() {
        300..400 => Ok(answer.headers().get("location").and_then(|l| l.to_str().ok()).and_then(number_in)),
        404 => Ok(None),
        403 | 429 => Err("GitHub is getting too many requests from your connection. Try again in an hour.".into()),
        other => Err(format!("GitHub couldn't answer (error {other}). Try again later.")),
    }
}

fn number_in(address: &str) -> Option<String> {
    Some(address.split_once("/releases/tag/")?.1.trim_start_matches('v').to_string())
}

/// Whether there's a newer version than this one.
#[tauri::command(async)]
pub fn update_check(app: AppHandle, updates: State<'_, Updates>) -> Result<Option<Update>, String> {
    let own = app.package_info().version.to_string();
    let Some(number) = newest_number()?.filter(|n| newer(n, &own)) else { return Ok(None) };
    // What there is to know about a version is only asked once.
    let known = updates.0.lock().unwrap().newest.clone().filter(|r| r.version == number && !r.sum.is_empty());
    let Some(release) = known.map_or_else(newest, |r| Ok(Some(r)))?.filter(|r| newer(&r.version, &own)) else { return Ok(None) };
    let mut known = updates.0.lock().unwrap();
    let ready = known.ready.as_ref().is_some_and(|(r, _)| r.sum == release.sum);
    known.newest = Some(release.clone());
    Ok(Some(Update { automatic: installed() && !release.sum.is_empty() && release.url.starts_with(FILES), ready, version: release.version }))
}

fn sum_of(file: &Path) -> io::Result<String> {
    Ok(Sha256::digest(fs::read(file)?).iter().map(|b| format!("{b:02x}")).collect())
}

/// Gets the version the last check found. It isn't used unless it's exactly the file GitHub has.
#[tauri::command(async)]
pub fn update_download(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    let Some(release) = updates.0.lock().unwrap().newest.clone().filter(|r| installed() && !r.sum.is_empty() && r.url.starts_with(FILES)) else { return Err("There's nothing to download.".into()) };
    let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("updates");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let file = folder.join(format!("{}.exe", &release.sum));
    // Left from last time, when the app was closed before it could be used.
    if !sum_of(&file).is_ok_and(|s| s == release.sum) {
        for old in fs::read_dir(&folder).into_iter().flatten().flatten() {
            let _ = fs::remove_file(old.path());
        }
        let part = folder.join("download.part");
        let mut answer = agent(1800).get(&release.url).header("User-Agent", "Foresail").call().map_err(|_| UNREACHABLE)?;
        if answer.status().as_u16() != 200 {
            return Err(format!("The update couldn't be downloaded (error {}). Try again later.", answer.status().as_u16()));
        }
        let mut out = fs::File::create(&part).map_err(|e| e.to_string())?;
        io::copy(&mut answer.body_mut().with_config().limit(TOO_BIG).reader().take(TOO_BIG), &mut out).and_then(|_| out.flush()).map_err(|e| format!("The update stopped downloading. {e}"))?;
        drop(out);
        if sum_of(&part).map_err(|e| e.to_string())? != release.sum {
            let _ = fs::remove_file(&part);
            return Err("The update didn't download properly. Try again.".into());
        }
        fs::rename(&part, &file).map_err(|e| e.to_string())?;
    }
    updates.0.lock().unwrap().ready = Some((release, file));
    Ok(())
}

/// Closes the app, which installs the update, and opens it again. `page` is what it wants back then.
#[tauri::command]
pub fn update_relaunch(app: AppHandle, updates: State<'_, Updates>, quiet: bool, page: Value) -> Result<(), String> {
    let mut known = updates.0.lock().unwrap();
    let Some((release, _)) = &known.ready else { return Err("The update isn't ready yet.".into()) };
    // It still updates if this can't be kept, but not without being asked.
    if let Err(e) = crate::comeback::keep(&app, release.version.clone(), quiet, page) {
        eprintln!("Couldn't keep how the app was: {e}");
        if quiet {
            return Err(e);
        }
    }
    known.reopen = true;
    drop(known);
    app.exit(0);
    Ok(())
}

impl Updates {
    /// The last thing the app does. The installer waits for it to be gone.
    pub fn install(&self) {
        let known = self.0.lock().unwrap();
        let Some((release, file)) = &known.ready else { return };
        // It has been lying around since it was checked.
        if !sum_of(file).is_ok_and(|s| s == release.sum) {
            return;
        }
        let mut setup = quiet(file);
        setup.args(["/S", "/wait"]);
        if known.reopen {
            setup.arg("/open");
        }
        // The app's own folder can't be replaced while something is running in it.
        let _ = setup.current_dir(env::temp_dir()).spawn();
    }
}

/// Now and then Windows' web view doesn't let go when the window closes, and the app would stay behind unseen.
/// That would also keep it from being opened again.
pub fn leave_soon() {
    #[cfg(windows)]
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(6));
        unsafe extern "system" {
            fn GetCurrentProcess() -> isize;
            fn TerminateProcess(process: isize, code: u32) -> i32;
        }
        unsafe { TerminateProcess(GetCurrentProcess(), 0) };
    });
}

#[cfg(test)]
mod tests {
    use super::{newer, number_in};

    #[test]
    fn reads_the_version_from_githubs_address() {
        assert_eq!(number_in("https://github.com/raicug/Foresail/releases/tag/v0.30.0").as_deref(), Some("0.30.0"));
        // Where it goes when nothing has been released.
        assert_eq!(number_in("https://github.com/raicug/Foresail/releases"), None);
    }

    #[test]
    fn compares_versions() {
        assert!(newer("0.10.0", "0.9.9") && newer("1.0.0", "0.9.0") && newer("0.2.1", "0.2.0"));
        assert!(!newer("0.2.0", "0.2.0") && !newer("0.1.9", "0.2.0") && !newer("nonsense", "0.2.0"));
    }
}
