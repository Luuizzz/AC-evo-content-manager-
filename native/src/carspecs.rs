//! Headline specs for a car, read out of the game's own physics files -
//! ported from carspecs.py. Every number comes from the files the game
//! drives with (CarData, DrivetrainData, GearBoxData, AiCarData, EngineData
//! and its power curve), plus the per-trim sheet in each mechanical preset.
//!
//! ⚠ POWER IS DERIVED: the curve is pre-boost torque, so peak power is
//! max(Nm x (1 + boost) x rpm / 7120.6), boost capped by the wastegate.
//! ⚠ TOP SPEED from AiCarData is the AI's hint, labelled an estimate.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use prost_reflect::{DynamicMessage, ReflectMessage, Value as PV};
use serde_json::{json, Map, Value};

use crate::kspkg::{self, Entry};

const CACHE_V: i64 = 3;
const NM_RPM_TO_HP: f64 = 9549.0 * 0.7457;

/// Far above any physics file: a size beyond it is a damaged record.
const MAX_ENTRY: u32 = 32 << 20;

static MEM: Mutex<Option<Store>> = Mutex::new(None);

fn varint(b: &[u8], mut i: usize) -> Option<(u64, usize)> {
    let (mut r, mut s) = (0u64, 0u32);
    loop {
        let x = *b.get(i)?;
        i += 1;
        r |= ((x & 0x7f) as u64) << s;
        s += 7;
        if x & 0x80 == 0 {
            return Some((r, i));
        }
        if s > 63 {
            return None;
        }
    }
}

enum F<'a> {
    B(&'a [u8]),
    F(f32),
    V,
}

fn fields(b: &[u8]) -> Vec<(u64, F<'_>)> {
    let (mut i, mut out) = (0usize, Vec::new());
    while i < b.len() {
        let Some((k, ni)) = varint(b, i) else { break };
        i = ni;
        match k & 7 {
            2 => {
                let Some((ln, ni)) = varint(b, i) else { break };
                let end = ni.saturating_add(ln as usize);
                out.push((k >> 3, F::B(&b[ni..end.min(b.len())])));
                i = end;
            }
            5 => {
                if i + 4 > b.len() { break; }
                out.push((k >> 3, F::F(f32::from_le_bytes(b[i..i + 4].try_into().unwrap()))));
                i += 4;
            }
            0 => { let Some((_, ni)) = varint(b, i) else { break }; i = ni; out.push((k >> 3, F::V)); }
            1 => i += 8,
            _ => break,
        }
    }
    out
}

/// (rpm, value) pairs from a .curve - by hand: the value sits in field 10,
/// which the schema's Vector2Data does not declare.
fn curve_points(blob: &[u8]) -> Vec<(f64, f64)> {
    let mut pts = Vec::new();
    for (n, v) in fields(blob) {
        let (1, F::B(sub)) = (n, v) else { continue };
        let mut d: HashMap<u64, f64> = HashMap::new();
        for (fnum, fv) in fields(sub) {
            match fv {
                F::F(x) => { d.insert(fnum, x as f64); }
                _ => { d.remove(&fnum); }
            }
        }
        if let (Some(x), Some(y)) = (d.get(&1), d.get(&10)) {
            pts.push((*x, *y));
        }
    }
    pts
}

fn round(v: f64) -> i64 {
    v.round_ties_even() as i64
}

fn round_n(v: f64, n: i32) -> f64 {
    let m = 10f64.powi(n);
    (v * m).round_ties_even() / m
}

fn num(m: &DynamicMessage, f: &str) -> f64 {
    match m.get_field_by_name(f).map(|v| v.into_owned()) {
        Some(PV::F32(x)) => x as f64, Some(PV::F64(x)) => x,
        Some(PV::I32(x)) => x as f64, Some(PV::U32(x)) => x as f64,
        Some(PV::I64(x)) => x as f64, Some(PV::U64(x)) => x as f64,
        Some(PV::EnumNumber(x)) => x as f64,
        _ => 0.0,
    }
}

fn sub(m: &DynamicMessage, f: &str) -> Option<DynamicMessage> {
    match m.get_field_by_name(f).map(|v| v.into_owned()) { Some(PV::Message(s)) => Some(s), _ => None }
}

fn decode(name: &str, b: &[u8]) -> Option<DynamicMessage> {
    crate::protos::decode_lenient(name, b).ok()
}

fn enum_name(m: &DynamicMessage, f: &str) -> Option<String> {
    let fd = m.descriptor().get_field_by_name(f)?;
    let en = fd.kind().as_enum()?.clone();
    let n = num(m, f) as i32;
    en.get_value(n).map(|v| v.name().to_string())
}

const SPEC_KEYS: [(&str, &str); 10] = [("POWER", "power_hp"), ("TORQUE", "torque_nm"), ("WEIGHT", "mass_kg"),
    ("MAX_SPEED", "top_speed_kmh"), ("ACCELERATION", "accel_s"), ("GEARS", "gears"), ("DISPLACEMENT", "displacement_l"),
    ("CYLINDERS", "cylinders"), ("FUEL_TANK_CAPACITY", "fuel_l"), ("MAX_RPM", "redline_rpm")];

fn unit_fix(name: &str, unit: &str) -> f64 {
    match (name, unit) {
        ("power_hp", "POWER_KILOWATT") => 1.34102,
        ("power_hp", "POWER_HORSEPOWER_METRIC") => 0.98632,
        ("mass_kg", "WEIGHT_POUNDS") => 0.453592,
        ("top_speed_kmh", "SPEED_MILES_PER_HOUR") => 1.60934,
        _ => 1.0,
    }
}

/// CarSpecsData -> our field names, as the GAME states them.
fn spec_sheet(cs: &DynamicMessage) -> Map<String, Value> {
    let mut out = Map::new();
    let Some(PV::List(items)) = cs.get_field_by_name("items").map(|v| v.into_owned()) else { return out };
    for it in items {
        let PV::Message(it) = it else { continue };
        let Some(key) = enum_name(&it, "key") else { continue };
        let key = key.replace("CarSpecs_KeyEnum_", "");
        let Some((_, name)) = SPEC_KEYS.iter().find(|(k, _)| *k == key) else { continue };
        let unit = enum_name(&it, "units").map(|u| u.replace("CarSpecs_UnitsEnum_", "")).unwrap_or_default();
        let val = num(&it, "value") * unit_fix(name, &unit);
        out.insert(name.to_string(), if *name == "displacement_l" || *name == "accel_s" { json!(round_n(val, 1)) } else { json!(round(val)) });
    }
    if !out.is_empty() {
        out.insert("exact".into(), json!(true));
    }
    out
}

/// An entry that does not lie inside the archive's data is not read: its
/// size would be allocated as it stands.
pub(crate) fn inside(e: &Entry, len: u64) -> bool {
    e.size <= MAX_ENTRY && e.offset.checked_add(e.size as u64).is_some_and(|end| end <= len.saturating_sub(kspkg::TABLE))
}

type Curves = HashMap<String, Entry>;

fn curve_index(pkg: &str) -> std::io::Result<Curves> {
    let len = std::fs::metadata(pkg)?.len();
    let mut out = HashMap::new();
    for e in kspkg::entries(Path::new(pkg))? {
        let low = e.path.to_lowercase().replace('/', "\\");
        if low.ends_with(".curve") && inside(&e, len) {
            out.entry(low.rsplit('\\').next().unwrap_or("").to_string()).or_insert(e);
        }
    }
    Ok(out)
}

struct Ctx<'a> {
    fh: File,
    base_pkg: Option<&'a str>,
    base_curves: &'a HashMap<String, Entry>,
    base_fh: Option<File>,
}

fn one(cx: &mut Ctx, blobs: &HashMap<&'static str, Entry>, curves: &HashMap<String, Entry>) -> Map<String, Value> {
    let mut spec = Map::new();
    let read = |cx: &mut Ctx, kind: &str| blobs.get(kind).and_then(|e| kspkg::read_entry(&mut cx.fh, e).ok());
    let mut engine: Option<DynamicMessage> = None;
    if let Some(car) = read(cx, ".car").and_then(|b| decode("CarData", &b)) {
        if let Some(g) = sub(&car, "general") {
            let (tm, fuel) = (num(&g, "totalMass"), num(&g, "fuel"));
            if tm != 0.0 { spec.insert("mass_kg".into(), json!(round(tm))); }
            if fuel != 0.0 { spec.insert("fuel_l".into(), json!(round(fuel))); }
            if let Some(PV::String(n)) = g.get_field_by_name("screenName").map(|v| v.into_owned()) {
                if !n.is_empty() { spec.insert("name".into(), json!(n)); }
            }
        } else {
            // python: m.general on an unset field is an empty message
        }
        engine = sub(&car, "engine").or_else(|| car.descriptor().get_field_by_name("engine").and_then(|fd| fd.kind().as_message().map(|m| DynamicMessage::new(m.clone()))));
    }
    if let Some(d) = read(cx, ".drivetrain").and_then(|b| decode("DrivetrainData", &b)) {
        if let Some(v) = enum_name(&d, "tractionType") {
            spec.insert("drive".into(), json!(match v.as_str() { "RWD" => "RWD", "FWD" => "FWD", _ => "AWD" }));
        }
    }
    if let Some(g) = read(cx, ".gearbox").and_then(|b| decode("GearBoxData", &b)) {
        let n = num(&g, "gear_count");
        if n != 0.0 { spec.insert("gears".into(), json!(n as i64)); }
    }
    if let Some(a) = read(cx, ".aicardata").and_then(|b| decode("AiCarData", &b)) {
        let rl = sub(&a, "gears").map(|g| num(&g, "redline_rpm")).unwrap_or(0.0);
        if rl != 0.0 { spec.insert("redline_rpm".into(), json!(round(rl))); }
        let ts = sub(&a, "physics_hints").map(|h| num(&h, "topspeed_kmh")).unwrap_or(0.0);
        if ts != 0.0 { spec.insert("top_speed_kmh_est".into(), json!(round(ts))); }
    }
    if engine.is_none() {
        engine = read(cx, ".carengine").and_then(|b| decode("EngineData", &b));
    }
    if let Some(eng) = engine {
        let pc = match eng.get_field_by_name("powerCurve").map(|v| v.into_owned()) { Some(PV::String(s)) => s, _ => String::new() };
        let name = pc.replace('\\', "/").rsplit('/').next().unwrap_or("").to_lowercase();
        let blob = match curves.get(&name) {
            Some(e) => kspkg::read_entry(&mut cx.fh, e).ok(),
            None => match (cx.base_curves.get(&name), cx.base_pkg) {
                (Some(e), Some(bp)) => {
                    if cx.base_fh.is_none() { cx.base_fh = File::open(bp).ok(); }
                    cx.base_fh.as_mut().and_then(|f| kspkg::read_entry(f, e).ok())
                }
                _ => None,
            },
        };
        if let Some(blob) = blob {
            let pts = curve_points(&blob);
            // ⚠ the WASTEGATE is the real ceiling, not max_boost
            let mut boost: f64 = 0.0;
            if let Some(PV::List(ts)) = eng.get_field_by_name("turbos").map(|v| v.into_owned()) {
                for t in ts {
                    let PV::Message(t) = t else { continue };
                    let mut b = num(&t, "max_boost");
                    let wg = if t.descriptor().get_field_by_name("wastegate").is_some() { num(&t, "wastegate") } else { 0.0 };
                    if wg > 0.0 { b = b.min(wg); }
                    boost = boost.max(b);
                }
            }
            if !pts.is_empty() {
                let mult = 1.0 + boost;
                let hp = pts.iter().map(|(x, y)| y * mult * x / NM_RPM_TO_HP).fold(f64::NEG_INFINITY, f64::max);
                let nm = pts.iter().map(|(_, y)| y * mult).fold(f64::NEG_INFINITY, f64::max);
                if hp > 0.0 {
                    spec.insert("power_hp".into(), json!(round(hp)));
                    spec.insert("torque_nm".into(), json!(round(nm)));
                    spec.insert("boost_bar".into(), if boost != 0.0 { json!(round_n(boost, 2)) } else { json!(0) });
                }
            }
        }
        let lim = num(&eng, "limiter");
        if lim != 0.0 && !spec.get("redline_rpm").map(|v| v.as_i64().unwrap_or(0) != 0).unwrap_or(false) {
            spec.insert("redline_rpm".into(), json!(round(lim)));
        }
    }
    if let (Some(hp), Some(kg)) = (spec.get("power_hp").and_then(|v| v.as_f64()), spec.get("mass_kg").and_then(|v| v.as_f64())) {
        if hp != 0.0 && kg != 0.0 {
            spec.insert("hp_per_tonne".into(), json!(round(hp * 1000.0 / kg)));
        }
    }
    spec
}

const KINDS: [&str; 5] = [".car", ".drivetrain", ".gearbox", ".aicardata", ".carengine"];

type Specs = Vec<(String, Map<String, Value>)>;

fn scan_pkg(pkg: &str, base_pkg: Option<&str>, base_curves: &Curves) -> std::io::Result<(Specs, Specs)> {
    let mut got: Vec<(String, HashMap<&'static str, Entry>)> = Vec::new();
    let mut curves: HashMap<String, HashMap<String, Entry>> = HashMap::new();
    let mut presets: Vec<(String, Entry)> = Vec::new();
    let fh = File::open(pkg)?;
    let len = fh.metadata()?.len();
    for e in kspkg::entries_under(Path::new(pkg), "content\\cars\\")?.into_iter().filter(|e| inside(e, len)) {
        let low = e.path.to_lowercase().replace('/', "\\");
        let parts: Vec<&str> = low.split('\\').collect();
        if parts.len() < 3 || parts[0] != "content" || parts[1] != "cars" {
            continue;
        }
        let model = parts[2].to_string();
        let leaf = parts[parts.len() - 1].to_string();
        if low.ends_with(".curve") {
            curves.entry(model).or_default().insert(leaf, e);
            continue;
        }
        if low.ends_with(".mechanicalcarpreset") {
            let pid = leaf.rsplit_once('.').map(|(a, _)| a.to_string()).unwrap_or(leaf);
            match presets.iter_mut().find(|(p, _)| *p == pid) { Some(x) => x.1 = e, None => presets.push((pid, e)) }
            continue;
        }
        if let Some(kind) = KINDS.iter().find(|k| low.ends_with(*k)) {
            // first of each kind wins (alternative engines live under parts/)
            let slot = match got.iter_mut().position(|(m, _)| *m == model) {
                Some(i) => i,
                None => { got.push((model.clone(), HashMap::new())); got.len() - 1 }
            };
            got[slot].1.entry(kind).or_insert(e);
        }
    }
    let mut cx = Ctx { fh, base_pkg, base_curves, base_fh: None };
    let empty = HashMap::new();
    let mut out = Vec::new();
    for (model, blobs) in &got {
        let spec = one(&mut cx, blobs, curves.get(model).unwrap_or(&empty));
        out.push((model.clone(), spec));
    }
    // ⚠ the game's OWN per-trim spec sheet beats anything derived
    let mut pre = Vec::new();
    for (pid, e) in presets {
        if let Some(m) = kspkg::read_entry(&mut cx.fh, &e).ok().and_then(|b| decode("MechanicalCarPresetData", &b)) {
            if let Some(cs) = sub(&m, "car_specs") {
                let s = spec_sheet(&cs);
                if !s.is_empty() {
                    pre.push((pid, s));
                }
            }
        }
    }
    Ok((out, pre))
}

/// What a package is known by without reading it.
#[derive(Clone, PartialEq, Debug)]
struct Stamp {
    path: String,
    size: u64,
    mtime: u64,
    base: bool,
}

#[derive(Default)]
struct Data {
    cars: Map<String, Value>,
    presets: Map<String, Value>,
    /// The base game's only: mods borrow its curves.
    curves: Curves,
}

/// One package as read. `keep`: goes to the cache file; what could not be
/// read properly is tried again by the next run of ACECM, not the next request.
struct Pack {
    stamp: Stamp,
    data: Data,
    keep: bool,
}

struct Store {
    packs: Vec<Arc<Pack>>,
    table: Arc<Value>,
}

impl Store {
    fn new(packs: Vec<Arc<Pack>>) -> Store {
        let (mut cars, mut presets) = (Map::new(), Map::new());
        for p in &packs {
            for (m, s) in &p.data.cars {
                if !cars.contains_key(m) {
                    cars.insert(m.clone(), s.clone());
                }
            }
            for (id, s) in &p.data.presets {
                if !presets.contains_key(id) {
                    presets.insert(id.clone(), s.clone());
                }
            }
        }
        Store { packs, table: Arc::new(json!({"cars": cars, "presets": presets})) }
    }

    fn current(&self, want: &[Stamp]) -> bool {
        self.packs.iter().map(|p| &p.stamp).eq(want)
    }
}

/// The packages there are now, the base game first (as viewer::packages).
fn stamps(packages: &[(String, String)]) -> Vec<Stamp> {
    let mut seen = HashSet::new();
    packages.iter().filter(|(_, p)| seen.insert(p.as_str())).filter_map(|(name, path)| {
        let m = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
        let mtime = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos() as u64).unwrap_or(0);
        Some(Stamp { path: path.clone(), size: m.len(), mtime, base: name.is_empty() })
    }).collect()
}

/// What of `prev` still holds: nothing once the base game is another.
fn reusable<'a>(prev: &'a [Arc<Pack>], want: &[Stamp]) -> HashMap<&'a str, &'a Arc<Pack>> {
    let same_base = prev.iter().map(|p| &p.stamp).find(|s| s.base) == want.iter().find(|s| s.base);
    prev.iter().filter(|_| same_base).map(|p| (p.stamp.path.as_str(), p)).collect()
}

fn to_read(prev: &[Arc<Pack>], want: &[Stamp]) -> usize {
    let have = reusable(prev, want);
    want.iter().filter(|s| have.get(s.path.as_str()).is_none_or(|p| p.stamp != **s)).count()
}

/// The packages of `want`, reading only those that are new or changed.
/// `read` gets the base game's archive and curves; None: unreadable.
fn update(prev: &[Arc<Pack>], want: &[Stamp], mut read: impl FnMut(&Stamp, Option<(&str, &Curves)>) -> Option<(Data, bool)>) -> Vec<Arc<Pack>> {
    let have = reusable(prev, want);
    let mut out: Vec<Arc<Pack>> = Vec::with_capacity(want.len());
    for s in want {
        if let Some(p) = have.get(s.path.as_str()).filter(|p| p.stamp == *s) {
            out.push(Arc::clone(p));
            continue;
        }
        let base = out.first().filter(|p| p.stamp.base);
        let lent = base.map(|p| (p.stamp.path.as_str(), &p.data.curves));
        let got = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| read(s, lent))).ok().flatten();
        if got.is_none() {
            crate::logs::warn(format!("car specs: {} could not be read", s.path));
        }
        let (data, keep) = got.unwrap_or_default();
        let keep = keep && base.is_none_or(|p| p.keep);
        out.push(Arc::new(Pack { stamp: s.clone(), data, keep }));
    }
    out
}

fn read_pkg(s: &Stamp, lent: Option<(&str, &Curves)>) -> std::io::Result<Data> {
    let own = if s.base { curve_index(&s.path)? } else { Curves::new() };
    let none = Curves::new();
    let (base, curves) = if s.base { (Some(s.path.as_str()), &own) } else { lent.map_or((None, &none), |(p, c)| (Some(p), c)) };
    let (cars, presets) = scan_pkg(&s.path, base, curves)?;
    let mut data = Data::default();
    for (m, spec) in cars {
        if !spec.is_empty() {
            data.cars.entry(m).or_insert(Value::Object(spec));
        }
    }
    for (id, sheet) in presets {
        data.presets.entry(id).or_insert(Value::Object(sheet));
    }
    data.curves = own;
    Ok(data)
}

fn cache_file(dir: &Path) -> std::path::PathBuf {
    dir.join("car_specs.json")
}

fn save(dir: &Path, packs: &[Arc<Pack>]) {
    let list: Vec<Value> = packs.iter().filter(|p| p.keep).map(|p| {
        let curves: Map<String, Value> = p.data.curves.iter().map(|(n, e)| (n.clone(), json!([e.offset, e.size]))).collect();
        json!({"path": p.stamp.path, "size": p.stamp.size, "mtime": p.stamp.mtime, "base": p.stamp.base,
               "cars": p.data.cars, "presets": p.data.presets, "curves": curves})
    }).collect();
    let text = crate::profiles::py_dumps(&json!({"v": CACHE_V, "packages": list}));
    if let Err(e) = std::fs::create_dir_all(dir).and_then(|_| crate::safefs::write_atomic(&cache_file(dir), text.as_bytes())) {
        crate::logs::warn(format!("car specs: the cache could not be written: {e}"));
    }
}

fn restore(dir: &Path) -> Vec<Arc<Pack>> {
    let c: Value = std::fs::read(cache_file(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if c["v"].as_i64() != Some(CACHE_V) {
        return Vec::new();
    }
    c["packages"].as_array().into_iter().flatten().filter_map(|p| {
        let stamp = Stamp { path: p["path"].as_str()?.into(), size: p["size"].as_u64()?, mtime: p["mtime"].as_u64()?, base: p["base"].as_bool()? };
        let curves = p["curves"].as_object()?.iter().filter_map(|(n, e)| {
            Some((n.clone(), Entry { path: n.clone(), offset: e[0].as_u64()?, size: u32::try_from(e[1].as_u64()?).ok()? }))
        }).collect();
        let data = Data { cars: p["cars"].as_object()?.clone(), presets: p["presets"].as_object()?.clone(), curves };
        Some(Arc::new(Pack { stamp, data, keep: true }))
    }).collect()
}

/// The table when it needs no archive read, and otherwise the one there was.
fn ready(want: &[Stamp]) -> Result<Arc<Value>, Arc<Value>> {
    let dir = crate::paths::data();
    let mut mem = MEM.lock().unwrap_or_else(|e| e.into_inner());
    let store = mem.get_or_insert_with(|| Store::new(restore(&dir)));
    if !store.current(want) {
        if to_read(&store.packs, want) > 0 {
            return Err(store.table.clone());
        }
        // (only gone or reordered ones: nothing to read)
        *store = Store::new(update(&store.packs, want, |_, _| None));
        save(&dir, &store.packs);
    }
    Ok(store.table.clone())
}

/// The specs table, kept by package in <data>/car_specs.json.
fn table() -> Arc<Value> {
    // ⚠ built by one caller, waited for by the others
    static ONE: Mutex<()> = Mutex::new(());
    if let Ok(t) = ready(&stamps(&crate::viewer::packages())) {
        return t;
    }
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let want = stamps(&crate::viewer::packages());
    if let Ok(t) = ready(&want) {
        return t;
    }
    let prev = MEM.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|s| s.packs.clone()).unwrap_or_default();
    // (without the game's schemas nothing decodes: not a result to remember)
    let packs = update(&prev, &want, |s, lent| read_pkg(s, lent).ok().map(|d| (d, crate::protos::has("CarData"))));
    save(&crate::paths::data(), &packs);
    let store = Store::new(packs);
    let t = store.table.clone();
    *MEM.lock().unwrap_or_else(|e| e.into_inner()) = Some(store);
    t
}

pub fn for_model(model: &str) -> Value {
    if model.is_empty() {
        return json!({});
    }
    model_specs(&table(), model)
}

fn model_specs(t: &Value, model: &str) -> Value {
    let cars = t.get("cars");
    cars.and_then(|c| c.get(model)).filter(|v| v.as_object().map(|o| !o.is_empty()).unwrap_or(false))
        .or_else(|| cars.and_then(|c| c.get(model.to_lowercase())))
        .cloned().unwrap_or(json!({}))
}

/// Specs for a preset: the model's numbers with the TRIM's own sheet on top.
pub fn for_preset(preset_id: &str) -> Value {
    if preset_id.is_empty() {
        return json!({});
    }
    let mut model = crate::carsmap::table(false).get("presets").and_then(|p| p.get(preset_id)).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if model.is_empty() {
        for c in crate::content::cars().get("cars").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            if c.get("id").and_then(|v| v.as_str()) == Some(preset_id) {
                model = c.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string();
                break;
            }
        }
    }
    with_sheet(&table(), if model.is_empty() { preset_id } else { &model }, preset_id)
}

fn with_sheet(t: &Value, model: &str, preset_id: &str) -> Value {
    let mut base = model_specs(t, model).as_object().cloned().unwrap_or_default();
    let sheets = t.get("presets");
    // (the archives' ids are taken in lower case)
    let sheet = sheets.and_then(|p| p.get(preset_id).or_else(|| p.get(preset_id.to_lowercase()))).and_then(|v| v.as_object()).cloned().unwrap_or_default();
    if !sheet.is_empty() {
        if sheet.get("top_speed_kmh").map(|v| v.as_f64().unwrap_or(0.0) != 0.0).unwrap_or(false) {
            base.remove("top_speed_kmh_est");
        }
        for (k, v) in sheet {
            base.insert(k, v);
        }
    }
    if let (Some(hp), Some(kg)) = (base.get("power_hp").and_then(|v| v.as_f64()), base.get("mass_kg").and_then(|v| v.as_f64())) {
        if hp != 0.0 && kg != 0.0 {
            base.insert("hp_per_tonne".into(), json!(round(hp * 1000.0 / kg)));
        }
    }
    Value::Object(base)
}

/// Specs of every car at once, by model: those of its first preset, with its
/// performance index. While archives are being read: pending, with what was
/// known before.
pub fn all() -> Value {
    static BUSY: AtomicBool = AtomicBool::new(false);
    let (t, pending) = match ready(&stamps(&crate::viewer::packages())) {
        Ok(t) => (t, false),
        Err(before) => {
            if !BUSY.swap(true, Ordering::SeqCst) {
                std::thread::spawn(|| {
                    table();
                    BUSY.store(false, Ordering::SeqCst);
                });
            }
            (before, true)
        }
    };
    if pending && t["cars"].as_object().is_none_or(|c| c.is_empty()) {
        return json!({"specs": {}, "pending": true});
    }
    let cars = crate::content::cars().get("cars").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    json!({"specs": by_model(&t, &cars, &crate::content::pi()), "pending": pending})
}

/// ⚠ What is not known is left out, never 0 (but no turbo is 0 bar).
fn by_model(t: &Value, cars: &[Value], pi: &HashMap<String, f64>) -> Map<String, Value> {
    let s = |c: &Value, k: &str| c.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut first: HashMap<String, String> = HashMap::new();
    let mut out = Map::new();
    for c in cars {
        let id = s(c, "id");
        let model = Some(s(c, "model")).filter(|m| !m.is_empty()).unwrap_or_else(|| id.clone());
        let base = first.entry(model.clone()).or_insert_with(|| id.clone());
        if *base != id {
            if crate::content::mech_n(&id) >= crate::content::mech_n(base) {
                continue;
            }
            *base = id.clone();
        }
        let mut one = with_sheet(t, &model, &id).as_object().cloned().unwrap_or_default();
        one.retain(|k, v| k == "boost_bar" || v.as_f64() != Some(0.0));
        if let Some(p) = pi.get(&id) {
            one.insert("pi".into(), json!(round_n(*p, 2)));
        }
        if one.is_empty() { out.shift_remove(&model); } else { out.insert(model, Value::Object(one)); }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn specs_of_all_cars() {
        let t = json!({"cars": {"ks_a": {"power_hp": 100, "mass_kg": 1000, "top_speed_kmh_est": 180, "boost_bar": 0}},
                       "presets": {"a_mech_1": {"power_hp": 120, "top_speed_kmh": 200, "displacement_l": 0.0}, "a_mech_2": {"power_hp": 300}}});
        let cars = [json!({"id": "a_mech_2", "model": "ks_a"}), json!({"id": "a_mech_1", "model": "ks_a"}), json!({"id": "a_mech_10", "model": "ks_a"}),
                    json!({"id": "b_mod", "model": ""}), json!({"id": "c_mod", "model": "c"})];
        let pi = HashMap::from([("a_mech_1".to_string(), 10.178277), ("a_mech_2".to_string(), 30.0), ("c_mod".to_string(), 5.0)]);
        assert_eq!(Value::Object(by_model(&t, &cars, &pi)), json!({
            "ks_a": {"power_hp": 120, "mass_kg": 1000, "top_speed_kmh": 200, "boost_bar": 0, "hp_per_tonne": 120, "pi": 10.18},
            "c": {"pi": 5.0}}));
    }

    struct Tmp(std::path::PathBuf);

    impl Tmp {
        fn new(name: &str) -> Tmp {
            let d = crate::safefs::test_dir().join(format!("carspecs_{name}_{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&d);
            std::fs::create_dir_all(&d).unwrap();
            Tmp(d)
        }

        fn put(&self, name: &str, text: &str) -> String {
            let p = self.0.join(name);
            std::fs::write(&p, text).unwrap();
            p.to_string_lossy().into_owned()
        }

        fn listed(&self, names: &[&str]) -> Vec<Stamp> {
            stamps(&names.iter().map(|n| (if *n == "base" { String::new() } else { n.to_string() }, self.0.join(n).to_string_lossy().into_owned())).collect::<Vec<_>>())
        }
    }

    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A stand-in reader: a package's text is its one car's power.
    fn run(prev: &[Arc<Pack>], want: &[Stamp]) -> (Vec<Arc<Pack>>, Vec<String>) {
        let mut read = Vec::new();
        let out = update(prev, want, |s, lent| {
            let name = Path::new(&s.path).file_name().unwrap().to_string_lossy().into_owned();
            read.push(name.clone());
            assert_eq!(s.base, lent.is_none());
            let text = std::fs::read_to_string(&s.path).unwrap();
            assert!(text != "panic");
            let mut data = Data::default();
            if s.base {
                data.curves.insert("p.curve".into(), Entry { path: "p.curve".into(), offset: 5, size: 7 });
            } else {
                assert_eq!(lent.unwrap().1["p.curve"].offset, 5);
            }
            data.cars.insert(name, json!({"power_hp": text.parse::<i64>().ok()?}));
            Some((data, true))
        });
        (out, read)
    }

    fn cars_of(p: &[Arc<Pack>]) -> Value {
        Store::new(p.to_vec()).table["cars"].clone()
    }

    #[test]
    fn only_new_or_changed_packages_are_read() {
        let t = Tmp::new("changes");
        t.put("base", "1");
        t.put("a", "2");
        let (p, read) = run(&[], &t.listed(&["base", "a"]));
        assert_eq!(read, ["base", "a"]);
        assert!(run(&p, &t.listed(&["base", "a"])).1.is_empty());

        t.put("b", "3");
        let want = t.listed(&["base", "a", "b"]);
        assert_eq!(to_read(&p, &want), 1);
        let (p, read) = run(&p, &want);
        assert_eq!(read, ["b"]);

        t.put("a", "22");
        let (p, read) = run(&p, &t.listed(&["base", "a", "b"]));
        assert_eq!(read, ["a"]);
        assert_eq!(cars_of(&p), json!({"base": {"power_hp": 1}, "a": {"power_hp": 22}, "b": {"power_hp": 3}}));

        std::fs::remove_file(t.0.join("a")).unwrap();
        let want = t.listed(&["base", "a", "b"]);
        assert_eq!(to_read(&p, &want), 0);
        let (p, read) = run(&p, &want);
        assert!(read.is_empty());
        assert_eq!(cars_of(&p), json!({"base": {"power_hp": 1}, "b": {"power_hp": 3}}));

        t.put("base", "11");
        assert_eq!(run(&p, &t.listed(&["base", "b"])).1, ["base", "b"]);
    }

    #[test]
    fn the_same_time_and_size_elsewhere_is_another_package() {
        let t = Tmp::new("moved");
        t.put("base", "1");
        t.put("a", "2");
        let (p, _) = run(&[], &t.listed(&["base", "a"]));
        let file = std::fs::File::options().write(true).open(t.put("b", "2")).unwrap();
        file.set_modified(std::fs::metadata(t.0.join("a")).unwrap().modified().unwrap()).unwrap();
        drop(file);
        assert_eq!(run(&p, &t.listed(&["base", "b"])).1, ["b"]);
    }

    #[test]
    fn the_cache_file_brings_them_back() {
        let t = Tmp::new("cache");
        t.put("base", "1");
        t.put("a", "2");
        let want = t.listed(&["base", "a"]);
        let (p, _) = run(&[], &want);
        save(&t.0, &p);
        let back = restore(&t.0);
        assert!(Store::new(back.clone()).current(&want));
        assert_eq!(cars_of(&back), cars_of(&p));
        assert_eq!((back[0].data.curves["p.curve"].offset, back[0].data.curves["p.curve"].size), (5, 7));
        t.put("b", "3");
        assert_eq!(run(&back, &t.listed(&["base", "a", "b"])).1, ["b"]);
        std::fs::write(cache_file(&t.0), r#"{"v": 2, "cars": {}}"#).unwrap();
        assert!(restore(&t.0).is_empty());
        std::fs::write(cache_file(&t.0), "{").unwrap();
        assert!(restore(&t.0).is_empty());
    }

    #[test]
    fn an_unreadable_mod_costs_only_itself() {
        let t = Tmp::new("bad");
        for (f, text) in [("base", "1"), ("bad", "?"), ("worse", "panic"), ("good", "4")] {
            t.put(f, text);
        }
        let want = t.listed(&["base", "bad", "worse", "good"]);
        let (p, read) = run(&[], &want);
        assert_eq!(read.len(), 4);
        assert_eq!(cars_of(&p), json!({"base": {"power_hp": 1}, "good": {"power_hp": 4}}));
        assert!(Store::new(p.clone()).current(&want));
        assert!(run(&p, &want).1.is_empty());
        save(&t.0, &p);
        assert_eq!(run(&restore(&t.0), &want).1, ["bad", "worse"]);
        t.put("bad", "55");
        assert_eq!(run(&p, &t.listed(&["base", "bad", "worse", "good"])).1, ["bad"]);
    }

    #[test]
    fn nothing_read_against_an_unreadable_base_is_cached() {
        let t = Tmp::new("badbase");
        t.put("base", "x");
        t.put("a", "2");
        let p = update(&[], &t.listed(&["base", "a"]), |s, _| (!s.base).then(|| (Data::default(), true)));
        save(&t.0, &p);
        assert!(restore(&t.0).is_empty());
    }

    /// An archive of one bucket per (path, size, offset); the table is a hole.
    fn archive(path: &str, buckets: &[(&str, u32, u64)]) {
        use std::io::Write;
        let mut table = Vec::new();
        for (name, size, offset) in buckets {
            let mut b = [0u8; kspkg::BUCKET];
            b[..name.len()].copy_from_slice(name.as_bytes());
            b[240..244].copy_from_slice(&size.to_le_bytes());
            b[248..256].copy_from_slice(&offset.to_le_bytes());
            kspkg::decrypt(&mut b, 0);
            table.extend_from_slice(&b);
        }
        let mut f = File::create(path).unwrap();
        f.write_all(&[0u8; 64]).unwrap();
        f.write_all(&table).unwrap();
        f.set_len(64 + kspkg::TABLE).unwrap();
    }

    #[test]
    fn damaged_archives_do_no_harm() {
        let t = Tmp::new("archive");
        let p = t.put("m.kspkg", "not an archive");
        let s = |p: &str| Stamp { path: p.into(), size: 0, mtime: 0, base: false };
        assert!(read_pkg(&s(&p), None).unwrap().cars.is_empty());
        archive(&p, &[("content\\cars\\m\\a.car", u32::MAX, 0), ("content\\cars\\m\\a.drivetrain", 8, u64::MAX - 2),
            ("content\\cars\\m\\p.curve", 1 << 30, 0), ("content\\cars\\m\\x_mech_1.mechanicalcarpreset", 100, 64)]);
        let d = read_pkg(&s(&p), None).unwrap();
        assert!(d.cars.is_empty() && d.presets.is_empty());
        assert!(curve_index(&p).unwrap().is_empty());
        assert!(read_pkg(&s(&t.0.join("gone").to_string_lossy()), None).is_err());
        assert!(curve_points(&[0x0a, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01, 1]).is_empty());
    }
}
