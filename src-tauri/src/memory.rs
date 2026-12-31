//! What agents remember, read from where each of them keeps it. Nothing here is ever changed.

use crate::{agents::quiet, ssh::place};
use serde::Serialize;
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

/// Plenty for something an agent reads at the start of a chat.
const MOST: usize = 200_000;
const FILES: usize = 400;

#[derive(Serialize, Debug, PartialEq)]
pub struct Kept {
    /// "claude" and "codex" wrote it themselves. "told" is what someone wrote for them.
    kind: &'static str,
    /// Which agent reads it.
    by: &'static str,
    /// In every project, not just this one.
    everywhere: bool,
    path: String,
    text: String,
    /// When it was last changed, in milliseconds.
    at: u64,
}

pub struct Homes {
    pub claude: PathBuf,
    pub codex: PathBuf,
    pub gemini: PathBuf,
}

/// The name Claude gives a folder's own place.
fn slug(path: &str) -> String {
    path.trim_end_matches(['/', '\\']).chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

fn read(kind: &'static str, by: &'static str, everywhere: bool, path: &Path) -> Option<Kept> {
    let about = std::fs::metadata(path).ok().filter(|m| m.is_file() && m.len() < 5_000_000)?;
    let bytes = std::fs::read(path).ok()?;
    let mut text = String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string();
    if text.trim().is_empty() {
        return None;
    }
    if let Some((at, _)) = text.char_indices().nth(MOST) {
        text.truncate(at);
        text.push_str("\n\n(There's more in the file.)");
    }
    let at = about.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
    Some(Kept { kind, by, everywhere, path: path.display().to_string(), text, at })
}

/// The .md files in a folder, the newest first.
fn pages(kind: &'static str, by: &'static str, everywhere: bool, folder: &Path) -> Vec<Kept> {
    let Ok(all) = std::fs::read_dir(folder) else { return vec![] };
    let mut found: Vec<Kept> = all
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("md")))
        .take(FILES)
        .filter_map(|p| read(kind, by, everywhere, &p))
        .collect();
    found.sort_by_key(|k| std::cmp::Reverse(k.at));
    found
}

fn git(cwd: &Path, args: &[&str]) -> Option<PathBuf> {
    let out = quiet("git").args(args).current_dir(cwd).output().ok().filter(|o| o.status.success())?;
    let said = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!said.is_empty()).then(|| PathBuf::from(said))
}

pub fn list(homes: &Homes, project: Option<&Path>) -> Vec<Kept> {
    let mut found = vec![];
    if let Some(folder) = project {
        let top = git(folder, &["rev-parse", "--show-toplevel"]);
        // Copies of a project share what Claude remembers with the project itself.
        let main = git(folder, &["rev-parse", "--path-format=absolute", "--git-common-dir"]).filter(|p| p.ends_with(".git")).and_then(|p| p.parent().map(Path::to_path_buf));
        let mut seen = HashSet::new();
        for at in [Some(folder.to_path_buf()), top.clone(), main].into_iter().flatten() {
            let name = slug(&at.display().to_string());
            if seen.insert(name.to_lowercase()) {
                found.extend(pages("claude", "Claude", false, &homes.claude.join("projects").join(name).join("memory")));
            }
        }
        let mut seen = HashSet::new();
        for at in [top, Some(folder.to_path_buf())].into_iter().flatten() {
            if !seen.insert(slug(&at.display().to_string()).to_lowercase()) {
                continue;
            }
            for (by, name) in [("Claude", "CLAUDE.md"), ("Claude", ".claude/CLAUDE.md"), ("Claude", "CLAUDE.local.md"), ("Codex and others", "AGENTS.md"), ("Gemini", "GEMINI.md")] {
                found.extend(read("told", by, false, &name.split('/').fold(at.clone(), |p, n| p.join(n))));
            }
        }
    }
    found.extend(pages("codex", "Codex", true, &homes.codex.join("memories")));
    for (by, path) in [("Claude", homes.claude.join("CLAUDE.md")), ("Codex", homes.codex.join("AGENTS.md")), ("Gemini", homes.gemini.join("GEMINI.md"))] {
        found.extend(read("told", by, true, &path));
    }
    // One folder can be written in more than one way, like a short name or a link to it.
    let mut seen = HashSet::new();
    found.retain(|k| seen.insert(std::fs::canonicalize(&k.path).unwrap_or_else(|_| PathBuf::from(&k.path))));
    found
}

/// What agents remember about a project, and everywhere. Without a project, only the second.
#[tauri::command(async)]
pub fn memory(app: AppHandle, project: Option<String>) -> Result<Vec<Kept>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let set = |name: &str, usual: &str| std::env::var_os(name).filter(|d| !d.is_empty()).map_or_else(|| home.join(usual), PathBuf::from);
    let homes = Homes { claude: set("CLAUDE_CONFIG_DIR", ".claude"), codex: set("CODEX_HOME", ".codex"), gemini: home.join(".gemini") };
    // A folder on another computer has its files there.
    Ok(list(&homes, project.filter(|p| place(p).is_none()).as_deref().map(Path::new)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn put(path: PathBuf, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn finds_what_each_agent_keeps_for_a_project_and_its_copies() {
        let base = std::env::temp_dir().join(format!("foresail-memory-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let homes = Homes { claude: base.join("c"), codex: base.join("x"), gemini: base.join("g") };
        let project = base.join("my app");
        let inner = project.join("web");
        fs::create_dir_all(&inner).unwrap();
        for args in [&["init", "-q", "-b", "main"][..], &["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "x"], &["worktree", "add", "-q", "../copy"]] {
            assert!(quiet("git").args(args).current_dir(&project).status().unwrap().success());
        }
        // Claude goes by git's way of writing it, which isn't always the one it was given.
        let top = git(&project, &["rev-parse", "--show-toplevel"]).unwrap();
        let own = homes.claude.join("projects").join(slug(&top.display().to_string())).join("memory");
        put(own.join("tabs.md"), "\u{feff}Use tabs");
        put(own.join("empty.md"), "\n");
        put(own.join("secret.json"), "{}");
        put(homes.claude.join("projects").join("other").join("memory").join("x.md"), "Another project's");
        put(homes.codex.join("memories").join("MEMORY.md"), "Likes tests");
        put(homes.codex.join("auth.json"), "{}");
        put(homes.claude.join("CLAUDE.md"), "Be brief");
        put(project.join("AGENTS.md"), "Run npm test");
        put(inner.join("CLAUDE.md"), "The website");

        let texts = |p: Option<&Path>| list(&homes, p).into_iter().map(|k| (k.kind, k.everywhere, k.text)).collect::<Vec<_>>();
        let is = |kind, everywhere, text: &str| (kind, everywhere, text.to_string());
        let always = [is("codex", true, "Likes tests"), is("told", true, "Be brief")];
        assert_eq!(texts(None), always);
        assert_eq!(texts(Some(&project)), [&[is("claude", false, "Use tabs"), is("told", false, "Run npm test")][..], &always].concat());
        assert_eq!(texts(Some(&inner)), [&[is("claude", false, "Use tabs"), is("told", false, "Run npm test"), is("told", false, "The website")][..], &always].concat());
        assert_eq!(texts(Some(&base.join("copy")))[0], is("claude", false, "Use tabs"), "a copy shares it");
        fs::remove_dir_all(&base).unwrap();
    }
}
