//! Tools every agent can use. What's secret about them is kept by Windows Credential Manager, one entry for each value,
//! and only handed to the agent as it starts.

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs};
use tauri::{AppHandle, Manager};

/// One saved value, and what the agent should find it as.
#[derive(Deserialize)]
pub struct Secret {
    id: String,
    name: String,
    #[serde(rename = "as")]
    var: String,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Adopted {
    command: Option<String>,
    args: Vec<String>,
    url: Option<String>,
    /// The names of what was put away.
    secrets: Vec<String>,
}

fn entry(app: &AppHandle, id: &str, name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, &format!("tool:{id}:{name}")).map_err(|e| e.to_string())
}

fn keep(app: &AppHandle, id: &str, name: &str, value: &str) -> Result<(), String> {
    entry(app, id, name)?.set_password(value).map_err(|e| match e {
        keyring::Error::TooLong(..) => format!("{name} is too long for Windows to keep."),
        e => format!("Windows couldn't save {name}: {e}"),
    })
}

#[tauri::command(async)]
pub fn tool_secrets_save(app: AppHandle, id: String, values: HashMap<String, String>) -> Result<(), String> {
    values.iter().try_for_each(|(name, value)| keep(&app, &id, name, value.trim()))
}

#[tauri::command(async)]
pub fn tool_secrets_remove(app: AppHandle, id: String, names: Vec<String>) -> Result<(), String> {
    for name in names {
        match entry(&app, &id, &name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

/// The saved values, by the names the agent looks for.
pub fn variables(app: &AppHandle, secrets: Vec<Secret>) -> Result<HashMap<String, String>, String> {
    secrets
        .into_iter()
        .filter_map(|s| match entry(app, &s.id, &s.name).map(|e| e.get_password()) {
            Ok(Ok(value)) => Some(Ok((s.var, value))),
            // The tool will say what it's missing, which is no reason to keep the agent from starting.
            Ok(Err(keyring::Error::NoEntry)) => None,
            Ok(Err(e)) => Some(Err(e.to_string())),
            Err(e) => Some(Err(e)),
        })
        .collect()
}

/// Splits one of Claude Code's tools into what can be shown and what has to be put away.
fn split(tool: &serde_json::Value) -> Option<(Adopted, HashMap<String, String>)> {
    let text = |key: &str| tool.get(key).and_then(|v| v.as_str()).map(str::to_string);
    let (command, url) = (text("command"), text("url"));
    if command.is_none() == url.is_none() {
        return None;
    }
    let mut args: Vec<String> = tool.get("args").and_then(|a| a.as_array()).into_iter().flatten().filter_map(|a| a.as_str().map(str::to_string)).collect();
    let mut command = command;
    // Claude Code needs this in front on Windows. Foresail adds it by itself.
    if command.as_deref().is_some_and(|c| c.eq_ignore_ascii_case("cmd")) && args.first().is_some_and(|a| a.eq_ignore_ascii_case("/c")) && args.len() > 1 {
        args.remove(0);
        command = Some(args.remove(0));
    }
    let values: HashMap<String, String> = tool
        .get(if url.is_some() { "headers" } else { "env" })
        .and_then(|v| v.as_object())
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string())))
        .collect();
    let mut secrets: Vec<String> = values.keys().cloned().collect();
    secrets.sort();
    Some((Adopted { command, args, url, secrets }, values))
}

/// Takes over a tool that was set up in Claude Code. Its keys go straight from there to Credential Manager.
#[tauri::command(async)]
pub fn tool_adopt(app: AppHandle, id: String, name: String) -> Result<Adopted, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let gone = || format!("Couldn't find {name} in Claude Code's settings.");
    let text = fs::read_to_string(home.join(".claude.json")).map_err(|_| gone())?;
    let all: serde_json::Value = serde_json::from_str(&text).map_err(|_| gone())?;
    let (tool, values) = all.get("mcpServers").and_then(|s| s.get(&name)).and_then(split).ok_or_else(gone)?;
    values.iter().try_for_each(|(k, v)| keep(&app, &id, k, v))?;
    Ok(tool)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_keys_apart_from_the_rest() {
        let (tool, values) = split(&serde_json::json!({ "command": "cmd", "args": ["/c", "npx", "-y", "notes"], "env": { "TOKEN": "s3cret" } })).unwrap();
        assert_eq!(tool, Adopted { command: Some("npx".into()), args: vec!["-y".into(), "notes".into()], url: None, secrets: vec!["TOKEN".into()] });
        assert_eq!(values["TOKEN"], "s3cret");
        let (tool, values) = split(&serde_json::json!({ "type": "http", "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer x" } })).unwrap();
        assert_eq!((tool.url.as_deref(), tool.secrets, values.len()), (Some("https://example.com/mcp"), vec!["Authorization".to_string()], 1));
        assert!(split(&serde_json::json!({ "type": "sdk" })).is_none());
    }
}
