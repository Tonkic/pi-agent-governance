use crate::{actions, json, Result, Value, Workspace};
use std::io::{self, BufRead, Read, Write};
const PREFIX: &str = "governance://skills/architecture-copilot/";
macro_rules! resources {($($file:literal),*)=>{ &[$(($file,include_str!(concat!("../../../plugin/skills/architecture-copilot/",$file)))),*] };}
static FILES: &[(&str, &str)] = resources!(
    "SKILL.md",
    "SOURCE.md",
    "LICENSE",
    "references/README.md",
    "references/web-and-product.md",
    "references/transactional.md",
    "references/realtime-and-storage.md",
    "references/ai-native.md",
    "references/agent-and-org.md",
    "references/embedded-industrial.md",
    "references/signals.md",
    "references/glossary.md"
);
fn ui_tool() -> Value {
    let manifest: Value =
        serde_json::from_str(include_str!("../../../plugin/manifest.json")).unwrap();
    let ui = &manifest["contributes"]["agentTools"][1];
    json!({"name":"governance_ui","description":ui["description"],"inputSchema":ui["schema"]})
}

fn tool() -> Result<Value> {
    let manifest: Value = serde_json::from_str(include_str!("../../../plugin/manifest.json"))
        .map_err(|_| "manifest")?;
    let mut schema = manifest["contributes"]["agentTools"][0]["schema"].clone();
    schema["properties"]["action"]["enum"] = json!(actions::ACTIONS);
    Ok(
        json!({"name":"governance","description":manifest["contributes"]["agentTools"][0]["description"],"inputSchema":schema,"annotations":{"readOnlyHint":false,"destructiveHint":true,"idempotentHint":false}}),
    )
}
async fn handle(
    ws: &Workspace,
    req: &Value,
    initialized: &mut bool,
    owner: &mut Option<crate::http::Owner>,
) -> std::result::Result<Value, i32> {
    if req["jsonrpc"] != "2.0" {
        return Err(-32600);
    }
    let params = &req["params"];
    match req["method"].as_str() {
        Some("initialize") if !*initialized => {
            let requested = params["protocolVersion"].as_str().ok_or(-32602)?;
            let version = match requested {
                "2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25" => requested,
                _ => "2025-11-25",
            };
            *initialized = true;
            Ok(
                json!({"protocolVersion":version,"serverInfo":{"name":"agent-forge-native","title":"Agent Forge","version":env!("CARGO_PKG_VERSION")},"capabilities":{"tools":{},"resources":{},"prompts":{}}}),
            )
        }
        Some("ping") => Ok(json!({})),
        Some("tools/list") if *initialized => {
            Ok(json!({"tools":[tool().map_err(|_|-32603)?,ui_tool()]}))
        }
        Some("resources/list") if *initialized => Ok(
            json!({"resources":FILES.iter().map(|(file,_)|json!({"name":file,"uri":format!("{PREFIX}{file}"),"mimeType":"text/markdown"})).collect::<Vec<_>>()}),
        ),
        Some("resources/read") if *initialized => {
            let uri = params["uri"].as_str().ok_or(-32602)?;
            let (_, text) = FILES
                .iter()
                .find(|(f, _)| uri.strip_prefix(PREFIX) == Some(*f))
                .ok_or(-32602)?;
            Ok(json!({"contents":[{"uri":uri,"mimeType":"text/markdown","text":text}]}))
        }
        Some("prompts/list") if *initialized => {
            Ok(json!({"prompts":[{"name":"architecture-analysis"},{"name":"architecture-design"}]}))
        }
        Some("prompts/get") if *initialized => {
            if params
                .get("arguments")
                .is_some_and(|a| !a.as_object().is_some_and(|m| m.is_empty()))
            {
                return Err(-32602);
            }
            let mode=match params["name"].as_str(){Some("architecture-analysis")=>"Read source evidence; save architecture_set only with explicit permission.",Some("architecture-design")=>"Use only the explicitly initiated current draft and expectedDraft. Never confirm a baseline.",_=>return Err(-32602)};
            Ok(
                json!({"messages":[{"role":"user","content":{"type":"text","text":format!("{mode} This prompt does not authorize writes.\n{}",FILES[0].1)}}]}),
            )
        }
        Some("tools/call") if *initialized && params["name"] == "governance_ui" => {
            let result = crate::http::ui(ws, owner, &params["arguments"])
                .await
                .map_err(|_| -32602)?;
            Ok(json!({"content":[{"type":"text","text":result.to_string()}]}))
        }
        Some("tools/call") if *initialized && params["name"] == "governance" => {
            let args = &params["arguments"];
            if !args["action"]
                .as_str()
                .is_some_and(|s| actions::ACTIONS.contains(&s))
            {
                return Err(-32602);
            }
            match actions::invoke(ws, args).await {
                Ok(result) => Ok(json!({"content":[{"type":"text","text":result.to_string()}]})),
                Err(_) => Ok(
                    json!({"isError":true,"content":[{"type":"text","text":"Governance operation rejected. Check arguments, authorization, revisions and workspace."}]}),
                ),
            }
        }
        _ => Err(-32601),
    }
}
pub async fn stdio(ws: &Workspace) -> Result<()> {
    let mut reader = io::stdin().lock();
    let mut out = io::stdout().lock();
    let mut initialized = false;
    let mut owner = None;
    loop {
        let mut line = Vec::new();
        let count = reader
            .by_ref()
            .take(1048577)
            .read_until(b'\n', &mut line)
            .map_err(|_| "input")?;
        if count == 0 {
            return Ok(());
        }
        if count > 1048576 {
            return Err("message too large");
        }
        let req: Value = serde_json::from_slice(&line).unwrap_or(Value::Null);
        if req.is_object() && req.get("id").is_none() {
            continue;
        }
        let id = &req["id"];
        let outcome = if id.is_string() || id.is_number() {
            handle(ws, &req, &mut initialized, &mut owner).await
        } else {
            Err(-32600)
        };
        let response = match outcome {
            Ok(result) => json!({"jsonrpc":"2.0","id":id,"result":result}),
            Err(code) => {
                json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":"Invalid or unsupported request"}})
            }
        };
        writeln!(out, "{response}")
            .and_then(|_| out.flush())
            .map_err(|_| "disconnected")?;
    }
}
#[test]
fn native_catalogue_excludes_approval() {
    let schema = tool().unwrap();
    let actions = schema["inputSchema"]["properties"]["action"]["enum"]
        .as_array()
        .unwrap();
    assert!(!actions.iter().any(|a| a == "architecture_design_confirm"));
}
