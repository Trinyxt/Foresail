//! What a project holds: its files, for pointing an agent at one, and what a separate copy of it still needs.

use crate::agents::quiet;
use std::{
    collections::VecDeque,
    fs,
    path::{Component, Path, PathBuf},
};

/// More than this isn't searched.
const MOST: usize = 30_000;
/// Settings and keys are small. Anything bigger is better made again by the setup command.
const SMALL: u64 = 1024 * 1024;

fn git(cwd: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let out = quiet("git").args(args).current_dir(cwd).output().ok()?;
    out.status.success().then_some(out.stdout)
}

fn names(out: &[u8]) -> impl Iterator<Item = String> + '_ {
    out.split(|b| *b == 0).filter(|p| !p.is_empty()).filter_map(|p| String::from_utf8(p.to_vec()).ok())
}

fn top(cwd: &Path) -> Option<PathBuf> {
    let out = git(cwd, &["rev-parse", "--show-toplevel"])?;
    Some(PathBuf::from(String::from_utf8_lossy(&out).trim()))
}

/// The files in a folder, without what git leaves out. Paths are from that folder, with forward slashes.
#[tauri::command(async)]
pub fn list_files(cwd: String) -> Vec<String> {
    let root = Path::new(&cwd);
    if let Some(out) = git(root, &["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"]) {
        return names(&out).filter(|p| !p.ends_with('/')).take(MOST).collect();
    }
    let mut found = vec![];
    let mut folders = VecDeque::from([(root.to_path_buf(), String::new())]);
    let mut looked = 0;
    while let Some((folder, before)) = folders.pop_front() {
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            looked += 1;
            if looked > MOST {
                return found;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            // Links aren't followed, so this can't go round in circles.
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() && !name.starts_with('.') && !matches!(name.as_str(), "node_modules" | "target" | "__pycache__" | "venv") {
                folders.push_back((entry.path(), format!("{before}{name}/")));
            } else if kind.is_file() {
                found.push(format!("{before}{name}"));
            }
        }
    }
    found
}

fn ignored(root: &Path) -> Vec<String> {
    let Some(out) = git(root, &["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]) else { return vec![] };
    names(&out).filter(|p| !p.ends_with('/') && fs::symlink_metadata(root.join(p)).is_ok_and(|m| m.is_file() && m.len() <= SMALL)).collect()
}

/// Small files git leaves out, such as .env, which a separate copy of the project would be missing.
#[tauri::command(async)]
pub fn copy_suggest(path: String) -> Vec<String> {
    let mut all = top(Path::new(&path)).map(|root| ignored(&root)).unwrap_or_default();
    let env = |p: &String| p.rsplit('/').next().is_some_and(|n| n.starts_with(".env"));
    all.sort_by_key(|p| (!env(p), p.matches('/').count(), p.clone()));
    all.truncate(40);
    all
}

/// Brings files git leaves out into a separate copy. Says which ones couldn't be.
#[tauri::command(async)]
pub fn copy_files(project: String, copy: String, files: Vec<String>) -> Vec<String> {
    let root = top(Path::new(&project)).unwrap_or_default();
    // Any others are in the copy already, or would show up as changes the agent made.
    let able = ignored(&root);
    let copy = top(Path::new(&copy)).unwrap_or_else(|| copy.into());
    let bring = |file: &String| -> Option<()> {
        let inside = Path::new(file).components().all(|c| matches!(c, Component::Normal(_)));
        if !inside || !able.contains(file) {
            return None;
        }
        let to = copy.join(file);
        if to.exists() {
            return Some(());
        }
        fs::create_dir_all(to.parent()?).ok()?;
        fs::copy(root.join(file), to).ok().map(|_| ())
    };
    files.into_iter().filter(|f| bring(f).is_none()).collect()
}

/// The command that most likely gets a new copy of the project ready.
#[tauri::command(async)]
pub fn setup_suggest(path: String) -> Option<String> {
    let known = [
        ("pnpm-lock.yaml", "pnpm install"),
        ("yarn.lock", "yarn install"),
        ("bun.lock", "bun install"),
        ("bun.lockb", "bun install"),
        ("package-lock.json", "npm ci"),
        ("package.json", "npm install"),
        ("uv.lock", "uv sync"),
        ("composer.lock", "composer install"),
        ("Gemfile.lock", "bundle install"),
    ];
    known.iter().find(|(file, _)| Path::new(&path).join(file).exists()).map(|(_, command)| command.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gets_a_copy_ready() {
        let base = std::env::temp_dir().join(format!("foresail-project-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (root, copy) = (base.join("app"), base.join("copy"));
        for f in ["src/a b.ts", "web/.env.local", ".env", "node_modules/x/i.js", "big.log", "new.ts"] {
            let f = root.join(f);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, "mine").unwrap();
        }
        fs::create_dir_all(&copy).unwrap();
        let at = |p: &Path| p.display().to_string();
        // Without git, it looks for itself.
        let mut plain = list_files(at(&root));
        plain.sort();
        assert_eq!(plain, [".env", "big.log", "new.ts", "src/a b.ts", "web/.env.local"]);

        fs::write(root.join("big.log"), vec![0; SMALL as usize + 1]).unwrap();
        fs::write(root.join(".gitignore"), "node_modules\n.env*\n*.log\n").unwrap();
        assert!(git(&root, &["init", "-q"]).is_some());
        let mut listed = list_files(at(&root));
        listed.sort();
        assert_eq!(listed, [".gitignore", "new.ts", "src/a b.ts"]);
        assert_eq!(copy_suggest(at(&root)), [".env", "web/.env.local"]);

        let asked = [".env", "web/.env.local", "new.ts", "../app/.env", "gone"].map(String::from).to_vec();
        assert_eq!(copy_files(at(&root), at(&copy), asked), ["new.ts", "../app/.env", "gone"]);
        assert_eq!(fs::read_to_string(copy.join("web/.env.local")).unwrap(), "mine");
        assert!(!copy.join("new.ts").exists());
        // One that's there already is left as it is.
        fs::write(copy.join(".env"), "changed").unwrap();
        assert!(copy_files(at(&root), at(&copy), vec![".env".into()]).is_empty());
        assert_eq!(fs::read_to_string(copy.join(".env")).unwrap(), "changed");
        fs::remove_dir_all(&base).unwrap();
    }
}
