//! A project's own checks, such as its tests.

use std::{collections::HashMap, fs, path::Path};

/// The program, arguments and variables that run a project's checks. Each line has to succeed before the next one starts.
#[tauri::command(async)]
pub fn check_command(script: String) -> (String, Vec<String>, HashMap<String, String>) {
    let script = script.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" && ");
    // Test runners that stay open to watch for changes don't when this is set.
    let mut env = HashMap::from([("CI".to_string(), "1".to_string())]);
    if cfg!(windows) {
        // Not PowerShell, where && may not work and npm can be blocked. As a variable, quotes come through as they were written.
        env.insert("FORESAIL_CHECK".into(), script);
        ("cmd".into(), ["/d", "/c", "%FORESAIL_CHECK%"].map(String::from).to_vec(), env)
    } else {
        ("sh".into(), vec!["-lc".into(), script], env)
    }
}

/// The checks a project most likely has, going by its files.
#[tauri::command(async)]
pub fn check_suggest(path: String) -> Option<String> {
    let root = Path::new(&path);
    let has = |name: &str| root.join(name).exists();
    let package = fs::read_to_string(root.join("package.json")).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(t.trim_start_matches('\u{feff}')).ok());
    if let Some(test) = package.as_ref().and_then(|p| p["scripts"]["test"].as_str())
        && !test.contains("no test specified")
    {
        let with = if has("pnpm-lock.yaml") { "pnpm test" } else if has("yarn.lock") { "yarn test" } else if has("bun.lock") || has("bun.lockb") { "bun run test" } else { "npm test" };
        return Some(with.into());
    }
    let known = [("Cargo.toml", "cargo test"), ("go.mod", "go test ./..."), ("pytest.ini", "python -m pytest"), ("conftest.py", "python -m pytest")];
    if let Some((_, command)) = known.iter().find(|(file, _)| has(file)) {
        return Some(command.to_string());
    }
    if fs::read_to_string(root.join("pyproject.toml")).is_ok_and(|t| t.contains("pytest")) {
        return Some("python -m pytest".into());
    }
    let dotnet = fs::read_dir(root).ok()?.flatten().any(|f| f.path().extension().is_some_and(|e| e == "sln" || e == "slnx"));
    dotnet.then(|| "dotnet test".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(script: &str) -> (bool, String) {
        let (program, args, env) = check_command(script.into());
        let out = crate::agents::quiet(program).args(args).envs(env).output().unwrap();
        (out.status.success(), String::from_utf8_lossy(&out.stdout).trim().replace("\r\n", "\n"))
    }

    #[test]
    fn runs_lines_until_one_fails() {
        assert_eq!(run("git --version\n\n  echo two  "), { let (_, v) = run("git --version"); (true, format!("{v}\ntwo")) });
        assert_eq!(run("echo one\ngit not-a-command\necho three").0, false);
        assert!(!run("echo one\ngit not-a-command\necho three").1.contains("three"));
        assert!(!run("git not-a-command && echo two").0);
        // Quotes and spaces arrive as they were written.
        assert_eq!(run(r#"git -c "user.name=Two  words" config user.name"#), (true, "Two  words".into()));
        assert_eq!(run(r#""git" -c "a.b=x & y" config a.b"#), (true, "x & y".into()));
    }

    #[test]
    fn suggests_what_the_project_uses() {
        let root = std::env::temp_dir().join(format!("foresail-checks-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let ask = || check_suggest(root.display().to_string());
        let mut seen = vec![ask()];
        fs::write(root.join("Cargo.toml"), "").unwrap();
        seen.push(ask());
        fs::write(root.join("package.json"), r#"{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}"#).unwrap();
        seen.push(ask());
        fs::write(root.join("package.json"), r#"{"scripts":{"test":"vitest"}}"#).unwrap();
        seen.push(ask());
        fs::write(root.join("pnpm-lock.yaml"), "").unwrap();
        seen.push(ask());
        fs::remove_dir_all(&root).unwrap();
        assert_eq!(seen, [None, Some("cargo test"), Some("cargo test"), Some("npm test"), Some("pnpm test")].map(|s| s.map(String::from)));
    }
}
