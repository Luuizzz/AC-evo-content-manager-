//! Del trabajo a la carpeta de mods del juego, y de vuelta.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use crate::kept::{self, Card, FILES};
use crate::runner::Runner;
use crate::store::Past;
use crate::system::{self, Places};

const CAMERAS: [&str; 2] = ["CarCameras.carcamerausersettings", "CarMirrors.carmirrorsusersettings"];
/// Lo que se deja siempre libre en el disco.
const SPARE: u64 = 1 << 30;
/// Copias de las cámaras guardadas que se conservan.
const CAMERA_COPIES: usize = 10;

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// ¿Quién ocupa un identificador en la carpeta de mods?
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    Nobody,
    /// Una conversión anterior del mismo coche.
    Same,
    Other,
}

pub fn owner(mods: &Path, id: &str, folder: &str) -> Owner {
    if !mods.join(format!("{id}.kspkg")).is_file() {
        return Owner::Nobody;
    }
    if source(&mods.join(format!("{id}.json"))).is_some_and(|s| s.eq_ignore_ascii_case(folder)) { Owner::Same } else { Owner::Other }
}

/// El coche de Assetto Corsa del que salió un mod, según su json. Solo lo llevan las conversiones.
fn source(json: &Path) -> Option<String> {
    let value: Value = serde_json::from_slice(&fs::read(json).ok()?).ok()?;
    value["cars"][0]["aceconv_source"].as_str().map(str::to_owned)
}

/// Falta de espacio, dicho en palabras.
pub fn room(dir: &Path, needed: u64) -> Result<(), String> {
    match system::free_space(dir) {
        Some(free) if free < needed + SPARE => {
            let gb = |b: u64| b as f64 / (1_u64 << 30) as f64;
            Err(format!("Faltan {:.1} GB libres en el disco de {}", gb(needed + SPARE - free), dir.display()))
        }
        _ => Ok(()),
    }
}

/// Un archivo del mod mientras entra (`nuevo`) o sale (`viejo`). El juego solo mira los .kspkg.
fn temp(mods: &Path, id: &str, ext: &str, tag: &str) -> PathBuf {
    mods.join(format!("{id}.{ext}.{tag}.tmp"))
}

fn clean(mods: &Path, id: &str, tag: &str) {
    FILES.iter().for_each(|x| drop(fs::remove_file(temp(mods, id, x, tag))));
}

/// Cambia el mod instalado por los archivos `nuevo`, o por nada si no los hay, y guarda el que estaba.
/// Si algo falla, todo queda como antes: nunca hay un paquete de una versión con el json de otra.
fn swap(places: &Places, id: &str, folder: &str, past: Option<Past>) -> Result<(), String> {
    let mods = places.mods();
    let live = |ext: &str| mods.join(format!("{id}.{ext}"));
    let aside = |ext: &str| temp(&mods, id, ext, "viejo");
    let fresh = |ext: &str| temp(&mods, id, ext, "nuevo");
    if aside("kspkg").is_file() && !settle(places, id) {
        return Err(format!("Quedó un cambio a medias en {} y no pude guardar el mod anterior. Libera espacio e inténtalo otra vez", mods.display()));
    }
    let before = owner(&mods, id, folder);
    let fail = |path: &Path, e: std::io::Error| format!("No pude reemplazar {}: {e}. Cierra el juego e inténtalo otra vez", path.display());
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    let change = || -> Result<(), String> {
        let mut go = |from: PathBuf, to: PathBuf| -> Result<(), String> {
            if from.is_file() {
                fs::rename(&from, &to).map_err(|e| fail(if tag_out(&to) { &from } else { &to }, e))?;
                moved.push((from, to));
            }
            Ok(())
        };
        // El paquete sale el primero, porque es el que el juego puede tener abierto, y entra el último.
        for ext in FILES {
            go(live(ext), aside(ext))?;
        }
        if before != Owner::Nobody && !aside("json").is_file() {
            // Un json vacío dice que el anterior no tenía, por si esto se corta antes de terminar.
            fs::write(aside("json"), "").map_err(|e| fail(&aside("json"), e))?;
        }
        for ext in FILES.into_iter().rev() {
            go(fresh(ext), live(ext))?;
        }
        // Una conversión se puede repetir. El mod de otra persona no: ese es el que se conserva.
        let foreign = kept::card(places, id).is_some_and(|c| !c.own);
        if before == Owner::Nobody || (before == Owner::Same && foreign) {
            return Ok(());
        }
        let own = before == Owner::Same;
        kept::keep(places, id, &aside, Card { own, at: now(), seal: String::new(), past: past.filter(|_| own) })
    };
    let done = change();
    if done.is_err() {
        let undone = moved.iter().rev().filter(|(from, to)| fs::rename(to, from).is_err()).count() == 0;
        if undone {
            clean(&mods, id, "viejo");
        }
        // Lo que no se pudo deshacer sigue en disco, y se ordena en el próximo intento o al abrir la app.
        return done.map_err(|e| if undone { e } else { format!("{e}. Tampoco pude dejarlo como estaba: cierra el juego y vuelve a abrir la app") });
    }
    clean(&mods, id, "viejo");
    Ok(())
}

fn tag_out(path: &Path) -> bool {
    path.to_string_lossy().ends_with(".viejo.tmp")
}

/// Termina o deshace un cambio cortado. Devuelve `false` si el mod anterior sigue sin estar a salvo.
fn settle(places: &Places, id: &str) -> bool {
    let mods = places.mods();
    let aside = |ext: &str| temp(&mods, id, ext, "viejo");
    let live = |ext: &str| mods.join(format!("{id}.{ext}"));
    if !live("kspkg").is_file() {
        // El nuevo no llegó a entrar: vuelve el anterior, con su json o sin ninguno.
        if aside("json").metadata().is_ok_and(|m| m.len() == 0) {
            let _ = fs::remove_file(live("json"));
            let _ = fs::remove_file(aside("json"));
        }
        return (!aside("json").is_file() || fs::rename(aside("json"), live("json")).is_ok())
            && fs::rename(aside("kspkg"), live("kspkg")).is_ok();
    }
    // El nuevo ya está dentro. El anterior solo se borra si ya está guardado, o si es una conversión
    // y lo guardado es de otra persona.
    let own = source(&aside("json")).is_some();
    let safe = kept::card(places, id).is_some_and(|c| (own && !c.own) || kept::seal(&aside("kspkg")).is_ok_and(|s| s == c.seal));
    let safe = safe || kept::keep(places, id, &aside, Card { own, at: now(), ..Card::default() }).is_ok();
    if safe {
        clean(&mods, id, "viejo");
    }
    safe
}

/// Arregla lo que dejó a medias un corte de luz o un cierre forzado. Solo mira archivos con nuestros nombres.
pub fn recover(places: &Places) {
    for path in fs::read_dir(&places.kept).into_iter().flatten().flatten().map(|e| e.path()) {
        if path.extension().is_some_and(|x| x == "sale") && !path.with_extension("").exists() {
            let _ = fs::rename(&path, path.with_extension(""));
        }
    }
    let mods = places.mods();
    let names: Vec<String> =
        fs::read_dir(&mods).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    for id in names.iter().filter_map(|n| n.strip_suffix(".kspkg.viejo.tmp")) {
        settle(places, id);
    }
    for id in names.iter().filter_map(|n| n.strip_suffix(".kspkg.nuevo.tmp")) {
        clean(&mods, id, "nuevo");
    }
}

/// Lo que deja una instalación.
#[derive(Debug, Default)]
pub struct Installed {
    pub seal: String,
    /// Avisos que no impiden usar el coche.
    pub warnings: Vec<String>,
}

/// Pone en el juego el coche convertido y guarda el que hubiera. `past`: lo que se sabía de ese.
pub fn install(runner: &Runner, id: &str, folder: &str, past: Option<Past>) -> Result<Installed, String> {
    let places = &runner.places;
    let mods = places.mods();
    fs::create_dir_all(&mods).map_err(|e| format!("No pude crear {}: {e}", mods.display()))?;
    let built = |ext: &str| places.work.join(format!("{id}.{ext}"));
    if !FILES.iter().all(|x| built(x).is_file()) {
        return Err("El paquete convertido ya no está completo en la carpeta de trabajo".into());
    }
    let seal = bring(&mods, id, &built, None)?;
    if let Err(e) = swap(places, id, folder, past) {
        clean(&mods, id, "nuevo");
        return Err(e);
    }
    // Ya está en el juego: guardar otra copia solo gastaría disco.
    FILES.iter().for_each(|x| drop(fs::remove_file(built(x))));
    Ok(Installed { seal, warnings: reset_cameras(runner, id).err().into_iter().collect() })
}

/// Deja al lado del juego los archivos que van a entrar, y comprueba que llegaron enteros.
fn bring(mods: &Path, id: &str, from: &dyn Fn(&str) -> PathBuf, expected: Option<&str>) -> Result<String, String> {
    clean(mods, id, "nuevo");
    let carry = || {
        let seal = kept::seal(&from("kspkg"))?;
        if expected.is_some_and(|e| e != seal) {
            return Err("La versión guardada cambió desde que se guardó (su SHA-256 no coincide), así que no la pongo".to_owned());
        }
        for ext in FILES.into_iter().filter(|x| from(x).is_file()) {
            kept::carry(&from(ext), &temp(mods, id, ext, "nuevo"))?;
        }
        if kept::seal(&temp(mods, id, "kspkg", "nuevo"))? != seal {
            return Err("La copia al juego no salió igual que el original. Revisa el disco".to_owned());
        }
        Ok(seal)
    };
    let done = carry();
    if done.is_err() {
        clean(mods, id, "nuevo");
    }
    done
}

/// Vuelve a la versión guardada, y guarda la que estaba. Devuelve lo que el historial decía de la que vuelve.
pub fn restore(runner: &Runner, id: &str, folder: &str, past: Option<Past>) -> Result<Option<Past>, String> {
    let places = &runner.places;
    let mods = places.mods();
    let card = kept::card(places, id).ok_or("No hay una versión anterior guardada")?;
    fs::create_dir_all(&mods).map_err(|e| format!("No pude crear {}: {e}", mods.display()))?;
    // Se aparta para que la que sale pueda ocupar su sitio.
    let (home, away) = (places.kept.join(id), places.kept.join(format!("{id}.sale")));
    let _ = fs::remove_dir_all(&away);
    fs::rename(&home, &away).map_err(|e| format!("No pude abrir la versión anterior: {e}"))?;
    let from = |ext: &str| away.join(format!("{id}.{ext}"));
    let done = bring(&mods, id, &from, Some(&card.seal)).and_then(|_| swap(places, id, folder, past));
    if let Err(e) = done {
        clean(&mods, id, "nuevo");
        let _ = fs::rename(&away, &home);
        return Err(e);
    }
    let _ = fs::remove_dir_all(&away);
    let _ = reset_cameras(runner, id);
    Ok(card.past)
}

/// ¿Sigue el mod como se instaló?
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Health {
    Intact(String),
    Changed(String),
    /// Lo instaló una versión que no guardaba la huella.
    Unknown(String),
    Unreadable(String),
}

pub fn check(places: &Places, id: &str, past: Option<&Past>) -> Health {
    match kept::seal(&places.mods().join(format!("{id}.kspkg"))) {
        Err(e) => Health::Unreadable(e),
        Ok(seal) => match past.map(|p| p.seal.as_str()).filter(|s| !s.is_empty()) {
            None => Health::Unknown(seal),
            Some(own) if own == seal => Health::Intact(seal),
            Some(_) => Health::Changed(seal),
        },
    }
}

/// El juego recuerda cámaras y espejos por coche y los pondría encima de los nuevos.
fn reset_cameras(runner: &Runner, id: &str) -> Result<(), String> {
    let ace = &runner.places.ace;
    let saved: Vec<_> = CAMERAS.iter().filter(|f| ace.join(f).is_file()).collect();
    if saved.is_empty() {
        return Ok(());
    }
    let copies = runner.places.work.join("copias");
    let backup = copies.join(now().to_string());
    let copy = |f: &&str| fs::copy(ace.join(f), backup.join(f)).map(drop);
    fs::create_dir_all(&backup)
        .and_then(|()| saved.into_iter().try_for_each(copy))
        .map_err(|e| format!("No reinicié las cámaras guardadas porque no pude copiarlas antes: {e}"))?;
    let mut old: Vec<PathBuf> = fs::read_dir(&copies).into_iter().flatten().flatten().map(|e| e.path()).collect();
    old.retain(|p| p.file_name().is_some_and(|n| n.to_string_lossy().parse::<u64>().is_ok()));
    old.sort();
    old.iter().rev().skip(CAMERA_COPIES).for_each(|p| drop(fs::remove_dir_all(p)));
    match runner.ask(&["reset-car-settings", id, "--dir", &ace.to_string_lossy()]) {
        Ok((0, ..)) => Ok(()),
        Ok((_, _, error)) => Err(format!("Cámaras guardadas sin reiniciar: {}", error.trim())),
        Err(e) => Err(format!("Cámaras guardadas sin reiniciar: {e}")),
    }
}

/// Quita del juego una conversión, y solo si lo es de ese coche. Se puede volver atrás.
pub fn remove(places: &Places, id: &str, folder: &str, past: Option<Past>) -> Result<(), String> {
    let mods = places.mods();
    if owner(&mods, id, folder) != Owner::Same {
        return Err("Ese mod no es una conversión de este coche, así que no lo toco".into());
    }
    clean(&mods, id, "nuevo");
    swap(places, id, folder, past)
}
