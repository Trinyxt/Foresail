//! Folders on other computers, reached with the ssh program that's already on this one.
//! Whatever ssh is set up to do there (its keys, its settings, who it trusts) is left as it is.

use crate::{agents::quiet, git::Change};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fmt::Write as _,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    net::{TcpListener, TcpStream},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{mpsc, Arc, Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

/// Where programs are on each computer, asked once while the app is open.
static PATHS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// The key picked for each computer. The rest use whatever ssh would by itself.
static KEYS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// What the person answered when ssh asked something, by computer.
static ANSWERS: Mutex<Option<HashMap<String, Vec<Answer>>>> = Mutex::new(None);

/// What ssh asked that hasn't been answered yet, by computer.
static ASKED: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// The one connection to each computer, which everything else goes through.
static HELD: Mutex<Option<HashMap<String, Arc<Mutex<Line>>>>> = Mutex::new(None);

/// How long a connection that failed isn't tried again by itself, so nobody's firewall gets fed up with this PC.
const REST: Duration = Duration::from_secs(5);

#[derive(Default)]
enum Line {
    #[default]
    Closed,
    Open(Held),
    /// That computer doesn't allow anything to go through, so each thing connects by itself.
    Barred,
    Failed(Instant, String),
}

struct Held {
    child: Child,
    /// It ends when this closes, so it never outlives the app.
    _stays: ChildStdin,
    through: Through,
}

/// How to reach a computer through the connection that's there already.
#[derive(Clone, Debug, PartialEq)]
struct Through {
    /// Where its own SSH server answers, on this PC.
    port: u16,
    /// What its key is filed under, so it's checked just like the first time.
    alias: String,
    user: String,
}

/// The name this app's entries have in Windows Credential Manager.
static OWNER: OnceLock<String> = OnceLock::new();

/// Set for the ssh program, which hands it on when it starts this app to ask something.
const GIVEN: &str = "FORESAIL_SSH_ANSWERS";
/// Comes before a question nobody has answered, among ssh's own messages.
const ASKS: &str = "foresail-asks:";

/// Only ever given to the very same question, word for word. Those say which computer or key they're about
/// and show the fingerprint, so a password can't end up at a computer on the way, or at one that was swapped.
#[derive(Clone, Serialize, Deserialize)]
struct Answer {
    question: String,
    answer: String,
    /// Kept for next time, once it has worked.
    #[serde(default)]
    keep: bool,
}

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
fn own_settings(host: &str) -> Vec<String> {
    let mut all = match std::env::var("FORESAIL_TEST_SSH") {
        Ok(file) if cfg!(debug_assertions) => vec!["-F".into(), file],
        _ => vec![],
    };
    if let Some(key) = KEYS.lock().unwrap().as_ref().and_then(|k| k.get(host)) {
        all.extend(["-o".into(), identity(key), "-o".into(), "IdentitiesOnly=yes".into()]);
    }
    all
}

/// Written the way an ssh settings file has it, where a percent sign and a dollar sign mean something else.
fn identity(key: &str) -> String {
    format!("IdentityFile=\"{}\"", key.replace('\\', "/").replace('%', "%%"))
}

/// Picks the key a computer is reached with. None goes back to the usual ones.
#[tauri::command(async)]
pub fn ssh_use_key(host: String, key: Option<String>) {
    let before = {
        let mut keys = KEYS.lock().unwrap();
        let keys = keys.get_or_insert_default();
        match key.clone() {
            Some(key) => keys.insert(host.clone(), key),
            None => keys.remove(&host),
        }
    };
    if before != key {
        hang_up(&host);
    }
}

/// What kind of file it is, from how it starts. The key itself isn't looked at.
fn starts(path: &Path) -> String {
    let mut head = vec![];
    let _ = fs::File::open(path).and_then(|f| f.take(40).read_to_end(&mut head));
    String::from_utf8_lossy(&head).into_owned()
}

fn is_key(path: &Path) -> bool {
    let head = starts(path);
    head.starts_with("-----BEGIN ") && head.contains("PRIVATE KEY")
}

fn check_key(path: &Path) -> Result<PathBuf, String> {
    // The public half is easy to pick by mistake, and the other one is next to it.
    let private = if path.extension().is_some_and(|e| e == "pub") { path.with_extension("") } else { path.to_path_buf() };
    if is_key(&private) {
        return if private.to_string_lossy().contains(['"', '$']) { Err("ssh can't use a file with a quote or a dollar sign in its name. Rename it, then pick it again.".into()) } else { Ok(private) };
    }
    if starts(&private).starts_with("PuTTY-User-Key-File") {
        return Err("That's a PuTTY key, which ssh can't read. Open it in PuTTYgen, choose Export OpenSSH key under Conversions, and pick that file.".into());
    }
    Err(if private == path { "That isn't an SSH key. Pick the private key, the file without .pub at the end." } else { "That's only the public half of a key, and the private one isn't next to it." }.into())
}

/// Makes sure a file is a key ssh can use, and gives the private half when the public one was picked.
#[tauri::command(async)]
pub fn ssh_check_key(path: String) -> Result<String, String> {
    check_key(Path::new(&path)).map(|p| p.display().to_string())
}

/// The keys in the person's .ssh folder.
#[tauri::command(async)]
pub fn ssh_keys(app: AppHandle) -> Vec<String> {
    let folder = app.path().home_dir().map(|h| h.join(".ssh")).unwrap_or_default();
    let mut all: Vec<String> = fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_file() && check_key(p).is_ok_and(|k| k == *p)).map(|p| p.display().to_string()).collect();
    all.sort();
    all
}

/// Lines can come out broken up another way than they went in.
fn plain(question: &str) -> String {
    question.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn answers(host: &str) -> Vec<Answer> {
    ANSWERS.lock().unwrap().as_ref().and_then(|a| a.get(host)).cloned().unwrap_or_default()
}

/// Through the connection that's held, ssh calls the computer by what its key is filed under.
fn also_as(all: Vec<Answer>, through: Option<&Through>) -> Vec<Answer> {
    let Some(t) = through else { return all };
    let called = all.iter().filter(|a| kind(&a.question) == Kind::Password).filter_map(|a| {
        let question = if a.question.starts_with('(') { format!("({}@{}){}", t.user, t.alias, a.question.split_once(')')?.1) } else { format!("{}@{}'s password:", t.user, t.alias) };
        Some(Answer { question, answer: a.answer.clone(), keep: false })
    });
    let called: Vec<Answer> = called.collect();
    [all, called].concat()
}

/// Has ssh ask this app, which starts a second time just for that, instead of a console nobody sees.
fn asking(host: &str, through: Option<&Through>) -> Vec<(&'static str, String)> {
    let app = match std::env::var("FORESAIL_TEST_ASK") {
        Ok(app) if cfg!(debug_assertions) => app,
        _ => std::env::current_exe().unwrap_or_default().display().to_string(),
    };
    let given = STANDARD.encode(serde_json::to_string(&also_as(answers(host), through)).unwrap_or_default());
    vec![("SSH_ASKPASS", app), ("SSH_ASKPASS_REQUIRE", "force".into()), ("DISPLAY", "foresail".into()), (GIVEN, given)]
}

/// When ssh started this to ask something: gives the answer if there is one, and says what was asked if not.
/// Gives back how to end, or nothing if the app was started normally.
pub fn answer() -> Option<i32> {
    let given = std::env::var(GIVEN).ok()?;
    let question = plain(&std::env::args().nth(1).unwrap_or_default());
    let all: Vec<Answer> = STANDARD.decode(given).ok().and_then(|a| serde_json::from_slice(&a).ok()).unwrap_or_default();
    Some(match all.iter().find(|a| a.question == question) {
        Some(a) => writeln!(std::io::stdout(), "{}", a.answer).is_err().into(),
        None => {
            let _ = writeln!(std::io::stderr(), "\n{ASKS}{}", STANDARD.encode(question));
            1
        }
    })
}

#[derive(Serialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Trust,
    Password,
    Passphrase,
    Other,
}

fn kind(question: &str) -> Kind {
    let q = question.to_lowercase();
    if q.contains("(yes/no") {
        Kind::Trust
    } else if q.contains("passphrase") {
        Kind::Passphrase
    } else if q.contains("password") {
        Kind::Password
    } else {
        Kind::Other
    }
}

fn kept(host: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(OWNER.get()?, &format!("ssh:{host}")).ok()
}

/// Lets go of everything answered for a computer.
fn forget(host: &str) {
    if let Some(all) = ANSWERS.lock().unwrap().as_mut() {
        all.remove(host);
    }
    if let Some(entry) = kept(host) {
        let _ = entry.delete_credential();
    }
}

/// Answers what ssh asked, for the next time it connects.
#[tauri::command(async)]
pub fn ssh_answer(host: String, question: String, answer: String, keep: bool) {
    let mut all = ANSWERS.lock().unwrap();
    let mine = all.get_or_insert_default().entry(host).or_default();
    mine.retain(|a| a.question != question);
    mine.push(Answer { question, answer, keep });
}

#[tauri::command(async)]
pub fn ssh_forget(host: String) {
    forget(&host);
    hang_up(&host);
}

/// Brings back the passwords that were kept, when the app starts.
#[tauri::command(async)]
pub fn ssh_recall(app: AppHandle, hosts: Vec<String>) {
    let _ = OWNER.set(app.config().identifier.clone());
    for host in hosts {
        let saved: Option<Vec<Answer>> = kept(&host).and_then(|e| e.get_password().ok()).and_then(|s| serde_json::from_str(&s).ok());
        if let Some(saved) = saved {
            ANSWERS.lock().unwrap().get_or_insert_default().insert(host, saved);
        }
    }
}

/// It connected, so what was answered is right.
fn settle(host: &str) {
    let mine = {
        let mut all = ANSWERS.lock().unwrap();
        let Some(mine) = all.as_mut().and_then(|a| a.get_mut(host)) else { return };
        // ssh wrote down that this computer is trusted.
        mine.retain(|a| kind(&a.question) != Kind::Trust);
        if mine.is_empty() {
            all.as_mut().unwrap().remove(host);
            return;
        }
        mine.iter().filter(|a| a.keep).cloned().collect::<Vec<_>>()
    };
    if let Some(entry) = kept(host).filter(|_| !mine.is_empty()) {
        // It still works without, until the app closes.
        let _ = entry.set_password(&serde_json::to_string(&mine).unwrap_or_default());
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

/// ssh with what every connection has. It only asks something when the person is there to answer,
/// or has already. Otherwise it gives up at once instead of waiting for ever.
fn ssh(host: &str, ask: bool, through: Option<&Through>) -> Result<Command, String> {
    let mut cmd = quiet(program()?);
    cmd.args(own_settings(host));
    if ask || !answers(host).is_empty() {
        cmd.args(["-o", "BatchMode=no", "-o", "NumberOfPasswordPrompts=1"]).envs(asking(host, through));
    } else {
        cmd.args(["-o", "BatchMode=yes"]);
    }
    Ok(cmd)
}

/// Which way ssh goes: through the connection that's held, or straight there.
fn way(port: Option<&str>, through: Option<&Through>) -> Vec<String> {
    match (through, port) {
        (Some(t), _) => ["-p", &t.port.to_string(), "-o", "HostName=127.0.0.1", "-o", &format!("HostKeyAlias={}", t.alias), "-o", &format!("User={}", t.user), "-o", "ProxyJump=none", "-o", "ProxyCommand=none"].map(String::from).into(),
        (None, Some(port)) => vec!["-p".into(), port.into()],
        _ => vec![],
    }
}

/// What ssh makes of an address, after everything in the person's settings.
fn settings_of(host: &str) -> Result<HashMap<String, String>, String> {
    let (name, port) = target(host)?;
    let said = quiet(program()?).args(own_settings(host)).args(way(port, None)).args(["-G", "--", name]).stdin(Stdio::null()).output().map_err(|e| format!("Couldn't start ssh: {e}"))?;
    let mut all = HashMap::new();
    for (key, value) in String::from_utf8_lossy(&said.stdout).lines().filter_map(|l| l.trim().split_once(' ')) {
        all.entry(key.to_lowercase()).or_insert_with(|| value.to_string());
    }
    Ok(all)
}

/// Whether an SSH server answers at a port here.
fn answers_at(port: u16) -> bool {
    let Ok(mut to) = TcpStream::connect(("127.0.0.1", port)) else { return false };
    let _ = to.set_read_timeout(Some(Duration::from_secs(10)));
    let mut start = [0u8; 4];
    to.read_exact(&mut start).is_ok() && &start == b"SSH-"
}

/// Connects, and leaves a way in to that computer's own SSH server open. Also says which address and port that server has there.
fn dial(host: &str, ask: bool, to: &str) -> Result<(Child, ChildStdin, u16, Option<(String, String)>), String> {
    let (name, port) = target(host)?;
    let here = TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map_err(|e| e.to_string())?.port();
    let mut cmd = ssh(host, ask, None)?;
    cmd.args(["-T", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]).args(way(port, None));
    cmd.args(["-L", &format!("127.0.0.1:{here}:{to}"), "--", name, &remote("hold")]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))?;
    let mut stays = child.stdin.take().unwrap();
    // It stays a moment longer than the app, for whatever still has to be stopped there.
    let _ = stays.write_all(first_line("printf '\n@@%s@@\n' \"$SSH_CONNECTION\"; cat >/dev/null; sleep 5").as_bytes());
    let (tell, told) = mpsc::channel();
    let out = BufReader::new(child.stdout.take().unwrap());
    thread::spawn(move || {
        for line in out.lines().map_while(Result::ok) {
            if let Some(at) = line.trim().strip_prefix("@@").and_then(|l| l.strip_suffix("@@")) {
                let _ = tell.send(at.to_string());
            }
        }
    });
    let mut err = child.stderr.take().unwrap();
    let said = Arc::new(Mutex::new(vec![]));
    let into = said.clone();
    let errors = thread::spawn(move || {
        let mut some = [0u8; 4096];
        while let Ok(n @ 1..) = err.read(&mut some) {
            let mut all = into.lock().unwrap();
            if all.len() < 64 * 1024 {
                all.extend_from_slice(&some[..n]);
            }
        }
    });
    match told.recv_timeout(Duration::from_secs(60)) {
        Ok(at) => {
            let mut parts = at.split(' ').skip(2);
            Ok((child, stays, here, parts.next().zip(parts.next()).map(|(a, p)| (a.into(), p.into()))))
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = errors.join();
            let all = String::from_utf8_lossy(&said.lock().unwrap()).into_owned();
            Err(turned_down(host, &all))
        }
    }
}

/// The connection to a computer that everything goes through, opened if there isn't one.
/// Nothing if that computer doesn't allow it.
fn hold(host: &str, ask: bool) -> Result<Option<Through>, String> {
    let slot = HELD.lock().unwrap().get_or_insert_default().entry(host.into()).or_default().clone();
    // Whoever comes second waits for the first, and goes through the same one.
    let mut line = slot.lock().unwrap();
    if let Line::Open(held) = &mut *line
        && matches!(held.child.try_wait(), Ok(None))
    {
        return Ok(Some(held.through.clone()));
    }
    match &*line {
        Line::Barred => return Ok(None),
        Line::Failed(at, why) if !ask && at.elapsed() < REST => return Err(why.clone()),
        _ => *line = Line::Closed,
    }
    let known = settings_of(host)?;
    let of = |name: &str| known.get(name).cloned().unwrap_or_default();
    let (name, port) = (of("hostname"), of("port"));
    let alias = match of("hostkeyalias") {
        a if !a.is_empty() && a != "none" => a,
        _ if port == "22" || port.is_empty() => name.to_lowercase(),
        _ => format!("[{}]:{port}", name.to_lowercase()),
    };
    let mut to = format!("localhost:{}", if port.is_empty() { "22" } else { &port });
    for second in [false, true] {
        let (mut child, stays, here, at) = match dial(host, ask, &to) {
            Ok(all) => all,
            Err(why) => {
                // Someone who's there to answer questions doesn't have to wait.
                if !ask {
                    *line = Line::Failed(Instant::now(), why.clone());
                }
                return Err(why);
            }
        };
        if answers_at(here) {
            let through = Through { port: here, alias, user: of("user") };
            *line = Line::Open(Held { child, _stays: stays, through: through.clone() });
            return Ok(Some(through));
        }
        let _ = child.kill();
        let _ = child.wait();
        // Its server can be at another address or port over there than it is from here.
        let Some((address, port)) = at.filter(|_| !second) else { break };
        let real = if address.contains(':') { format!("[{address}]:{port}") } else { format!("{address}:{port}") };
        if real == to {
            break;
        }
        to = real;
    }
    *line = Line::Barred;
    Ok(None)
}

/// Closes the connection to a computer. The next thing that needs one opens it again.
fn hang_up(host: &str) {
    let slot = HELD.lock().unwrap().as_mut().and_then(|all| all.remove(host));
    if let Some(slot) = slot {
        thread::spawn(move || {
            if let Line::Open(mut held) = std::mem::take(&mut *slot.lock().unwrap()) {
                let _ = held.child.kill();
                let _ = held.child.wait();
            }
        });
    }
}

/// Some things that let the first connection in turn down the ones going through it, like a code that only works once.
fn bar(host: &str) {
    hang_up(host);
    HELD.lock().unwrap().get_or_insert_default().insert(host.into(), Arc::new(Mutex::new(Line::Barred)));
}

fn command(host: &str, tag: &str, ask: bool) -> Result<Command, String> {
    let through = hold(host, ask)?;
    let (name, port) = target(host)?;
    let mut cmd = ssh(host, ask, through.as_ref())?;
    cmd.args(["-T", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]).args(way(port, through.as_ref()));
    cmd.args(["--", name, &remote(tag)]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    Ok(cmd)
}

/// What went wrong with a connection, and what to do about it.
fn explain(host: &str, said: &str) -> String {
    let has = |words: &str| said.contains(words);
    if has(ASKS) {
        format!("{host} wants you to sign in again. Pick it under Runs on, below the message box.")
    } else if has("REMOTE HOST IDENTIFICATION HAS CHANGED") {
        format!("{host} isn't the computer it was last time you connected. If you didn't set it up again or replace it, someone could be in between. Remove its old entry from your known_hosts file only if you know why it changed.")
    } else if has("Host key verification failed") {
        format!("This PC hasn't connected to {host} before. Pick it under Runs on, below the message box, to check that it's the right one.")
    } else if has("bad permissions") {
        format!("ssh won't use the key for {host}, because other people on this PC can open it. In the file's properties, under Security, leave only yourself.")
    } else if has("no such identity") {
        format!("The key picked for {host} isn't there any more. Pick another one.")
    } else if has("Permission denied") || has("Too many authentication failures") {
        format!("{host} didn't let this PC in. Check the name, the password and which key it uses.")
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
    let mut late = false;
    let code = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status.code(),
            None if Instant::now() > end => {
                let _ = child.kill();
                let _ = child.wait();
                late = true;
                break None;
            }
            None => thread::sleep(Duration::from_millis(15)),
        }
    };
    let said = String::from_utf8_lossy(&err.join().unwrap_or_default()).into_owned();
    Ok((code, out.join().unwrap_or_default(), if late { format!("{said}\n{LATE}") } else { said }))
}

const LATE: &str = "It took too long to answer.";

/// Remembers what ssh wants to know, and says what went wrong.
fn turned_down(host: &str, err: &str) -> String {
    let question = err.lines().filter_map(|l| l.trim().strip_prefix(ASKS)).next_back().and_then(|q| STANDARD.decode(q).ok()).and_then(|q| String::from_utf8(q).ok());
    if let Some(question) = question {
        ASKED.lock().unwrap().get_or_insert_default().insert(host.into(), question);
    } else if err.contains("Permission denied") {
        // A wrong password isn't tried again, since some computers shut you out after a few.
        forget(host);
    }
    explain(host, err)
}

/// Whether what went wrong is only wrong for something that goes through the held connection.
fn only_inside(host: &str, code: Option<i32>, err: &str) -> bool {
    let through = HELD.lock().unwrap().as_ref().and_then(|all| all.get(host)).is_some_and(|slot| matches!(slot.try_lock().as_deref(), Ok(Line::Open(_))));
    through && code == Some(255) && ["Permission denied", "Too many authentication failures", "Host key verification failed", ASKS].iter().any(|w| err.contains(w))
}

/// Runs a script on another computer and gives back what it printed.
fn run_with(host: &str, script: &str, input: &[u8], limit: u64) -> Result<Vec<u8>, String> {
    run_asking(host, script, input, limit, false)
}

fn run_asking(host: &str, script: &str, input: &[u8], limit: u64, ask: bool) -> Result<Vec<u8>, String> {
    let go = || wait(command(host, "ask", ask)?.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))?, [first_line(script).as_bytes(), input].concat(), Duration::from_secs(limit));
    let (mut code, mut out, mut err) = go()?;
    if only_inside(host, code, &err) {
        bar(host);
        (code, out, err) = go()?;
    }
    match code {
        Some(0) => Ok(out),
        // What ssh itself ends with when it's the connection that failed.
        Some(255) | None => Err(turned_down(host, &err)),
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
    path_asking(host, false)
}

fn path_asking(host: &str, ask: bool) -> Result<String, String> {
    if let Some(known) = PATHS.lock().unwrap().as_ref().and_then(|all| all.get(host)) {
        return Ok(known.clone());
    }
    let path = run_asking(host, &format!("{FIND_PATH}printf %s \"$PATH\""), &[], 60, ask).map(|out| String::from_utf8_lossy(&out).into_owned())?;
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
pub struct Ask {
    question: String,
    kind: Kind,
}

#[derive(Default, Serialize)]
pub struct About {
    /// What ssh wants to know before it connects. The rest is empty then.
    asks: Option<Ask>,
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
    if let Some(all) = ASKED.lock().unwrap().as_mut() {
        all.remove(&host);
    }
    let path = match path_asking(&host, true) {
        Ok(path) => path,
        Err(e) => {
            let question = ASKED.lock().unwrap().as_mut().and_then(|a| a.remove(&host)).ok_or(e)?;
            return Ok(About { asks: Some(Ask { kind: kind(&question), question }), ..About::default() });
        }
    };
    settle(&host);
    let mut script = format!("PATH={}\nprintf '%s\\n' \"$HOME\"\n", quote(&path));
    for c in &commands {
        let _ = writeln!(script, "command -v -- {} || echo", quote(c));
    }
    let said = run(&host, &script)?;
    let mut lines = said.lines();
    let home = lines.next().filter(|h| h.starts_with('/')).ok_or_else(|| format!("{host} has to run Linux or macOS. This one doesn't seem to."))?.to_string();
    let found = commands.into_iter().map(|c| (c, lines.next().filter(|l| !l.is_empty()).map(String::from))).collect();
    Ok(About { asks: None, home, found })
}

/// The folders in a folder there.
#[tauri::command(async)]
pub fn ssh_folders(host: String, path: String) -> Result<Vec<String>, String> {
    let script = format!("cd -- {} 2>/dev/null || {{ echo \"There's no folder there, or you can't open it.\" >&2; exit 97; }}\nfor d in */; do [ -d \"$d\" ] && printf '%s\\0' \"${{d%/}}\"; done; true", quote(&path));
    let mut all: Vec<String> = run(&host, &script)?.split('\0').filter(|d| !d.is_empty()).take(5000).map(String::from).collect();
    all.sort_by_key(|d| d.to_lowercase());
    Ok(all)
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
    Ok((command(&at.host, &tag, false)?, first_line(&start_script(at, &path, &tag, program, args, env))))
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
    let Ok(mut child) = command(host, "stop", false).and_then(|mut c| c.stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())) else { return };
    if let Some(mut pipe) = child.stdin.take() {
        let _ = pipe.write_all(first_line(&stop_script(&tag(run))).as_bytes());
    }
}

/// What a terminal in that folder starts with.
pub fn terminal(at: &Place) -> Result<(Vec<String>, Vec<(&'static str, String)>), String> {
    let (name, port) = target(&at.host)?;
    // If that doesn't work, ssh says why in the terminal itself, or asks there.
    let through = hold(&at.host, false).ok().flatten();
    let mut all: Vec<String> = vec![program()?.display().to_string()];
    all.extend(own_settings(&at.host));
    all.extend(["-t".into(), "-o".into(), "ServerAliveInterval=30".into()]);
    all.extend(way(port, through.as_ref()));
    let script = STANDARD.encode(format!("cd -- {} 2>/dev/null; exec \"${{SHELL:-/bin/sh}}\" -l", quote(&at.folder)));
    all.extend(["--".into(), name.into(), format!("exec sh -c 'eval \"$(printf %s {script} | base64 -d)\"'")]);
    // Without any answers, ssh asks in the terminal itself.
    Ok((all, if answers(&at.host).is_empty() { vec![] } else { asking(&at.host, through.as_ref()) }))
}

/// Lets a page there be opened at a port here. Only from this PC.
pub fn forward(host: &str, here: u16, port: u16) -> Result<Child, String> {
    let (name, at) = target(host)?;
    let through = hold(host, false)?;
    let mut cmd = ssh(host, false, through.as_ref())?;
    cmd.args(["-N", "-T", "-o", "ConnectTimeout=15", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15"]).args(way(at, through.as_ref()));
    cmd.args(["-L", &format!("127.0.0.1:{here}:localhost:{port}"), "--", name]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    cmd.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))
}

#[derive(Serialize)]
pub struct Ran {
    /// Nothing when it was stopped for taking too long.
    code: Option<i32>,
    out: String,
}

/// The most of what a command prints that's worth an agent's while. The start says what it is, the end how it went.
fn brief(out: &[u8]) -> String {
    const START: usize = 8_000;
    const END: usize = 22_000;
    if out.len() <= START + END {
        return String::from_utf8_lossy(out).into_owned();
    }
    format!("{}\n\n[{} characters left out here]\n\n{}", String::from_utf8_lossy(&out[..START]), out.len() - START - END, String::from_utf8_lossy(&out[out.len() - END..]))
}

/// Runs a command for an agent, in the folder its chat works in.
#[tauri::command(async)]
pub fn ssh_run(id: String, cwd: String, script: String, input: Option<String>, limit: u64) -> Result<Ran, String> {
    let at = place(&cwd).ok_or("That folder isn't on another computer.")?;
    let path = path_on(&at.host)?;
    let tag = tag(&id);
    let args = ["-c", "exec 2>&1; command -v bash >/dev/null && exec bash -c \"$1\"; exec sh -c \"$1\"", "sh", &script].map(String::from);
    let first = first_line(&start_script(&at, &path, &tag, "sh", &args, &HashMap::new()));
    let child = command(&at.host, &tag, false)?.spawn().map_err(|e| format!("Couldn't start ssh: {e}"))?;
    let (code, out, err) = wait(child, [first, input.unwrap_or_default()].concat().into_bytes(), Duration::from_secs(limit.clamp(1, 3600)))?;
    if code.is_none() {
        stop(&at.host, &id);
    } else if out.is_empty() && !err.trim().is_empty() {
        // What the command itself says all comes the other way.
        return Err(if code == Some(255) { turned_down(&at.host, &err) } else { err.trim().into() });
    }
    Ok(Ran { code, out: brief(&out) })
}

/// Stops a command that was started for an agent.
#[tauri::command(async)]
pub fn ssh_stop(id: String, cwd: String) {
    if let Some(at) = place(&cwd) {
        stop(&at.host, &id);
    }
}

pub fn exists(at: &Place) -> bool {
    inside(at, "true").is_ok()
}

/// A picture there, for showing in a chat.
pub fn read(at: &Place, most: u64) -> Result<Vec<u8>, String> {
    let file = quote(&at.folder);
    run_with(&at.host, &format!("[ -f {file} ] && [ \"$(wc -c < {file})\" -le {most} ] || {{ echo \"That file isn't there, or is too large to load.\" >&2; exit 1; }}\ncat -- {file}"), &[], 60)
}

/// The branch, whether anything has been committed, the top of the repository, and the way from there to this folder.
pub fn repo(at: &Place) -> Option<(String, bool, String, String)> {
    let said = inside(at, "git rev-parse --git-dir >/dev/null 2>&1 || exit 1\ngit branch --show-current; git rev-parse --verify HEAD 2>/dev/null || echo; git rev-parse --show-toplevel; git rev-parse --show-prefix").ok()?;
    let mut lines = said.split('\n');
    let mut next = || lines.next().unwrap_or("").trim().to_string();
    Some((next(), !next().is_empty(), next(), next()))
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
    fn knows_a_key_when_it_sees_one() {
        let at = std::env::temp_dir().join(format!("foresail-keys-{}", std::process::id()));
        fs::create_dir_all(&at).unwrap();
        for (name, text) in [("mine", "-----BEGIN OPENSSH PRIVATE KEY-----\nx"), ("mine.pub", "ssh-ed25519 AAAA me"), ("alone.pub", "ssh-ed25519 AAAA me"), ("a.ppk", "PuTTY-User-Key-File-3: ssh-ed25519"), ("config", "Host box"), ("cert.pem", "-----BEGIN CERTIFICATE-----")] {
            fs::write(at.join(name), text).unwrap();
        }
        let check = |name: &str| check_key(&at.join(name));
        assert_eq!((check("mine"), check("mine.pub")), (Ok(at.join("mine")), Ok(at.join("mine"))));
        assert!(check("a.ppk").unwrap_err().contains("PuTTYgen") && check("alone.pub").unwrap_err().contains("public half"));
        assert!(check("config").is_err() && check("cert.pem").is_err() && check("missing").is_err());
        fs::remove_dir_all(&at).unwrap();
        assert_eq!(identity(r"C:\my keys\100%"), "IdentityFile=\"C:/my keys/100%%\"");
        ssh_use_key("keybox".into(), Some("C:/k".into()));
        assert!(own_settings("keybox").contains(&"IdentityFile=\"C:/k\"".to_string()) && !own_settings("other").iter().any(|s| s.contains("Identit")));
        ssh_use_key("keybox".into(), None);
        assert!(!own_settings("keybox").iter().any(|s| s.contains("Identit")));
    }

    #[test]
    fn goes_through_the_connection_that_is_there() {
        let t = Through { port: 5000, alias: "[1.2.3.4]:2222".into(), user: "me".into() };
        assert_eq!(way(Some("2222"), None), ["-p", "2222"]);
        let inside = way(Some("2222"), Some(&t));
        assert!(inside.starts_with(&["-p".into(), "5000".into()]) && inside.contains(&"HostKeyAlias=[1.2.3.4]:2222".into()) && inside.contains(&"ProxyJump=none".into()));
        let given = |question: &str| also_as(vec![Answer { question: question.into(), answer: "x".into(), keep: true }], Some(&t)).into_iter().map(|a| a.question).collect::<Vec<_>>();
        assert_eq!(given("me@box's password:"), ["me@box's password:", "me@[1.2.3.4]:2222's password:"]);
        assert_eq!(given("(me@box) Password:"), ["(me@box) Password:", "(me@[1.2.3.4]:2222) Password:"]);
        assert_eq!(given("Enter passphrase for key 'k':").len(), 1);
        assert_eq!(brief(b"short"), "short");
        assert!(brief(&[b'x'; 40_000]).contains("[10000 characters left out here]"));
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
            ("\nforesail-asks:eA==\nme@box: Permission denied (password).", "box wants you to sign in again"),
            ("odd\n", "Couldn't connect to box. odd"),
        ] {
            assert!(explain("box", said).starts_with(start), "{}", explain("box", said));
        }
    }

    #[test]
    fn tells_questions_apart_and_keeps_answers_to_theirs() {
        let trust = "The authenticity of host 'box (1.2.3.4)' can't be established.\r\nED25519 key fingerprint is SHA256:abc.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? ";
        assert_eq!([trust, "Enter passphrase for key 'C:/k': ", "me@box's password: ", "(me@box) Verification code: "].map(kind), [Kind::Trust, Kind::Passphrase, Kind::Password, Kind::Other]);
        let trust = plain(trust);
        assert!(trust.contains("established. ED25519") && !trust.ends_with(' '));
        ssh_answer("askbox".into(), trust.clone(), "yes".into(), false);
        ssh_answer("askbox".into(), "me@box's password:".into(), "old".into(), false);
        ssh_answer("askbox".into(), "me@box's password:".into(), "new".into(), false);
        assert_eq!(answers("askbox").iter().map(|a| a.answer.as_str()).collect::<Vec<_>>(), ["yes", "new"]);
        settle("askbox");
        assert_eq!(answers("askbox").len(), 1);
        assert!(ssh("askbox", false, None).unwrap().get_args().any(|a| a == "BatchMode=no") && ssh("other", false, None).unwrap().get_args().any(|a| a == "BatchMode=yes"));
        forget("askbox");
        assert!(answers("askbox").is_empty());
    }

    /// Needs computers called "newbox" (never seen), "pwbox" (password "it's a \"test\" 1") and "lockbox" (key with that passphrase).
    #[test]
    #[ignore]
    fn asks_what_ssh_wants_to_know() {
        let secret = "it's a \"test\" 1";
        let check = |host: &str| ssh_check(host.into(), vec![]);
        let asks = |host: &str| check(host).unwrap().asks.unwrap_or_else(|| panic!("{host} asked nothing"));
        let first = asks("newbox");
        assert!(first.kind == Kind::Trust && first.question.contains("SHA256:"), "{}", first.question);
        assert!(run("newbox", "true").unwrap_err().contains("hasn't connected to newbox"));
        ssh_answer("newbox".into(), first.question.replace("SHA256:", "SHA256:x"), "yes".into(), false);
        assert_eq!(asks("newbox").kind, Kind::Trust);
        ssh_answer("newbox".into(), first.question, "yes".into(), false);
        assert!(check("newbox").unwrap().home.starts_with('/'));
        assert!(answers("newbox").iter().all(|a| kind(&a.question) != Kind::Trust));
        forget("newbox");
        run("newbox", "true").unwrap();
        for (host, kind) in [("pwbox", Kind::Password), ("lockbox", Kind::Passphrase)] {
            assert!(run(host, "true").is_err());
            let ask = asks(host);
            assert_eq!(ask.kind, kind);
            ssh_answer(host.into(), ask.question.clone(), "wrong".into(), false);
            assert!(check(host).is_err_and(|e| e.contains("didn't let this PC in")) && answers(host).is_empty());
            ssh_answer(host.into(), ask.question, secret.into(), false);
            assert!(check(host).unwrap().home.starts_with('/'));
            assert_eq!(run(host, "echo hi").unwrap(), "hi\n");
            forget(host);
            assert!(run(host, "true").is_err());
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
        // This one only lets the PC in with a key that's picked, from a folder with a space and a percent sign.
        let key = std::env::var("FORESAIL_TEST_KEY").unwrap();
        assert!(ssh_check("nokey".into(), vec![]).is_err_and(|e| e.contains("didn't let this PC in")));
        ssh_use_key("nokey".into(), Some(key));
        assert!(ssh_check("nokey".into(), vec![]).is_ok());
        ssh_use_key("nokey".into(), Some("C:/gone".into()));
        assert!(ssh_check("nokey".into(), vec![]).is_err_and(|e| e.contains("isn't there any more")));
        let about = ssh_check(host.into(), vec!["git".into(), "no-such-thing".into()]).unwrap();
        assert!(about.home.starts_with('/') && about.found["git"].is_some() && about.found["no-such-thing"].is_none());
        let base = format!("{}/foresail it's a test", about.home);
        run(host, &format!("rm -rf {b}; mkdir -p {b}/repo/app {b}/plain && cd {b}/repo && git init -q -b main && git config user.name t && git config user.email t@example.com && echo one > app/a.txt && git add -A && git commit -qm x", b = quote(&base))).unwrap();
        assert_eq!(ssh_folders(host.into(), base.clone()).unwrap(), ["plain", "repo"]);
        assert!(ssh_folders(host.into(), "/nope".into()).unwrap_err().contains("no folder there"));
        let at = place(&format!("ssh://{host}{base}/repo/app")).unwrap();
        assert_eq!(repo(&at), Some(("main".into(), true, format!("{base}/repo"), "app/".into())));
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
        // An agent's command: both kinds of output, how it ended, and nothing left behind when it takes too long.
        let cwd = format!("ssh://{host}{}", at.folder);
        let go = |id: &str, script: &str, limit: u64| ssh_run(id.into(), cwd.clone(), script.into(), Some("typed".into()), limit).unwrap();
        let ran = go("t1", "pwd; echo no >&2; cat; exit 4", 20);
        assert_eq!((ran.code, ran.out), (Some(4), format!("{}\nno\ntyped", at.folder)));
        let ran = go("t2", "echo started; sleep 987", 4);
        assert_eq!((ran.code, ran.out.as_str()), (None, "started\n"));
        assert!(until("0"));
        assert!(ssh_run("t3".into(), format!("ssh://{host}/nope"), "true".into(), None, 9).is_err_and(|e| e.contains("isn't on testbox")));
        assert!(matches!(&*HELD.lock().unwrap().as_ref().unwrap()[host].lock().unwrap(), Line::Open(_)));
        run(host, &format!("rm -rf {} \"$HOME/.foresail/worktrees/app/t-1\" {}", quote(&base), quote(there.rsplit_once('/').unwrap().0))).unwrap();
    }
}
