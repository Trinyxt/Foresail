//! Stands between an agent and one of the person's tools (MCP), for agents that would otherwise read everything
//! about every tool before each step. They get the names and fields, and the rest once they ask for it.

use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

const FLAG: &str = "--short-tools";
const WEB: &str = "--web";
const HELP: &str = "tool_help";
/// Below this many characters it isn't worth an extra step to look something up.
const WORTH: usize = 4000;
const SENTENCE: usize = 140;

enum Asked {
    List,
    Use(String),
}

#[derive(Default)]
struct Middle {
    /// Everything there is to know about each tool.
    full: HashMap<String, Value>,
    asked: HashMap<String, Asked>,
    explained: HashSet<String>,
    short: bool,
}

/// The first sentence, or as much of it as fits.
fn sentence(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or_default();
    let line = line.split_inclusive(". ").next().unwrap_or_default().trim();
    match line.char_indices().nth(SENTENCE) {
        Some((at, _)) => format!("{}...", line[..at].trim_end()),
        None => line.into(),
    }
}

/// A field without what's said about it. The second part is whether there's more to know than this.
fn field(it: &Value, schema: &Value) -> (Value, bool) {
    // Some keep what a field is like somewhere else in there.
    let it = it.get("$ref").and_then(Value::as_str).and_then(|r| schema.pointer(r.strip_prefix('#')?)).unwrap_or(it);
    let mut out = Map::new();
    if let Some(kind) = it.get("type") {
        out.insert("type".into(), kind.clone());
    }
    if let Some(all) = it.get("enum").filter(|e| e.to_string().len() < 200) {
        out.insert("enum".into(), all.clone());
    }
    let mut more = out.is_empty() || it.get("properties").is_some() || (it.get("enum").is_some() && !out.contains_key("enum"));
    if let Some(items) = it.get("items") {
        let (inside, deep) = field(items, schema);
        out.insert("items".into(), inside);
        more |= deep;
    }
    (Value::Object(out), more)
}

fn shorten(tool: &Value) -> Value {
    let none = json!({});
    let schema = tool.get("inputSchema").unwrap_or(&none);
    let mut more = false;
    let fields: Map<String, Value> = schema.get("properties").and_then(Value::as_object).into_iter().flatten().map(|(name, it)| {
        let (it, deep) = field(it, schema);
        more |= deep;
        (name.clone(), it)
    }).collect();
    let mut takes = json!({ "type": "object", "properties": fields });
    if let Some(needs) = schema.get("required") {
        takes["required"] = needs.clone();
    }
    let hint = sentence(tool.get("description").and_then(Value::as_str).unwrap_or_default());
    let mut out = json!({ "name": tool["name"], "description": if more { format!("{hint} Read {HELP} for this one first.").trim().to_string() } else { hint }, "inputSchema": takes });
    if let Some(notes) = tool.get("annotations") {
        out["annotations"] = notes.clone();
    }
    out
}

fn help() -> Value {
    json!({
        "name": HELP,
        "description": "The tools here are only described briefly, to save tokens. This gives the full instructions for the ones you name. Read them before you use a tool for the first time, unless its name and fields already make clear how it works.",
        "inputSchema": { "type": "object", "properties": { "names": { "type": "array", "items": { "type": "string" } } }, "required": ["names"] },
        "annotations": { "readOnlyHint": true, "destructiveHint": false, "openWorldHint": false },
    })
}

impl Middle {
    fn explain(&mut self, name: &str) -> Option<String> {
        let tool = self.full.get(name)?;
        let text = format!("{name}\n{}\nWhat it takes: {}", tool.get("description").and_then(Value::as_str).unwrap_or_default(), tool.get("inputSchema").unwrap_or(&Value::Null));
        self.explained.insert(name.into());
        Some(text)
    }

    /// Something the agent says. An answer means the tool doesn't need to hear it.
    fn from_agent(&mut self, line: &str) -> Option<String> {
        let m: Value = serde_json::from_str(line).ok()?;
        let id = m.get("id")?;
        match m.get("method")?.as_str()? {
            "tools/list" => drop(self.asked.insert(id.to_string(), Asked::List)),
            "tools/call" => {
                let name = m.pointer("/params/name")?.as_str()?;
                if name != HELP || !self.short || self.full.contains_key(HELP) {
                    self.asked.insert(id.to_string(), Asked::Use(name.into()));
                    return None;
                }
                let names: Vec<String> = match m.pointer("/params/arguments/names") {
                    Some(Value::Array(all)) => all.iter().filter_map(|n| Some(n.as_str()?.into())).collect(),
                    Some(Value::String(one)) => vec![one.clone()],
                    _ => vec![],
                };
                let said: Vec<String> = names.iter().map(|n| self.explain(n).unwrap_or_else(|| format!("There's no tool called {n}."))).collect();
                let text = if said.is_empty() { "Say which tools in \"names\".".into() } else { said.join("\n\n") };
                return Some(json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": text }], "isError": said.is_empty() } }).to_string());
            }
            _ => {}
        }
        None
    }

    /// Something the tool says, the way the agent gets to hear it.
    fn from_tool(&mut self, line: String) -> String {
        if self.asked.is_empty() {
            return line;
        }
        let Ok(mut m) = serde_json::from_str::<Value>(&line) else { return line };
        if m.get("method").is_some() {
            return line;
        }
        match m.get("id").and_then(|id| self.asked.remove(&id.to_string())) {
            Some(Asked::List) => {
                let more = m.pointer("/result/nextCursor").is_some_and(|c| !c.is_null());
                let Some(tools) = m.pointer_mut("/result/tools").and_then(Value::as_array_mut) else { return line };
                let short: Vec<Value> = tools.iter().map(shorten).collect();
                let size = |all: &[Value]| all.iter().map(|t| t.to_string().len()).sum::<usize>();
                // When it comes in parts, the first one decides nothing yet.
                if !more && !self.short && size(tools) < size(&short) + WORTH {
                    return line;
                }
                self.short = true;
                for tool in tools.iter() {
                    if let Some(name) = tool["name"].as_str() {
                        self.full.insert(name.into(), tool.clone());
                    }
                }
                *tools = short;
                if !more && !self.full.contains_key(HELP) {
                    tools.push(help());
                }
                m.to_string()
            }
            // It may have gone wrong because the agent didn't know enough.
            Some(Asked::Use(name)) if self.short && !self.explained.contains(&name) && (m.get("error").is_some() || m.pointer("/result/isError") == Some(&Value::Bool(true))) => {
                let Some(text) = self.explain(&name) else { return line };
                if let Some(all) = m.pointer_mut("/result/content").and_then(Value::as_array_mut) {
                    all.push(json!({ "type": "text", "text": format!("In case that helps, these are its full instructions:\n\n{text}") }));
                } else if let Some(Value::String(said)) = m.pointer_mut("/error/message") {
                    said.push_str(&format!("\n\nIn case that helps, these are its full instructions:\n\n{text}"));
                }
                m.to_string()
            }
            _ => line,
        }
    }
}

/// Everything goes out as whole lines, whoever says it.
fn say(line: &str) -> Option<()> {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{line}").and_then(|()| out.flush()).ok()
}

/// Gives back how to end, or nothing if the app was started for something else.
pub fn serve() -> Option<i32> {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some(FLAG) {
        return None;
    }
    let command = args.next().unwrap_or_default();
    let rest: Vec<String> = args.collect();
    let done = if command == WEB { web(rest) } else { program(&command, &rest) };
    Some(done.unwrap_or_else(|e| {
        eprintln!("{e}");
        1
    }))
}

fn program(command: &str, args: &[String]) -> Result<i32, String> {
    let mut child = program_command(command, args).spawn().map_err(|e| format!("Couldn't start {command}: {e}"))?;
    let (mut to, from) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
    let middle = Arc::new(Mutex::new(Middle::default()));
    let mine = middle.clone();
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            let answer = mine.lock().unwrap().from_agent(&line);
            let sent = match answer {
                Some(answer) => say(&answer),
                None => writeln!(to, "{line}").and_then(|()| to.flush()).ok(),
            };
            if sent.is_none() {
                break;
            }
        }
        // The agent is done with it. Most tools stop by themselves then.
        drop(to);
        thread::sleep(Duration::from_secs(3));
        std::process::exit(0);
    });
    let mut from = BufReader::new(from);
    let mut line = vec![];
    while from.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
        let text = String::from_utf8_lossy(&line).trim().to_string();
        line.clear();
        if text.is_empty() {
            continue;
        }
        let text = middle.lock().unwrap().from_tool(text);
        if say(&text).is_none() {
            let _ = child.kill();
            break;
        }
    }
    Ok(child.wait().ok().and_then(|s| s.code()).unwrap_or(1))
}

fn program_command(command: &str, args: &[String]) -> Command {
    let mut cmd = crate::agents::quiet(command);
    cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::piped());
    cmd
}

struct Site {
    url: String,
    headers: Vec<(String, String)>,
    agent: ureq::Agent,
    /// What it wants to be told each time, once it has said so.
    session: Mutex<Option<String>>,
    version: Mutex<Option<String>>,
}

/// The same for a service on the web. Its keys are in the environment: `rest` only says which header goes with which name.
fn web(mut rest: Vec<String>) -> Result<i32, String> {
    if rest.is_empty() {
        return Err("There's no address.".into());
    }
    let url = rest.remove(0);
    let headers = rest.iter().filter_map(|r| r.split_once('=')).map(|(name, from)| Ok((name.to_string(), std::env::var(from).map_err(|_| format!("The key for {name} is missing."))?))).collect::<Result<_, String>>()?;
    let agent = ureq::Agent::config_builder().timeout_connect(Some(Duration::from_secs(20))).http_status_as_error(false).build().into();
    let site = Arc::new(Site { url, headers, agent, session: Mutex::default(), version: Mutex::default() });
    let middle = Arc::new(Mutex::new(Middle::default()));
    let mut busy = vec![];
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        if let Some(answer) = middle.lock().unwrap().from_agent(&line) {
            say(&answer);
            continue;
        }
        let m: Value = serde_json::from_str(&line).unwrap_or_default();
        let (site, middle) = (site.clone(), middle.clone());
        let waits = m.get("id").is_none() || m["method"] == "initialize";
        let job = move || site.send(&line, &m, |text| {
            say(&middle.lock().unwrap().from_tool(text));
        });
        // Tools can take a while, and the agent may want several at once.
        if waits { job() } else { busy.push(thread::spawn(job)) }
        busy.retain(|j| !j.is_finished());
    }
    if let Some(session) = site.session.lock().unwrap().as_ref() {
        let mut bye = site.agent.delete(&site.url).config().timeout_global(Some(Duration::from_secs(3))).build().header("Mcp-Session-Id", session);
        for (name, value) in &site.headers {
            bye = bye.header(name, value);
        }
        let _ = bye.call();
    }
    Ok(0)
}

impl Site {
    fn send(&self, line: &str, m: &Value, hear: impl Fn(String)) {
        let mut answered = false;
        let failed = self.ask(line, |text| {
            let said: Value = serde_json::from_str(&text).unwrap_or_default();
            answered |= said.get("method").is_none() && said.get("id") == m.get("id");
            if m["method"] == "initialize" {
                *self.version.lock().unwrap() = said.pointer("/result/protocolVersion").and_then(Value::as_str).map(Into::into);
            }
            hear(text);
        }).err();
        // Left without an answer, the agent would wait for good.
        if let (false, Some(id)) = (answered, m.get("id")) {
            hear(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": failed.unwrap_or_else(|| "It didn't answer.".into()) } }).to_string());
        }
    }

    fn ask(&self, line: &str, mut hear: impl FnMut(String)) -> Result<(), String> {
        let mut ask = self.agent.post(&self.url).header("Content-Type", "application/json").header("Accept", "application/json, text/event-stream");
        for (name, value) in &self.headers {
            ask = ask.header(name, value);
        }
        if let Some(session) = self.session.lock().unwrap().as_ref() {
            ask = ask.header("Mcp-Session-Id", session);
        }
        if let Some(version) = self.version.lock().unwrap().as_ref() {
            ask = ask.header("MCP-Protocol-Version", version);
        }
        let mut answer = ask.send(line).map_err(|e| format!("It couldn't be reached: {e}"))?;
        let header = |name: &str| answer.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
        if let Some(session) = header("mcp-session-id") {
            *self.session.lock().unwrap() = Some(session);
        }
        let stream = header("content-type").is_some_and(|t| t.starts_with("text/event-stream"));
        let status = answer.status();
        if !status.is_success() {
            return Err(format!("It answered with {status}."));
        }
        let mut body = BufReader::new(answer.body_mut().as_reader());
        if !stream {
            let mut text = String::new();
            body.read_to_string(&mut text).map_err(|e| e.to_string())?;
            // On one line, since that's how it's passed on.
            if let Ok(m) = serde_json::from_str::<Value>(&text) {
                match m {
                    Value::Array(all) => all.iter().for_each(|m| hear(m.to_string())),
                    m => hear(m.to_string()),
                }
            }
            return Ok(());
        }
        let mut data = String::new();
        for line in body.lines() {
            let line = line.map_err(|e| e.to_string())?;
            if let Some(more) = line.strip_prefix("data:") {
                data.push_str(more.strip_prefix(' ').unwrap_or(more));
                data.push('\n');
            } else if line.is_empty() && !data.is_empty() {
                if let Ok(m) = serde_json::from_str::<Value>(&std::mem::take(&mut data)) {
                    hear(m.to_string());
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(count: usize) -> String {
        let tools: Vec<Value> = (0..count).map(|n| json!({
            "name": format!("lamp_{n}"),
            "description": format!("Turns lamp {n} on. {}", "It says a lot more about that. ".repeat(20)),
            "annotations": { "readOnlyHint": false },
            "inputSchema": { "type": "object", "required": ["which"], "$defs": { "Colour": { "type": "string", "enum": ["red", "green"], "description": "long" } }, "properties": {
                "which": { "type": "string", "description": "Which lamp it is" },
                "colour": { "$ref": "#/$defs/Colour" },
                "steps": { "type": "array", "items": { "type": "object", "properties": { "at": { "type": "number" } } } },
            } },
        })).collect();
        json!({ "jsonrpc": "2.0", "id": 1, "result": { "tools": tools } }).to_string()
    }
    const ASK: &str = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
    fn parse(line: &str) -> Value {
        serde_json::from_str(line).unwrap()
    }

    #[test]
    fn agents_get_the_short_version_and_can_ask_for_the_rest() {
        let mut middle = Middle::default();
        assert!(middle.from_agent(ASK).is_none());
        let full = list(12);
        let short = middle.from_tool(full.clone());
        assert!(short.len() * 2 < full.len(), "{} of {}", short.len(), full.len());
        let tools = parse(&short)["result"]["tools"].clone();
        assert_eq!(tools.as_array().unwrap().len(), 13);
        assert_eq!(tools[0], json!({
            "name": "lamp_0",
            "description": "Turns lamp 0 on. Read tool_help for this one first.",
            "annotations": { "readOnlyHint": false },
            "inputSchema": { "type": "object", "required": ["which"], "properties": { "which": { "type": "string" }, "colour": { "type": "string", "enum": ["red", "green"] }, "steps": { "type": "array", "items": { "type": "object" } } } },
        }));
        let said = middle.from_agent(r#"{"jsonrpc":"2.0","id":"a","method":"tools/call","params":{"name":"tool_help","arguments":{"names":["lamp_3","nope"]}}}"#).unwrap();
        let text = parse(&said)["result"]["content"][0]["text"].as_str().unwrap().to_string();
        assert!(text.contains("It says a lot more") && text.contains("Which lamp it is") && text.contains("There's no tool called nope."));
    }

    #[test]
    fn a_tool_that_went_wrong_comes_with_its_instructions_once() {
        let mut middle = Middle::default();
        middle.from_agent(ASK);
        middle.from_tool(list(12));
        let mut fail = |id: u32| {
            assert!(middle.from_agent(&json!({ "id": id, "method": "tools/call", "params": { "name": "lamp_1" } }).to_string()).is_none());
            middle.from_tool(json!({ "id": id, "result": { "isError": true, "content": [{ "type": "text", "text": "No" }] } }).to_string())
        };
        assert!(fail(2).contains("Which lamp it is"));
        assert!(!fail(3).contains("Which lamp it is"));
    }

    #[test]
    fn small_tools_and_everything_else_pass_through_untouched() {
        let mut middle = Middle::default();
        middle.from_agent(ASK);
        assert_eq!(middle.from_tool(list(2)), list(2));
        // Then there's no help to be had either: that name would be the tool's own.
        assert!(middle.from_agent(r#"{"id":4,"method":"tools/call","params":{"name":"tool_help"}}"#).is_none());
        for line in ["not json", r#"{"id":4,"method":"roots/list"}"#, r#"{"id":4,"result":{"b":1,"a":2}}"#] {
            assert_eq!(middle.from_tool(line.into()), line);
        }
    }

    #[test]
    fn first_sentences_are_cut_between_letters() {
        assert_eq!(sentence("  Reads a.txt files. More.\nEven more"), "Reads a.txt files.");
        assert_eq!(sentence(&"é".repeat(200)).chars().count(), SENTENCE + 3);
    }
}
