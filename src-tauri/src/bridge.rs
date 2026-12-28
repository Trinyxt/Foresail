//! Lets agents use Foresail's own tools. An agent starts this program a second time as a tool of its own,
//! which only passes lines on to the app that's already open. What the tools do is up to the window.

use serde::Serialize;
use std::{
    collections::HashMap,
    io::{copy, BufRead, BufReader, Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};

/// What an agent's tools need to get back here: a port on this PC, and a word only that agent was given.
pub const GIVEN: &str = "FORESAIL_BRIDGE";
const FLAG: &str = "--agent-tools";
/// Nothing an agent asks for is longer than this.
const MOST: u64 = 16 * 1024 * 1024;

/// How long it may take to say the word.
const HELLO: Duration = Duration::from_millis(if cfg!(test) { 300 } else { 5000 });

static SERIAL: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
struct Open {
    port: Option<u16>,
    /// Which run each word belongs to.
    runs: HashMap<String, String>,
    calls: HashMap<u64, (String, TcpStream)>,
}

#[derive(Default, Clone)]
pub struct Bridge(Arc<Mutex<Open>>);

#[derive(Clone, Serialize)]
struct Heard {
    call: u64,
    run: String,
    line: String,
}

impl Bridge {
    /// Lets the agent of one run in, for as long as it runs.
    pub fn open(&self, app: &AppHandle, token: &str, run: &str) -> Result<String, String> {
        if token.len() < 32 || token.contains(char::is_whitespace) {
            return Err("The agent's tools couldn't be set up.".into());
        }
        let mut open = self.0.lock().unwrap();
        let port = match open.port {
            Some(port) => port,
            None => {
                let app = app.clone();
                let port = self.listen(move |heard| drop(app.emit("bridge-line", heard)))?;
                *open.port.insert(port)
            }
        };
        open.runs.insert(token.into(), run.into());
        Ok(format!("{port}:{token}"))
    }

    pub fn close(&self, run: &str) {
        let mut open = self.0.lock().unwrap();
        open.runs.retain(|_, r| r != run);
        open.calls.retain(|_, (r, stream)| {
            if r == run {
                let _ = stream.shutdown(Shutdown::Both);
            }
            r != run
        });
    }

    fn listen(&self, hear: impl Fn(Heard) + Clone + Send + 'static) -> Result<u16, String> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let all = self.0.clone();
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (all, hear) = (all.clone(), hear.clone());
                thread::spawn(move || talk(&all, stream, hear));
            }
        });
        Ok(port)
    }
}

fn talk(all: &Mutex<Open>, stream: TcpStream, hear: impl Fn(Heard)) -> Option<()> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut token = String::new();
    reader.get_ref().set_read_timeout(Some(HELLO)).ok()?;
    reader.by_ref().take(200).read_line(&mut token).ok()?;
    // On the very one that's read from, since Windows keeps this apart for each copy. An agent can be quiet for hours.
    reader.get_ref().set_read_timeout(None).ok()?;
    let call = SERIAL.fetch_add(1, Ordering::Relaxed);
    let run = {
        let mut open = all.lock().unwrap();
        // Without the right word it's hung up on.
        let run = open.runs.get(token.trim())?.clone();
        open.calls.insert(call, (run.clone(), stream));
        run
    };
    let mut line = vec![];
    while reader.by_ref().take(MOST).read_until(b'\n', &mut line).is_ok_and(|n| n > 0) && line.ends_with(b"\n") {
        hear(Heard { call, run: run.clone(), line: String::from_utf8_lossy(&line).trim().into() });
        line.clear();
    }
    all.lock().unwrap().calls.remove(&call);
    Some(())
}

/// Sends an agent's tool the answer to what it asked.
#[tauri::command(async)]
pub fn bridge_answer(bridge: State<'_, Bridge>, call: u64, line: String) {
    let to = bridge.0.lock().unwrap().calls.get(&call).and_then(|(_, s)| s.try_clone().ok());
    if let Some(mut to) = to {
        let _ = to.write_all(format!("{line}\n").as_bytes());
    }
}

/// What agents have to start for these tools.
#[tauri::command]
pub fn bridge_program() -> Option<(String, String)> {
    Some((std::env::current_exe().ok()?.display().to_string(), FLAG.into()))
}

/// Passes lines between an agent and the app, when that's what this was started for.
/// Gives back how to end, or nothing if the app was started normally.
pub fn serve() -> Option<i32> {
    if std::env::args().nth(1).as_deref() != Some(FLAG) {
        return None;
    }
    Some(pass().is_none().into())
}

fn pass() -> Option<()> {
    let given = std::env::var(GIVEN).ok()?;
    let (port, token) = given.split_once(':')?;
    let mut app = TcpStream::connect(("127.0.0.1", port.parse::<u16>().ok()?)).ok()?;
    app.write_all(format!("{token}\n").as_bytes()).ok()?;
    let mut from = app.try_clone().ok()?;
    thread::spawn(move || {
        let _ = copy(&mut std::io::stdin().lock(), &mut app);
        // The agent is done with it.
        std::process::exit(0);
    });
    let mut out = std::io::stdout();
    let mut some = [0u8; 16 * 1024];
    while let Ok(n @ 1..) = from.read(&mut some) {
        out.write_all(&some[..n]).and_then(|()| out.flush()).ok()?;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn only_lets_in_agents_that_were_given_the_word() {
        let bridge = Bridge::default();
        let (tell, told) = mpsc::channel();
        let port = bridge.listen(move |h| drop(tell.send((h.call, h.run, h.line)))).unwrap();
        bridge.0.lock().unwrap().runs.insert("right".into(), "r1".into());
        let dial = |word: &str| {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            s.write_all(format!("{word}\n{{\"id\":1}}\n").as_bytes()).unwrap();
            s
        };
        let mut wrong = dial("wrong");
        assert!(!matches!(wrong.read(&mut [0; 8]), Ok(1..)));
        let mut right = dial("right");
        let (call, run, line) = told.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((run.as_str(), line.as_str()), ("r1", "{\"id\":1}"));
        bridge.0.lock().unwrap().calls[&call].1.try_clone().unwrap().write_all(b"yes").unwrap();
        let mut said = [0; 3];
        right.read_exact(&mut said).unwrap();
        assert_eq!(&said, b"yes");
        // Being quiet for a while is fine.
        thread::sleep(HELLO * 3);
        right.write_all(b"{}\n").unwrap();
        assert_eq!(told.recv_timeout(Duration::from_secs(5)).unwrap().2, "{}");
        // Once its run is over it's cut off, and the word is worth nothing.
        bridge.close("r1");
        assert!(!matches!(right.read(&mut [0; 8]), Ok(1..)));
        assert!(!matches!(dial("right").read(&mut [0; 8]), Ok(1..)) && told.try_recv().is_err());
    }
}
