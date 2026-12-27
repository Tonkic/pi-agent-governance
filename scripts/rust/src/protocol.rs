use crate::{actions, json, Result, Value, Workspace};
use std::io::{self, BufRead, Read, Write};

fn tool() -> Result<Value> {
    let manifest: Value = serde_json::from_str(include_str!("../../../plugin/manifest.json"))
        .map_err(|_| "manifest")?;
    let mut schema = manifest["contributes"]["agentTools"][0]["schema"].clone();
    schema["properties"]["action"]["enum"] = json!(actions::ACTIONS);
    let properties = schema["properties"].as_object_mut().ok_or("schema")?;
    for k in [
        "owner",
        "role",
        "parent",
        "allowedPaths",
        "expectedHead",
        "expectedDiff",
        "source",
        "sourceHead",
        "message",
        "expectedDraft",
        "proposal",
        "graph",
        "gitTaskId",
    ] {
        properties.shift_remove(k);
    }
    Ok(
        json!({"name":"governance","description":"Native repository governance. Read status first. Only change task or board data when explicitly authorized. Verification evidence is caller-attested. No Git writes or baseline approval.","inputSchema":schema,"annotations":{"readOnlyHint":false,"destructiveHint":true,"idempotentHint":false}}),
    )
}
fn handle(ws: &Workspace, req: &Value, initialized: &mut bool) -> std::result::Result<Value, i32> {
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
                json!({"protocolVersion":version,"serverInfo":{"name":"agent-governance-native","version":env!("CARGO_PKG_VERSION")},"capabilities":{"tools":{}}}),
            )
        }
        Some("ping") => Ok(json!({})),
        Some("tools/list") if *initialized => Ok(json!({"tools":[tool().map_err(|_|-32603)?]})),
        Some("tools/call") if *initialized && params["name"] == "governance" => {
            let args = &params["arguments"];
            if !args["action"]
                .as_str()
                .is_some_and(|s| actions::ACTIONS.contains(&s))
            {
                return Err(-32602);
            }
            match actions::invoke(ws, args) {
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
            handle(ws, &req, &mut initialized)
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
