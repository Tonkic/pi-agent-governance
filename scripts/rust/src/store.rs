use crate::{digest, fields, json, Result, Value};
use std::{
    fs::{self, File, Metadata},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;

const ROOT_DOCS: &[&str] = &[
    "README.md",
    "AGENTS.md",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "LICENSE.md",
];
const DOC_LIMIT: u64 = 262144;
pub struct Workspace {
    pub root: PathBuf,
}
fn linked(m: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    m.is_symlink()
}
pub(crate) fn component(name: &str) -> bool {
    let lower = name.to_lowercase();
    let base = lower.split('.').next().unwrap_or_default();
    !name.is_empty() && name.trim() == name && !name.ends_with('.') && !name.starts_with('.') &&
    !name.contains(['/', '\\', ':', '%', '?', '*', '|', '"', '<', '>']) &&
    name.nfkc().eq(name.chars()) && !name.chars().any(|c| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) &&
    !["secret", "credential", "token", "private", "id_rsa", "id_ed25519", ".pem", ".key", ".pfx", ".p12"].iter().any(|s| lower.contains(s)) &&
    !matches!(base, "con"|"prn"|"aux"|"nul"|"node_modules") &&
    !(base.len() == 4 && (base.starts_with("com") || base.starts_with("lpt")) && base.as_bytes()[3].is_ascii_digit())
}
pub(crate) fn document(rel: &str) -> bool {
    ROOT_DOCS.contains(&rel)
        || (rel.starts_with("llmdoc/")
            && rel.ends_with(".mdx")
            && rel.len() <= 2048
            && rel.split('/').count() <= 3
            && rel.split('/').all(component))
        || ((rel.starts_with("docs/") || rel.starts_with("notes/"))
            && rel.ends_with(".md")
            && rel.len() <= 2048
            && rel.split('/').count() <= 8
            && rel.split('/').all(component))
}
impl Workspace {
    pub fn new(root: PathBuf) -> Result<Self> {
        if !root.is_absolute()
            || root.to_str().is_none()
            || root
                .to_string_lossy()
                .split(['/', '\\'])
                .any(|s| s == "." || s == "..")
        {
            return Err("explicit absolute workspace required");
        }
        #[cfg(windows)]
        if !matches!(root.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)))
        {
            return Err("local disk required");
        }
        let ws = Self {
            root: root.components().collect(),
        };
        ws.check_root()?;
        Ok(ws)
    }
    pub fn check_root(&self) -> Result<()> {
        for dir in self.root.ancestors() {
            let m = fs::symlink_metadata(dir).map_err(|_| "workspace unavailable")?;
            if linked(&m) || !m.is_dir() {
                return Err("linked workspace");
            }
        }
        Ok(())
    }
    // Callers choose fixed governance names, validated source references or allowlisted Markdown only.
    pub fn entry(&self, rel: &str) -> Result<Option<PathBuf>> {
        self.check_root()?;
        let mut path = self.root.clone();
        for part in rel.split('/') {
            if part.is_empty()
                || part == "."
                || part == ".."
                || part.contains([':', '\\', '\0'])
                || part.ends_with([' ', '.'])
            {
                return Err("unsafe path");
            }
            path.push(part);
            match fs::symlink_metadata(&path) {
                Ok(m) if linked(&m) => return Err("linked entry"),
                Ok(_) => (),
                Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
                _ => return Err("entry unavailable"),
            }
        }
        let canonical = path.canonicalize().map_err(|_| "path unavailable")?;
        let root = self
            .root
            .canonicalize()
            .map_err(|_| "workspace unavailable")?;
        if canonical.strip_prefix(root).ok() != Some(Path::new(rel)) {
            return Err("path mismatch");
        }
        Ok(Some(path))
    }
    fn limited(&self, rel: &str, limit: u64) -> Result<Option<String>> {
        let Some(path) = self.entry(rel)? else {
            return Ok(None);
        };
        let before = fs::symlink_metadata(&path).map_err(|_| "entry unavailable")?;
        if linked(&before) || !before.is_file() || before.len() > limit {
            return Err("file rejected");
        }
        let file = File::open(&path).map_err(|_| "file unavailable")?;
        let mut buf = String::new();
        file.take(limit + 1)
            .read_to_string(&mut buf)
            .map_err(|_| "invalid text")?;
        let after = fs::symlink_metadata(&path).map_err(|_| "entry changed")?;
        if self.entry(rel)?.is_none()
            || !after.is_file()
            || before.len() != buf.len() as u64
            || after.len() != before.len()
            || before.modified().ok() != after.modified().ok()
        {
            return Err("entry changed");
        }
        Ok(Some(buf))
    }
    pub fn raw(&self, rel: &str) -> Result<Option<String>> {
        self.limited(rel, 1048576)
    }
    pub fn snapshot(&self) -> Result<Value> {
        let raw = self.raw("STATE.json")?;
        let mut state = Value::Null;
        if let Some(text) = &raw {
            state = serde_json::from_str(text).map_err(|_| "invalid state")?;
            if state["version"] != 1
                || !matches!(
                    state["status"].as_str(),
                    Some("idle" | "working" | "ready" | "verified")
                )
                || state.get("task").is_none()
                || (state["status"] == "idle") != state["task"].is_null()
            {
                return Err("invalid state");
            }
            if state["status"] != "idle" {
                let id = state["task"].as_str().ok_or("invalid task")?;
                if !crate::project::identifier(id)
                    || state["change"] != format!("changes/active/{id}")
                    || !state["blocked"].is_array()
                    || !state["criteria"].as_array().is_some_and(|a| !a.is_empty())
                    || !state["goal"].is_string()
                {
                    return Err("invalid task");
                }
                let intent: Vec<_> = [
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
                ]
                .iter()
                .map(|&key| &state[key])
                .collect();
                let expected = digest(&json!(intent).to_string());
                if !state["verification"].is_null()
                    && state["verification"]["intentHash"] != expected
                {
                    state["status"] = json!("working");
                    let obj = state.as_object_mut().ok_or("invalid task")?;
                    obj.shift_remove("verification");
                    obj.shift_remove("gate");
                }
            }
        }
        if self.raw("STATE.json")? != raw {
            return Err("stale state");
        }
        Ok(
            json!({"workspace":self.root,"state":state,"revision":digest(&json!([self.root,raw]).to_string())}),
        )
    }
    pub fn documents(&self, input: &Value) -> Result<Value> {
        if input["action"] == "read" {
            fields(input, &["action", "path", "workspace"])?;
            let rel = input["path"]
                .as_str()
                .filter(|p| document(p))
                .ok_or("invalid document")?;
            let content = self.limited(rel, DOC_LIMIT)?.ok_or("missing document")?;
            if content
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
            {
                return Err("invalid document");
            }
            return Ok(
                json!({"workspace":self.root,"path":rel,"content":content,"bytes":content.len()}),
            );
        }
        fields(input, &["action", "workspace"])?;
        if input["action"] != "list" {
            return Err("read only");
        }
        let mut files = Vec::new();
        let mut stack: Vec<_> = ROOT_DOCS
            .iter()
            .copied()
            .chain(["llmdoc", "docs", "notes"])
            .rev()
            .map(str::to_owned)
            .collect();
        let mut budget = 4000 - stack.len();
        let mut truncated = false;
        while let Some(rel) = stack.pop() {
            if files.len() >= 500 {
                truncated = true;
                break;
            }
            let Ok(Some(path)) = self.entry(&rel) else {
                continue;
            };
            let Ok(stat) = fs::symlink_metadata(&path) else {
                continue;
            };
            if linked(&stat) {
                continue;
            }
            if stat.is_file() && document(&rel) {
                if stat.len() > DOC_LIMIT {
                    truncated = true;
                    continue;
                }
                files.push(json!({"path":rel,"bytes":stat.len()}));
            } else if stat.is_dir() && !ROOT_DOCS.contains(&rel.as_str()) {
                if rel.split('/').count() >= 8 {
                    truncated = true;
                    continue;
                }
                let Ok(dir) = fs::read_dir(path) else {
                    continue;
                };
                let mut names = Vec::new();
                for child in dir {
                    if budget == 0 {
                        truncated = true;
                        break;
                    }
                    budget -= 1;
                    let Ok(child) = child else {
                        continue;
                    };
                    let Ok(name) = child.file_name().into_string() else {
                        continue;
                    };
                    if component(&name) && rel.len() + name.len() < 2048 {
                        names.push(format!("{rel}/{name}"));
                    }
                }
                names.sort();
                stack.extend(names.into_iter().rev());
            }
        }
        files.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
        Ok(
            json!({"workspace":self.root,"files":files,"truncated":truncated,"limits":{"files":500,"entries":4000,"depth":8,"bytes":DOC_LIMIT}}),
        )
    }
}
#[test]
fn document_boundary() {
    assert!(document("docs/start/介绍.md"));
    assert!(document("llmdoc/architecture.mdx"));
    assert!(document("llmdoc/hosts/rust-cloud.mdx"));
    assert!(!document("llmdoc/meta.json"));
    assert!(!document("llmdoc/a/b/nested.mdx"));
    assert!(!document("llmdoc/.hidden/file.mdx"));
    for p in [
        ".env",
        "docs/../README.md",
        "docs/private.md",
        "notes/token.md",
        "docs/c:/x.md",
        "docs/item.md:stream",
        "docs/CON.md",
    ] {
        assert!(!document(p));
    }
}
