//! Stands between an agent and a server someone added with their own key, on this PC only. Everything goes along
//! as it is, except for tool calls the model got slightly wrong. See `mend`.

use crate::mend::{needs, Tools};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use ureq::http::{HeaderMap, Method, Request};

const HEAD: u64 = 128 * 1024;
const BODY: u64 = 256 * 1024 * 1024;

#[derive(Clone)]
struct Way {
    run: String,
    server: String,
    /// Whether to look things up for models whose service can't.
    search: bool,
}

#[derive(Default)]
struct Open {
    port: Option<u16>,
    /// The word each run was given, with the run and the only server it leads to.
    ways: HashMap<String, Way>,
    /// How often in a row each run got no proper answer.
    failed: HashMap<String, u32>,
    /// The same for replies with nothing in them.
    empty: HashMap<String, u32>,
    tell: Option<Tell>,
}

type Tell = Arc<dyn Fn(Answered) + Send + Sync>;

/// How a server is doing for one run. No tries means that it answers again.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct Answered {
    run: String,
    tries: u32,
    /// 0 when it couldn't be reached, 200 when it broke off halfway, and 204 when there was nothing in its reply.
    status: u16,
    said: Option<String>,
}

fn failed(all: &Mutex<Open>, run: &str, status: u16, said: Option<String>) {
    let Ok(mut open) = all.lock() else { return };
    let tries = open.failed.entry(run.into()).or_default();
    *tries += 1;
    let tries = *tries;
    let tell = open.tell.clone();
    drop(open);
    if let Some(tell) = tell {
        tell(Answered { run: run.into(), tries, status, said });
    }
}

/// It has begun to answer. It only counts as working once all of it came.
fn answers(all: &Mutex<Open>, run: &str) {
    let Ok(open) = all.lock() else { return };
    let tell = open.tell.clone().filter(|_| open.failed.contains_key(run));
    drop(open);
    if let Some(tell) = tell {
        tell(Answered { run: run.into(), tries: 0, status: 200, said: None });
    }
}

/// The server's own words in an answer that says what's wrong.
fn own_words(body: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(body).ok()?;
    let said = [&v["error"]["message"], &v["error"], &v["message"], &v["detail"]].into_iter().find_map(|w| w.as_str())?;
    let said: String = said.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(200).collect();
    Some(said).filter(|s| !s.is_empty())
}

/// So often it's asked again after a reply with nothing in it. An agent takes that for a finished turn.
const EMPTY: u32 = 2;

/// Reads the start of a reply, up to where something is said in it. Gives that back, and whether there was nothing.
fn start(answer: &mut impl BufRead) -> std::io::Result<(Vec<u8>, bool)> {
    let mut start = vec![];
    loop {
        let from = start.len();
        if answer.read_until(b'\n', &mut start)? == 0 {
            return Ok((start, true));
        }
        let line = String::from_utf8_lossy(start.get(from..).unwrap_or_default()).into_owned();
        let Some(v) = line.strip_prefix("data:").and_then(|d| serde_json::from_str::<Value>(d).ok()) else {
            if start.len() > 256 * 1024 { return Ok((start, false)) } else { continue }
        };
        match v["type"].as_str().unwrap_or_default() {
            "message_start" | "ping" | "content_block_stop" | "message_delta" => {}
            "content_block_start" if v["content_block"]["type"] == "text" && v["content_block"]["text"].as_str().unwrap_or_default().is_empty() => {}
            "content_block_delta" if v["delta"]["text"] == "" => {}
            "message_stop" => return Ok((start, true)),
            _ => return Ok((start, false)),
        }
    }
}

/// Remembers whether it was the server that broke off, and not the agent that hung up.
struct Watched<R>(R, Arc<AtomicBool>);
impl<R: Read> Read for Watched<R> {
    fn read(&mut self, to: &mut [u8]) -> std::io::Result<usize> {
        self.0.read(to).inspect_err(|e| if e.kind() != std::io::ErrorKind::Interrupted { self.1.store(true, Ordering::Relaxed) })
    }
}

#[derive(Default, Clone)]
pub struct Relay(Arc<Mutex<Open>>);

impl Relay {
    /// What to do when a server fails, or works again.
    pub fn on_answer(&self, tell: impl Fn(Answered) + Send + Sync + 'static) {
        if let Ok(mut open) = self.0.lock() {
            open.tell = Some(Arc::new(tell));
        }
    }

    /// An address on this PC that leads to the server, for as long as the run lasts.
    pub fn open(&self, run: &str, server: &str, search: bool) -> Result<String, String> {
        let mut word = [0u8; 24];
        getrandom::fill(&mut word).map_err(|e| e.to_string())?;
        let word: String = word.iter().map(|b| format!("{b:02x}")).collect();
        let mut open = self.0.lock().map_err(|e| e.to_string())?;
        let port = match open.port {
            Some(port) => port,
            None => *open.port.insert(self.listen()?),
        };
        open.ways.insert(word.clone(), Way { run: run.into(), server: server.trim_end_matches('/').into(), search });
        Ok(format!("http://127.0.0.1:{port}/{word}"))
    }

    pub fn close(&self, run: &str) {
        if let Ok(mut open) = self.0.lock() {
            open.ways.retain(|_, w| w.run != run);
            open.failed.remove(run);
            open.empty.remove(run);
        }
    }

    fn listen(&self) -> Result<u16, String> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let all = self.0.clone();
        thread::spawn(move || {
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .timeout_connect(Some(Duration::from_secs(30)))
                .http_status_as_error(false)
                // A redirect could carry the key somewhere else.
                .max_redirects(0)
                .max_redirects_will_error(false)
                .build()
                .into();
            for stream in listener.incoming().flatten() {
                let (all, agent) = (all.clone(), agent.clone());
                thread::spawn(move || drop(pass(&all, &agent, stream)));
            }
        });
        Ok(port)
    }
}

/// Only about this one connection, or about how what follows is packed.
fn stays(name: &str) -> bool {
    ["host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "content-length", "expect", "te", "trailer", "upgrade", "accept-encoding"].contains(&name)
}

fn refuse(to: &mut TcpStream, status: &str, message: &str) -> std::io::Result<()> {
    let body = json!({ "type": "error", "error": { "type": "api_error", "message": message } }).to_string();
    write!(to, "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len())
}

fn bad(why: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, why.to_string())
}

fn pass(all: &Mutex<Open>, agent: &ureq::Agent, mut to: TcpStream) -> std::io::Result<()> {
    to.set_nodelay(true)?;
    to.set_read_timeout(Some(Duration::from_secs(60)))?;
    let mut from = BufReader::new(to.try_clone()?);
    let mut head = from.by_ref().take(HEAD);
    let mut line = String::new();
    head.read_line(&mut line)?;
    let mut words = line.split_whitespace();
    let (Some(method), Some(path)) = (words.next(), words.next()) else { return Err(bad("not a request")) };
    let method = Method::from_bytes(method.as_bytes()).map_err(|_| bad("method"))?;
    let (word, rest) = path.trim_start_matches('/').split_at(path.trim_start_matches('/').find(['/', '?']).unwrap_or(path.trim_start_matches('/').len()));
    let server = all.lock().map_err(|_| bad("lock"))?.ways.get(word).cloned();
    let Some(Way { run, server, search }) = server else { return refuse(&mut to, "404 Not Found", "Nothing here.") };

    let mut request = Request::builder().method(method.clone()).uri(format!("{server}{rest}")).header("accept-encoding", "identity");
    let (mut length, mut pieces) = (0u64, false);
    loop {
        let mut line = String::new();
        if head.read_line(&mut line)? == 0 {
            return Err(bad("cut off"));
        }
        let Some((name, value)) = line.trim_end().split_once(':') else {
            if line.trim().is_empty() { break } else { return Err(bad("header")) }
        };
        let (name, value) = (name.trim().to_ascii_lowercase(), value.trim());
        match name.as_str() {
            "content-length" => length = value.parse().map_err(|_| bad("length"))?,
            "transfer-encoding" => pieces = value.to_ascii_lowercase().contains("chunked"),
            "expect" => to.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?,
            _ => {}
        }
        if !stays(&name) {
            request = request.header(name, value);
        }
    }
    let mut body = vec![];
    if pieces {
        loop {
            let mut size = String::new();
            from.by_ref().take(1024).read_line(&mut size)?;
            let size = u64::from_str_radix(size.split(';').next().unwrap_or_default().trim(), 16).map_err(|_| bad("piece"))?;
            if body.len() as u64 + size > BODY {
                return refuse(&mut to, "413 Payload Too Large", "That's too much to send at once.");
            }
            let before = body.len() as u64;
            from.by_ref().take(size).read_to_end(&mut body)?;
            if body.len() as u64 != before + size {
                return Err(bad("cut off"));
            }
            from.by_ref().take(1024).read_line(&mut String::new())?;
            if size == 0 {
                break;
            }
        }
    } else if length > BODY {
        return refuse(&mut to, "413 Payload Too Large", "That's too much to send at once.");
    } else {
        from.by_ref().take(length).read_to_end(&mut body)?;
        if body.len() as u64 != length {
            return Err(bad("cut off"));
        }
    }

    // Anything else it asks for on the side doesn't hold it up.
    let matters = method == Method::POST && ["/messages", "/responses", "/chat/completions"].iter().any(|e| rest.split('?').next().unwrap_or_default().ends_with(e));
    let mut tools = None;
    if let Some(mut asked) = Some(&body).filter(|b| !b.is_empty()).and_then(|b| serde_json::from_slice::<Value>(b).ok()) {
        if let Some(ask) = crate::search::asked(&asked).filter(|_| search && matters) {
            // Without an answer the service gets to try after all.
            if let Some(found) = crate::search::find(&ask) {
                let reply = crate::search::reply(&asked, &ask, &found);
                let (kind, body) = if asked["stream"] == true { ("text/event-stream", crate::search::events(&reply)) } else { ("application/json", reply.to_string()) };
                return write!(to, "HTTP/1.1 200 OK\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
            }
        }
        if asked["model"].as_str().is_some_and(needs) {
            let mut read = Tools::default();
            if read.read(&mut asked) {
                body = asked.to_string().into_bytes();
            }
            tools = Some(read);
        }
    }

    let sent = if body.is_empty() && !matches!(method, Method::POST | Method::PUT | Method::PATCH) {
        request.body(()).map_err(|_| bad("request")).map(|r| agent.run(r))?
    } else {
        request.body(body).map_err(|_| bad("request")).map(|r| agent.run(r))?
    };
    let answer = match sent {
        Ok(answer) => answer,
        Err(_) => {
            if matters {
                failed(all, &run, 0, None);
            }
            return refuse(&mut to, "502 Bad Gateway", &format!("Couldn't reach {server}. Check your connection."));
        }
    };
    let (parts, answer) = answer.into_parts();
    let tools = tools.filter(|_| parts.status.is_success());
    let status = parts.status.as_u16();
    if !matters {
        return send(&mut to, status, &parts.headers, answer.into_reader(), tools, method == Method::HEAD);
    }
    if !parts.status.is_success() {
        let mut start = vec![];
        let mut answer = answer.into_reader();
        let whole = answer.by_ref().take(64 * 1024).read_to_end(&mut start);
        failed(all, &run, status, own_words(&start));
        whole?;
        return send(&mut to, status, &parts.headers, std::io::Cursor::new(start).chain(answer), None, false);
    }
    let broke = Arc::new(AtomicBool::new(false));
    let mut answer = BufReader::new(Watched(answer.into_reader(), broke.clone()));
    let says = |name: &str, what: &str| parts.headers.get(name).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains(what));
    let mut held = vec![];
    if says("content-type", "event-stream") && !parts.headers.contains_key("content-encoding") && rest.split('?').next().unwrap_or_default().ends_with("/messages") {
        let (began, nothing) = match start(&mut answer) {
            Ok(read) => read,
            Err(e) => {
                failed(all, &run, 200, None);
                return Err(e);
            }
        };
        let again = all.lock().is_ok_and(|mut open| {
            let times = open.empty.entry(run.clone()).or_default();
            *times = if nothing && *times < EMPTY { *times + 1 } else { 0 };
            *times > 0
        });
        if again {
            failed(all, &run, 204, None);
            return refuse(&mut to, "529 Empty", "The service sent an empty reply.");
        }
        held = began;
    }
    answers(all, &run);
    let sent = send(&mut to, status, &parts.headers, std::io::Cursor::new(held).chain(answer), tools, false);
    if broke.load(Ordering::Relaxed) {
        failed(all, &run, 200, None);
    } else if let (Ok(()), Ok(mut open)) = (&sent, all.lock()) {
        open.failed.remove(&run);
    }
    sent
}

fn send(to: &mut TcpStream, status: u16, headers: &HeaderMap, mut answer: impl Read, tools: Option<Tools>, bare: bool) -> std::io::Result<()> {
    let mut head = format!("HTTP/1.1 {status} \r\n").into_bytes();
    // gzip has been undone by now.
    let packed = headers.get("content-encoding").is_some_and(|e| e != "gzip" && e != "identity");
    for (name, value) in headers {
        if !stays(name.as_str()) && name != "location" && (packed || name != "content-encoding") {
            head.extend(name.as_str().bytes().chain(*b": ").chain(value.as_bytes().iter().copied()).chain(*b"\r\n"));
        }
    }
    let empty = bare || status == 204 || status == 304;
    head.extend(if empty { &b"connection: close\r\n\r\n"[..] } else { b"connection: close\r\ntransfer-encoding: chunked\r\n\r\n" });
    to.write_all(&head)?;
    if empty {
        return Ok(());
    }
    let kind = headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default();
    match tools.filter(|_| !packed) {
        Some(mut tools) if kind.contains("event-stream") => {
            let mut lines = BufReader::new(answer);
            let mut event = vec![];
            loop {
                let from = event.len();
                let ended = lines.read_until(b'\n', &mut event)? == 0;
                let blank = event.get(from..).is_some_and(|l| l == b"\n" || l == b"\r\n");
                if (blank || ended) && !event.is_empty() {
                    match tools.event(&String::from_utf8_lossy(&event)) {
                        Some(right) => piece(to, right.as_bytes())?,
                        None => piece(to, &event)?,
                    }
                    event.clear();
                }
                if ended {
                    break;
                }
            }
        }
        Some(tools) if kind.contains("json") => {
            let mut all = vec![];
            answer.read_to_end(&mut all)?;
            if let Ok(mut v) = serde_json::from_slice::<Value>(&all) {
                if tools.whole(&mut v) {
                    all = v.to_string().into_bytes();
                }
            }
            piece(to, &all)?;
        }
        _ => {
            let mut some = [0u8; 16 * 1024];
            loop {
                let n = answer.read(&mut some)?;
                if n == 0 {
                    break;
                }
                piece(to, some.get(..n).unwrap_or_default())?;
            }
        }
    }
    // Only when all of it came, so an answer that was cut off still counts as one.
    to.write_all(b"0\r\n\r\n")
}

fn piece(to: &mut TcpStream, bytes: &[u8]) -> std::io::Result<()> {
    if bytes.is_empty() {
        return Ok(());
    }
    let mut out = format!("{:x}\r\n", bytes.len()).into_bytes();
    out.extend_from_slice(bytes);
    out.extend_from_slice(b"\r\n");
    to.write_all(&out)
}

/// Keeps a proxy that's set on this PC from being asked for the way in here.
pub fn no_proxy() -> String {
    let usual = std::env::var("NO_PROXY").or_else(|_| std::env::var("no_proxy")).unwrap_or_default();
    if usual.trim().is_empty() { "127.0.0.1".into() } else { format!("{usual},127.0.0.1") }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A server that gives one answer to each request, and keeps what it was asked.
    fn server(answers: Vec<String>) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let at = format!("http://{}/api", listener.local_addr().unwrap());
        let heard = thread::spawn(move || {
            answers
                .into_iter()
                .map(|answer| {
                    let (mut s, _) = listener.accept().unwrap();
                    let mut from = BufReader::new(s.try_clone().unwrap());
                    let mut asked = String::new();
                    while !asked.ends_with("\r\n\r\n") {
                        from.read_line(&mut asked).unwrap();
                    }
                    let length = asked.to_ascii_lowercase().split("content-length: ").nth(1).and_then(|l| l.lines().next().unwrap().parse().ok()).unwrap_or(0);
                    from.take(length).read_to_string(&mut asked).unwrap();
                    s.write_all(answer.as_bytes()).unwrap();
                    asked
                })
                .collect()
        });
        (at, heard)
    }
    fn ask(at: &str, body: &str) -> (u16, String) {
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut r = agent.post(at).header("authorization", "Bearer made-up").header("content-type", "application/json").send(body).unwrap();
        (r.status().as_u16(), r.body_mut().read_to_string().unwrap_or("cut off".into()))
    }

    #[test]
    fn passes_everything_on_and_puts_calls_right() {
        let sse = "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"t\",\"name\":\"bash\",\"input\":{}}}\n\nevent: ping\ndata: {\"type\": \"ping\"}\n\n";
        let stream = |length: usize| format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {length}\r\nx-kept: yes\r\n\r\n{sse}");
        let limited = "HTTP/1.1 429 Too Many\r\nretry-after: 7\r\ncontent-length: 2\r\n\r\n{}".to_string();
        let (at, heard) = server(vec![stream(sse.len()), stream(sse.len()), stream(sse.len() + 50), limited]);
        let relay = Relay::default();
        let way = relay.open("r", &format!("{at}/"), true).unwrap();
        let body = |model: &str| json!({ "model": model, "tools": [{ "name": "Bash", "input_schema": { "type": "object", "properties": { "command": { "type": "string" } } } }] }).to_string();
        let url = format!("{way}/v1/messages?beta=true");

        let (status, said) = ask(&url, &body("ember"));
        assert_eq!(status, 200);
        assert!(said.contains("\"name\":\"Bash\"") && said.contains("data: {\"type\": \"ping\"}\n\n"), "{said}");
        assert_eq!(ask(&url, &body("claude-x")).1, sse, "Claude's own calls aren't touched");
        assert_eq!(ask(&url, &body("ember")).1, "cut off", "an answer that broke off doesn't look finished");
        assert_eq!(ask(&url, &body("ember")), (429, "{}".into()));

        let heard = heard.join().unwrap();
        assert!(heard[0].starts_with("POST /api/v1/messages?beta=true HTTP/1.1"), "{}", heard[0]);
        assert!(heard[0].contains("Bearer made-up") && heard[0].ends_with(&body("ember")));
        // Without the word there's nothing, and nothing is left once the run is over.
        assert_eq!(ask(&url.replace(way.rsplit('/').next().unwrap(), "guess"), "{}").0, 404);
        relay.close("r");
        assert_eq!(ask(&url, "{}").0, 404);
        assert_eq!(ask(&format!("{}/x", relay.open("s", "http://127.0.0.1:1", true).unwrap()), "{}").0, 502);
    }

    #[test]
    fn says_how_often_a_server_failed_and_why() {
        let no = |status: &str, body: &str| format!("HTTP/1.1 {status}\r\ncontent-length: {}\r\n\r\n{body}", body.len());
        let answers = [
            no("529 Busy", r#"{"error":{"message":"Too  busy"}}"#), no("502 Bad", "<html>"), "HTTP/1.1 200 OK\r\ncontent-length: 9\r\n\r\nhalf".into(),
            no("200 OK", "{}"), no("404 No", "{}"), no("400 No", r#"{"error":"Wrong"}"#),
        ];
        let (at, _heard) = server(answers.into());
        let relay = Relay::default();
        let said = Arc::new(Mutex::new(vec![]));
        let keep = said.clone();
        relay.on_answer(move |a| keep.lock().unwrap().push((a.tries, a.status, a.said)));
        let url = format!("{}/v1/messages?beta=true", relay.open("r", &at, true).unwrap());
        assert_eq!(ask(&url, "{}"), (529, r#"{"error":{"message":"Too  busy"}}"#.into()), "the agent still gets all of it");
        ask(&url, "{}");
        ask(&url, "{}");
        ask(&url, "{}");
        // Not something it waits for.
        ask(&url.replace("messages", "messages/count_tokens"), "{}");
        ask(&url, "{}");
        let away = format!("{}/responses", relay.open("s", "http://127.0.0.1:1", true).unwrap());
        ask(&away, "{}");
        thread::sleep(Duration::from_millis(50));
        let some = |s: &str| Some(s.to_string());
        assert_eq!(*said.lock().unwrap(), [(1, 529, some("Too busy")), (2, 502, None), (0, 200, None), (3, 200, None), (0, 200, None), (1, 400, some("Wrong")), (1, 0, None)]);
    }

    #[test]
    fn asks_again_when_there_is_nothing_in_a_reply() {
        let sse = |events: &[Value]| {
            let body: String = events.iter().map(|v| format!("event: {}\ndata: {v}\n\n", v["type"].as_str().unwrap())).collect();
            format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\n\r\n{body}", body.len())
        };
        let (first, last) = (json!({ "type": "message_start", "message": {} }), json!({ "type": "message_stop" }));
        let block = json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } });
        let word = json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Hi" } });
        let nothing = sse(&[first.clone(), block.clone(), last.clone()]);
        let hi = sse(&[first, block, word, last]);
        let (at, _heard) = server(vec![nothing.clone(), hi.clone(), nothing.clone(), nothing.clone(), nothing.clone()]);
        let relay = Relay::default();
        let said = Arc::new(Mutex::new(vec![]));
        let keep = said.clone();
        relay.on_answer(move |a| keep.lock().unwrap().push((a.tries, a.status)));
        let url = format!("{}/v1/messages", relay.open("r", &at, true).unwrap());
        let got: Vec<_> = (0..5).map(|_| ask(&url, "{}")).collect();
        assert_eq!(got.iter().map(|(s, _)| *s).collect::<Vec<_>>(), [529, 200, 529, 529, 200], "the agent gets it when it stays empty");
        assert_eq!(got[1].1, hi.split_once("\r\n\r\n").unwrap().1, "nothing is lost or changed");
        assert_eq!(said.lock().unwrap()[..2], [(1, 204), (0, 200)]);
    }

    /// For trying it with a real agent: FORESAIL_TRY is the server, and the way in is written to FORESAIL_TRY_OUT.
    #[test]
    #[ignore]
    fn stays_open_for_a_try() {
        let relay = Relay::default();
        relay.on_answer(|a| println!("{a:?}"));
        std::fs::write(std::env::var("FORESAIL_TRY_OUT").unwrap(), relay.open("r", &std::env::var("FORESAIL_TRY").unwrap(), true).unwrap()).unwrap();
        thread::sleep(Duration::from_secs(50));
    }
}
