//! What the person has set up for Claude Code themselves: the names of their tools, and their skills.

use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct Skill {
    from: Vec<&'static str>,
    path: String,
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

/// Where each agent keeps the person's skills. The last is shared by several.
fn places(home: &Path) -> [(&'static str, PathBuf); 3] {
    [("claude", home.join(".claude").join("skills")), ("codex", codex_home(home).join("skills")), ("agents", home.join(".agents").join("skills"))]
}

fn codex_home(home: &Path) -> PathBuf {
    std::env::var_os("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".codex"))
}

/// All of them. One that's in several places is listed once, with every place.
fn all_skills(places: &[(&'static str, PathBuf)]) -> Vec<Skill> {
    let mut all: Vec<Skill> = Vec::new();
    for (from, dir) in places {
        for skill in skills(from, dir) {
            match all.iter_mut().find(|s| s.folder == skill.folder) {
                Some(had) => had.from.push(from),
                None => all.push(skill),
            }
        }
    }
    all.sort_by(|a, b| a.folder.cmp(&b.folder));
    all
}

/// A text file from inside a skill's own folder, and nowhere else.
fn read_inside(places: &[(&'static str, PathBuf)], path: &str, file: &str) -> Result<String, String> {
    let gone = || format!("There's no {file} in that skill.");
    let folder = Path::new(path).parent().ok_or_else(gone)?;
    if !places.iter().any(|(_, dir)| folder.parent() == Some(dir)) {
        return Err(gone());
    }
    let folder = folder.canonicalize().map_err(|_| gone())?;
    let at = folder.join(file).canonicalize().map_err(|_| gone())?;
    if !at.starts_with(&folder) || at.metadata().map_or(true, |m| !m.is_file() || m.len() > 400_000) {
        return Err(gone());
    }
    fs::read_to_string(at).map_err(|_| gone())
}

#[tauri::command(async)]
pub fn skill_read(app: AppHandle, path: String, file: String) -> Result<String, String> {
    read_inside(&places(&app.path().home_dir().map_err(|e| e.to_string())?), &path, &file)
}

fn skills(from: &'static str, dir: &Path) -> Vec<Skill> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path().join("SKILL.md");
            let text = fs::read_to_string(&path).ok()?;
            let folder = entry.file_name().to_string_lossy().to_string();
            Some(Skill {
                from: vec![from],
                path: path.display().to_string(),
                name: field(&text, "name").unwrap_or_else(|| folder.clone()),
                hint: field(&text, "description").unwrap_or_default(),
                folder,
            })
        })
        .collect()
}

#[tauri::command(async)]
pub fn claude_extras(app: AppHandle) -> Result<Extras, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let tools = fs::read_to_string(home.join(".claude.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|v| Some(v.get("mcpServers")?.as_object()?.keys().cloned().collect()))
        .unwrap_or_default();
    let codex = fs::read_to_string(codex_home(&home).join("config.toml")).map(|t| codex_tools(&t)).unwrap_or_default();
    Ok(Extras { tools, codex, skills: all_skills(&places(&home)) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_every_agents_skills_and_reads_only_those() {
        let home = std::env::temp_dir().join(format!("foresail-skills-{}", std::process::id()));
        let at = [("claude", home.join("a")), ("codex", home.join("b"))];
        for (dir, name) in [("a", "tides"), ("b", "tides"), ("b", "knots")] {
            fs::create_dir_all(home.join(dir).join(name)).unwrap();
            fs::write(home.join(dir).join(name).join("SKILL.md"), format!("---\nname: {name}\ndescription: About {name}\n---\n")).unwrap();
        }
        fs::write(home.join("secret.txt"), "no").unwrap();
        let all = all_skills(&at);
        assert_eq!(all.iter().map(|s| (s.name.as_str(), s.from.clone())).collect::<Vec<_>>(), [("knots", vec!["codex"]), ("tides", vec!["claude", "codex"])]);
        assert!(read_inside(&at, &all[0].path, "SKILL.md").unwrap().contains("About knots"));
        assert!(read_inside(&at, &all[0].path, "../../secret.txt").is_err());
        assert!(read_inside(&at, &home.join("x/SKILL.md").display().to_string(), "SKILL.md").is_err());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn finds_codex_tools() {
        let found = codex_tools("model = \"x\"\nenabled = false\n[mcp_servers.\"my notes\"]\ncommand = \"npx\"\n[mcp_servers.\"my notes\".env]\nenabled = false\n[mcp_servers.web]\nurl = \"https://example.com\"\nenabled = false\n[mcp_servers.web.http_headers]\nA = \"b\"\n[features]\nenabled = false\n");
        assert_eq!(found, [CodexTool { name: "my notes".into(), on: true }, CodexTool { name: "web".into(), on: false }]);
    }
}
