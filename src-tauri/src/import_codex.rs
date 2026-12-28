//! Reads chats from Codex and the ChatGPT desktop app, which keep theirs in the same place: a file for each
//! chat, packed once it's older, and a database with their titles. Nothing here writes anything.

use crate::import::{cut, first_line, open_database, trim, Conversation, Entry, Places, Session, Spent, MAX_OUTPUT, MAX_TEXT};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
};

/// Every chat's file, by its id. The name ends in it: rollout-2026-12-25T20-01-46-<id>.jsonl, or .jsonl.zst.
fn files(home: &Path) -> HashMap<String, PathBuf> {
    fn look(dir: &Path, depth: usize, found: &mut HashMap<String, PathBuf>) {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                if depth > 0 {
                    look(&path, depth - 1, found);
                }
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let Some(stem) = name.strip_suffix(".jsonl").or(name.strip_suffix(".jsonl.zst")) else { continue };
            if let Some(id) = stem.len().checked_sub(36).and_then(|at| stem.get(at..)).filter(|_| name.starts_with("rollout-")) {
                // While one is being packed, both are there. The plain one is sure to be whole.
                if !found.contains_key(id) || name.ends_with(".jsonl") {
                    found.insert(id.to_string(), path);
                }
            }
        }
    }
    let mut found = HashMap::new();
    look(&home.join("sessions"), 3, &mut found);
    look(&home.join("archived_sessions"), 3, &mut found);
    found
}

fn open(path: &Path) -> Result<Box<dyn BufRead>, String> {
    let file = BufReader::with_capacity(1 << 20, fs::File::open(path).map_err(|e| e.to_string())?);
    if path.extension().is_some_and(|e| e == "zst") {
        let unpacked = ruzstd::decoding::StreamingDecoder::new(file).map_err(|_| "Its file can't be unpacked.")?;
        return Ok(Box::new(BufReader::with_capacity(1 << 20, unpacked)));
    }
    Ok(Box::new(file))
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// Long paths are sometimes written the way Windows does internally.
fn plain(path: &str) -> String {
    path.strip_prefix(r"\\?\").unwrap_or(path).to_string()
}

#[derive(Default)]
struct Known {
    title: String,
    archived: bool,
    at: u64,
    model: String,
    effort: String,
}

/// What the newest database says about each chat. Without one, the chats' own files have to do.
fn known(home: &Path) -> HashMap<String, Known> {
    let newest = fs::read_dir(home)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let version: u32 = e.file_name().to_str()?.strip_prefix("state_")?.strip_suffix(".sqlite")?.parse().ok()?;
            Some((version, e.path()))
        })
        .max();
    let read = |path: PathBuf| -> rusqlite::Result<HashMap<String, Known>> {
        let db = open_database(&path)?;
        // Its columns change between versions, so they're looked up by name and any can be missing.
        let mut query = db.prepare("SELECT * FROM threads")?;
        let mut rows = query.query([])?;
        let mut found = HashMap::new();
        while let Some(row) = rows.next()? {
            let words = |key: &str| row.get::<_, String>(key).unwrap_or_default();
            let named = words("name");
            let at = row.get::<_, i64>("updated_at_ms").or_else(|_| row.get::<_, i64>("updated_at").map(|s| s * 1000)).unwrap_or_default();
            found.insert(
                words("id"),
                Known {
                    title: if named.is_empty() { words("title") } else { named },
                    archived: row.get("archived").unwrap_or_default(),
                    at: at.max(0) as u64,
                    model: words("model"),
                    effort: words("reasoning_effort"),
                },
            );
        }
        Ok(found)
    };
    newest.and_then(|(_, path)| read(path).ok()).unwrap_or_default()
}

pub fn list(places: &Places) -> Vec<Session> {
    let mut known = known(&places.codex);
    files(&places.codex)
        .into_iter()
        .filter_map(|(id, path)| {
            let mut line = String::new();
            open(&path).ok()?.read_line(&mut line).ok()?;
            let first: Value = serde_json::from_str(&line).ok()?;
            let about = first.get("payload").filter(|_| text(&first, "type") == "session_meta")?;
            // Helpers have a source of another shape. Ones run by other apps, such as this one, say "exec".
            if !about.get("source").is_none_or(|s| s.as_str().is_some_and(|s| s != "exec")) || text(about, "thread_source") == "subagent" {
                return None;
            }
            let told = known.remove(&id).unwrap_or_default();
            let mut title = first_line(&asked(&told.title));
            if title.is_empty() {
                title = first_line(&opening(&path)?);
            }
            let cwd = plain(text(about, "cwd"));
            let here = Path::new(&cwd).is_dir();
            let changed = || fs::metadata(&path).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64);
            Some(Session {
                title: if title.is_empty() { "Untitled chat".into() } else { title },
                here,
                resumable: true,
                // Where the app puts chats that were started without a folder.
                loose: Path::new(&cwd).starts_with(&places.codex_loose),
                cwd,
                at: if told.at > 0 { told.at } else { changed().unwrap_or_default() },
                archived: told.archived || path.starts_with(places.codex.join("archived_sessions")),
                model: told.model,
                effort: told.effort,
                mode: String::new(),
                id,
            })
        })
        .collect()
}

/// The first thing that was asked, for a chat without a title. None when nothing was.
fn opening(path: &Path) -> Option<String> {
    let mut reading = Reading::default();
    for line in open(path).ok()?.split(b'\n').take(400).map_while(Result::ok) {
        reading.line(&line);
        if let Some(e) = reading.entries().iter().find(|e| e.kind == "user" && !e.text.is_empty()) {
            return Some(e.text.clone());
        }
    }
    None
}

pub fn read(places: &Places, id: &str) -> Result<Conversation, String> {
    let files = files(&places.codex);
    let mut reading = Reading::default();
    follow(&files, id, u64::MAX, 0, &mut reading)?;
    let spent = reading.spent;
    Ok(Conversation { entries: reading.into_entries(), last_reply: None, spent })
}

/// What a subagent has done so far.
#[derive(serde::Serialize, Default)]
pub struct Helper {
    name: String,
    state: &'static str,
    entries: Vec<Entry>,
}

/// Reads a subagent's own file. Nothing if it hasn't begun, or if the id is that of someone's chat.
pub fn helper(places: &Places, id: &str) -> Result<Option<Helper>, String> {
    let files = files(&places.codex);
    let Some(path) = files.get(id) else { return Ok(None) };
    let mut helper = Helper { state: "running", ..Default::default() };
    // Its file begins with a copy of the conversation it was started from.
    let mut own = false;
    for (n, line) in open(path)?.split(b'\n').map_while(Result::ok).enumerate() {
        // The last line can be half written.
        let Ok(line) = serde_json::from_slice::<Value>(&line) else { continue };
        let payload = &line["payload"];
        if n == 0 {
            let start = &payload["source"]["subagent"];
            if start.is_null() {
                return Ok(None);
            }
            helper.name = text(&start["thread_spawn"], "agent_path").rsplit('/').next().unwrap_or_default().replace('_', " ");
        }
        own |= text(payload, "thread_id") == id;
        if !own || text(&line, "type") != "event_msg" {
            continue;
        }
        match text(payload, "type") {
            "task_started" => helper.state = "running",
            "task_complete" => helper.state = "done",
            "turn_aborted" => helper.state = "stopped",
            "item_completed" => {
                let item = &payload["item"];
                if text(item, "type") == "SubAgentActivity" && text(item, "kind") == "started" {
                    let name = text(item, "agent_path").rsplit('/').next().unwrap_or_default().replace('_', " ");
                    helper.entries.push(Entry { kind: "helper", text: name, id: Some(text(item, "agent_thread_id").into()), ..Default::default() });
                } else {
                    helper.entries.extend(step(item).filter(|e| matches!(e.kind, "text" | "tool" | "thinking")));
                }
            }
            _ => {}
        }
    }
    Ok(Some(helper))
}

/// How much of a chat Codex has in front of it, and how much fits.
#[derive(serde::Serialize, PartialEq, Debug)]
pub struct Filled {
    size: u64,
    room: Option<u64>,
    /// Everything it has used since the chat began: read, of which read before, and written.
    total: Option<[u64; 3]>,
}

/// What the last request in a chat took. Codex only writes this in its own file.
pub fn filled(places: &Places, id: &str) -> Option<Filled> {
    let files = files(&places.codex);
    let mut last = None;
    for line in open(files.get(id)?).ok()?.split(b'\n').map_while(Result::ok) {
        if !line[..line.len().min(400)].windows(13).any(|w| w == b"\"token_count\"") {
            continue;
        }
        let Ok(line) = serde_json::from_slice::<Value>(&line) else { continue };
        let info = &line["payload"]["info"];
        if let Some(size) = info["last_token_usage"]["input_tokens"].as_u64() {
            let total = &info["total_token_usage"];
            let of = |key: &str| total[key].as_u64().unwrap_or(0);
            last = Some(Filled { size, room: info["model_context_window"].as_u64(), total: total.is_object().then(|| [of("input_tokens"), of("cached_input_tokens"), of("output_tokens")]) });
        }
    }
    last
}

/// A chat that was copied from another only has what came after, and says where the rest is.
fn follow(files: &HashMap<String, PathBuf>, id: &str, end: u64, depth: usize, reading: &mut Reading) -> Result<(), String> {
    let path = files.get(id).ok_or("Its conversation isn't on this computer any more.")?;
    let mut reader = open(path)?;
    let mut buffer = Vec::new();
    let mut first = true;
    loop {
        buffer.clear();
        if reader.read_until(b'\n', &mut buffer).map_err(|e| e.to_string())? == 0 {
            return Ok(());
        }
        if first {
            first = false;
            let start: Value = serde_json::from_slice(&buffer).unwrap_or_default();
            let base = &start["payload"]["history_base"];
            if let (Some(from), Some(until)) = (base["thread_id"].as_str(), base["end_ordinal_exclusive"].as_u64()) {
                // The chat is still worth having without its beginning.
                if depth < 20 && from != id && follow(files, from, until, depth + 1, reading).is_err() {
                    reading.items.push(Entry { kind: "text", text: "The beginning of this chat isn't on this computer any more.".into(), ..Default::default() });
                }
            }
        }
        if end != u64::MAX && ordinal(&buffer).is_some_and(|n| n >= end) {
            return Ok(());
        }
        reading.line(&buffer);
    }
}

/// The line's number, which comes right after its time. Reading the whole line for it would be slow.
fn ordinal(line: &[u8]) -> Option<u64> {
    let start = std::str::from_utf8(&line[..line.len().min(120)]).unwrap_or_default();
    let digits = start.split_once("\"ordinal\":")?.1;
    digits[..digits.find(|c: char| !c.is_ascii_digit())?].parse().ok()
}

/// The app puts what else it sends, such as a list of files, above the message itself.
fn asked(text: &str) -> String {
    let text = text.trim();
    let own = if text.starts_with("# ") { text.rfind("\n## My request").and_then(|at| text[at + 1..].split_once('\n')).map_or(text, |(_, rest)| rest) } else { text };
    let own = match own.strip_prefix("<send_user_message_question_reply") {
        Some(rest) => rest.split_once('>').map_or("", |(_, rest)| rest).trim_end_matches("</send_user_message_question_reply>"),
        None => own,
    };
    own.trim().to_string()
}

/// Newer versions save each finished step. Older ones only have what went to and from the model,
/// so both are read and the better one is used.
#[derive(Default)]
struct Reading {
    items: Vec<Entry>,
    raw: Vec<Entry>,
    stepped: bool,
    spent: Option<Spent>,
}

impl Reading {
    fn entries(&self) -> &[Entry] {
        if self.stepped { &self.items } else { &self.raw }
    }

    fn into_entries(self) -> Vec<Entry> {
        if self.stepped || self.raw.is_empty() { self.items } else { self.raw }
    }

    fn line(&mut self, line: &[u8]) {
        // Most of a file is records of other kinds, some of them very long.
        let start = &line[..line.len().min(400)];
        let has = |word: &[u8]| start.windows(word.len()).any(|w| w == word);
        if !has(b"event_msg") && !has(b"response_item") {
            return;
        }
        if has(b"\"type\":\"reasoning\"") && self.stepped {
            return;
        }
        // The last line can be half written if the chat is in use.
        let Ok(line) = serde_json::from_slice::<Value>(line) else { return };
        let Some(payload) = line.get("payload") else { return };
        match (text(&line, "type"), text(payload, "type")) {
            ("event_msg", "item_completed") => {
                let item = &payload["item"];
                self.stepped |= matches!(text(item, "type"), "UserMessage" | "AgentMessage");
                self.items.extend(step(item));
            }
            ("event_msg", "token_count") => {
                let total = &payload["info"]["total_token_usage"];
                if let (Some(all), Some(written)) = (total["input_tokens"].as_u64(), total["output_tokens"].as_u64()) {
                    let reused = total["cached_input_tokens"].as_u64().unwrap_or_default();
                    self.spent = Some(Spent { fresh: all.saturating_sub(reused), reused, written });
                }
            }
            // Going back in a chat leaves what was taken back in the file.
            ("event_msg", "thread_rolled_back") => {
                for _ in 0..payload["num_turns"].as_u64().unwrap_or_default() {
                    for list in [&mut self.items, &mut self.raw] {
                        list.truncate(list.iter().rposition(|e| e.kind == "user").unwrap_or(0));
                    }
                }
            }
            ("response_item", kind) if !self.stepped => self.sent(kind, payload),
            _ => {}
        }
    }

    fn sent(&mut self, kind: &str, p: &Value) {
        match kind {
            "message" => {
                let parts = p["content"].as_array().map(Vec::as_slice).unwrap_or_default();
                let words = parts.iter().map(|c| text(c, "text")).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n\n");
                match text(p, "role") {
                    "user" => {
                        // What the app tells the model by itself, which nobody typed.
                        let theirs = ["<environment_context", "<user_instructions", "<permissions", "<turn_aborted", "<subagent", "<skill", "# AGENTS.md"].iter().any(|s| words.trim_start().starts_with(s));
                        let pictures = parts.iter().filter(|c| text(c, "type") == "input_image").count();
                        let words = asked(&words);
                        if !theirs && (!words.is_empty() || pictures > 0) {
                            self.raw.push(Entry { kind: "user", text: cut(&words, MAX_TEXT), pictures, ..Default::default() });
                        }
                    }
                    "assistant" if !words.trim().is_empty() => self.raw.push(Entry { kind: "text", text: cut(&words, MAX_TEXT), ..Default::default() }),
                    _ => {}
                }
            }
            "function_call" | "custom_tool_call" | "local_shell_call" => {
                let input = if kind == "local_shell_call" { p["action"].clone() } else { serde_json::from_str(text(p, "arguments")).unwrap_or_else(|_| json!({ "input": text(p, "input") })) };
                let command = command_of(input.get("command").or(input.get("cmd")).unwrap_or(&Value::Null));
                let (name, input) = if command.is_empty() { (text(p, "name").to_string(), trim(&input)) } else { ("Bash".into(), json!({ "command": cut(&command, MAX_OUTPUT) })) };
                self.raw.push(Entry { kind: "tool", text: name, input: Some(input), id: p["call_id"].as_str().map(String::from), ..Default::default() });
            }
            "function_call_output" | "custom_tool_call_output" => {
                let id = p["call_id"].as_str();
                if let Some(tool) = self.raw.iter_mut().rev().find(|e| e.kind == "tool" && e.id.as_deref() == id) {
                    let said = crate::import::text_of(&p["output"]);
                    // Older ones wrap the result once more.
                    let inner = serde_json::from_str::<Value>(&said).ok().and_then(|v| v["output"].as_str().map(String::from));
                    tool.output = Some(cut(&inner.unwrap_or(said), MAX_OUTPUT));
                }
            }
            _ => {}
        }
    }
}

/// A command and its arguments. Usually a shell and what it was told to run, which is the part worth reading.
fn command_of(value: &Value) -> String {
    let words: Vec<&str> = match value {
        Value::String(s) => return s.clone(),
        Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
        _ => return String::new(),
    };
    match words.as_slice() {
        [_, .., flag, script] if flag.starts_with(['-', '/']) && flag.to_lowercase().contains('c') => script.to_string(),
        _ => words.join(" "),
    }
}

fn step(item: &Value) -> Option<Entry> {
    let tool = |name: &str, input: Value, output: Option<String>, failed: bool| Some(Entry { kind: "tool", text: name.into(), input: Some(input), output: output.map(|o| cut(&o, MAX_OUTPUT)), failed, ..Default::default() });
    let failed = matches!(text(item, "status"), "failed" | "declined");
    let said = |list: &Value| list.as_array().into_iter().flatten().map(|c| c.as_str().unwrap_or(text(c, "text"))).filter(|t| !t.trim().is_empty()).collect::<Vec<_>>().join("\n\n");
    match text(item, "type") {
        "UserMessage" => {
            let words = asked(&said(&item["content"]));
            let pictures = item["content"].as_array().into_iter().flatten().filter(|c| text(c, "type").contains("image")).count();
            (!words.is_empty() || pictures > 0).then(|| Entry { kind: "user", text: cut(&words, MAX_TEXT), pictures, ..Default::default() })
        }
        "AgentMessage" | "Plan" => {
            let words = if item["content"].is_array() { said(&item["content"]) } else { text(item, "text").to_string() };
            (!words.trim().is_empty()).then(|| Entry { kind: "text", text: cut(&words, MAX_TEXT), ..Default::default() })
        }
        "Reasoning" => {
            let words = said(&item["summary_text"]);
            (!words.is_empty()).then(|| Entry { kind: "thinking", text: cut(&words, MAX_TEXT), ..Default::default() })
        }
        "CommandExecution" => {
            let command = cut(&command_of(&item["command"]), MAX_OUTPUT);
            tool("Bash", json!({ "command": command }), Some(text(item, "aggregated_output").into()), failed || item["exit_code"].as_i64().is_some_and(|c| c != 0))
        }
        "FileChange" => {
            let paths: Vec<&String> = item["changes"].as_object().into_iter().flat_map(|c| c.keys()).collect();
            // One path can be shortened to the part inside the project.
            let paths = paths.iter().map(|p| p.as_str()).collect::<Vec<_>>().join(", ");
            tool("Edit", json!({ "file_path": paths }), None, failed)
        }
        "McpToolCall" => {
            let result = &item["result"];
            tool(&format!("{} {}", text(item, "server"), text(item, "tool")), trim(&item["arguments"]), Some(said(&result["content"])), failed || result["isError"] == true)
        }
        "ImageView" => tool("Read", json!({ "file_path": text(item, "path") }), None, false),
        "WebSearch" | "Extension" if !text(item, "query").is_empty() => tool("WebSearch", json!({ "query": text(item, "query") }), None, false),
        "Extension" if item["action"]["url"].is_string() => tool("WebFetch", json!({ "url": item["action"]["url"] }), None, false),
        "ContextCompaction" => Some(Entry { kind: "summary", ..Default::default() }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shown(entries: &[Entry]) -> Vec<String> {
        entries.iter().map(|e| format!("{} {}{}{}", e.kind, e.text, e.input.as_ref().map(|i| format!(" {i}")).unwrap_or_default(), e.output.as_ref().map(|o| format!(" -> {o}")).unwrap_or_default())).collect()
    }
    fn read_lines(lines: &[&str]) -> Reading {
        let mut r = Reading::default();
        lines.iter().for_each(|l| r.line(l.as_bytes()));
        r
    }

    #[test]
    fn says_how_full_a_chat_is() {
        let id = "01a2b2df-1714-74d1-8f0c-35ae9ec20e4e";
        let home = std::env::temp_dir().join(format!("foresail-filled-{}", std::process::id()));
        let day = home.join("sessions/2026/12/26");
        fs::create_dir_all(&day).unwrap();
        let count = |size: u64| format!(r#"{{"timestamp":"t","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":900}},"last_token_usage":{{"input_tokens":{size}}},"model_context_window":258400}}}}}}"#);
        let empty = r#"{"type":"event_msg","payload":{"type":"token_count","info":null}}"#;
        fs::write(day.join(format!("rollout-2026-12-26T15-01-34-{id}.jsonl")), [count(100), count(250), empty.into(), r#"{"type":"event_msg","payload":{"type":"token_count","in"#.into()].join("\n")).unwrap();
        let places = Places { codex: home.clone(), ..Default::default() };
        let found = (filled(&places, id), filled(&places, "nobody"));
        fs::remove_dir_all(&home).unwrap();
        assert_eq!(found, (Some(Filled { size: 250, room: Some(258400), total: Some([900, 0, 0]) }), None));
    }

    #[test]
    fn reads_finished_steps() {
        let r = read_lines(&[
            r#"{"ordinal":1,"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>x"}]}}"#,
            r##"{"ordinal":2,"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"text","text":"# Files mentioned by the user:\n\n## a.png: C:/a.png\n\n## My request:\nmake it blue\n"},{"type":"local_image","path":"C:/a.png"}]}}}"##,
            r#"{"ordinal":3,"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","command":["pwsh.exe","-NoProfile","-Command","git status"],"aggregated_output":"clean","exit_code":1,"status":"completed"}}}"#,
            r#"{"ordinal":4,"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"Done."}]}}}"#,
            r#"{"ordinal":5,"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done."}]}}"#,
            r#"{"ordinal":6,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":100,"cached_input_tokens":60,"output_tokens":5}}}}"#,
            r#"{"ordinal":7,"type":"event_msg","payload":{"type":"item_comp"#,
        ]);
        let spent = r.spent.unwrap();
        assert_eq!((spent.fresh, spent.reused, spent.written), (40, 60, 5));
        let e = r.into_entries();
        assert_eq!(shown(&e), ["user make it blue", r#"tool Bash {"command":"git status"} -> clean"#, "text Done."]);
        assert_eq!(e[0].pictures, 1);
        assert!(e[1].failed);
    }

    #[test]
    fn reads_older_files_and_what_was_taken_back() {
        let e = read_lines(&[
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"list files"}]}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call","name":"shell","call_id":"c","arguments":"{\"command\":[\"bash\",\"-lc\",\"ls\"]}"}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call_output","call_id":"c","output":"{\"output\":\"a.txt\",\"metadata\":{}}"}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"One file."}]}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"never mind this"}]}}"#,
            r#"{"type":"event_msg","payload":{"type":"thread_rolled_back","num_turns":1}}"#,
        ])
        .into_entries();
        assert_eq!(shown(&e), ["user list files", r#"tool Bash {"command":"ls"} -> a.txt"#, "text One file."]);
    }

    #[test]
    fn reads_what_a_subagent_did() {
        let home = std::env::temp_dir().join(format!("foresail-helper-{}", std::process::id()));
        let day = home.join("sessions/2026/01/02");
        fs::create_dir_all(&day).unwrap();
        let [chat, sub, next] = ["00000000-0000-0000-0000-00000000000a", "00000000-0000-0000-0000-00000000000b", "00000000-0000-0000-0000-00000000000c"];
        let item = |thread: &str, item: &str| format!(r#"{{"type":"event_msg","payload":{{"type":"item_completed","thread_id":"{thread}","item":{item}}}}}"#);
        fs::write(day.join(format!("rollout-x-{chat}.jsonl")), r#"{"type":"session_meta","payload":{"source":"exec"}}"#).unwrap();
        let mut lines = vec![
            r#"{"type":"session_meta","payload":{"source":{"subagent":{"thread_spawn":{"agent_path":"/root/file_reader"}}}}}"#.to_string(),
            item(chat, r#"{"type":"AgentMessage","content":[{"type":"Text","text":"Not its own."}]}"#),
            r#"{"type":"event_msg","payload":{"type":"turn_aborted"}}"#.into(),
        ];
        let places = Places { codex: home.clone(), ..Default::default() };
        let at = |lines: &[String]| {
            fs::write(day.join(format!("rollout-x-{sub}.jsonl")), lines.join("\n")).unwrap();
            helper(&places, sub).unwrap().unwrap()
        };
        let before = at(&lines);
        lines.extend([
            format!(r#"{{"type":"event_msg","payload":{{"type":"thread_settings_applied","thread_id":"{sub}"}}}}"#),
            item(sub, r#"{"type":"CommandExecution","command":["pwsh.exe","-Command","cat a.txt"],"aggregated_output":"hi","exit_code":0}"#),
            item(sub, &format!(r#"{{"type":"SubAgentActivity","kind":"started","agent_thread_id":"{next}","agent_path":"/root/file_reader/two"}}"#)),
            item(sub, r#"{"type":"AgentMessage","content":[{"type":"Text","text":"It says hi."}]}"#),
            r#"{"type":"event_msg","payload":{"type":"task_complete"}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"item_comp"#.into(),
        ]);
        let after = at(&lines);
        let others = (helper(&places, chat).unwrap().is_none(), helper(&places, next).unwrap().is_none());
        fs::remove_dir_all(&home).unwrap();
        assert_eq!((before.state, before.entries.len()), ("running", 0));
        assert_eq!((after.name.as_str(), after.state), ("file reader", "done"));
        assert_eq!(shown(&after.entries), [r#"tool Bash {"command":"cat a.txt"} -> hi"#, "helper two", "text It says hi."]);
        assert_eq!(others, (true, true));
    }

    #[test]
    fn follows_a_copied_chat_back() {
        let home = std::env::temp_dir().join(format!("foresail-codex-{}", std::process::id()));
        let day = home.join("sessions/2026/01/02");
        fs::create_dir_all(&day).unwrap();
        let [a, b] = ["00000000-0000-0000-0000-00000000000a", "00000000-0000-0000-0000-00000000000b"];
        let said = |n: u32, t: &str| format!(r#"{{"timestamp":"t","ordinal":{n},"type":"event_msg","payload":{{"type":"item_completed","item":{{"type":"UserMessage","content":[{{"type":"text","text":"{t}"}}]}}}}}}"#);
        fs::write(day.join(format!("rollout-x-{a}.jsonl")), [r#"{"ordinal":0,"type":"session_meta","payload":{"source":"vscode","cwd":"\\\\?\\C:\\nowhere"}}"#.to_string(), said(1, "one"), said(2, "two")].join("\n")).unwrap();
        fs::write(day.join(format!("rollout-x-{b}.jsonl")), [format!(r#"{{"ordinal":2,"type":"session_meta","payload":{{"source":"exec","history_base":{{"thread_id":"{a}","end_ordinal_exclusive":2}}}}}}"#), said(3, "three")].join("\n")).unwrap();
        let places = Places { codex: home.clone(), ..Default::default() };
        let chat = read(&places, b).unwrap();
        let listed = list(&places);
        fs::remove_dir_all(&home).unwrap();
        assert_eq!(shown(&chat.entries), ["user one", "user three"]);
        assert_eq!(listed.iter().map(|s| (s.title.as_str(), s.cwd.as_str())).collect::<Vec<_>>(), [("one", r"C:\nowhere")]);
    }
}
