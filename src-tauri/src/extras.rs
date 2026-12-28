//! What the person has set up for Claude Code themselves: the names of their tools, and their skills.

use serde::Serialize;
use std::{fs, path::Path};
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct Skill {
    folder: String,
    name: String,
    hint: String,
}

#[derive(Serialize)]
pub struct Extras {
    /// Only names. The rest of the file holds keys, which the window never needs.
    tools: Vec<String>,
    /// Codex's own.
    codex: Vec<CodexTool>,
    skills: Vec<Skill>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct CodexTool {
    name: String,
    on: bool,
}

/// The tools in Codex's settings, by the headings they're under. Nothing else in there is looked at.
fn codex_tools(text: &str) -> Vec<CodexTool> {
    let mut found: Vec<CodexTool> = Vec::new();
    let mut inside = None;
    for line in text.lines().map(str::trim) {
        if let Some(heading) = line.strip_prefix('[') {
            inside = heading.strip_prefix("mcp_servers.").and_then(|h| h.split(']').next()).and_then(|h| {
                let (name, rest) = match h.strip_prefix('"') {
                    Some(quoted) => quoted.split_once('"')?,
                    None => h.split_once('.').unwrap_or((h, "")),
                };
                let at = found.iter().position(|t| t.name == name).unwrap_or_else(|| {
                    found.push(CodexTool { name: name.to_string(), on: true });
                    found.len() - 1
                });
                // Below it are its keys and such.
                (rest.is_empty() && h.split_once('.').is_none_or(|_| h.starts_with('"'))).then_some(at)
            });
        } else if let (Some(at), Some((key, value))) = (inside, line.split_once('=')) {
            if key.trim() == "enabled" && value.trim().starts_with("false") {
                found[at].on = false;
            }
        }
    }
    found
}

/// One value from the block at the top of a skill, including when it's folded onto the next lines.
fn field(text: &str, key: &str) -> Option<String> {
    let mut lines = text.lines().skip(1).take_while(|l| l.trim_end() != "---");
    let value = lines.find_map(|l| l.strip_prefix(key)?.strip_prefix(':'))?.trim();
    let value = if matches!(value, "" | ">" | "|" | ">-" | "|-") {
        lines.take_while(|l| l.starts_with(' ')).map(str::trim).collect::<Vec<_>>().join(" ")
    } else {
        value.to_string()
    };
    Some(value.trim_matches(['"', '\'']).to_string())
}

fn skills(dir: &Path) -> Vec<Skill> {
    let mut found: Vec<Skill> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let text = fs::read_to_string(entry.path().join("SKILL.md")).ok()?;
            let folder = entry.file_name().to_string_lossy().to_string();
            Some(Skill {
                name: field(&text, "name").unwrap_or_else(|| folder.clone()),
                hint: field(&text, "description").unwrap_or_default(),
                folder,
            })
        })
        .collect();
    found.sort_by(|a, b| a.folder.cmp(&b.folder));
    found
}

#[tauri::command(async)]
pub fn claude_extras(app: AppHandle) -> Result<Extras, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let tools = fs::read_to_string(home.join(".claude.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|v| Some(v.get("mcpServers")?.as_object()?.keys().cloned().collect()))
        .unwrap_or_default();
    let codex = std::env::var_os("CODEX_HOME").map(std::path::PathBuf::from).unwrap_or_else(|| home.join(".codex"));
    let codex = fs::read_to_string(codex.join("config.toml")).map(|t| codex_tools(&t)).unwrap_or_default();
    Ok(Extras { tools, codex, skills: skills(&home.join(".claude").join("skills")) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_codex_tools() {
        let found = codex_tools("model = \"x\"\nenabled = false\n[mcp_servers.\"my notes\"]\ncommand = \"npx\"\n[mcp_servers.\"my notes\".env]\nenabled = false\n[mcp_servers.web]\nurl = \"https://example.com\"\nenabled = false\n[mcp_servers.web.http_headers]\nA = \"b\"\n[features]\nenabled = false\n");
        assert_eq!(found, [CodexTool { name: "my notes".into(), on: true }, CodexTool { name: "web".into(), on: false }]);
    }
}
