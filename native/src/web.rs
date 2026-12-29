//! The web server the page talks to, and the UI's own files (acecm/web).
//!
//! ⚠ The files are served to anyone: the page has to LOAD before it can ask a
//! remote viewer for a token. They carry no secrets; /api/ stays gated.

use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};

use axum::extract::{ConnectInfo, Request};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;

fn web_dir() -> PathBuf {
    if let Ok(w) = std::env::var("ACECM_WEB") {
        return PathBuf::from(w);
    }
    crate::bundle::web_dir()
}

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Only plain relative names: no `..`, no drive or root, nothing that can
/// step outside the web folder.
fn safe_rel(rel: &str) -> Option<PathBuf> {
    let p = Path::new(rel);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if out.as_os_str().is_empty() { None } else { Some(out) }
}

/// The style sheets and scripts index.html takes from its own folder: where
/// the name stands in the text, and the file.
fn linked(raw: &str, web: &Path) -> Vec<(std::ops::Range<usize>, PathBuf)> {
    let re = regex_lite::Regex::new(r#"\s(?:href|src)=["']([A-Za-z0-9._/-]+\.(?:css|js))["']"#).unwrap();
    re.captures_iter(raw).filter_map(|c| {
        let m = c.get(1)?;
        let f = web.join(safe_rel(m.as_str().strip_prefix('/').unwrap_or(m.as_str()))?);
        f.is_file().then_some((m.range(), f))
    }).collect()
}

/// Names the UI files by what is IN them, so the browser may keep them (and
/// their compiled code) between starts and still never paints an old one.
fn cache_tag(web: &Path, links: &[(std::ops::Range<usize>, PathBuf)]) -> String {
    let mut files: Vec<&PathBuf> = links.iter().map(|(_, f)| f).collect();
    files.sort();
    files.dedup();
    let mut h = sha1_smol::Sha1::new();
    for f in files {
        h.update(f.strip_prefix(web).unwrap_or(f).to_string_lossy().as_bytes());
        h.update(&std::fs::read(f).unwrap_or_default());
    }
    h.digest().to_string()[..16].to_string()
}

const UI_LANGUAGES: &[&str] = &[
    "de", "es-ES", "es-419", "fr", "it", "ja", "ko", "pl", "pt-BR", "ru", "tr", "zh-CN", "zh-TW",
];

fn apply_preferences(html: String, c: &serde_json::Map<String, serde_json::Value>) -> String {
    // ⚠ kept in config, not only localStorage: an update wipes the webview
    // profile. Injected before first paint so there is no flash of default.
    let t = c.get("ui_theme").and_then(|v| v.as_str()).unwrap_or("").trim();
    let theme: String = t.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24).collect();
    // Only a known language may supply a script URL. English is built in.
    let lang = c.get("ui_language").and_then(|v| v.as_str())
        .filter(|s| UI_LANGUAGES.contains(s)).unwrap_or("en");
    let script = if lang == "en" { String::new() } else {
        format!(r#"<script src="/locales/{lang}.js"></script>"#)
    };
    html.replace("__ACECM_THEME__", &theme)
        .replace("<!-- locale -->", &script)
        .replace(r#"<html lang="en">"#, &format!(r#"<html lang="{lang}">"#))
}

#[test]
fn ui_language_is_allowlisted_and_keeps_the_theme() {
    let mut cfg = crate::config::defaults();
    cfg.insert("ui_theme".into(), serde_json::json!("blue"));
    let html = include_str!("../../acecm/web/index.html");
    for asset in ["web/fonts/PretendardVariable.woff2", "web/fonts/OFL.txt"] {
        assert!(crate::bundle::FILES.iter().any(|f| f.0 == asset && f.2 > 0));
    }
    for value in UI_LANGUAGES.iter().copied().chain(["en", "unknown", "../escape"]) {
        let expected = if UI_LANGUAGES.contains(&value) { value } else { "en" };
        cfg.insert("ui_language".into(), serde_json::json!(value));
        let page = apply_preferences(html.to_owned(), &cfg);
        assert!(page.contains(&format!(r#"<html lang="{expected}">"#)));
        assert!(page.contains("var name = 'blue'"));
        if expected == "en" {
            assert!(!page.contains("/locales/"));
        } else {
            let src = format!("/locales/{expected}.js");
            assert!(page.contains(&src));
            assert!(crate::bundle::FILES.iter().any(|f| f.0 == format!("web{src}")));
        }
    }
}

fn index_html(raw: &str, web: &Path) -> String {
    // (first, so that the language file gets its version as well)
    let raw = &apply_preferences(raw.to_owned(), &crate::config::load());
    let links = linked(raw, web);
    let tag = cache_tag(web, &links);
    let mut out = String::with_capacity(raw.len() + 1024);
    let mut done = 0;
    for (r, _) in links {
        out.push_str(&raw[done..r.end]);
        out.push_str("?v=");
        out.push_str(&tag);
        done = r.end;
    }
    out.push_str(&raw[done..]);
    out
}

/// What a page of ours may load and run: its own files, and the scripts that
/// stand in it as it is served.
/// ⚠ The browser hashes them after turning every line end into \n.
fn policy(page: &str) -> String {
    use base64::Engine;
    use sha2::Digest;
    let re = regex_lite::Regex::new(r"(?is)<script(\s[^>]*)?>(.*?)</script\s*>").unwrap();
    let src = regex_lite::Regex::new(r"(?i)\ssrc\s*=").unwrap();
    let page = page.replace("\r\n", "\n").replace('\r', "\n");
    let mut own = String::new();
    for c in re.captures_iter(&page).filter(|c| !c.get(1).is_some_and(|a| src.is_match(a.as_str()))) {
        own.push_str(&format!(" 'sha256-{}'", base64::engine::general_purpose::STANDARD.encode(sha2::Sha256::digest(c[2].as_bytes()))));
    }
    format!("default-src 'self'; script-src 'self'{own}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; \
        connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
}

pub fn serve(path: &str, query: &str) -> Response {
    let rel = match path {
        "/" | "" => "index.html",
        p => p.trim_start_matches('/'),
    };
    let web = web_dir();
    let Some(rel) = safe_rel(rel) else { return StatusCode::NOT_FOUND.into_response() };
    let full = web.join(&rel);
    let Ok(bytes) = std::fs::read(&full) else { return StatusCode::NOT_FOUND.into_response() };
    // ⚠ kept only under the name index.html gave it (?v=<what is in it>)
    let keep = if query.starts_with("v=") { "max-age=31536000, immutable" } else { "no-store" };
    let kind = mime(&full);
    if !kind.starts_with("text/html") {
        return ([(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, keep)], bytes).into_response();
    }
    let raw = String::from_utf8_lossy(&bytes);
    let page = if rel == Path::new("index.html") { index_html(&raw, &web) } else { raw.into_owned() };
    ([(header::CONTENT_TYPE, kind.to_string()), (header::CACHE_CONTROL, keep.to_string()), (header::CONTENT_SECURITY_POLICY, policy(&page))], page)
        .into_response()
}

/// Every request: the API under /api/, a file of the UI otherwise.
async fn answer(ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response {
    let path = req.uri().path();
    let get = req.method() == Method::GET || req.method() == Method::HEAD;
    let mut r = if path.starts_with("/api/") {
        crate::api::handle(peer.ip(), req).await
    } else if get {
        serve(path, req.uri().query().unwrap_or(""))
    } else {
        StatusCode::NOT_FOUND.into_response()
    };
    r.headers_mut().insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    r
}

/// Serves until the app quits.
pub async fn run(listener: tokio::net::TcpListener) {
    let app = Router::new().fallback(answer).into_make_service_with_connect_info::<SocketAddr>();
    if let Err(e) = axum::serve(listener, app).await {
        eprintln!("http server stopped: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_linked_file_gets_its_version() {
        let web = crate::safefs::test_dir().join(format!("web_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&web);
        std::fs::create_dir_all(web.join("js")).unwrap();
        for f in ["style.css", "new.css", "js/a.js", "js/unused.js"] {
            std::fs::write(web.join(f), f).unwrap();
        }
        let raw = r#"<link rel="stylesheet" href="/style.css"><link href="new.css"><script src="/js/a.js"></script><script src="/gone.js"></script><script src="//cdn/a.js"></script><script src="/../a.js"></script><script src="https://x/a.js"></script><b>é</b>"#;
        let page = |f: &str, text: &str| { std::fs::write(web.join(f), text).unwrap(); index_html(raw, &web) };
        let tag = |s: &str| s.split("?v=").nth(1).unwrap()[..16].to_string();
        let a = page("style.css", "1");
        let t = tag(&a);
        assert_eq!(a, raw.replace("/style.css", &format!("/style.css?v={t}")).replace("new.css", &format!("new.css?v={t}")).replace("/js/a.js", &format!("/js/a.js?v={t}")));
        let b = tag(&page("new.css", "2"));
        let c = tag(&page("js/a.js", "3"));
        assert!(t != b && b != c && c == tag(&page("js/unused.js", "4")));
        let _ = std::fs::remove_dir_all(&web);
    }

    #[test]
    fn only_its_own_scripts_run() {
        // printf 'a()\nb()' | openssl dgst -sha256 -binary | base64
        const H: &str = "'sha256-ibDq25dfxIOXFsZCi7JYnQkIbM0rgaCZ1K4jOsB5hdI='";
        let one = policy("<script>a()\nb()</script>");
        assert!(one.contains(&format!("script-src 'self' {H};")), "{one}");
        assert!(!one.contains("script-src 'self' 'unsafe-inline'") && one.contains("connect-src 'self';"));
        assert_eq!(policy("<script>a()\r\nb()</script>"), one);
        assert_eq!(policy("<SCRIPT type=\"text/javascript\">a()\nb()</SCRIPT ><script src=\"/js/a.js\"></script>"), one);
        assert!(policy("<p>no script</p><script src='x.js'></script>").contains("script-src 'self';"));
        assert_eq!(policy("<script>a</script><script>b</script>").matches("'sha256-").count(), 2);
    }

    /// Nothing the page links stays without a version.
    #[test]
    fn the_page_itself() {
        let web = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("acecm").join("web");
        let raw = std::fs::read_to_string(web.join("index.html")).unwrap();
        let out = index_html(&raw, &web);
        assert!(!out.contains(".js\"") && !out.contains(".css\""));
        assert!(out.matches("?v=").count() >= 4);
        assert!(!out.contains("__ACECM_THEME__"));
        assert_eq!(policy(&out).matches("'sha256-").count(), out.matches("<script>").count());
        for on in [" onclick=", " onerror=", " onload=", "javascript:"] {
            assert!(!out.contains(on), "{on}");
        }
    }
}
