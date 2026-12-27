//! Host-only managed worktrees. Never called from the browser router.
use crate::{
    actions, digest, fields, git, json, now, project::identifier, Result, Value, Workspace,
};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

fn string(v: &Value) -> Result<&str> {
    v.as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= 20000 && !s.contains('\0'))
        .ok_or("invalid field")
}
fn strings(v: &Value) -> Result<Vec<&str>> {
    v.as_array()
        .filter(|a| !a.is_empty())
        .ok_or("list required")?
        .iter()
        .map(string)
        .collect()
}
fn safe(rel: &str) -> bool {
    !rel.contains(['\\', ':', '*', '?', '[', ']'])
        && !rel.chars().any(char::is_control)
        && rel.split('/').all(|part| {
            let p = part.to_lowercase();
            !p.is_empty()
                && !p.ends_with([' ', '.'])
                && !p.starts_with(".env")
                && !matches!(
                    p.as_str(),
                    ".git" | ".ssh" | ".aws" | ".npmrc" | ".netrc" | ".secrets" | ".remote-local"
                )
                && ![".key", ".pem", ".pfx", ".p12"]
                    .iter()
                    .any(|ext| p.ends_with(ext))
        })
}
fn shared(rel: &str) -> bool {
    let p = rel.to_lowercase();
    matches!(p.as_str(), "state.json" | "agents.md" | "changes") || p.starts_with("changes/")
}
fn covers(prefix: &str, path: &str) -> bool {
    if prefix.ends_with('/') {
        path.starts_with(prefix)
    } else {
        path == prefix
    }
}
fn allows(task: &Value, rel: &str) -> Result<()> {
    if !safe(rel)
        || (task["role"] == "worker" && shared(rel))
        || !strings(&task["allowedPaths"])?
            .iter()
            .any(|s| covers(s, rel))
    {
        return Err("out-of-scope path");
    }
    Ok(())
}
async fn cmd(ws: &Workspace, args: &[&str]) -> Result<String> {
    let bytes = tokio::time::timeout(
        Duration::from_secs(60),
        git::command(ws, args, 4 * 1024 * 1024, true),
    )
    .await
    .map_err(|_| "git timeout")??
    .ok_or("git command failed")?;
    String::from_utf8(bytes).map_err(|_| "non UTF-8 git response")
}
async fn head(ws: &Workspace) -> Result<String> {
    let id = cmd(ws, &["rev-parse", "HEAD"]).await?.trim().to_owned();
    if !git::oid(&id) {
        return Err("invalid head");
    }
    Ok(id)
}
async fn dirty(ws: &Workspace) -> Result<String> {
    cmd(ws, &["status", "--porcelain=v1", "--untracked-files=all"]).await
}
async fn git_path(ws: &Workspace, name: &str) -> Result<PathBuf> {
    let path = cmd(
        ws,
        &["rev-parse", "--path-format=absolute", "--git-path", name],
    )
    .await?;
    let p = PathBuf::from(path.trim_end());
    if !p.is_absolute() {
        return Err("git path");
    }
    Ok(p)
}
async fn merging(ws: &Workspace) -> Result<bool> {
    git_path(ws, "MERGE_HEAD")
        .await?
        .try_exists()
        .map_err(|_| "merge state")
}
async fn clean(ws: &Workspace) -> Result<()> {
    if !dirty(ws).await?.is_empty() {
        return Err("dirty worktree");
    }
    for name in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
    ] {
        if git_path(ws, name)
            .await?
            .try_exists()
            .map_err(|_| "git state")?
        {
            return Err("operation in progress");
        }
    }
    Ok(())
}
async fn common(ws: &Workspace) -> Result<Workspace> {
    let root = cmd(ws, &["rev-parse", "--show-toplevel"]).await?;
    if Path::new(root.trim_end())
        .canonicalize()
        .map_err(|_| "root")?
        != ws.root.canonicalize().map_err(|_| "root")?
    {
        return Err("repository root required");
    }
    let path = cmd(
        ws,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )
    .await?;
    Workspace::new(PathBuf::from(path.trim_end()))
}
struct Registry {
    base: Workspace,
    store: Workspace,
    rows: Vec<Value>,
    _lock: Lock,
}
struct Lock(PathBuf);
impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
impl Registry {
    async fn open(ws: &Workspace) -> Result<Self> {
        let base = common(ws).await?;
        if base.entry("pi-governance")?.is_none() {
            fs::create_dir(base.root.join("pi-governance")).map_err(|_| "registry setup")?;
        }
        let store = Workspace::new(base.root.join("pi-governance"))?;
        let file = store.root.join("operation.lock");
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&file)
            .map_err(|_| "git governance busy")?;
        let lock = Lock(file);
        let rows = match store.raw("tasks.json")? {
            None => Vec::new(),
            Some(raw) => {
                let mut v: Value = serde_json::from_str(&raw).map_err(|_| "registry")?;
                if v["version"] != 1 {
                    return Err("registry");
                }
                std::mem::take(v["tasks"].as_array_mut().ok_or("registry")?)
            }
        };
        Ok(Self {
            base,
            store,
            rows,
            _lock: lock,
        })
    }
    fn save(&self) -> Result<()> {
        actions::write(
            &self.store,
            "tasks.json",
            &json!({"version":1,"tasks":self.rows}),
        )
    }
    fn find(&self, id: &Value) -> Result<usize> {
        if !identifier(string(id)?) {
            return Err("invalid task");
        }
        self.rows
            .iter()
            .position(|t| t["id"] == *id)
            .ok_or("unknown task")
    }
    async fn workspace(&self, t: &Value) -> Result<Workspace> {
        let id = string(&t["id"])?;
        if !identifier(id)
            || !git::oid(string(&t["base"])?)
            || !matches!(t["role"].as_str(), Some("worker" | "coordinator"))
        {
            return Err("invalid registry");
        }
        let expected = self.store.root.join("workspaces").join(id);
        if Path::new(string(&t["worktree"])?) != expected || t["branch"] != format!("agent/{id}") {
            return Err("registry mismatch");
        }
        let tree = Workspace::new(expected)?;
        if common(&tree).await?.root != self.base.root
            || cmd(&tree, &["symbolic-ref", "HEAD"]).await?.trim()
                != format!("refs/heads/agent/{id}")
        {
            return Err("repository or branch changed");
        }
        Ok(tree)
    }
    async fn create(&mut self, root: &Workspace, a: &Value) -> Result<Value> {
        fields(
            a,
            &[
                "action",
                "id",
                "owner",
                "role",
                "parent",
                "goal",
                "criteria",
                "allowedPaths",
                "expectedHead",
            ],
        )?;
        let id = string(&a["id"])?;
        let role = string(&a["role"])?;
        if !identifier(id)
            || self.rows.iter().any(|t| t["id"] == id)
            || !matches!(role, "coordinator" | "worker")
        {
            return Err("invalid or duplicate task");
        }
        let scopes = strings(&a["allowedPaths"])?;
        let criteria = strings(&a["criteria"])?;
        let goal = string(&a["goal"])?;
        let owner = string(&a["owner"])?;
        for p in &scopes {
            let rel = p.strip_suffix('/').unwrap_or(p);
            if !safe(rel) || (role == "worker" && shared(rel)) {
                return Err("unsafe scope");
            }
        }
        let parent_tree;
        let base_dir = if role == "worker" {
            let parent = &self.rows[self.find(&a["parent"])?];
            if parent["role"] != "coordinator" || !parent["pendingMerge"].is_null() {
                return Err("invalid parent");
            }
            for path in &scopes {
                if !strings(&parent["allowedPaths"])?
                    .iter()
                    .any(|s| covers(s, path))
                {
                    return Err("outside parent");
                }
                for sibling in self
                    .rows
                    .iter()
                    .filter(|t| t["parent"] == a["parent"] && t["status"] != "integrated")
                {
                    for other in strings(&sibling["allowedPaths"])? {
                        let p = path.to_lowercase();
                        let q = other.to_lowercase();
                        if covers(&p, &q) || covers(&q, &p) {
                            return Err("scope overlap");
                        }
                    }
                }
            }
            parent_tree = self.workspace(parent).await?;
            &parent_tree
        } else {
            root
        };
        clean(base_dir).await?;
        let base = head(base_dir).await?;
        if a["expectedHead"] != base {
            return Err("stale base");
        }
        let branch = format!("agent/{id}");
        let path = self.store.root.join("workspaces").join(id);
        if self.store.entry(&format!("workspaces/{id}"))?.is_some() {
            return Err("worktree exists");
        }
        fs::create_dir_all(self.store.root.join("workspaces")).map_err(|_| "worktree parent")?;
        cmd(
            base_dir,
            &[
                "worktree",
                "add",
                "-b",
                &branch,
                path.to_str().ok_or("worktree path")?,
                &base,
            ],
        )
        .await?;
        let entry = json!({"id":id,"role":role,"parent":if role=="worker"{a["parent"].clone()}else{Value::Null},"owner":owner,"base":base,"criteria":criteria,"allowedPaths":scopes,"goal":goal,"branch":branch,"worktree":path,"status":"working"});
        self.rows.push(entry.clone());
        self.save()?;
        Ok(entry)
    }
    fn finish(&mut self, i: usize, merged: bool) -> Result<()> {
        let pending = self.rows[i]["pendingMerge"].clone();
        if merged {
            let child = self.find(&pending["id"])?;
            if self.rows[child]["parent"] != self.rows[i]["id"]
                || self.rows[child]["role"] != "worker"
            {
                return Err("invalid pending source");
            }
            self.rows[child]["status"] = json!("integrated");
            self.rows[child]["integratedHead"] = pending["head"].clone();
        }
        let task = self.rows[i].as_object_mut().ok_or("registry")?;
        task.shift_remove("verification");
        task.shift_remove("pendingMerge");
        task.insert("status".into(), json!("working"));
        self.save()
    }
}
fn paths(s: &str) -> Vec<&str> {
    s.split_terminator('\0').filter(|s| !s.is_empty()).collect()
}
async fn inspect(ws: &Workspace, t: &Value) -> Result<Value> {
    let base = string(&t["base"])?;
    let sha = head(ws).await?;
    cmd(ws, &["merge-base", "--is-ancestor", base, &sha]).await?;
    let untracked = cmd(ws, &["ls-files", "--others", "--exclude-standard", "-z"]).await?;
    let mut files: Vec<String> = paths(&untracked).into_iter().map(str::to_owned).collect();
    for tail in [base, "HEAD", "--cached"] {
        let names = cmd(
            ws,
            &["diff", "--name-only", "-z", "--no-renames", tail, "--"],
        )
        .await?;
        files.extend(paths(&names).into_iter().map(str::to_owned));
    }
    files.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    files.dedup();
    let mut hashes = Vec::new();
    for rel in &files {
        allows(t, rel)?;
        if let Some(file) = ws.entry(rel)? {
            let stat = file.symlink_metadata().map_err(|_| "metadata")?;
            if !stat.is_file() || stat.len() > 10485760 {
                return Err("unsupported change");
            }
            #[cfg(windows)]
            let mode = if stat.permissions().readonly() {
                0o100444
            } else {
                0o100666
            };
            #[cfg(unix)]
            let mode = {
                use std::os::unix::fs::MetadataExt;
                stat.mode()
            };
            let sha = format!(
                "{:x}",
                Sha256::digest(fs::read(file).map_err(|_| "file changed")?)
            );
            hashes.push(json!([rel, mode, sha]));
        } else {
            hashes.push(json!([rel, null]));
        }
    }
    let staged = cmd(
        ws,
        &[
            "diff",
            "--cached",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--full-index",
            "--",
        ],
    )
    .await?;
    let patch = cmd(
        ws,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            base,
            "--",
        ],
    )
    .await?;
    let working = cmd(
        ws,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "HEAD",
            "--",
        ],
    )
    .await?;
    let status = dirty(ws).await?;
    let snapshot = digest(
        &json!([
            sha,
            hashes,
            staged,
            status,
            t["allowedPaths"],
            t["criteria"],
            t["goal"]
        ])
        .to_string(),
    );
    Ok(
        json!({"head":sha,"files":files,"status":status,"snapshot":snapshot,"patch":patch,"workingPatch":working,"stagedPatch":staged,"untracked":paths(&untracked)}),
    )
}
async fn status(r: &Registry, root: &Workspace) -> Result<Value> {
    let mut tasks = Vec::new();
    for t in &r.rows {
        let mut out = t.clone();
        let probe = async {
            let tree = r.workspace(t).await?;
            let d = inspect(&tree, t).await?;
            Ok::<_, &'static str>((d, merging(&tree).await?))
        }
        .await;
        match probe {
            Ok((report, merge)) => {
                out["head"] = report["head"].clone();
                out["dirty"] = json!(report["status"] != "");
                out["mergeInProgress"] = json!(merge);
                out["verificationValid"] =
                    json!(t["verification"]["snapshot"] == report["snapshot"]);
            }
            Err(e) => {
                if !out.is_object() {
                    return Err("registry");
                }
                out["error"] = json!(e);
            }
        }
        tasks.push(out);
    }
    Ok(
        json!({"tasks":tasks,"head":head(root).await?,"dirty":!dirty(root).await?.is_empty(),"registry":r.store.root.join("tasks.json")}),
    )
}
pub async fn invoke(root: &Workspace, a: &Value) -> Result<Value> {
    let action = string(&a["action"])?;
    let mut r = Registry::open(root).await?;
    if action == "git_status" {
        fields(a, &["action"])?;
        return status(&r, root).await;
    }
    if action == "git_create" {
        return r.create(root, a).await;
    }
    let i = r.find(&a["id"])?;
    let task = r.rows[i].clone();
    let ws = r.workspace(&task).await?;
    if action == "git_diff" {
        fields(a, &["action", "id"])?;
        return inspect(&ws, &task).await;
    }
    if task["status"] == "integrated" {
        return Err("integrated worker");
    }
    let pending = &task["pendingMerge"];
    if !pending.is_null()
        && (!git::oid(string(&pending["head"])?) || !git::oid(string(&pending["targetHead"])?))
    {
        return Err("invalid pending merge");
    }
    if action == "git_commit" {
        fields(a, &["action", "id", "expectedDiff", "message"])?;
        let message = string(&a["message"])?;
        let d = inspect(&ws, &task).await?;
        if d["snapshot"] != a["expectedDiff"] {
            return Err("stale diff");
        }
        if !cmd(&ws, &["ls-files", "--unmerged", "-z"])
            .await?
            .is_empty()
        {
            return Err("unresolved conflicts");
        }
        let merge = merging(&ws).await?;
        if merge == pending.is_null() || (!merge && d["status"] == "") {
            return Err("inspect pending merge or empty change");
        }
        if merge
            && (cmd(&ws, &["rev-parse", "MERGE_HEAD"]).await?.trim() != string(&pending["head"])?
                || d["head"] != pending["targetHead"])
        {
            return Err("merge mismatch");
        }
        let changed = cmd(&ws, &["diff", "--name-only", "-z", "--no-renames", "--"]).await?;
        let mut add = vec!["add", "-A", "--"];
        add.extend(paths(&changed));
        for path in d["untracked"].as_array().ok_or("missing files")? {
            add.push(string(path)?);
        }
        for path in &add[3..] {
            allows(&task, path)?;
        }
        r.workspace(&task).await?;
        if inspect(&ws, &task).await?["snapshot"] != d["snapshot"] {
            return Err("concurrent edit");
        }
        if add.len() > 3 {
            cmd(&ws, &add).await?;
        }
        cmd(&ws, &["commit", "-m", message]).await?;
        if merge {
            cmd(
                &ws,
                &[
                    "merge-base",
                    "--is-ancestor",
                    string(&pending["head"])?,
                    "HEAD",
                ],
            )
            .await?;
        }
        r.finish(i, merge)?;
        return Ok(json!({"head":head(&ws).await?,"worktree":ws.root}));
    }
    clean(&ws).await?;
    let sha = head(&ws).await?;
    if a["expectedHead"] != sha {
        return Err("stale head");
    }
    if action == "git_recover" {
        fields(a, &["action", "id", "expectedHead"])?;
        if pending.is_null() {
            return Ok(json!({"task":task,"recovered":false}));
        }
        let base = cmd(&ws, &["merge-base", string(&pending["head"])?, "HEAD"]).await?;
        let merged = base.trim() == string(&pending["head"])?;
        if !merged && pending["targetHead"] != sha {
            return Err("ambiguous recovery");
        }
        r.finish(i, merged)?;
        return Ok(json!({"task":r.rows[i],"recovered":true,"merged":merged}));
    }
    if !pending.is_null() {
        return Err("pending merge");
    }
    let report = inspect(&ws, &task).await?;
    if report["head"] != sha || report["status"] != "" {
        return Err("concurrent change");
    }
    if action == "git_verify" {
        fields(
            a,
            &[
                "action",
                "id",
                "expectedHead",
                "passed",
                "accepted",
                "evidence",
                "diffReview",
            ],
        )?;
        let accepted = a["accepted"].as_array().ok_or("acceptance required")?;
        if a["passed"] != true
            || accepted.len() != strings(&task["criteria"])?.len()
            || accepted.iter().any(|x| x != true)
        {
            return Err("acceptance failed");
        }
        r.rows[i]["verification"] = json!({"head":sha,"snapshot":report["snapshot"],"evidence":string(&a["evidence"])?,"diffReview":string(&a["diffReview"])?,"at":now()});
        r.rows[i]["status"] = json!("verified");
        r.save()?;
        return Ok(r.rows[i].clone());
    }
    if action != "git_integrate" || task["role"] != "coordinator" {
        return Err("coordinator required");
    }
    fields(a, &["action", "id", "source", "expectedHead", "sourceHead"])?;
    let j = r.find(&a["source"])?;
    let worker = r.rows[j].clone();
    if worker["parent"] != task["id"]
        || worker["role"] != "worker"
        || worker["status"] != "verified"
    {
        return Err("verified child required");
    }
    let tree = r.workspace(&worker).await?;
    clean(&tree).await?;
    let incoming = inspect(&tree, &worker).await?;
    let id = string(&incoming["head"])?;
    if incoming["status"] != ""
        || incoming["snapshot"] != worker["verification"]["snapshot"]
        || a["sourceHead"] != id
        || worker["verification"]["head"] != id
    {
        return Err("stale verification");
    }
    cmd(
        &ws,
        &[
            "merge-base",
            "--is-ancestor",
            string(&worker["base"])?,
            "HEAD",
        ],
    )
    .await?;
    for file in incoming["files"].as_array().ok_or("files")? {
        allows(&task, string(file)?)?;
    }
    r.workspace(&task).await?;
    clean(&ws).await?;
    if head(&ws).await? != sha {
        return Err("target changed");
    }
    r.rows[i]["pendingMerge"] = json!({"id":worker["id"],"head":id,"targetHead":sha});
    r.rows[i]
        .as_object_mut()
        .ok_or("registry")?
        .shift_remove("verification");
    r.rows[i]["status"] = json!("integrating");
    r.save()?;
    if cmd(&ws, &["merge", "--no-ff", "--no-edit", id])
        .await
        .is_err()
    {
        return Ok(
            json!({"ok":false,"worktree":ws.root,"instruction":"Resolve preserved conflicts manually or inspect the pending merge before recovery."}),
        );
    }
    r.finish(i, true)?;
    Ok(json!({"head":head(&ws).await?,"worktree":ws.root}))
}
