#![forbid(unsafe_code)]
use js_sys::{Array, Function, Promise, Reflect, JSON};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use wasm_bindgen::{prelude::*, JsCast};
use wasm_bindgen_futures::JsFuture;
#[cfg(not(feature = "panel"))]
mod host;
#[cfg(feature = "panel")]
mod panel;
type J = JsValue;
type R<T> = Result<T, J>;
fn error() -> J {
    J::from_str("Governance request rejected; check permissions and the current local project.")
}
fn get(v: &J, key: &str) -> J {
    Reflect::get(v, &key.into()).unwrap_or(J::UNDEFINED)
}
fn js(v: Value) -> J {
    JSON::parse(&v.to_string()).expect("serialized JSON")
}
fn value(v: &J) -> R<Value> {
    serde_json::from_str(&JSON::stringify(v)?.as_string().ok_or_else(error)?).map_err(|_| error())
}
fn call(obj: &J, name: &str, args: &[J]) -> R<J> {
    let method = get(obj, name).dyn_into::<Function>().map_err(|_| error())?;
    let list = Array::new();
    for arg in args {
        list.push(arg);
    }
    method.apply(obj, &list)
}
async fn invoke(obj: &J, name: &str, args: &[J]) -> R<J> {
    JsFuture::from(Promise::resolve(&call(obj, name, args)?)).await
}
