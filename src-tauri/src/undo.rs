//! Snapshots of a project from before and after each message, so an agent's changes can be undone.
//! They're kept in a git store of the app's own. The project's own git history is never touched.

use crate::agents::quiet;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

/// Larger files are left out.
const LARGE: u64 = 25 * 1024 * 1024;
/// A folder with more new files than this, or more in them, isn't a project worth copying.
const MANY: usize = 40_000;
const TOTAL: u64 = 1024 * 1024 * 1024;
/// A message waits for its snapshot, so one can't take forever.
const PATIENCE: Duration = Duration::from_secs(20);
const SKIP: &str = "node_modules/\n.venv/\nvenv/\n__pycache__/\n";
/// Files are kept byte for byte, whatever the project's own settings say about line endings.
const AS_IS: &str = "* -text -eol -crlf -filter -ident -working-tree-encoding\n";

type Folder = Arc<Mutex<()>>;

/// One thing at a time in each folder, and the folders that turned out to be too big.
#[derive(Default)]
pub struct Snapshots {
    folders: Mutex<HashMap<PathBuf, Folder>>,
    too_big: Mutex<HashSet<PathBuf>>,
    /// Those with snapshots from since the app opened, which are too new to tidy.
    used: Mutex<HashSet<PathBuf>>,
}

impl Snapshots {
    fn using(&self, store: &Path) -> Folder {
        self.used.lock().unwrap().insert(store.into());
        self.folder(store)
    }

    fn folder(&self, store: &Path) -> Folder {
        self.folders.lock().unwrap().entry(store.into()).or_default().clone()
    }
}

/// What one message did: the snapshots from before and after it.
#[derive(Clone, Serialize, Deserialize)]
pub struct Turn {
    root: String,
    before: String,
    /// Missing when the app closed before the agent was done.
    after: Option<String>,
}

#[derive(Serialize)]
pub struct Snapshot {
    root: String,
    id: String,
}

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// Goes back to what it said.
    Changed,
    /// The agent made it, so it's deleted.
    Added,
    /// The agent deleted it, so it comes back.
    Deleted,
}

#[derive(Clone, Debug, Serialize)]
pub struct Undo {
    root: String,
    path: String,
    kind: Kind,
    /// Someone else changed it too since the agent first did.
    touched: bool,
    /// What it holds now, to notice if that changes before the undo.
    now: String,
    #[serde(skip)]
    from: String,
}

#[derive(Deserialize)]
pub struct Pick {
    root: String,
    path: String,
    now: String,
}

#[derive(Serialize)]
pub struct Undone {
    turns: Vec<Turn>,
    done: Vec<String>,
    failed: Vec<String>,
}

struct Store {
    dir: PathBuf,
    root: PathBuf,
}

struct Output {
    ok: bool,
    out: Vec<u8>,
    err: String,
}

/// A file's mode and contents, as git names them. Empty when there's no file.
type Version = Option<(String, String)>;

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn list(out: &[u8]) -> Vec<String> {
    out.split(|b| *b == 0).filter(|p| !p.is_empty()).filter_map(|p| String::from_utf8(p.to_vec()).ok()).collect()
}

/// Whether a path is in a list where names ending in a slash stand for whole folders.
fn covers(list: &HashSet<String>, path: &str) -> bool {
    list.contains(path) || path.match_indices('/').any(|(i, _)| list.contains(&path[..=i]))
}

impl Store {
    /// The store for the project that a folder is in.
    fn of(base: &Path, cwd: &str) -> Result<Store, String> {
        let top = quiet("git").args(["rev-parse", "--show-toplevel"]).current_dir(cwd).output().map_err(|e| format!("Couldn't run git: {e}"))?;
        let top = String::from_utf8_lossy(&top.stdout).trim().to_string();
        Ok(Store::at(base, Path::new(if top.is_empty() { cwd } else { &top })))
    }

    fn at(base: &Path, root: &Path) -> Store {
        let root: PathBuf = root.components().collect();
        let name: String = Sha256::digest(root.to_string_lossy().to_lowercase()).iter().take(12).map(|b| format!("{b:02x}")).collect();
        Store { dir: base.join(name), root }
    }

    fn run(&self, args: &[&str], input: &[u8], until: Instant) -> Result<Output, String> {
        let mut cmd = quiet("git");
        cmd.arg("--git-dir").arg(&self.dir).arg("--work-tree").arg(&self.root);
        for set in ["core.bare=false", "core.autocrlf=false", "core.safecrlf=false", "core.fsmonitor=false", "core.splitIndex=false", "core.longpaths=true", "core.hooksPath=/dev/null", "core.compression=1", "core.quotepath=false", "gc.auto=0", "advice.addEmbeddedRepo=false"] {
            cmd.args(["-c", set]);
        }
        for var in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX"] {
            cmd.env_remove(var);
        }
        let mut child = cmd
            .env("GIT_LITERAL_PATHSPECS", "1")
            .args(args)
            .current_dir(&self.root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Couldn't run git: {e}"))?;
        let (mut to, mut from, mut errors) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
        let input = input.to_vec();
        thread::spawn(move || to.write_all(&input));
        let out = thread::spawn(move || {
            let mut all = Vec::new();
            let _ = from.read_to_end(&mut all);
            all
        });
        let err = thread::spawn(move || {
            let mut all = Vec::new();
            let _ = errors.read_to_end(&mut all);
            all
        });
        let mut pause = 1;
        let status = loop {
            if let Some(status) = child.try_wait().map_err(text)? {
                break status;
            }
            if Instant::now() > until {
                let _ = child.kill();
                let _ = child.wait();
                return Err("It took too long.".into());
            }
            thread::sleep(Duration::from_millis(pause));
            pause = (pause * 2).min(20);
        };
        let err = String::from_utf8_lossy(&err.join().unwrap_or_default()).trim().to_string();
        Ok(Output { ok: status.success(), out: out.join().unwrap_or_default(), err })
    }

    fn git(&self, args: &[&str], input: &[u8], until: Instant) -> Result<Vec<u8>, String> {
        let done = self.run(args, input, until)?;
        if done.ok { Ok(done.out) } else { Err(done.err) }
    }

    fn word(&self, args: &[&str], input: &[u8], until: Instant) -> Result<String, String> {
        Ok(String::from_utf8_lossy(&self.git(args, input, until)?).trim().to_string())
    }

    fn prepare(&self, until: Instant) -> Result<(), String> {
        // Left behind when the app was closed halfway. Nothing else uses this store.
        let _ = fs::remove_file(self.dir.join("index.lock"));
        if self.dir.join("info").join("attributes").exists() {
            return Ok(());
        }
        fs::create_dir_all(&self.dir).map_err(text)?;
        self.git(&["init", "-q", "--template="], b"", until)?;
        fs::create_dir_all(self.dir.join("info")).map_err(text)?;
        // Files this project hides from git in its own private list.
        let own = quiet("git").args(["rev-parse", "--git-path", "info/exclude"]).current_dir(&self.root).output().map_err(text)?;
        let own = fs::read_to_string(self.root.join(String::from_utf8_lossy(&own.stdout).trim())).unwrap_or_default();
        fs::write(self.dir.join("info/exclude"), format!("{SKIP}{own}\n")).map_err(text)?;
        fs::write(self.dir.join("info/attributes"), AS_IS).map_err(text)
    }

    /// Records how every file is now. The result holds the files, and a list of what had to be left out.
    fn snapshot(&self, until: Instant) -> Result<String, String> {
        self.prepare(until)?;
        let new = list(&self.git(&["ls-files", "-z", "--others", "--exclude-standard"], b"", until)?);
        if new.len() > MANY {
            return Err("There are too many files.".into());
        }
        let mut total = 0;
        let mut out = String::new();
        for path in &new {
            // A trailing slash is another git project inside this one.
            let size = if path.ends_with('/') { u64::MAX } else { fs::symlink_metadata(self.root.join(path)).map_or(0, |m| m.len()) };
            if size > LARGE {
                out.push('/');
                for c in path.chars() {
                    if matches!(c, '\\' | '*' | '?' | '[' | ' ') {
                        out.push('\\');
                    }
                    out.push(c);
                }
                out.push('\n');
            } else {
                total += size;
            }
        }
        if total > TOTAL {
            return Err("The files are too big.".into());
        }
        if !out.is_empty() {
            fs::OpenOptions::new().append(true).open(self.dir.join("info/exclude")).and_then(|mut f| f.write_all(out.as_bytes())).map_err(text)?;
        }
        // Side by side, because every message waits for this.
        let (added, left) = thread::scope(|s| {
            let left = s.spawn(|| self.git(&["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"], b"", until));
            (self.run(&["add", "-A", "--ignore-errors", "."], b"", until), left.join().unwrap())
        });
        let (added, mut left) = (added?, left?);
        if !added.ok {
            // Some files couldn't be read, such as ones another program has locked.
            left.extend(self.git(&["ls-files", "-z", "--others", "--modified", "--exclude-standard"], b"", until)?);
        }
        let files = self.word(&["write-tree"], b"", until)?;
        let left = self.word(&["hash-object", "-w", "--no-filters", "--stdin"], &left, until)?;
        let id = self.word(&["mktree"], format!("040000 tree {files}\tfiles\n100644 blob {left}\tleft\n").as_bytes(), until)?;
        self.git(&["update-ref", &format!("refs/kept/{id}"), &id], b"", until)?;
        Ok(id)
    }

    /// What a snapshot had to leave out.
    fn left(&self, id: &str, until: Instant) -> Result<HashSet<String>, String> {
        Ok(list(&self.git(&["cat-file", "blob", &format!("{id}:left")], b"", until)?).into_iter().collect())
    }

    fn diff(&self, a: &str, b: &str, until: Instant) -> Result<Vec<(String, Version, Version)>, String> {
        if a == b {
            return Ok(vec![]);
        }
        let out = self.git(&["diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", &format!("{a}:files"), &format!("{b}:files")], b"", until)?;
        let out: Vec<&[u8]> = out.split(|b| *b == 0).collect();
        let version = |mode: &str, hash: &str| (mode != "000000").then(|| (mode.to_string(), hash.to_string()));
        Ok(out
            .chunks_exact(2)
            .filter_map(|pair| {
                let about = String::from_utf8_lossy(pair[0]).to_string();
                let about: Vec<&str> = about.trim_start_matches(':').split(' ').collect();
                let path = String::from_utf8(pair[1].to_vec()).ok()?;
                // 160000 is another git project inside this one.
                (about.len() >= 4 && about[0] != "160000" && about[1] != "160000").then(|| (path, version(about[0], about[2]), version(about[1], about[3])))
            })
            .collect())
    }

    fn lines(&self, a: &str, b: &str, most: usize, until: Instant) -> Result<Option<String>, String> {
        let out = self.git(&["diff-tree", "-r", "-p", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", &format!("{a}:files"), &format!("{b}:files")], b"", until)?;
        Ok((out.len() <= most).then(|| String::from_utf8_lossy(&out).trim_end().to_string()))
    }

    /// Works out what undoing these turns, oldest first, would do to the files as they are in `current`.
    fn plan(&self, turns: &[Turn], current: &str, until: Instant) -> Result<Vec<Undo>, String> {
        struct Seen {
            first: Version,
            from: String,
            now: Version,
            touched: bool,
        }
        let mut seen: BTreeMap<String, Seen> = BTreeMap::new();
        let mut unsure = self.left(current, until)?;
        for (n, turn) in turns.iter().enumerate() {
            let next = turns.get(n + 1).map_or(current, |t| &t.before);
            let after = turn.after.as_deref().unwrap_or(next);
            // Anything left out before the turn may look new after it, when it was there all along.
            let left = self.left(&turn.before, until)?;
            for (path, old, new) in self.diff(&turn.before, after, until)? {
                if covers(&left, &path) {
                    unsure.insert(path.clone());
                }
                seen.entry(path).and_modify(|s| s.now = new.clone()).or_insert(Seen { first: old, from: turn.before.clone(), now: new, touched: false });
            }
            unsure.extend(self.left(after, until)?);
            // From here to the next turn, any changes are someone else's.
            for (path, _, new) in self.diff(after, next, until)? {
                if let Some(s) = seen.get_mut(&path) {
                    s.now = new;
                    s.touched = true;
                }
            }
        }
        Ok(seen
            .into_iter()
            .filter(|(path, s)| s.now != s.first && !covers(&unsure, path))
            .map(|(path, s)| Undo {
                root: self.root.display().to_string(),
                kind: if s.first.is_none() { Kind::Added } else if s.now.is_none() { Kind::Deleted } else { Kind::Changed },
                now: s.now.map_or(String::new(), |(mode, hash)| format!("{mode} {hash}")),
                path,
                touched: s.touched,
                from: s.from,
            })
            .collect())
    }

    /// Puts the picked files back. Any that changed since they were picked are left alone.
    fn undo(&self, turns: &[Turn], picks: &[Pick], until: Instant) -> Result<Undone, String> {
        let before = self.snapshot(until)?;
        let picked: HashMap<&str, &str> = picks.iter().map(|p| (p.path.as_str(), p.now.as_str())).collect();
        let plan: Vec<Undo> = self.plan(turns, &before, until)?.into_iter().filter(|u| picked.get(u.path.as_str()) == Some(&u.now.as_str())).collect();
        let mut back: BTreeMap<&str, Vec<u8>> = BTreeMap::new();
        for u in &plan {
            if u.kind != Kind::Added {
                let paths = back.entry(&u.from).or_default();
                paths.extend(u.path.as_bytes());
                paths.push(0);
                continue;
            }
            let file = self.root.join(&u.path);
            if fs::remove_file(&file).is_ok() {
                // Folders it leaves empty go too.
                for folder in file.ancestors().skip(1).take_while(|f| *f != self.root) {
                    if fs::remove_dir(folder).is_err() {
                        break;
                    }
                }
            }
        }
        for (id, paths) in back {
            // Whatever fails shows up below, because every file is looked at again.
            let _ = self.run(&["checkout", "-q", "-f", &format!("{id}:files"), "--pathspec-from-file=-", "--pathspec-file-nul"], &paths, until);
        }
        // Files have moved by now, so whatever happens next, there has to be a way back.
        let turn = |after| Turn { root: self.root.display().to_string(), before: before.clone(), after };
        let looked = self.snapshot(until).and_then(|after| Ok((self.plan(turns, &after, until)?, self.left(&after, until)?, after)));
        let Ok((still, missed, after)) = looked else {
            return Ok(Undone { turns: vec![turn(None)], done: plan.into_iter().map(|u| u.path).collect(), failed: vec![] });
        };
        let still: HashSet<String> = still.into_iter().map(|u| u.path).collect();
        let done: Vec<String> = plan.into_iter().map(|u| u.path).filter(|p| !still.contains(p) && !covers(&missed, p)).collect();
        let failed = picks.iter().map(|p| &p.path).filter(|p| !done.contains(p)).cloned().collect();
        Ok(Undone { turns: vec![turn(Some(after))], done, failed })
    }

    /// Forgets the snapshots no chat uses any more.
    fn tidy(&self, kept: &HashSet<String>, until: Instant) -> Result<(), String> {
        let refs = self.word(&["for-each-ref", "--format=%(refname:lstrip=2)", "refs/kept"], b"", until)?;
        let gone: String = refs.lines().filter(|id| !kept.contains(*id)).map(|id| format!("delete refs/kept/{id}\n")).collect();
        if !gone.is_empty() {
            self.git(&["update-ref", "--stdin"], gone.as_bytes(), until)?;
        }
        let loose = self.word(&["count-objects"], b"", until)?;
        let loose: u32 = loose.split(' ').next().and_then(|n| n.parse().ok()).unwrap_or(0);
        if !gone.is_empty() || loose > 2000 {
            self.git(&["gc", "-q", "--prune=now"], b"", until)?;
        }
        Ok(())
    }
}

fn base(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(text)?.join("snapshots"))
}

/// Turns by the project they were in, each in the order they came.
fn by_root(turns: Vec<Turn>) -> Vec<(String, Vec<Turn>)> {
    let mut roots: Vec<(String, Vec<Turn>)> = vec![];
    for turn in turns {
        match roots.iter_mut().find(|(root, _)| *root == turn.root) {
            Some((_, all)) => all.push(turn),
            None => roots.push((turn.root.clone(), vec![turn])),
        }
    }
    roots
}

#[tauri::command(async)]
pub fn snapshot(app: AppHandle, state: State<Snapshots>, cwd: String) -> Result<Snapshot, String> {
    let store = Store::of(&base(&app)?, &cwd)?;
    // A whole drive or home folder isn't a project.
    if store.root.parent().is_none() || app.path().home_dir().is_ok_and(|h| h.components().eq(store.root.components())) {
        return Err("This folder is too big.".into());
    }
    if state.too_big.lock().unwrap().contains(&store.dir) {
        return Err("This folder is too big.".into());
    }
    let folder = state.using(&store.dir);
    let _one = folder.lock().unwrap_or_else(|e| e.into_inner());
    let first = !store.dir.join("index").exists();
    let id = store.snapshot(Instant::now() + PATIENCE).inspect_err(|_| {
        if first {
            // Not tried again until the app restarts, so messages aren't held up each time.
            state.too_big.lock().unwrap().insert(store.dir.clone());
            let _ = fs::remove_dir_all(&store.dir);
        }
    })?;
    Ok(Snapshot { root: store.root.display().to_string(), id })
}

/// The files that differ between a turn's two snapshots.
#[tauri::command(async)]
pub fn files_changed(app: AppHandle, state: State<Snapshots>, turn: Turn) -> Result<Vec<String>, String> {
    let store = Store::at(&base(&app)?, Path::new(&turn.root));
    let folder = state.using(&store.dir);
    let _one = folder.lock().unwrap_or_else(|e| e.into_inner());
    let after = turn.after.clone().ok_or("There's nothing to compare with.")?;
    Ok(store.plan(&[turn], &after, Instant::now() + PATIENCE)?.into_iter().map(|u| u.path).collect())
}

/// The changed lines between a turn's two snapshots. Nothing when that's more than `most` letters.
#[tauri::command(async)]
pub fn lines_changed(app: AppHandle, state: State<Snapshots>, turn: Turn, most: usize) -> Result<Option<String>, String> {
    let store = Store::at(&base(&app)?, Path::new(&turn.root));
    let folder = state.using(&store.dir);
    let _one = folder.lock().unwrap_or_else(|e| e.into_inner());
    let after = turn.after.ok_or("There's nothing to compare with.")?;
    store.lines(&turn.before, &after, most, Instant::now() + PATIENCE)
}

/// What undoing these turns would do.
#[tauri::command(async)]
pub fn undo_plan(app: AppHandle, state: State<Snapshots>, turns: Vec<Turn>) -> Result<Vec<Undo>, String> {
    let mut all = vec![];
    for (root, turns) in by_root(turns) {
        let store = Store::at(&base(&app)?, Path::new(&root));
        let folder = state.using(&store.dir);
        let _one = folder.lock().unwrap_or_else(|e| e.into_inner());
        let until = Instant::now() + PATIENCE * 3;
        let current = store.snapshot(until)?;
        all.extend(store.plan(&turns, &current, until)?);
    }
    Ok(all)
}

#[tauri::command(async)]
pub fn undo_apply(app: AppHandle, state: State<Snapshots>, turns: Vec<Turn>, picks: Vec<Pick>) -> Result<Undone, String> {
    let mut all = Undone { turns: vec![], done: vec![], failed: vec![] };
    let mut picks = picks;
    for (root, turns) in by_root(turns) {
        let store = Store::at(&base(&app)?, Path::new(&root));
        let (mine, others): (Vec<Pick>, Vec<Pick>) = picks.into_iter().partition(|p| Path::new(&p.root) == store.root);
        picks = others;
        if mine.is_empty() {
            continue;
        }
        let folder = state.using(&store.dir);
        let _one = folder.lock().unwrap_or_else(|e| e.into_inner());
        let undone = store.undo(&turns, &mine, Instant::now() + PATIENCE * 6)?;
        all.turns.extend(undone.turns);
        all.done.extend(undone.done);
        all.failed.extend(undone.failed);
    }
    Ok(all)
}

/// Clears out snapshots that belong to deleted chats.
#[tauri::command(async)]
pub fn snapshots_tidy(app: AppHandle, state: State<Snapshots>, turns: Vec<Turn>) -> Result<(), String> {
    let base = base(&app)?;
    let mut kept: HashMap<PathBuf, (PathBuf, HashSet<String>)> = HashMap::new();
    for turn in turns {
        let store = Store::at(&base, Path::new(&turn.root));
        let ids = &mut kept.entry(store.dir).or_insert((store.root, HashSet::new())).1;
        ids.insert(turn.before);
        ids.extend(turn.after);
    }
    let Ok(stores) = fs::read_dir(&base) else { return Ok(()) };
    for dir in stores.flatten().map(|e| e.path()) {
        let folder = state.folder(&dir);
        let _one = folder.lock().unwrap_or_else(|e| e.into_inner());
        // These may hold snapshots the list is too old to have.
        if state.used.lock().unwrap().contains(&dir) {
            continue;
        }
        match kept.remove(&dir) {
            Some((root, ids)) if root.exists() => {
                if let Err(e) = (Store { dir, root }).tidy(&ids, Instant::now() + Duration::from_secs(300)) {
                    eprintln!("Couldn't tidy up snapshots: {e}");
                }
            }
            // The project may be on a drive that isn't plugged in.
            Some(_) => {}
            None => {
                let _ = fs::remove_dir_all(dir);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Place {
        store: Store,
        base: PathBuf,
    }
    impl Place {
        fn new(name: &str, git: bool) -> Place {
            let base = std::env::temp_dir().join(format!("foresail-undo-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&base);
            let root = base.join("My project");
            fs::create_dir_all(&root).unwrap();
            if git {
                own(&root, &["init", "-q"]);
            }
            Place { store: Store::of(&base.join("snapshots"), root.to_str().unwrap()).unwrap(), base }
        }
        fn put(&self, path: &str, text: &str) {
            let file = self.store.root.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
        fn read(&self, path: &str) -> Option<String> {
            fs::read_to_string(self.store.root.join(path)).ok()
        }
        fn del(&self, path: &str) {
            fs::remove_file(self.store.root.join(path)).unwrap();
        }
        fn snap(&self) -> String {
            self.store.snapshot(soon()).unwrap()
        }
        fn turn(&self, work: impl FnOnce()) -> Turn {
            let before = self.snap();
            work();
            Turn { root: self.store.root.display().to_string(), before, after: Some(self.snap()) }
        }
        fn plan(&self, turns: &[Turn]) -> Vec<Undo> {
            self.store.plan(turns, &self.snap(), soon()).unwrap()
        }
        /// "kind path", with a star when someone else changed it too.
        fn says(&self, turns: &[Turn]) -> Vec<String> {
            self.plan(turns).iter().map(|u| format!("{:?} {}{}", u.kind, u.path, if u.touched { "*" } else { "" })).collect()
        }
        fn undo(&self, turns: &[Turn]) -> Undone {
            let picks: Vec<Pick> = self.plan(turns).into_iter().map(|u| Pick { root: u.root, path: u.path, now: u.now }).collect();
            self.store.undo(turns, &picks, soon()).unwrap()
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.base).unwrap();
        }
    }
    fn soon() -> Instant {
        Instant::now() + Duration::from_secs(60)
    }
    fn own(root: &Path, args: &[&str]) -> String {
        let out = quiet("git").args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=true"]).args(args).current_dir(root).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).to_string()
    }

    #[test]
    fn shows_the_changed_lines() {
        let p = Place::new("lines", false);
        p.put("a.txt", "one\ntwo\n");
        let turn = p.turn(|| {
            p.put("a.txt", "one\n2\n");
            p.put("new.txt", "hi\n");
        });
        let after = turn.after.unwrap();
        let said = p.store.lines(&turn.before, &after, 5000, soon()).unwrap().unwrap();
        assert!(said.contains("-two\n+2") && said.contains("+hi"), "{said}");
        assert_eq!(p.store.lines(&turn.before, &after, 20, soon()).unwrap(), None);
    }

    #[test]
    fn undoes_and_brings_back() {
        let p = Place::new("basic", false);
        p.put("kept.txt", "mine");
        p.put("notes [1] é.txt", "one\r\ntwo\n");
        p.put("src/gone.txt", "gone");
        let turn = p.turn(|| {
            p.put("notes [1] é.txt", "rewritten");
            p.put("new/deep/made.txt", "made");
            p.del("src/gone.txt");
        });
        p.put("later.txt", "mine too");
        assert_eq!(p.says(&[turn.clone()]), ["Added new/deep/made.txt", "Changed notes [1] é.txt", "Deleted src/gone.txt"]);
        let undone = p.undo(&[turn.clone()]);
        assert_eq!((undone.done.len(), undone.failed.len()), (3, 0));
        // Line endings come back exactly.
        assert_eq!(p.read("notes [1] é.txt").unwrap(), "one\r\ntwo\n");
        assert_eq!(p.read("src/gone.txt").unwrap(), "gone");
        assert!(!p.store.root.join("new").exists());
        assert_eq!((p.read("kept.txt").unwrap(), p.read("later.txt").unwrap()), ("mine".into(), "mine too".into()));
        assert!(p.says(&[turn]).is_empty());
        // Undoing the undo.
        assert_eq!(p.undo(&undone.turns).done.len(), 3);
        assert_eq!((p.read("notes [1] é.txt").unwrap(), p.read("new/deep/made.txt").unwrap(), p.read("src/gone.txt")), ("rewritten".into(), "made".into(), None));
    }

    #[test]
    fn keeps_what_the_person_did() {
        let p = Place::new("mine", false);
        p.put("a.txt", "1");
        p.put("b.txt", "1");
        let one = p.turn(|| p.put("a.txt", "2"));
        p.put("b.txt", "my edit");
        p.put("a.txt", "my edit");
        let two = p.turn(|| {
            p.put("a.txt", "3");
            p.put("b.txt", "agent");
        });
        assert_eq!(p.says(&[one.clone(), two.clone()]), ["Changed a.txt*", "Changed b.txt"]);
        // Just the second message.
        assert_eq!(p.says(&[two.clone()]), ["Changed a.txt", "Changed b.txt"]);
        p.undo(&[two]);
        assert_eq!((p.read("a.txt").unwrap(), p.read("b.txt").unwrap()), ("my edit".into(), "my edit".into()));
        // Changed between looking and pressing the button.
        let picks: Vec<Pick> = p.plan(&[one.clone()]).into_iter().map(|u| Pick { root: u.root, path: u.path, now: u.now }).collect();
        p.put("a.txt", "newest");
        let undone = p.store.undo(&[one], &picks, soon()).unwrap();
        assert_eq!((undone.done.len(), undone.failed), (0, vec!["a.txt".to_string()]));
        assert_eq!(p.read("a.txt").unwrap(), "newest");
    }

    #[test]
    fn never_deletes_files_it_had_ignored() {
        let p = Place::new("ignored", true);
        p.put(".gitignore", "secrets/\n*.key\n");
        p.put("secrets/one.txt", "secret");
        p.put("my.key", "secret");
        p.put("node_modules/x/index.js", "x");
        let turn = p.turn(|| {
            p.put(".gitignore", "");
            p.put("made.txt", "made");
        });
        assert_eq!(p.says(&[turn.clone()]), ["Changed .gitignore", "Added made.txt"]);
        p.undo(&[turn]);
        assert_eq!((p.read("secrets/one.txt").unwrap(), p.read("my.key").unwrap()), ("secret".into(), "secret".into()));
        assert_eq!(p.read("made.txt"), None);
    }

    #[test]
    fn leaves_the_projects_git_alone() {
        let p = Place::new("git", true);
        p.put("a.txt", "one\n");
        p.put(".gitattributes", "* text=auto eol=crlf\n");
        own(&p.store.root, &["add", "-A"]);
        own(&p.store.root, &["commit", "-qm", "first"]);
        p.put("staged.txt", "staged");
        own(&p.store.root, &["add", "staged.txt"]);
        let state = || (own(&p.store.root, &["log", "--all", "--format=%H"]), own(&p.store.root, &["diff", "--cached", "--name-only"]), own(&p.store.root, &["count-objects"]));
        let before = state();
        let turn = p.turn(|| p.put("a.txt", "two\n"));
        p.undo(&[turn]);
        assert_eq!(state(), before);
        assert_eq!(p.read("a.txt").unwrap(), "one\n");
        // The agent commits its work. Its files go back and the commit stays.
        let turn = p.turn(|| {
            p.put("a.txt", "three\n");
            own(&p.store.root, &["commit", "-qam", "second"]);
        });
        assert_eq!(p.undo(&[turn]).done, ["a.txt"]);
        assert_eq!(p.read("a.txt").unwrap(), "one\n");
        assert_eq!(own(&p.store.root, &["log", "--format=%s"]), "second\nfirst\n");
    }

    #[test]
    fn copes_with_projects_inside_large_files_and_swaps() {
        let p = Place::new("odd", false);
        for inner in ["inner", "empty"] {
            p.put(&format!("{inner}/file.txt"), "inner");
            own(&p.store.root.join(inner), &["init", "-q"]);
        }
        own(&p.store.root.join("inner"), &["add", "-A"]);
        own(&p.store.root.join("inner"), &["commit", "-qm", "x"]);
        fs::File::create(p.store.root.join("big [1].bin")).unwrap().set_len(LARGE + 1).unwrap();
        p.put("thing", "a file");
        p.put("sub/file.txt", "sub");
        let turn = p.turn(|| {
            p.put("inner/file.txt", "changed");
            fs::File::create(p.store.root.join("big2.bin")).unwrap().set_len(LARGE + 1).unwrap();
            fs::write(p.store.root.join("big [1].bin"), "small now").unwrap();
            p.del("thing");
            p.put("thing/now/folder.txt", "x");
            own(&p.store.root.join("sub"), &["init", "-q"]);
            p.put("sub/file.txt", "changed");
        });
        let says = p.says(&[turn.clone()]);
        assert!(says.contains(&"Deleted thing".to_string()) && says.contains(&"Added thing/now/folder.txt".to_string()), "{says:?}");
        assert!(!says.iter().any(|s| s.contains("big") || s.contains("inner")), "{says:?}");
        assert!(p.undo(&[turn]).failed.is_empty());
        assert_eq!(p.read("thing").unwrap(), "a file");
        assert_eq!(p.read("sub/file.txt").unwrap(), "sub");
        assert!(p.store.root.join("sub/.git").exists() && p.read("big [1].bin").is_some());
    }

    #[test]
    fn undoes_a_turn_the_app_closed_on() {
        let p = Place::new("closed", false);
        p.put("a.txt", "1");
        let mut one = p.turn(|| p.put("a.txt", "2"));
        one.after = None;
        let two = p.turn(|| p.put("b.txt", "2"));
        assert_eq!(p.says(&[one.clone()]), ["Changed a.txt", "Added b.txt"]);
        assert_eq!(p.says(&[one, two]), ["Changed a.txt", "Added b.txt"]);
    }

    #[cfg(windows)]
    #[test]
    fn copes_with_locked_files() {
        use std::os::windows::fs::OpenOptionsExt;
        let p = Place::new("locked", false);
        let lock = |path: &str| fs::OpenOptions::new().read(true).share_mode(0).open(p.store.root.join(path)).unwrap();
        p.put("a.txt", "1");
        p.put("busy.db", "mine");
        // It can't be read before the turn, so it must not look like something the agent made.
        let held = lock("busy.db");
        let before = p.snap();
        drop(held);
        p.put("a.txt", "2");
        let turn = Turn { root: p.store.root.display().to_string(), before, after: Some(p.snap()) };
        assert_eq!(p.says(&[turn.clone()]), ["Changed a.txt"]);
        // Locked while undoing.
        let picks: Vec<Pick> = p.plan(&[turn.clone()]).into_iter().map(|u| Pick { root: u.root, path: u.path, now: u.now }).collect();
        let held = fs::OpenOptions::new().read(true).share_mode(1).open(p.store.root.join("a.txt")).unwrap();
        let undone = p.store.undo(&[turn.clone()], &picks, soon()).unwrap();
        assert_eq!((undone.done.len(), undone.failed), (0, vec!["a.txt".to_string()]));
        drop(held);
        assert_eq!(p.undo(&[turn]).done, ["a.txt"]);
        assert_eq!((p.read("a.txt").unwrap(), p.read("busy.db").unwrap()), ("1".into(), "mine".into()));
    }

    #[test]
    fn tidies_only_what_nothing_uses() {
        let p = Place::new("tidy", false);
        p.put("a.txt", "1");
        let one = p.turn(|| p.put("a.txt", "2"));
        let two = p.turn(|| p.put("a.txt", "3"));
        p.store.tidy(&[two.before.clone(), two.after.clone().unwrap()].into(), soon()).unwrap();
        assert!(p.store.left(&one.before, soon()).is_err());
        assert_eq!(p.undo(&[two]).done, ["a.txt"]);
        assert_eq!(p.read("a.txt").unwrap(), "2");
    }

    /// How long snapshots of a real project take: MEASURE=folder;folder cargo test measure_snapshots -- --ignored --nocapture
    #[test]
    #[ignore]
    fn measure_snapshots() {
        for root in std::env::var("MEASURE").unwrap().split(';') {
            let base = std::env::temp_dir().join(format!("foresail-measure-{}", std::process::id()));
            let store = Store::of(&base, root).unwrap();
            let time = |_| {
                let start = Instant::now();
                (store.snapshot(soon()).map(|_| ()), start.elapsed())
            };
            println!("{root}: {:?}", [0, 1, 2].map(time));
            println!("  files {}", list(&store.git(&["ls-files", "-z"], b"", soon()).unwrap_or_default()).len());
            fs::remove_dir_all(&base).unwrap();
        }
    }
}
