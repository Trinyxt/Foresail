//! Reads chats from Factory Droid. It keeps one JSONL file and an optional settings file per session under
//! ~/.factory/sessions/<project>/<id>.jsonl. Nothing here writes anything.

use crate::import::{cut, first_line, text_of, trim, Conversation, Entry, Places, Session, MAX_OUTPUT, MAX_TEXT};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
};

fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// Every session JSONL file under ~/.factory/sessions, skipping the btw folder.
fn files(root: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for dir in fs::read_dir(root).into_iter().flatten().flatten() {
        let path = dir.path();
        if !path.is_dir() || dir.file_name().eq_ignore_ascii_case("btw") {
            continue;
        }
        for file in fs::read_dir(path).into_iter().flatten().flatten() {
            let file_path = file.path();
            if file_path.extension().is_some_and(|e| e == "jsonl") && file_path.file_stem().and_then(|s| s.to_str()).is_some_and(safe_id) {
                found.push(file_path);
            }
        }
    }
    found
}

fn settings(jsonl: &Path) -> Value {
    let path = jsonl.with_extension("settings.json");
    fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path).ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

/// What the person wrote, without the notes Droid adds for its agent.
fn user_prompt(raw: &str) -> String {
    raw.split("<system-reminder>")
        .enumerate()
        .map(|(i, part)| if i == 0 { part } else { part.split_once("</system-reminder>").map_or("", |(_, rest)| rest) })
        .collect::<Vec<_>>()
        .join("")
        .trim()
        .to_string()
}

fn summarize_file(path: &Path) -> Option<Session> {
    let id = path.file_stem()?.to_string_lossy().to_string();
    let mut reader = BufReader::new(fs::File::open(path).ok()?);
    let mut buffer = Vec::new();
    let mut title = String::new();
    let mut cwd = String::new();
    let mut fallback_title = String::new();
    let mut has_user = false;
    while reader.read_until(b'\n', &mut buffer).ok()? > 0 {
        if let Ok(line) = serde_json::from_slice::<Value>(&buffer) {
            match text(&line, "type") {
                "session_start" => {
                    if title.is_empty() {
                        title = first_line(text(&line, "title"));
                    }
                    if cwd.is_empty() {
                        cwd = text(&line, "cwd").to_string();
                    }
                }
                "message" if text(&line["message"], "role") == "user" => {
                    let words = user_prompt(&text_of(&line["message"]["content"]));
                    if !words.is_empty() {
                        has_user = true;
                        if fallback_title.is_empty() {
                            fallback_title = first_line(&words);
                        }
                    }
                }
                _ => {}
            }
        }
        buffer.clear();
        if has_user && !cwd.is_empty() && !title.is_empty() {
            break;
        }
    }
    if !has_user {
        return None;
    }
    let meta = settings(path);
    let model = text(&meta, "model").to_string();
    let effort = match text(&meta, "reasoningEffort") {
        "" | "none" => String::new(),
        other => other.to_string(),
    };
    let final_title = if title.is_empty() { fallback_title } else { title };
    Some(Session {
        id,
        title: if final_title.is_empty() { "Untitled chat".into() } else { final_title },
        here: Path::new(&cwd).is_dir(),
        resumable: false,
        loose: cwd.is_empty(),
        cwd,
        at: modified_ms(path),
        archived: false,
        model,
        effort,
        mode: String::new(),
    })
}

pub fn list(places: &Places) -> Vec<Session> {
    files(&places.droid).into_iter().filter_map(|p| summarize_file(&p)).collect()
}

/// Names the app already knows how to describe.
fn tool(name: &str, id: Option<String>, input: Option<&Value>) -> Entry {
    let get = |keys: &[&str]| keys.iter().find_map(|k| input?.get(*k)?.as_str()).map(|s| cut(s, MAX_OUTPUT)).unwrap_or_default();
    let (name, input) = match name {
        "Execute" | "shell" => ("Bash", json!({ "command": get(&["command"]) })),
        "Create" | "write" => ("Write", json!({ "file_path": get(&["file_path", "path"]) })),
        "LS" => ("Read", json!({ "file_path": get(&["directory_path", "path"]) })),
        "FetchUrl" => ("WebFetch", json!({ "url": get(&["url"]) })),
        "Glob" => {
            let pattern = input
                .and_then(|i| i.get("patterns").and_then(Value::as_array))
                .map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| get(&["patterns", "pattern"]));
            ("Glob", json!({ "pattern": cut(&pattern, MAX_OUTPUT) }))
        }
        other => (other, input.map(trim).unwrap_or_else(|| json!({}))),
    };
    Entry { kind: "tool", text: name.into(), id, input: Some(input), ..Default::default() }
}

pub fn read(places: &Places, id: &str) -> Result<Conversation, String> {
    if !safe_id(id) {
        return Err("Its conversation isn't on this computer any more.".into());
    }
    let path = files(&places.droid).into_iter().find(|p| p.file_stem().and_then(|s| s.to_str()) == Some(id)).ok_or("Its conversation isn't on this computer any more.")?;
    let mut reader = BufReader::with_capacity(1 << 20, fs::File::open(path).map_err(|e| e.to_string())?);
    let mut buffer = Vec::new();
    let mut entries: Vec<Entry> = Vec::new();
    let mut results: HashMap<String, (String, bool)> = HashMap::new();
    loop {
        buffer.clear();
        if reader.read_until(b'\n', &mut buffer).map_err(|e| e.to_string())? == 0 {
            break;
        }
        // The last line can be half written if the chat is in use.
        let Ok(line) = serde_json::from_slice::<Value>(&buffer) else { continue };
        match text(&line, "type") {
            "compaction_state" => entries.push(Entry { kind: "summary", ..Default::default() }),
            "message" => {
                let msg = &line["message"];
                let role = text(msg, "role");
                let content = &msg["content"];
                match role {
                    "user" => {
                        if let Value::Array(parts) = content {
                            let mut texts = Vec::new();
                            let mut pictures = 0;
                            for part in parts {
                                match text(part, "type") {
                                    "tool_result" => {
                                        if let Some(tid) = part.get("tool_use_id").and_then(Value::as_str) {
                                            let failed = part.get("is_error").and_then(Value::as_bool).unwrap_or_default();
                                            let out = cut(&text_of(part.get("content").unwrap_or(&Value::Null)), MAX_OUTPUT);
                                            results.insert(tid.to_string(), (out, failed));
                                        }
                                    }
                                    "text" => {
                                        let t = user_prompt(text(part, "text"));
                                        if !t.is_empty() {
                                            texts.push(t);
                                        }
                                    }
                                    "image" => pictures += 1,
                                    _ => {}
                                }
                            }
                            let joined = cut(&texts.join("\n\n"), MAX_TEXT);
                            if !joined.trim().is_empty() || pictures > 0 {
                                entries.push(Entry { kind: "user", text: joined, pictures, ..Default::default() });
                            }
                        } else if let Some(s) = content.as_str() {
                            let words = user_prompt(s);
                            if !words.is_empty() {
                                entries.push(Entry { kind: "user", text: cut(&words, MAX_TEXT), ..Default::default() });
                            }
                        }
                    }
                    "assistant" => {
                        if let Value::Array(parts) = content {
                            for part in parts {
                                match text(part, "type") {
                                    "text" => {
                                        let t = text(part, "text");
                                        if !t.trim().is_empty() {
                                            entries.push(Entry { kind: "text", text: cut(t, MAX_TEXT), ..Default::default() });
                                        }
                                    }
                                    "thinking" => {
                                        let t = text(part, "thinking");
                                        if !t.trim().is_empty() {
                                            entries.push(Entry { kind: "thinking", text: cut(t, MAX_TEXT), ..Default::default() });
                                        }
                                    }
                                    "tool_use" => {
                                        let name = text(part, "name");
                                        let tid = part.get("id").and_then(Value::as_str).map(String::from);
                                        entries.push(tool(name, tid, part.get("input")));
                                    }
                                    _ => {}
                                }
                            }
                        } else if let Some(s) = content.as_str() {
                            if !s.trim().is_empty() {
                                entries.push(Entry { kind: "text", text: cut(s, MAX_TEXT), ..Default::default() });
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
    for entry in &mut entries {
        if let Some((output, failed)) = entry.id.as_ref().and_then(|tid| results.get(tid)) {
            entry.output = Some(output.clone());
            entry.failed = *failed;
        }
    }
    Ok(Conversation { entries, last_reply: None, spent: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_reads_chats() {
        let root = std::env::temp_dir().join(format!("foresail-droid-{}", std::process::id()));
        let dir = root.join("-C-projects-app");
        let btw = root.join("btw");
        let id = "23a5a29d-d664-43ae-81ad-e351c7c733e4";
        let btw_id = "8fa512b0-a826-4478-bd76-14fc31d8b86e";
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(&btw).unwrap();
        let sample = format!(
            r#"{{"type":"session_start","id":"{id}","title":"Fix the build\nextra details","cwd":"C:\\projects\\app"}}
{{"type":"message","id":"m1","message":{{"role":"user","content":[{{"type":"text","text":"<system-reminder>hidden</system-reminder>"}},{{"type":"text","text":"please fix it"}}]}}}}
{{"type":"message","id":"m2","message":{{"role":"assistant","content":[{{"type":"thinking","thinking":"hm"}},{{"type":"text","text":"Checking."}},{{"type":"tool_use","id":"t1","name":"Execute","input":{{"command":"npm test"}}}},{{"type":"tool_use","id":"t2","name":"Create","input":{{"file_path":"a.ts","content":"x"}}}}]}}}}
{{"type":"message","id":"m3","message":{{"role":"user","content":[{{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"1 failed"}},{{"type":"tool_result","tool_use_id":"t2","is_error":false,"content":[{{"type":"text","text":"created"}}]}}]}}}}
{{"type":"compaction_state","summaryText":"summary"}}
{{"type":"message","id":"m4","message":{{"role":"assistant","content":[{{"type":"text","text":"Done."}}]}}}}"#
        );
        fs::write(dir.join(format!("{id}.jsonl")), sample).unwrap();
        fs::write(dir.join(format!("{id}.settings.json")), r#"{"model":"custom:test-model","reasoningEffort":"high"}"#).unwrap();
        fs::write(btw.join(format!("{btw_id}.jsonl")), r#"{"type":"session_start","id":"x","title":"btw","cwd":"C:\\projects\\app"}"#).unwrap();

        let places = Places { droid: root.clone(), ..Default::default() };
        let list = list(&places);
        let chat = read(&places, id).unwrap();
        let bad = read(&places, "../btw");
        fs::remove_dir_all(&root).unwrap();

        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "Fix the build");
        assert_eq!(list[0].cwd, r"C:\projects\app");
        assert_eq!(list[0].model, "custom:test-model");
        assert_eq!(list[0].effort, "high");
        assert!(!list[0].resumable);
        assert!(bad.is_err());

        let shown: Vec<String> = chat.entries.iter().map(|e| format!("{} {}{}", e.kind, e.text, e.output.as_ref().map(|o| format!(" -> {o}")).unwrap_or_default())).collect();
        assert_eq!(
            shown,
            [
                "user please fix it",
                "thinking hm",
                "text Checking.",
                "tool Bash -> 1 failed",
                "tool Write -> created",
                "summary ",
                "text Done.",
            ]
        );
        assert_eq!(chat.entries[3].input.as_ref().unwrap()["command"], "npm test");
        assert!(chat.entries[3].failed && !chat.entries[4].failed);
    }
}
