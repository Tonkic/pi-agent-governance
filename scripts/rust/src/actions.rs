//! Only the explicit host CLI and stdio transport call this module. HTTP never dispatches commands.
use crate::{digest, fields, json, now, project, random, Result, Value, Workspace};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
};

pub const ACTIONS: &[&str] = &[
    "init",
    "status",
    "start",
    "progress",
    "context",
    "route",
    "verify",
    "gate",
    "close",
    "git_status",
    "git_create",
    "git_diff",
    "git_commit",
    "git_verify",
    "git_integrate",
    "git_recover",
    "project_snapshot",
    "architecture_sources",
    "architecture_set",
    "architecture_design_snapshot",
    "architecture_design_begin",
    "architecture_design_save",
    "board_create",
    "board_update",
    "board_move",
];
struct Lock(PathBuf);
impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn locked(ws: &Workspace) -> Result<Lock> {
    ws.check_root()?;
    let path = ws.root.join(".governance.lock");
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|_| "governance busy")?;
    Ok(Lock(path))
}
fn create(ws: &Workspace, rel: &str, bytes: &[u8]) -> Result<()> {
    ws.entry(rel)?;
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(ws.root.join(rel))
        .map_err(|_| "create failed")?;
    f.write_all(bytes)
        .and_then(|_| f.sync_all())
        .map_err(|_| "write failed")
}
// Only fixed governance paths or paths derived from previously checked task IDs.
pub fn write(ws: &Workspace, rel: &str, value: &Value) -> Result<()> {
    let text = format!(
        "{}\n",
        serde_json::to_string_pretty(value).map_err(|_| "serialization failed")?
    );
    replace(ws, rel, &text)
}
fn replace(ws: &Workspace, rel: &str, text: &str) -> Result<()> {
    if text.len() > 1048576 {
        return Err("data limit");
    }
    ws.entry(rel)?;
    let dest = ws.root.join(rel);
    fs::create_dir_all(dest.parent().ok_or("invalid destination")?)
        .map_err(|_| "directory unavailable")?;
    let temp = format!("{rel}.{}.tmp", random()?);
    create(ws, &temp, text.as_bytes())?;
    let path = ws.root.join(temp);
    if fs::rename(&path, dest).is_err() {
        let _ = fs::remove_file(path);
        return Err("replace failed");
    }
    Ok(())
}
fn text(v: &Value) -> Result<&str> {
    v.as_str()
        .filter(|s| !s.trim().is_empty() && s.encode_utf16().count() <= 20000)
        .ok_or("text required")
}
fn strings(v: &Value) -> Result<Vec<&str>> {
    v.as_array()
        .ok_or("array required")?
        .iter()
        .map(text)
        .collect()
}
fn idle(next: &Value) -> Value {
    json!({"version":1,"task":null,"status":"idle","followUp":next,"current":if next.is_null(){"Waiting for human direction; do not invent work."}else{"Approved next task available; start it before working."}})
}
fn intent(s: &Value) -> String {
    let keys = [
        "task",
        "goal",
        "criteria",
        "scope",
        "constraints",
        "current",
        "next",
        "blocked",
        "followUp",
        "contextFiles",
    ];
    digest(&json!(keys.map(|k| &s[k])).to_string())
}
fn invalidate(s: &mut Value) {
    s["status"] = json!("working");
    if let Some(obj) = s.as_object_mut() {
        obj.shift_remove("gate");
        obj.shift_remove("verification");
    }
}
fn evidence(ws: &Workspace, rel: &str) -> Result<String> {
    if rel.split('/').any(|part| {
        part.is_empty()
            || part == ".."
            || part == "."
            || part.contains([':', '\\', '\0'])
            || part.starts_with('.')
            || part.eq_ignore_ascii_case("node_modules")
            || [".key", ".pem", ".p12", ".pfx"]
                .iter()
                .any(|ext| part.to_lowercase().ends_with(ext))
    }) || rel.eq_ignore_ascii_case("STATE.json")
        || rel.to_lowercase().starts_with("changes/")
    {
        return Err("unsafe evidence");
    }
    let raw = ws.raw(rel)?.ok_or("missing evidence")?;
    let limit = match rel {
        "AGENTS.md" => 60,
        "README.md" => 150,
        _ if rel.starts_with("docs/") || rel.starts_with("llmdoc/") => 100,
        _ => usize::MAX,
    };
    if raw.trim_end().lines().count() > limit {
        return Err("documentation budget");
    }
    Ok(raw)
}
fn init(ws: &Workspace) -> Result<Value> {
    let mut created = Vec::new();
    let mut preserved = Vec::new();
    for (path,data) in [("AGENTS.md","# Agent workflow\n\nRead STATE.json and README.md. Respect the approved scope. Review and verify changes before closing. Never merge main or push without approval.\n".to_owned()),
        ("README.md","# Project\n\n## Purpose\nDescribe what this project does.\n\n## Usage\nDescribe how to use it.\n".to_owned()),
        ("STATE.json",format!("{}\n",serde_json::to_string_pretty(&idle(&Value::Null)).unwrap()))]{
        if ws.entry(path)?.is_some(){preserved.push(path);}else{create(ws,path,data.as_bytes())?;created.push(path);}
    }
    Ok(json!({"created":created,"preserved":preserved}))
}
fn route(f: &Value) -> Value {
    let n = f["files"].as_u64().unwrap_or(0);
    let i = if f["research"] == true || f["architecture"] == true {
        3
    } else if f["interfaceChange"] == true
        || f["unknownCause"] == true
        || f["modules"].as_u64().unwrap_or(0) > 1
        || n > 5
    {
        2
    } else if n > 1 || f["debugging"] == true {
        1
    } else {
        0
    };
    let tier = ["small", "medium", "strong", "strongest"][i];
    let layer = ["docs", "contract", "notes", "source"][i];
    json!({"complexity":i,"modelTier":tier,"contextLevel":layer,"reviewRequired":i>=2,"advisoryOnly":true})
}
pub async fn invoke(ws: &Workspace, a: &Value) -> Result<Value> {
    let action = a["action"]
        .as_str()
        .filter(|s| ACTIONS.contains(s))
        .ok_or("unsupported action")?;
    if action.starts_with("git_") {
        return crate::managed::invoke(ws, a).await;
    }
    if action == "architecture_sources" {
        return project::sources(ws, a);
    }
    if action == "board_create" && a.get("gitTaskId").is_some() {
        let status = crate::managed::invoke(ws, &json!({"action":"git_status"})).await?;
        if !status["tasks"].as_array().is_some_and(|tasks| {
            tasks
                .iter()
                .any(|t| t["id"] == a["gitTaskId"] && t["error"].is_null())
        }) {
            return Err("unknown git task");
        }
    }
    match action {
        "status" => {
            fields(a, &["action"])?;
            let s = ws.snapshot()?["state"].clone();
            return if s.is_null() {
                Err("not initialized")
            } else {
                Ok(s)
            };
        }
        "route" => {
            fields(a, &["action", "features"])?;
            return Ok(route(&a["features"]));
        }
        "project_snapshot" => {
            fields(a, &["action", "checkSources"])?;
            if a.get("checkSources").is_some_and(|v| !v.is_boolean()) {
                return Err("invalid flag");
            }
            return project::read(ws, a["checkSources"] == true);
        }
        "architecture_design_snapshot" => {
            fields(a, &["action"])?;
            return project::design(ws);
        }
        _ => (),
    }
    let _guard = locked(ws)?;
    if action == "init" {
        fields(a, &["action"])?;
        return init(ws);
    }
    let snap = ws.snapshot()?;
    let mut s = snap["state"].clone();
    if s.is_null() {
        return Err("init required");
    }
    let current = || -> Result<()> {
        if ws.snapshot()?["revision"] != snap["revision"] {
            return Err("state changed");
        }
        Ok(())
    };
    if action.starts_with("architecture_") {
        return project::save(ws, a, &snap);
    }
    if action.starts_with("board_") {
        return project::change(ws, a, &s);
    }
    if action != "start" && s["task"].is_null() {
        return Err("no task");
    }
    let mut result = None;
    match action {
        "start" => {
            if !s["task"].is_null() {
                return Err("active task");
            }
            let t = if a.get("id").is_some() {
                fields(
                    a,
                    &["action", "id", "goal", "criteria", "scope", "constraints"],
                )?;
                a
            } else {
                fields(a, &["action"])?;
                &s["followUp"]
            };
            let id = text(&t["id"])?;
            let goal = text(&t["goal"])?;
            if !project::identifier(id) || strings(&t["criteria"])?.is_empty() {
                return Err("invalid task");
            }
            let empty = json!([]);
            let scope = strings(t.get("scope").unwrap_or(&empty))?;
            let constraints = strings(t.get("constraints").unwrap_or(&empty))?;
            let base = format!("changes/active/{id}");
            if ws.entry(&base)?.is_some() || ws.entry(&format!("changes/archive/{id}"))?.is_some() {
                return Err("task already exists");
            }
            let next = json!({"version":1,"task":id,"status":"working","goal":goal,"criteria":t["criteria"],"scope":scope,"constraints":constraints,"current":goal,"next":[],"blocked":[],"followUp":if s["followUp"]["id"]==id{Value::Null}else{s["followUp"].clone()},"change":base,"layer":"docs"});
            current()?;
            fs::create_dir_all(ws.root.join("changes/active")).map_err(|_| "task directory")?;
            fs::create_dir(ws.root.join(base)).map_err(|_| "task exists")?;
            s = next;
        }
        "progress" => {
            fields(a, &["action", "current", "next", "blocked"])?;
            text(&a["current"])?;
            strings(&a["next"])?;
            strings(&a["blocked"])?;
            for k in ["current", "next", "blocked"] {
                s[k] = a[k].clone();
            }
            invalidate(&mut s);
        }
        "context" => {
            fields(a, &["action", "layer", "files", "reason"])?;
            let layer = text(&a["layer"])?;
            if layer != "docs" {
                text(&a["reason"])?;
            }
            let files = strings(&a["files"])?;
            if !(1..=10).contains(&files.len()) {
                return Err("file count");
            }
            let mut items = s["contextFiles"].as_array().cloned().unwrap_or_default();
            let mut contents = json!({});
            let mut size = 0;
            for path in files {
                if !match layer {
                    "docs" | "contract" => {
                        path.starts_with("docs/") || matches!(path, "README.md" | "AGENTS.md")
                            || (path.starts_with("llmdoc/") && crate::store::document(path))
                    }
                    "notes" => path.starts_with("notes/"),
                    "source" => true,
                    _ => false,
                } {
                    return Err("invalid context");
                }
                let data = evidence(ws, path)?;
                size += data.encode_utf16().count();
                if size > 40000 {
                    return Err("context budget");
                }
                contents[path] = json!(data);
                if !items.contains(&json!(path)) {
                    items.push(json!(path));
                }
            }
            s["layer"] = json!(layer);
            s["contextFiles"] = json!(items);
            if !s["verification"].is_null() && s["verification"]["intentHash"] != intent(&s) {
                invalidate(&mut s);
            }
            result = Some(json!({"state":s,"contents":contents}));
        }
        "verify" => {
            fields(
                a,
                &[
                    "action",
                    "passed",
                    "accepted",
                    "evidence",
                    "diffReview",
                    "files",
                ],
            )?;
            let accepted = a["accepted"].as_array().ok_or("acceptance required")?;
            if a["passed"] != true
                || accepted.len() != strings(&s["criteria"])?.len()
                || accepted.iter().any(|v| v != true)
                || !strings(&s["blocked"])?.is_empty()
            {
                return Err("acceptance failed");
            }
            let mut files = strings(&a["files"])?;
            if files.is_empty() {
                return Err("no files");
            }
            if let Some(v) = s.get("contextFiles") {
                files.extend(strings(v)?);
            }
            for name in ["README.md", "AGENTS.md"] {
                if ws.entry(name)?.is_some() {
                    files.push(name);
                }
            }
            files.sort();
            files.dedup();
            if files.len() > 100 {
                return Err("file budget");
            }
            let mut hashes = json!({});
            for rel in files {
                hashes[rel] = json!(digest(&evidence(ws, rel)?));
            }
            invalidate(&mut s);
            s["status"] = json!("verified");
            s["verification"] = json!({"evidence":text(&a["evidence"])?,"diffReview":text(&a["diffReview"])?,"intentHash":intent(&s),"fingerprints":hashes,"at":now()});
        }
        "gate" => {
            fields(a, &["action", "delta", "decisions"])?;
            if s["status"] != "verified" || !s["verification"].is_object() {
                return Err("verify first");
            }
            let delta = format!("{}\n", text(&a["delta"])?);
            let mut decisions = json!({});
            for k in ["behavior", "contract", "stableFact", "pitfall", "decision"] {
                let d = &a["decisions"][k];
                let reason = text(&d["reason"])?;
                let changed = d["changed"].as_bool().ok_or("decision required")?;
                decisions[k] = json!({"changed":changed,"reason":reason});
                if changed {
                    let rel = text(&d["path"])?;
                    let prefix = if matches!(k, "pitfall" | "decision") {
                        "notes/"
                    } else {
                        "docs/"
                    };
                    if !(rel.starts_with(prefix) || (prefix == "docs/" && (rel == "README.md"
                        || (rel.starts_with("llmdoc/") && crate::store::document(rel))))) {
                        return Err("invalid decision path");
                    }
                    let data = evidence(ws, rel)?;
                    text(&json!(data))?;
                    decisions[k]["path"] = json!(rel);
                    decisions[k]["fingerprint"] = json!(digest(&data));
                }
            }
            current()?;
            replace(ws, &format!("{}/delta.md", text(&s["change"])?), &delta)?;
            s["status"] = json!("ready");
            s["gate"] = json!({"decisions":decisions,"deltaHash":digest(&delta)});
        }
        "close" => {
            fields(a, &["action", "knowledge"])?;
            if s["status"] == "verified" {
                s["gate"] = json!({"decisions":{},"summary":text(&a["knowledge"])?});
                s["status"] = json!("ready");
            }
            if s["status"] != "ready"
                || s["verification"]["intentHash"] != intent(&s)
                || !strings(&s["blocked"])?.is_empty()
            {
                return Err("not ready");
            }
            let base = text(&s["change"])?;
            let dest = format!("changes/archive/{}", text(&s["task"])?);
            let closure = serde_json::to_string_pretty(&s).map_err(|_| "invalid state")?;
            if ws.entry(&dest)?.is_some() {
                if ws.entry(base)?.is_some()
                    || ws.raw(&format!("{dest}/closure.json"))?.as_deref() != Some(closure.as_str())
                {
                    return Err("archive conflict");
                }
                result = Some(json!({"status":"closed","archive":dest,"recovered":true}));
            } else {
                for (file, want) in s["verification"]["fingerprints"]
                    .as_object()
                    .filter(|m| !m.is_empty())
                    .ok_or("missing verification")?
                {
                    if want.as_str() != Some(digest(&evidence(ws, file)?).as_str()) {
                        return Err("changed after verification");
                    }
                }
                for entry in s["gate"]["decisions"]
                    .as_object()
                    .ok_or("missing gate")?
                    .values()
                {
                    if entry["changed"] == true
                        && entry["fingerprint"] != digest(&evidence(ws, text(&entry["path"])?)?)
                    {
                        return Err("changed knowledge");
                    }
                }
                if !s["gate"]["deltaHash"].is_null()
                    && s["gate"]["deltaHash"]
                        != digest(
                            &ws.raw(&format!("{base}/delta.md"))?
                                .ok_or("missing delta")?,
                        )
                {
                    return Err("changed delta");
                }
                current()?;
                let src = ws.entry(base)?.ok_or("missing task")?;
                fs::create_dir_all(ws.root.join("changes/archive"))
                    .map_err(|_| "archive directory")?;
                replace(ws, &format!("{base}/closure.json"), &closure)?;
                current()?;
                fs::rename(src, ws.root.join(&dest)).map_err(|_| "archive failed")?;
                result = Some(json!({"status":"closed","archive":dest}));
            }
            s = idle(&s["followUp"]);
        }
        _ => return Err("unsupported operation"),
    }
    current()?;
    write(ws, "STATE.json", &s)?;
    Ok(result.unwrap_or(s))
}
