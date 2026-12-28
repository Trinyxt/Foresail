//! What a project looks like while it runs: whether its page is there, and pictures of its windows.

use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    net::{SocketAddr, TcpStream},
    path::Path,
    process::Child,
    sync::Mutex,
    time::Duration,
};
use tauri::{ipc::Response, AppHandle, State};

/// Ways through to pages on other computers, by computer and port.
#[derive(Default)]
pub struct Ways(Mutex<HashMap<(String, u16), (u16, Child)>>);

impl Ways {
    pub fn close_all(&self) {
        for (_, (_, mut child)) in self.0.lock().unwrap().drain() {
            let _ = child.kill();
        }
    }
}

/// Whether anything on this PC answers at a port.
#[tauri::command(async)]
pub fn preview_ready(port: u16) -> bool {
    [SocketAddr::from(([127, 0, 0, 1], port)), SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], port))].iter().any(|at| TcpStream::connect_timeout(at, Duration::from_millis(400)).is_ok())
}

/// Makes a port on another computer reachable from this one, and says at which port here.
#[tauri::command(async)]
pub fn preview_way(ways: State<'_, Ways>, host: String, port: u16) -> Result<u16, String> {
    let mut all = ways.0.lock().unwrap();
    let key = (host.clone(), port);
    if let Some((here, child)) = all.get_mut(&key)
        && matches!(child.try_wait(), Ok(None))
    {
        return Ok(*here);
    }
    // The same number if it's free, as some pages only work at their own address.
    let free = |p: u16| std::net::TcpListener::bind(("127.0.0.1", p)).and_then(|l| l.local_addr()).map(|a| a.port());
    let here = if preview_ready(port) { free(0) } else { free(port).or_else(|_| free(0)) }.map_err(|e| e.to_string())?;
    let child = crate::ssh::forward(&host, here, port)?;
    all.insert(key, (here, child));
    Ok(here)
}

/// What most likely starts a project, going by its files.
#[tauri::command(async)]
pub fn preview_suggest(path: String) -> Option<String> {
    let root = Path::new(&path);
    let has = |name: &str| root.join(name).exists();
    let package = fs::read_to_string(root.join("package.json")).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(t.trim_start_matches('\u{feff}')).ok());
    if let Some(scripts) = package.as_ref().and_then(|p| p["scripts"].as_object()) {
        let with = if has("pnpm-lock.yaml") { "pnpm" } else if has("yarn.lock") { "yarn" } else if has("bun.lock") || has("bun.lockb") { "bun run" } else { "npm run" };
        // An app for the desktop comes before the page inside it.
        if has("src-tauri") && scripts.contains_key("tauri") {
            return Some(format!("{with} tauri dev"));
        }
        if let Some(name) = ["dev", "start", "serve"].iter().find(|n| scripts.contains_key(**n)) {
            return Some(format!("{with} {name}"));
        }
    }
    let known = [("manage.py", "python manage.py runserver"), ("artisan", "php artisan serve"), ("Cargo.toml", "cargo run"), ("go.mod", "go run .")];
    known.iter().find(|(file, _)| has(file)).map(|(_, command)| command.to_string())
}

#[derive(Serialize)]
pub struct Shown {
    id: String,
    title: String,
    /// Its program is in the project.
    own: bool,
}

#[cfg(windows)]
mod screen {
    use super::*;
    use tauri::Manager;
    use windows::{
        core::{BOOL, PWSTR},
        Win32::{
            Foundation::{CloseHandle, HWND, LPARAM, RECT},
            Graphics::{
                Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
                Gdi::{CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS},
            },
            Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS},
            System::Threading::{GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION},
            UI::WindowsAndMessaging::{EnumWindows, GetClientRect, GetWindowLongW, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW},
        },
    };

    fn program(pid: u32) -> Option<String> {
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut name = [0u16; 1024];
            let mut size = name.len() as u32;
            let got = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut size);
            let _ = CloseHandle(process);
            got.ok().map(|_| String::from_utf16_lossy(&name[..size as usize]))
        }
    }

    unsafe extern "system" fn note(window: HWND, all: LPARAM) -> BOOL {
        unsafe { (*(all.0 as *mut Vec<HWND>)).push(window) };
        true.into()
    }

    pub fn open(cwd: &str) -> Vec<Shown> {
        let mut windows: Vec<HWND> = vec![];
        let folder = cwd.replace('/', "\\").trim_end_matches('\\').to_lowercase() + "\\";
        unsafe {
            let _ = EnumWindows(Some(note), LPARAM(&raw mut windows as isize));
            windows
                .into_iter()
                .filter_map(|w| {
                    let mut hidden = 0u32;
                    let _ = DwmGetWindowAttribute(w, DWMWA_CLOAKED, (&raw mut hidden).cast(), 4);
                    if !IsWindowVisible(w).as_bool() || hidden != 0 || GetWindowLongW(w, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0 {
                        return None;
                    }
                    let mut text = [0u16; 300];
                    let long = GetWindowTextW(w, &mut text).max(0) as usize;
                    let title = String::from_utf16_lossy(&text[..long]);
                    let mut pid = 0;
                    GetWindowThreadProcessId(w, Some(&mut pid));
                    if title.trim().is_empty() || pid == GetCurrentProcessId() || title == "Program Manager" {
                        return None;
                    }
                    Some(Shown { id: (w.0 as isize).to_string(), title, own: program(pid).is_some_and(|p| p.to_lowercase().starts_with(&folder)) })
                })
                .collect()
        }
    }

    /// The inside of a window, as width, height and then its pixels, even with something in front of it.
    pub fn picture(app: &AppHandle, id: Option<String>) -> Result<Vec<u8>, String> {
        let window = match id {
            Some(id) => HWND(id.parse::<isize>().map_err(|e| e.to_string())? as *mut _),
            None => HWND(app.get_webview_window("main").ok_or("The window is gone.")?.hwnd().map_err(|e| e.to_string())?.0),
        };
        unsafe {
            if !IsWindow(Some(window)).as_bool() {
                return Err("CLOSED".into());
            }
            if IsIconic(window).as_bool() {
                return Err("SMALL".into());
            }
            let mut size = RECT::default();
            GetClientRect(window, &mut size).map_err(|e| e.to_string())?;
            let (w, h) = (size.right, size.bottom);
            if w < 1 || h < 1 || w > 16_000 || h > 16_000 {
                return Err("SMALL".into());
            }
            let desk = GetDC(None);
            let to = CreateCompatibleDC(Some(desk));
            ReleaseDC(None, desk);
            // Upside down is how these are kept unless the height is negative.
            let about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(Some(to), &about, DIB_RGB_COLORS, &mut bits, None, 0);
            let result = bitmap.map_err(|e| e.to_string()).and_then(|bitmap| {
                let before = SelectObject(to, bitmap.into());
                // Only the inside, and also what the graphics card draws.
                let drew = PrintWindow(window, to, PRINT_WINDOW_FLAGS(3)).as_bool();
                let mut out = Vec::with_capacity(8 + (w * h * 4) as usize);
                out.extend((w as u32).to_le_bytes());
                out.extend((h as u32).to_le_bytes());
                if drew {
                    out.extend(std::slice::from_raw_parts(bits.cast::<u8>(), (w * h * 4) as usize));
                    for p in out[8..].chunks_exact_mut(4) {
                        p.swap(0, 2);
                        p[3] = 255;
                    }
                }
                SelectObject(to, before);
                let _ = DeleteObject(bitmap.into());
                if drew { Ok(out) } else { Err("That window can't be shown here.".into()) }
            });
            let _ = DeleteDC(to);
            result
        }
    }
}

/// The windows that are open, for picking one to look at.
#[tauri::command(async)]
pub fn preview_windows(cwd: String) -> Vec<Shown> {
    #[cfg(windows)]
    return screen::open(&cwd);
    #[cfg(not(windows))]
    {
        let _ = cwd;
        vec![]
    }
}

/// A picture of one of them, or of this app's own when there's no id.
#[tauri::command(async)]
pub fn preview_picture(app: AppHandle, id: Option<String>) -> Result<Response, String> {
    #[cfg(windows)]
    return screen::picture(&app, id).map(Response::new);
    #[cfg(not(windows))]
    {
        let _ = (app, id);
        Err("Windows can only be shown here on Windows.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_how_a_project_starts() {
        let root = std::env::temp_dir().join(format!("foresail-preview-{}", std::process::id()));
        fs::create_dir_all(root.join("src-tauri")).unwrap();
        let at = || preview_suggest(root.display().to_string());
        assert_eq!(at(), None);
        fs::write(root.join("Cargo.toml"), "").unwrap();
        assert_eq!(at().as_deref(), Some("cargo run"));
        fs::write(root.join("package.json"), r#"{"scripts":{"start":"x","dev":"y"}}"#).unwrap();
        fs::write(root.join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(at().as_deref(), Some("pnpm dev"));
        fs::write(root.join("package.json"), r#"{"scripts":{"dev":"y","tauri":"tauri"}}"#).unwrap();
        assert_eq!(at().as_deref(), Some("pnpm tauri dev"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn sees_whether_a_page_is_there() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        assert!(preview_ready(port));
        drop(l);
        assert!(!preview_ready(port));
    }
}
