//! Compares what agents did in their own copies of a project, and brings one of them into the project.

use crate::{
    agents::quiet,
    git::{Change, split},
};
use serde::Serialize;
use std::{collections::BTreeSet, fs, io::Write, path::Path, process::Stdio, thread};

struct Said {
    ok: bool,
    out: Vec<u8>,
    err: String,
}

fn run(cwd: &str, index: Option<&Path>, input: Option<Vec<u8>>, args: &[&str]) -> Result<Said, String> {
    let mut cmd = quiet("git");
    // Its messages are read further down.
    cmd.args(["-c", "core.quotepath=false"]).args(args).current_dir(cwd).env("LC_ALL", "C");
    if let Some(index) = index {
        cmd.env("GIT_INDEX_FILE", index);
    }
    let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("Couldn't run git: {e}"))?;
    let mut to = child.stdin.take().unwrap();
    thread::spawn(move || to.write_all(&input.unwrap_or_default()));
    let done = child.wait_with_output().map_err(|e| e.to_string())?;
    Ok(Said { ok: done.status.success(), out: done.stdout, err: String::from_utf8_lossy(&done.stderr).trim().to_string() })
}

fn git(cwd: &str, args: &[&str]) -> Result<String, String> {
    let said = run(cwd, None, None, args)?;
    if said.ok { Ok(String::from_utf8_lossy(&said.out).trim().to_string()) } else { Err(said.err) }
}

/// Where a copy started, and everything in it now: committed, uncommitted and new.
fn ends(copy: &str, project: &str) -> Result<(String, String), String> {
    if !Path::new(copy).is_dir() {
        return Err("This chat's copy of the project is gone.".into());
    }
    let here = git(project, &["rev-parse", "HEAD"])?;
    let start = git(copy, &["merge-base", "HEAD", &here]).map_err(|_| "This copy has nothing in common with the project any more.")?;
    // A list of its own, so what the agent has staged stays as it is.
    let index = Path::new(copy).join(git(copy, &["rev-parse", "--git-path", "index"])?);
    let mine = index.with_file_name(format!("foresail-{}", std::process::id()));
    fs::copy(&index, &mine).map_err(|e| e.to_string())?;
    let tree = (|| {
        let added = run(copy, Some(&mine), None, &["add", "-A"])?;
        if !added.ok {
            return Err(added.err);
        }
        let tree = run(copy, Some(&mine), None, &["write-tree"])?;
        if tree.ok { Ok(String::from_utf8_lossy(&tree.out).trim().to_string()) } else { Err(tree.err) }
    })();
    let _ = fs::remove_file(&mine);
    Ok((start, tree?))
}

/// Said in full, so the person's own git settings can't change how it looks.
const DIFF: [&str; 8] = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules"];

fn diff(copy: &str, ends: &(String, String), how: &[&str]) -> Result<Vec<u8>, String> {
    let said = run(copy, None, None, &[&DIFF[..], how, &[&ends.0, &ends.1]].concat())?;
    if said.ok { Ok(said.out) } else { Err(said.err) }
}

/// Everything that's different in a chat's copy since it was made.
#[tauri::command(async)]
pub fn version_changes(copy: String, project: String) -> Result<Vec<Change>, String> {
    Ok(split(&String::from_utf8_lossy(&diff(&copy, &ends(&copy, &project)?, &[])?)))
}

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Kept {
    files: Vec<String>,
    already: bool,
    conflicts: Vec<String>,
}

/// Puts a copy's changes in the project, on top of whatever is there. Nothing is changed unless all of it fits, and nothing at all when it's `dry`.
#[tauri::command(async)]
pub fn keep_version(copy: String, project: String, dry: Option<bool>) -> Result<Kept, String> {
    let ends = ends(&copy, &project)?;
    let patch = diff(&copy, &ends, &["--binary", "--full-index"])?;
    if patch.is_empty() {
        return Err("This version didn't change anything.".into());
    }
    let names = String::from_utf8_lossy(&diff(&copy, &ends, &["--name-only", "-z"])?).split('\0').filter(|f| !f.is_empty()).map(String::from).collect();
    let root = git(&project, &["rev-parse", "--show-toplevel"])?;
    let apply = |how: &[&str]| run(&root, None, Some(patch.clone()), &[&["apply", "--whitespace=nowarn"], how].concat());
    // It checks every file before it writes the first.
    let said = apply(if dry == Some(true) { &["--check"] } else { &[] })?;
    if said.ok {
        return Ok(Kept { files: names, ..Kept::default() });
    }
    if apply(&["--check", "-R"])?.ok {
        return Ok(Kept { already: true, ..Kept::default() });
    }
    let conflicts: BTreeSet<String> = said
        .err
        .lines()
        .filter_map(|l| l.strip_prefix("error: "))
        .filter_map(|l| match l.strip_prefix("patch failed: ") {
            Some(at) => at.rsplit_once(':').map(|(path, _)| path),
            None => names.iter().find(|n: &&String| l.starts_with(&format!("{n}: "))).map(String::as_str),
        })
        .map(String::from)
        .collect();
    if conflicts.is_empty() { Err(said.err) } else { Ok(Kept { conflicts: conflicts.into_iter().collect(), ..Kept::default() }) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Place(PathBuf);
    impl Place {
        /// A project with Windows line endings, and one copy of it.
        fn new(name: &str) -> Place {
            let base = std::env::temp_dir().join(format!("foresail-versions-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&base);
            fs::create_dir_all(base.join("my project")).unwrap();
            let p = Place(base);
            p.git("my project", &["init", "-q", "-b", "main"]);
            for (key, value) in [("core.autocrlf", "true"), ("user.name", "t"), ("user.email", "t@example.com"), ("diff.noprefix", "true"), ("apply.whitespace", "fix")] {
                p.git("my project", &["config", key, value]);
            }
            p.put("my project/a.txt", "one\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nseven\r\neight\r\n");
            p.put("my project/gone.txt", "gone\r\n");
            p.put("my project/.gitignore", "ignored/\n");
            p.git("my project", &["add", "-A"]);
            p.git("my project", &["commit", "-qm", "first"]);
            p.git("my project", &["worktree", "add", "-q", "-b", "foresail/x", "../copy"]);
            p
        }
        fn at(&self, path: &str) -> String {
            self.0.join(path).display().to_string()
        }
        fn git(&self, cwd: &str, args: &[&str]) -> String {
            git(&self.at(cwd), args).unwrap()
        }
        fn put(&self, path: &str, text: &str) {
            fs::create_dir_all(self.0.join(path).parent().unwrap()).unwrap();
            fs::write(self.0.join(path), text).unwrap();
        }
        fn read(&self, path: &str) -> Option<String> {
            fs::read_to_string(self.0.join(path)).ok()
        }
        fn keep(&self) -> Result<Kept, String> {
            keep_version(self.at("copy"), self.at("my project"), None)
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn brings_everything_in_next_to_your_own_edits() {
        let p = Place::new("all");
        // Some of it committed, some staged, some neither.
        p.put("copy/a.txt", "ONE\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nseven\r\neight\r\n");
        p.git("copy", &["commit", "-qam", "agent"]);
        p.put("copy/new folder/é [1].txt", "new  \r\n");
        p.git("copy", &["add", "-A"]);
        fs::write(p.0.join("copy/pic.bin"), [0u8, 159, 146, 150, 0, 255]).unwrap();
        fs::remove_file(p.0.join("copy/gone.txt")).unwrap();
        p.put("copy/ignored/big.txt", "x");
        // Meanwhile you committed something, and changed another part of the same file.
        p.put("my project/yours.txt", "yours\r\n");
        p.git("my project", &["add", "-A"]);
        p.git("my project", &["commit", "-qm", "yours"]);
        p.put("my project/a.txt", "one\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nseven\r\nEIGHT\r\n");

        let staged = p.git("copy", &["status", "--porcelain"]);
        let seen: Vec<String> = version_changes(p.at("copy"), p.at("my project")).unwrap().into_iter().map(|c| c.path).collect();
        assert_eq!(seen, ["a.txt", "gone.txt", "new folder/é [1].txt", "pic.bin"]);
        assert_eq!(p.keep().unwrap(), Kept { files: seen, ..Kept::default() });
        assert_eq!(p.read("my project/a.txt").unwrap(), "ONE\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nseven\r\nEIGHT\r\n");
        assert_eq!(p.read("my project/new folder/é [1].txt").unwrap(), "new  \r\n");
        assert_eq!(fs::read(p.0.join("my project/pic.bin")).unwrap(), [0u8, 159, 146, 150, 0, 255]);
        assert_eq!((p.read("my project/gone.txt"), p.read("my project/ignored/big.txt")), (None, None));
        assert_eq!(p.read("my project/yours.txt").unwrap(), "yours\r\n");
        // Nothing is committed or staged for you, and the copy is as it was.
        assert_eq!(p.git("my project", &["log", "--format=%s", "main"]), "yours\nfirst");
        assert_eq!(p.git("my project", &["diff", "--cached", "--name-only"]), "");
        assert_eq!(p.git("copy", &["status", "--porcelain"]), staged);
    }

    #[test]
    fn changes_nothing_when_part_of_it_doesnt_fit() {
        let p = Place::new("clash");
        p.put("copy/a.txt", "ONE\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nseven\r\neight\r\n");
        p.put("copy/new.txt", "theirs");
        p.put("copy/other.txt", "fine");
        p.put("my project/a.txt", "uno\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nseven\r\neight\r\n");
        p.put("my project/new.txt", "mine");
        assert_eq!(p.keep().unwrap().conflicts, ["a.txt", "new.txt"]);
        assert_eq!((p.read("my project/new.txt").unwrap(), p.read("my project/other.txt")), ("mine".into(), None));
        assert!(p.read("my project/a.txt").unwrap().starts_with("uno"));
    }

    #[test]
    fn notices_when_theres_nothing_to_bring() {
        let p = Place::new("same");
        assert!(p.keep().is_err());
        p.put("copy/new.txt", "new\r\n");
        assert_eq!(p.keep().unwrap().files, ["new.txt"]);
        assert!(p.keep().unwrap().already);
    }
}
