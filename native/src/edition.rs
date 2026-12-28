//! Which edition this build is.
//!
//! The normal build is ACECM. Built with `--features dev-edition` it is
//! "ACECM Dev": the same app installed and run BESIDE the normal one without
//! touching it - its own install folder, data folder, port and shortcuts, and
//! no self-updater (an update would replace it with the release build). It is
//! how a release candidate is tried on a real machine before it ships.

#[cfg(not(feature = "dev-edition"))]
mod ids {
    pub const APP: &str = "ACECM";
    pub const TITLE: &str = "ACECM";
    pub const ROOT: &str = "ACECM";
    pub const PORT: u16 = 8092;
    pub const LISTEN: &str = "0.0.0.0";
}

#[cfg(feature = "dev-edition")]
mod ids {
    pub const APP: &str = "ACECM-Dev";
    pub const TITLE: &str = "ACECM Dev";
    pub const ROOT: &str = "ACECM-Dev";
    pub const PORT: u16 = 8292;
    pub const LISTEN: &str = "127.0.0.1";
}

/// install folder + exe + shortcut name
pub const APP: &str = ids::APP;
/// window / message box title
pub const TITLE: &str = ids::TITLE;
/// %LOCALAPPDATA%\<ROOT>: config.json, data\, logs
pub const ROOT: &str = ids::ROOT;
/// the UI port
pub const PORT: u16 = ids::PORT;
/// where the UI port listens when Settings names nothing: a build being tried
/// out answers this PC only
pub const LISTEN: &str = ids::LISTEN;
/// the normal ACECM's data folder - a dev build's first-run settings are
/// seeded from it
pub const MAIN_ROOT: &str = "ACECM";

/// Is this the side-by-side development build?
pub const fn is_dev() -> bool {
    cfg!(feature = "dev-edition")
}

type Settings = serde_json::Map<String, serde_json::Value>;

/// In the settings once a dev build has closed itself to the network. After
/// that, `listen` is what the user wrote.
const CLOSED: &str = "dev_this_pc_only";

/// A dev build does not take over an ACECM open to the whole network: this PC
/// only. (An address the user named stays.)
fn close(v: &mut Settings) {
    let l = v.get("listen").and_then(|l| l.as_str()).unwrap_or("").trim().to_string();
    if ["", "0.0.0.0", "::", "[::]"].contains(&l.as_str()) {
        v.insert("listen".into(), "127.0.0.1".into());
    }
    v.insert(CLOSED.into(), true.into());
}

fn from_main(mut v: Settings) -> Settings {
    for k in ["update_repo", "update_url", "update_token", "remote_admin", "admin_token"] {
        v.remove(k);
    }
    v.insert("ui_port".into(), PORT.into());
    close(&mut v);
    v
}

/// The settings of an earlier dev build, which took `listen` from the normal
/// ACECM as it was. None: nothing to change.
fn of_earlier_dev(mut v: Settings) -> Option<Settings> {
    if v.contains_key(CLOSED) {
        return None;
    }
    close(&mut v);
    Some(v)
}

fn read(p: &std::path::Path) -> Option<Settings> {
    let b = std::fs::read(p).ok()?;
    serde_json::from_slice(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b)).ok()
}

/// Dev build, first run: start from the normal ACECM's settings (game paths,
/// mods folders, theme) with our own port, for this PC only, and no update
/// source.
pub fn seed_config() {
    if !is_dev() || std::env::var("ACECM_ROOT").is_ok() {
        return;
    }
    let root = crate::paths::root();
    let cfg = root.join("config.json");
    let v = if cfg.exists() {
        // (one that does not parse is left for config.rs to report)
        read(&cfg).and_then(of_earlier_dev)
    } else {
        let main = std::env::var("LOCALAPPDATA").map(std::path::PathBuf::from).unwrap_or_default().join(MAIN_ROOT).join("config.json");
        Some(from_main(read(&main).unwrap_or_default()))
    };
    let Some(v) = v else { return };
    let _ = std::fs::create_dir_all(&root);
    let _ = crate::safefs::write_atomic(&cfg, serde_json::to_string_pretty(&v).unwrap_or_default().as_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn set(v: serde_json::Value) -> Settings {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn a_dev_build_answers_this_pc_only() {
        for (listen, want) in [(json!(null), "127.0.0.1"), (json!("0.0.0.0"), "127.0.0.1"), (json!(" 0.0.0.0 "), "127.0.0.1"), (json!("::"), "127.0.0.1"),
            (json!("192.168.1.4"), "192.168.1.4"), (json!("127.0.0.1"), "127.0.0.1")] {
            let v = from_main(set(json!({"listen": listen, "game_dir": "D:\\evo", "remote_admin": true, "update_token": "x", "ui_port": 1})));
            assert_eq!((v["listen"].as_str(), v["ui_port"].as_u64(), v["game_dir"].as_str()), (Some(want), Some(PORT as u64), Some("D:\\evo")));
            assert!(!v.contains_key("remote_admin") && !v.contains_key("update_token"));
        }
        assert_eq!(from_main(Settings::new())["listen"], "127.0.0.1");
    }

    #[test]
    fn what_the_user_opens_later_stays_open() {
        let v = of_earlier_dev(set(json!({"listen": "0.0.0.0", "ui_theme": "red", "remote_admin": true}))).unwrap();
        assert!(v["listen"] == "127.0.0.1" && v["ui_theme"] == "red" && v["remote_admin"] == true);
        let mut v = v;
        v["listen"] = json!("0.0.0.0");
        assert!(of_earlier_dev(v).is_none());
    }

    #[test]
    fn the_default_of_each_edition() {
        assert_eq!(crate::config::defaults()["listen"], if is_dev() { "127.0.0.1" } else { "0.0.0.0" });
    }
}
