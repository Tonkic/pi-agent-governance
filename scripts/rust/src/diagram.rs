use crate::{json, Result, Value};
const START: &str = "<!-- governance:architecture-ascii:start -->";
const END: &str = "<!-- governance:architecture-ascii:end -->";
fn escape(s: &str) -> String {
    let mut value = String::new();
    for c in s.chars() {
        if c < ' ' || matches!(c, '`' | '<' | '>' | '\\' | '\u{7f}') {
            value.push_str(&format!("\\u{:04x}", c as u32));
        } else {
            value.push(c);
        }
    }
    value
}
fn decode(s: &str) -> Result<String> {
    let mut chars = s.chars();
    let mut out = String::new();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if chars.next() != Some('u') {
                return Err("escape");
            }
            let hex: String = chars.by_ref().take(4).collect();
            if hex.len() != 4 {
                return Err("escape");
            }
            out.push(
                char::from_u32(u32::from_str_radix(&hex, 16).map_err(|_| "escape")?)
                    .ok_or("escape")?,
            );
        } else if c.is_control() || matches!(c, '`' | '<' | '>') {
            return Err("invalid label");
        } else {
            out.push(c);
        }
    }
    Ok(out)
}
fn width(s: &str) -> usize {
    s.chars().map(|c|if unicode_normalization::char::is_combining_mark(c){0}else if matches!(c as u32,0x1100..=0x115f|0x2e80..=0xa4cf|0xac00..=0xd7a3|0xf900..=0xfaff|0xfe10..=0xfe6f|0xff01..=0xff60|0x1f300..){2}else{1}).sum()
}
fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("missing field")
}
pub fn render(p: &Value) -> Result<String> {
    let mut lines = vec!["Nodes v2".to_owned()];
    for n in p["nodes"].as_array().ok_or("nodes")? {
        let a = format!("[{}]", field(n, "id")?);
        let b = escape(field(n, "title")?);
        let len = width(&a).max(width(&b));
        let border = format!("+{}+", "-".repeat(len + 2));
        lines.push(format!(
            "{border}\n| {a}{} |\n| {b}{} |\n{border}",
            " ".repeat(len - width(&a)),
            " ".repeat(len - width(&b))
        ));
    }
    lines.push("Relationships".into());
    let mut edges = Vec::new();
    for e in p["edges"].as_array().ok_or("edges")? {
        edges.push(format!(
            "[{}] -- {} --> [{}]",
            field(e, "from")?,
            escape(field(e, "label")?),
            field(e, "to")?
        ));
    }
    lines.push(if edges.is_empty() {
        "(none)".into()
    } else {
        edges.join("\n")
    });
    Ok(lines.join("\n\n"))
}
fn parse(block: &str, p: &Value) -> Result<(Vec<Value>, Vec<Value>)> {
    let mut lines = block.lines().filter(|s| !s.is_empty()).peekable();
    if !matches!(lines.next(), Some("Nodes v2" | "Nodes")) {
        return Err("invalid diagram");
    }
    let mut nodes = Vec::new();
    let mut edges = Vec::new();
    let old = p["nodes"].as_array().ok_or("missing nodes")?;
    while let Some(border) = lines.next() {
        if border == "Relationships" {
            break;
        }
        if !border
            .strip_prefix('+')
            .and_then(|v| v.strip_suffix('+'))
            .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b == b'-'))
        {
            return Err("invalid border");
        }
        let id = lines
            .next()
            .and_then(|l| l.strip_prefix("| ["))
            .and_then(|l| l.strip_suffix('|'))
            .and_then(|l| l.trim_end().strip_suffix(']'))
            .ok_or("invalid node")?;
        let title = decode(
            lines
                .next()
                .and_then(|l| l.strip_prefix("| "))
                .and_then(|l| l.strip_suffix(" |"))
                .ok_or("invalid label")?
                .trim_end(),
        )?;
        if lines.next() != Some(border) || nodes.len() >= 40 {
            return Err("invalid node box");
        }
        let meta = old.iter().find(|n| n["id"] == id);
        nodes.push(json!({"id":id,"title":title,"description":meta.and_then(|n|n["description"].as_str()).unwrap_or(&title),"files":meta.map(|n|n["files"].clone()).unwrap_or(json!([]))}));
    }
    if lines.peek().is_none() {
        return Err("missing relationships");
    }
    if lines.peek() == Some(&"(none)") {
        lines.next();
        if lines.next().is_some() {
            return Err("trailing diagram text");
        }
    } else {
        for line in lines {
            let (from, rest) = line
                .strip_prefix('[')
                .and_then(|s| s.split_once("] -- "))
                .ok_or("invalid edge")?;
            let (label, to) = rest
                .strip_suffix(']')
                .and_then(|s| s.rsplit_once(" --> ["))
                .ok_or("invalid edge")?;
            edges.push(json!({"from":from,"to":to,"label":decode(label)?}));
        }
    }
    Ok((nodes, edges))
}
pub fn proposal(input: &Value) -> Result<Value> {
    let doc = field(input, "document")?.replace("\r\n", "\n");
    let (body, nodes, edges) = if doc.contains(START) || doc.contains(END) {
        if doc.matches(START).count() != 1 || doc.matches(END).count() != 1 {
            return Err("invalid diagram markers");
        }
        let (pre, rest) = doc.split_once(START).ok_or("start")?;
        let (block, post) = rest.split_once(END).ok_or("end")?;
        let block = block
            .strip_prefix("\n```text\n")
            .and_then(|v| v.strip_suffix("\n```\n"))
            .ok_or("invalid diagram fence")?;
        let (n, e) = parse(block, input)?;
        (
            format!("{}\n\n{}", pre.trim_end(), post.trim_start())
                .trim()
                .to_string(),
            json!(n),
            json!(e),
        )
    } else {
        (doc, input["nodes"].clone(), input["edges"].clone())
    };
    if body.is_empty() {
        return Err("missing design text");
    }
    let mut n = Vec::new();
    let mut e = Vec::new();
    for node in nodes.as_array().filter(|a| a.len() <= 40).ok_or("nodes")? {
        let mut files = Vec::new();
        for file in node["files"]
            .as_array()
            .filter(|a| a.len() <= 10)
            .ok_or("files")?
        {
            if !files.contains(file) {
                files.push(file.clone());
            }
        }
        n.push(json!({"id":field(node,"id")?,"title":field(node,"title")?,"description":field(node,"description")?,"files":files}));
    }
    for edge in edges.as_array().filter(|a| a.len() <= 100).ok_or("edges")? {
        e.push(
            json!({"from":field(edge,"from")?,"to":field(edge,"to")?,"label":field(edge,"label")?}),
        );
    }
    let mut p = json!({"title":field(input,"title")?,"document":body,"nodes":n,"edges":e});
    p["document"] = json!(format!(
        "{body}\n\n{START}\n```text\n{}\n```\n{END}",
        render(&p)?
    ));
    Ok(p)
}
#[test]
fn roundtrip() {
    let v = json!({"title":"A","document":"Design","nodes":[{"id":"a","title":"中文 <a>","description":"A","files":[]}],"edges":[]});
    let result = proposal(&v).unwrap();
    assert_eq!(proposal(&result).unwrap(), result);
}
