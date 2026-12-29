#![forbid(unsafe_code)]
mod actions;
mod collaboration;
mod diagram;
mod git;
mod hook;
mod http;
mod managed;
mod project;
mod protocol;
mod store;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{env, path::PathBuf};
use store::Workspace;

type Result<T> = std::result::Result<T, &'static str>;
const COMMIT: &str = env!("GOVERNANCE_COMMIT");
fn digest(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}
fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn random() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "randomness unavailable")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
fn fields(input: &Value, allowed: &[&str]) -> Result<()> {
    if !input
        .as_object()
        .is_some_and(|obj| obj.keys().all(|key| allowed.contains(&key.as_str())))
    {
        return Err("invalid arguments");
    }
    Ok(())
}
async fn query(ws: &Workspace, channel: &str, payload: &Value) -> Result<Value> {
    if payload
        .get("workspace")
        .is_some_and(|w| w.as_str() != ws.root.to_str())
    {
        return Err("workspace changed");
    }
    ws.check_root()?;
    if channel == "governance.gitHistory" {
        return git::history(ws, payload).await;
    }
    match channel {
        "governance.snapshot" => {
            fields(payload, &["workspace"])?;
            ws.snapshot()
        }
        "governance.project" => {
            fields(payload, &["workspace", "checkSources"])?;
            if payload.get("checkSources").is_some_and(|v| !v.is_boolean()) {
                return Err("invalid flag");
            }
            project::read(ws, payload["checkSources"] == true)
        }
        "governance.design" if payload["action"] == "snapshot" => {
            fields(payload, &["workspace", "action"])?;
            project::design(ws)
        }
        "governance.documents" => ws.documents(payload),
        _ => Err("read-only channel rejected"),
    }
}
#[tokio::main]
async fn main() -> Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    if args == ["--version"] {
        println!("governance {} {COMMIT}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    if args.len() == 2 && args[0] == "--hook" {
        println!("{}", hook::read(&args[1])?);
        return Ok(());
    }
    if args == ["--host", "claude-code"] {
        let project = env::var_os("CLAUDE_PROJECT_DIR").ok_or("missing host project")?;
        return protocol::stdio(&Workspace::new(project.into())?).await;
    }
    if args.len() == 4 && args[0] == "--workspace" && args[2] == "--action" {
        let workspace = Workspace::new(PathBuf::from(&args[1]))?;
        let result = collaboration::run(&workspace, &args[3], &hook::input()?).await?;
        println!("{}", json!({"ok":true,"result":result}));
        return Ok(());
    }
    if args.len() != 3 || args[0] != "--workspace" {
        return Err("usage: governance --workspace ABSOLUTE_PATH --serve|--status|--project|--mcp|--query|--command");
    }
    let ws = Workspace::new(PathBuf::from(&args[1]))?;
    match args[2].as_str() {
        "--serve" => http::serve(ws).await?,
        "--pi-serve" => http::pi_serve(ws).await?,
        "--status" => println!("{}", ws.snapshot()?["state"]),
        "--project" => println!("{}", project::read(&ws, true)?),
        "--mcp" => protocol::stdio(&ws).await?,
        "--query" | "--command" => {
            use std::io::Read;
            let mut raw = String::new();
            let n = std::io::stdin()
                .take(65537)
                .read_to_string(&mut raw)
                .map_err(|_| "stdin")?;
            if n > 65536 {
                return Err("input limit");
            }
            let input: Value = serde_json::from_str(&raw).map_err(|_| "invalid JSON")?;
            if args[2] == "--command" {
                println!("{}", actions::invoke(&ws, &input).await?);
                return Ok(());
            }
            fields(&input, &["channel", "payload"])?;
            let empty = json!({});
            let response = query(
                &ws,
                input["channel"].as_str().ok_or("channel")?,
                input.get("payload").unwrap_or(&empty),
            )
            .await?;
            println!("{response}");
        }
        _ => return Err("unknown mode"),
    }
    Ok(())
}
