//! The mods folder on the disk of the game.
//!
//! The game reads its mods from `Saved Games\ACE\mods` and nowhere else, so
//! they fill the disk of Windows even with the game on another one. Here the
//! files go to a folder beside the game, and `mods` becomes a junction (a
//! folder link of NTFS, no administrator needed) to it: the game and ACECM
//! keep using the same path.
//!
//! ⚠ These files may be the only copy. Nothing is deleted before every file
//! was read back from the new place and has the same SHA-256, and only files
//! that were copied are deleted. What an interrupted move leaves is put
//! right by `recover`.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::SystemTime;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::{backend, config, convertqueue, detect, drive, logs, procs};

/// The folder beside the game.
pub const HOME: &str = "ACECM mods";
/// What `mods` is called between the switch and its deletion.
const OLD: &str = "mods.acecm-old";
/// The files on their way back, until they take the link's place.
const NEW: &str = "mods.acecm-new";
const PART: &str = ".acecm-part";
/// Left free on the disk that takes the files.
const SPARE: u64 = 1 << 30;

static STATE: Mutex<Value> = Mutex::new(Value::Null);
static BUSY: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

struct Places {
    /// Saved Games\ACE\mods
    link: PathBuf,
    /// <game>\ACECM mods
    home: PathBuf,
}

fn places() -> Result<Places, &'static str> {
    let cfg = config::load();
    let ace = detect::find("ace_dir", false);
    let exe = backend::game_exe();
    let game = Path::new(&exe).parent().filter(|d| !exe.is_empty() && d.is_dir());
    let (false, Some(game)) = (ace.is_empty(), game) else { return Err("the game was not found") };
    let link = Path::new(&ace).join("mods");
    let own = config::get_str(&cfg, "client_mods_dir");
    if !own.is_empty() && !own.trim_end_matches(['\\', '/']).eq_ignore_ascii_case(&link.to_string_lossy()) {
        return Err("another mods folder is set in the settings");
    }
    Ok(Places { link, home: game.join(HOME) })
}

fn is_link(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink())
}

#[derive(Clone, Debug, PartialEq)]
struct Item {
    rel: PathBuf,
    size: u64,
    time: Option<SystemTime>,
}

/// Every file below `root`. ⚠ A link in it is refused: following it would
/// move, and later delete, files of another place.
fn list(root: &Path) -> Result<Vec<Item>, String> {
    let mut out = vec![];
    let mut stack = vec![PathBuf::new()];
    while let Some(d) = stack.pop() {
        let dir = root.join(&d);
        for e in std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))? {
            let e = e.map_err(|e| format!("{}: {e}", dir.display()))?;
            let ft = e.file_type().map_err(|x| format!("{}: {x}", e.path().display()))?;
            let rel = d.join(e.file_name());
            if ft.is_symlink() {
                return Err(format!("{} is a link to another place: move it out first", e.path().display()));
            }
            if ft.is_dir() {
                stack.push(rel);
            } else {
                let m = e.metadata().map_err(|x| format!("{}: {x}", e.path().display()))?;
                out.push(Item { rel, size: m.len(), time: m.modified().ok() });
            }
        }
    }
    out.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(out)
}

fn total(items: &[Item]) -> u64 {
    items.iter().map(|i| i.size).sum()
}

/// Reads all of `from`, writing it to `to` when there is one.
fn pass(from: &Path, mut to: Option<&mut std::fs::File>, stop: &dyn Fn() -> bool, step: &mut dyn FnMut(u64)) -> Result<[u8; 32], String> {
    let mut f = std::fs::File::open(from).map_err(|e| format!("{}: {e}", from.display()))?;
    let mut sha = Sha256::new();
    let mut buf = vec![0u8; 4 << 20];
    loop {
        if stop() {
            return Err("stopped".into());
        }
        let n = f.read(&mut buf).map_err(|e| format!("{}: {e}", from.display()))?;
        if n == 0 {
            return Ok(sha.finalize().into());
        }
        sha.update(&buf[..n]);
        if let Some(t) = to.as_deref_mut() {
            t.write_all(&buf[..n]).map_err(|e| format!("could not write: {e}"))?;
        }
        step(n as u64);
    }
}

/// Copies `items` and reads every copy back. `made` gets what was written, so
/// that a move that does not finish takes its own files away and no others.
/// A file that is there already is used when it is the same one.
fn copy_all(from: &Path, to: &Path, items: &[Item], made: &mut Vec<PathBuf>, stop: &dyn Fn() -> bool, step: &mut dyn FnMut(u64)) -> Result<(), String> {
    for i in items {
        let (src, dst) = (from.join(&i.rel), to.join(&i.rel));
        if dst.exists() {
            let same = std::fs::metadata(&dst).is_ok_and(|m| m.len() == i.size)
                && pass(&src, None, stop, step)? == pass(&dst, None, stop, step)?;
            if !same {
                return Err(format!("{} is already there and is another file", dst.display()));
            }
            continue;
        }
        let dir = dst.parent().unwrap_or(to);
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let mut name = dst.file_name().unwrap_or_default().to_os_string();
        name.push(PART);
        let part = dst.with_file_name(name);
        made.push(part.clone());
        let mut f = std::fs::File::create(&part).map_err(|e| format!("{}: {e}", part.display()))?;
        let sent = pass(&src, Some(&mut f), stop, step)?;
        if let Some(t) = i.time {
            let _ = f.set_modified(t);
        }
        f.sync_all().map_err(|e| format!("{}: {e}", part.display()))?;
        drop(f);
        if pass(&part, None, stop, step)? != sent {
            return Err(format!("the copy of {} is not the same as the file", i.rel.display()));
        }
        std::fs::rename(&part, &dst).map_err(|e| format!("{}: {e}", dst.display()))?;
        *made.last_mut().unwrap() = dst;
    }
    Ok(())
}

/// Deletes the files of `items`, then the folders that are empty after it.
/// What is left over (a file that came meanwhile) stays.
fn drop_all(root: &Path, items: &[Item]) -> bool {
    for i in items {
        let _ = std::fs::remove_file(root.join(&i.rel));
    }
    drop_empty(root);
    !root.exists()
}

/// (remove_dir takes a folder only when nothing is in it)
fn drop_empty(dir: &Path) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if e.file_type().is_ok_and(|t| t.is_dir()) {
            drop_empty(&e.path());
        }
    }
    let _ = std::fs::remove_dir(dir);
}

/// Takes a link away, not what is behind it.
fn unlink(p: &Path) -> std::io::Result<()> {
    if cfg!(windows) || !is_link(p) { std::fs::remove_dir(p) } else { std::fs::remove_file(p) }
}

fn undo_copies(root: &Path, made: &[PathBuf]) {
    let items: Vec<Item> = made.iter().filter_map(|p| p.strip_prefix(root).ok())
        .map(|r| Item { rel: r.to_path_buf(), size: 0, time: None }).collect();
    drop_all(root, &items);
}

fn same_files(a: &[Item], b: &[Item]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.rel == y.rel && x.size == y.size)
}

/// `link` with its files to `home`, and a junction in its place.
fn go_out(p: &Places, stop: &dyn Fn() -> bool, step: &mut dyn FnMut(u64)) -> Result<bool, String> {
    let _ = std::fs::create_dir_all(&p.link);
    let items = list(&p.link)?;
    let mut made = vec![];
    let r = std::fs::create_dir_all(&p.home).map_err(|e| format!("{}: {e}", p.home.display()))
        .and_then(|_| copy_all(&p.link, &p.home, &items, &mut made, stop, step))
        .and_then(|_| if list(&p.link)? == items { Ok(()) } else { Err("the mods folder changed meanwhile: try again".into()) })
        .and_then(|_| switch_out(p, &items));
    if let Err(e) = r {
        undo_copies(&p.home, &made);
        return Err(e);
    }
    Ok(drop_all(&p.link.with_file_name(OLD), &items))
}

fn switch_out(p: &Places, items: &[Item]) -> Result<(), String> {
    let old = p.link.with_file_name(OLD);
    if old.exists() {
        return Err(format!("{} is still there from another time", old.display()));
    }
    std::fs::rename(&p.link, &old).map_err(|e| format!("the mods folder is in use: {e}"))?;
    let r = std::fs::create_dir(&p.link).map_err(|e| e.to_string())
        .and_then(|_| junction(&p.link, &p.home))
        .and_then(|_| {
            let seen = list(&p.link)?;
            if items.iter().all(|i| seen.iter().any(|s| s.rel == i.rel && s.size == i.size)) { Ok(()) } else { Err("the files are not seen through the link".into()) }
        });
    if let Err(e) = r {
        let _ = unlink(&p.link);
        std::fs::rename(&old, &p.link).map_err(|x| format!("{e}; and {} could not get its name back: {x}", old.display()))?;
        return Err(e);
    }
    Ok(())
}

/// The files back into a real `mods` folder.
fn go_back(p: &Places, from: &Path, stop: &dyn Fn() -> bool, step: &mut dyn FnMut(u64)) -> Result<bool, String> {
    let new = p.link.with_file_name(NEW);
    let items = list(from)?;
    let mut made = vec![];
    let r = std::fs::create_dir_all(&new).map_err(|e| format!("{}: {e}", new.display()))
        .and_then(|_| copy_all(from, &new, &items, &mut made, stop, step))
        .and_then(|_| if list(from)? == items { Ok(()) } else { Err("the mods folder changed meanwhile: try again".into()) })
        .and_then(|_| if same_files(&list(&new)?, &items) { Ok(()) } else { Err(format!("{} has other files in it", new.display())) })
        .and_then(|_| if is_link(&p.link) { unlink(&p.link).map_err(|e| e.to_string()) } else { Err("the mods folder is no link".into()) })
        .and_then(|_| std::fs::rename(&new, &p.link).map_err(|e| {
            let _ = std::fs::create_dir(&p.link);
            let _ = junction(&p.link, from);
            e.to_string()
        }));
    if let Err(e) = r {
        undo_copies(&new, &made);
        return Err(e);
    }
    Ok(drop_all(from, &items))
}

/// What a move that was cut off (power, a crash) left: without `mods`, the
/// folder gets its name back.
fn recover_at(p: &Places) -> bool {
    let (old, new) = (p.link.with_file_name(OLD), p.link.with_file_name(NEW));
    let gone = std::fs::symlink_metadata(&p.link).is_err();
    let bare = !gone && !is_link(&p.link) && std::fs::read_dir(&p.link).is_ok_and(|mut d| d.next().is_none());
    if old.is_dir() && (gone || bare) {
        if bare {
            let _ = std::fs::remove_dir(&p.link);
        }
        return std::fs::rename(&old, &p.link).is_ok();
    }
    // (the link was taken away and the folder not yet named: all is in it)
    if gone && new.is_dir() {
        return std::fs::rename(&new, &p.link).is_ok();
    }
    false
}

/// At the start of ACECM: puts right what was cut off, and with no mods yet
/// and the game on another disk makes the link before the first one comes.
pub fn at_start() {
    let Ok(p) = places() else { return };
    if recover_at(&p) {
        logs::warn(format!("mods folder: {} is back after an interrupted move", p.link.display()));
    }
    if config::load().get("mods_with_game") == Some(&json!(false)) || is_link(&p.link) || !other_disk(&p) || busy_with().is_some() {
        return;
    }
    if p.link.exists() && !list(&p.link).is_ok_and(|v| v.is_empty()) {
        return;
    }
    match go_out(&p, &|| false, &mut |_| {}) {
        Ok(_) => logs::info(format!("mods folder: no mods yet, they will go to {}", p.home.display())),
        Err(e) => logs::warn(format!("mods folder: it stays where it is: {e}")),
    }
}

fn other_disk(p: &Places) -> bool {
    let (Some(ace), Some(game)) = (p.link.parent(), p.home.parent()) else { return false };
    match (volume(ace), volume(game)) {
        (Some(a), Some(b)) => a.root != b.root && a.links && b.links,
        _ => false,
    }
}

fn busy_with() -> Option<&'static str> {
    if procs::game_running() || drive::on_its_way() {
        Some("close the game first")
    } else if convertqueue::active() || crate::convert::status()["state"] == "running" {
        Some("a conversion is running: wait for it to finish")
    } else if crate::compress::status()["active"] == true {
        Some("the mods folder is being compressed: wait for it to finish")
    } else {
        None
    }
}

/// For the settings page.
pub fn status() -> Value {
    let job = job();
    let p = match places() {
        Ok(p) => p,
        Err(e) => return json!({"ok": true, "can": false, "why": e, "job": job}),
    };
    let linked = is_link(&p.link).then(|| std::fs::read_link(&p.link).unwrap_or_default());
    let show = |d: &Path| d.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    // (busy: the folder is half here and half there)
    let items = if job["active"] == true { vec![] } else { list(&p.link).unwrap_or_default() };
    let old = p.link.with_file_name(OLD);
    json!({"ok": true, "can": linked.is_some() || other_disk(&p), "path": show(&p.link), "linked": linked.as_deref().map(show),
           "home": show(&p.home), "files": items.len(), "bytes": total(&items),
           "free": volume(if linked.is_some() { p.link.parent() } else { p.home.parent() }.unwrap_or(&p.home)).map(|v| v.free),
           "left": if old.is_dir() { json!(show(&old)) } else { Value::Null }, "job": job})
}

pub fn job() -> Value {
    STATE.lock().unwrap().clone()
}

pub fn cancel() -> Value {
    STOP.store(true, Ordering::SeqCst);
    json!({"ok": true})
}

/// {back: true}: to the disk of Windows again.
pub fn start(body: &Value) -> Value {
    let no = |e: &str| json!({"ok": false, "error": e});
    let back = body["back"] == true;
    let p = match places() { Ok(p) => p, Err(e) => return no(e) };
    if let Some(e) = busy_with() {
        return no(e);
    }
    let linked = is_link(&p.link);
    if back != linked {
        return no(if back { "the mods are already in the folder of the game's saves" } else { "the mods are already with the game" });
    }
    if !back && !other_disk(&p) {
        return no("the game is on the same disk, or one of the disks takes no folder links");
    }
    let from = if back { match std::fs::read_link(&p.link) { Ok(t) => t, Err(e) => return no(&e.to_string()) } } else { p.link.clone() };
    let items = match list(&from) { Ok(i) => i, Err(e) => return no(&e) };
    let bytes = total(&items);
    let to = if back { p.link.parent() } else { p.home.parent() }.unwrap_or(&p.home);
    let free = volume(to).map_or(0, |v| v.free);
    if free < bytes + SPARE {
        return json!({"ok": false, "error": "not enough free space", "need": bytes + SPARE, "free": free});
    }
    if BUSY.swap(true, Ordering::SeqCst) {
        return no("already running");
    }
    STOP.store(false, Ordering::SeqCst);
    // (every byte is read or written once, and read again)
    let all = bytes * 2;
    *STATE.lock().unwrap() = json!({"active": true, "back": back, "done": 0, "total": all, "bytes": bytes});
    std::thread::spawn(move || {
        let mut done = 0u64;
        let mut step = |n: u64| {
            done += n;
            STATE.lock().unwrap()["done"] = json!(done.min(all));
        };
        let stop = || STOP.load(Ordering::SeqCst);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| if back { go_back(&p, &from, &stop, &mut step) } else { go_out(&p, &stop, &mut step) }))
            .unwrap_or_else(|_| Err("it stopped with an error".into()));
        let end = match r {
            Ok(clean) => {
                logs::info(format!("mods folder: {bytes} bytes now {}", if back { "back in the saves folder" } else { "beside the game" }));
                // (who brings them back does not want it done again)
                let _ = config::save(&json!({"mods_with_game": !back}));
                crate::compress::forget();
                json!({"active": false, "ok": true, "back": back, "bytes": bytes, "clean": clean})
            }
            Err(e) => {
                logs::warn(format!("mods folder: not moved: {e}"));
                json!({"active": false, "ok": false, "back": back, "error": e})
            }
        };
        *STATE.lock().unwrap() = end;
        BUSY.store(false, Ordering::SeqCst);
    });
    json!({"ok": true, "started": true})
}

struct Volume {
    root: String,
    free: u64,
    /// a disk of this PC whose file system has junctions
    links: bool,
}

#[cfg(windows)]
fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.encode_wide().chain(Some(0)).collect()
}

#[cfg(windows)]
fn volume(p: &Path) -> Option<Volume> {
    use windows_sys::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetVolumeInformationW, GetVolumePathNameW};
    let (path, mut root) = (wide(p.as_os_str()), [0u16; 512]);
    let text = |b: &[u16]| String::from_utf16_lossy(&b[..b.iter().position(|c| *c == 0).unwrap_or(b.len())]);
    unsafe {
        if GetVolumePathNameW(path.as_ptr(), root.as_mut_ptr(), root.len() as u32) == 0 {
            return None;
        }
        let mut free = 0u64;
        if GetDiskFreeSpaceExW(root.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) == 0 {
            return None;
        }
        let (mut flags, mut fs) = (0u32, [0u16; 64]);
        let known = GetVolumeInformationW(root.as_ptr(), std::ptr::null_mut(), 0, std::ptr::null_mut(), std::ptr::null_mut(), &mut flags, fs.as_mut_ptr(), fs.len() as u32) != 0;
        // DRIVE_FIXED, FILE_SUPPORTS_REPARSE_POINTS
        Some(Volume { root: text(&root).to_uppercase(), free, links: known && GetDriveTypeW(root.as_ptr()) == 3 && flags & 0x80 != 0 })
    }
}

#[cfg(not(windows))]
fn volume(_p: &Path) -> Option<Volume> {
    None
}

/// The buffer of a mount point: header, then both names with their zeros.
fn reparse(target: &str) -> Vec<u8> {
    let sub: Vec<u16> = format!(r"\??\{target}").encode_utf16().collect();
    let print: Vec<u16> = target.encode_utf16().collect();
    let (s, p) = ((sub.len() * 2) as u16, (print.len() * 2) as u16);
    let mut b = 0xA000_0003u32.to_le_bytes().to_vec();
    for v in [8 + s + 2 + p + 2, 0, 0, s, s + 2, p] {
        b.extend(v.to_le_bytes());
    }
    for name in [sub, print] {
        b.extend(name.iter().chain(&[0]).flat_map(|c| c.to_le_bytes()));
    }
    b
}

/// Makes the empty folder `at` a junction to `target`.
#[cfg(windows)]
fn junction(at: &Path, target: &Path) -> Result<(), String> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, OPEN_EXISTING};
    use windows_sys::Win32::System::IO::DeviceIoControl;
    const GENERIC_WRITE: u32 = 0x4000_0000;
    const FSCTL_SET_REPARSE_POINT: u32 = 0x0009_00A4;
    let target = std::path::absolute(target).map_err(|e| e.to_string())?.to_string_lossy().trim_start_matches(r"\\?\").replace('/', "\\");
    if target.len() > 1000 {
        return Err("the path is too long".into());
    }
    let (buf, path, mut got) = (reparse(&target), wide(at.as_os_str()), 0u32);
    unsafe {
        let h = CreateFileW(path.as_ptr(), GENERIC_WRITE, 0, std::ptr::null(), OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, std::ptr::null_mut());
        if h == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let ok = DeviceIoControl(h, FSCTL_SET_REPARSE_POINT, buf.as_ptr().cast(), buf.len() as u32, std::ptr::null_mut(), 0, &mut got, std::ptr::null_mut());
        let e = std::io::Error::last_os_error();
        CloseHandle(h);
        if ok == 0 { Err(format!("the folder link could not be made: {e}")) } else { Ok(()) }
    }
}

#[cfg(not(windows))]
fn junction(at: &Path, target: &Path) -> Result<(), String> {
    std::fs::remove_dir(at).and_then(|_| std::os::unix::fs::symlink(target, at)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = unlink(&self.0.join("ACE").join("mods"));
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn at(name: &str) -> (Tmp, Places) {
        let d = std::env::temp_dir().join(format!("acecm-modshome-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = Places { link: d.join("ACE").join("mods"), home: d.join("El juego & más").join(HOME) };
        std::fs::create_dir_all(p.link.join("content").join("tracks")).unwrap();
        std::fs::create_dir_all(p.home.parent().unwrap()).unwrap();
        std::fs::write(p.link.join("a.kspkg"), vec![7u8; 5 << 20]).unwrap();
        std::fs::write(p.link.join("a.json"), b"{}").unwrap();
        std::fs::write(p.link.join("content").join("tracks").join("t.bin"), b"track").unwrap();
        (Tmp(d), p)
    }

    #[test]
    fn there_and_back() {
        let (_t, p) = at("round");
        let was = list(&p.link).unwrap();
        let mut seen = 0;
        assert_eq!(go_out(&p, &|| false, &mut |n| seen += n), Ok(true));
        assert_eq!(seen, 2 * total(&was));
        assert!(is_link(&p.link) && !p.link.with_file_name(OLD).exists());
        assert!(same_files(&list(&p.home).unwrap(), &was) && same_files(&list(&p.link).unwrap(), &was));
        // a mod installed now is written beside the game
        std::fs::write(p.link.join("b.kspkg"), b"new").unwrap();
        assert_eq!(std::fs::read(p.home.join("b.kspkg")).unwrap(), b"new");
        let from = std::fs::read_link(&p.link).unwrap();
        assert_eq!(go_back(&p, &from, &|| false, &mut |_| {}), Ok(true));
        assert!(!is_link(&p.link) && !p.home.exists() && !p.link.with_file_name(NEW).exists());
        assert_eq!(list(&p.link).unwrap().len(), was.len() + 1);
    }

    #[test]
    fn nothing_is_lost_when_it_stops() {
        let (_t, p) = at("stop");
        let was = list(&p.link).unwrap();
        let n = std::cell::Cell::new(0);
        assert!(go_out(&p, &|| { n.set(n.get() + 1); n.get() > 3 }, &mut |_| {}).is_err());
        assert_eq!(list(&p.link).unwrap(), was);
        assert!(!is_link(&p.link) && !p.home.exists());
    }

    #[test]
    fn another_file_with_the_same_name_stays() {
        let (_t, p) = at("other");
        std::fs::create_dir_all(&p.home).unwrap();
        std::fs::write(p.home.join("a.json"), b"[]").unwrap();
        let was = list(&p.link).unwrap();
        assert!(go_out(&p, &|| false, &mut |_| {}).unwrap_err().contains("another file"));
        assert_eq!(std::fs::read(p.home.join("a.json")).unwrap(), b"[]");
        assert_eq!(list(&p.link).unwrap(), was);
        // the same one is taken as it is
        std::fs::write(p.home.join("a.json"), b"{}").unwrap();
        assert_eq!(go_out(&p, &|| false, &mut |_| {}), Ok(true));
    }

    #[test]
    fn a_move_that_was_cut_off() {
        let (_t, p) = at("cut");
        let old = p.link.with_file_name(OLD);
        std::fs::rename(&p.link, &old).unwrap();
        assert!(recover_at(&p) && p.link.join("a.kspkg").is_file());
        std::fs::rename(&p.link, &old).unwrap();
        std::fs::create_dir(&p.link).unwrap();
        assert!(recover_at(&p) && p.link.join("a.kspkg").is_file());
        // with files in both nothing is touched
        std::fs::create_dir(&old).unwrap();
        assert!(!recover_at(&p) && old.exists());
    }

    #[test]
    fn the_buffer_of_a_link() {
        let b = reparse(r"D:\x");
        assert_eq!(b.len(), 16 + (8 + 1 + 4 + 1) * 2);
        assert_eq!((&b[4..6], &b[8..16]), (&(b.len() as u16 - 8).to_le_bytes()[..], &[0, 0, 16, 0, 18, 0, 8, 0][..]));
    }
}
#[cfg(all(test, windows))]
mod discos {
    use super::*;
    #[test]
    fn volumes_and_windows_sees_a_junction() {
        for d in [r"C:\Users", r"D:\", r"C:\no\existe"] {
            let v = volume(Path::new(d));
            println!("{d}: {:?}", v.map(|v| (v.root, v.free >> 30, v.links)));
        }
        assert!(volume(Path::new(r"C:\Users")).unwrap().links);
        let d = std::env::temp_dir().join("acecm-dir & x");
        let _ = std::fs::remove_dir_all(&d);
        let (a, b) = (d.join("mods"), if Path::new(r"D:\").is_dir() { PathBuf::from(r"D:\acecm prueba & más") } else { d.join("b") });
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(b.join("x.txt"), b"hola").unwrap();
        junction(&a, &b).unwrap();
        println!("{:?}", std::fs::read_link(&a));
        let o = std::process::Command::new("cmd").args(["/c", "dir", "/a"]).current_dir(&d).output().unwrap();
        let s = String::from_utf8_lossy(&o.stdout).to_string();
        println!("{s}");
        assert!(s.contains("<JUNCTION>"));
        assert_eq!(std::fs::read(a.join("x.txt")).unwrap(), b"hola");
        // moving between disks for real
        let p = Places { link: d.join("ACE").join("mods"), home: b.join("juego").join(HOME) };
        std::fs::create_dir_all(p.link.join("vacia")).unwrap();
        std::fs::create_dir_all(p.home.parent().unwrap()).unwrap();
        std::fs::write(p.link.join("a.kspkg"), vec![1u8; 9 << 20]).unwrap();
        println!("other disk: {}", other_disk(&p));
        assert_eq!(go_out(&p, &|| false, &mut |_| {}), Ok(true));
        let from = std::fs::read_link(&p.link).unwrap();
        assert_eq!(go_back(&p, &from, &|| false, &mut |_| {}), Ok(true));
        assert_eq!(std::fs::metadata(p.link.join("a.kspkg")).unwrap().len(), 9 << 20);
        unlink(&a).unwrap();
        assert!(b.join("x.txt").is_file());
    }
}
