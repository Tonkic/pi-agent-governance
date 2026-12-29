//! Explicit GitHub authority CLI. No network access from browser/MCP commands.
use crate::{actions, digest, fields, git, json, now, random, store, Result, Value, Workspace};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

fn value(v: &Value) -> Result<&str> {
    v.as_str().ok_or("invalid input")
}
fn plain(s: &str) -> bool {
    s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
}
fn branch(s: &str) -> bool {
    s.len() <= 160
        && plain(s)
        && !s.contains("..")
        && s.split('/').all(|p| {
            !p.is_empty()
                && !p.starts_with('.')
                && !p.ends_with('.')
                && !p.ends_with(".lock")
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
}
fn binding(b: &Value) -> Result<(&str, &str)> {
    fields(b, &["version", "repository", "branch"])?;
    let repo = value(&b["repository"])?;
    let name = value(&b["branch"])?;
    let (owner, project) = repo.split_once('/').ok_or("invalid repository")?;
    if b["version"] != 1
        || !plain(owner)
        || owner.len() > 39
        || !owner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || !plain(project)
        || project.len() > 100
        || project.ends_with(".git")
        || !project
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        || !branch(name)
    {
        return Err("invalid binding");
    }
    Ok((repo, name))
}
fn sensitive(path: &str) -> bool {
    path.split('/').any(|part| {
        let s = part.to_lowercase();
        matches!(
            s.as_str(),
            ".remote-local" | ".secrets" | ".env" | "id_rsa" | "id_ed25519"
        ) || s.starts_with(".env.")
            || [".key", ".pem", ".p12", ".pfx"]
                .iter()
                .any(|e| s.ends_with(e))
    })
}
struct Lock(PathBuf);
impl Lock {
    fn take(ws: &Workspace, name: &str) -> Result<Self> {
        let path = ws.root.join(name);
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
            .map_err(|_| "collaboration busy")?;
        Ok(Self(path))
    }
}
impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
struct Cache {
    dir: PathBuf,
    url: String,
    auth: Option<String>,
}
impl Drop for Cache {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}
impl Cache {
    async fn git(&self, args: &[&str], network: bool) -> Result<String> {
        let mut cmd = Command::new("git");
        cmd.kill_on_drop(true)
            .current_dir(&self.dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        for key in std::env::vars_os().map(|e| e.0) {
            let s = key.to_string_lossy().to_uppercase();
            if ["GIT_", "GCM_", "SSH_", "GH_", "GITHUB_", "CURL_"]
                .iter()
                .any(|p| s.starts_with(p))
                || s == "NETRC"
            {
                cmd.env_remove(key);
            }
        }
        for k in ["HOME", "USERPROFILE", "CURL_HOME", "XDG_CONFIG_HOME"] {
            cmd.env(k, &self.dir);
        }
        cmd.env("GIT_CONFIG_NOSYSTEM", "1")
            .env(
                "GIT_CONFIG_GLOBAL",
                if cfg!(windows) { "NUL" } else { "/dev/null" },
            )
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GCM_INTERACTIVE", "Never")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .args([
                "--no-replace-objects",
                "-c",
                "credential.helper=",
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "protocol.allow=never",
                "-c",
                "http.followRedirects=false",
                "-c",
                "gc.auto=0",
                "-c",
                "maintenance.auto=false",
            ]);
        if network {
            cmd.args(["-c", "protocol.https.allow=always"]);
            if let Some(auth) = &self.auth {
                cmd.env("GIT_CONFIG_COUNT", "1")
                    .env("GIT_CONFIG_KEY_0", "http.https://github.com/.extraHeader")
                    .env("GIT_CONFIG_VALUE_0", auth);
            }
        } else if args.first() == Some(&"fetch") {
            cmd.args(["-c", "protocol.file.allow=always"]);
        }
        cmd.args(args);
        timeout(Duration::from_secs(20), async {
            let mut child = cmd.spawn().map_err(|_| "git unavailable")?;
            let mut buf = String::new();
            let n = child
                .stdout
                .take()
                .ok_or("git stdout")?
                .take(1048577)
                .read_to_string(&mut buf)
                .await
                .map_err(|_| "git response")?;
            if n > 1048576 || !child.wait().await.map_err(|_| "git error")?.success() {
                return Err("GitHub operation failed; inspect pending pushes before retrying");
            }
            Ok(buf)
        })
        .await
        .map_err(|_| "GitHub timeout; reconcile before retrying")?
    }
    async fn remote(&self, name: &str) -> Result<Option<String>> {
        if !branch(name) {
            return Err("invalid branch");
        }
        let full = format!("refs/heads/{name}");
        let data = self
            .git(&["ls-remote", "--refs", "--", &self.url, &full], true)
            .await?;
        if data.is_empty() {
            return Ok(None);
        }
        let (id, path) = data.trim_end().split_once('\t').ok_or("invalid ref")?;
        if path != full || !git::oid(id) {
            return Err("invalid ref");
        }
        Ok(Some(id.into()))
    }
}
async fn local(ws: &Workspace, args: &[&str]) -> Result<String> {
    let data = timeout(
        Duration::from_secs(20),
        git::command(ws, args, 1048576, false),
    )
    .await
    .map_err(|_| "local git timeout")??
    .ok_or("local git guard")?;
    String::from_utf8(data).map_err(|_| "git encoding")
}
fn record(ws: &Workspace, rel: &str, limit: usize) -> Result<Option<Value>> {
    ws.raw(rel)?
        .map(|s| {
            if s.len() > limit {
                Err("record limit")
            } else {
                serde_json::from_str(&s).map_err(|_| "invalid private metadata")
            }
        })
        .transpose()
}
pub async fn run(ws: &Workspace, action: &str, input: &Value) -> Result<Value> {
    match action {
        "authority" => fields(input, &[])?,
        "bind" => fields(input, &["confirmed", "repository", "branch", "token"])?,
        "read" => fields(input, &["path", "token"])?,
        "inspect" | "reconcile" => fields(input, &["token"])?,
        "publish" => fields(input, &["target", "expectedHead", "confirmed", "token"])?,
        _ => return Err("unknown collaboration operation"),
    }
    if matches!(action, "bind" | "publish") && input["confirmed"] != true {
        return Err("confirmation required");
    }
    let existing = record(ws, ".remote-local/github.json", 65536)?;
    let selected = match (action, existing) {
        ("bind", Some(_)) => return Err("already bound"),
        ("bind", None) => {
            json!({"version":1,"repository":input["repository"],"branch":input["branch"]})
        }
        (_, Some(v)) => v,
        ("authority" | "inspect", None) => {
            return Ok(json!({"authority":"local","root":ws.root,"available":true}))
        }
        ("read", None) => {
            return Ok(
                json!({"authority":"local","result":ws.documents(&json!({"action":"read","path":input["path"]}))?}),
            )
        }
        _ => return Err("binding required"),
    };
    let (repository, name) = binding(&selected)?;
    if action == "authority" {
        return Ok(
            json!({"authority":"github","version":1,"repository":repository,"branch":name,"available":"unchecked"}),
        );
    }
    let token = input.get("token").map(value).transpose()?;
    if token
        .is_some_and(|s| s.is_empty() || s.len() > 4096 || !s.bytes().all(|b| b.is_ascii_graphic()))
    {
        return Err("invalid token");
    }
    if action == "read" {
        let path = value(&input["path"])?;
        if !store::document(path)
            || path.len() > 1024
            || path.contains(['[', ']'])
            || path.to_lowercase().contains("password")
        {
            return Err("invalid authority document");
        }
    }
    let top = local(ws, &["rev-parse", "--show-toplevel"]).await?;
    if Path::new(top.trim_end())
        .canonicalize()
        .map_err(|_| "root")?
        != ws.root.canonicalize().map_err(|_| "root")?
        || !local(ws, &["ls-files", "-z", "--", ".remote-local"])
            .await?
            .is_empty()
    {
        return Err("invalid private store");
    }
    local(
        ws,
        &["check-ignore", "--no-index", "-q", "--", ".remote-local/"],
    )
    .await?;
    if ws.entry(".remote-local")?.is_none() {
        fs::create_dir(ws.root.join(".remote-local")).map_err(|_| "private store")?;
    }
    let private = Workspace::new(ws.root.join(".remote-local"))?;
    let _operation = Lock::take(&private, "operation.lock")?;
    let _network = Lock::take(&private, "collaboration.lock")?;
    let fresh = record(&private, "github.json", 65536)?;
    if (action == "bind" && fresh.is_some())
        || (action != "bind" && fresh.as_ref() != Some(&selected))
    {
        return Err("binding changed");
    }
    let journal = format!(
        "github-push-{}.json",
        digest(&json!([repository.to_ascii_lowercase(), name]).to_string())
    );
    let prior = record(&private, &journal, 4096)?;
    if action == "reconcile" || (action == "publish" && prior.is_some()) {
        let j = prior.as_ref().ok_or("no journal")?;
        let target = value(&j["target"])?;
        if !matches!(j["status"].as_str(), Some("unknown" | "saved"))
            || !branch(target)
            || !target.starts_with("agent/")
            || target == name
            || !git::oid(value(&j["head"])?)
        {
            return Err("invalid journal");
        }
    }
    if action == "publish" {
        let target = value(&input["target"])?;
        if !branch(target)
            || !target.starts_with("agent/")
            || target == name
            || target.len() > 127
            || !git::oid(value(&input["expectedHead"])?)
        {
            return Err("independent target and expected head required");
        }
        if prior.as_ref().is_some_and(|j| j["status"] != "saved") {
            return Err("reconcile first");
        }
    }
    let dir = private.root.join(format!("github-cache-{}", random()?));
    fs::create_dir(&dir).map_err(|_| "cache setup")?;
    let cache = Cache {
        dir,
        url: format!("https://github.com/{repository}.git"),
        auth: token.map(|t| {
            format!(
                "Authorization: Basic {}",
                STANDARD.encode(format!("x-access-token:{t}"))
            )
        }),
    };
    cache
        .git(&["init", "--bare", "--template=", "."], false)
        .await?;
    let authority = cache
        .remote(name)
        .await?
        .ok_or("authority branch missing")?;
    let mut info = json!({"authority":"github","repository":repository,"branch":name,"head":authority,"root":ws.root});
    if action == "inspect" {
        return Ok(info);
    }
    if action == "bind" {
        let tmp = format!("binding-{}.tmp", random()?);
        actions::write(&private, &tmp, &selected)?;
        let result = fs::hard_link(private.root.join(&tmp), private.root.join("github.json"));
        let _ = fs::remove_file(private.root.join(tmp));
        result.map_err(|_| "cannot create exclusive binding")?;
        info["bound"] = json!(true);
        return Ok(info);
    }
    if action == "reconcile" {
        let mut j = prior.ok_or("no journal")?;
        let target = value(&j["target"])?;
        let head = value(&j["head"])?;
        info["target"] = json!(target);
        info["pushStatus"] = json!("unknown");
        if cache.remote(target).await?.as_deref() == Some(head) {
            info["submittedHead"] = json!(head);
            info["pushStatus"] = json!("saved");
            j["status"] = json!("saved");
            actions::write(&private, &journal, &j)?;
        } else {
            info["instruction"] =
                json!("Inspect the target branch and reconcile manually; no push was repeated.");
        }
        return Ok(info);
    }
    cache
        .git(
            &[
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--",
                &cache.url,
                &format!("refs/heads/{name}:refs/heads/authority"),
            ],
            true,
        )
        .await?;
    if cache
        .git(&["rev-parse", "refs/heads/authority"], false)
        .await?
        .trim()
        != authority
    {
        return Err("authority changed");
    }
    if action == "read" {
        let path = value(&input["path"])?;
        let entry = cache
            .git(&["ls-tree", "-z", &authority, "--", path], false)
            .await?;
        let (meta, file) = entry
            .strip_suffix('\0')
            .and_then(|s| s.split_once('\t'))
            .ok_or("missing document")?;
        let parts: Vec<_> = meta.split_whitespace().collect();
        if file != path
            || parts.len() != 3
            || !matches!(parts[0], "100644" | "100755")
            || parts[1] != "blob"
            || !git::oid(parts[2])
        {
            return Err("not a regular document");
        }
        let size = cache
            .git(&["cat-file", "-s", parts[2]], false)
            .await?
            .trim()
            .parse::<usize>()
            .map_err(|_| "size")?;
        if size > 262144 {
            return Err("document limit");
        }
        let body = cache.git(&["cat-file", "blob", parts[2]], false).await?;
        if body.len() != size || body.contains('\0') {
            return Err("invalid document");
        }
        info["text"] = json!(body);
        info["path"] = json!(path);
        info["hash"] = json!(digest(&body));
        info["readOnly"] = json!(true);
        return Ok(info);
    }
    if action != "publish" {
        return Err("unsupported");
    }
    let target = format!("{}-{}", value(&input["target"])?, &random()?[..32]);
    let head = value(&input["expectedHead"])?;
    if cache.remote(&target).await?.is_some()
        || !local(ws, &["status", "--porcelain=v1", "--untracked-files=all"])
            .await?
            .is_empty()
        || local(ws, &["rev-parse", "HEAD"]).await?.trim() != head
    {
        return Err("dirty or stale source");
    }
    cache
        .git(
            &[
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--",
                ws.root.to_str().ok_or("path")?,
                &format!("{head}:refs/heads/submission"),
            ],
            false,
        )
        .await?;
    cache
        .git(&["merge-base", "--is-ancestor", &authority, head], false)
        .await?;
    let pending = cache
        .git(
            &[
                "log",
                "-m",
                "--format=",
                "--name-only",
                "-z",
                &format!("{authority}..{head}"),
            ],
            false,
        )
        .await?;
    if pending.split(['\0', '\n']).any(sensitive)
        || local(ws, &["rev-parse", "HEAD"]).await?.trim() != head
        || !local(ws, &["status", "--porcelain=v1", "--untracked-files=all"])
            .await?
            .is_empty()
        || cache.remote(name).await?.as_deref() != Some(authority.as_str())
        || record(&private, "github.json", 65536)?.as_ref() != Some(&selected)
    {
        return Err("unsafe submission");
    }
    actions::write(
        &private,
        &journal,
        &json!({"status":"unknown","target":target,"head":head,"authorityHead":authority,"startedAt":now()}),
    )?;
    cache
        .git(
            &[
                "push",
                "--porcelain",
                "--",
                &cache.url,
                &format!("{head}:refs/heads/{target}"),
            ],
            true,
        )
        .await?;
    if cache.remote(&target).await?.as_deref() != Some(head) {
        return Err("unknown push; reconcile only");
    }
    actions::write(
        &private,
        &journal,
        &json!({"status":"saved","target":target,"head":head,"authorityHead":authority}),
    )?;
    info["instruction"] =
        json!("Open and review a pull request. The authority branch was not changed.");
    info["target"] = json!(target);
    info["submittedHead"] = json!(head);
    info["merged"] = json!(false);
    info["pushStatus"] = json!("saved");
    Ok(info)
}
#[test]
fn boundaries() {
    for name in ["--git-command", "a//b", "bad.lock", ".private", "main..x"] {
        assert!(!branch(name));
    }
    for p in [
        ".env",
        "docs/.secrets/file",
        "x/y.key",
        ".remote-local/github.json",
    ] {
        assert!(sensitive(p));
    }
    assert!(binding(&json!({"version":1,"repository":"owner/project","branch":"main"})).is_ok());
    assert!(binding(
        &json!({"version":1,"repository":"https://github.com/owner/project","branch":"main"})
    )
    .is_err());
}
