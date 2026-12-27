use crate::{fields, json, query, random, Result, Value, Workspace};
use axum::{
    body::{to_bytes, Body},
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    Router,
};
use std::{io::Write, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::Semaphore, time::timeout};

struct App {
    ws: Workspace,
    host: String,
    token: String,
    slots: Semaphore,
    index: String,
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
        json!({"managed":false})
    } else {
        query(&app.ws, name, payload)
            .await
            .map_err(|_| Code::CONFLICT)?
    };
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
pub async fn serve(ws: Workspace) -> Result<()> {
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
    });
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
