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
    skills: Vec<Skill>,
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
    Ok(Extras { tools, skills: skills(&home.join(".claude").join("skills")) })
}
