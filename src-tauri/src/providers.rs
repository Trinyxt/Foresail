//! Services people add with an API key of their own. The key is kept by Windows Credential Manager,
//! never in the app's own files, together with the one address it may be sent to.

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, time::Duration};
use tauri::{AppHandle, Manager, Url};

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// Takes the same requests as Anthropic, so Claude Code can use it.
    Anthropic,
    /// Takes the same requests as OpenAI, so Codex can use it.
    Openai,
}

#[derive(Serialize, Deserialize)]
struct Saved {
    url: String,
    kind: Kind,
    key: String,
    /// The key goes in `x-api-key` instead of `Authorization`.
    header: bool,
}

#[derive(Serialize)]
pub struct Answer {
    status: u16,
    body: String,
}

fn entry(app: &AppHandle, id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(&app.config().identifier, id).map_err(|e| e.to_string())
}

fn load(app: &AppHandle, id: &str) -> Result<Option<Saved>, String> {
    match entry(app, id)?.get_password() {
        Ok(text) => Ok(serde_json::from_str(&text).ok()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// On this computer or the home network, where there's no https and often no key.
fn nearby(url: &Url) -> bool {
    url.host_str().is_some_and(|host| {
        let host = host.trim_matches(['[', ']']);
        host == "localhost"
            || host.parse::<std::net::IpAddr>().is_ok_and(|ip| match ip {
                std::net::IpAddr::V4(v4) => v4.is_loopback() || v4.is_private(),
                std::net::IpAddr::V6(v6) => v6.is_loopback(),
            })
    })
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        // A redirect could carry the key somewhere else.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .build()
        .into()
}

fn request(s: &Saved, path: &str, post: bool) -> Result<Answer, String> {
    let agent = agent();
    let (name, value) = if s.header { ("x-api-key", s.key.clone()) } else { ("Authorization", format!("Bearer {}", s.key)) };
    let base = if s.kind == Kind::Anthropic { format!("{}/v1", s.url) } else { s.url.clone() };
    let url = format!("{base}{path}");
    let sent = if post {
        agent.post(&url).header(name, value).header("anthropic-version", "2023-06-01").header("content-type", "application/json").send("{}")
    } else {
        agent.get(&url).header(name, value).header("anthropic-version", "2023-06-01").call()
    };
    let mut response = sent.map_err(|_| format!("Couldn't reach {}. Check the address and your connection.", s.url))?;
    let body = response.body_mut().read_to_string().map_err(|_| "The answer was cut short. Try again.")?;
    Ok(Answer { status: response.status().as_u16(), body })
}

/// The models this provider lists, or nothing when it has no key yet.
#[tauri::command(async)]
pub fn provider_models(app: AppHandle, id: String) -> Result<Option<Answer>, String> {
    load(&app, &id)?.map(|s| request(&s, "/models", false)).transpose()
}

/// How many tokens well-known models hold, from a public list. Nothing about the person or their models is sent.
#[tauri::command(async)]
pub fn model_sizes() -> Result<Vec<(String, u64)>, String> {
    let mut answer = agent().get("https://openrouter.ai/api/v1/models").call().map_err(|e| e.to_string())?;
    let body = answer.body_mut().with_config().limit(20 << 20).read_to_string().map_err(|e| e.to_string())?;
    let list: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    let models = list["data"].as_array().ok_or("There's no list of models there.")?;
    Ok(models.iter().filter_map(|m| Some((m["id"].as_str()?.to_string(), m["context_length"].as_u64()?))).collect())
}

/// Where to ask for effort levels, and whether the key may go along. It only ever goes to the server it's for.
fn efforts_at(server: &str, given: Option<&str>) -> Result<(Url, bool), String> {
    let server = Url::parse(server).map_err(|e| e.to_string())?;
    let Some(given) = given else {
        let base = server.as_str().trim_end_matches('/');
        let base = if base.ends_with("/v1") { base.to_string() } else { format!("{base}/v1") };
        return Url::parse(&format!("{base}/models/reasoning-efforts")).map(|u| (u, true)).map_err(|e| e.to_string());
    };
    let url = Url::parse(given.trim()).map_err(|_| "The address for reasoning levels isn't complete. It should start with https://")?;
    if url.scheme() != "https" && !(url.scheme() == "http" && nearby(&url)) {
        return Err("The address for reasoning levels has to start with https://.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Leave the name and password out of the address for reasoning levels.".into());
    }
    let same = url.origin() == server.origin();
    Ok((url, same))
}

/// The effort levels a server lists for its models. Without an address, it looks where such a list usually is.
#[tauri::command(async)]
pub fn provider_efforts(app: AppHandle, id: String, url: Option<String>) -> Result<Option<Answer>, String> {
    let Some(s) = load(&app, &id)? else { return Ok(None) };
    let (url, with_key) = efforts_at(&s.url, url.as_deref())?;
    let mut ask = agent().get(url.as_str());
    if with_key {
        ask = if s.header { ask.header("x-api-key", &s.key) } else { ask.header("Authorization", format!("Bearer {}", s.key)) };
    }
    let mut response = ask.call().map_err(|_| "Couldn't reach the address for reasoning levels. Check it and your connection.")?;
    let body = response.body_mut().read_to_string().map_err(|_| "The reasoning levels were cut short. Try again.")?;
    Ok(Some(Answer { status: response.status().as_u16(), body }))
}

/// Checks the address and key, and keeps them if they work. Without a new key, the saved one is used.
#[tauri::command(async)]
pub fn provider_save(app: AppHandle, id: String, url: String, kind: Kind, key: String) -> Result<Answer, String> {
    let parsed = Url::parse(&url).map_err(|_| "That address isn't complete. It should start with https://")?;
    let local = nearby(&parsed);
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && local) {
        return Err("The address has to start with https://, so nobody can read your key on the way.".into());
    }
    if !parsed.username().is_empty() || parsed.query().is_some() || parsed.fragment().is_some() || url.contains(['"', '\'', '%', '&', '^', '|', '<', '>', ' ']) {
        return Err("Use only the server's address, without a key or anything after a question mark.".into());
    }
    let mut key = key.trim().to_string();
    if key.is_empty() {
        match load(&app, &id)? {
            Some(s) if s.url == url => key = s.key,
            Some(_) => return Err("Enter the key again. The saved one was for another address.".into()),
            None if local => key = "none".into(),
            None => return Err("Enter your API key.".into()),
        }
    }
    if !key.chars().all(|c| c.is_ascii_graphic()) {
        return Err("That doesn't look like a key. Copy it again and paste only the key.".into());
    }

    let mut saved = Saved { url, kind, key, header: false };
    let path = if kind == Kind::Anthropic { "/messages" } else { "/responses" };
    // Some services list their models for anyone, so the key is tried on an empty message, which costs nothing.
    let refused = |a: &Answer| a.status == 401 || a.status == 403;
    let mut check = request(&saved, path, true)?;
    if refused(&check) && kind == Kind::Anthropic {
        saved.header = true;
        let second = request(&saved, path, true)?;
        if refused(&second) {
            saved.header = false;
        } else {
            check = second;
        }
    }
    if refused(&check) || check.status == 429 || check.status >= 500 {
        return Ok(check);
    }
    if (300..400).contains(&check.status) || ((check.status == 404 || check.status == 405) && !check.body.contains("model")) {
        let (tool, other) = if kind == Kind::Anthropic { ("Claude Code", "Like OpenAI") } else { ("Codex", "Like Anthropic") };
        return Err(format!("This address doesn't work with {tool}. Check it, or try \"{other}\"."));
    }
    let models = request(&saved, "/models", false)?;
    let text = serde_json::to_string(&saved).map_err(|e| e.to_string())?;
    entry(&app, &id)?.set_password(&text).map_err(|e| format!("Windows couldn't save the key: {e}"))?;
    // The key is fine by now, so a missing list only means the models have to be typed in.
    Ok(Answer { status: 200, body: if models.status == 200 { models.body } else { String::new() } })
}

#[tauri::command(async)]
pub fn provider_remove(app: AppHandle, id: String) -> Result<(), String> {
    match entry(&app, &id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// What makes the command-line tool use this provider, whatever its own settings say. It goes through this app,
/// which puts tool calls right on the way. Also gives back the address, since Codex is told that another way.
pub fn variables(app: &AppHandle, id: &str, run: &str, search: bool) -> Result<(HashMap<&'static str, String>, String), String> {
    let s = load(app, id)?.ok_or("This provider needs a key. Add it on the Agents page.")?;
    let way = app.state::<crate::relay::Relay>().open(run, &s.url, search)?;
    let vars = match s.kind {
        Kind::Openai => HashMap::from([("FORESAIL_API_KEY", s.key)]),
        Kind::Anthropic => HashMap::from([
            ("ANTHROPIC_BASE_URL", way.clone()),
            (if s.header { "ANTHROPIC_API_KEY" } else { "ANTHROPIC_AUTH_TOKEN" }, s.key),
            ("CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST", "1".into()),
        ]),
    };
    Ok((vars, way))
}

#[cfg(test)]
mod tests {
    use super::{efforts_at, model_sizes};

    /// Goes online, so it only runs when it's asked for.
    #[test]
    #[ignore]
    fn reads_the_public_list() {
        let list = model_sizes().unwrap();
        assert!(list.len() > 100 && list.iter().any(|(id, size)| id.contains("claude") && *size >= 200_000), "{}", list.len());
    }

    #[test]
    fn keys_only_go_to_their_own_server() {
        let at = |server, given| efforts_at(server, given).map(|(u, key)| (u.to_string(), key));
        assert_eq!(at("https://a.test", None).unwrap(), ("https://a.test/v1/models/reasoning-efforts".into(), true));
        assert_eq!(at("https://a.test/api/v1", None).unwrap(), ("https://a.test/api/v1/models/reasoning-efforts".into(), true));
        assert_eq!(at("https://a.test/v1", Some(" https://a.test/levels?x=1 ")).unwrap(), ("https://a.test/levels?x=1".into(), true));
        for other in ["https://b.test/levels", "https://a.test:8443/levels", "https://a.test.b.test/levels"] {
            assert!(!at("https://a.test/v1", Some(other)).unwrap().1, "{other}");
        }
        assert!(!at("http://localhost:1/v1", Some("http://localhost:2/levels")).unwrap().1);
        for bad in ["", "a.test/levels", "http://a.test/levels", "file:///c:/x", "https://me:pw@a.test/levels"] {
            assert!(at("https://a.test", Some(bad)).is_err(), "{bad}");
        }
    }
}
