//! Reads chats from Claude Desktop so they can be copied into Foresail. Nothing here writes anything.
//!
//! Chats from its Code tab are on this computer: a small file about each one in Claude Desktop's own folder,
//! and the conversation itself where Claude Code keeps it. Ordinary chats live on claude.ai, and come from
//! the export the person downloads there.

use serde::{Deserialize, Serialize};
use serde_json::{value::RawValue, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

/// Plenty to read back. Anything longer is mostly files and logs.
const MAX_TEXT: usize = 40_000;
const MAX_OUTPUT: usize = 1_500;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    id: String,
    title: String,
    cwd: String,
    /// The folder is still there.
    here: bool,
    /// Claude can find the conversation from that folder, and so carry it on.
    resumable: bool,
    /// Started in Claude Desktop without choosing a folder.
    loose: bool,
    at: u64,
    archived: bool,
    model: String,
    effort: String,
    mode: String,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    kind: &'static str,
    #[serde(skip_serializing_if = "String::is_empty")]
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    input: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output: Option<String>,
    failed: bool,
    pictures: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    entries: Vec<Entry>,
    /// The last finished reply, which is where to carry on from.
    last_reply: Option<String>,
}

struct Places {
    desktop: PathBuf,
    projects: PathBuf,
}

fn places(app: &AppHandle) -> Result<Places, String> {
    // Lets the tests bring chats of their own.
    #[cfg(debug_assertions)]
    if let Ok(dir) = std::env::var("FORESAIL_IMPORT_FROM") {
        return Ok(Places { desktop: Path::new(&dir).join("Claude"), projects: Path::new(&dir).join("projects") });
    }
    let path = app.path();
    Ok(Places {
        desktop: path.config_dir().map_err(|e| e.to_string())?.join("Claude"),
        projects: path.home_dir().map_err(|e| e.to_string())?.join(".claude").join("projects"),
    })
}

fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

/// Shortens every long text inside, such as the contents of a file that was written.
fn trim(value: &Value) -> Value {
    match value {
        Value::String(s) => Value::String(cut(s, MAX_OUTPUT)),
        Value::Array(a) => Value::Array(a.iter().take(50).map(trim).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), trim(v))).collect()),
        other => other.clone(),
    }
}

fn text_of(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts.iter().filter_map(|p| p.get("text")?.as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/* ---- The Code tab ---- */

fn json_files(dir: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            if depth > 0 {
                json_files(&path, depth - 1, found);
            }
        } else if entry.file_name().to_string_lossy().starts_with("local_") && path.extension().is_some_and(|e| e == "json") {
            found.push(path);
        }
    }
}

/// Where each conversation is, by its id.
fn transcripts(projects: &Path) -> HashMap<String, PathBuf> {
    fs::read_dir(projects)
        .into_iter()
        .flatten()
        .flatten()
        .flat_map(|dir| fs::read_dir(dir.path()).into_iter().flatten().flatten())
        .map(|f| f.path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        .filter_map(|p| Some((p.file_stem()?.to_string_lossy().to_string(), p)))
        .collect()
}

#[tauri::command]
pub fn folder_exists(path: String) -> bool {
    Path::new(&path).is_dir()
}

#[tauri::command(async)]
pub fn import_sessions(app: AppHandle) -> Result<Vec<Session>, String> {
    let places = places(&app)?;
    let transcripts = transcripts(&places.projects);
    let mut files = Vec::new();
    json_files(&places.desktop.join("claude-code-sessions"), 4, &mut files);
    let mut seen = HashSet::new();
    let mut sessions: Vec<Session> = files
        .iter()
        .filter_map(|file| {
            let v: Value = serde_json::from_str(&fs::read_to_string(file).ok()?).ok()?;
            let text = |key: &str| v.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
            let id = text("cliSessionId");
            let transcript = transcripts.get(&id)?;
            let cwd = text("cwd");
            let kept_in = transcript.parent()?.file_name()?.to_string_lossy().to_string();
            // How Claude Code names the folder it keeps a project's conversations in.
            let named: String = cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
            let here = Path::new(&cwd).is_dir();
            let title = text("title");
            Some(Session {
                title: if title.is_empty() { "Untitled chat".into() } else { title },
                here,
                resumable: here && kept_in.eq_ignore_ascii_case(&named),
                loose: Path::new(&cwd).starts_with(places.desktop.join("scratch-workspaces")),
                cwd,
                at: v.get("lastActivityAt").or(v.get("createdAt")).and_then(Value::as_f64).unwrap_or_default() as u64,
                archived: v.get("isArchived").and_then(Value::as_bool).unwrap_or_default(),
                model: text("model"),
                effort: text("effort"),
                mode: text("permissionMode"),
                id,
            })
        })
        .collect();
    sessions.sort_by(|a, b| b.at.cmp(&a.at));
    sessions.retain(|s| seen.insert(s.id.clone()));
    Ok(sessions)
}

/// One line of a conversation. Everything not listed is skipped without being kept.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line<'a> {
    #[serde(rename = "type")]
    kind: String,
    uuid: Option<String>,
    parent_uuid: Option<String>,
    logical_parent_uuid: Option<String>,
    subtype: Option<String>,
    #[serde(default)]
    is_sidechain: bool,
    #[serde(default)]
    is_meta: bool,
    #[serde(default)]
    is_compact_summary: bool,
    #[serde(default)]
    is_visible_in_transcript_only: bool,
    #[serde(borrow)]
    origin: Option<&'a RawValue>,
    #[serde(borrow)]
    message: Option<&'a RawValue>,
}

struct Node {
    uuid: String,
    parent: Option<String>,
    /// Replies are saved a piece at a time. This says which pieces belong together.
    message: Option<String>,
    /// Something a person or the agent said, and not one of the notes in between.
    spoken: bool,
    /// A finished piece of reply, with no tool still to run.
    reply: bool,
    entries: Vec<Entry>,
}

fn read_conversation(file: impl Read) -> Result<Conversation, String> {
    let mut reader = BufReader::with_capacity(1 << 20, file);
    let mut nodes: Vec<Node> = Vec::new();
    let mut results: HashMap<String, (String, bool)> = HashMap::new();
    let mut buffer = Vec::new();
    loop {
        buffer.clear();
        if reader.read_until(b'\n', &mut buffer).map_err(|e| e.to_string())? == 0 {
            break;
        }
        // The app's own records, some of them very long.
        if buffer.starts_with(b"{\"type\":\"api-request") || buffer.starts_with(b"{\"type\":\"file-history") {
            continue;
        }
        // The last line can be half written if the chat is in use.
        let Ok(line) = std::str::from_utf8(&buffer).map_err(|_| ()).and_then(|s| serde_json::from_str::<Line>(s).map_err(|_| ())) else { continue };
        let Some(uuid) = line.uuid else { continue };
        if line.is_sidechain {
            continue;
        }
        let mut node = Node { uuid, parent: line.parent_uuid.or(line.logical_parent_uuid), message: None, spoken: false, reply: false, entries: Vec::new() };
        if line.kind == "system" && line.subtype.as_deref() == Some("compact_boundary") {
            node.entries.push(Entry { kind: "summary", ..Default::default() });
        }
        if let ("user" | "assistant", Some(raw)) = (line.kind.as_str(), line.message) {
            let message: Value = serde_json::from_str(raw.get()).unwrap_or_default();
            node.spoken = true;
            let user = line.kind == "user";
            node.message = message.get("id").and_then(Value::as_str).map(String::from);
            let content = message.get("content").unwrap_or(&Value::Null);
            // Messages the app or another chat sent are marked as such.
            let theirs = line.origin.is_none_or(|o| serde_json::from_str::<Value>(o.get()).is_ok_and(|o| o.get("kind").is_none_or(|k| k == "human")));
            let hidden = user && (line.is_meta || line.is_compact_summary || line.is_visible_in_transcript_only || !theirs);
            let made_up = message.get("model").is_some_and(|m| m == "<synthetic>");
            if let Value::Array(parts) = content {
                for part in parts.iter().filter(|p| p.get("type").is_some_and(|t| t == "tool_result")) {
                    if let Some(id) = part.get("tool_use_id").and_then(Value::as_str) {
                        let failed = part.get("is_error").and_then(Value::as_bool).unwrap_or_default();
                        results.insert(id.into(), (cut(&text_of(part.get("content").unwrap_or(&Value::Null)), MAX_OUTPUT), failed));
                    }
                }
            }
            if !hidden && !made_up {
                node.entries = read_parts(content, user);
                node.reply = !user && node.entries.iter().any(|e| e.kind == "text") && !node.entries.iter().any(|e| e.kind == "tool");
            }
        }
        nodes.push(node);
    }

    // Going back and editing a message leaves the old replies in the file. Only what leads to the end counts.
    let at: HashMap<&str, usize> = nodes.iter().enumerate().map(|(i, n)| (n.uuid.as_str(), i)).collect();
    let mut kept = vec![false; nodes.len()];
    let mut next = nodes.iter().rposition(|n| n.spoken);
    while let Some(i) = next {
        if std::mem::replace(&mut kept[i], true) {
            break;
        }
        next = nodes[i].parent.as_deref().and_then(|p| at.get(p).copied());
    }
    // Several tools at once branch off each other, so a reply's other pieces come along too.
    let replies: HashSet<&str> = nodes.iter().zip(&kept).filter(|(_, k)| **k).filter_map(|(n, _)| n.message.as_deref()).collect();
    let last_reply = nodes.iter().zip(&kept).rev().find(|(n, k)| **k && n.reply).map(|(n, _)| n.uuid.clone());
    let mut entries = Vec::new();
    for (node, kept) in nodes.iter().zip(&kept) {
        if !kept && !node.message.as_deref().is_some_and(|m| replies.contains(m)) {
            continue;
        }
        for entry in &node.entries {
            let mut entry = entry.clone();
            if let Some((output, failed)) = entry.id.as_ref().and_then(|id| results.get(id)) {
                entry.output = Some(output.clone());
                entry.failed = *failed;
            }
            entries.push(entry);
        }
    }
    Ok(Conversation { entries, last_reply })
}

fn read_parts(content: &Value, user: bool) -> Vec<Entry> {
    let kind = if user { "user" } else { "text" };
    if let Value::String(s) = content {
        return vec![Entry { kind, text: cut(s, MAX_TEXT), ..Default::default() }];
    }
    let parts = content.as_array().map(Vec::as_slice).unwrap_or_default();
    let get = |p: &Value, key: &str| cut(p.get(key).and_then(Value::as_str).unwrap_or_default(), MAX_TEXT);
    if user {
        let text = parts.iter().filter(|p| p.get("type").is_some_and(|t| t == "text")).map(|p| get(p, "text")).collect::<Vec<_>>().join("\n\n");
        let pictures = parts.iter().filter(|p| p.get("type").is_some_and(|t| t == "image")).count();
        return if text.is_empty() && pictures == 0 { vec![] } else { vec![Entry { kind, text, pictures, ..Default::default() }] };
    }
    parts
        .iter()
        .filter_map(|p| match p.get("type")?.as_str()? {
            "text" => Some(Entry { kind, text: get(p, "text"), ..Default::default() }),
            "thinking" => Some(Entry { kind: "thinking", text: get(p, "thinking"), ..Default::default() }),
            "tool_use" => Some(Entry { kind: "tool", text: get(p, "name"), id: p.get("id").and_then(Value::as_str).map(String::from), input: p.get("input").map(trim), ..Default::default() }),
            _ => None,
        })
        .filter(|e| e.kind == "tool" || !e.text.trim().is_empty())
        .collect()
}

#[tauri::command(async)]
pub fn import_session(app: AppHandle, id: String) -> Result<Conversation, String> {
    let file = transcripts(&places(&app)?.projects).remove(&id).ok_or("Its conversation isn't on this computer any more.")?;
    read_conversation(fs::File::open(file).map_err(|e| e.to_string())?)
}

/* ---- The export from claude.ai ---- */

#[derive(Serialize)]
pub struct Chat {
    id: String,
    title: String,
    /// As written in the export.
    at: String,
    entries: Vec<Entry>,
}

const NOT_AN_EXPORT: &str = "There are no Claude chats in this file. Choose the ZIP from the email Claude sent you.";

/// Every list of conversations in the file.
fn open_export(path: &Path) -> Result<Vec<Value>, String> {
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    let read = |r: &mut dyn Read| serde_json::from_reader::<_, Value>(BufReader::new(r)).ok();
    let mut found = Vec::new();
    if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        let mut zip = zip::ZipArchive::new(file).map_err(|_| "This ZIP can't be opened. It may not have finished downloading.")?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            let name = entry.name().rsplit(['/', '\\']).next().unwrap_or_default().to_lowercase();
            if name.starts_with("conversations") && name.ends_with(".json") {
                found.extend(read(&mut entry));
            }
        }
    } else {
        found.extend(read(&mut BufReader::new(file)));
    }
    let chats: Vec<Value> = found
        .into_iter()
        .flat_map(|v| match v {
            Value::Array(a) => a,
            // One chat on its own.
            other => vec![other],
        })
        .filter(|c| c.get("chat_messages").is_some_and(Value::is_array) && c.get("uuid").is_some_and(Value::is_string))
        .collect();
    if chats.is_empty() { Err(NOT_AN_EXPORT.into()) } else { Ok(chats) }
}

fn read_chat(chat: &Value, whole: bool) -> Chat {
    let text = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
    let mut entries = Vec::new();
    for message in chat["chat_messages"].as_array().into_iter().flatten() {
        let user = message.get("sender").is_some_and(|s| s == "human");
        let mut said = read_parts(message.get("content").unwrap_or(&Value::Null), user);
        // Older chats only have the plain text.
        if said.is_empty() && !text(message, "text").trim().is_empty() {
            said.push(Entry { kind: if user { "user" } else { "text" }, text: cut(&text(message, "text"), MAX_TEXT), ..Default::default() });
        }
        if user {
            let files: Vec<String> = ["attachments", "files"].iter().flat_map(|k| message.get(*k).and_then(Value::as_array).into_iter().flatten()).map(|f| text(f, "file_name")).filter(|n| !n.is_empty()).collect();
            if !files.is_empty() {
                if said.is_empty() {
                    said.push(Entry { kind: "user", ..Default::default() });
                }
                let first = &mut said[0];
                first.text = format!("{}\n\nAttached: {}", first.text, files.join(", ")).trim().to_string();
            }
        }
        // Results come right after the tool they belong to, and don't always say which one it was.
        for part in message.get("content").and_then(Value::as_array).into_iter().flatten().filter(|p| p.get("type").is_some_and(|t| t == "tool_result")) {
            let id = part.get("tool_use_id").and_then(Value::as_str);
            let name = text(part, "name");
            if let Some(tool) = said.iter_mut().find(|e| e.kind == "tool" && e.output.is_none() && if id.is_some() { e.id.as_deref() == id } else { e.text == name }) {
                tool.output = Some(cut(&text_of(part.get("content").unwrap_or(&Value::Null)), MAX_OUTPUT));
                tool.failed = part.get("is_error").and_then(Value::as_bool).unwrap_or_default();
            }
        }
        entries.extend(said);
        if !whole && !entries.is_empty() {
            break;
        }
    }
    let name = text(chat, "name");
    let first = entries.first().map(|e| cut(e.text.lines().next().unwrap_or_default(), 80)).unwrap_or_default();
    Chat {
        id: text(chat, "uuid"),
        title: if !name.trim().is_empty() { name } else if !first.is_empty() { first } else { "Untitled chat".into() },
        at: if chat.get("updated_at").is_some_and(Value::is_string) { text(chat, "updated_at") } else { text(chat, "created_at") },
        entries,
    }
}

/// What's in an export, without the conversations themselves.
#[tauri::command(async)]
pub fn import_export_list(path: String) -> Result<Vec<Chat>, String> {
    let chats = open_export(Path::new(&path))?;
    let mut list: Vec<Chat> = chats.iter().map(|c| read_chat(c, false)).filter(|c| !c.entries.is_empty()).map(|c| Chat { entries: vec![], ..c }).collect();
    list.sort_by(|a, b| b.at.cmp(&a.at));
    Ok(list)
}

#[tauri::command(async)]
pub fn import_export_read(path: String, ids: HashSet<String>) -> Result<Vec<Chat>, String> {
    Ok(open_export(Path::new(&path))?.iter().filter(|c| c["uuid"].as_str().is_some_and(|id| ids.contains(id))).map(|c| read_chat(c, true)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(c: &Conversation) -> Vec<String> {
        c.entries.iter().map(|e| format!("{} {}{}", e.kind, e.text, e.output.as_ref().map(|o| format!(" -> {o}")).unwrap_or_default())).collect()
    }

    #[test]
    fn follows_the_branch_that_was_kept() {
        let lines = [
            r#"{"parentUuid":null,"type":"user","uuid":"1","message":{"role":"user","content":"hi"}}"#,
            r#"{"parentUuid":"1","type":"assistant","uuid":"2","message":{"id":"m1","content":[{"type":"text","text":"old answer"}]}}"#,
            r#"{"type":"api-request-blob","uuid":"x","big":"thing"}"#,
            r#"{"parentUuid":null,"type":"user","uuid":"3","message":{"content":[{"type":"text","text":"edited"},{"type":"image","source":{}}]}}"#,
            r#"{"parentUuid":"3","type":"attachment","uuid":"3a"}"#,
            r#"{"parentUuid":"3a","type":"assistant","uuid":"4","message":{"id":"m2","content":[{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"a"}}]}}"#,
            r#"{"parentUuid":"3a","type":"assistant","uuid":"5","message":{"id":"m2","content":[{"type":"tool_use","id":"t2","name":"Read","input":{"file_path":"b"}}]}}"#,
            r#"{"parentUuid":"4","type":"user","uuid":"6","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"A"}]}}"#,
            r#"{"parentUuid":"5","type":"user","uuid":"7","message":{"content":[{"type":"tool_result","tool_use_id":"t2","content":[{"type":"text","text":"B"}],"is_error":true}]}}"#,
            r#"{"parentUuid":"7","type":"user","uuid":"8","isMeta":true,"message":{"content":"hidden"}}"#,
            r#"{"parentUuid":"8","type":"user","uuid":"9","origin":{"kind":"task-notification"},"message":{"content":"also hidden"}}"#,
            r#"{"parentUuid":"9","type":"assistant","uuid":"10","message":{"id":"m3","content":[{"type":"text","text":"done"}]}}"#,
            r#"{"parentUuid":"10","isSidechain":true,"type":"assistant","uuid":"11","message":{"id":"m4","content":[{"type":"text","text":"helper"}]}}"#,
            r#"{"parentUuid":"10","type":"user","uuid":"12","mess"#,
        ]
        .join("\n");
        let c = read_conversation(lines.as_bytes()).unwrap();
        assert_eq!(texts(&c), ["user edited", "tool Read -> A", "tool Read -> B", "text done"]);
        assert_eq!(c.entries[0].pictures, 1);
        assert!(c.entries[2].failed);
        assert_eq!(c.last_reply.as_deref(), Some("10"));
    }

    #[test]
    fn reads_an_exported_chat() {
        let chat: Value = serde_json::from_str(r#"{"uuid":"c","name":"","updated_at":"2026-01-02T00:00:00Z","chat_messages":[
            {"sender":"human","text":"","content":[{"type":"text","text":"question"}],"attachments":[{"file_name":"a.pdf"}],"files":[]},
            {"sender":"assistant","text":"x","content":[{"type":"tool_use","id":null,"name":"web_search","input":{"query":"q"}},{"type":"tool_result","name":"web_search","content":[{"type":"text","text":"found"}]},{"type":"text","text":"answer"}]},
            {"sender":"human","text":"plain only","content":[]}]}"#).unwrap();
        let c = read_chat(&chat, true);
        assert_eq!(c.title, "question");
        assert_eq!(c.entries.iter().map(|e| e.text.as_str()).collect::<Vec<_>>(), ["question\n\nAttached: a.pdf", "web_search", "answer", "plain only"]);
        assert_eq!(c.entries[1].output.as_deref(), Some("found"));
    }

    /// Times a real file, and only prints numbers: `IMPORT_FILE=… cargo test measure -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn measure() {
        for file in std::env::var("IMPORT_FILE").unwrap().split(';') {
            let start = std::time::Instant::now();
            let c = read_conversation(fs::File::open(file).unwrap()).unwrap();
            let size = serde_json::to_string(&c.entries).unwrap().len();
            let count = |k: &str| c.entries.iter().filter(|e| e.kind == k).count();
            println!("{} MB in {:?}: {} user, {} text, {} thinking, {} tools ({} without a result), {} summaries, {} KB, reply {}", fs::metadata(file).unwrap().len() / 1_000_000, start.elapsed(), count("user"), count("text"), count("thinking"), count("tool"), c.entries.iter().filter(|e| e.kind == "tool" && e.output.is_none()).count(), count("summary"), size / 1000, c.last_reply.is_some());
        }
    }
}
