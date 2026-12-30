//! Puts Foresail on the computer, and takes it off again. Everything is for the current user, so Windows never
//! asks for an administrator.
//!
//! `Foresail-Setup.exe`                 the window
//! `Foresail-Setup.exe /S`              installs or updates without one
//! `... /S /wait /open`                 for the app's own updates: waits until it has closed, then opens it again
//! `... --uninstall`, `... --uninstall /S`   the same for removing it
#![windows_subsystem = "windows"]

mod setup;

use serde::Serialize;
use std::{env, path::PathBuf, process::Command};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

fn has(flag: &str) -> bool {
    env::args().skip(1).any(|a| a.eq_ignore_ascii_case(flag))
}

#[derive(Serialize)]
struct Info {
    removing: bool,
    version: &'static str,
    /** The version that's here already. */
    installed: Option<String>,
    folder: PathBuf,
    desktop: bool,
}

#[tauri::command]
fn info() -> Info {
    let installed = setup::installed();
    Info {
        removing: has("--uninstall"),
        version: setup::VERSION,
        desktop: installed.is_none() || setup::on_desktop(),
        folder: setup::folder(),
        installed,
    }
}

#[tauri::command]
async fn pick(app: AppHandle, folder: PathBuf) -> Option<PathBuf> {
    let start = folder.ancestors().find(|p| p.is_dir()).map(PathBuf::from).unwrap_or_default();
    let picked = app.dialog().file().set_directory(start).blocking_pick_folder()?.into_path().ok()?;
    // Always a folder of its own, so its files never end up loose among someone else's.
    Some(if picked.file_name().is_some_and(|n| n.eq_ignore_ascii_case(setup::NAME)) { picked } else { picked.join(setup::NAME) })
}

#[tauri::command]
async fn install(folder: PathBuf, desktop: bool) -> Result<(), String> {
    setup::install(&folder, desktop)
}

#[tauri::command]
async fn uninstall(data: bool) -> Result<(), String> {
    setup::uninstall(data)
}

#[tauri::command]
fn open() -> Result<(), String> {
    Command::new(setup::folder().join(setup::EXE)).spawn().map(drop).map_err(|e| e.to_string())
}

fn main() {
    let removing = has("--uninstall");
    if has("/S") {
        let install = || setup::install(&setup::folder(), setup::installed().is_none() || setup::on_desktop());
        let mut done = if removing { setup::uninstall(false) } else { install() };
        for _ in 0..if has("/wait") { 200 } else { 0 } {
            if done.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(150));
            done = install();
        }
        // If it didn't work, this is the version from before, which will try again.
        if has("/open") {
            let _ = open();
        }
        std::process::exit(done.is_err() as i32);
    }
    // A program can't delete its own file while it runs, so removing happens from a copy.
    if removing && setup::moved_out() {
        return;
    }
    if !setup::webview() {
        return setup::offer_webview();
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![info, pick, install, uninstall, open])
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title(format!("{} {}", if removing { "Remove" } else { "Install" }, setup::NAME))
                .inner_size(500.0, 460.0)
                .resizable(false)
                .maximizable(false)
                .decorations(false)
                .shadow(true)
                .center()
                // Not in the user's app data, where it would be left behind.
                .data_directory(env::temp_dir().join("foresail-setup"))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while opening setup")
}
