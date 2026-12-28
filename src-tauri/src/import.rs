//! Reads chats from other apps so they can be copied into Foresail. Nothing here writes anything.
//!
//! Codex, agy and Droid have files of their own. The rest of this one is about Claude Desktop, and exports.
//!
//! Chats from its Code tab are on this computer: a small file about each one in Claude Desktop's own folder,
//! and the conversation itself where Claude Code keeps it. Ordinary chats live on claude.ai, and come from
//! the export the person downloads there. ChatGPT's do too.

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
pub const MAX_TEXT: usize = 40_000;
pub const MAX_OUTPUT: usize = 1_500;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub title: String,
    pub cwd: String,
    /// The folder is still there.
    pub here: bool,
    /// The agent can find the conversation, and carry on in a copy of it.
    pub resumable: bool,
    /// Started without choosing a folder.
    pub loose: bool,
    pub at: u64,
    pub archived: bool,
    pub model: String,
    pub effort: String,
    pub mode: String,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub kind: &'static str,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    pub failed: bool,
    pub pictures: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub entries: Vec<Entry>,
    /// The last finished reply, which is where to carry on from.
    pub last_reply: Option<String>,
    /// Tokens used in it so far, where the agent keeps counting from there.
    pub spent: Option<Spent>,
}

#[derive(Serialize, Clone, Copy)]
pub struct Spent {
    pub fresh: u64,
    pub reused: u64,
    pub written: u64,
}

/// Where each app keeps its chats.
#[derive(Default)]
pub struct Places {
    pub desktop: PathBuf,
    pub projects: PathBuf,
    pub codex: PathBuf,
    /// Where Codex puts chats without a folder.
    pub codex_loose: PathBuf,
    /// The terminal version and the desktop app each have their own.
    pub agy: Vec<PathBuf>,
    pub droid: PathBuf,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum From {
    Claude,
    Codex,
    Agy,
    Droid,
}

/// Only for looking. The app it belongs to can be using it at the same time.
pub fn open_database(path: &Path) -> rusqlite::Result<rusqlite::Connection> {
    let db = rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    db.busy_timeout(std::time::Duration::from_secs(2))?;
    Ok(db)
}

pub fn first_line(text: &str) -> String {
    cut(text.trim().lines().next().unwrap_or_default(), 80)
}

fn places(app: &AppHandle) -> Result<Places, String> {
    // Lets the tests bring chats of their own.
    #[cfg(debug_assertions)]
    if let Ok(dir) = std::env::var("FORESAIL_IMPORT_FROM") {
        let dir = Path::new(&dir);
        return Ok(Places { desktop: dir.join("Claude"), projects: dir.join("projects"), codex: dir.join("codex"), codex_loose: dir.join("loose"), agy: vec![dir.join("agy")], droid: dir.join("droid") });
    }
    let path = app.path();
    let home = path.home_dir().map_err(|e| e.to_string())?;
    Ok(Places {
        desktop: path.config_dir().map_err(|e| e.to_string())?.join("Claude"),
        projects: home.join(".claude").join("projects"),
        codex: std::env::var_os("CODEX_HOME").filter(|d| !d.is_empty()).map_or_else(|| home.join(".codex"), PathBuf::from),
        codex_loose: path.document_dir().unwrap_or_else(|_| home.join("Documents")).join("Codex"),
        agy: ["antigravity-cli", "antigravity"].map(|d| home.join(".gemini").join(d)).to_vec(),
        droid: home.join(".factory").join("sessions"),
    })
}

pub fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

/// Shortens every long text inside, such as the contents of a file that was written.
pub fn trim(value: &Value) -> Value {
    match value {
        Value::String(s) => Value::String(cut(s, MAX_OUTPUT)),
        Value::Array(a) => Value::Array(a.iter().take(50).map(trim).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), trim(v))).collect()),
        other => other.clone(),
    }
}

pub fn text_of(content: &Value) -> String {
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
    crate::ssh::place(&path).map_or_else(|| Path::new(&path).is_dir(), |at| crate::ssh::exists(&at))
}

#[tauri::command(async)]
pub fn import_sessions(app: AppHandle, from: From) -> Result<Vec<Session>, String> {
    let places = places(&app)?;
    let mut sessions = match from {
        From::Claude => claude_sessions(&places),
        From::Codex => crate::import_codex::list(&places),
        From::Agy => crate::import_agy::list(&places),
        From::Droid => crate::import_droid::list(&places),
    };
    let mut seen = HashSet::new();
    sessions.sort_by(|a, b| b.at.cmp(&a.at));
    sessions.retain(|s| seen.insert(s.id.clone()));
    Ok(sessions)
}

fn claude_sessions(places: &Places) -> Vec<Session> {
    let transcripts = transcripts(&places.projects);
    let mut files = Vec::new();
    json_files(&places.desktop.join("claude-code-sessions"), 4, &mut files);
    files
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
        .collect()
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
    Ok(Conversation { entries, last_reply, spent: None })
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
pub fn codex_helper(app: AppHandle, id: String) -> Result<Option<crate::import_codex::Helper>, String> {
    crate::import_codex::helper(&places(&app)?, &id)
}

#[tauri::command(async)]
pub fn codex_filled(app: AppHandle, id: String) -> Result<Option<crate::import_codex::Filled>, String> {
    Ok(crate::import_codex::filled(&places(&app)?, &id))
}

#[tauri::command(async)]
pub fn import_session(app: AppHandle, from: From, id: String) -> Result<Conversation, String> {
    let places = places(&app)?;
    match from {
        From::Codex => return crate::import_codex::read(&places, &id),
        From::Agy => return crate::import_agy::read(&places, &id),
        From::Droid => return crate::import_droid::read(&places, &id),
        From::Claude => {}
    }
    let file = transcripts(&places.projects).remove(&id).ok_or("Its conversation isn't on this computer any more.")?;
    read_conversation(fs::File::open(file).map_err(|e| e.to_string())?)
}

/* ---- The exports from claude.ai and ChatGPT ---- */

#[derive(Serialize)]
pub struct Chat {
    id: String,
    title: String,
    /// As written in the export: Claude's are dates, and ChatGPT's are milliseconds.
    at: Value,
    entries: Vec<Entry>,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Export {
    Claude,
    Chatgpt,
}

fn chat_id(chat: &Value) -> Option<&str> {
    ["uuid", "conversation_id", "id"].iter().find_map(|k| chat.get(*k)?.as_str())
}

/// Every list of conversations in the file.
fn open_export(path: &Path, from: Export) -> Result<Vec<Value>, String> {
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
        .filter(|c| chat_id(c).is_some() && if from == Export::Claude { c.get("chat_messages").is_some_and(Value::is_array) } else { c.get("mapping").is_some_and(Value::is_object) })
        .collect();
    let name = if from == Export::Claude { "Claude" } else { "ChatGPT" };
    if chats.is_empty() { Err(format!("There are no {name} chats in this file. Choose the ZIP you got from {name}.")) } else { Ok(chats) }
}

/// ChatGPT's own marks for sources and links, which mean nothing outside it: \u{e200}cite\u{e202}turn0search1\u{e201}.
fn without_marks(text: &str) -> String {
    let mut parts = text.split('\u{e200}');
    let mut clean = parts.next().unwrap_or_default().to_string();
    for part in parts {
        clean.push_str(part.split_once('\u{e201}').map_or("", |(_, rest)| rest));
    }
    clean
}

/// ChatGPT keeps every version of a chat as a tree. The one that was open is what leads to its last message.
fn read_chatgpt(chat: &Value, whole: bool) -> Chat {
    let text = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
    let nodes = &chat["mapping"];
    let mut path = Vec::new();
    let mut seen = HashSet::new();
    let mut next = chat["current_node"].as_str().or_else(|| nodes.as_object()?.iter().filter(|(_, n)| n["children"].as_array().is_none_or(Vec::is_empty)).max_by(|a, b| a.1["message"]["create_time"].as_f64().unwrap_or(0.0).total_cmp(&b.1["message"]["create_time"].as_f64().unwrap_or(0.0))).map(|(k, _)| k.as_str()));
    while let Some(id) = next.filter(|id| seen.insert(*id)) {
        path.push(&nodes[id]["message"]);
        next = nodes[id]["parent"].as_str();
    }
    let mut entries: Vec<Entry> = Vec::new();
    for message in path.into_iter().rev().filter(|m| m.is_object() && m["metadata"]["is_visually_hidden_from_conversation"] != true) {
        let role = text(&message["author"], "role");
        let content = &message["content"];
        let kind = text(content, "content_type");
        let parts = content["parts"].as_array().map(Vec::as_slice).unwrap_or_default();
        // Voice chats have what was said next to the recording.
        let words = parts.iter().map(|p| p.as_str().map_or_else(|| text(p, "text"), String::from)).filter(|t| !t.trim().is_empty()).collect::<Vec<_>>().join("\n\n");
        let words = cut(without_marks(if words.is_empty() { content["text"].as_str().unwrap_or_default() } else { &words }).trim(), MAX_TEXT);
        let pictures = parts.iter().filter(|p| text(p, "content_type") == "image_asset_pointer").count();
        match (role.as_str(), kind.as_str()) {
            ("user", "text" | "multimodal_text") => {
                let files: Vec<String> = message["metadata"]["attachments"].as_array().into_iter().flatten().filter(|f| !text(f, "mime_type").starts_with("image/") && !text(f, "mimeType").starts_with("image/")).map(|f| text(f, "name")).filter(|n| !n.is_empty()).collect();
                let attached = if files.is_empty() { String::new() } else { format!("\n\nAttached: {}", files.join(", ")) };
                let words = format!("{words}{attached}").trim().to_string();
                if !words.is_empty() || pictures > 0 {
                    entries.push(Entry { kind: "user", text: words, pictures, ..Default::default() });
                }
            }
            ("assistant", "thoughts") => {
                let thoughts = content["thoughts"].as_array().into_iter().flatten().map(|t| text(t, "content")).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n\n");
                if !thoughts.is_empty() {
                    entries.push(Entry { kind: "thinking", text: cut(&thoughts, MAX_TEXT), ..Default::default() });
                }
            }
            ("assistant", "text" | "multimodal_text" | "code") if !words.is_empty() => {
                let to = text(message, "recipient");
                if to.is_empty() || to == "all" {
                    entries.push(Entry { kind: "text", text: words, ..Default::default() });
                } else {
                    entries.push(Entry { kind: "tool", text: to.replace('.', " "), input: Some(serde_json::json!({ "input": cut(&words, MAX_OUTPUT) })), ..Default::default() });
                }
            }
            ("tool", _) => {
                if let Some(tool) = entries.last_mut().filter(|e| e.kind == "tool" && e.output.is_none()) {
                    tool.output = Some(cut(&words, MAX_OUTPUT));
                }
                if pictures > 0 {
                    entries.push(Entry { kind: "text", pictures, ..Default::default() });
                }
            }
            _ => {}
        }
        if !whole && entries.iter().any(|e| e.kind == "user") {
            break;
        }
    }
    let first = entries.iter().find(|e| e.kind == "user").map(|e| first_line(&e.text)).unwrap_or_default();
    let name = text(chat, "title");
    let at = chat["update_time"].as_f64().or(chat["create_time"].as_f64()).unwrap_or_default();
    Chat {
        id: chat_id(chat).unwrap_or_default().into(),
        title: if !name.trim().is_empty() { name } else if !first.is_empty() { first } else { "Untitled chat".into() },
        at: ((at * 1000.0) as u64).into(),
        entries,
    }
}

fn read_chat(chat: &Value, whole: bool) -> Chat {
    if chat.get("mapping").is_some() {
        return read_chatgpt(chat, whole);
    }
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
    let first = entries.first().map(|e| first_line(&e.text)).unwrap_or_default();
    Chat {
        id: text(chat, "uuid"),
        title: if !name.trim().is_empty() { name } else if !first.is_empty() { first } else { "Untitled chat".into() },
        at: if chat.get("updated_at").is_some_and(Value::is_string) { text(chat, "updated_at") } else { text(chat, "created_at") }.into(),
        entries,
    }
}

/// What's in an export, without the conversations themselves.
#[tauri::command(async)]
pub fn import_export_list(path: String, from: Export) -> Result<Vec<Chat>, String> {
    let chats = open_export(Path::new(&path), from)?;
    Ok(chats.iter().map(|c| read_chat(c, false)).filter(|c| !c.entries.is_empty()).map(|c| Chat { entries: vec![], ..c }).collect())
}

#[tauri::command(async)]
pub fn import_export_read(path: String, from: Export, ids: HashSet<String>) -> Result<Vec<Chat>, String> {
    Ok(open_export(Path::new(&path), from)?.iter().filter(|c| chat_id(c).is_some_and(|id| ids.contains(id))).map(|c| read_chat(c, true)).collect())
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

    #[test]
    fn reads_a_chatgpt_chat() {
        let chat: Value = serde_json::from_str(r#"{"id":"c","conversation_id":"c","title":"Soup","create_time":1.5,"update_time":2.5,"current_node":"g","mapping":{
            "a":{"id":"a","message":null,"parent":null,"children":["b"]},
            "b":{"message":{"author":{"role":"system"},"content":{"content_type":"text","parts":[""]},"metadata":{"is_visually_hidden_from_conversation":true}},"parent":"a","children":["c"]},
            "c":{"message":{"author":{"role":"user"},"content":{"content_type":"multimodal_text","parts":[{"content_type":"image_asset_pointer"},"what soup is this"]},"metadata":{"attachments":[{"name":"p.png","mime_type":"image/png"},{"name":"menu.pdf"}]}},"parent":"b","children":["x","d"]},
            "x":{"message":{"author":{"role":"assistant"},"recipient":"all","content":{"content_type":"text","parts":["an older answer"]},"metadata":{}},"parent":"c","children":[]},
            "d":{"message":{"author":{"role":"assistant"},"recipient":"web.run","content":{"content_type":"code","text":"search(soup)"},"metadata":{}},"parent":"c","children":["e"]},
            "e":{"message":{"author":{"role":"tool"},"content":{"content_type":"text","parts":["results"]},"metadata":{}},"parent":"d","children":["f"]},
            "f":{"message":{"author":{"role":"assistant"},"recipient":"all","content":{"content_type":"thoughts","thoughts":[{"summary":"s","content":"looks green"}]},"metadata":{}},"parent":"e","children":["g"]},
            "g":{"message":{"author":{"role":"assistant"},"recipient":"all","content":{"content_type":"text","parts":["Pea soup\ue200cite\ue202turn0search1\ue201."]},"metadata":{}},"parent":"f","children":[]}}}"#).unwrap();
        let c = read_chat(&chat, true);
        assert_eq!((c.title.as_str(), c.at.as_u64()), ("Soup", Some(2500)));
        assert_eq!(c.entries.iter().map(|e| format!("{} {}", e.kind, e.text)).collect::<Vec<_>>(), ["user what soup is this\n\nAttached: menu.pdf", "tool web run", "thinking looks green", "text Pea soup."]);
        assert_eq!((c.entries[0].pictures, c.entries[1].output.as_deref()), (1, Some("results")));
    }

    /// Every Codex chat on this computer, only as numbers: `cargo test every_codex -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn every_codex_chat() {
        let home = PathBuf::from(std::env::var("USERPROFILE").unwrap());
        let places = Places { codex: home.join(".codex"), codex_loose: home.join("Documents").join("Codex"), ..Default::default() };
        let start = std::time::Instant::now();
        let list = crate::import_codex::list(&places);
        println!("{} chats in {:?}, {} loose, {} here, {} untitled, {} wrapped titles, {} with a model", list.len(), start.elapsed(), list.iter().filter(|s| s.loose).count(), list.iter().filter(|s| s.here).count(), list.iter().filter(|s| s.title == "Untitled chat").count(), list.iter().filter(|s| s.title.starts_with(['#', '<'])).count(), list.iter().filter(|s| !s.model.is_empty()).count());
        for s in list {
            let start = std::time::Instant::now();
            let c = crate::import_codex::read(&places, &s.id).unwrap();
            let count = |k: &str| c.entries.iter().filter(|e| e.kind == k).count();
            let odd = c.entries.iter().filter(|e| e.kind == "user" && e.text.trim_start().starts_with(['<', '#'])).count();
            println!("{:?}: {} user ({odd} odd), {} text, {} thinking, {} tools, {} summaries, tokens {}", start.elapsed(), count("user"), count("text"), count("thinking"), count("tool"), count("summary"), c.spent.is_some());
        }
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
