use crate::{digest, fields, json, Result, Value, Workspace};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

pub(crate) fn oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64)
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn restricted(path: &str) -> bool {
    path.starts_with('-')
        || path.len() > 4096
        || path.contains(['\\', ':', '\0'])
        || path.split('/').any(|p| {
            let s = p.to_lowercase();
            s.is_empty()
                || s.starts_with('.')
                || s.ends_with([' ', '.'])
                || s.chars().any(char::is_control)
                || [
                    "secret",
                    "token",
                    "credential",
                    "password",
                    "keys",
                    "id_rsa",
                    "id_ed25519",
                    "id_ecdsa",
                    "id_dsa",
                    "private",
                    "key.",
                    "key_",
                    "key-",
                ]
                .iter()
                .any(|prefix| s.starts_with(prefix))
                || s == "key"
                || [".pem", ".key", ".p12", ".pfx", ".keystore"]
                    .iter()
                    .any(|ext| s.ends_with(ext))
        })
}
async fn run(ws: &Workspace, args: &[&str], max: usize) -> Result<Option<Vec<u8>>> {
    command(ws, args, max, false).await
}
pub(crate) async fn command(
    ws: &Workspace,
    args: &[&str],
    max: usize,
    managed: bool,
) -> Result<Option<Vec<u8>>> {
    ws.check_root()?;
    let mut cmd = Command::new("git");
    cmd.current_dir(&ws.root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    for key in std::env::vars_os().map(|pair| pair.0) {
        if key
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("GIT_")
        {
            cmd.env_remove(key);
        }
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("GIT_GRAFT_FILE", "/dev/null");
    // check-ignore rejects literal pathspec magic even for this constant directory.
    if args == ["check-ignore", "--no-index", "-q", "--", ".remote-local/"] {
        cmd.env_remove("GIT_LITERAL_PATHSPECS");
    }
    if !managed {
        cmd.env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_ATTR_NOSYSTEM", "1");
    }
    cmd.args([
        "--no-pager",
        "--no-optional-locks",
        "--no-replace-objects",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "merge.gpgSign=false",
        "-c",
        "merge.autoStash=false",
        "-c",
        "protocol.allow=never",
        "-c",
        "log.showSignature=false",
        "-c",
        "core.attributesFile=/dev/null",
        "-c",
        "diff.external=",
        "-c",
        "core.quotePath=false",
        "-c",
        "gc.auto=0",
        "-c",
        "maintenance.auto=false",
    ])
    .args(args);
    let mut child = cmd.spawn().map_err(|_| "git unavailable")?;
    let mut bytes = Vec::new();
    child
        .stdout
        .take()
        .ok_or("git stdout")?
        .take(max as u64 + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "git output")?;
    if bytes.len() > max {
        return Err("git output limit");
    }
    let ok = child.wait().await.map_err(|_| "git failed")?.success();
    Ok(ok.then_some(bytes))
}
async fn text(ws: &Workspace, args: &[&str]) -> Result<String> {
    String::from_utf8(run(ws, args, 1048576).await?.ok_or("git failed")?)
        .map_err(|_| "invalid UTF-8")
}
struct Refs {
    head: Option<String>,
    branch: Option<String>,
    refs: Vec<Value>,
    shallow: bool,
    revision: String,
}
async fn refs(ws: &Workspace) -> Result<Refs> {
    let (data,head,branch,shallow) = tokio::try_join!(
        text(ws,&["for-each-ref","--count=513","--sort=refname","--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)","refs/heads/","refs/remotes/","refs/tags/"]),
        run(ws,&["rev-parse","--verify","HEAD"],128), run(ws,&["symbolic-ref","-q","HEAD"],4096),
        text(ws,&["rev-parse","--is-shallow-repository"]))?;
    let head = head.map(|b| String::from_utf8_lossy(&b).trim().to_owned());
    if head.as_ref().is_some_and(|id| !oid(id)) {
        return Err("invalid HEAD");
    }
    let branch = branch.map(|b| {
        String::from_utf8_lossy(&b)
            .trim()
            .trim_start_matches("refs/heads/")
            .to_owned()
    });
    let shallow = shallow.trim() == "true";
    let mut boundary = Vec::<String>::new();
    if shallow {
        let p = text(
            ws,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--git-path",
                "shallow",
            ],
        )
        .await?;
        let file = Path::new(p.trim_end());
        let meta = file.symlink_metadata().map_err(|_| "shallow unavailable")?;
        if !file.is_absolute() || meta.is_symlink() || !meta.is_file() || meta.len() > 262144 {
            return Err("invalid shallow file");
        }
        for line in std::fs::read_to_string(file)
            .map_err(|_| "invalid shallow file")?
            .lines()
        {
            if !oid(line) {
                return Err("invalid boundary");
            }
            boundary.push(line.into());
        }
        boundary.sort();
    }
    let revision = digest(&json!({"refState":data,"head":head,"branch":branch,"shallow":shallow,"shallowBoundary":boundary}).to_string());
    let mut refs = Vec::new();
    for row in data.lines() {
        let parts: Vec<_> = row.split('\0').collect();
        if parts.len() != 5 || refs.len() >= 512 {
            return Err("ref limit");
        }
        let name = parts[0];
        let kind = if name.starts_with("refs/heads/") {
            "branch"
        } else if name.starts_with("refs/remotes/") {
            "remote"
        } else {
            "tag"
        };
        let sha = if parts[4] == "commit" {
            parts[3]
        } else {
            parts[1]
        };
        if !oid(sha) {
            return Err("invalid ref");
        }
        if parts[2] == "commit" || parts[4] == "commit" {
            refs.push(json!({"name":name,"kind":kind,"sha":sha}));
        }
    }
    Ok(Refs {
        head,
        branch,
        refs,
        shallow,
        revision,
    })
}
fn commit(row: &[&str]) -> Result<Value> {
    if row.len() != 7 || !oid(row[0]) || row[1].split_whitespace().any(|id| !oid(id)) {
        return Err("invalid commit");
    }
    Ok(
        json!({"sha":row[0],"parents":row[1].split_whitespace().collect::<Vec<_>>(),"authorName":row[2].chars().take(512).collect::<String>(),
        "authorEmail":row[3].chars().take(512).collect::<String>(),"authoredAt":row[4],"committedAt":row[5],"subject":row[6].chars().take(1024).collect::<String>()}),
    )
}
fn number(input: &Value, key: &str, default: u64) -> Result<u64> {
    input
        .get(key)
        .map_or(Ok(default), |v| v.as_u64().ok_or("invalid integer"))
}
async fn list(ws: &Workspace, state: &Refs, offset: u64, limit: u64) -> Result<Value> {
    let main = [
        "refs/heads/main",
        "refs/heads/master",
        "refs/remotes/origin/main",
        "refs/remotes/origin/master",
    ]
    .iter()
    .find_map(|name| {
        state
            .refs
            .iter()
            .find(|r| r["name"].as_str() == Some(*name))
    });
    let tip = main
        .and_then(|r| r["sha"].as_str())
        .or(state.head.as_deref());
    let mut commits = Vec::new();
    let mut chain = Vec::new();
    if state.head.is_some() || !state.refs.is_empty() {
        let skip = format!("--skip={offset}");
        let count = format!("--max-count={}", limit + 1);
        let mut args = vec![
            "log",
            "-z",
            "--topo-order",
            "--no-notes",
            "--no-decorate",
            "--no-show-signature",
            &skip,
            &count,
            "--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%cI%x00%s",
        ];
        args.extend(state.head.iter().map(String::as_str));
        args.extend(state.refs.iter().filter_map(|r| r["sha"].as_str()));
        args.push("--");
        let log = text(ws, &args).await?;
        if !log.is_empty() {
            let pieces: Vec<_> = log
                .strip_suffix('\0')
                .ok_or("incomplete log")?
                .split('\0')
                .collect();
            for row in pieces.chunks(7) {
                commits.push(commit(row)?);
            }
        }
        if let Some(id) = tip {
            let ids = text(
                ws,
                &["rev-list", "--first-parent", "--max-count=5001", id, "--"],
            )
            .await?;
            chain = ids.lines().map(str::to_owned).collect();
        }
    }
    let more = commits.len() > limit as usize;
    commits.truncate(limit as usize);
    let next = offset + commits.len() as u64;
    let limited = more && next > 5000;
    let truncated = chain.len() > 5000;
    chain.truncate(5000);
    Ok(
        json!({"workspace":ws.root,"revision":state.revision,"head":state.head,"branch":state.branch,"refs":state.refs,"shallow":state.shallow,
        "status":if state.head.is_none() && state.refs.is_empty(){"empty"}else{"ready"},"offset":offset,"commits":commits,
        "mainline":{"ref":main.map(|r|&r["name"]),"tip":tip,"commits":chain,"truncated":truncated},"nextOffset":(more && !limited).then_some(next),"limited":limited}),
    )
}
async fn detail(ws: &Workspace, state: &Refs, input: &Value) -> Result<Value> {
    let sha = input["sha"]
        .as_str()
        .filter(|id| oid(id))
        .ok_or("invalid sha")?;
    let mut reachable = false;
    for tip in state
        .head
        .iter()
        .map(String::as_str)
        .chain(state.refs.iter().filter_map(|r| r["sha"].as_str()))
    {
        if tip == sha
            || run(ws, &["merge-base", "--is-ancestor", sha, tip], 128)
                .await?
                .is_some()
        {
            reachable = true;
            break;
        }
    }
    if !reachable {
        return Err("unreachable commit");
    }
    let log = text(
        ws,
        &[
            "show",
            "--no-notes",
            "--no-show-signature",
            "--no-patch",
            "--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%cI%x00%s%x00%b",
            sha,
            "--",
        ],
    )
    .await?;
    let values: Vec<_> = log.splitn(8, '\0').collect();
    if values.len() != 8 || values[0] != sha {
        return Err("invalid commit");
    }
    let mut c = commit(&values[..7])?;
    let parent = values[1].split_whitespace().next();
    c["comparisonParent"] = json!(parent);
    c["body"] = json!(values[7].chars().take(16384).collect::<String>());
    c["bodyTruncated"] = json!(values[7].chars().count() > 16384);
    let mut args = vec![
        "diff-tree",
        "--root",
        "--no-commit-id",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "-r",
        "--raw",
        "--no-abbrev",
        "-z",
    ];
    args.extend(parent);
    args.extend([sha, "--"]);
    let raw = text(ws, &args).await?;
    let mut rows = raw.split_terminator('\0');
    let mut files = Vec::new();
    let mut selected = None;
    while let Some(meta) = rows.next() {
        let path = rows.next().ok_or("invalid file")?;
        let cols: Vec<_> = meta.trim_start_matches(':').split_whitespace().collect();
        if cols.len() != 5 || !oid(cols[2]) || !oid(cols[3]) {
            return Err("invalid file");
        }
        let blocked = restricted(path)
            || cols[..2]
                .iter()
                .any(|m| !matches!(*m, "000000" | "100644" | "100755"));
        if files.len() == 500 {
            c["filesTruncated"] = json!(true);
            break;
        }
        files.push(json!({"path":path,"status":cols[4],"restricted":blocked,"binary":false,"additions":null,"deletions":null}));
        if input["path"] == path {
            selected = Some((blocked, cols[2], cols[3]));
        }
    }
    if input["action"] == "detail" {
        c["files"] = json!(files);
        return Ok(json!({"workspace":ws.root,"revision":state.revision,"commit":c}));
    }
    let (blocked, old, new) = selected.ok_or("not a change")?;
    let path = input["path"].as_str().ok_or("path")?;
    if c["filesTruncated"] == true
        || files.iter().any(|f| {
            f["path"]
                .as_str()
                .is_some_and(|p| p.starts_with(&format!("{path}/")))
        })
    {
        return Err("ambiguous path");
    }
    let mut kind = if blocked { "restricted" } else { "text" };
    let mut patch = String::new();
    if !blocked {
        for id in [old, new] {
            if id.bytes().all(|c| c == b'0') {
                continue;
            }
            let size = text(ws, &["cat-file", "-s", id])
                .await?
                .trim()
                .parse::<usize>()
                .map_err(|_| "blob size")?;
            if size > 262144 {
                kind = "too-large";
                break;
            }
            let data = run(ws, &["cat-file", "blob", id], 262144)
                .await?
                .ok_or("blob")?;
            if data.contains(&0) || std::str::from_utf8(&data).is_err() {
                kind = "binary";
                break;
            }
        }
    }
    if kind == "text" {
        let attr = format!("--attr-source={sha}");
        let mut args = vec![
            attr.as_str(),
            "diff-tree",
            "--root",
            "--no-commit-id",
            "--no-renames",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--patch",
            "--text",
            "-r",
            "-O/dev/null",
        ];
        args.extend(parent);
        args.extend([sha, "--", path]);
        patch = text(ws, &args).await?;
        if patch.len() > 131072 {
            kind = "too-large";
            patch.clear();
        }
    }
    Ok(
        json!({"workspace":ws.root,"revision":state.revision,"sha":sha,"path":path,"kind":kind,"patch":patch,"truncated":kind=="too-large"}),
    )
}
async fn read(ws: &Workspace, input: &Value) -> Result<Value> {
    let listing = input["action"] == "list";
    match input["action"].as_str() {
        Some("list") => fields(
            input,
            &["action", "workspace", "revision", "offset", "limit"],
        )?,
        Some("detail") => fields(input, &["action", "workspace", "revision", "sha"])?,
        Some("diff") => fields(input, &["action", "workspace", "revision", "sha", "path"])?,
        _ => return Err("invalid request"),
    }
    let offset = number(input, "offset", 0)?;
    let limit = number(input, "limit", 100)?;
    if offset > 5000 || !(1..=200).contains(&limit) {
        return Err("invalid page");
    }
    let Some(root) = run(ws, &["rev-parse", "--show-toplevel"], 8192).await? else {
        if !listing {
            return Err("not a repository");
        }
        return Ok(
            json!({"workspace":ws.root,"status":"not-repository","revision":"","head":null,"branch":null,"refs":[],"commits":[],"shallow":false,"offset":offset,"nextOffset":null,"limited":false}),
        );
    };
    let root = String::from_utf8(root).map_err(|_| "workspace mismatch")?;
    if Path::new(root.trim_end()).canonicalize().ok() != ws.root.canonicalize().ok() {
        return Err("workspace mismatch");
    }
    let state = refs(ws).await?;
    if (!listing || offset > 0 || input.get("revision").is_some())
        && input["revision"] != state.revision
    {
        return Err("stale revision");
    }
    let output = if listing {
        list(ws, &state, offset, limit).await?
    } else {
        detail(ws, &state, input).await?
    };
    if refs(ws).await?.revision != state.revision {
        return Err("stale revision");
    }
    Ok(output)
}
pub async fn history(ws: &Workspace, input: &Value) -> Result<Value> {
    timeout(Duration::from_secs(18), read(ws, input))
        .await
        .map_err(|_| "git timeout")?
}
#[test]
fn protected_files() {
    for p in [
        ".env",
        "sub/.ssh/id_rsa",
        "key.pem",
        "a/private.txt",
        "../README.md",
        "x:y",
        "tokens.json",
    ] {
        assert!(restricted(p));
    }
    assert!(!restricted("docs/guides/git.md"));
}
