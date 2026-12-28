//! Folders on other computers, reached with the ssh program that's already on this one.
//! Whatever ssh is set up to do there (its keys, its settings, who it trusts) is left as it is.

use crate::{agents::quiet, git::Change};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{
    collections::HashMap,
    fmt::Write as _,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

/// Where programs are on each computer, asked once while the app is open.
static PATHS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// Answers are never this big, except for whole files.
const MOST: u64 = 64 * 1024 * 1024;

#[derive(Clone, PartialEq, Debug)]
pub struct Place {
    /// As it was typed: "me@box:2222".
    pub host: String,
    pub folder: String,
}

/// A folder written as "ssh://me@box:2222/home/me/app". Nothing for one on this computer.
pub fn place(path: &str) -> Option<Place> {
    let (host, folder) = path.strip_prefix("ssh://")?.split_once('/')?;
    Some(Place { host: host.into(), folder: format!("/{folder}") })
}

/// The address and port, if it can't be taken for anything else by ssh or a console.
fn target(host: &str) -> Result<(&str, Option<&str>), String> {
    let (name, port) = match host.rsplit_once(':') {
        Some((name, port)) if !port.is_empty() && port.len() < 6 && port.bytes().all(|b| b.is_ascii_digit()) => (name, Some(port)),
        _ => (host, None),
    };
    let fine = |part: &str| !part.is_empty() && !part.starts_with('-') && part.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    let ok = name.len() < 256 && match name.split_once('@') { Some((user, at)) => fine(user) && fine(at), None => fine(name) };
    if ok { Ok((name, port)) } else { Err(format!("\"{host}\" isn't an address this can use. It should look like me@192.168.1.20, or be a name from your SSH settings.")) }
}

fn program() -> Result<PathBuf, String> {
    // The one that comes with Windows, which is the one that knows its saved keys. Git brings another.
    let own = std::env::var_os("SystemRoot").map(|r| PathBuf::from(r).join("System32/OpenSSH/ssh.exe")).filter(|p| p.is_file());
    own.or_else(|| which::which("ssh").ok()).ok_or_else(|| "This PC doesn't have SSH. Add \"OpenSSH Client\" in Windows' optional features, then try again.".into())
}

/// Tests use settings of their own, so they never touch the person's.
fn own_settings() -> Vec<String> {
    match std::env::var("FORESAIL_TEST_SSH") {
        Ok(file) if cfg!(debug_assertions) => vec!["-F".into(), file],
        _ => vec![],
    }
}

/// Something in single quotes, as it is, for a Unix shell.
pub fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// The script comes in on the first line, so nothing in it is on a command line where others there can see it,
/// and what kind of shell the person uses doesn't matter.
fn remote(tag: &str) -> String {
    format!(r#"exec sh -c 'IFS= read -r x; eval "$(printf %s "$x" | base64 -d)"' foresail-{tag}"#)
}

fn first_line(script: &str) -> String {
    format!("{}\n", STANDARD.encode(script))
}

fn command(host: &str, tag: &str) -> Result<Command, String> {
    let (name, port) = target(host)?;
    let mut cmd = quiet(program()?);
    cmd.args(own_settings());
    // It can't ask for a password or whether to trust a computer here, so it says no instead of waiting for ever.
    cmd.args(["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]);
    if let Some(port) = port {
        cmd.args(["-p", port]);
    }
    cmd.args(["--", name, &remote(tag)]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    Ok(cmd)
}

/// What went wrong with a connection, and what to do about it.
fn explain(host: &str, said: &str) -> String {
    let has = |words: &str| said.contains(words);
    if has("REMOTE HOST IDENTIFICATION HAS CHANGED") {
        format!("{host} isn't the computer it was last time you connected. If you didn't set it up again or replace it, someone could be in between. Remove its old entry from your known_hosts file only if you know why it changed.")
    } else if has("Host key verification failed") {
        // The window offers to help with this one, going by how it starts (hosts.ts).
        format!("This PC hasn't connected to {host} before, so you need to check once that it's the right one.")
    } else if has("Permission denied") || has("Too many authentication failures") {
        format!("{host} didn't let this PC in. It needs an SSH key that works without typing a password. If yours has one, unlock it with ssh-add first.")
    } else if has("Could not resolve hostname") {
        format!("There's no computer called {host} that this PC can find.")
    } else if has("timed out") {
        format!("{host} didn't answer. Check that it's on and that this PC can reach it.")
    } else if has("Connection refused") {
        format!("{host} is there, but isn't accepting SSH connections.")
    } else if has("not recognized") || has("sh: not found") {
        format!("{host} has to run Linux or macOS. This one doesn't seem to.")
    } else {
        let last = said.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("The connection closed.");
        format!("Couldn't connect to {host}. {last}")
    }
}

fn wait(mut child: Child, input: Vec<u8>, limit: Duration) -> Result<(Option<i32>, Vec<u8>, String), String> {
    let mut stdin = child.stdin.take().unwrap();
    let mut out = child.stdout.take().unwrap().take(MOST);
    let mut err = child.stderr.take().unwrap().take(1024 * 1024);
    thread::spawn(move || {
        let _ = stdin.write_all(&input);
    });
    let out = thread::spawn(move || {
        let mut all = vec![];
        let _ = out.read_to_end(&mut all);
        all
    });
    let err = thread::spawn(move || {
        let mut all = vec![];
        let _ = err.read_to_end(&mut all);
        all
    });
    let end = Instant::now() + limit;
    let code = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status.code(),
            None if Instant::now() > end => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("It took too long to answer.".into());
            }
            None => thread::sleep(Duration::from_millis(15)),
        }
    };
    Ok((code, out.join().unwrap_or_default(), String::from_utf8_lossy(&err.join().unwrap_or_default()).into_owned()))
}

/// Runs a script on another computer and gives back what it printed.
fn run_with(host: &str, script: &str, input: &[u8], limit: u64) -> Result<Vec<u8>, String> {
    let child = command(host, "ask")?.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))?;
    let (code, out, err) = wait(child, [first_line(script).as_bytes(), input].concat(), Duration::from_secs(limit))?;
    match code {
        Some(0) => Ok(out),
        // What ssh itself ends with when it's the connection that failed.
        Some(255) | None => Err(explain(host, &err)),
        Some(127) if out.is_empty() => Err(explain(host, &err)),
        _ => Err(err.trim().to_string()),
    }
}

fn run(host: &str, script: &str) -> Result<String, String> {
    run_with(host, script, &[], 60).map(|out| String::from_utf8_lossy(&out).into_owned())
}

/// Runs a script in a folder there.
fn inside(at: &Place, script: &str) -> Result<String, String> {
    run(&at.host, &format!("cd -- {} || exit 97\nexport GIT_OPTIONAL_LOCKS=0\n{script}", quote(&at.folder)))
}

/// Agents are often somewhere only the person's own shell knows about, so that's what gets asked.
/// The marks are for whatever else their shell prints when it starts.
const FIND_PATH: &str = r#"
p=$( (${SHELL:-/bin/sh} -lic 'printf "\n@@%s@@\n" "$PATH"' </dev/null 2>/dev/null & s=$!; (sleep 8; kill $s) >/dev/null 2>&1 & wait $s) | sed -n 's/^@@\(.*\)@@$/\1/p' | tail -n 1)
PATH="${p:-$PATH}:$HOME/.local/bin:$HOME/bin:$HOME/.npm-global/bin:$HOME/.bun/bin:$HOME/.opencode/bin:$HOME/.claude/local:/usr/local/bin:/opt/homebrew/bin"
export PATH
"#;

fn path_on(host: &str) -> Result<String, String> {
    if let Some(known) = PATHS.lock().unwrap().as_ref().and_then(|all| all.get(host)) {
        return Ok(known.clone());
    }
    let path = run(host, &format!("{FIND_PATH}printf %s \"$PATH\""))?;
    PATHS.lock().unwrap().get_or_insert_default().insert(host.into(), path.clone());
    Ok(path)
}

/// The names in the person's own SSH settings.
#[tauri::command(async)]
pub fn ssh_hosts(app: AppHandle) -> Vec<String> {
    let text = app.path().home_dir().ok().and_then(|h| fs::read_to_string(h.join(".ssh/config")).ok()).unwrap_or_default();
    names(&text)
}

fn names(config: &str) -> Vec<String> {
    let mut all: Vec<String> = vec![];
    for line in config.lines() {
        let mut words = line.split([' ', '\t', '=']).filter(|w| !w.is_empty());
        if !words.next().is_some_and(|w| w.eq_ignore_ascii_case("host")) {
            continue;
        }
        for name in words.map(|w| w.trim_matches('"')).filter(|w| target(w).is_ok()) {
            if !all.iter().any(|a| a == name) {
                all.push(name.into());
            }
        }
    }
    all
}

#[derive(Serialize)]
pub struct About {
    home: String,
    /// Which of the programs asked about are there.
    found: HashMap<String, Option<String>>,
}

/// Connects to a computer, and says what's on it.
#[tauri::command(async)]
pub fn ssh_check(host: String, commands: Vec<String>) -> Result<About, String> {
    // Something may have been installed since the last time.
    if let Some(all) = PATHS.lock().unwrap().as_mut() {
        all.remove(&host);
    }
    let path = path_on(&host)?;
    let mut script = format!("PATH={}\nprintf '%s\\n' \"$HOME\"\n", quote(&path));
    for c in &commands {
        let _ = writeln!(script, "command -v -- {} || echo", quote(c));
    }
    let said = run(&host, &script)?;
    let mut lines = said.lines();
    let home = lines.next().filter(|h| h.starts_with('/')).ok_or_else(|| format!("{host} has to run Linux or macOS. This one doesn't seem to."))?.to_string();
    let found = commands.into_iter().map(|c| (c, lines.next().filter(|l| !l.is_empty()).map(String::from))).collect();
    Ok(About { home, found })
}

/// The folders in a folder there.
#[tauri::command(async)]
pub fn ssh_folders(host: String, path: String) -> Result<Vec<String>, String> {
    let script = format!("cd -- {} 2>/dev/null || {{ echo \"There's no folder there, or you can't open it.\" >&2; exit 97; }}\nfor d in */; do [ -d \"$d\" ] && printf '%s\\0' \"${{d%/}}\"; done; true", quote(&path));
    let mut all: Vec<String> = run(&host, &script)?.split('\0').filter(|d| !d.is_empty()).take(5000).map(String::from).collect();
    all.sort_by_key(|d| d.to_lowercase());
    Ok(all)
}

/// Opens a console connected to that computer, for what only the person can answer: whether it's the right one.
#[tauri::command(async)]
pub fn ssh_console(host: String) -> Result<(), String> {
    let (name, port) = target(&host)?;
    let ssh = program()?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let port = port.map(|p| format!("-p {p} ")).unwrap_or_default();
        let done = "echo; echo You are connected. Close this window and go back to Foresail.; read x";
        // Every part has been checked, so nothing here can be taken for another command.
        Command::new("cmd").raw_arg(format!("/d /s /c \"\"{}\" -t {port}-- {name} \"{done}\" & pause\"", ssh.display())).creation_flags(0x0000_0010).spawn().map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (ssh, name, port);
        Err("Connect to it once in a terminal.".into())
    }
}

/// Puts a file from this PC on the other computer, and says where it went.
#[tauri::command(async)]
pub fn ssh_upload(host: String, path: String) -> Result<String, String> {
    let from = Path::new(&path);
    if fs::metadata(from).map_err(|e| e.to_string())?.len() > MOST {
        return Err("It's too big to send. 64 MB is the most.".into());
    }
    let body = fs::read(from).map_err(|e| e.to_string())?;
    let name: String = from.file_name().unwrap_or_default().to_string_lossy().chars().map(|c| if c.is_alphanumeric() || ".-_ ".contains(c) { c } else { '-' }).collect();
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
    let script = format!("umask 077; d=\"$HOME/.foresail/files/{stamp}\"; mkdir -p \"$d\" && cat > \"$d\"/{n} && printf %s \"$d\"/{n}", n = quote(&name));
    run_with(&host, &script, &body, 300).map(|out| String::from_utf8_lossy(&out).into_owned())
}

/// What a run is called there. Only letters and numbers, as it's in commands.
fn tag(run: &str) -> String {
    run.chars().filter(char::is_ascii_alphanumeric).collect()
}

fn start_script(at: &Place, path: &str, tag: &str, program: &str, args: &[String], env: &HashMap<String, String>) -> String {
    let mut s = format!("PATH={}\nexport PATH\n", quote(path));
    for (name, value) in env {
        if name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && !name.starts_with(|c: char| c.is_ascii_digit()) {
            let _ = writeln!(s, "export {name}={}", quote(value));
        }
    }
    let _ = writeln!(s, "cd -- {f} 2>/dev/null || {{ echo {said} >&2; exit 97; }}", f = quote(&at.folder), said = quote(&format!("The folder {} isn't on {} any more.", at.folder, at.host)));
    let _ = writeln!(s, "command -v -- {p} >/dev/null || {{ echo {said} >&2; exit 98; }}", p = quote(program), said = quote(&format!("{program} isn't installed on {}, or isn't on your PATH there.", at.host)));
    let _ = writeln!(s, "r=\"$HOME/.foresail/runs\"; mkdir -p \"$r\"; echo $$ > \"$r/{tag}\"");
    // This stays around until the program is done, so it's certain whose number was written down.
    let _ = writeln!(s, "{} {}\nc=$?\nrm -f \"$r/{tag}\"\nexit $c", quote(program), args.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" "));
    s
}

/// A program on another computer, ready to start, and what it has to be told first.
pub fn start(at: &Place, run: &str, program: &str, args: &[String], env: &HashMap<String, String>) -> Result<(Command, String), String> {
    let path = path_on(&at.host)?;
    let tag = tag(run);
    Ok((command(&at.host, &tag)?, first_line(&start_script(at, &path, &tag, program, args, env))))
}

fn stop_script(tag: &str) -> String {
    format!(
        r#"f="$HOME/.foresail/runs/{tag}"; p=$(cat "$f" 2>/dev/null) || exit 0
all() {{ for c in $(ps -A -o pid= -o ppid= | awk -v p="$1" '$2 == p {{ print $1 }}'); do all "$c"; done; echo "$1"; }}
case "$(ps -A -o pid= -o args= | awk -v p="$p" '$1 == p')" in *foresail-{tag}*) l=$(all "$p"); kill $l 2>/dev/null; sleep 1; kill -9 $l 2>/dev/null;; esac
rm -f "$f""#
    )
}

/// Closing the connection doesn't stop what's running there, so it's told to in one of its own.
pub fn stop(host: &str, run: &str) {
    let Ok(mut child) = command(host, "stop").and_then(|mut c| c.stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())) else { return };
    if let Some(mut pipe) = child.stdin.take() {
        let _ = pipe.write_all(first_line(&stop_script(&tag(run))).as_bytes());
    }
}

/// What a terminal in that folder starts with.
pub fn terminal(at: &Place) -> Result<Vec<String>, String> {
    let (name, port) = target(&at.host)?;
    let mut all: Vec<String> = vec![program()?.display().to_string()];
    all.extend(own_settings());
    all.extend(["-t".into(), "-o".into(), "ServerAliveInterval=30".into()]);
    if let Some(port) = port {
        all.extend(["-p".into(), port.into()]);
    }
    let script = STANDARD.encode(format!("cd -- {} 2>/dev/null; exec \"${{SHELL:-/bin/sh}}\" -l", quote(&at.folder)));
    all.extend(["--".into(), name.into(), format!("exec sh -c 'eval \"$(printf %s {script} | base64 -d)\"'")]);
    Ok(all)
}

/// Lets a page there be opened at a port here. Only from this PC.
pub fn forward(host: &str, here: u16, port: u16) -> Result<Child, String> {
    let (name, at) = target(host)?;
    let mut cmd = quiet(program()?);
    cmd.args(own_settings()).args(["-N", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15"]);
    if let Some(at) = at {
        cmd.args(["-p", at]);
    }
    cmd.args(["-L", &format!("127.0.0.1:{here}:localhost:{port}"), "--", name]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    cmd.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))
}

pub fn exists(at: &Place) -> bool {
    inside(at, "true").is_ok()
}

/// A picture there, for showing in a chat.
pub fn read(at: &Place, most: u64) -> Result<Vec<u8>, String> {
    let file = quote(&at.folder);
    run_with(&at.host, &format!("[ -f {file} ] && [ \"$(wc -c < {file})\" -le {most} ] || {{ echo \"That file isn't there, or is too large to load.\" >&2; exit 1; }}\ncat -- {file}"), &[], 60)
}

/// The branch, and whether anything has been committed.
pub fn repo(at: &Place) -> Option<(String, bool)> {
    let said = inside(at, "git rev-parse --git-dir >/dev/null 2>&1 || exit 1\ngit branch --show-current; git rev-parse --verify HEAD 2>/dev/null").ok()?;
    let mut lines = said.split('\n');
    Some((lines.next().unwrap_or("").trim().into(), lines.next().is_some_and(|l| !l.trim().is_empty())))
}

pub fn changes(at: &Place) -> Result<Vec<Change>, String> {
    let said = inside(
        at,
        r#"cd "$(git rev-parse --show-toplevel)" || exit 1
g() { git -c core.quotepath=false diff --no-color --no-ext-diff "$@"; }
if git rev-parse --verify HEAD >/dev/null 2>&1; then g HEAD; else g --cached; fi || exit 1
git -c core.quotepath=false ls-files --others --exclude-standard | head -n 200 | while IFS= read -r f; do g --no-index -- /dev/null "$f"; done; true"#,
    )?;
    Ok(crate::git::split(&said))
}

pub fn commit(at: &Place, message: &str) -> Result<(), String> {
    inside(at, &format!("cd \"$(git rev-parse --show-toplevel)\" && git add -A && {{ o=$(git commit -m {} 2>&1) || {{ printf '%s\\n' \"$o\" >&2; exit 1; }}; }}", quote(message))).map(|_| ())
}

/// A copy of the project for one chat. Says where it is, starting in the same folder of it.
pub fn worktree(at: &Place, name: &str) -> Result<String, String> {
    let repo = at.folder.trim_end_matches('/').rsplit('/').next().unwrap_or("project");
    let folder = inside(
        at,
        &format!("p=$(git rev-parse --show-prefix) || exit 1\nb=\"$HOME/.foresail/worktrees\"/{}\nmkdir -p \"$b\" && git worktree add -q -b foresail/{name} \"$b/{name}\" >&2 && mkdir -p \"$b/{name}/$p\" && cd \"$b/{name}/$p\" && pwd", quote(repo)),
    )?;
    Ok(format!("ssh://{}{}", at.host, folder.trim_end_matches('\n')))
}

pub fn files(at: &Place) -> Vec<String> {
    let said = inside(at, "git ls-files -z --cached --others --exclude-standard 2>/dev/null || find . \\( -name '.?*' -o -name node_modules -o -name target -o -name venv -o -name __pycache__ \\) -prune -o -type f -print0 2>/dev/null | head -c 4000000").unwrap_or_default();
    let mut all: Vec<String> = said.split('\0').map(|p| p.trim_start_matches("./")).filter(|p| !p.is_empty() && !p.ends_with('/')).take(30_000).map(String::from).collect();
    all.sort();
    all.dedup();
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_addresses_apart() {
        assert_eq!(place("ssh://me@box:22/home/me/a b"), Some(Place { host: "me@box:22".into(), folder: "/home/me/a b".into() }));
        assert_eq!(place(r"C:\code"), None);
        assert_eq!(target("me@box.local:2222").unwrap(), ("me@box.local", Some("2222")));
        for bad in ["-oProxyCommand=x", "me@-x", "a b", "box;ls", "box\"&calc", "", "@box", "box\n", "a@b@c", "box%PATH%"] {
            assert!(target(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn finds_names_in_ssh_settings() {
        assert_eq!(names("Host box dev-1\n  HostName 1.2.3.4\nhost=other\nHost * !no w?ld\n# Host off\nHost box\n"), ["box", "dev-1", "other"]);
    }

    #[test]
    fn says_what_to_do_about_a_connection() {
        for (said, start) in [
            ("@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.", "box isn't the computer"),
            ("Host key verification failed.", "This PC hasn't connected to box"),
            ("me@box: Permission denied (publickey).", "box didn't let this PC in"),
            ("ssh: connect to host box port 22: Connection timed out", "box didn't answer"),
            ("odd\n", "Couldn't connect to box. odd"),
        ] {
            assert!(explain("box", said).starts_with(start), "{}", explain("box", said));
        }
    }

    #[test]
    fn quotes_so_nothing_gets_out() {
        assert_eq!(quote("it's $HOME `x`"), r"'it'\''s $HOME `x`'");
        let at = Place { host: "box".into(), folder: "/a'; rm -rf ~; '".into() };
        let env = HashMap::from([("OK".to_string(), "a'b".to_string()), ("NO;x".to_string(), "1".to_string())]);
        let s = start_script(&at, "/bin", "r1", "claude", &["-p".into(), "$(x)".into()], &env);
        assert!(s.contains(r"cd -- '/a'\''; rm -rf ~; '\'''") && s.contains(r"export OK='a'\''b'") && !s.contains("NO;x") && s.contains("'claude' '-p' '$(x)'"));
        assert_eq!(tag("a-1;b"), "a1b");
    }

    /// Needs a computer called "testbox" in the settings FORESAIL_TEST_SSH points at.
    #[test]
    #[ignore]
    fn works_on_another_computer() {
        let host = "testbox";
        let about = ssh_check(host.into(), vec!["git".into(), "no-such-thing".into()]).unwrap();
        assert!(about.home.starts_with('/') && about.found["git"].is_some() && about.found["no-such-thing"].is_none());
        let base = format!("{}/foresail it's a test", about.home);
        run(host, &format!("rm -rf {b}; mkdir -p {b}/repo/app {b}/plain && cd {b}/repo && git init -q -b main && git config user.name t && git config user.email t@example.com && echo one > app/a.txt && git add -A && git commit -qm x", b = quote(&base))).unwrap();
        assert_eq!(ssh_folders(host.into(), base.clone()).unwrap(), ["plain", "repo"]);
        assert!(ssh_folders(host.into(), "/nope".into()).unwrap_err().contains("no folder there"));
        let at = place(&format!("ssh://{host}{base}/repo/app")).unwrap();
        assert_eq!(repo(&at), Some(("main".into(), true)));
        assert_eq!(repo(&Place { folder: format!("{base}/plain"), ..at.clone() }), None);
        run(host, &format!("cd {}; echo two >> a.txt; printf 'new\\n' > 'b ü.txt'", quote(&at.folder))).unwrap();
        let all = changes(&at).unwrap();
        assert_eq!(all.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["app/a.txt", "app/b ü.txt"]);
        assert_eq!(files(&at), ["a.txt", "b ü.txt"]);
        commit(&at, "it's done").unwrap();
        assert!(changes(&at).unwrap().is_empty() && !commit(&at, "again").unwrap_err().is_empty());
        let copy = worktree(&at, "t-1").unwrap();
        assert!(copy.ends_with("/.foresail/worktrees/app/t-1/app"), "{copy}");
        assert_eq!(repo(&place(&copy).unwrap()).unwrap().0, "foresail/t-1");
        let mine = std::env::temp_dir().join(format!("foresail it's {}.png", std::process::id()));
        fs::write(&mine, [0u8, 255, 10, 13]).unwrap();
        let there = ssh_upload(host.into(), mine.display().to_string()).unwrap();
        fs::remove_file(&mine).unwrap();
        assert_eq!(read(&Place { host: host.into(), folder: there.clone() }, 100).unwrap(), [0, 255, 10, 13]);
        assert!(read(&Place { host: host.into(), folder: there.clone() }, 2).is_err());

        // A program gets its input after the script, and stopping it takes what it started along.
        let env = HashMap::from([("SAID".to_string(), "it's \"x\"".to_string())]);
        let (mut c, first) = start(&at, "run-1", "sh", &["-c".into(), "read -r l; printf '%s|%s|%s' \"$l\" \"$SAID\" \"$1\"; exit 3".into(), "x".into(), "a 'b' $c".into()], &env).unwrap();
        let (code, out, err) = wait(c.spawn().unwrap(), format!("{first}hello\n").into_bytes(), Duration::from_secs(20)).unwrap();
        assert_eq!((code, String::from_utf8_lossy(&out).as_ref()), (Some(3), "hello|it's \"x\"|a 'b' $c"), "{err}");
        let (mut c, first) = start(&at, "run-2", "sh", &["-c".into(), "sleep 987 & sleep 987".into()], &HashMap::new()).unwrap();
        let mut child = c.spawn().unwrap();
        let mut pipe = child.stdin.take().unwrap();
        pipe.write_all(first.as_bytes()).unwrap();
        let count = || run(host, "ps -A -o args= | grep -c '^sleep 98[7]'; true").unwrap().trim().to_string();
        let until = |n: &str| (0..40).any(|_| count() == n || { thread::sleep(Duration::from_millis(250)); false });
        assert!(until("2"));
        stop(host, "run-2");
        assert!(until("0"));
        let _ = child.kill();
        let (mut c, first) = start(&at, "r3", "no-such-thing", &[], &HashMap::new()).unwrap();
        assert!(wait(c.spawn().unwrap(), first.into_bytes(), Duration::from_secs(20)).unwrap().2.contains("isn't installed on testbox"));
        run(host, &format!("rm -rf {} \"$HOME/.foresail/worktrees/app/t-1\" {}", quote(&base), quote(there.rsplit_once('/').unwrap().0))).unwrap();
    }
}
