//! Starts agent command-line tools and streams what they print to the window.
//! Everything agent-specific (arguments, output formats) lives in the frontend adapters.

use serde::Serialize;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
};
use tauri::{AppHandle, Emitter, Manager, State};

struct Running {
    child: Arc<Mutex<Child>>,
    stdin: Option<ChildStdin>,
    pid: u32,
    /// The other computer it runs on, if it does.
    host: Option<String>,
}

#[derive(Default, Clone)]
pub struct Agents(Arc<Mutex<HashMap<String, Running>>>);

impl Agents {
    /// Stops every agent, so closing the window leaves nothing running behind it.
    pub fn stop_all(&self) {
        let running: Vec<(String, Running)> = self.0.lock().unwrap().drain().collect();
        for (run, r) in running {
            if let Some(host) = &r.host {
                crate::ssh::stop(host, &run);
            }
            kill_tree(r.pid, &r.child);
        }
    }
}

#[derive(Clone, Serialize)]
struct Line {
    run: String,
    stream: &'static str,
    line: String,
}

#[derive(Clone, Serialize)]
struct Exit {
    run: String,
    code: Option<i32>,
}

/// A command that never flashes a console window on Windows.
pub fn quiet(program: impl AsRef<Path>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program.as_ref());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// When the app itself was opened from inside a Claude Code session, that session's
/// variables would override the person's own setup, so nothing we start should see them.
pub fn inherited_session_vars() -> Vec<String> {
    if std::env::var_os("CLAUDECODE").is_none() {
        return Vec::new();
    }
    std::env::vars_os()
        .map(|(key, _)| key.to_string_lossy().to_string())
        .filter(|name| name.starts_with("CLAUDE") || name.starts_with("ANTHROPIC_"))
        .collect()
}

fn kill_tree(pid: u32, child: &Arc<Mutex<Child>>) {
    // Agents start shells and dev servers of their own; on Windows only taskkill reaches those.
    #[cfg(windows)]
    let _ = quiet("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]).output();
    #[cfg(not(windows))]
    let _ = pid;
    let _ = child.lock().unwrap().kill();
}

fn resolve(command: &str) -> Option<PathBuf> {
    which::which(command).ok().or_else(|| {
        // Installers put these on the PATH, but an app that was already open doesn't see that.
        let home = PathBuf::from(std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?);
        let folders = [home.join("AppData/Local/agy/bin"), home.join(".local/bin")];
        which::which_in(command, Some(std::env::join_paths(folders).ok()?), home).ok()
    })
}

/// Where each command is installed, or null when it isn't on this computer.
#[tauri::command(async)]
pub fn find_commands(commands: Vec<String>) -> HashMap<String, Option<String>> {
    commands
        .into_iter()
        .map(|c| {
            let path = resolve(&c).map(|p| p.display().to_string());
            (c, path)
        })
        .collect()
}

/// What to look for in an agent's output, and what to show instead, so a key it prints doesn't end up in the chat.
#[derive(Clone, Default)]
struct Hidden(Vec<(String, String)>);

impl Hidden {
    fn new(vars: &HashMap<String, String>) -> Self {
        let mut all = Vec::new();
        for (name, value) in vars.iter().filter(|(_, v)| v.len() >= 6) {
            let shown = format!("[hidden {name}]");
            // Most agents write JSON, where some characters look different. A command's output can be JSON inside of that.
            let mut seen = value.clone();
            for _ in 0..3 {
                if !all.iter().any(|(v, _)| *v == seen) {
                    all.push((seen.clone(), shown.clone()));
                }
                let quoted = serde_json::to_string(&seen).unwrap_or_default();
                seen = quoted.trim_start_matches('"').strip_suffix('"').unwrap_or(&seen).to_string();
            }
        }
        // A key can be part of a longer one.
        all.sort_by_key(|(v, _)| std::cmp::Reverse(v.len()));
        Self(all)
    }

    fn hide(&self, line: String) -> String {
        self.0.iter().fold(line, |line, (value, shown)| if line.contains(value) { line.replace(value, shown) } else { line })
    }
}

fn pump(app: AppHandle, hidden: Hidden, run: String, stream: &'static str, source: impl std::io::Read + Send + 'static) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut reader = BufReader::new(source);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf).trim_end_matches(['\r', '\n']).to_string();
                    let line = hidden.hide(line);
                    let _ = app.emit("agent-line", Line { run: run.clone(), stream, line });
                }
            }
        }
    })
}

/// An empty folder that's always the same one for a folder on another computer, since agents find their chats by it.
fn scratch(app: &AppHandle, cwd: &str) -> Result<String, String> {
    use sha2::Digest;
    let name: String = sha2::Sha256::digest(cwd.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect();
    let at = app.path().app_data_dir().map_err(|e| e.to_string())?.join("away").join(name);
    std::fs::create_dir_all(&at).map_err(|e| e.to_string())?;
    Ok(at.display().to_string())
}

/// How Codex is told where a server is.
const CODEX_SERVER: &str = "model_providers.foresail.base_url=";

#[tauri::command(async)]
pub fn agent_start(
    app: AppHandle,
    agents: State<'_, Agents>,
    run: String,
    command: String,
    args: Vec<String>,
    cwd: String,
    input: Option<String>,
    keep_open: bool,
    server: Option<String>,
    env: Option<HashMap<String, String>>,
    secrets: Option<Vec<crate::tools::Secret>>,
    on_pc: Option<bool>,
    bridge: Option<String>,
    search: Option<bool>,
) -> Result<(), String> {
    let mut place = crate::ssh::place(&cwd);
    let mut cwd = cwd;
    if on_pc == Some(true) && place.take().is_some() {
        // Agents stay on this PC and reach the folder with the tools they're given. They still need somewhere to be.
        cwd = scratch(&app, &cwd)?;
    }
    let mut input = input;
    let mut cmd;
    let mut hidden = Hidden::default();
    if let Some(at) = &place {
        // Keys saved on this PC don't leave it.
        if server.is_some() || secrets.is_some_and(|s| !s.is_empty()) {
            return Err(format!("This agent uses a key that's saved on this PC, so it can't work on {}. Pick another one.", at.host));
        }
        let (there, first) = crate::ssh::start(at, &run, &command, &args, &env.unwrap_or_default())?;
        cmd = there;
        input = Some(first + input.as_deref().unwrap_or_default());
    } else {
        let program = resolve(&command).ok_or_else(|| format!("{command} isn't installed on this computer, or isn't on your PATH."))?;
        if !Path::new(&cwd).is_dir() {
            return Err(format!("The folder {cwd} no longer exists."));
        }
        cmd = quiet(program);
        cmd.current_dir(&cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        for name in inherited_session_vars() {
            cmd.env_remove(name);
        }
        cmd.envs(env.unwrap_or_default());
        let vars = crate::tools::variables(&app, secrets.unwrap_or_default())?;
        hidden = Hidden::new(&vars);
        cmd.envs(vars);
        if let Some(token) = &bridge {
            cmd.env(crate::bridge::GIVEN, app.state::<crate::bridge::Bridge>().open(&app, token, &run)?);
        }
        let mut args = args;
        if let Some(id) = server {
            let (vars, way) = crate::providers::variables(&app, &id, &run, search == Some(true))?;
            for a in args.iter_mut().filter(|a| a.starts_with(CODEX_SERVER)) {
                *a = format!("{CODEX_SERVER}{way}");
            }
            let direct = crate::relay::no_proxy();
            cmd.env_remove("ANTHROPIC_API_KEY").env_remove("ANTHROPIC_AUTH_TOKEN").env("NO_PROXY", &direct).env("no_proxy", &direct);
            cmd.envs(vars);
        }
        cmd.args(&args);
    }
    let host = place.map(|p| p.host);

    let mut child = cmd.spawn().map_err(|e| {
        app.state::<crate::bridge::Bridge>().close(&run);
        app.state::<crate::relay::Relay>().close(&run);
        format!("Couldn't start {command}: {e}")
    })?;
    let pid = child.id();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let mut stdin = child.stdin.take();

    let child = Arc::new(Mutex::new(child));
    let registry = agents.inner().clone();

    let out = pump(app.clone(), hidden.clone(), run.clone(), "out", stdout);
    let err = pump(app.clone(), hidden, run.clone(), "err", stderr);

    // Before the input goes in, which can take as long as the agent likes. It can be stopped from here on.
    registry.0.lock().unwrap().insert(run.clone(), Running { child: child.clone(), stdin: None, pid, host: host.clone() });

    if let (Some(pipe), Some(text)) = (stdin.as_mut(), input) {
        // A tool that ignores its input may already have closed the pipe; that isn't a failure.
        let _ = pipe.write_all(text.as_bytes());
        let _ = pipe.flush();
    }
    if !keep_open {
        stdin = None;
    }
    if let Some(r) = registry.0.lock().unwrap().get_mut(&run) {
        r.stdin = stdin;
    }

    thread::spawn(move || {
        let _ = out.join();
        let _ = err.join();
        let code = child.lock().unwrap().wait().ok().and_then(|s| s.code());
        let stopped = registry.0.lock().unwrap().remove(&run).is_none();
        // The connection dropped, but it may well be going on over there with nobody watching.
        if let (Some(host), Some(255), false) = (&host, code, stopped) {
            crate::ssh::stop(host, &run);
        }
        app.state::<crate::bridge::Bridge>().close(&run);
        app.state::<crate::relay::Relay>().close(&run);
        let _ = app.emit("agent-exit", Exit { run, code });
    });
    Ok(())
}

/// Sends one line to a running agent, such as the answer to an approval request.
#[tauri::command(async)]
pub fn agent_write(agents: State<'_, Agents>, run: String, line: String) -> Result<(), String> {
    let mut map = agents.0.lock().unwrap();
    let pipe = map
        .get_mut(&run)
        .and_then(|r| r.stdin.as_mut())
        .ok_or("This agent has already finished.")?;
    writeln!(pipe, "{line}").and_then(|_| pipe.flush()).map_err(|e| e.to_string())
}

/// Closes the agent's input, which tells it no more messages are coming.
#[tauri::command(async)]
pub fn agent_finish(agents: State<'_, Agents>, run: String) {
    if let Some(r) = agents.0.lock().unwrap().get_mut(&run) {
        r.stdin = None;
    }
}

#[tauri::command(async)]
pub fn agent_stop(agents: State<'_, Agents>, run: String) {
    let running = agents.0.lock().unwrap().remove(&run);
    if let Some(r) = running {
        drop(r.stdin);
        if let Some(host) = &r.host {
            crate::ssh::stop(host, &run);
        }
        kill_tree(r.pid, &r.child);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_keys_an_agent_prints() {
        let hidden = Hidden::new(&HashMap::from([("A_KEY".into(), "abc\"12345".into()), ("LONG".into(), "abc\"12345xyz".into()), ("TINY".into(), "ab".into())]));
        assert_eq!(hidden.hide("it is abc\"12345, ab".into()), "it is [hidden A_KEY], ab");
        let line = serde_json::json!({ "out": serde_json::json!({ "k": "abc\"12345xyz" }).to_string(), "k": "abc\"12345" }).to_string();
        let shown = hidden.hide(line);
        assert!(!shown.contains("12345") && shown.contains("[hidden LONG]") && shown.contains("[hidden A_KEY]"), "{shown}");
    }
}
