use crate::{digest, json, now, Result, Value, Workspace};
use std::collections::HashSet;

const BOARD: &str = ".governance/board.json";
const GRAPH: &str = ".governance/architecture.json";
const DESIGN: &str = ".governance/architecture-design.json";

pub fn identifier(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && !s.starts_with('-')
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn text(v: &Value, limit: usize, empty: bool) -> Result<&str> {
    v.as_str()
        .filter(|x| x.encode_utf16().count() <= limit && (empty || !x.trim().is_empty()))
        .ok_or("invalid text")
}
fn parse(raw: &str) -> Result<Value> {
    let v: Value = serde_json::from_str(raw).map_err(|_| "invalid JSON")?;
    if v["version"] != 1 {
        return Err("invalid schema");
    }
    Ok(v)
}
fn item_hash(item: &Value) -> String {
    let mut parts = json!([
        item["id"],
        item["title"],
        item["description"],
        item["blocker"],
        item.get("criteria").cloned().unwrap_or(json!([])),
        item["taskId"],
        item["gitTaskId"]
    ]);
    if matches!(
        item["architectureImpact"].as_str(),
        Some("none" | "affects")
    ) {
        parts
            .as_array_mut()
            .unwrap()
            .push(item["architectureImpact"].clone());
    }
    digest(&parts.to_string())
}
fn board(raw: Option<&str>) -> Result<Value> {
    let Some(raw) = raw else {
        return Ok(json!({"version":1,"items":[],"updatedAt":null}));
    };
    let mut result = parse(raw)?;
    let mut ids = HashSet::new();
    for item in result["items"]
        .as_array_mut()
        .filter(|a| a.len() <= 100)
        .ok_or("invalid board")?
    {
        let id = text(&item["id"], 64, false)?;
        if !identifier(id) || !ids.insert(id.to_owned()) {
            return Err("invalid board id");
        }
        text(&item["title"], 160, false)?;
        text(&item["description"], 4000, true)?;
        let blocked = !text(&item["blocker"], 1000, true)?.is_empty();
        if let Some(criteria) = item.get("criteria") {
            for c in criteria
                .as_array()
                .filter(|a| a.len() <= 20)
                .ok_or("invalid criteria")?
            {
                text(c, 1000, false)?;
            }
        }
        for key in ["taskId", "gitTaskId"] {
            if !item[key].is_null() && !item[key].as_str().is_some_and(identifier) {
                return Err("invalid linked task");
            }
        }
        if item.get("architectureImpact").is_none() {
            item["architectureImpact"] = json!("unassessed");
        }
        if !matches!(
            item["architectureImpact"].as_str(),
            Some("unassessed" | "none" | "affects")
        ) {
            return Err("invalid impact");
        }
        let hash = item_hash(item);
        let evidence = &item["acceptance"];
        if !evidence.is_null()
            && (!evidence["valid"].is_boolean()
                || !evidence["passed"].is_boolean()
                || (evidence["valid"] == true && evidence["itemFingerprint"] != hash))
        {
            return Err("invalid acceptance");
        }
        match item["stage"].as_str() {
            Some("accepted")
                if !blocked && evidence["valid"] == true && evidence["passed"] == true =>
            {
                item["legacyStage"] = json!("accepted");
                item["stage"] = json!("done");
            }
            Some("done") if !blocked => (),
            Some("todo" | "doing") => (),
            _ => return Err("invalid stage"),
        }
        item["itemFingerprint"] = json!(hash);
    }
    Ok(result)
}
fn graph(ws: &Workspace, value: &Value, source: bool) -> Result<HashSet<String>> {
    text(&value["title"], 160, false)?;
    let mut ids = HashSet::new();
    let mut files = HashSet::new();
    let mut pairs = HashSet::new();
    for node in value["nodes"]
        .as_array()
        .filter(|a| (1..=40).contains(&a.len()))
        .ok_or("invalid nodes")?
    {
        let id = text(&node["id"], 64, false)?;
        if !identifier(id) || !ids.insert(id) {
            return Err("invalid graph id");
        }
        text(&node["title"], 100, false)?;
        text(&node["description"], 4000, false)?;
        for file in node["files"]
            .as_array()
            .filter(|a| a.len() <= 10 && (!source || !a.is_empty()))
            .ok_or("invalid files")?
        {
            let rel = text(file, 2048, false)?;
            if rel.eq_ignore_ascii_case("STATE.json")
                || rel.split('/').any(|s| {
                    s.is_empty()
                        || s == "."
                        || s == ".."
                        || s.contains([':', '\\', '\0'])
                        || s.to_lowercase().starts_with(".env")
                        || matches!(
                            s.to_lowercase().as_str(),
                            ".git"
                                | ".ssh"
                                | ".secrets"
                                | ".aws"
                                | ".governance"
                                | ".remote-local"
                                | "changes"
                                | "node_modules"
                                | ".npmrc"
                                | ".netrc"
                        )
                        || [".key", ".pem", ".p12", ".pfx"]
                            .iter()
                            .any(|ext| s.to_lowercase().ends_with(ext))
                })
            {
                return Err("invalid source path");
            }
            ws.entry(rel)?;
            files.insert(rel.to_owned());
        }
    }
    if files.len() > 60 {
        return Err("source budget");
    }
    for edge in value["edges"]
        .as_array()
        .filter(|a| a.len() <= 100)
        .ok_or("invalid edges")?
    {
        let from = text(&edge["from"], 64, false)?;
        let to = text(&edge["to"], 64, false)?;
        if from == to || !ids.contains(from) || !ids.contains(to) || !pairs.insert((from, to)) {
            return Err("invalid graph edge");
        }
        text(&edge["label"], 100, false)?;
    }
    Ok(files)
}
fn architecture(ws: &Workspace, raw: Option<&str>, check: bool) -> Result<Value> {
    let Some(raw) = raw else {
        return Ok(Value::Null);
    };
    let mut data = parse(raw)?;
    let files = graph(ws, &data, true)?;
    text(&data["source"], 1000, false)?;
    let fingerprints = data["fingerprints"]
        .as_object()
        .filter(|v| v.len() == files.len())
        .ok_or("invalid fingerprints")?;
    let mut stale = Vec::new();
    for (rel, want) in fingerprints {
        if !files.contains(rel)
            || !want
                .as_str()
                .is_some_and(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return Err("invalid fingerprint");
        }
        if check
            && !ws
                .raw(rel)
                .ok()
                .flatten()
                .is_some_and(|s| digest(&s) == want.as_str().unwrap())
        {
            stale.push(rel.clone());
        }
    }
    data["sourcesChecked"] = json!(check);
    data["checkedAt"] = json!(check.then(now));
    data["staleFiles"] = json!(stale);
    Ok(data)
}
pub fn read(ws: &Workspace, check: bool) -> Result<Value> {
    let state = ws.raw("STATE.json")?;
    let b = ws.raw(BOARD)?;
    let a = ws.raw(GRAPH)?;
    let items = board(b.as_deref());
    let model = architecture(ws, a.as_deref(), check);
    if ws.raw(BOARD)? != b || ws.raw(GRAPH)? != a || ws.raw("STATE.json")? != state {
        return Err("stale project");
    }
    Ok(
        json!({"workspace":ws.root,"revision":digest(&json!([ws.root,state,b,a]).to_string()),
        "board":items.as_ref().ok(),"architecture":model.as_ref().ok(),"boardError":items.as_ref().err(),"architectureError":model.as_ref().err()}),
    )
}
fn view(ws: &Workspace, entry: &mut Value) -> Result<()> {
    if entry.is_null() {
        return Ok(());
    }
    let p = entry["proposal"].clone();
    if !entry.is_object() {
        return Err("invalid design");
    }
    if p.is_null() {
        if entry.get("proposal") != Some(&Value::Null)
            || entry.get("proposalFingerprint") != Some(&Value::Null)
        {
            return Err("invalid empty proposal");
        }
        entry["graph"] = Value::Null;
        entry["ascii"] = json!("");
        entry["documentBody"] = json!("");
        return Ok(());
    }
    graph(ws, &p, false)?;
    let normalized = crate::diagram::proposal(&p)?;
    if normalized["nodes"] != p["nodes"] || normalized["edges"] != p["edges"] {
        return Err("design diagram mismatch");
    }
    if entry["proposalFingerprint"] != digest(&p.to_string()) {
        return Err("design changed");
    }
    let doc = text(&p["document"], 20000, false)?.replace("\r\n", "\n");
    let (body, ascii) = if let Some((before, rest)) =
        doc.split_once("<!-- governance:architecture-ascii:start -->\n```text\n")
    {
        let (block, after) = rest
            .split_once("\n```\n<!-- governance:architecture-ascii:end -->")
            .ok_or("invalid diagram")?;
        (
            format!("{}\n\n{}", before.trim_end(), after.trim_start())
                .trim()
                .to_owned(),
            block.to_owned(),
        )
    } else {
        if doc.contains("<!-- governance:architecture-ascii:") {
            return Err("invalid ASCII markers");
        }
        (doc, crate::diagram::render(&p)?)
    };
    entry["ascii"] = json!(ascii);
    entry["documentBody"] = json!(body);
    entry["graph"] = json!({"title":p["title"],"nodes":p["nodes"],"edges":p["edges"]});
    Ok(())
}
fn design_diff(before: &Value, after: &Value) -> Value {
    if after["proposal"].is_null() {
        return Value::Null;
    }
    let mut out = json!({"titleChanged":before["proposal"]["title"]!=after["proposal"]["title"],
        "documentChanged":before["documentBody"].as_str().unwrap_or("")!=after["documentBody"].as_str().unwrap_or(""),
        "asciiChanged":before["ascii"]!=after["ascii"]});
    for (key, suffix) in [("nodes", "Nodes"), ("edges", "Edges")] {
        let mapping = |v: &Value| {
            let mut m = serde_json::Map::new();
            for row in v["proposal"][key].as_array().into_iter().flatten() {
                let k = if key == "nodes" {
                    row["id"].as_str().unwrap_or_default().to_owned()
                } else {
                    format!(
                        "{}:{}",
                        row["from"].as_str().unwrap_or_default(),
                        row["to"].as_str().unwrap_or_default()
                    )
                };
                m.insert(k, row.clone());
            }
            m
        };
        let old = mapping(before);
        let new = mapping(after);
        out[format!("added{suffix}")] = json!(new
            .keys()
            .filter(|k| !old.contains_key(*k))
            .collect::<Vec<_>>());
        out[format!("removed{suffix}")] = json!(old
            .keys()
            .filter(|k| !new.contains_key(*k))
            .collect::<Vec<_>>());
        out[format!("changed{suffix}")] = json!(new
            .keys()
            .filter(|k| old.contains_key(*k) && old.get(*k) != new.get(*k))
            .collect::<Vec<_>>());
    }
    out
}
fn timestamp(v: &Value) -> Result<()> {
    if !v
        .as_str()
        .is_some_and(|s| chrono::DateTime::parse_from_rfc3339(s).is_ok())
    {
        return Err("invalid design timestamp");
    }
    Ok(())
}
pub fn design(ws: &Workspace) -> Result<Value> {
    let state = ws.raw("STATE.json")?;
    let raw = ws.raw(DESIGN)?;
    let mut d = match &raw {
        Some(s) => parse(s)?,
        None => json!({"history":[],"draft":null}),
    };
    if raw.is_some()
        && (!d["updatedAt"]
            .as_str()
            .is_some_and(|v| chrono::DateTime::parse_from_rfc3339(v).is_ok())
            || d.get("draft").is_none())
    {
        return Err("invalid design data");
    }
    for (i, entry) in d["history"]
        .as_array_mut()
        .filter(|a| a.len() <= 20)
        .ok_or("invalid history")?
        .iter_mut()
        .enumerate()
    {
        if entry["baseVersion"] != i || !entry["taskId"].as_str().is_some_and(identifier) {
            return Err("invalid baseline");
        }
        if entry["method"] != "human" || entry["number"] != i + 1 || !entry["proposal"].is_object()
        {
            return Err("invalid baseline");
        }
        text(&entry["reason"], 2000, false)?;
        text(&entry["reviewer"], 160, false)?;
        text(&entry["conclusion"], 2000, false)?;
        timestamp(&entry["confirmedAt"])?;
        view(ws, entry)?;
    }
    if !d["draft"].is_null()
        && (!d["draft"]["draftId"].as_str().is_some_and(|s| {
            s.len() == 36 && s.bytes().all(|b| b == b'-' || b.is_ascii_hexdigit())
        }) || d["draft"]["baseVersion"] != d["history"].as_array().unwrap().len()
            || !d["draft"]["taskId"].as_str().is_some_and(identifier))
    {
        return Err("invalid draft");
    }
    if !d["draft"].is_null() {
        text(&d["draft"]["reason"], 2000, false)?;
        timestamp(&d["draft"]["updatedAt"])?;
    }
    view(ws, &mut d["draft"])?;
    let baseline = d["history"]
        .as_array()
        .and_then(|a| a.last())
        .unwrap_or(&Value::Null);
    if ws.raw(DESIGN)? != raw || ws.raw("STATE.json")? != state {
        return Err("stale design");
    }
    Ok(
        json!({"workspace":ws.root,"revision":digest(&json!([ws.root,state,raw]).to_string()),
        "history":d["history"],"baseline":baseline,"draft":d["draft"],"diff":design_diff(baseline,&d["draft"]),"error":null}),
    )
}
#[test]
fn refuses_invalid_board() {
    assert!(board(Some(r#"{"version":1,"items":[{"id":"bad"}]}"#)).is_err());
    assert!(board(None).is_ok());
}

pub fn change(ws: &Workspace, input: &Value, state: &Value) -> Result<Value> {
    let before = read(ws, false)?;
    if input["expectedRevision"] != before["revision"] || !before["boardError"].is_null() {
        return Err("stale or invalid board");
    }
    let id = text(&input["id"], 64, false)?;
    if !identifier(id) {
        return Err("invalid id");
    }
    let mut data = match ws.raw(BOARD)? {
        Some(raw) => parse(&raw)?,
        None => json!({"version":1,"items":[]}),
    };
    let rows = data["items"].as_array_mut().ok_or("invalid board")?;
    let at = rows.iter().position(|v| v["id"] == id);
    let stage = |item: &Value| match item["stage"].as_str() {
        Some("todo") => 0i32,
        Some("doing") => 1,
        Some("accepted" | "done") => 2,
        _ => -1,
    };
    match input["action"].as_str() {
        Some("board_create") | Some("board_update") => {
            crate::fields(
                input,
                &[
                    "action",
                    "id",
                    "expectedRevision",
                    "title",
                    "description",
                    "blocker",
                    "criteria",
                    "architectureImpact",
                    "gitTaskId",
                ],
            )?;
            let creating = input["action"] == "board_create";
            if creating == at.is_some() {
                return Err("duplicate or missing item");
            }
            if creating {
                if input.get("blocker").is_some() {
                    return Err("create without blocker");
                }
                rows.push(json!({"id":id,"stage":"todo","taskId":state["task"],"gitTaskId":null,"criteria":[],"architectureImpact":"unassessed"}));
                if let Some(link) = input.get("gitTaskId") {
                    rows.last_mut().unwrap()["gitTaskId"] = link.clone();
                }
            } else if input.get("gitTaskId").is_some() {
                return Err("cannot relink item");
            }
            let pos = at.unwrap_or(rows.len() - 1);
            let item = &mut rows[pos];
            let old = item_hash(item);
            if item["stage"] == "accepted" {
                item["stage"] = json!("done");
            }
            item["title"] = json!(text(&input["title"], 160, false)?.trim());
            for key in ["description", "blocker"] {
                item[key] = json!(match input.get(key) {
                    Some(v) =>
                        text(v, if key == "description" { 4000 } else { 1000 }, true)?.trim(),
                    None => "",
                });
            }
            for key in ["criteria", "architectureImpact"] {
                if let Some(v) = input.get(key) {
                    item[key] = v.clone();
                }
            }
            if !item["acceptance"].is_null() && item_hash(item) != old {
                item["acceptance"]["valid"] = json!(false);
            }
        }
        Some("board_move") => {
            crate::fields(
                input,
                &["action", "id", "expectedRevision", "stage", "position"],
            )?;
            let mut item = rows.remove(at.ok_or("unknown item")?);
            let dest = stage(input);
            let old = stage(&item);
            if dest < 0 || input["stage"] == "accepted" || (dest - old).abs() > 1 {
                return Err("non-adjacent stage");
            }
            let index = input["position"]
                .as_u64()
                .filter(|&p| p <= 100)
                .ok_or("invalid position")? as usize;
            let positions: Vec<_> = rows
                .iter()
                .enumerate()
                .filter(|(_, v)| stage(v) == dest)
                .map(|(i, _)| i)
                .collect();
            if index > positions.len() {
                return Err("invalid position");
            }
            if old != dest {
                if !item["acceptance"].is_null() {
                    item["acceptance"]["valid"] = json!(false);
                }
                item["completedAt"] = json!((dest == 2).then(now));
            }
            item["stage"] = input["stage"].clone();
            rows.insert(positions.get(index).copied().unwrap_or(rows.len()), item);
        }
        _ => return Err("invalid action"),
    }
    data["updatedAt"] = json!(now());
    let view = board(Some(&data.to_string()))?;
    if read(ws, false)?["revision"] != before["revision"] || ws.snapshot()?["state"] != *state {
        return Err("project changed");
    }
    crate::actions::write(ws, BOARD, &data)?;
    Ok(view)
}

pub fn sources(ws: &Workspace, a: &Value) -> Result<Value> {
    crate::fields(a, &["action", "files"])?;
    let files = a["files"]
        .as_array()
        .filter(|a| (1..=60).contains(&a.len()))
        .ok_or("source count")?;
    let mut size = 0;
    let mut contents = json!({});
    let mut fingerprints = json!({});
    for name in files {
        let rel = text(name, 2048, false)?;
        if rel.eq_ignore_ascii_case("STATE.json")
            || rel.to_lowercase().starts_with("changes/")
            || rel.split('/').any(|s| !crate::store::component(s))
        {
            return Err("restricted source");
        }
        let data = ws.raw(rel)?.ok_or("missing source")?;
        size += data.encode_utf16().count();
        if size > 180000 {
            return Err("source budget");
        }
        fingerprints[rel] = json!(digest(&data));
        contents[rel] = json!(data);
    }
    Ok(json!({"workspace":ws.root,"contents":contents,"fingerprints":fingerprints}))
}
pub fn save(ws: &Workspace, a: &Value, snap: &Value) -> Result<Value> {
    let expected = text(&a["expectedRevision"], 64, false)?;
    if a["action"] == "architecture_set" {
        crate::fields(a, &["action", "expectedRevision", "graph"])?;
        let prior = read(ws, false)?;
        if prior["revision"] != expected || !prior["architectureError"].is_null() {
            return Err("stale architecture");
        }
        let g = &a["graph"];
        let next = json!({"version":1,"title":g["title"],"source":g["source"],"nodes":g["nodes"],"edges":g["edges"],"fingerprints":g["fingerprints"],"updatedAt":now()});
        if architecture(ws, Some(&next.to_string()), true)?["staleFiles"] != json!([])
            || read(ws, false)?["revision"] != expected
            || ws.snapshot()?["revision"] != snap["revision"]
        {
            return Err("source changed");
        }
        crate::actions::write(ws, GRAPH, &next)?;
        return Ok(next);
    }
    let task = text(&snap["state"]["task"], 64, false)?;
    if design(ws)?["revision"] != expected {
        return Err("stale design");
    }
    let mut d = match ws.raw(DESIGN)? {
        Some(s) => parse(&s)?,
        None => json!({"version":1,"history":[],"draft":null}),
    };
    let time = now();
    let count = d["history"].as_array().ok_or("history")?.len();
    if a["action"] == "architecture_design_begin" {
        crate::fields(a, &["action", "expectedRevision", "reason"])?;
        if !d["draft"].is_null() || count >= 20 {
            return Err("draft exists or history full");
        }
        let hex = crate::random()?;
        let uuid = format!(
            "{}-{}-4{}-8{}-{}",
            &hex[..8],
            &hex[8..12],
            &hex[13..16],
            &hex[17..20],
            &hex[20..32]
        );
        d["draft"] = json!({"draftId":uuid,"baseVersion":count,"taskId":task,"reason":text(&a["reason"],2000,false)?.trim(),"proposal":null,"proposalFingerprint":null,"updatedAt":time});
    } else if a["action"] == "architecture_design_save" {
        crate::fields(
            a,
            &["action", "expectedRevision", "expectedDraft", "proposal"],
        )?;
        if d["draft"]["taskId"] != task
            || d["draft"]["baseVersion"] != count
            || d["draft"]["draftId"] != text(&a["expectedDraft"], 36, false)?
        {
            return Err("draft replaced");
        }
        let p = crate::diagram::proposal(&a["proposal"])?;
        graph(ws, &p, false)?;
        text(&p["document"], 20000, false)?;
        d["draft"]["proposalFingerprint"] = json!(digest(&p.to_string()));
        d["draft"]["proposal"] = p;
        d["draft"]["updatedAt"] = json!(time);
    } else {
        return Err("not a draft action");
    }
    d["updatedAt"] = json!(time);
    if design(ws)?["revision"] != expected || ws.snapshot()?["revision"] != snap["revision"] {
        return Err("design changed");
    }
    crate::actions::write(ws, DESIGN, &d)?;
    Ok(json!({"saved":true}))
}
