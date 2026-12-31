//! Web search for models whose service has none. Claude Code leaves searching to the service it talks to, and most
//! only know how to do that for Claude, so every search came back empty. This looks it up with Exa's free search and
//! answers the way Claude Code expects it.

use serde_json::{json, Value};
use std::time::Duration;

const AT: &str = "https://mcp.exa.ai/mcp";
const RESULTS: usize = 6;
/// Enough to tell whether a page is worth opening.
const WORDS: usize = 1200;

#[derive(Debug, PartialEq)]
pub struct Ask {
    query: String,
    allowed: Vec<String>,
    blocked: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub struct Found {
    title: String,
    url: String,
    text: String,
}

/// What a request wants to have looked up. Nothing when it isn't for a search, or when Claude does it.
pub fn asked(request: &Value) -> Option<Ask> {
    let tool = request["tools"].as_array()?.iter().find(|t| t["type"].as_str().is_some_and(|t| t.starts_with("web_search_")))?;
    if request["model"].as_str()?.to_ascii_lowercase().contains("claude") {
        return None;
    }
    let said = &request["messages"].as_array()?.last()?["content"];
    let said = said.as_str().or_else(|| said.as_array()?.iter().rev().find_map(|p| p["text"].as_str()))?;
    let query = said.split_once("search for the query:").map_or(said, |(_, q)| q).trim();
    let hosts = |key: &str| tool[key].as_array().into_iter().flatten().filter_map(|h| h.as_str().map(str::to_ascii_lowercase)).collect();
    Some(Ask { query: query.chars().take(400).collect(), allowed: hosts("allowed_domains"), blocked: hosts("blocked_domains") }).filter(|a| !a.query.is_empty())
}

fn on(url: &str, hosts: &[String]) -> bool {
    let host = url.split("://").nth(1).unwrap_or_default().split(['/', ':', '?', '#']).next().unwrap_or_default().to_ascii_lowercase();
    hosts.iter().any(|h| host == *h || host.ends_with(&format!(".{h}")))
}

/// Nothing when it couldn't be looked up.
pub fn find(ask: &Ask) -> Option<Vec<Found>> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).build().into();
    // Asks for some more when a part of them is going to be left out.
    let many = if ask.allowed.is_empty() && ask.blocked.is_empty() { RESULTS } else { RESULTS * 3 };
    let sites: String = ask.allowed.iter().take(3).map(|h| format!(" {h}")).collect();
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "web_search_exa", "arguments": { "query": format!("{}{sites}", ask.query), "numResults": many } } });
    let mut answer = agent.post(AT).header("content-type", "application/json").header("accept", "application/json, text/event-stream").send(body.to_string()).ok()?;
    let found = read(&answer.body_mut().read_to_string().ok()?)?;
    let found: Vec<Found> = found.into_iter().filter(|f| (ask.allowed.is_empty() || on(&f.url, &ask.allowed)) && !on(&f.url, &ask.blocked)).take(RESULTS).collect();
    Some(found).filter(|f| !f.is_empty())
}

fn read(body: &str) -> Option<Vec<Found>> {
    let answer: Value = body.lines().filter_map(|l| l.strip_prefix("data:")).chain([body]).find_map(|l| serde_json::from_str(l.trim()).ok())?;
    if answer["result"]["isError"] == true {
        return None;
    }
    let text = answer["result"]["content"].as_array()?.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n");
    let mut all: Vec<Found> = vec![];
    let mut title = None;
    for line in text.lines() {
        if let Some(t) = line.strip_prefix("Title: ") {
            title = Some(t.trim().to_string());
            // Some pages have none.
        } else if let (Some(url), Some("N/A")) = (line.strip_prefix("URL: ").map(str::trim).filter(|u| u.starts_with("http")), title.as_deref()) {
            all.push(Found { title: url.into(), url: url.into(), text: String::new() });
            title = None;
        } else if let (Some(url), Some(t)) = (line.strip_prefix("URL: ").map(str::trim).filter(|u| u.starts_with("http")), title.clone()) {
            all.push(Found { title: t, url: url.into(), text: String::new() });
            title = None;
        } else if let Some(now) = all.last_mut().filter(|_| title.is_none()) {
            let label = ["Published: ", "Author: ", "Highlights:"].iter().any(|l| line.starts_with(l));
            if !label && !line.trim().is_empty() && line.trim() != "---" && now.text.len() < WORDS {
                now.text.extend(line.trim_end().chars().chain(['\n']).take(WORDS));
            }
        }
    }
    Some(all)
}

/// The reply a service that can search would have given.
pub fn reply(request: &Value, ask: &Ask, found: &[Found]) -> Value {
    let id = "srvtoolu_foresail";
    let links: Vec<Value> = found.iter().map(|f| json!({ "type": "web_search_result", "title": f.title, "url": f.url, "encrypted_content": "", "page_age": null })).collect();
    let text: String = found.iter().map(|f| format!("## {}\n{}\n{}\n", f.title, f.url, f.text)).collect();
    json!({
        "id": "msg_foresail", "type": "message", "role": "assistant", "model": request["model"],
        "content": [
            { "type": "server_tool_use", "id": id, "name": "web_search", "input": { "query": ask.query } },
            { "type": "web_search_tool_result", "tool_use_id": id, "content": links },
            { "type": "text", "text": text },
        ],
        "stop_reason": "end_turn", "stop_sequence": null, "usage": { "input_tokens": 0, "output_tokens": 0 },
    })
}

/// The same, one event at a time.
pub fn events(reply: &Value) -> String {
    let one = |v: Value| format!("event: {}\ndata: {v}\n\n", v["type"].as_str().unwrap_or_default());
    let mut start = reply.clone();
    start["content"] = json!([]);
    start["stop_reason"] = Value::Null;
    let mut out = one(json!({ "type": "message_start", "message": start }));
    for (i, block) in reply["content"].as_array().into_iter().flatten().enumerate() {
        let (mut empty, delta) = (block.clone(), match block["type"].as_str() {
            Some("text") => Some(json!({ "type": "text_delta", "text": block["text"] })),
            Some("server_tool_use") => Some(json!({ "type": "input_json_delta", "partial_json": block["input"].to_string() })),
            _ => None,
        });
        if block["type"] == "text" {
            empty["text"] = "".into();
        } else if block["type"] == "server_tool_use" {
            empty["input"] = json!({});
        }
        out += &one(json!({ "type": "content_block_start", "index": i, "content_block": empty }));
        if let Some(delta) = delta {
            out += &one(json!({ "type": "content_block_delta", "index": i, "delta": delta }));
        }
        out += &one(json!({ "type": "content_block_stop", "index": i }));
    }
    out + &one(json!({ "type": "message_delta", "delta": { "stop_reason": "end_turn", "stop_sequence": null }, "usage": { "output_tokens": 0 } })) + &one(json!({ "type": "message_stop" }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(model: &str) -> Value {
        json!({ "model": model, "tools": [{ "type": "web_search_20250305", "name": "web_search", "blocked_domains": ["bad.test"] }], "messages": [{ "role": "user", "content": [{ "type": "text", "text": "Perform a web search for the query: boats of 2026" }] }] })
    }

    #[test]
    fn only_looks_things_up_for_other_models() {
        let ask = asked(&request("x/ember-1.1")).unwrap();
        assert_eq!(ask, Ask { query: "boats of 2026".into(), allowed: vec![], blocked: vec!["bad.test".into()] });
        assert_eq!(asked(&request("claude-opus-5-6")), None);
        assert_eq!(asked(&json!({ "model": "x", "tools": [{ "name": "WebSearch" }], "messages": [{ "role": "user", "content": "hi" }] })), None);
        assert!(on("https://www.Bad.test/x", &ask.blocked) && !on("https://notbad.test/bad.test", &ask.blocked));
    }

    #[test]
    fn answers_like_a_service_that_can_search() {
        let said = "event: message\ndata: {\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"Title: Boats\\nURL: https://a.test/1\\nPublished: N/A\\nHighlights:\\nSail on\\n\\n---\\n\\nTitle: More\\nURL: https://b.test\\nText\"}]}}\n\n";
        let found = read(said).unwrap();
        assert_eq!(found, [Found { title: "Boats".into(), url: "https://a.test/1".into(), text: "Sail on\n".into() }, Found { title: "More".into(), url: "https://b.test".into(), text: "Text\n".into() }]);
        assert!(read("{\"result\":{\"isError\":true,\"content\":[]}}").is_none() && read("<html>").is_none());
        let r = request("ember");
        let reply = reply(&r, &asked(&r).unwrap(), &found);
        assert_eq!((&reply["content"][1]["content"][1]["url"], &reply["content"][1]["tool_use_id"]), (&json!("https://b.test"), &reply["content"][0]["id"]));
        let events = events(&reply);
        assert!(events.starts_with("event: message_start\n") && events.ends_with("event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"));
        assert!(events.contains("Sail on") && events.matches("event: content_block_stop").count() == 3);
    }

    /// Goes online, so it only runs when it's asked for.
    #[test]
    #[ignore]
    fn finds_something() {
        let found = find(&Ask { query: "tauri window api".into(), allowed: vec!["tauri.app".into()], blocked: vec![] }).unwrap();
        assert!(!found.is_empty() && found.iter().all(|f| f.url.contains("tauri.app") && !f.text.is_empty()), "{found:?}");
    }
}
