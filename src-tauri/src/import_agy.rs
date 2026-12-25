//! Reads chats from Google's Antigravity CLI (agy). It writes a plain log of each one, and keeps their
//! titles and folders in a small database. Nothing here writes anything.

use crate::import::{cut, first_line, open_database, trim, Conversation, Entry, Places, Session, MAX_OUTPUT, MAX_TEXT};
use serde_json::{json, Map, Value};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    fs,
    path::{Path, PathBuf},
};

fn logs(root: &Path, id: &str) -> PathBuf {
    root.join("brain").join(id).join(".system_generated").join("logs")
}

#[derive(Default)]
struct Known {
    title: String,
    folder: String,
    helper: bool,
}

fn known(root: &Path) -> HashMap<String, Known> {
    let read = || -> rusqlite::Result<HashMap<String, Known>> {
        let db = open_database(&root.join("conversation_summaries.db"))?;
        // Any of its columns can be missing in another version.
        let mut query = db.prepare("SELECT * FROM conversation_summaries")?;
        let mut rows = query.query([])?;
        let mut found = HashMap::new();
        while let Some(row) = rows.next()? {
            let words = |key: &str| row.get::<_, String>(key).unwrap_or_default();
            let folders: Vec<String> = serde_json::from_str(&words("workspace_uris")).unwrap_or_default();
            found.insert(words("conversation_id"), Known { title: words("title"), folder: folders.first().map(|f| path_of(f)).unwrap_or_default(), helper: !words("parent_conversation_id").is_empty() });
        }
        Ok(found)
    };
    read().unwrap_or_default()
}

/// "file:///c%3A/my%20project" as a path.
fn path_of(uri: &str) -> String {
    let Some(rest) = uri.strip_prefix("file://") else { return uri.into() };
    let mut bytes = Vec::new();
    let mut left = rest.as_bytes();
    while let [first, tail @ ..] = left {
        let code = tail.get(..2).filter(|_| *first == b'%').and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok());
        bytes.push(code.unwrap_or(*first));
        left = if code.is_some() { &tail[2..] } else { tail };
    }
    let path = String::from_utf8_lossy(&bytes).to_string();
    match path.as_bytes() {
        [b'/', _, b':', ..] => path[1..].replace('/', "\\"),
        _ => path,
    }
}

/// Every step in order. There are two logs, one with long results cut short, and either can be missing steps.
fn steps(root: &Path, id: &str) -> BTreeMap<u64, Value> {
    let mut steps = BTreeMap::new();
    for name in ["transcript.jsonl", "transcript_full.jsonl"] {
        let file = fs::read(logs(root, id).join(name)).unwrap_or_default();
        for line in file.split(|b| *b == b'\n') {
            // A step that took a while is written again once it's finished.
            if let Ok(step) = serde_json::from_slice::<Value>(line) {
                if let Some(at) = step["step_index"].as_u64() {
                    steps.insert(at, step);
                }
            }
        }
    }
    steps
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn asked(content: &str) -> &str {
    let own = content.split_once("<USER_REQUEST>").map_or(content, |(_, rest)| rest);
    own.split("</USER_REQUEST>").next().unwrap_or_default().trim()
}

pub fn list(places: &Places) -> Vec<Session> {
    let mut found = Vec::new();
    for root in &places.agy {
        let mut known = known(root);
        for entry in fs::read_dir(root.join("brain")).into_iter().flatten().flatten() {
            let id = entry.file_name().to_string_lossy().to_string();
            let told = known.remove(&id).unwrap_or_default();
            if told.helper {
                continue;
            }
            let steps = steps(root, &id);
            let Some(first) = steps.values().find(|s| text(s, "type") == "USER_INPUT") else { continue };
            let title = if told.title.trim().is_empty() { first_line(asked(text(first, "content"))) } else { told.title.trim().to_string() };
            let changed = |name: &str| fs::metadata(logs(root, &id).join(name)).ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64);
            // Commands say where they ran, for when the database doesn't.
            let cwd = if told.folder.is_empty() { steps.values().flat_map(calls).find_map(|(_, a)| a.get("Cwd").and_then(Value::as_str).map(String::from)).unwrap_or_default() } else { told.folder };
            found.push(Session {
                title: if title.is_empty() { "Untitled chat".into() } else { title },
                here: Path::new(&cwd).is_dir(),
                // It can only add to the same chat, and that one should stay as it is.
                resumable: false,
                loose: cwd.is_empty(),
                cwd,
                at: changed("transcript.jsonl").max(changed("transcript_full.jsonl")).unwrap_or_default(),
                archived: false,
                model: String::new(),
                effort: String::new(),
                mode: String::new(),
                id,
            });
        }
    }
    found
}

/// The tools a step asked for. Names and arguments have been written in a few ways.
fn calls(step: &Value) -> Vec<(String, Map<String, Value>)> {
    let list = step["tool_calls"].as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .map(|call| {
            let name = [text(call, "name"), text(call, "tool_name")].into_iter().find(|n| !n.is_empty()).unwrap_or("tool");
            let args = call.get("args").or(call.get("arguments")).cloned().unwrap_or_default();
            let args = match args {
                Value::String(s) => serde_json::from_str(&s).unwrap_or_default(),
                other => other,
            };
            let args = args.as_object().cloned().unwrap_or_default();
            // Some values are quoted a second time.
            let unquoted = |v: Value| match &v {
                Value::String(s) if s.starts_with('"') => serde_json::from_str(s).unwrap_or(v),
                _ => v,
            };
            (name.to_string(), args.into_iter().map(|(k, v)| (k, unquoted(v))).collect())
        })
        .collect()
}

/// Names the app already knows how to describe.
fn tool((name, args): (String, Map<String, Value>)) -> Entry {
    let get = |keys: &[&str]| keys.iter().find_map(|k| args.get(*k).and_then(Value::as_str)).map(|s| cut(s, MAX_OUTPUT)).unwrap_or_default();
    let path = || get(&["AbsolutePath", "TargetFile", "DirectoryPath", "path", "file_path"]);
    let (name, input) = match name.as_str() {
        "run_command" => ("Bash", json!({ "command": get(&["CommandLine", "command"]) })),
        "view_file" | "read_file" | "list_dir" => ("Read", json!({ "file_path": path() })),
        "write_to_file" | "write_file" => ("Write", json!({ "file_path": path() })),
        "replace_file_content" | "multi_replace_file_content" | "edit_file" => ("Edit", json!({ "file_path": path() })),
        "grep_search" | "find_by_name" | "codebase_search" => ("Grep", json!({ "pattern": get(&["Query", "Pattern", "query"]) })),
        "search_web" => ("WebSearch", json!({ "query": get(&["query", "Query"]) })),
        "read_url_content" => ("WebFetch", json!({ "url": get(&["Url", "url"]) })),
        other => (other, trim(&Value::Object(args.clone()))),
    };
    Entry { kind: "tool", text: name.into(), input: Some(input), ..Default::default() }
}

pub fn read(places: &Places, id: &str) -> Result<Conversation, String> {
    // The id becomes part of a path.
    let safe = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let root = places.agy.iter().find(|r| safe && logs(r, id).is_dir()).ok_or("Its conversation isn't on this computer any more.")?;
    Ok(Conversation { entries: entries(steps(root, id).into_values()), last_reply: None, spent: None })
}

fn entries(steps: impl Iterator<Item = Value>) -> Vec<Entry> {
    let mut entries: Vec<Entry> = Vec::new();
    // Results don't say which tool they're from, but they come in the order the tools were asked for.
    let mut waiting: VecDeque<usize> = VecDeque::new();
    for step in steps {
        let content = text(&step, "content");
        let failed = text(&step, "status") == "ERROR";
        match (text(&step, "source"), text(&step, "type")) {
            (_, "USER_INPUT") => {
                waiting.clear();
                let words = asked(content);
                let pictures = step["media"].as_array().map_or(0, Vec::len);
                if !words.is_empty() || pictures > 0 {
                    entries.push(Entry { kind: "user", text: cut(words, MAX_TEXT), pictures, ..Default::default() });
                }
            }
            (_, "PLANNER_RESPONSE") => {
                waiting.clear();
                for (kind, words) in [("thinking", text(&step, "thinking")), ("text", content)] {
                    if !words.trim().is_empty() {
                        entries.push(Entry { kind, text: cut(words, MAX_TEXT), ..Default::default() });
                    }
                }
                for call in calls(&step) {
                    waiting.push_back(entries.len());
                    entries.push(tool(call));
                }
            }
            (_, "CHECKPOINT") => entries.push(Entry { kind: "summary", ..Default::default() }),
            ("MODEL", kind) => {
                let own = calls(&step);
                let at = if own.is_empty() { waiting.pop_front() } else { None };
                let at = at.unwrap_or_else(|| {
                    entries.push(own.into_iter().next().map(tool).unwrap_or_else(|| Entry { kind: "tool", text: kind.to_lowercase().replace('_', " "), ..Default::default() }));
                    entries.len() - 1
                });
                let said = if content.is_empty() { text(&step, "error") } else { content };
                entries[at].output = Some(cut(said, MAX_OUTPUT));
                entries[at].failed = failed;
            }
            _ => {}
        }
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_reads_chats() {
        let root = std::env::temp_dir().join(format!("foresail-agy-{}", std::process::id()));
        let id = "f1e2d3c4-b5a6-4789-9abc-def012345678";
        fs::create_dir_all(logs(&root, id)).unwrap();
        fs::write(logs(&root, id).join("transcript.jsonl"), r#"{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","content":"<USER_REQUEST>\nfix the build\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nx\n</ADDITIONAL_METADATA>"}
{"step_index":1,"source":"SYSTEM","type":"EPHEMERAL_MESSAGE","status":"DONE","content":"hidden"}
{"step_index":2,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","content":"Looking.","thinking":"hm","tool_calls":[{"name":"run_command","args":{"CommandLine":"\"npm test\"","Cwd":"\"C:\\\\here\""}},{"name":"view_file","args":{"AbsolutePath":"C:/here/a.ts"}}]}
{"step_index":3,"source":"MODEL","type":"GENERIC","status":"RUNNING","content":"starting"}
{"step_index":3,"source":"MODEL","type":"GENERIC","status":"ERROR","content":"1 failed"}
{"step_index":4,"source":"MODEL","type":"VIEW_FILE","status":"DONE","content":"short"}
{"step_index":5,"source":"MODEL","type":"EDIT_FILE","status":"DONE","content":"Saved.","tool_calls":[{"tool_name":"edit_file","arguments":"{\"path\":\"a.ts\"}"}]}
{"step_index":6,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","content":"Fixed."}"#).unwrap();
        fs::write(logs(&root, id).join("transcript_full.jsonl"), r#"{"step_index":4,"source":"MODEL","type":"VIEW_FILE","status":"DONE","content":"the whole file"}"#).unwrap();
        let places = Places { agy: vec![root.clone()], ..Default::default() };
        let before = list(&places);
        let db = rusqlite::Connection::open(root.join("conversation_summaries.db")).unwrap();
        db.execute_batch(&format!("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT, parent_conversation_id TEXT); INSERT INTO conversation_summaries VALUES ('{id}', 'Broken build', '[\"file:///c%3A/my%20app\"]', NULL)")).unwrap();
        drop(db);
        let after = list(&places);
        let chat = read(&places, id).unwrap();
        assert!(read(&places, "../brain").is_err());
        fs::remove_dir_all(&root).unwrap();
        assert_eq!((before[0].title.as_str(), before[0].cwd.as_str()), ("fix the build", r"C:\here"));
        assert_eq!((after[0].title.as_str(), after[0].cwd.as_str()), ("Broken build", r"c:\my app"));
        let shown: Vec<String> = chat.entries.iter().map(|e| format!("{} {}{}", e.kind, e.text, e.output.as_ref().map(|o| format!(" -> {o}")).unwrap_or_default())).collect();
        assert_eq!(shown, ["user fix the build", "thinking hm", "text Looking.", "tool Bash -> 1 failed", "tool Read -> the whole file", "tool Edit -> Saved.", "text Fixed."]);
        assert_eq!(chat.entries[3].input.as_ref().unwrap()["command"], "npm test");
        assert!(chat.entries[3].failed && !chat.entries[4].failed);
    }
}
