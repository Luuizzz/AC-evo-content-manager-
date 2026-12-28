//! La versión anterior de cada mod, para poder volver atrás. Una por coche, con su SHA-256.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::install::room;
use crate::store::{self, Past};
use crate::system::Places;

const CARD: &str = "ficha.json";
pub const FILES: [&str; 2] = ["kspkg", "json"];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Card {
    /// Conversión de esta app o de ACECM. Si no, es un mod de otra persona.
    pub own: bool,
    pub at: u64,
    pub seal: String,
    /// Lo que decía el historial de ella.
    pub past: Option<Past>,
}

/// SHA-256 de un archivo, en hexadecimal.
pub fn seal(path: &Path) -> Result<String, String> {
    let mut hash = Sha256::new();
    fs::File::open(path).and_then(|mut f| std::io::copy(&mut f, &mut hash)).map_err(|e| format!("No pude leer {}: {e}", path.display()))?;
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Lleva un archivo a otro sitio sin borrar el de partida. En el mismo disco no ocupa espacio.
pub fn carry(from: &Path, to: &Path) -> Result<(), String> {
    if fs::hard_link(from, to).is_ok() {
        return Ok(());
    }
    if let Some(dir) = to.parent() {
        room(dir, from.metadata().map_or(0, |m| m.len()))?;
    }
    fs::copy(from, to).map(drop).map_err(|e| format!("No pude copiar a {}: {e}", to.display()))
}

pub fn file(places: &Places, id: &str, ext: &str) -> PathBuf {
    places.kept.join(id).join(format!("{id}.{ext}"))
}

pub fn card(places: &Places, id: &str) -> Option<Card> {
    if id.is_empty() || !file(places, id, "kspkg").is_file() {
        return None;
    }
    Some(store::load(&places.kept.join(id).join(CARD)))
}

pub fn forget(places: &Places, id: &str) -> Result<(), String> {
    if id.is_empty() {
        return Ok(());
    }
    match fs::remove_dir_all(places.kept.join(id)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("No pude borrar la versión anterior: {e}")),
        _ => Ok(()),
    }
}

/// Guarda los archivos `from(ext)` como versión anterior. La que hubiera solo se pierde al final.
pub fn keep(places: &Places, id: &str, from: &dyn Fn(&str) -> PathBuf, mut card: Card) -> Result<(), String> {
    let temp = places.kept.join(format!("{id}.nueva"));
    let _ = fs::remove_dir_all(&temp);
    let mut fill = || {
        fs::create_dir_all(&temp).map_err(|e| format!("No pude crear {}: {e}", temp.display()))?;
        card.seal = seal(&from("kspkg"))?;
        for ext in FILES.into_iter().filter(|x| from(x).metadata().is_ok_and(|m| m.len() > 0)) {
            carry(&from(ext), &temp.join(format!("{id}.{ext}")))?;
        }
        store::save(&temp.join(CARD), &card).map_err(|e| format!("No pude guardar la versión anterior: {e}"))?;
        forget(places, id)?;
        fs::rename(&temp, places.kept.join(id)).map_err(|e| format!("No pude guardar la versión anterior: {e}"))
    };
    let done = fill();
    if done.is_err() {
        let _ = fs::remove_dir_all(&temp);
    }
    done
}
