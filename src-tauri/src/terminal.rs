//! A real shell for each thread, kept running until it's ended or the app closes.

use crate::agents::{inherited_session_vars, quiet};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Emitter, State,
};

struct Shell {
    /// Tells a restarted shell apart from the one it replaced.
    serial: u64,
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pid: Option<u32>,
}

impl Shell {
    fn end(self) {
        // Dev servers and other programs started from the shell have to go with it.
        #[cfg(windows)]
        if let Some(pid) = self.pid {
            let _ = quiet("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).output();
        }
        #[cfg(not(windows))]
        if let Some(pid) = self.pid {
            // The shell leads its own session, so a hang-up reaches everything in it.
            let _ = quiet("kill").args(["-HUP", &format!("-{pid}")]).output();
        }
        drop(self.master);
    }
}

#[derive(Default, Clone)]
pub struct Terminals(Arc<Mutex<HashMap<String, Shell>>>);

static SERIAL: AtomicU64 = AtomicU64::new(0);

impl Terminals {
    pub fn end_all(&self) {
        let shells: Vec<Shell> = self.0.lock().unwrap().drain().map(|(_, s)| s).collect();
        shells.into_iter().for_each(Shell::end);
    }
}

#[derive(Clone, Serialize)]
struct Ended {
    id: String,
}

fn shell_program() -> String {
    #[cfg(windows)]
    {
        which::which("pwsh").map(|p| p.display().to_string()).unwrap_or("powershell.exe".into())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or("/bin/sh".into())
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

#[tauri::command(async)]
pub fn terminal_open(
    app: AppHandle,
    terminals: State<'_, Terminals>,
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let place = crate::ssh::place(&cwd);
    if place.is_none() && !Path::new(&cwd).is_dir() {
        return Err(format!("The folder {cwd} no longer exists."));
    }
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
    let mut cmd;
    if let Some(at) = &place {
        let (line, answers) = crate::ssh::terminal(at)?;
        cmd = CommandBuilder::from_argv(line.into_iter().map(Into::into).collect());
        for (name, value) in answers {
            cmd.env(name, value);
        }
    } else {
        cmd = CommandBuilder::new(shell_program());
        #[cfg(windows)]
        cmd.arg("-NoLogo");
        cmd.cwd(&cwd);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    for name in inherited_session_vars() {
        cmd.env_remove(name);
    }

    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("Couldn't start a shell: {e}"))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let serial = SERIAL.fetch_add(1, Ordering::Relaxed);
    let shell = Shell { serial, master: pair.master, writer: Arc::new(Mutex::new(writer)), pid: child.process_id() };
    let replaced = terminals.0.lock().unwrap().insert(id.clone(), shell);
    if let Some(old) = replaced {
        old.end();
    }

    thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 || output.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
                break;
            }
        }
    });

    let registry = terminals.inner().clone();
    thread::spawn(move || {
        let _ = child.wait();
        let mut map = registry.0.lock().unwrap();
        // Only this shell's own entry: it may already have been ended or replaced.
        if map.get(&id).is_some_and(|s| s.serial == serial) {
            let shell = map.remove(&id);
            drop(map);
            drop(shell);
            let _ = app.emit("terminal-ended", Ended { id });
        }
    });
    Ok(())
}

#[tauri::command(async)]
pub fn terminal_write(terminals: State<'_, Terminals>, id: String, data: String) -> Result<(), String> {
    // The map is released first, so one busy shell can't hold up the others.
    let writer = terminals.0.lock().unwrap().get(&id).map(|s| s.writer.clone());
    let writer = writer.ok_or("This terminal has ended.")?;
    let mut writer = writer.lock().unwrap();
    writer.write_all(data.as_bytes()).and_then(|_| writer.flush()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn terminal_resize(terminals: State<'_, Terminals>, id: String, cols: u16, rows: u16) {
    if let Some(s) = terminals.0.lock().unwrap().get(&id) {
        let _ = s.master.resize(size(cols, rows));
    }
}

#[tauri::command(async)]
pub fn terminal_end(terminals: State<'_, Terminals>, id: String) {
    let shell = terminals.0.lock().unwrap().remove(&id);
    if let Some(s) = shell {
        s.end();
    }
}

/// The program and arguments that run one command in the same shell the terminal uses.
#[tauri::command(async)]
pub fn shell_command(script: String) -> (String, Vec<String>) {
    let shell = shell_program();
    let args = if cfg!(windows) {
        // Without this, accented letters come out garbled.
        let utf8 = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; ";
        vec!["-NoLogo".into(), "-NoProfile".into(), "-NonInteractive".into(), "-Command".into(), format!("{utf8}{script}")]
    } else {
        vec!["-lc".into(), script]
    };
    (shell, args)
}
