use crate::{fields, json, query, random, Result, Value, Workspace};
use axum::{
    body::{to_bytes, Body},
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    Router,
};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Instant,
};
use std::{io::Write, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::Semaphore, time::timeout};

struct Leases {
    tabs: HashMap<String, Instant>,
    deadline: Instant,
}
impl Leases {
    fn expired(&mut self) -> bool {
        let now = Instant::now();
        self.tabs.retain(|_, expiry| *expiry > now);
        self.tabs.is_empty() && now >= self.deadline
    }
    fn update(&mut self, v: &Value) -> Result<()> {
        fields(v, &["id", "event"])?;
        let id = v["id"]
            .as_str()
            .filter(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("tab id")?;
        if self.expired() {
            return Err("expired");
        }
        let now = Instant::now();
        match v["event"].as_str() {
            Some("leave") => {
                if self.tabs.remove(id).is_some() && self.tabs.is_empty() {
                    self.deadline = now + Duration::from_secs(5);
                }
                return Ok(());
            }
            Some("join") if self.tabs.len() < 16 || self.tabs.contains_key(id) => (),
            Some("heartbeat") if self.tabs.contains_key(id) => (),
            _ => return Err("invalid lease"),
        }
        self.tabs.insert(id.into(), now + Duration::from_secs(120));
        self.deadline = now + Duration::from_secs(125);
        Ok(())
    }
}

struct App {
    ws: Workspace,
    host: String,
    token: String,
    slots: Semaphore,
    index: String,
    leases: Option<Mutex<Leases>>,
    closed: AtomicBool,
}
macro_rules! asset {
    ($name:literal) => {
        include_str!(concat!("../../../", $name))
    };
}
fn static_file(url: &str) -> Option<&'static str> {
    Some(match url {
        "/console/bridge.js" => asset!("web/bridge.js"),
        "/console/console.css" => asset!("web/console.css"),
        "/panel/panel.css" => asset!("plugin/renderer/panel.css"),
        "/panel/tokens.css" => asset!("plugin/renderer/tokens.css"),
        "/panel/shell.css" => asset!("plugin/renderer/shell.css"),
        "/panel/help.css" => asset!("plugin/renderer/help.css"),
        "/panel/views.css" => asset!("plugin/renderer/views.css"),
        "/panel/documents.css" => asset!("plugin/renderer/documents.css"),
        "/runtime/renderer/i18n.js" => asset!("plugin/runtime/renderer/i18n.js"),
        "/runtime/renderer/help.js" => asset!("plugin/runtime/renderer/help.js"),
        "/runtime/renderer/graph-model.js" => asset!("plugin/runtime/renderer/graph-model.js"),
        "/runtime/renderer/graph.js" => asset!("plugin/runtime/renderer/graph.js"),
        "/runtime/renderer/design.js" => asset!("plugin/runtime/renderer/design.js"),
        "/runtime/renderer/shell.js" => asset!("plugin/runtime/renderer/shell.js"),
        "/runtime/renderer/panel.js" => asset!("plugin/runtime/renderer/panel.js"),
        "/runtime/renderer/documents.js" => asset!("plugin/runtime/renderer/documents.js"),
        "/runtime/renderer/git-history.js" => asset!("plugin/runtime/renderer/git-history.js"),
        _ => return None,
    })
}
fn matches(headers: &HeaderMap, key: &str, expected: &str) -> bool {
    let mut values = headers.get_all(key).iter();
    values
        .next()
        .is_some_and(|v| v.as_bytes() == expected.as_bytes())
        && values.next().is_none()
}
fn json_response(v: Value) -> Response {
    (
        [("content-type", "application/json; charset=utf-8")],
        v.to_string(),
    )
        .into_response()
}
async fn handle(app: &App, req: Request) -> std::result::Result<Response, StatusCode> {
    use StatusCode as Code;
    if app.closed.load(Ordering::Acquire) {
        return Err(Code::FORBIDDEN);
    }
    let h = req.headers();
    let origin = format!("http://{}", app.host);
    if !matches(h, "host", &app.host)
        || (h.contains_key("origin") && !matches(h, "origin", &origin))
        || (h.contains_key("sec-fetch-site")
            && !matches(h, "sec-fetch-site", "same-origin")
            && !matches(h, "sec-fetch-site", "none"))
    {
        return Err(Code::FORBIDDEN);
    }
    let url = req.uri().path();
    if req.uri().query().is_some() {
        return Err(Code::NOT_FOUND);
    }
    if req.method() == Method::GET {
        if url == "/" {
            return Ok(axum::response::Redirect::temporary("/panel/").into_response());
        }
        if url == "/panel/" {
            return Ok(axum::response::Html(app.index.clone()).into_response());
        }
        let content = static_file(url).ok_or(Code::NOT_FOUND)?;
        let mime = if url.ends_with(".css") {
            "text/css; charset=utf-8"
        } else {
            "text/javascript; charset=utf-8"
        };
        return Ok(([("content-type", mime)], content).into_response());
    }
    if req.method() != Method::POST || url != "/api/invoke" {
        return Err(Code::METHOD_NOT_ALLOWED);
    }
    if !matches(h, "origin", &origin)
        || !matches(h, "content-type", "application/json")
        || !matches(h, "x-governance-token", &app.token)
    {
        return Err(Code::FORBIDDEN);
    }
    let _permit = app
        .slots
        .try_acquire()
        .map_err(|_| Code::TOO_MANY_REQUESTS)?;
    let data = timeout(Duration::from_secs(10), to_bytes(req.into_body(), 65536))
        .await
        .map_err(|_| Code::REQUEST_TIMEOUT)?
        .map_err(|_| Code::PAYLOAD_TOO_LARGE)?;
    let input: Value = serde_json::from_slice(&data).map_err(|_| Code::BAD_REQUEST)?;
    fields(&input, &["channel", "payload"]).map_err(|_| Code::BAD_REQUEST)?;
    let name = input["channel"].as_str().ok_or(Code::BAD_REQUEST)?;
    let empty = json!({});
    let payload = input.get("payload").unwrap_or(&empty);
    let result = if name == "governance.lease" {
        if let Some(leases) = &app.leases {
            leases
                .lock()
                .map_err(|_| Code::CONFLICT)?
                .update(payload)
                .map_err(|_| Code::BAD_REQUEST)?;
            json!({"managed":true,"heartbeatMs":15000})
        } else {
            json!({"managed":false})
        }
    } else {
        query(&app.ws, name, payload)
            .await
            .map_err(|_| Code::CONFLICT)?
    };
    if app.closed.load(Ordering::Acquire) {
        return Err(Code::FORBIDDEN);
    }
    Ok(json_response(json!({"ok":true,"result":result})))
}
async fn dispatch(State(app): State<Arc<App>>, req: Request<Body>) -> Response {
    let mut response = handle(&app, req).await.unwrap_or_else(|code| {
        let mut out = json_response(
            json!({"ok":false,"error":"Read rejected. Check workspace and refresh."}),
        );
        *out.status_mut() = code;
        out
    });
    for (name, value) in [("cache-control","no-store"), ("referrer-policy","no-referrer"),
        ("x-content-type-options","nosniff"), ("x-frame-options","DENY"), ("cross-origin-resource-policy","same-origin"),
        ("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")] {
        response.headers_mut().insert(name, value.parse().unwrap());
    }
    response
}
async fn bind(ws: Workspace, managed: bool) -> Result<(TcpListener, Arc<App>, String)> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "bind failed")?;
    let host = listener
        .local_addr()
        .map_err(|_| "socket error")?
        .to_string();
    let token = random()?;
    let index = asset!("plugin/renderer/index.html")
        .replace("<body>", "<body data-local-console=\"true\">")
        .replace(
            "</head>",
            "<link rel=\"stylesheet\" href=\"/console/console.css\"></head>",
        )
        .replacen(
            "<script src=",
            "<script src=\"/console/bridge.js\"></script><script src=",
            1,
        );
    let url = format!("http://{host}/panel/#{token}");
    let app = Arc::new(App {
        ws,
        host,
        token,
        slots: Semaphore::new(8),
        index,
        leases: managed.then(|| {
            Mutex::new(Leases {
                tabs: HashMap::new(),
                deadline: Instant::now() + Duration::from_secs(65),
            })
        }),
        closed: AtomicBool::new(false),
    });
    Ok((listener, app, url))
}
pub async fn serve(ws: Workspace) -> Result<()> {
    let (listener, app, url) = bind(ws, false).await?;
    // CLI only: private URL to the owning terminal/pipe, never to diagnostics or MCP.
    println!("{url}");
    std::io::stdout()
        .flush()
        .map_err(|_| "owner disconnected")?;
    axum::serve(listener, Router::new().fallback(dispatch).with_state(app))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .map_err(|_| "service failed")
}

pub struct Owner {
    app: Arc<App>,
    url: String,
    server: tokio::task::JoinHandle<()>,
}
impl Drop for Owner {
    fn drop(&mut self) {
        self.app.closed.store(true, Ordering::Release);
        self.server.abort();
    }
}
pub async fn ui(ws: &Workspace, owner: &mut Option<Owner>, args: &Value) -> Result<Value> {
    fields(args, &["action", "confirmed"])?;
    if args.get("confirmed").is_some_and(|c| !c.is_boolean()) {
        return Err("invalid confirmation");
    }
    if owner.as_ref().is_some_and(|o| o.server.is_finished()) {
        *owner = None;
    }
    match args["action"].as_str() {
        Some("status") => {
            return Ok(
                json!({"workspace":ws.root,"open":owner.is_some(),"origin":owner.as_ref().map(|o|format!("http://{}",o.app.host))}),
            )
        }
        Some("close") if args["confirmed"] == true => {
            return Ok(json!({"closed":owner.take().is_some()}))
        }
        Some("open") if args["confirmed"] == true => (),
        _ => return Err("confirmation required"),
    }
    ws.check_root()?;
    if owner.is_none() {
        let (listener, app, url) = bind(Workspace::new(ws.root.clone())?, true).await?;
        let state = app.clone();
        let server = tokio::spawn(async move {
            let router = Router::new().fallback(dispatch).with_state(state.clone());
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    loop {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                        if state
                            .leases
                            .as_ref()
                            .unwrap()
                            .lock()
                            .map_or(true, |mut l| l.expired())
                        {
                            state.closed.store(true, Ordering::Release);
                            break;
                        }
                    }
                })
                .await;
        });
        *owner = Some(Owner { app, url, server });
    }
    let service = owner.as_ref().unwrap();
    let system = std::env::var_os("SystemRoot").ok_or("local Windows required")?;
    let opened =
        std::process::Command::new(std::path::PathBuf::from(system).join("System32/rundll32.exe"))
            .args(["url.dll,FileProtocolHandler", &service.url])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    match opened {
        Ok(mut child) => {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        }
        Err(_) => {
            *owner = None;
            return Err("browser unavailable");
        }
    }
    Ok(json!({"workspace":ws.root,"origin":format!("http://{}",service.app.host),"opened":true}))
}
