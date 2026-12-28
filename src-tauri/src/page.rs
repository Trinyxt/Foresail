//! Pages an agent looks at. Each run of an agent gets a browser of its own that nobody sees, which only opens
//! pages on this PC and forgets everything when it closes. What to do in it is up to the window.

use tauri::{AppHandle, Manager, Url};

const LABEL: &str = "page-";

/// Only pages on this PC. Not names ending in .localhost, because the app's own page has one.
fn allowed(url: &Url) -> bool {
    url.as_str() == "about:blank" || (matches!(url.scheme(), "http" | "https") && matches!(url.host_str(), Some("localhost" | "127.0.0.1")))
}

/// Whether a window is one of these, and not the app's own.
pub fn is_page(label: &str) -> bool {
    label.starts_with(LABEL)
}

pub fn close_all(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if is_page(&label) {
            let _ = window.destroy();
        }
    }
}

#[tauri::command(async)]
pub fn page_close(app: AppHandle, id: String) {
    if let Some(window) = app.get_webview_window(&format!("{LABEL}{id}")) {
        let _ = window.destroy();
    }
}

#[cfg(windows)]
mod browser {
    use super::*;
    use std::{sync::mpsc::channel, time::Duration};
    use tauri::{webview::NewWindowResponse, WebviewUrl, WebviewWindowBuilder};
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::HSTRING;

    const LONGEST: Duration = Duration::from_secs(30);

    /// Opens an empty one, unless this run has one already.
    pub fn open(app: &AppHandle, id: &str) -> Result<(), String> {
        let label = format!("{LABEL}{id}");
        if app.get_webview_window(&label).is_some() {
            return Ok(());
        }
        // Apart from the app's own, which holds what the app itself remembers.
        let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("pages");
        let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(Url::parse("about:blank").unwrap()))
            .title("Foresail")
            .inner_size(1280.0, 800.0)
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .decorations(false)
            .data_directory(folder)
            .incognito(true)
            .on_navigation(allowed)
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_download(|_, _| false)
            .build()
            .map_err(|e| e.to_string())?;
        // The window stays hidden, but a page that thinks it is too isn't drawn.
        window.with_webview(|page| unsafe { drop(page.controller().SetIsVisible(true)) }).map_err(|e| e.to_string())
    }

    /// Tells it something in the language of browser developer tools, and gives back its answer.
    pub fn ask(app: &AppHandle, id: &str, method: String, params: String) -> Result<String, String> {
        let window = app.get_webview_window(&format!("{LABEL}{id}")).ok_or("The page was closed.")?;
        let (say, heard) = channel();
        window
            .with_webview(move |page| {
                let answer = say.clone();
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                    let _ = answer.send(result.map(|_| json.clone()).map_err(|e| if json.is_empty() { e.message() } else { json }));
                    Ok(())
                }));
                let asked = unsafe { page.controller().CoreWebView2().and_then(|core| core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler)) };
                if let Err(e) = asked {
                    let _ = say.send(Err(e.message()));
                }
            })
            .map_err(|e| e.to_string())?;
        heard.recv_timeout(LONGEST).map_err(|_| "The page didn't answer.".to_string())?
    }
}

#[tauri::command(async)]
pub fn page_open(app: AppHandle, id: String) -> Result<(), String> {
    #[cfg(windows)]
    return browser::open(&app, &id);
    #[cfg(not(windows))]
    {
        let _ = (app, id);
        Err("Pages can only be opened here on Windows.".into())
    }
}

#[tauri::command(async)]
pub fn page_ask(app: AppHandle, id: String, method: String, params: String) -> Result<String, String> {
    #[cfg(windows)]
    return browser::ask(&app, &id, method, params);
    #[cfg(not(windows))]
    {
        let _ = (app, id, method, params);
        Err("Pages can only be opened here on Windows.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_opens_pages_on_this_pc() {
        let ok = |url: &str| allowed(&Url::parse(url).unwrap());
        assert!(ok("about:blank") && ok("http://localhost:3000/a?b") && ok("https://127.0.0.1:8443/"));
        // The app's own page, and anything that could stand in for it.
        assert!(!ok("http://tauri.localhost/") && !ok("tauri://localhost/") && !ok("http://ipc.localhost/"));
        assert!(!ok("https://example.com/") && !ok("http://localhost.example.com/") && !ok("file:///C:/a.html") && !ok("http://192.168.1.1/") && !ok("javascript:alert(1)"));
        assert!(is_page("page-1") && !is_page("main"));
    }
}
