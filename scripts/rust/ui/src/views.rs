use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fmt::Write;
pub fn s(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn esc(t: &str) -> String {
    t.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn e(v: &Value) -> String {
    esc(s(v))
}
fn list(v: &Value) -> String {
    rows(v)
        .iter()
        .map(|x| format!("<li>{}</li>", e(x)))
        .collect()
}
fn short(v: &Value) -> String {
    esc(&s(v).chars().take(8).collect::<String>())
}
fn act(a: &str, id: &str, label: &str) -> String {
    format!(
        "<button data-do='{a}' data-id='{}'>{}</button>",
        esc(id),
        esc(label)
    )
}
pub fn board(v: &Value) -> String {
    if !v["boardError"].is_null() {
        return "<p role='alert'>工作项格式错误，请在宿主中核查。</p>".into();
    }
    let items = rows(&v["board"]["items"]);
    let count = items.len();
    let done = items.iter().filter(|i| i["stage"] == "done").count();
    let blocked = items
        .iter()
        .filter(|i| !s(&i["blocker"]).is_empty())
        .count();
    let pct = 100 * done / count.max(1);
    let mut html=format!("<div class='stats'><div><small>项目进度</small><strong>{pct}%</strong><progress max='100' value='{pct}'></progress></div><div><small>工作项</small><strong>{count}</strong></div><div><small>已完成</small><strong>{done}</strong></div><div><small>受阻</small><strong>{blocked}</strong></div></div><div class='board'>");
    for (stage, title) in [("todo", "待办"), ("doing", "进行中"), ("done", "已完成")] {
        let mut bucket: Vec<_> = items.iter().filter(|r| r["stage"] == stage).collect();
        if stage == "done" {
            bucket.sort_by(|a, b| s(&b["completedAt"]).cmp(s(&a["completedAt"])));
        }
        let _ = write!(
            html,
            "<section class='{stage}'><h2>{title} <span>{}</span></h2>",
            bucket.len()
        );
        if bucket.is_empty() {
            html.push_str("<p class='empty'>暂无工作项</p>");
        }
        if stage == "done" && bucket.len() > 6 {
            html.push_str("<button data-do='all'>查看全部</button>");
        }
        for (index, row) in bucket.into_iter().enumerate() {
            let id = e(&row["id"]);
            let title = e(&row["title"]);
            let desc = e(&row["description"]);
            let block = e(&row["blocker"]);
            let badge = if block.is_empty() {
                String::new()
            } else {
                format!("<mark>受阻 · {block}</mark>")
            };
            let more = if stage == "done" && index >= 6 {
                "older"
            } else {
                ""
            };
            let _=write!(html,"<button class='card {more}' data-filter='{id} {title} {desc} {block}' data-do='local' data-id='item-{id}'><small>{id}</small><b>{title}</b><span>{desc}</span>{badge}</button><div hidden id='item-{id}'><small>{id} · {stage}</small><h2>{title}</h2><p>{desc}</p>{badge}<ul>{}</ul><p>任务：{} · Git：{} · 架构：{}</p></div>",list(&row["criteria"]),e(&row["taskId"]),e(&row["gitTaskId"]),e(&row["architectureImpact"]));
        }
        html.push_str("</section>");
    }
    html + "</div>"
}
const SWITCH:&str="<div class='tools'><button data-do='source'>源码架构</button><button data-do='design'>设计方案</button><button data-do='check'>核对来源</button></div>";
pub fn source(v: &Value) -> String {
    let g = &v["architecture"];
    if g.is_null() {
        return format!(
            "{SWITCH}<p>{}</p>",
            if v["architectureError"].is_null() {
                "尚未保存源码架构。"
            } else {
                "架构数据异常。"
            }
        );
    }
    let freshness = if g["sourcesChecked"] == true {
        format!(
            "<details open><summary>过期来源 · {}</summary><ul>{}</ul></details>",
            rows(&g["staleFiles"]).len(),
            list(&g["staleFiles"])
        )
    } else {
        String::new()
    };
    format!("{SWITCH}<p>{}</p>{freshness}{}", e(&g["source"]), graph(g))
}
pub fn design(v: &Value) -> String {
    let current = if v["draft"]["graph"].is_object() {
        &v["draft"]
    } else {
        &v["baseline"]
    };
    let mut html = SWITCH.to_string();
    if !v["draft"].is_null() {
        let _ = write!(html, "<p>草案 · {}</p>", e(&v["draft"]["reason"]));
    }
    if current.is_null() {
        return html + "<p>暂无设计方案。</p>";
    }
    html += &graph(&current["graph"]);
    let _ = write!(
        html,
        "<p>{}</p><details><summary>ASCII</summary><pre>{}</pre></details>",
        e(&current["documentBody"]),
        e(&current["ascii"])
    );
    if !v["diff"].is_null() {
        let _ = write!(
            html,
            "<details><summary>草案变更</summary><pre>{}</pre></details>",
            esc(&format!("{:#}", v["diff"]))
        );
    }
    for b in rows(&v["history"]).iter().rev() {
        let _=write!(html,"<details><summary>基线 {} · {}</summary><p>{} · {}</p><pre>{}</pre><p>{}</p></details>",b["number"],e(&b["graph"]["title"]),e(&b["reviewer"]),e(&b["conclusion"]),e(&b["ascii"]),e(&b["documentBody"]));
    }
    html
}
fn graph(g: &Value) -> String {
    let nodes = rows(&g["nodes"]);
    let edges = rows(&g["edges"]);
    let mut pos = HashMap::new();
    let mut pending: Vec<_> = nodes.iter().map(|n| s(&n["id"])).collect();
    let mut depth = 0;
    let mut height = 0;
    while !pending.is_empty() {
        let mut layer: Vec<_> = pending
            .iter()
            .copied()
            .filter(|&id| {
                !edges
                    .iter()
                    .any(|edge| edge["to"] == id && pending.contains(&s(&edge["from"])))
            })
            .collect();
        if layer.is_empty() {
            layer.push(pending[0]);
        }
        for (j, id) in layer.iter().enumerate() {
            pos.insert(*id, (depth * 280 + 28, j * 142 + 25));
        }
        height = height.max(layer.len() * 142 + 40);
        depth += 1;
        pending.retain(|id| !layer.contains(id));
    }
    let width = depth * 280 + 24;
    let mut html=format!("<div class='tools'><h2>{}</h2><button data-do='zoom' data-id='-15' aria-label='缩小'>−</button><button data-do='zoom' id='scale'>100%</button><button data-do='zoom' data-id='15' aria-label='放大'>+</button></div><div id='viewport'><div id='canvas' style='width:{width}px;height:{height}px'><svg width='{width}' height='{height}'><defs><marker id='arr' markerWidth='7' markerHeight='7' refX='6' refY='3' orient='auto'><path d='M0 0L6 3L0 6Z' fill='currentColor'/></marker></defs>",e(&g["title"]));
    for edge in edges {
        let (x, y) = pos[s(&edge["from"])];
        let (a, b) = pos[s(&edge["to"])];
        let _=write!(html,"<path d='M{} {} C{} {},{} {},{} {}' marker-end='url(#arr)' stroke='currentColor' stroke-width='1.6' fill='none'><title>{}</title></path>",x+212,y+48,x+253,y+48,a as i32-45,b+48,a-4,b+48,e(&edge["label"]));
    }
    html += "</svg>";
    for n in nodes {
        let id = s(&n["id"]);
        let (x, y) = pos[id];
        let title = e(&n["title"]);
        let desc = e(&n["description"]);
        let _=write!(html,"<button style='left:{x}px;top:{y}px' class='node' data-do='local' data-id='node-{id}' data-filter='{title} {id} {desc}'><small>{id}</small><b>{title}</b></button><div hidden id='node-{id}'><h2>{title}</h2><p>{desc}</p><ul>{}</ul>",list(&n["files"]));
        for edge in edges.iter().filter(|r| r["from"] == id || r["to"] == id) {
            let (label, other) = if edge["to"] == id {
                ("上游", s(&edge["from"]))
            } else {
                ("下游", s(&edge["to"]))
            };
            let _ = write!(
                html,
                "<p>{label} · {} {}</p>",
                e(&edge["label"]),
                act("local", &format!("node-{other}"), other)
            );
        }
        html += "</div>";
    }
    html + "</div></div>"
}
pub fn git(v: &Value) -> String {
    let commits = rows(&v["commits"]);
    if commits.is_empty() {
        return "<p>无可读提交，或当前目录不是 Git 仓库。</p>".into();
    }
    let axis: HashSet<_> = rows(&v["mainline"]["commits"]).iter().map(s).collect();
    let mut tracks = HashMap::new();
    let mut loc = HashMap::new();
    let mut extent = 1i32;
    for (i, c) in commits.iter().enumerate() {
        let id = s(&c["sha"]);
        let free = |m: &HashMap<&str, i32>| {
            (1..=64)
                .map(|j| if j % 2 == 1 { (j + 1) / 2 } else { -j / 2 })
                .find(|x| !m.values().any(|a| a == x))
                .unwrap_or(33)
        };
        let lane = if axis.contains(id) {
            0
        } else {
            tracks.remove(id).unwrap_or_else(|| free(&tracks))
        };
        extent = extent.max(lane.abs());
        loc.insert(id, (lane, i as i32));
        for (j, p) in rows(&c["parents"]).iter().enumerate() {
            if !axis.contains(s(p)) && !tracks.contains_key(s(p)) {
                let next = if j == 0 && lane != 0 {
                    lane
                } else {
                    free(&tracks)
                };
                tracks.insert(s(p), next);
            }
        }
    }
    let x = |lane: i32| 20 + 16 * (lane + extent);
    let y = |i: i32| i * 60 + 30;
    let w = 2 * x(0);
    let height = commits.len() * 60;
    let mut html = format!(
        "<div class='tools'><h2>{}</h2><span>{} 条提交</span>",
        e(&v["branch"]),
        commits.len()
    );
    let off = v["offset"].as_u64().unwrap_or(0);
    if off > 0 {
        html += &act("git", &off.saturating_sub(100).to_string(), "上一页");
    }
    if let Some(next) = v["nextOffset"].as_u64() {
        html += &act("git", &next.to_string(), "下一页");
    }
    html += "</div>";
    let _ = write!(
        html,
        "<div class='history' style='--rail:{w}px'><svg width='{w}' height='{height}'>"
    );
    for c in commits {
        let (l, i) = loc[s(&c["sha"])];
        for p in rows(&c["parents"]) {
            if let Some(&(a, b)) = loc.get(s(p)) {
                let _=write!(html,"<path d='M{} {} C{} {},{} {},{} {}' stroke='{}' fill='none' stroke-width='2'/>",x(l),y(i),x(l),y(i)+40,x(a),y(b)-40,x(a),y(b),if l==0&&a==0{"var(--brand)"}else{"#cb8c53"});
            }
        }
        let _ = write!(
            html,
            "<circle cx='{}' cy='{}' r='5' fill='var(--brand)'/>",
            x(l),
            y(i)
        );
    }
    html += "</svg>";
    for c in commits {
        let sha = e(&c["sha"]);
        let title = e(&c["subject"]);
        let user = e(&c["authorName"]);
        let refs = rows(&v["refs"])
            .iter()
            .filter(|r| r["sha"] == c["sha"])
            .map(|r| e(&r["name"]))
            .collect::<Vec<_>>()
            .join(" · ");
        let _=write!(html,"<button class='commit' data-do='commit' data-id='{sha}' data-filter='{sha} {title} {user} {refs}' title='{title} · {user} · {sha}'><b>{title}</b><small>{} · {user} · {} {refs}</small></button>",short(&c["sha"]),e(&c["committedAt"]));
    }
    html + "</div>"
}
pub fn commit(v: &Value) -> String {
    let mut html = format!(
        "<small>{} · {}</small><h2>{}</h2><p>{} {}</p><pre>{}</pre>",
        e(&v["authorName"]),
        e(&v["committedAt"]),
        e(&v["subject"]),
        e(&v["sha"]),
        act("copy", s(&v["sha"]), "复制 SHA"),
        e(&v["body"])
    );
    for p in rows(&v["parents"]) {
        html += &act("commit", s(p), &format!("父提交 {}", short(p)));
    }
    html += "<h3>文件变更</h3>";
    for f in rows(&v["files"]) {
        let _ = write!(
            html,
            "<button class='file' data-do='diff' data-id='{}' data-path='{}' {}>{} · {}</button>",
            e(&v["sha"]),
            e(&f["path"]),
            if f["restricted"] == true {
                "disabled"
            } else {
                ""
            },
            e(&f["status"]),
            e(&f["path"])
        );
    }
    html
}
pub fn patch(v: &Value) -> String {
    format!(
        "{}<h2>{}</h2><small>{}</small><pre>{}</pre>",
        act("commit", s(&v["sha"]), "返回提交"),
        e(&v["path"]),
        e(&v["kind"]),
        e(&v["patch"])
    )
}
pub fn documents(v: &Value) -> String {
    let mut html = String::new();
    for (prefix, title) in [
        ("docs/start/", "快速开始"),
        ("docs/guides/", "工作流"),
        ("docs/reference/", "接口参考"),
        ("docs/ops/", "开发与交付"),
        ("notes/", "历史记录"),
        ("", "项目说明"),
    ] {
        let mut cards = String::new();
        for f in rows(&v["files"]) {
            let raw = s(&f["path"]);
            if !raw.starts_with(prefix)
                || prefix.is_empty()
                    && [
                        "docs/start/",
                        "docs/guides/",
                        "docs/reference/",
                        "docs/ops/",
                        "notes/",
                    ]
                    .iter()
                    .any(|p| raw.starts_with(p))
            {
                continue;
            }
            let name = raw
                .rsplit('/')
                .next()
                .unwrap_or(raw)
                .trim_end_matches(".md");
            let name = esc(match name {
                "README" => "项目概览",
                "AGENTS" => "Agent 入口",
                "architecture" => "系统架构",
                "governance" => "治理接口",
                "project" => "项目接口",
                "architecture-design" => "架构设计",
                "rust-cloud" => "Rust 云构建",
                "web-console" => "浏览器工作台",
                "mcp" => "MCP 与 Skill",
                "git" => "Git 协作",
                "collaboration" => "权威协作",
                "development" => "开发",
                "publishing" => "产物与安装",
                "releasing" => "交付流程",
                n => n,
            });
            let path = esc(raw);
            let _=write!(cards,"<button class='doc' data-do='doc' data-path='{path}' data-filter='{name} {path}'><b>{name}</b><small>{path}</small></button>");
        }
        if !cards.is_empty() {
            let _ = write!(
                html,
                "<section><h2>{title}</h2><div class='docs'>{cards}</div></section>"
            );
        }
    }
    if html.is_empty() {
        html += "<p>暂无可读 Markdown 文档。</p>";
    }
    if v["truncated"] == true {
        html += "<p>列表已达读取上限。</p>";
    }
    html
}
pub fn reader(v: &Value) -> String {
    use pulldown_cmark::{html, Event, Options, Parser, Tag, TagEnd};
    // Repository text is untrusted. Never forward raw HTML, hrefs, images or embedded attributes.
    let mut body = String::new();
    let mut toc = String::new();
    let mut heading = None;
    let mut index = 0;
    let events = Parser::new_ext(
        s(&v["content"]),
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH,
    )
    .filter_map(|ev| match ev {
        Event::Html(t) | Event::InlineHtml(t) => Some(Event::Text(t)),
        Event::Start(Tag::Link { .. } | Tag::Image { .. })
        | Event::End(TagEnd::Link | TagEnd::Image) => None,
        Event::Start(Tag::Heading { level, .. }) => {
            index += 1;
            heading = Some(String::new());
            Some(Event::Html(
                format!("<{level} id='heading-{index}'>").into(),
            ))
        }
        Event::End(TagEnd::Heading(level)) => {
            if let Some(title) = heading.take() {
                toc += &act("jump", &format!("heading-{index}"), &title);
            }
            Some(Event::Html(format!("</{level}>").into()))
        }
        x => {
            if let (Some(title), Event::Text(t) | Event::Code(t)) = (&mut heading, &x) {
                title.push_str(t);
            }
            Some(x)
        }
    });
    html::push_html(&mut body, events);
    format!("<small>{}</small><details><summary>本页目录</summary>{toc}</details><article>{body}</article>",e(&v["path"]))
}
