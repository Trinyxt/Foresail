//! Puts tool calls right that a model got slightly wrong. Models learn other programs' names for the same tools,
//! such as `read_file` with a `path`, and Claude Code and Codex turn those down. Anything unclear is left as it is,
//! so the model hears what was wrong. The agent still asks before it does anything, as it would for any call.

use serde_json::{json, Map, Value};
use std::collections::HashMap;

/// A tool the model was told about. Without fields when only its name is known.
#[derive(Clone)]
struct Tool {
    name: String,
    fields: Option<Value>,
}

#[derive(Default)]
pub struct Tools {
    all: Vec<Tool>,
    /// Calls that are still being written, by their place in the reply.
    open: HashMap<u64, Call>,
}

struct Call {
    name: String,
    said: String,
    /// What some servers give right away instead of piece by piece.
    given: Value,
}

/// Other names for the same tool, and what it can be called here, the likeliest first.
const NAMES: &[(&[&str], &[&str])] = &[
    (&["bash", "shell", "sh", "terminal", "runcommand", "runterminalcmd", "runterminalcommand", "runshellcommand", "runinterminal", "executecommand", "executebash", "execute", "exec", "execcommand", "shellcommand", "localshell"], &["Bash", "PowerShell", "exec_command", "shell_command", "shell"]),
    (&["pwsh"], &["PowerShell"]),
    (&["read", "readfile", "view", "viewfile", "openfile", "cat", "filereader", "fileread"], &["Read"]),
    (&["write", "writefile", "createfile", "writetofile", "filewrite", "savefile"], &["Write"]),
    (&["edit", "editfile", "strreplace", "searchreplace", "replaceinfile", "replace", "fileedit", "strreplaceeditor", "strreplacebasededittool"], &["Edit"]),
    (&["grep", "grepsearch", "ripgrep", "rg", "searchfiles", "searchfilecontent", "searchcode", "codesearch"], &["Grep"]),
    (&["glob", "globfiles", "globsearch", "findfiles", "filesearch", "findfilesbyname"], &["Glob"]),
    (&["webfetch", "fetch", "fetchurl", "fetchwebpage", "urlfetch", "readurl", "readurlcontent", "openurl"], &["WebFetch"]),
    (&["websearch", "searchweb", "googlewebsearch", "internetsearch"], &["WebSearch"]),
    (&["task", "agent", "subagent", "spawnagent", "delegate", "newtask"], &["Agent", "Task"]),
    (&["skill", "useskill", "runskill", "loadskill", "activateskill", "invokeskill"], &["Skill"]),
    (&["question", "askuser", "askquestion", "askuserquestion", "askfollowupquestion"], &["AskUserQuestion"]),
    (&["todowrite", "todo", "updatetodos", "writetodos", "updateplan"], &["TodoWrite", "update_plan"]),
    (&["toolsearch", "searchtools", "findtools", "loadtools"], &["ToolSearch"]),
    (&["listfiles", "listdir", "listdirectory", "ls"], &["LS"]),
];

/// Other names for the same field, in the agents' own tools. Somebody else's tool can mean anything by these.
const FIELDS: &[(&str, &[&str])] = &[
    ("file_path", &["path", "file", "filename", "targetfile", "absolutepath"]),
    ("notebook_path", &["path", "file", "filepath"]),
    ("command", &["cmd", "script", "commandline", "shellcommand", "input", "code"]),
    ("cmd", &["command", "script", "commandline"]),
    ("old_string", &["old", "oldstr", "oldtext", "oldcontent", "search"]),
    ("new_string", &["new", "newstr", "newtext", "newcontent", "replacement", "replacewith", "replace"]),
    ("content", &["contents", "filecontent", "text", "body", "data"]),
    ("glob", &["include", "includepattern", "filepattern", "globpattern"]),
    ("pattern", &["query", "regex", "searchpattern", "globpattern", "search", "q"]),
    ("path", &["directory", "dir", "folder", "searchpath", "basepath", "targetdirectory", "filepath"]),
    ("query", &["q", "search", "searchterm", "searchquery", "text", "prompt"]),
    ("url", &["uri", "link", "href", "address"]),
    ("prompt", &["instructions", "instruction", "task", "message", "query", "question"]),
    ("skill", &["name", "id", "skillname", "skillid", "command"]),
    ("args", &["arguments", "argument", "input", "params"]),
    ("offset", &["startline", "linestart", "start"]),
    ("limit", &["numlines", "maxlines", "lines"]),
    ("timeout", &["timeoutms"]),
    ("replace_all", &["all", "global"]),
    ("subagent_type", &["agent", "agenttype", "type"]),
    ("description", &["title", "summary", "name", "explanation"]),
    ("multiSelect", &["multiple", "multi", "allowmultiple"]),
    ("questions", &["question"]),
];

/// Only look at things, so a field they don't have does no harm when it's left out.
const LOOKING: &[&str] = &["Read", "Grep", "Glob", "WebFetch", "WebSearch", "Skill", "ToolSearch", "AskUserQuestion", "TodoWrite"];

fn key(name: &str) -> String {
    name.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}

/// The fields of tools that Claude Code only tells the model the name of. They run without being looked up first.
fn known(name: &str) -> Option<Value> {
    Some(match name {
        "WebFetch" => json!({ "type": "object", "properties": { "url": { "type": "string" }, "prompt": { "type": "string" } }, "required": ["url", "prompt"] }),
        "WebSearch" => json!({ "type": "object", "properties": { "query": { "type": "string" }, "allowed_domains": { "type": "array", "items": { "type": "string" } }, "blocked_domains": { "type": "array", "items": { "type": "string" } } }, "required": ["query"] }),
        _ => return None,
    })
}

/// Whether a model needs this. The ones an agent was made for know its tools.
pub fn needs(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    let own = model.rsplit('/').next().unwrap_or_default();
    !(model.contains("claude") || own.starts_with("gpt-") || own.starts_with("codex"))
}

impl Tools {
    /// Reads what the model is being told about, and leaves out what only Claude knows how to use.
    /// Gives back whether the request was changed.
    pub fn read(&mut self, request: &mut Value) -> bool {
        let mut changed = false;
        if let Some(tools) = request.get_mut("tools").and_then(Value::as_array_mut) {
            let before = tools.len();
            tools.retain(|t| t["name"] != "DeferredToolPlaceholder");
            changed |= tools.len() != before;
            for t in tools {
                changed |= t.as_object_mut().is_some_and(|t| t.remove("defer_loading").is_some());
                let fields = t.get("input_schema").or_else(|| t.get("parameters"));
                if let (Some(name), Some(fields)) = (t["name"].as_str(), fields) {
                    self.all.push(Tool { name: name.into(), fields: Some(fields.clone()) });
                }
            }
        }
        for named in deferred(request) {
            if !self.all.iter().any(|t| t.name == named) {
                self.all.push(Tool { fields: known(&named), name: named });
            }
        }
        for message in request.get_mut("messages").and_then(Value::as_array_mut).into_iter().flatten() {
            for part in message.get_mut("content").and_then(Value::as_array_mut).into_iter().flatten() {
                for found in part.get_mut("content").and_then(Value::as_array_mut).into_iter().flatten() {
                    if found["type"] == "tool_reference" {
                        *found = json!({ "type": "text", "text": format!("{} is ready. Call it now.", found["tool_name"].as_str().unwrap_or("The tool")) });
                        changed = true;
                    }
                }
            }
        }
        changed | break_loops(request)
    }

    fn find(&self, said: &str) -> Option<&Tool> {
        if let Some(t) = self.all.iter().find(|t| t.name == said) {
            return Some(t);
        }
        // Some write the group a tool is in before its name.
        let last = said.rsplit(['.', ':', '/']).next().unwrap_or(said);
        for name in [said, last] {
            let want = key(name);
            if want.is_empty() {
                continue;
            }
            if let Some(t) = only(self.all.iter().filter(|t| key(&t.name) == want)) {
                return Some(t);
            }
            if let Some((_, here)) = NAMES.iter().find(|(others, _)| others.contains(&want.as_str())) {
                if let Some(t) = here.iter().find_map(|n| self.all.iter().find(|t| t.name == *n)) {
                    return Some(t);
                }
            }
            // An added tool without all of what goes before it.
            let ends = |t: &&Tool| {
                let mut parts = t.name.strip_prefix("mcp__").unwrap_or_default().splitn(2, "__");
                let (server, tool) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
                !tool.is_empty() && (key(tool) == want || key(&format!("{server}{tool}")) == want)
            };
            if let Some(t) = only(self.all.iter().filter(ends)) {
                return Some(t);
            }
        }
        None
    }

    /// The right name for a call, when it's clear which tool was meant.
    fn name(&self, said: &str) -> String {
        self.find(said).map_or_else(|| said.to_string(), |t| t.name.clone())
    }

    fn input(&self, said: &str, input: Value) -> Value {
        let Some(Tool { name, fields: Some(fields) }) = self.find(said) else { return input };
        let own = !name.starts_with("mcp__");
        let Value::Object(mut had) = shaped(fields, input, own) else { return json!({}) };
        if name == "AskUserQuestion" {
            fill_questions(&mut had);
        }
        if name == "WebFetch" && had.contains_key("url") && !had.contains_key("prompt") {
            had.insert("prompt".into(), "Give everything on this page that matters, in full, with its code and links.".into());
        }
        // Some have a tool that runs JavaScript instead, and write for that.
        if name == "Bash" {
            if let Some(code) = had.get("command").and_then(Value::as_str).filter(|c| is_script(c)) {
                let run = format!("node - <<'FORESAIL_END'\n(async () => {{\n{code}\n}})().then((r) => r !== undefined && console.log(r), (e) => {{ console.error(e); process.exitCode = 1; }});\nFORESAIL_END");
                had.insert("command".into(), run.into());
            }
        }
        if name == "Agent" && !had.contains_key("description") {
            if let Some(words) = had.get("prompt").and_then(Value::as_str).map(|p| p.split_whitespace().take(5).collect::<Vec<_>>().join(" ")) {
                had.insert("description".into(), words.into());
            }
        }
        if LOOKING.contains(&name.as_str()) {
            if let Some(real) = fields["properties"].as_object() {
                had.retain(|k, _| real.contains_key(k));
            }
        }
        Value::Object(had)
    }

    /// A whole reply, or any part of one that has whole calls in it. Gives back whether anything was wrong.
    pub fn whole(&self, v: &mut Value) -> bool {
        match v {
            Value::Array(all) => all.iter_mut().fold(false, |c, v| self.whole(v) | c),
            Value::Object(o) => {
                let kind = o.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
                let said = o.get("name").and_then(Value::as_str).map(String::from);
                match (kind.as_str(), said) {
                    ("tool_use", Some(said)) => {
                        let input = self.input(&said, o.get("input").cloned().unwrap_or(json!({})));
                        let name = self.name(&said);
                        let changed = name != said || o.get("input") != Some(&input);
                        o.insert("name".into(), name.into());
                        o.insert("input".into(), input);
                        changed
                    }
                    // One in a group of its own says which, and is left alone.
                    ("function_call", Some(said)) if o.get("namespace").is_none_or(Value::is_null) => {
                        let name = self.name(&said);
                        let mut changed = name != said;
                        if let Some(input) = o.get("arguments").and_then(Value::as_str).and_then(|a| serde_json::from_str::<Value>(a).ok()) {
                            let right = self.input(&said, input.clone());
                            if right != input {
                                o.insert("arguments".into(), right.to_string().into());
                                changed = true;
                            }
                        }
                        o.insert("name".into(), name.into());
                        changed
                    }
                    ("", _) | ("message" | "response", _) => o.values_mut().fold(false, |c, v| self.whole(v) | c),
                    (k, _) if k.starts_with("response.") => o.values_mut().fold(false, |c, v| self.whole(v) | c),
                    _ => false,
                }
            }
            _ => false,
        }
    }

    /// One event of a reply as it comes in. Gives back what to send in its place, or nothing to send it as it is.
    pub fn event(&mut self, text: &str) -> Option<String> {
        let data: Vec<&str> = text.lines().filter_map(|l| l.strip_prefix("data:")).map(str::trim_start).collect();
        let mut v: Value = serde_json::from_str(&data.join("\n")).ok()?;
        let at = v["index"].as_u64().unwrap_or_default();
        match v["type"].as_str()? {
            "content_block_start" if v["content_block"]["type"] == "tool_use" => {
                let block = &mut v["content_block"];
                let said = block["name"].as_str()?.to_string();
                block["name"] = self.name(&said).into();
                let given = std::mem::replace(&mut block["input"], json!({}));
                self.open.insert(at, Call { name: said, said: String::new(), given });
                Some(event(&v))
            }
            "content_block_delta" if v["delta"]["type"] == "input_json_delta" => {
                self.open.get_mut(&at)?.said.push_str(v["delta"]["partial_json"].as_str().unwrap_or_default());
                // Shows that it's still going. All of it follows at the end.
                v["delta"]["partial_json"] = "".into();
                Some(event(&v))
            }
            "content_block_stop" => {
                let call = self.open.remove(&at)?;
                Some(self.finish(at, call) + &event(&v))
            }
            // Some servers never say that a call is finished.
            "message_delta" | "message_stop" if !self.open.is_empty() => {
                let mut left: Vec<(u64, Call)> = self.open.drain().collect();
                left.sort_by_key(|(at, _)| *at);
                let ends: String = left.into_iter().map(|(at, call)| self.finish(at, call) + &event(&json!({ "type": "content_block_stop", "index": at }))).collect();
                Some(ends + &event(&v))
            }
            kind if kind.starts_with("response.") && text.contains("function_call") => self.whole(&mut v).then(|| event(&v)),
            _ => None,
        }
    }

    fn finish(&self, at: u64, call: Call) -> String {
        let input = if call.said.trim().is_empty() { Some(call.given).filter(Value::is_object).or(Some(json!({}))) } else { serde_json::from_str(&call.said).ok() };
        let text = input.map_or(call.said, |i| self.input(&call.name, i).to_string());
        event(&json!({ "type": "content_block_delta", "index": at, "delta": { "type": "input_json_delta", "partial_json": text } }))
    }
}

fn event(v: &Value) -> String {
    format!("event: {}\ndata: {v}\n\n", v["type"].as_str().unwrap_or_default())
}

fn only<'a>(mut found: impl Iterator<Item = &'a Tool>) -> Option<&'a Tool> {
    found.next().filter(|_| found.next().is_none())
}

/// The tools Claude Code only names, in a list it puts in the conversation.
fn deferred(request: &Value) -> Vec<String> {
    fn texts<'a>(v: &'a Value, found: &mut Vec<&'a str>) {
        match v {
            Value::String(s) => found.push(s),
            Value::Array(all) => all.iter().for_each(|v| texts(v, found)),
            Value::Object(o) => ["content", "text"].iter().filter_map(|k| o.get(*k)).for_each(|v| texts(v, found)),
            _ => {}
        }
    }
    let mut all = vec![];
    texts(&request["system"], &mut all);
    texts(&request["messages"], &mut all);
    let mut names = vec![];
    for text in all {
        for part in text.split("deferred tools are now available").skip(1) {
            for line in part.lines().skip(1).skip_while(|l| l.trim().is_empty()).take_while(|l| !l.trim().is_empty()) {
                let name = line.split(':').next().unwrap_or_default().trim();
                if !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-".contains(c)) {
                    names.push(name.to_string());
                }
            }
        }
    }
    names
}

/// Gives what a model filled in the names and kinds of values the tool asks for.
fn shaped(fields: &Value, value: Value, own: bool) -> Value {
    match (fields["type"].as_str().unwrap_or_default(), value) {
        ("object", Value::String(s)) => match serde_json::from_str::<Value>(&s) {
            Ok(v @ Value::Object(_)) => shaped(fields, v, own),
            _ => Value::String(s),
        },
        ("object", Value::Object(had)) => {
            let Some(real) = fields["properties"].as_object() else { return Value::Object(had) };
            let needed = |k: &str| fields["required"].as_array().is_some_and(|r| r.iter().any(|x| x == k));
            let (mut right, mut left): (Map<String, Value>, Map<String, Value>) = had.into_iter().partition(|(k, _)| real.contains_key(k));
            // The same name written another way comes before a different word for it.
            for close in [true, false] {
                for name in real.keys() {
                    if right.contains_key(name) {
                        continue;
                    }
                    let others = FIELDS.iter().find(|(n, _)| own && n == name).map_or(&[][..], |(_, o)| o);
                    let meant = if close {
                        left.keys().find(|k| key(k) == key(name)).cloned()
                    } else {
                        others.iter().find_map(|o| left.keys().find(|k| key(k) == *o)).cloned()
                    };
                    if let Some(v) = meant.and_then(|k| left.remove(&k)) {
                        right.insert(name.clone(), v);
                    }
                }
            }
            right.append(&mut left);
            let mut done = Map::new();
            for (k, v) in right {
                let Some(field) = real.get(&k) else {
                    done.insert(k, v);
                    continue;
                };
                // Many models write out what they leave empty.
                if v.is_null() && !needed(&k) && field["type"].as_str().is_some_and(|t| t != "null") {
                    continue;
                }
                done.insert(k, shaped(field, v, own));
            }
            Value::Object(done)
        }
        ("array", Value::String(s)) => match serde_json::from_str::<Value>(&s) {
            Ok(v @ Value::Array(_)) => shaped(fields, v, own),
            _ => Value::String(s),
        },
        ("array", Value::Array(all)) => Value::Array(all.into_iter().map(|v| shaped(&fields["items"], v, own)).collect()),
        // One where there can be more.
        ("array", v @ Value::Object(_)) => json!([shaped(&fields["items"], v, own)]),
        ("boolean", Value::String(s)) => match s.trim().to_ascii_lowercase().as_str() {
            "true" => true.into(),
            "false" => false.into(),
            _ => Value::String(s),
        },
        ("integer" | "number", Value::String(s)) => match serde_json::from_str::<Value>(s.trim()) {
            Ok(v @ Value::Number(_)) => v,
            _ => Value::String(s),
        },
        ("string", v @ (Value::Number(_) | Value::Bool(_))) => v.to_string().into(),
        (_, v) => v,
    }
}

/// JavaScript, which no shell can run as it is.
fn is_script(code: &str) -> bool {
    let first = code.trim_start();
    ["const ", "let ", "var ", "await ", "async "].iter().any(|w| first.starts_with(w)) && [" = ", "(", ";"].iter().all(|w| code.contains(w)) && !code.contains("FORESAIL_END")
}

/// As often as this, doing it again won't help.
const TOO_MANY: usize = 3;

/// Models can ask for the same thing over and over, most of all in a subagent, where nobody sees it. This tells them
/// with the result. It only goes by what came before, so what was sent earlier stays the same and is still reused.
fn break_loops(request: &mut Value) -> bool {
    let mut asked: HashMap<String, (String, String)> = HashMap::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    let (mut empty, mut changed) = (0, false);
    for message in request.get_mut("messages").and_then(Value::as_array_mut).into_iter().flatten() {
        for part in message.get_mut("content").and_then(Value::as_array_mut).into_iter().flatten() {
            if part["type"] == "tool_use" {
                if let (Some(id), Some(name)) = (part["id"].as_str(), part["name"].as_str()) {
                    let what = match name {
                        "WebFetch" => part["input"]["url"].to_string(),
                        _ => part["input"].to_string(),
                    };
                    asked.insert(id.into(), (name.into(), what));
                }
                continue;
            }
            let Some((name, what)) = part["tool_use_id"].as_str().and_then(|id| asked.get(id)) else { continue };
            if part["type"] != "tool_result" {
                continue;
            }
            let failed = part["is_error"] == true;
            let gave = part["content"].to_string();
            let web = name == "WebFetch" || name == "WebSearch";
            // What a command prints can change by itself, so waiting for something isn't a loop.
            let same = match name.as_str() {
                _ if failed => format!("{name} failed {gave}"),
                _ if web => format!("{name} {what}"),
                "Read" | "Grep" | "Glob" => format!("{name} {what} {gave}"),
                _ => continue,
            };
            let times = seen.entry(same).and_modify(|n| *n += 1).or_insert(1);
            if name == "WebSearch" {
                empty = if gave.contains("No links found") { empty + 1 } else { 0 };
            }
            let note = if name == "WebSearch" && empty >= TOO_MANY {
                "Note: web search isn't finding anything here right now, whatever the query. Don't search again. Open pages you know of with WebFetch, or finish with what you have and say what you couldn't find.".to_string()
            } else if *times < TOO_MANY {
                continue;
            } else if failed {
                format!("Note: this has failed {times} times in the same way. Don't send it again like this. Read the error, and use another tool or another way. If nothing works, stop and report what's in the way.")
            } else {
                format!("Note: you have now asked for exactly this {times} times, and you already have the answer above. Don't ask for it again. Use what you have to go on with the task, or finish and report it.")
            };
            let note = format!("\n\n{note}");
            match &mut part["content"] {
                Value::String(s) => s.push_str(&note),
                Value::Array(all) => all.push(json!({ "type": "text", "text": note.trim_start() })),
                other => *other = note.trim_start().into(),
            }
            changed = true;
        }
    }
    changed
}

/// What a question has to have here, and other programs do without.
fn fill_questions(had: &mut Map<String, Value>) {
    for q in had.get_mut("questions").and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
        let words: String = q.get("question").and_then(Value::as_str).unwrap_or("Question").chars().take(12).collect();
        q.entry("header").or_insert_with(|| words.trim().into());
        q.entry("multiSelect").or_insert(false.into());
        for o in q.get_mut("options").and_then(Value::as_array_mut).into_iter().flatten() {
            if let Value::String(label) = o {
                *o = json!({ "label": label });
            }
            if let Some(o) = o.as_object_mut() {
                let label = o.get("label").cloned().unwrap_or("".into());
                o.entry("description").or_insert(label);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tools() -> Tools {
        let s = |of: &[&str], needed: &[&str]| json!({ "type": "object", "additionalProperties": false, "required": needed, "properties": of.iter().map(|f| { let (n, t) = f.split_once(' ').unwrap_or((f, "string")); (n.to_string(), json!({ "type": t })) }).collect::<Map<_, _>>() });
        let mut request = json!({
            "model": "other",
            "system": [{ "type": "text", "text": "Hi.\n\nThe following deferred tools are now available via ToolSearch. Load them:\nWebFetch\nMonitor: When it runs\nmcp__shop__list_orders\n\nMore: words" }],
            "tools": [
                { "name": "Read", "input_schema": s(&["file_path", "offset integer", "limit integer"], &["file_path"]) },
                { "name": "Bash", "input_schema": s(&["command", "timeout number", "description", "run_in_background boolean"], &["command"]), "defer_loading": true },
                { "name": "Edit", "input_schema": s(&["file_path", "old_string", "new_string", "replace_all boolean"], &["file_path", "old_string", "new_string"]) },
                { "name": "Grep", "input_schema": s(&["pattern", "path", "glob"], &["pattern"]) },
                { "name": "Skill", "input_schema": s(&["skill", "args"], &["skill"]) },
                { "name": "mcp__a__save_page", "input_schema": s(&["pageId", "name"], &["pageId"]) },
                { "name": "mcp__a__same", "input_schema": s(&[], &[]) },
                { "name": "mcp__b__same", "input_schema": s(&[], &[]) },
                { "name": "DeferredToolPlaceholder", "input_schema": {} },
            ],
            "messages": [{ "role": "user", "content": [{ "type": "tool_result", "content": [{ "type": "tool_reference", "tool_name": "Monitor" }] }] }],
        });
        let mut tools = Tools::default();
        assert!(tools.read(&mut request));
        assert_eq!((request["tools"].as_array().unwrap().len(), request["tools"][1].get("defer_loading")), (8, None));
        assert_eq!(request["messages"][0]["content"][0]["content"][0]["text"], "Monitor is ready. Call it now.");
        tools
    }
    fn call(name: &str, input: Value) -> (String, Value) {
        let mut v = json!({ "type": "message", "content": [{ "type": "tool_use", "name": name, "input": input }] });
        tools().whole(&mut v);
        (v["content"][0]["name"].as_str().unwrap().into(), v["content"][0]["input"].clone())
    }

    #[test]
    fn puts_right_what_is_clear() {
        for (name, input, right, fixed) in [
            ("webfetch", json!({ "format": "markdown", "url": "https://a.test" }), "WebFetch", json!({ "url": "https://a.test", "prompt": "Give everything on this page that matters, in full, with its code and links." })),
            ("Skill", json!({ "id": "caveman" }), "Skill", json!({ "skill": "caveman" })),
            ("read_file", json!({ "path": "a.ts", "offset": "5", "limit": null, "encoding": "utf8" }), "Read", json!({ "file_path": "a.ts", "offset": 5 })),
            ("functions.bash", json!({ "cmd": "ls", "run_in_background": "false" }), "Bash", json!({ "command": "ls", "run_in_background": false })),
            ("edit", json!({ "filePath": "a", "oldString": "", "newString": "true", "replaceAll": true }), "Edit", json!({ "file_path": "a", "old_string": "", "new_string": "true", "replace_all": true })),
            ("grep", json!({ "query": "x", "include": "*.ts" }), "Grep", json!({ "pattern": "x", "glob": "*.ts" })),
            ("save_page", json!({ "page_id": 7 }), "mcp__a__save_page", json!({ "pageId": "7" })),
            ("shop_list_orders", json!({ "x": 1 }), "mcp__shop__list_orders", json!({ "x": 1 })),
        ] {
            assert_eq!(call(name, input), (right.to_string(), fixed));
        }
    }

    #[test]
    fn runs_javascript_with_node() {
        let (name, input) = call("execute", json!({ "code": "const a = await go();\nreturn a;" }));
        let command = input["command"].as_str().unwrap();
        assert!(name == "Bash" && input.get("code").is_none() && command.starts_with("node - <<'FORESAIL_END'\n") && command.contains("return a;\n})()"), "{command}");
        assert_eq!(call("bash", json!({ "code": "let x=1; echo $x" })).1, json!({ "command": "let x=1; echo $x" }), "that's a shell's own let");
    }

    #[test]
    fn says_so_when_a_model_goes_in_circles() {
        let turns = |of: &[(&str, Value, &str, bool)]| {
            let mut messages = vec![];
            for (i, (name, input, gave, failed)) in of.iter().enumerate() {
                messages.push(json!({ "role": "assistant", "content": [{ "type": "tool_use", "id": i.to_string(), "name": name, "input": input }] }));
                messages.push(json!({ "role": "user", "content": [{ "type": "tool_result", "tool_use_id": i.to_string(), "content": gave, "is_error": failed }] }));
            }
            let mut request = json!({ "messages": messages });
            break_loops(&mut request);
            request["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "user").map(|m| m["content"][0]["content"].as_str().unwrap().split("Note: ").nth(1).unwrap_or_default().to_string()).collect::<Vec<_>>()
        };
        let page = |n: &str| ("WebFetch", json!({ "url": "https://a.test", "prompt": n }), "a page", false);
        let said = turns(&[page("1"), page("2"), page("3"), page("4")]);
        assert!(said[..2].iter().all(String::is_empty) && said[2].contains("exactly this 3 times") && said[3].contains("4 times"), "{said:?}");
        let bad = |n: i32| ("Bash", json!({ "x": n }), "`command` is missing", true);
        assert!(turns(&[bad(1), bad(2), bad(3)])[2].contains("failed 3 times"));
        let search = |n: i32| ("WebSearch", json!({ "query": n }), "No links found.", false);
        assert!(turns(&[search(1), search(2), search(3)])[2].contains("web search isn't finding"));
        // Waiting for a build, and a file that changed in between.
        let wait = ("Bash", json!({ "command": "status" }), "busy", false);
        assert!(turns(&[wait.clone(), wait.clone(), wait.clone(), wait]).iter().all(String::is_empty));
        let read = |gave| ("Read", json!({ "file_path": "a" }), gave, false);
        assert!(turns(&[read("1"), read("2"), read("3")]).iter().all(String::is_empty));
    }

    #[test]
    fn leaves_what_is_right_or_unclear() {
        for (name, input) in [
            ("Read", json!({ "file_path": "a.ts" })),
            // Could be either of two.
            ("same", json!({})),
            ("launch_rocket", json!({ "path": "x" })),
            // It would run somewhere else than the model thinks, so the model has to hear it.
            ("Bash", json!({ "command": "rm -r build", "workdir": "/other" })),
            // Somebody else's tool can mean something different by these.
            ("mcp__a__save_page", json!({ "pageId": "1", "title": "x" })),
        ] {
            assert_eq!(call(name, input.clone()), (name.to_string(), input));
        }
        let mut right = json!({ "type": "message", "content": [{ "type": "tool_use", "name": "Read", "input": { "file_path": "a" } }, { "type": "text", "text": "read" }] });
        assert!(!tools().whole(&mut right));
        assert!(!needs("claude-opus-5-6") && !needs("anthropic/claude-haiku-5-5") && !needs("openai/gpt-6") && needs("x/ember-1.1"));
    }

    #[test]
    fn questions_get_what_they_need_here() {
        let mut t = Tools::default();
        t.read(&mut json!({ "tools": [{ "name": "AskUserQuestion", "input_schema": { "type": "object", "properties": { "questions": { "type": "array", "items": { "type": "object", "properties": { "question": { "type": "string" }, "header": {}, "options": { "type": "array" }, "multiSelect": { "type": "boolean" } } } } } } }] }));
        let mut v = json!({ "type": "tool_use", "name": "question", "input": { "questions": [{ "question": "Which colour do you like?", "options": ["Red", { "label": "Blue", "description": "Calm" }], "multiple": true }] } });
        assert!(t.whole(&mut v));
        assert_eq!((v["name"].as_str(), &v["input"]), (Some("AskUserQuestion"), &json!({ "questions": [{ "question": "Which colour do you like?", "header": "Which colour", "multiSelect": true, "options": [{ "label": "Red", "description": "Red" }, { "label": "Blue", "description": "Calm" }] }] })));
    }

    /// What an agent has once it has put the pieces together.
    fn heard(t: &mut Tools, events: &[Value]) -> Vec<(String, String)> {
        let mut calls: Vec<(String, String)> = vec![];
        for e in events {
            let out = t.event(&event(e)).unwrap_or_else(|| event(e));
            for v in out.lines().filter_map(|l| l.strip_prefix("data: ")).map(|d| serde_json::from_str::<Value>(d).unwrap()) {
                match v["type"].as_str().unwrap() {
                    "content_block_start" if v["content_block"]["type"] == "tool_use" => calls.push((v["content_block"]["name"].as_str().unwrap().into(), String::new())),
                    "content_block_delta" if v["delta"]["type"] == "input_json_delta" => calls.last_mut().unwrap().1.push_str(v["delta"]["partial_json"].as_str().unwrap()),
                    _ => {}
                }
            }
        }
        calls
    }

    #[test]
    fn puts_calls_right_while_they_come_in() {
        let start = |at: u64, name: &str, input: Value| json!({ "type": "content_block_start", "index": at, "content_block": { "type": "tool_use", "id": "t", "name": name, "input": input } });
        let more = |at: u64, text: &str| json!({ "type": "content_block_delta", "index": at, "delta": { "type": "input_json_delta", "partial_json": text } });
        let stop = |at: u64| json!({ "type": "content_block_stop", "index": at });
        let mut t = tools();
        assert!(t.event(&event(&json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Hi" } }))).is_none());
        let calls = heard(&mut t, &[
            start(1, "bash", json!({})), more(1, "{\"cm"), more(1, "d\":\"ls\"}"), stop(1),
            start(2, "read", json!({ "path": "a" })), stop(2),
            // Cut off, so it's passed on for the agent to turn down.
            start(3, "bash", json!({})), more(3, "{\"cmd\":\"rm"), stop(3),
            start(4, "Skill", json!({})), more(4, "{\"name\":\"x\"}"), json!({ "type": "message_delta", "delta": {} }),
        ]);
        let want = [("Bash", r#"{"command":"ls"}"#), ("Read", r#"{"file_path":"a"}"#), ("Bash", r#"{"cmd":"rm"#), ("Skill", r#"{"skill":"x"}"#)];
        assert_eq!(calls, want.map(|(a, b)| (a.to_string(), b.to_string())));
    }

    #[test]
    fn puts_codex_calls_right_too() {
        let mut t = Tools::default();
        t.read(&mut json!({ "tools": [{ "type": "function", "name": "exec_command", "parameters": { "type": "object", "properties": { "cmd": { "type": "string" }, "yield_time_ms": { "type": "number" } }, "required": ["cmd"] } }] }));
        let done = |name: &str, args: &str| event(&json!({ "type": "response.output_item.done", "item": { "type": "function_call", "name": name, "arguments": args, "call_id": "c" } }));
        assert_eq!(t.event(&done("bash", r#"{"command":"ls"}"#)), Some(done("exec_command", r#"{"cmd":"ls"}"#)));
        assert_eq!(t.event(&done("exec_command", r#"{"cmd":"ls"}"#)), None);
        assert_eq!(t.event(&event(&json!({ "type": "response.output_item.added", "item": { "type": "function_call", "name": "shell", "arguments": "" } }))).map(|e| e.contains("exec_command")), Some(true));
    }
}
