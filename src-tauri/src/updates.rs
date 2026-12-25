//! Asks GitHub what the newest version is. It only looks: getting it is up to the person.

use serde_json::Value;
use std::time::Duration;

const NEWEST: &str = "https://api.github.com/repos/raicug/Foresail/releases/latest";

/// The newest version that's out, such as "0.2.0", or nothing when there isn't one yet.
#[tauri::command(async)]
pub fn newest_version() -> Result<Option<String>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).http_status_as_error(false).build().into();
    let mut answer = agent.get(NEWEST).header("User-Agent", "Foresail").header("Accept", "application/vnd.github+json").call().map_err(|_| "Couldn't reach GitHub. Check your connection and try again.")?;
    match answer.status().as_u16() {
        200 => {
            let about: Value = serde_json::from_str(&answer.body_mut().read_to_string().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            Ok(about["tag_name"].as_str().map(|t| t.trim_start_matches('v').to_string()))
        }
        404 => Ok(None),
        403 | 429 => Err("GitHub is getting too many requests from your connection. Try again in an hour.".into()),
        other => Err(format!("GitHub couldn't answer (error {other}). Try again later.")),
    }
}
