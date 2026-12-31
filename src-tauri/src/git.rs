//! The few git operations threads need: which branch, what changed, separate copies, commits.

use crate::{
    agents::quiet,
    ssh::{self, place},
};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

fn git(cwd: &str, args: &[&str]) -> Result<String, String> {
    let out = quiet("git")
        .args(["-c", "core.quotepath=false"])
        .args(args)
        .current_dir(cwd)
        .output()
        .map_err(|e| format!("Couldn't run git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[derive(Serialize)]
pub struct Repo {
    branch: String,
    has_commits: bool,
    /// The top of the repository, and the way from there to the folder.
    root: String,
    inside: String,
}

#[tauri::command(async)]
pub fn git_repo(cwd: String) -> Option<Repo> {
    if let Some(at) = place(&cwd) {
        return ssh::repo(&at).map(|(branch, has_commits, root, inside)| Repo { branch: if branch.is_empty() { "detached".into() } else { branch }, has_commits, root, inside });
    }
    git(&cwd, &["rev-parse", "--git-dir"]).ok()?;
    let branch = git(&cwd, &["branch", "--show-current"]).unwrap_or_default().trim().to_string();
    let said = |what| git(&cwd, &["rev-parse", what]).unwrap_or_default().trim_end_matches(['\r', '\n']).to_string();
    Some(Repo {
        root: said("--show-toplevel"),
        inside: said("--show-prefix"),
        branch: if branch.is_empty() { "detached".into() } else { branch },
        has_commits: git(&cwd, &["rev-parse", "--verify", "HEAD"]).is_ok(),
    })
}

#[derive(Serialize)]
pub struct Change {
    pub path: String,
    added: bool,
    patch: String,
}

/// A diff as one change for each file.
pub fn split(diff: &str) -> Vec<Change> {
    // Only at the start of a line, since a file can say the same.
    format!("\n{diff}")
        .split("\ndiff --git ")
        .skip(1)
        .map(|part| {
            let path = part
                .lines()
                .find_map(|l| l.strip_prefix("+++ b/"))
                .or_else(|| part.lines().find_map(|l| l.strip_prefix("--- a/")))
                .or_else(|| part.lines().next().and_then(|l| l.split(" b/").last()))
                .unwrap_or("")
                .trim()
                .to_string();
            Change { path, added: part.contains("\nnew file mode"), patch: part.to_string() }
        })
        .collect()
}

/// Every uncommitted change in the folder, new files included.
#[tauri::command(async)]
pub fn git_changes(cwd: String) -> Result<Vec<Change>, String> {
    if let Some(at) = place(&cwd) {
        return ssh::changes(&at);
    }
    let root = git(&cwd, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    let diff = if git(&root, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        git(&root, &["diff", "HEAD", "--no-color", "--no-ext-diff"])?
    } else {
        git(&root, &["diff", "--cached", "--no-color", "--no-ext-diff"])?
    };
    let mut changes = split(&diff);

    let untracked = git(&root, &["ls-files", "--others", "--exclude-standard"])?;
    for path in untracked.lines().take(200) {
        let full = Path::new(&root).join(path);
        let small = std::fs::metadata(&full).map(|m| m.len() < 400_000).unwrap_or(false);
        let body = if small { std::fs::read_to_string(&full).ok() } else { None };
        let patch = match body {
            Some(text) => {
                let lines: Vec<String> = text.lines().map(|l| format!("+{l}")).collect();
                format!("@@ -0,0 +1,{} @@\n{}", lines.len(), lines.join("\n"))
            }
            None => "Binary files differ".into(),
        };
        changes.push(Change { path: path.to_string(), added: true, patch });
    }
    Ok(changes)
}

#[derive(Serialize)]
pub struct Worktree {
    path: String,
    branch: String,
}

fn chats(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().home_dir().map_err(|e| e.to_string())?.join(".foresail").join("chats"))
}

/// A place to work for a chat that has no project folder.
#[tauri::command(async)]
pub fn chat_folder(app: AppHandle, name: String) -> Result<String, String> {
    let safe: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' })
        .collect();
    let path = chats(&app)?.join(safe);
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

/// Clears away a deleted chat's folder, but only if nothing was ever put in it.
#[tauri::command(async)]
pub fn chat_folder_tidy(app: AppHandle, path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    let now = chats(&app)?;
    // Chats from when the app was called Patchbay still work in the folders they started with.
    let before = now.join("../../.patchbay/chats");
    let same = |a: &Path| path.parent().and_then(|p| p.canonicalize().ok()).is_some_and(|p| a.canonicalize().is_ok_and(|a| a == p));
    if same(&now) || same(&before) {
        // Fails on a folder with files in it, which is what we want.
        let _ = std::fs::remove_dir(path);
    }
    Ok(())
}

/// Gives a thread its own copy of the project on a new branch.
#[tauri::command(async)]
pub fn git_worktree(app: AppHandle, cwd: String, name: String) -> Result<Worktree, String> {
    let safe: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' })
        .collect();
    if let Some(at) = place(&cwd) {
        return Ok(Worktree { path: ssh::worktree(&at, &safe)?, branch: format!("foresail/{safe}") });
    }
    let repo = Path::new(&cwd).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or("project".into());
    let base: PathBuf = app
        .path()
        .home_dir()
        .map_err(|e| e.to_string())?
        .join(".foresail")
        .join("worktrees")
        .join(repo);
    copy_into(&cwd, &base, &safe)
}

fn copy_into(cwd: &str, base: &Path, name: &str) -> Result<Worktree, String> {
    std::fs::create_dir_all(base).map_err(|e| e.to_string())?;
    // A project can be one folder of a bigger repository. The copy has all of it, and the chat works in that same folder.
    let inside = git(cwd, &["rev-parse", "--show-prefix"])?;
    let root = base.join(name);
    let branch = format!("foresail/{name}");
    git(cwd, &["worktree", "add", "-b", &branch, &root.display().to_string()])?;
    let place = inside.trim_end_matches(['\r', '\n', '/']).split('/').filter(|p| !p.is_empty()).fold(root, |at, part| at.join(part));
    // Git leaves out a folder that nothing was committed in.
    std::fs::create_dir_all(&place).map_err(|e| e.to_string())?;
    Ok(Worktree { path: place.display().to_string(), branch })
}

#[tauri::command(async)]
pub fn git_commit(cwd: String, message: String) -> Result<(), String> {
    if let Some(at) = place(&cwd) {
        return ssh::commit(&at, &message);
    }
    let root = git(&cwd, &["rev-parse", "--show-toplevel"])?.trim().to_string();
    git(&root, &["add", "-A"])?;
    git(&root, &["commit", "-m", &message]).map(|_| ())
}

/// Adds lines to the project's .gitignore, leaving out the ones it already has.
#[tauri::command(async)]
pub fn git_ignore(root: String, lines: Vec<String>) -> Result<(), String> {
    let path = Path::new(&root).join(".gitignore");
    let mut text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Couldn't read .gitignore: {e}")),
    };
    let end = if text.contains("\r\n") { "\r\n" } else { "\n" };
    for line in lines.iter().filter(|l| !l.contains(['\r', '\n'])) {
        if text.lines().any(|l| l == line) {
            continue;
        }
        if !text.is_empty() && !text.ends_with('\n') {
            text.push_str(end);
        }
        text.push_str(line);
        text.push_str(end);
    }
    std::fs::write(&path, text).map_err(|e| format!("Couldn't change .gitignore: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::versions::{keep_version, version_changes};
    use std::fs;

    #[test]
    fn leaves_files_out_once_and_keeps_what_was_there() {
        let root = std::env::temp_dir().join(format!("foresail-ignore-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let file = root.join(".gitignore");
        let add = |l: &[&str]| git_ignore(root.display().to_string(), l.iter().map(|s| s.to_string()).collect()).unwrap();
        add(&["/.env"]);
        assert_eq!(fs::read_to_string(&file).unwrap(), "/.env\n");
        fs::write(&file, "dist\r\n/.env").unwrap();
        add(&["/.env", "node_modules/"]);
        assert_eq!(fs::read_to_string(&file).unwrap(), "dist\r\n/.env\r\nnode_modules/\r\n");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_copy_of_a_folder_in_a_bigger_repository_starts_in_that_folder() {
        let base = std::env::temp_dir().join(format!("foresail-git-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let repo = base.join("big repo");
        let app = repo.join("packages").join("my app");
        fs::create_dir_all(&app).unwrap();
        fs::write(app.join("a.txt"), "one\n").unwrap();
        fs::write(repo.join("top.txt"), "top\n").unwrap();
        let at = |p: &Path| p.display().to_string();
        for args in [&["init", "-q", "-b", "main"][..], &["config", "user.name", "t"], &["config", "user.email", "t@example.com"], &["config", "core.autocrlf", "false"], &["add", "-A"], &["commit", "-qm", "x"]] {
            git(&at(&repo), args).unwrap();
        }
        let copies = base.join("copies");
        let whole = copy_into(&at(&repo), &copies, "whole").unwrap();
        assert_eq!((whole.path, whole.branch.as_str()), (at(&copies.join("whole")), "foresail/whole"));
        let part = copy_into(&at(&app), &copies, "part").unwrap();
        assert_eq!(part.path, at(&copies.join("part").join("packages").join("my app")));
        assert_eq!(fs::read_to_string(Path::new(&part.path).join("a.txt")).unwrap(), "one\n");

        // What's done there still compares, and still comes back to the right place. So does work elsewhere in the repository.
        fs::write(Path::new(&part.path).join("a.txt"), "two\n").unwrap();
        fs::write(copies.join("part").join("top.txt"), "changed\n").unwrap();
        assert_eq!(version_changes(part.path.clone(), at(&app)).unwrap().iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["packages/my app/a.txt", "top.txt"]);
        let place = git_repo(at(&app)).unwrap();
        assert_eq!((Path::new(&place.root).canonicalize().unwrap(), place.inside.as_str()), (repo.canonicalize().unwrap(), "packages/my app/"));
        // Trying it first changes nothing.
        keep_version(part.path.clone(), at(&app), Some(true)).unwrap();
        assert_eq!(fs::read_to_string(app.join("a.txt")).unwrap(), "one\n");
        keep_version(part.path, at(&app), None).unwrap();
        assert_eq!((fs::read_to_string(app.join("a.txt")).unwrap().as_str(), fs::read_to_string(repo.join("top.txt")).unwrap().as_str()), ("two\n", "changed\n"));

        // One with nothing committed in it yet.
        let new = repo.join("new");
        fs::create_dir_all(&new).unwrap();
        assert!(Path::new(&copy_into(&at(&new), &copies, "new").unwrap().path).is_dir());
        fs::remove_dir_all(&base).unwrap();
    }
}
