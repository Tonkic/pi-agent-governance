//! PI host ABI. The calling session is authoritative, never the process cwd or a tool argument.
use super::*;
use sha2::{Digest, Sha256};
use wasm_bindgen_futures::future_to_promise;
#[wasm_bindgen(module = "node:child_process")]
extern "C" {
    #[wasm_bindgen(catch,js_name=execFile)]
    fn exec_file(
        file: &str,
        args: &JsValue,
        options: &JsValue,
        cb: &JsValue,
    ) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(catch)]
    fn spawn(file: &str, args: &JsValue, options: &JsValue) -> Result<JsValue, JsValue>;
}
#[wasm_bindgen(module = "node:events")]
extern "C" {
    #[wasm_bindgen(js_name=once)]
    fn once_event(emitter: &J, event: &str) -> Promise;
}
#[wasm_bindgen(module = "node:readline")]
extern "C" {
    #[wasm_bindgen(js_name=createInterface)]
    fn lines(input: &J) -> J;
}
#[wasm_bindgen(module = "node:timers/promises")]
extern "C" {
    #[wasm_bindgen(js_name=setTimeout)]
    fn timer(ms: u32, val: &J, options: &J) -> Promise;
}
struct Service {
    child: J,
    root: String,
    url: String,
}
impl Drop for Service {
    fn drop(&mut self) {
        let _ = call(&self.child, "kill", &[]);
    }
}
thread_local! {
 static PI:RefCell<J>=const {RefCell::new(J::UNDEFINED)};
 static EXE:RefCell<String>=RefCell::default();
 static CHANGE:RefCell<J>=const{RefCell::new(J::UNDEFINED)};
 static EPOCH:Cell<u64>=const{Cell::new(0)};
 static OWNER:RefCell<Option<Service>>=const{RefCell::new(None)};
 static OPENING:Cell<bool>=const{Cell::new(false)};
}
fn host(name: &str) -> J {
    PI.with(|p| get(&p.borrow(), name))
}
fn exe() -> String {
    EXE.with(|p| p.borrow().clone())
}
fn invalidate() {
    EPOCH.with(|e| e.set(e.get() + 1));
    OWNER.with(|p| p.borrow_mut().take());
}
fn live(epoch: u64, ctx: Option<&J>) -> R<()> {
    if epoch != EPOCH.with(Cell::get)
        || PI.with(|p| p.borrow().is_undefined())
        || ctx.is_some_and(|c| get(&get(c, "signal"), "aborted").is_truthy())
    {
        return Err(error());
    }
    Ok(())
}
async fn bounded(p: Promise) -> R<J> {
    let all = Array::new();
    all.push(&p);
    let timeout = js_sys::Object::new();
    all.push(&timer(10000, &timeout, &js(json!({"ref":false}))));
    let out = JsFuture::from(Promise::race(&all)).await?;
    if out == J::from(timeout) {
        Err(error())
    } else {
        Ok(out)
    }
}
async fn request(api: &str, method: &str, args: &[J]) -> R<J> {
    bounded(Promise::resolve(&call(&host(api), method, args)?)).await
}
fn disk(root: &str) -> bool {
    let b = root.as_bytes();
    b.len() >= 3
        && b[0].is_ascii_alphabetic()
        && b[1] == b':'
        && matches!(b[2], b'/' | b'\\')
        && !root.contains('\0')
        && !root.split(['/', '\\']).any(|s| matches!(s, "." | ".."))
}
async fn workspace(ctx: Option<&J>, epoch: u64) -> R<String> {
    live(epoch, ctx)?;
    let root = if let Some(c) = ctx {
        let id = get(c, "sessionId")
            .as_string()
            .filter(|s| !s.is_empty() && s.len() <= 200 && !s.chars().any(char::is_control))
            .ok_or_else(error)?;
        let ops = request("desktop", "listOperations", &[]).await?;
        if !Array::is_array(&ops)
            || !Array::from(&ops)
                .iter()
                .any(|op| get(&op, "id") == "session/get")
        {
            return Err(error());
        }
        let r=request("desktop","invoke",&[js(json!({"operation":"session/get","args":[{"id":id,"messageLimit":1,"contentLimit":1}]}))]).await?;
        if get(&r, "ok").as_bool() == Some(false)
            || get(&r, "success").as_bool() == Some(false)
            || get(&r, "isError").is_truthy()
        {
            return Err(error());
        }
        let result = get(&r, "result");
        let session = get(if result.is_undefined() { &r } else { &result }, "session");
        let source = get(&session, "source");
        if get(&session, "id").as_string().as_ref() != Some(&id)
            || get(&session, "mode") != "agent"
            || (!source.is_undefined() && source != "desktop")
            || [
                "remoteWorkspace",
                "remoteHostKey",
                "worktree",
                "scheduledRun",
                "readOnlyReason",
            ]
            .iter()
            .any(|k| get(&session, k).is_truthy())
        {
            return Err(error());
        }
        get(&session, "projectPath")
    } else {
        get(&request("workspace", "get", &[]).await?, "path")
    };
    live(epoch, ctx)?;
    root.as_string().filter(|s| disk(s)).ok_or_else(error)
}
async fn command(root: &str, args: Value) -> R<Value> {
    let content = args.to_string();
    if content.len() > 65536 {
        return Err(error());
    }
    let promise = Promise::new(&mut |resolve, reject| {
        let fail = reject.clone();
        let cb = Closure::once_into_js(move |err: J, out: J| {
            if err.is_null() || err.is_undefined() {
                let _ = resolve.call1(&J::NULL, &out);
            } else {
                let _ = fail.call1(&J::NULL, &error());
            }
        });
        let result = exec_file(
            &exe(),
            &js(json!(["--workspace", root, "--command"])),
            &js(json!({"encoding":"utf8","windowsHide":true,"maxBuffer":4194304,"shell":false})),
            &cb,
        )
        .and_then(|child| call(&get(&child, "stdin"), "end", &[J::from_str(&content)]));
        if result.is_err() {
            let _ = reject.call1(&J::NULL, &error());
        }
    });
    let raw = JsFuture::from(promise)
        .await?
        .as_string()
        .ok_or_else(error)?;
    serde_json::from_str(&raw).map_err(|_| error())
}
fn valid_url(url: &str) -> bool {
    url.strip_prefix("http://127.0.0.1:")
        .and_then(|s| s.split_once("/panel/#"))
        .is_some_and(|(port, token)| {
            port.bytes().all(|b| b.is_ascii_digit())
                && port.parse::<u16>().is_ok_and(|p| p > 0)
                && token.len() == 64
                && token.bytes().all(|b| b.is_ascii_hexdigit())
        })
}
fn existing(root: &str) -> Option<String> {
    OWNER.with(|o| {
        o.borrow()
            .as_ref()
            .filter(|s| {
                s.root == root
                    && get(&s.child, "exitCode").is_null()
                    && get(&s.child, "signalCode").is_null()
                    && !get(&s.child, "killed").is_truthy()
            })
            .map(|s| s.url.clone())
    })
}
async fn open(root: &str, epoch: u64, ctx: Option<&J>) -> R<Value> {
    if OPENING.with(|v| v.replace(true)) {
        return Err(error());
    }
    struct Busy;
    impl Drop for Busy {
        fn drop(&mut self) {
            OPENING.with(|v| v.set(false));
        }
    }
    let _guard = Busy;
    let mut pending = None;
    let url = if let Some(url) = existing(root) {
        url
    } else {
        let child = spawn(
            &exe(),
            &js(json!(["--workspace", root, "--pi-serve"])),
            &js(json!({"windowsHide":true,"shell":false,"stdio":["pipe","pipe","ignore"]})),
        )?;
        let mut service = Service {
            child,
            root: root.to_owned(),
            url: String::new(),
        };
        let reader = lines(&get(&service.child, "stdout"));
        let events = Array::new();
        events.push(&once_event(&reader, "line"));
        events.push(&once_event(&service.child, "exit"));
        let msg = bounded(Promise::race(&events)).await?;
        let _ = call(&reader, "close", &[]);
        let url = get(&msg, "0")
            .as_string()
            .filter(|v| valid_url(v))
            .ok_or_else(error)?;
        service.url = url.clone();
        pending = Some(service);
        url
    };
    if workspace(ctx, epoch).await? != root {
        return Err(error());
    }
    if let Some(service) = pending {
        OWNER.with(|o| *o.borrow_mut() = Some(service));
    }
    let sent = request("shell", "openExternal", &[J::from_str(&url)]).await;
    if sent.is_err() || live(epoch, ctx).is_err() {
        if existing(root).as_deref() == Some(url.as_str()) {
            invalidate();
        }
        return Err(error());
    }
    Ok(json!({"workspace":root,"opened":true,"origin":url.split("/panel/").next()}))
}
async fn ui(root: &str, a: &Value, epoch: u64, ctx: Option<&J>) -> R<Value> {
    if !a.as_object().is_some_and(|o| {
        o.keys()
            .all(|k| matches!(k.as_str(), "action" | "confirmed"))
    }) || a.get("confirmed").is_some_and(|v| !v.is_boolean())
    {
        return Err(error());
    }
    let url = existing(root);
    match a["action"].as_str() {
        Some("status") => Ok(
            json!({"workspace":root,"open":url.is_some(),"origin":url.as_deref().and_then(|s|s.split("/panel/").next())}),
        ),
        Some("close") if a["confirmed"] == true => {
            if url.is_some() || OPENING.with(Cell::get) {
                invalidate();
            }
            Ok(json!({"closed":url.is_some()}))
        }
        Some("open") if a["confirmed"] == true => open(root, epoch, ctx).await,
        _ => Err(error()),
    }
}
fn answer(out: R<Value>) -> J {
    js(match out {
        Ok(v) => json!({"ok":true,"result":v}),
        Err(_) => {
            json!({"ok":false,"error":"Request rejected. Check project, revision, host permissions and command arguments. Do not repeat uncertain writes."})
        }
    })
}
async fn tool(is_ui: bool, args: J, ctx: J) -> R<Value> {
    let epoch = EPOCH.with(Cell::get);
    let a = value(&args)?;
    let root = workspace(Some(&ctx), epoch).await?;
    if is_ui {
        ui(&root, &a, epoch, Some(&ctx)).await
    } else {
        command(&root, a).await
    }
}
async fn panel(channel: String, input: J) -> R<Value> {
    let epoch = EPOCH.with(Cell::get);
    let a = value(&input)?;
    let obj = a.as_object().ok_or_else(error)?;
    if channel != "governance.entry"
        || !((a["action"] == "status" && obj.len() == 1)
            || (a["action"] == "open"
                && obj.len() == 3
                && a["confirmed"] == true
                && a["revision"].is_string()))
    {
        return Err(error());
    }
    let root = workspace(None, epoch).await?;
    let revision = format!(
        "{:x}",
        Sha256::digest(json!([root, epoch]).to_string().as_bytes())
    );
    if a["action"] == "open" {
        if a["revision"] != revision {
            return Err(error());
        }
        open(&root, epoch, None).await?;
    }
    if workspace(None, epoch).await? != root {
        return Err(error());
    }
    Ok(json!({"workspace":root,"revision":revision,"open":existing(&root).is_some()}))
}
#[wasm_bindgen(js_name=onPanelInvoke)]
pub async fn entry(channel: String, input: J) -> J {
    answer(panel(channel, input).await)
}
async fn register() -> R<()> {
    let manifest: Value = serde_json::from_str(include_str!("../../../../plugin/manifest.json"))
        .map_err(|_| error())?;
    let callback = Closure::<dyn FnMut()>::new(invalidate).into_js_value();
    CHANGE.with(|c| *c.borrow_mut() = callback.clone());
    request("events", "on", &["workspace:changed".into(), callback]).await?;
    for spec in manifest["contributes"]["agentTools"]
        .as_array()
        .ok_or_else(error)?
    {
        let is_ui = spec["name"] == "governance_ui";
        let config = js(spec.clone());
        let callback = Closure::<dyn FnMut(J, J) -> Promise>::new(move |args: J, ctx: J| {
            future_to_promise(async move { Ok(answer(tool(is_ui, args, ctx).await)) })
        });
        Reflect::set(&config, &"execute".into(), &callback.into_js_value())?;
        request("agent", "registerTool", &[config]).await?;
    }
    let cfg = js(manifest["contributes"]["commands"][0].clone());
    let run = Closure::<dyn FnMut() -> Promise>::new(|| {
        future_to_promise(async move {
            let epoch = EPOCH.with(Cell::get);
            let root = workspace(None, epoch).await.map_err(|_| error())?;
            open(&root, epoch, None).await.map(js).map_err(|_| error())
        })
    });
    Reflect::set(&cfg, &"run".into(), &run.into_js_value())?;
    request("commands", "register", &[cfg]).await?;
    Ok(())
}
#[wasm_bindgen(js_name=onLoad)]
pub async fn load(pi: J, exe: String) -> R<()> {
    if !PI.with(|p| p.borrow().is_undefined()) {
        return Ok(());
    }
    if !disk(&exe) || !exe.ends_with("\\governance.exe") {
        return Err(error());
    }
    PI.with(|p| *p.borrow_mut() = pi);
    EXE.with(|v| *v.borrow_mut() = exe);
    invalidate();
    if register().await.is_err() {
        unload().await;
        return Err(error());
    }
    Ok(())
}
#[wasm_bindgen(js_name=onUnload)]
pub async fn unload() {
    invalidate();
    let pi = PI.with(|p| p.replace(J::UNDEFINED));
    let change = CHANGE.with(|p| p.replace(J::UNDEFINED));
    for (api, method, args) in [
        ("events", "off", vec!["workspace:changed".into(), change]),
        ("agent", "unregisterTool", vec!["governance".into()]),
        ("agent", "unregisterTool", vec!["governance_ui".into()]),
        ("commands", "unregister", vec!["governance.open".into()]),
    ] {
        if let Ok(v) = call(&get(&pi, api), method, &args) {
            let _ = bounded(Promise::resolve(&v)).await;
        }
    }
}
