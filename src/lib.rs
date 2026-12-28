#![allow(dead_code)]
macro_rules! nop { ($($n:ident),*) => { $(pub fn $n(s: String) { let _ = s; })* } }
pub mod logs { nop!(info, warn); }
pub mod config { use serde_json::*; pub fn load() -> Map<String,Value> { Map::new() } pub fn get_str(_:&Map<String,Value>,_:&str)->String{String::new()} pub fn save(_:&Value)->std::io::Result<Value>{Ok(Value::Null)} }
pub mod detect { pub fn find(_:&str,_:bool)->String{String::new()} }
pub mod backend { pub fn game_exe()->String{String::new()} }
pub mod procs { pub fn game_running()->bool{false} }
pub mod drive { pub fn on_its_way()->bool{false} }
pub mod convertqueue { pub fn active()->bool{false} }
pub mod convert { pub fn status()->serde_json::Value{serde_json::Value::Null} }
pub mod compress { pub fn status()->serde_json::Value{serde_json::Value::Null} pub fn forget(){} }

pub mod modshome;
