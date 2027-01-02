use super::*;
use wasm_bindgen_futures::spawn_local;
thread_local! {static REV:RefCell<Option<String>>=RefCell::default();static GEN:Cell<u64>=const{Cell::new(0)};}
fn window() -> web_sys::Window {
    web_sys::window().unwrap()
}
fn el(id: &str) -> web_sys::Element {
    window().document().unwrap().get_element_by_id(id).unwrap()
}
fn text(id: &str, zh: &str, en: &str) {
    let chinese = window()
        .navigator()
        .language()
        .unwrap_or_default()
        .starts_with("zh");
    el(id).set_text_content(Some(if chinese { zh } else { en }));
}
fn bridge() -> J {
    get(&window(), "pluginBridge")
}
fn reset() {
    GEN.with(|g| g.set(g.get() + 1));
    REV.with(|r| r.borrow_mut().take());
    let _ = el("open").set_attribute("disabled", "");
    let _ = el("refresh").remove_attribute("disabled");
    el("project").set_text_content(Some("—"));
    let _ = el("project").remove_attribute("title");
    text("status", "请刷新项目状态", "Refresh the project status.");
}
fn update(open: bool) {
    let mut args = json!({"action":"status"});
    if open {
        let Some(rev) = REV.with(|r| r.borrow().clone()) else {
            return;
        };
        args = json!({"action":"open","confirmed":true,"revision":rev});
    }
    reset();
    let gen = GEN.with(Cell::get);
    let _ = el("refresh").set_attribute("disabled", "");
    text("status", "正在核实当前项目…", "Checking project…");
    spawn_local(async move {
        let result = invoke(&bridge(), "invoke", &["governance.entry".into(), js(args)])
            .await
            .and_then(|v| value(&v));
        if GEN.with(Cell::get) != gen {
            return;
        }
        if let Ok(v) = result {
            let r = &v["result"];
            if v["ok"] == true
                && r["workspace"].is_string()
                && r["revision"]
                    .as_str()
                    .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
                && r["open"].is_boolean()
            {
                REV.with(|x| *x.borrow_mut() = r["revision"].as_str().map(str::to_owned));
                let workspace = r["workspace"].as_str().unwrap_or_default();
                let name = workspace.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or_default();
                let normalized = name.to_ascii_lowercase().replace(['_', '.', ' '], "-");
                let label = match normalized.as_str() {
                    "pi-agent-governance" | "agent-governance" | "pi-agent-forge" | "agent-forge" => "Agent Forge",
                    _ => workspace,
                };
                el("project").set_text_content(Some(label));
                let _ = el("project").set_attribute("title", workspace);
                if r["open"] == true {
                    text("status", "工作台服务已连接", "Workbench connected");
                } else {
                    text("status", "工作台尚未打开", "Workbench not open");
                }
                for name in ["open", "refresh"] {
                    let _ = el(name).remove_attribute("disabled");
                }
                return;
            }
        }
        reset();
        text(
            "status",
            "请核对当前项目或宿主权限后刷新。",
            "Check the current project and host permissions.",
        );
    });
}
#[wasm_bindgen(start)]
pub fn start() -> R<()> {
    for (id, zh, en) in [
        ("title", "智能体工坊", "Project workbench"),
        (
            "description",
            "在浏览器查看项目，开发仍在原会话中进行。",
            "Use the browser for reading and the host for development.",
        ),
        ("project-label", "当前项目", "Current project"),
        ("open", "打开浏览器工作台", "Open browser workbench"),
        ("refresh", "刷新状态", "Refresh status"),
        (
            "hint",
            "仅点击打开时启动浏览器。",
            "Only Open will launch the browser.",
        ),
    ] {
        text(id, zh, en);
    }
    for name in ["refresh", "open"] {
        let cb = Closure::<dyn FnMut()>::new(move || update(name == "open"));
        el(name).add_event_listener_with_callback("click", cb.as_ref().unchecked_ref())?;
        cb.forget();
    }
    for name in ["workspace:changed", "view:open"] {
        let cb = Closure::<dyn FnMut()>::new(reset);
        let _ = call(&bridge(), "on", &[name.into(), cb.into_js_value()]);
    }
    let cb = Closure::<dyn FnMut()>::new(reset);
    window().add_event_listener_with_callback("pagehide", cb.as_ref().unchecked_ref())?;
    cb.forget();
    update(false);
    Ok(())
}
