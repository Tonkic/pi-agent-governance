#![forbid(unsafe_code)]
mod views;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use views::s;
use wasm_bindgen::{prelude::*, JsCast};
use wasm_bindgen_futures::{spawn_local, JsFuture};
use web_sys::{
    Element, Event, HtmlDialogElement, HtmlInputElement, KeyboardEvent, Request, RequestInit,
    Response,
};
type Result<T> = std::result::Result<T, JsValue>;
thread_local! {
 static TOKEN:RefCell<String>=RefCell::default();
 static PAGE:RefCell<String>=RefCell::default();
 static REV:RefCell<String>=RefCell::default();
 static GENERATION:Cell<u64>=const {Cell::new(0)};
 static DETAIL:Cell<u64>=const {Cell::new(0)};
 static ZOOM:Cell<i32>=const {Cell::new(100)};
 static FONT:Cell<i32>=const {Cell::new(17)};
 static DRAG:Cell<Option<(i32,i32,i32,i32)>>=const {Cell::new(None)};
}
fn win() -> web_sys::Window {
    web_sys::window().unwrap()
}
fn doc() -> web_sys::Document {
    win().document().unwrap()
}
fn el(id: &str) -> Element {
    doc().get_element_by_id(id).unwrap()
}
fn dialog() -> HtmlDialogElement {
    el("detail").unchecked_into()
}
fn listener(
    target: &web_sys::EventTarget,
    event: &str,
    f: impl FnMut(Event) + 'static,
) -> Result<()> {
    let cb = Closure::wrap(Box::new(f) as Box<dyn FnMut(Event)>);
    target.add_event_listener_with_callback(event, cb.as_ref().unchecked_ref())?;
    cb.forget();
    Ok(())
}
async fn api(channel: &str, payload: Value) -> Result<Value> {
    let opts = RequestInit::new();
    if channel == "lease" && payload["event"] == "leave" {
        js_sys::Reflect::set(&opts, &"keepalive".into(), &JsValue::TRUE)?;
    }
    opts.set_method("POST");
    opts.set_body(&JsValue::from_str(
        &json!({"channel":format!("governance.{channel}"),"payload":payload}).to_string(),
    ));
    let req = Request::new_with_str_and_init("/api/invoke", &opts)?;
    req.headers().set("content-type", "application/json")?;
    TOKEN.with(|t| req.headers().set("x-governance-token", &t.borrow()))?;
    let res: Response = JsFuture::from(win().fetch_with_request(&req))
        .await?
        .dyn_into()?;
    if !res.ok() {
        return Err(JsValue::NULL);
    }
    let raw = JsFuture::from(res.text()?)
        .await?
        .as_string()
        .ok_or(JsValue::NULL)?;
    let mut data: Value = serde_json::from_str(&raw).map_err(|_| JsValue::NULL)?;
    if data["ok"] != true {
        return Err(JsValue::NULL);
    }
    Ok(data["result"].take())
}
async fn lease(id: &str, event: &str) -> Result<Value> {
    api("lease", json!({"id":id,"event":event})).await
}
fn renew(id: String, event: &'static str) {
    spawn_local(async move {
        if lease(&id, event).await.is_err() && event == "heartbeat" {
            let _ = lease(&id, "join").await;
        }
    });
}
fn revision() -> String {
    REV.with(|s| s.borrow().clone())
}
fn page() -> String {
    PAGE.with(|s| s.borrow().clone())
}
fn tick(c: &Cell<u64>) -> u64 {
    c.set(c.get() + 1);
    c.get()
}
fn close() {
    DETAIL.with(tick);
    dialog().close();
}
fn show(html: &str) {
    el("contents").set_inner_html(html);
    let _ = el("progress").set_attribute("value", "0");
    if !html.contains("<article>") {
        let _ = el("detail").class_list().remove_1("focus");
    }
    font(0);
    el("contents").set_scroll_top(0);
    if !dialog().open() {
        let _ = dialog().show_modal();
    }
}
fn filter() {
    let q = el("search")
        .unchecked_into::<HtmlInputElement>()
        .value()
        .trim()
        .to_lowercase();
    let all = doc().query_selector_all("[data-filter]").unwrap();
    let mut count = 0;
    for i in 0..all.length() {
        let e: Element = all.item(i).unwrap().unchecked_into();
        let found = e
            .get_attribute("data-filter")
            .unwrap_or_default()
            .to_lowercase()
            .contains(&q);
        if found {
            count += 1;
            let _ = e.remove_attribute("hidden");
        } else {
            let _ = e.set_attribute("hidden", "");
        }
    }
    let _ = el("main")
        .class_list()
        .toggle_with_force("searching", !q.is_empty());
    el("matches").set_text_content(Some(&if q.is_empty() {
        String::new()
    } else {
        format!("{count} 条匹配")
    }));
}
fn zoom(delta: i32) {
    if let Some(e) = doc().get_element_by_id("canvas") {
        ZOOM.with(|n| {
            n.set(if delta == 0 {
                100
            } else {
                (n.get() + delta).clamp(35, 240)
            });
            let _ = e.set_attribute("style", &format!("zoom:{}%", n.get()));
            el("scale").set_text_content(Some(&format!("{}%", n.get())));
        });
    }
}
async fn load(view: &str, offset: usize, gen: u64) -> Result<String> {
    match view {
        "board" => Ok(views::board(&api("project", json!({})).await?)),
        "workflow" => Ok(views::workflow(&api("snapshot", json!({})).await?["state"])),
        "source" | "check" => Ok(views::source(
            &api("project", json!({"checkSources":view=="check"})).await?,
        )),
        "design" => Ok(views::design(
            &api("design", json!({"action":"snapshot"})).await?,
        )),
        "git" => {
            let mut args = json!({"action":"list","offset":offset,"limit":100});
            if offset > 0 {
                args["revision"] = json!(revision());
            }
            let v = api("gitHistory", args).await?;
            if GENERATION.with(Cell::get) == gen {
                REV.with(|r| *r.borrow_mut() = s(&v["revision"]).into());
            }
            Ok(views::git(&v))
        }
        "docs" => Ok(views::documents(
            &api("documents", json!({"action":"list"})).await?,
        )),
        _ => Err(JsValue::NULL),
    }
}
fn navigate(view: &str, offset: usize) {
    close();
    let gen = GENERATION.with(tick);
    PAGE.with(|p| *p.borrow_mut() = view.into());
    let section = match view {
        "check" | "design" | "workflow" => "source",
        v => v,
    };
    for (k, title) in [
        ("board", "工作看板"),
        ("source", "项目架构"),
        ("git", "Git 历史"),
        ("docs", "项目文档"),
    ] {
        let _ = el(k).set_attribute("aria-current", if k == section { "page" } else { "false" });
        if k == section {
            el("title").set_text_content(Some(title));
        }
    }
    el("search")
        .unchecked_into::<HtmlInputElement>()
        .set_value("");
    el("matches").set_text_content(None);
    el("main").set_inner_html("<p role='status'>正在读取本地项目…</p>");
    win().scroll_to_with_x_and_y(0., 0.);
    let view = view.to_string();
    spawn_local(async move {
        let result = load(&view, offset, gen).await;
        if GENERATION.with(Cell::get) != gen {
            return;
        }
        el("main").set_inner_html(&result.unwrap_or_else(|_| {
            "<p role='alert'>无法读取。请检查项目、连接或修订，刷新后重试。</p>".into()
        }));
        zoom(0);
        filter();
    });
}
fn font(delta: i32) {
    FONT.with(|n| {
        n.set((n.get() + delta).clamp(16, 20));
        let _ = el("contents").set_attribute("style", &format!("--font:{}px", n.get()));
    });
}
fn elements(selector: &str) -> Vec<Element> {
    let Ok(nodes) = doc().query_selector_all(selector) else {
        return Vec::new();
    };
    (0..nodes.length())
        .filter_map(|i| nodes.item(i))
        .map(|e| e.unchecked_into())
        .collect()
}
fn anchor(id: &str) {
    if id.is_empty() {
        el("contents").set_scroll_top(0);
        return;
    }
    if let Some(h) = elements("#contents [data-anchor]")
        .iter()
        .find(|b| b.get_attribute("data-anchor").as_deref() == Some(id))
        .and_then(|b| b.get_attribute("data-id"))
        .and_then(|i| doc().get_element_by_id(&i))
    {
        h.scroll_into_view();
    }
}
fn local(id: &str) {
    let Some(v) = doc().get_element_by_id(id) else {
        return;
    };
    let mut html = v.inner_html();
    if id.starts_with("item-") {
        let ids: Vec<_> = elements("#main .card:not([hidden])")
            .iter()
            .filter(|b| b.unchecked_ref::<web_sys::HtmlElement>().offset_width() > 0)
            .filter_map(|b| b.get_attribute("data-id"))
            .collect();
        if let Some(i) = ids.iter().position(|k| k == id) {
            for (j, label) in [(i.wrapping_sub(1), "上一项"), (i + 1, "下一项")] {
                if let Some(k) = ids.get(j) {
                    html += &format!("<button data-do='local' data-id='{k}'>{label}</button>");
                }
            }
        }
    }
    show(&html);
}
fn inspect(kind: String, id: String, path: String) {
    let key = DETAIL.with(tick);
    show("<p>读取中…</p>");
    spawn_local(async move {
        let result = match kind.as_str() {
            "doc" => api("documents", json!({"action":"read","path":path}))
                .await
                .map(|v| {
                    views::reader(
                        &v,
                        &elements("#main .doc")
                            .iter()
                            .filter_map(|b| b.get_attribute("data-path"))
                            .collect(),
                    )
                }),
            "commit" => api(
                "gitHistory",
                json!({"action":"detail","sha":id,"revision":revision()}),
            )
            .await
            .map(|v| views::commit(&v["commit"])),
            "diff" => api(
                "gitHistory",
                json!({"action":"diff","sha":id,"path":path,"revision":revision()}),
            )
            .await
            .map(|v| views::patch(&v)),
            _ => Err(JsValue::NULL),
        };
        if DETAIL.with(Cell::get) == key && dialog().open() {
            show(
                &result
                    .unwrap_or_else(|_| "<p role='alert'>读取被拒绝，刷新页面后重试。</p>".into()),
            );
            if kind == "doc" {
                anchor(&id);
            }
        }
    });
}
fn click(e: Event) {
    let Some(t) = e.target().and_then(|v| v.dyn_into::<Element>().ok()) else {
        return;
    };
    let Ok(Some(b)) = t.closest("[data-do]") else {
        return;
    };
    let attr = |key: &str| b.get_attribute(key).unwrap_or_default();
    let id = attr("data-id");
    let action = attr("data-do");
    match action.as_str(){
 "board"|"source"|"design"|"workflow"|"check"|"docs"|"git"=>navigate(&action,id.parse().unwrap_or(0)),
 "refresh"=>navigate(&page(),0),"close"=>close(),
 "zoom"=>zoom(id.parse().unwrap_or(0)),
 "theme"=>{let body=el("app");let next=if body.get_attribute("data-theme").as_deref()==Some("dark"){"light"}else{"dark"};let _=body.set_attribute("data-theme",next);if let Ok(Some(st))=win().local_storage(){let _=st.set_item("theme",next);}},
 "help"=>show("<h2>键盘与导航</h2><p>1–4 切换视图 · / 搜索 · R 刷新 · Esc 关闭 · ? 帮助</p><p>架构图可拖动、缩放并点选模块。所有项目操作都留在原会话进行。</p>"),
 "all"=>{let _=el("main").class_list().toggle("all");b.set_text_content(Some(if el("main").class_list().contains("all"){"收起"}else{"查看全部"}));},
 "local"=>local(&id),
 "font"=>font(id.parse().unwrap_or(0)),
 "focus"=>{let _=el("detail").class_list().toggle("focus");},
 "anchor"=>anchor(&id),
 "copy"=>{let _=win().navigator().clipboard().write_text(&id);},
 "doc"|"commit"|"diff"=>inspect(action,id,attr("data-path")),
 "jump"=>{if let Some(h)=doc().get_element_by_id(&id){h.scroll_into_view();}},
 _=>()
 }
}
fn key(e: Event) {
    let Ok(k) = e.dyn_into::<KeyboardEvent>() else {
        return;
    };
    if k.alt_key() || k.meta_key() || k.ctrl_key() || dialog().open() {
        return;
    }
    if k.target()
        .is_some_and(|n| n.is_instance_of::<HtmlInputElement>())
    {
        if k.key() == "Escape" {
            let input = el("search").unchecked_into::<HtmlInputElement>();
            input.set_value("");
            let _ = input.blur();
            filter();
        }
        return;
    }
    match k.key().as_str() {
        "/" => {
            k.prevent_default();
            let _ = el("search").unchecked_into::<HtmlInputElement>().focus();
        }
        "?" => el("help").unchecked_into::<web_sys::HtmlElement>().click(),
        "1" => navigate("board", 0),
        "2" => navigate("source", 0),
        "3" => navigate("git", 0),
        "4" => navigate("docs", 0),
        "r" | "R" => navigate(&page(), 0),
        _ => (),
    }
}
fn pointer(e: Event) {
    let Some(area) = doc().get_element_by_id("viewport") else {
        return;
    };
    let Ok(p) = e.dyn_into::<web_sys::PointerEvent>() else {
        return;
    };
    DRAG.with(|d| match p.type_().as_str() {
        "pointerdown" => {
            if p.button() == 0
                && p.target()
                    .and_then(|t| t.dyn_into::<Element>().ok())
                    .is_some_and(|t| {
                        t.closest("#viewport").ok().flatten().is_some()
                            && t.closest("button").ok().flatten().is_none()
                    })
            {
                let _ = area.set_pointer_capture(p.pointer_id());
                d.set(Some((
                    p.client_x(),
                    p.client_y(),
                    area.scroll_left(),
                    area.scroll_top(),
                )));
            }
        }
        "pointermove" => {
            if let Some((x, y, a, b)) = d.get() {
                area.set_scroll_left(a + x - p.client_x());
                area.set_scroll_top(b + y - p.client_y());
            }
        }
        _ => d.set(None),
    });
}
#[wasm_bindgen(start)]
pub fn start() -> Result<()> {
    let w = win();
    let fragment = w.location().hash()?;
    let st = w.session_storage().ok().flatten();
    let token = if let Some(v) = fragment.strip_prefix('#') {
        w.history()?
            .replace_state_with_url(&JsValue::NULL, "", Some("/panel/"))?;
        v.to_string()
    } else {
        st.as_ref()
            .and_then(|s| s.get_item("access").ok().flatten())
            .unwrap_or_default()
    };
    if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
        el("main").set_text_content(Some("请从宿主重新打开私有链接。"));
        return Ok(());
    }
    if let Some(st) = st {
        let _ = st.set_item("access", &token);
    }
    TOKEN.with(|t| *t.borrow_mut() = token);
    if let Ok(Some(st)) = w.local_storage() {
        if st.get_item("theme")?.as_deref() == Some("dark") {
            el("app").set_attribute("data-theme", "dark")?;
        }
    }
    listener(&doc(), "click", click)?;
    listener(&doc(), "keydown", key)?;
    listener(&el("search"), "input", |_| filter())?;
    for name in ["pointerdown", "pointermove", "pointerup", "pointercancel"] {
        listener(&doc(), name, pointer)?;
    }
    listener(&el("contents"), "scroll", |_| {
        let box_ = el("contents");
        let n = 100 * box_.scroll_top() / (box_.scroll_height() - box_.client_height()).max(1);
        let _ = el("progress").set_attribute("value", &n.to_string());
    })?;
    let mut data = [0u8; 16];
    w.crypto()?.get_random_values_with_u8_array(&mut data)?;
    let id: String = data.iter().map(|b| format!("{b:02x}")).collect();
    spawn_local(async move {
        if let Ok(l) = lease(&id, "join").await {
            if l["managed"] == true {
                let a = id.clone();
                let _ = listener(&win(), "pagehide", move |_| renew(a.clone(), "leave"));
                let b = id.clone();
                let _ = listener(&win(), "pageshow", move |_| renew(b.clone(), "join"));
                let cb = Closure::<dyn FnMut()>::new(move || renew(id.clone(), "heartbeat"));
                let _ = win().set_interval_with_callback_and_timeout_and_arguments_0(
                    cb.as_ref().unchecked_ref(),
                    15000,
                );
                cb.forget();
            }
        }
        if let Ok(v) = api("snapshot", json!({})).await {
            let path = s(&v["workspace"]);
            el("project").set_text_content(path.rsplit(['\\', '/']).next());
            let _ = el("project").set_attribute("title", path);
        }
    });
    navigate("board", 0);
    Ok(())
}
