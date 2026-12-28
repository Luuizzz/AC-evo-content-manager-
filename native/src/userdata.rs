//! What the user adds to the library: marks on cars and tracks, saved views,
//! Drive presets, and the list of what was driven.
//!
//! ⚠ These routes may be reached from the LAN: everything that comes in is
//! checked and has a size limit, and a password is never written to disk.
//! ⚠ One lock for all of it: each change reads the file, edits, writes.

use std::path::Path;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::{logs, paths, safefs};

const MAX_HISTORY: usize = 2000;
const MAX_PRESETS: usize = 500;
const MAX_ITEMS: usize = 5000;
const MAX_VIEWS: usize = 100;
const MAX_TAGS: usize = 20;
const MAX_TAG: usize = 40;
const MAX_NAME: usize = 80;
const MAX_NOTES: usize = 4000;
const MAX_QUERY: usize = 500;
const MAX_KEY: usize = 300;
const MAX_PICK: usize = 16 << 10;
const MAX_FILE: usize = 16 << 20;

static LOCK: Mutex<()> = Mutex::new(());

type Res<T> = Result<T, String>;

/// One file of ours. `parse` also says whether it understood all of it.
trait Doc: Default {
    const FILE: &'static str;
    fn parse(b: &[u8]) -> (Self, bool);
    fn dump(&self) -> Vec<u8>;
}

/// ⚠ A file that does not parse is kept as .bad before anything is written
/// over it; what could still be read of it goes on.
fn load<D: Doc>(dir: &Path) -> Res<D> {
    let p = dir.join(D::FILE);
    let b = match std::fs::read(&p) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(D::default()),
        Err(e) => return Err(format!("cannot read {}: {e}", p.display())),
    };
    let (doc, whole) = D::parse(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b));
    if !whole {
        let mut bad = dir.join(format!("{}.bad", D::FILE));
        let mut n = 1;
        while bad.exists() {
            n += 1;
            bad = dir.join(format!("{}.bad-{n}", D::FILE));
        }
        safefs::copy_atomic(&p, &bad).and_then(|_| safefs::write_atomic(&p, &doc.dump()))
            .map_err(|e| format!("{} is damaged and could not be set aside: {e}", p.display()))?;
        logs::warn(format!("{} was damaged: kept as {}", D::FILE, bad.display()));
    }
    Ok(doc)
}

fn view<D: Doc>(dir: &Path) -> Res<D> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load(dir)
}

fn edit<D: Doc, R>(dir: &Path, f: impl FnOnce(&mut D) -> Res<R>) -> Res<R> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut doc: D = load(dir)?;
    let r = f(&mut doc)?;
    let b = doc.dump();
    if b.len() > MAX_FILE {
        return Err(format!("{} would get too big", D::FILE));
    }
    std::fs::create_dir_all(dir).and_then(|_| safefs::write_atomic(&dir.join(D::FILE), &b))
        .map_err(|e| format!("could not save {}: {e}", D::FILE))?;
    Ok(r)
}

fn answer(r: Res<Value>) -> Value {
    r.unwrap_or_else(|e| json!({"ok": false, "error": e}))
}

fn stamp(t: chrono::DateTime<chrono::Utc>) -> String {
    t.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn now() -> String {
    stamp(chrono::Utc::now())
}

fn a_time(v: Option<&Value>) -> Option<String> {
    let t = chrono::DateTime::parse_from_rfc3339(v?.as_str()?).ok()?;
    Some(stamp(t.with_timezone(&chrono::Utc)))
}

fn new_id() -> String {
    let mut b = [0u8; 8];
    let _ = getrandom::fill(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn an_id(v: Option<&Value>) -> Res<String> {
    v.and_then(|v| v.as_str())
        .filter(|s| (1..=40).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'))
        .map(String::from).ok_or_else(|| "that id is not valid".into())
}

/// A text of one line, trimmed.
fn line(v: Option<&Value>, what: &str, max: usize) -> Res<String> {
    let s = v.and_then(|v| v.as_str()).ok_or_else(|| format!("{what} must be text"))?.trim();
    if s.chars().count() > max {
        return Err(format!("{what} is too long ({max} characters at most)"));
    }
    if s.chars().any(char::is_control) {
        return Err(format!("{what} has characters that are not allowed"));
    }
    Ok(s.to_string())
}

fn a_name(v: Option<&Value>) -> Res<String> {
    let s = line(v, "the name", MAX_NAME)?;
    if s.is_empty() { Err("give it a name".into()) } else { Ok(s) }
}

fn no_secrets(v: &mut Value) {
    match v {
        Value::Object(m) => {
            m.retain(|k, _| {
                let k = k.to_lowercase();
                !(k.contains("password") || k.contains("passwd") || k.contains("token") || k == "pwd")
            });
            m.values_mut().for_each(no_secrets);
        }
        Value::Array(a) => a.iter_mut().for_each(no_secrets),
        _ => {}
    }
}

/// What POST /api/drive takes, without its password.
fn a_pick(v: Option<&Value>) -> Res<Value> {
    let mut v = v.filter(|v| v.is_object()).cloned().ok_or("the pick is missing")?;
    no_secrets(&mut v);
    let m = v.as_object().unwrap();
    if m.is_empty() {
        return Err("the pick is empty".into());
    }
    for k in crate::drive::defaults().keys() {
        // (`grid` alone is a list: the cars of an own grid)
        if m.get(k).is_some_and(|x| if k == "grid" { !x.is_array() && !x.is_null() } else { x.is_object() || x.is_array() }) {
            return Err(format!("the pick's {k} is not valid"));
        }
    }
    if v.to_string().len() > MAX_PICK {
        return Err("the pick is too big".into());
    }
    Ok(v)
}

#[derive(Default)]
struct Meta {
    items: Map<String, Value>,
    views: Vec<Value>,
}

impl Doc for Meta {
    const FILE: &'static str = "library_meta.json";

    fn parse(b: &[u8]) -> (Meta, bool) {
        let mut out = Meta::default();
        let Ok(Value::Object(m)) = serde_json::from_slice(b) else { return (out, false) };
        let mut whole = true;
        match m.get("items") {
            Some(Value::Object(items)) => for (k, v) in items {
                match a_key(k).and_then(|_| patched(None, v)) {
                    Ok(Some(i)) => { out.items.insert(k.clone(), i); }
                    Ok(None) => {}
                    Err(_) => whole = false,
                }
            },
            None => {}
            _ => whole = false,
        }
        match m.get("views") {
            Some(Value::Array(a)) => for v in a {
                match a_view(v) { Ok(v) => out.views.push(v), Err(_) => whole = false }
            },
            None => {}
            _ => whole = false,
        }
        (out, whole)
    }

    fn dump(&self) -> Vec<u8> {
        serde_json::to_vec_pretty(&json!({"items": self.items, "views": self.views})).unwrap_or_default()
    }
}

fn a_key(k: &str) -> Res<()> {
    let ok = k.len() <= MAX_KEY && !k.chars().any(char::is_control) && match k.split_once(':') {
        Some(("car", m)) => !m.trim().is_empty(),
        Some(("track", t)) => t.split_once('/').is_some_and(|(f, _)| !f.trim().is_empty()),
        _ => false,
    };
    if ok { Ok(()) } else { Err("the key must be car:<model> or track:<folder>/<layout>".into()) }
}

fn no_marks() -> Value {
    json!({"fav": false, "rating": 0, "tags": [], "notes": ""})
}

/// An item with a patch on it. None: nothing is left to remember.
fn patched(old: Option<&Value>, patch: &Value) -> Res<Option<Value>> {
    let patch = patch.as_object().ok_or("the patch is missing")?;
    let mut out = old.cloned().unwrap_or_else(no_marks);
    for (k, v) in patch {
        out[k.as_str()] = match k.as_str() {
            "fav" => json!(v.as_bool().ok_or("fav must be true or false")?),
            "rating" => json!(v.as_f64().filter(|r| r.fract() == 0.0 && (0.0..=5.0).contains(r)).ok_or("the rating goes from 0 to 5")? as i64),
            "tags" => {
                let mut tags: Vec<String> = Vec::new();
                for t in v.as_array().ok_or("tags must be a list")? {
                    let t = line(Some(t), "a tag", MAX_TAG)?;
                    if !t.is_empty() && !tags.iter().any(|x| x.to_lowercase() == t.to_lowercase()) {
                        tags.push(t);
                    }
                    if tags.len() > MAX_TAGS {
                        return Err(format!("{MAX_TAGS} tags at most"));
                    }
                }
                json!(tags)
            }
            "notes" => {
                let s = v.as_str().ok_or("notes must be text")?;
                if s.chars().count() > MAX_NOTES {
                    return Err(format!("the notes are too long ({MAX_NOTES} characters at most)"));
                }
                json!(s.trim())
            }
            _ => return Err(format!("unknown field: {}", k.chars().take(40).collect::<String>())),
        };
    }
    Ok(if out == no_marks() { None } else { Some(out) })
}

fn a_view(v: &Value) -> Res<Value> {
    let id = match v.get("id") {
        None | Some(Value::Null) => new_id(),
        Some(Value::String(s)) if s.is_empty() => new_id(),
        id => an_id(id)?,
    };
    let scope = v.get("scope").and_then(|s| s.as_str()).filter(|s| ["cars", "tracks"].contains(s)).ok_or("a view is for cars or for tracks")?;
    Ok(json!({"id": id, "name": a_name(v.get("name"))?, "scope": scope, "q": line(v.get("q"), "the filter", MAX_QUERY)?}))
}

pub fn meta() -> Value {
    answer(meta_at(&paths::data()))
}

fn meta_at(dir: &Path) -> Res<Value> {
    let m: Meta = view(dir)?;
    Ok(json!({"items": m.items, "views": m.views}))
}

pub fn set_meta(body: &Value) -> Value {
    answer(set_meta_at(&paths::data(), body))
}

fn set_meta_at(dir: &Path, body: &Value) -> Res<Value> {
    let key = body.get("key").and_then(|k| k.as_str()).unwrap_or("");
    a_key(key)?;
    let patch = body.get("patch").ok_or("the patch is missing")?;
    edit(dir, |m: &mut Meta| {
        let item = patched(m.items.get(key), patch)?;
        match &item {
            Some(i) => {
                if !m.items.contains_key(key) && m.items.len() >= MAX_ITEMS {
                    return Err("too many cars and tracks are marked".into());
                }
                m.items.insert(key.into(), i.clone());
            }
            None => { m.items.shift_remove(key); }
        }
        Ok(json!({"ok": true, "item": item.unwrap_or_else(no_marks)}))
    })
}

pub fn set_views(body: &Value) -> Value {
    answer(set_views_at(&paths::data(), body))
}

fn set_views_at(dir: &Path, body: &Value) -> Res<Value> {
    if let Some(op) = body.get("op") {
        return edit_views_at(dir, op.as_str().unwrap_or(""), body);
    }
    let list = body.get("views").and_then(|v| v.as_array()).ok_or("views must be a list")?;
    if list.len() > MAX_VIEWS {
        return Err(format!("{MAX_VIEWS} views at most"));
    }
    let views = list.iter().map(a_view).collect::<Res<Vec<_>>>()?;
    let ids: std::collections::HashSet<_> = views.iter().map(|v| v["id"].as_str()).collect();
    if ids.len() != views.len() {
        return Err("two views have the same id".into());
    }
    edit(dir, |m: &mut Meta| {
        m.views = views.clone();
        Ok(json!({"ok": true, "views": views}))
    })
}

/// One view changed, the others as they are: two pages open at once do not
/// undo each other's.
fn edit_views_at(dir: &Path, op: &str, body: &Value) -> Res<Value> {
    let given = |id: Option<&Value>| -> Res<Value> {
        let mut v = body.get("view").filter(|v| v.is_object()).cloned().ok_or("the view is missing")?;
        v["id"] = id.cloned().unwrap_or(Value::Null);
        a_view(&v)
    };
    edit(dir, |Meta { views, .. }: &mut Meta| {
        let find = |views: &[Value], id: &str| views.iter().position(|v| v["id"] == id);
        let known = |views: &[Value]| -> Res<usize> { find(views, &an_id(body.get("id"))?).ok_or_else(|| "no such view".into()) };
        let id = match op {
            "add" => {
                let v = given(None)?;
                views.push(v.clone());
                v["id"].clone()
            }
            "update" => {
                let i = known(views)?;
                let mut v = views[i].clone();
                for k in ["name", "q"] {
                    if let Some(x) = body.get(k) {
                        v[k] = x.clone();
                    }
                }
                views[i] = a_view(&v)?;
                views[i]["id"].clone()
            }
            "delete" => views.remove(known(views)?)["id"].take(),
            "restore" => {
                let id = json!(an_id(body.get("view").and_then(|v| v.get("id")))?);
                let v = given(Some(&id))?;
                if find(views, id.as_str().unwrap_or("")).is_none() {
                    let at = body.get("index").and_then(|i| i.as_u64()).map_or(views.len(), |i| views.len().min(i.min(MAX_VIEWS as u64) as usize));
                    views.insert(at, v);
                }
                id
            }
            _ => return Err("unknown operation".into()),
        };
        if views.len() > MAX_VIEWS {
            return Err(format!("{MAX_VIEWS} views at most"));
        }
        Ok(json!({"ok": true, "id": id, "views": views}))
    })
}

#[derive(Default)]
struct Presets(Vec<Value>);

impl Doc for Presets {
    const FILE: &'static str = "presets.json";

    fn parse(b: &[u8]) -> (Presets, bool) {
        let Ok(Value::Array(a)) = serde_json::from_slice(b) else { return (Presets::default(), false) };
        let good: Vec<Value> = a.iter().filter_map(|p| a_preset(p).ok()).collect();
        let whole = good.len() == a.len();
        (Presets(good), whole)
    }

    fn dump(&self) -> Vec<u8> {
        serde_json::to_vec_pretty(&self.0).unwrap_or_default()
    }
}

fn a_preset(v: &Value) -> Res<Value> {
    let created = a_time(v.get("created")).unwrap_or_else(now);
    Ok(json!({"id": an_id(v.get("id"))?, "name": a_name(v.get("name"))?, "created": created,
              "updated": a_time(v.get("updated")).unwrap_or_else(|| created.clone()), "pick": a_pick(v.get("pick"))?}))
}

pub fn presets() -> Value {
    answer(presets_at(&paths::data()))
}

fn presets_at(dir: &Path) -> Res<Value> {
    Ok(json!({"presets": view::<Presets>(dir)?.0}))
}

pub fn edit_presets(body: &Value) -> Value {
    answer(edit_presets_at(&paths::data(), body))
}

fn edit_presets_at(dir: &Path, body: &Value) -> Res<Value> {
    edit(dir, |Presets(list): &mut Presets| {
        let find = |list: &[Value]| -> Res<usize> {
            let id = an_id(body.get("id"))?;
            list.iter().position(|p| p["id"] == json!(id)).ok_or_else(|| "no such preset".into())
        };
        let fresh = |v: &Value| -> Res<Value> {
            let t = now();
            Ok(json!({"id": new_id(), "name": a_name(v.get("name"))?, "created": t, "updated": t, "pick": a_pick(v.get("pick"))?}))
        };
        match body.get("op").and_then(|o| o.as_str()).unwrap_or("") {
            "save" if body.get("id").is_some_and(|i| !i.is_null() && i != "") => {
                let i = find(list)?;
                list[i]["name"] = json!(a_name(body.get("name"))?);
                list[i]["pick"] = a_pick(body.get("pick"))?;
                list[i]["updated"] = json!(now());
            }
            "save" => list.push(fresh(body)?),
            "rename" => {
                let i = find(list)?;
                list[i]["name"] = json!(a_name(body.get("name"))?);
                list[i]["updated"] = json!(now());
            }
            "delete" => { list.remove(find(list)?); }
            "restore" => {
                let p = a_preset(body.get("preset").ok_or("the preset is missing")?)?;
                if !list.iter().any(|x| x["id"] == p["id"]) {
                    // back where it was: the list is in the order they were made
                    let at = list.iter().position(|x| x["created"].as_str() > p["created"].as_str()).unwrap_or(list.len());
                    list.insert(at, p);
                }
            }
            "import" => {
                let got = body.get("presets").and_then(|p| p.as_array()).filter(|a| !a.is_empty()).ok_or("there are no presets to import")?;
                if got.len() > MAX_PRESETS {
                    return Err(format!("{MAX_PRESETS} presets at most"));
                }
                // all of them or none
                for (i, p) in got.iter().enumerate() {
                    list.push(fresh(p).map_err(|e| format!("preset {}: {e}", i + 1))?);
                }
            }
            _ => return Err("unknown operation".into()),
        }
        if list.len() > MAX_PRESETS {
            return Err(format!("{MAX_PRESETS} presets at most"));
        }
        Ok(json!({"ok": true, "presets": list}))
    })
}

#[derive(Default)]
struct History(Vec<Value>);

impl Doc for History {
    const FILE: &'static str = "history.jsonl";

    fn parse(b: &[u8]) -> (History, bool) {
        let (mut out, mut whole) = (Vec::new(), true);
        for l in b.split(|c| *c == b'\n').filter(|l| !l.trim_ascii().is_empty()) {
            match serde_json::from_slice::<Value>(l).ok().and_then(|v| a_drive(&v)) {
                Some(v) => out.push(v),
                None => whole = false,
            }
        }
        (History(out), whole)
    }

    fn dump(&self) -> Vec<u8> {
        self.0.iter().flat_map(|v| format!("{v}\n").into_bytes()).collect()
    }
}

fn a_drive(v: &Value) -> Option<Value> {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").chars().take(200).collect::<String>();
    Some(json!({"at": a_time(v.get("at"))?, "car": s("car"), "preset": s("preset"), "track": s("track"), "layout": s("layout"), "mode": s("mode"),
                "ok": v.get("ok").and_then(|o| o.as_bool()), "pick": a_pick(v.get("pick")).unwrap_or(Value::Null)}))
}

/// A Drive begins: {car, preset, track, layout, mode, pick}. The time it is
/// known by, for history_end. ⚠ A failure is only logged: it must not be in
/// the way of driving.
pub fn history_begin(entry: &Value) -> Option<String> {
    history_begin_at(&paths::data(), entry).map_err(|e| logs::warn(format!("history: {e}"))).ok()
}

fn history_begin_at(dir: &Path, entry: &Value) -> Res<String> {
    edit(dir, |History(list): &mut History| {
        let mut t = chrono::Utc::now();
        while list.iter().any(|x| x["at"] == json!(stamp(t))) {
            t += chrono::Duration::milliseconds(1);
        }
        let mut e = entry.clone();
        e["at"] = json!(stamp(t));
        e["ok"] = Value::Null;
        list.push(a_drive(&e).ok_or("no time")?);
        if list.len() > MAX_HISTORY {
            list.drain(..list.len() - MAX_HISTORY);
        }
        // ⚠ long picks must not fill the file up to where nothing more is
        // written (with room for each "ok" to be filled in)
        let sizes: Vec<usize> = list.iter().map(|x| x.to_string().len() + 1).collect();
        let (mut all, mut old) = (sizes.iter().sum::<usize>(), 0);
        while all > MAX_FILE - MAX_HISTORY && old + 1 < list.len() {
            all -= sizes[old];
            old += 1;
        }
        list.drain(..old);
        Ok(stamp(t))
    })
}

pub fn history_end(at: &str, ok: bool) {
    if let Err(e) = history_end_at(&paths::data(), at, ok) {
        logs::warn(format!("history: {e}"));
    }
}

fn history_end_at(dir: &Path, at: &str, ok: bool) -> Res<()> {
    edit(dir, |History(list): &mut History| {
        if let Some(x) = list.iter_mut().rev().find(|x| x["at"] == json!(at)) {
            x["ok"] = json!(ok);
        }
        Ok(())
    })
}

pub fn history(limit: usize) -> Value {
    answer(history_at(&paths::data(), limit))
}

/// The latest first; the counts are of the whole file, and only of what did
/// start.
fn history_at(dir: &Path, limit: usize) -> Res<Value> {
    let History(list) = view(dir)?;
    let mut counts = Map::new();
    for x in list.iter().filter(|x| x["ok"] == json!(true)) {
        let s = |k: &str| x[k].as_str().unwrap_or("");
        let keys = [(s("car"), format!("car:{}", s("car"))), (s("track"), format!("track:{}/{}", s("track"), s("layout")))];
        for (_, k) in keys.into_iter().filter(|(what, _)| !what.is_empty()) {
            let n = counts.get(&k).and_then(|c| c["n"].as_u64()).unwrap_or(0) + 1;
            counts.insert(k, json!({"n": n, "last": x["at"]}));
        }
    }
    let items: Vec<&Value> = list.iter().rev().take(limit.min(MAX_HISTORY)).collect();
    Ok(json!({"items": items, "counts": counts}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Tmp(PathBuf);

    impl Tmp {
        fn new(name: &str) -> Tmp {
            let d = safefs::test_dir().join(format!("userdata_{name}_{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(&d).unwrap();
            Tmp(d)
        }

        fn text(&self, f: &str) -> String {
            std::fs::read_to_string(self.0.join(f)).unwrap()
        }
    }

    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn marks_and_views_come_back() {
        let t = Tmp::new("meta");
        assert_eq!(meta_at(&t.0).unwrap(), json!({"items": {}, "views": []}));
        let r = set_meta_at(&t.0, &json!({"key": "car:ks_bmw_m4", "patch": {"fav": true, "tags": [" Drift ", "drift", ""]}})).unwrap();
        assert_eq!(r, json!({"ok": true, "item": {"fav": true, "rating": 0, "tags": ["Drift"], "notes": ""}}));
        set_meta_at(&t.0, &json!({"key": "car:ks_bmw_m4", "patch": {"rating": 4, "notes": "línea\ndos"}})).unwrap();
        set_meta_at(&t.0, &json!({"key": "track:Imola/GP", "patch": {"rating": 5}})).unwrap();
        let v = set_views_at(&t.0, &json!({"views": [{"id": "a", "name": "Rápidos", "scope": "cars", "q": "pi>50"}, {"name": "x", "scope": "tracks", "q": ""}]})).unwrap();
        let m = meta_at(&t.0).unwrap();
        assert_eq!(m["items"]["car:ks_bmw_m4"], json!({"fav": true, "rating": 4, "tags": ["Drift"], "notes": "línea\ndos"}));
        assert_eq!(m["items"]["track:Imola/GP"]["rating"], 5);
        assert_eq!(m["views"], v["views"]);
        assert_eq!(m["views"][1]["id"].as_str().unwrap().len(), 16);
        let r = set_meta_at(&t.0, &json!({"key": "track:Imola/GP", "patch": {"rating": 0}})).unwrap();
        assert_eq!(r["item"], no_marks());
        assert!(meta_at(&t.0).unwrap()["items"].get("track:Imola/GP").is_none());
    }

    #[test]
    fn views_one_at_a_time() {
        let t = Tmp::new("views");
        let op = |b: Value| set_views_at(&t.0, &b);
        let names = |r: &Value| r["views"].as_array().unwrap().iter().map(|v| v["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        set_meta_at(&t.0, &json!({"key": "car:a", "patch": {"fav": true}})).unwrap();
        let add = |n: &str| op(json!({"op": "add", "view": {"id": "mine", "name": n, "scope": "cars", "q": "pi>5"}})).unwrap();
        let (a, b, c) = (add("a"), add("b"), add("c"));
        assert_eq!(names(&c), ["a", "b", "c"]);
        assert!(a["id"].as_str().unwrap().len() == 16 && a["id"] != b["id"]);
        assert_eq!(a["views"][0]["id"], a["id"]);
        let r = op(json!({"op": "update", "id": b["id"], "name": " B2 "})).unwrap();
        assert_eq!(r["views"][1], json!({"id": b["id"], "name": "B2", "scope": "cars", "q": "pi>5"}));
        let r = op(json!({"op": "update", "id": b["id"], "q": ""})).unwrap();
        assert_eq!((r["views"][1]["name"].as_str(), r["views"][1]["q"].as_str()), (Some("B2"), Some("")));
        let gone = r["views"][1].clone();
        let r = op(json!({"op": "delete", "id": b["id"]})).unwrap();
        assert_eq!((names(&r), &r["id"]), (vec!["a".to_string(), "c".into()], &b["id"]));
        for _ in 0..2 {
            let r = op(json!({"op": "restore", "view": gone, "index": 1})).unwrap();
            assert_eq!((names(&r), &r["views"][1]), (vec!["a".to_string(), "B2".into(), "c".into()], &gone));
        }
        // the list may have got shorter since
        op(json!({"op": "delete", "id": b["id"]})).unwrap();
        assert_eq!(names(&op(json!({"op": "restore", "view": gone, "index": 99})).unwrap()), ["a", "c", "B2"]);
        let before = t.text("library_meta.json");
        for b in [json!({"op": "nope"}), json!({"op": 3}), json!({"op": "add"}), json!({"op": "add", "view": {"name": " ", "scope": "cars", "q": ""}}),
            json!({"op": "add", "view": {"name": "a", "scope": "boats", "q": ""}}), json!({"op": "update", "id": "none", "name": "a"}),
            json!({"op": "update", "id": c["id"], "name": ""}), json!({"op": "update", "id": c["id"], "q": 3}), json!({"op": "delete"}),
            json!({"op": "delete", "id": "none"}), json!({"op": "restore", "view": {"name": "a", "scope": "cars", "q": ""}})] {
            assert!(op(b.clone()).is_err(), "{b}");
        }
        assert_eq!(t.text("library_meta.json"), before);
        assert_eq!(meta_at(&t.0).unwrap()["items"]["car:a"]["fav"], true);
        for i in 3..MAX_VIEWS {
            add(&i.to_string());
        }
        assert!(op(json!({"op": "add", "view": {"name": "more", "scope": "cars", "q": ""}})).is_err());
        assert_eq!(meta_at(&t.0).unwrap()["views"].as_array().unwrap().len(), MAX_VIEWS);
    }

    #[test]
    fn views_changed_at_the_same_time() {
        let t = Tmp::new("views_threads");
        let op = |b: Value| set_views_at(&t.0, &b).unwrap();
        let old: Vec<Value> = (0..8).map(|i| op(json!({"op": "add", "view": {"name": format!("old{i}"), "scope": "cars", "q": ""}}))["id"].clone()).collect();
        std::thread::scope(|s| for (i, id) in old.iter().enumerate() {
            let op = &op;
            s.spawn(move || {
                for n in 0..4 {
                    op(json!({"op": "add", "view": {"name": format!("new{i}_{n}"), "scope": "tracks", "q": ""}}));
                }
                op(if i % 2 == 0 { json!({"op": "delete", "id": id}) } else { json!({"op": "update", "id": id, "name": format!("kept{i}")}) });
            });
        });
        let m = meta_at(&t.0).unwrap();
        let mut names: Vec<&str> = m["views"].as_array().unwrap().iter().map(|v| v["name"].as_str().unwrap()).collect();
        names.sort();
        let mut want: Vec<String> = (0..8).flat_map(|i| (0..4).map(move |n| format!("new{i}_{n}"))).chain([1, 3, 5, 7].map(|i| format!("kept{i}"))).collect();
        want.sort();
        assert_eq!(names, want);
    }

    #[test]
    fn bad_marks_are_refused() {
        let t = Tmp::new("refused");
        for key in ["", "car:", "ks_bmw", "track:Imola", "track:/GP", "car:a\nb", "boat:x", &format!("car:{}", "x".repeat(MAX_KEY))] {
            assert!(set_meta_at(&t.0, &json!({"key": key, "patch": {"fav": true}})).is_err(), "{key}");
        }
        for patch in [json!(null), json!([]), json!({"fav": 1}), json!({"rating": 6}), json!({"rating": 2.5}), json!({"rating": -1}), json!({"tags": "a"}),
            json!({"tags": [1]}), json!({"tags": ["x".repeat(MAX_TAG + 1)]}), json!({"notes": "x".repeat(MAX_NOTES + 1)}), json!({"other": 1}),
            json!({"tags": (0..=MAX_TAGS).map(|i| i.to_string()).collect::<Vec<_>>()})] {
            assert!(set_meta_at(&t.0, &json!({"key": "car:a", "patch": patch})).is_err(), "{patch}");
        }
        for views in [json!({}), json!([{"name": "", "scope": "cars", "q": ""}]), json!([{"name": "a", "scope": "boats", "q": ""}]),
            json!([{"id": "../x", "name": "a", "scope": "cars", "q": ""}]),
            json!([{"id": "a", "name": "a", "scope": "cars", "q": ""}, {"id": "a", "name": "b", "scope": "cars", "q": ""}])] {
            assert!(set_views_at(&t.0, &json!({"views": views})).is_err(), "{views}");
        }
        assert_eq!(std::fs::read_dir(&t.0).unwrap().count(), 0);
    }

    #[test]
    fn a_damaged_file_is_set_aside() {
        let t = Tmp::new("bad");
        for (f, bad) in [("library_meta.json", "{\"items\": {"), ("presets.json", "{}"), ("history.jsonl", "nope\n")] {
            std::fs::write(t.0.join(f), bad).unwrap();
        }
        assert_eq!(meta_at(&t.0).unwrap(), json!({"items": {}, "views": []}));
        assert_eq!(presets_at(&t.0).unwrap(), json!({"presets": []}));
        assert_eq!(history_at(&t.0, 10).unwrap(), json!({"items": [], "counts": {}}));
        assert_eq!(t.text("library_meta.json.bad"), "{\"items\": {");
        assert_eq!(t.text("presets.json.bad"), "{}");
        assert_eq!(t.text("history.jsonl.bad"), "nope\n");
        // another one does not take the place of the first
        std::fs::write(t.0.join("presets.json"), "again").unwrap();
        edit_presets_at(&t.0, &json!({"op": "save", "name": "a", "pick": {"car": "x"}})).unwrap();
        assert_eq!(t.text("presets.json.bad"), "{}");
        assert_eq!(t.text("presets.json.bad-2"), "again");
        // what can still be read of it stays
        std::fs::write(t.0.join("library_meta.json"), r#"{"items": {"car:a": {"fav": true}, "car:b": 3}}"#).unwrap();
        assert_eq!(meta_at(&t.0).unwrap()["items"], json!({"car:a": {"fav": true, "rating": 0, "tags": [], "notes": ""}}));
        assert!(t.text("library_meta.json.bad-2").contains("car:b"));
        let n = std::fs::read_dir(&t.0).unwrap().count();
        meta_at(&t.0).unwrap();
        assert_eq!(std::fs::read_dir(&t.0).unwrap().count(), n);
    }

    #[test]
    fn presets_come_back() {
        let t = Tmp::new("presets");
        let op = |b: Value| edit_presets_at(&t.0, &b);
        let a = op(json!({"op": "save", "name": " Tarde ", "pick": {"via": "sp", "car": "c1", "track_index": 3}})).unwrap()["presets"][0].clone();
        assert_eq!((a["name"].as_str(), a["pick"]["track_index"].as_i64()), (Some("Tarde"), Some(3)));
        std::thread::sleep(std::time::Duration::from_millis(3));
        op(json!({"op": "save", "name": "B", "pick": {"car": "c2"}})).unwrap();
        let r = op(json!({"op": "save", "id": a["id"], "name": "Tarde 2", "pick": {"car": "c3"}})).unwrap();
        assert_eq!(r["presets"].as_array().unwrap().len(), 2);
        assert_eq!((r["presets"][0]["created"].clone(), r["presets"][0]["pick"].clone()), (a["created"].clone(), json!({"car": "c3"})));
        let a = op(json!({"op": "rename", "id": a["id"], "name": "Noche"})).unwrap()["presets"][0].clone();
        assert_eq!(a["name"], "Noche");
        assert_eq!(op(json!({"op": "delete", "id": a["id"]})).unwrap()["presets"].as_array().unwrap().len(), 1);
        for _ in 0..2 {
            let r = op(json!({"op": "restore", "preset": a})).unwrap();
            assert_eq!((r["presets"].as_array().unwrap().len(), &r["presets"][0]), (2, &a));
        }
        assert_eq!(presets_at(&t.0).unwrap()["presets"][0], a);
        for b in [json!({}), json!({"op": "delete", "id": "none"}), json!({"op": "rename", "id": a["id"], "name": " "}), json!({"op": "save", "name": "x"}),
            json!({"op": "save", "id": "none", "name": "x", "pick": {"car": "c"}}), json!({"op": "save", "name": "x".repeat(MAX_NAME + 1), "pick": {"car": "c"}})] {
            assert!(op(b.clone()).is_err(), "{b}");
        }
    }

    #[test]
    fn a_bad_import_changes_nothing() {
        let t = Tmp::new("import");
        let op = |b: Value| edit_presets_at(&t.0, &b);
        op(json!({"op": "save", "name": "a", "pick": {"car": "x"}})).unwrap();
        let before = t.text("presets.json");
        let good = json!({"id": "../../x", "name": "ok", "pick": {"car": "x"}});
        for list in [json!(null), json!([]), json!("x"), json!([good, 3]), json!([good, {"name": "x"}]), json!([good, {"pick": {"car": "x"}}]),
            json!([good, {"name": "x", "pick": []}]), json!([good, {"name": "x", "pick": {"password": "only"}}]),
            json!([good, {"name": "x", "pick": {"car": {"a": 1}}}]), json!([good, {"name": "x", "pick": {"car": "x".repeat(MAX_PICK)}}]),
            json!(vec![good.clone(); MAX_PRESETS])] {
            assert!(op(json!({"op": "import", "presets": list})).is_err());
            assert_eq!(t.text("presets.json"), before);
        }
        let r = op(json!({"op": "import", "presets": [good, good]})).unwrap();
        let ids: Vec<&str> = r["presets"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
        assert!(ids.len() == 3 && ids[1] != ids[2] && !ids.contains(&"../../x"));
    }

    #[test]
    fn a_password_is_never_written() {
        let t = Tmp::new("password");
        let pick = json!({"car": "x", "password": "hunter2", "extra": {"driver_password": "hunter2", "list": [{"Password": "hunter2", "a": 1}]}});
        let op = |b: Value| edit_presets_at(&t.0, &b).unwrap();
        let p = op(json!({"op": "save", "name": "a", "pick": pick}))["presets"][0].clone();
        assert_eq!(p["pick"], json!({"car": "x", "extra": {"list": [{"a": 1}]}}));
        op(json!({"op": "save", "id": p["id"], "name": "a", "pick": pick}));
        op(json!({"op": "import", "presets": [{"name": "b", "pick": pick}]}));
        op(json!({"op": "restore", "preset": {"id": "zz", "name": "c", "pick": pick}}));
        history_begin_at(&t.0, &json!({"car": "x", "pick": pick})).unwrap();
        for f in ["presets.json", "history.jsonl"] {
            let s = t.text(f);
            assert!(s.contains("\"car\"") && !s.contains("hunter2") && !s.to_lowercase().contains("password"), "{s}");
        }
    }

    #[test]
    fn the_history_is_kept_short() {
        let t = Tmp::new("history");
        let old: String = (0..MAX_HISTORY).map(|i| format!("{}\n", json!({"at": format!("2020-01-01T{:02}:{:02}:{:02}.000Z", i / 3600, i / 60 % 60, i % 60),
            "car": "old", "track": "Imola", "layout": "GP", "ok": true, "pick": {"n": i}}))).collect();
        std::fs::write(t.0.join("history.jsonl"), old).unwrap();
        let entry = |car: &str| json!({"car": car, "preset": "p_mech_1", "track": "Monza", "layout": "GP", "mode": "PRACTICE", "pick": {"car": "p_mech_1"}});
        let a = history_begin_at(&t.0, &entry("a")).unwrap();
        let b = history_begin_at(&t.0, &entry("b")).unwrap();
        let c = history_begin_at(&t.0, &entry("c")).unwrap();
        assert!(a != b && b != c);
        history_end_at(&t.0, &a, true).unwrap();
        history_end_at(&t.0, &b, false).unwrap();
        assert_eq!(t.text("history.jsonl").lines().count(), MAX_HISTORY);
        let h = history_at(&t.0, 4).unwrap();
        let got: Vec<_> = h["items"].as_array().unwrap().iter().map(|x| (x["car"].as_str().unwrap(), x["ok"].as_bool())).collect();
        assert_eq!(got, [("c", None), ("b", Some(false)), ("a", Some(true)), ("old", Some(true))]);
        assert_eq!(h["items"][0]["at"], json!(c));
        assert_eq!(h["counts"]["track:Monza/GP"], json!({"n": 1, "last": a}));
        assert_eq!(h["counts"]["track:Imola/GP"]["n"], json!(MAX_HISTORY - 3));
        assert!(h["counts"].get("car:b").is_none() && h["counts"].get("car:c").is_none());
        assert_eq!(history_at(&t.0, usize::MAX).unwrap()["items"].as_array().unwrap().len(), MAX_HISTORY);
    }

    #[test]
    fn long_picks_do_not_stop_the_history() {
        let t = Tmp::new("long");
        let long = "x".repeat(MAX_PICK - 100);
        let old: String = (0..MAX_FILE / MAX_PICK + 40).map(|i| format!("{}\n", json!({"at": format!("2020-01-01T00:{:02}:{:02}.000Z", i / 60, i % 60),
            "car": "old", "pick": {"n": long}}))).collect();
        assert!(old.len() > MAX_FILE);
        std::fs::write(t.0.join("history.jsonl"), old).unwrap();
        let at = history_begin_at(&t.0, &json!({"car": "new", "pick": {"car": "p"}})).unwrap();
        history_end_at(&t.0, &at, false).unwrap();
        assert!(t.text("history.jsonl").len() <= MAX_FILE);
        let h = history_at(&t.0, 2).unwrap();
        assert_eq!((h["items"][0]["car"].as_str(), h["items"][1]["car"].as_str()), (Some("new"), Some("old")));
    }

    #[test]
    fn what_cannot_be_written_is_an_error() {
        let t = Tmp::new("blocked");
        let file = t.0.join("a_file");
        std::fs::write(&file, "x").unwrap();
        assert!(history_begin_at(&file, &json!({"car": "a"})).is_err());
        assert!(set_meta_at(&file, &json!({"key": "car:a", "patch": {"fav": true}})).is_err());
    }

    #[test]
    fn changes_at_the_same_time_all_stay() {
        let t = Tmp::new("threads");
        std::thread::scope(|s| for i in 0..8 {
            let d = &t.0;
            s.spawn(move || for n in 0..5 {
                set_meta_at(d, &json!({"key": format!("car:{i}_{n}"), "patch": {"fav": true}})).unwrap();
            });
        });
        assert_eq!(meta_at(&t.0).unwrap()["items"].as_object().unwrap().len(), 40);
    }
}
