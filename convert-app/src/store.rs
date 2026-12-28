//! Ajustes e historial, en %LOCALAPPDATA%\AcAEvo.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::{fs, io};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Carpeta de Assetto Corsa EVO. Vacía: la que diga Steam.
    pub evo: PathBuf,
    /// Carpeta de Assetto Corsa. Vacía: la que diga Steam.
    pub ac: PathBuf,
    /// Carpetas con mods que no están instalados en Assetto Corsa.
    pub extra: Vec<PathBuf>,
    pub upscale: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self { evo: PathBuf::new(), ac: PathBuf::new(), extra: Vec::new(), upscale: true }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Past {
    pub id: String,
    pub at: u64,
    pub ok: bool,
    pub secs: f64,
    /// Triángulos del interior. `Some(0)`: salió sin interior.
    pub interior: Option<u64>,
    /// SHA-256 del paquete al instalarlo. Vacío en lo instalado por la 0.1.
    pub seal: String,
    /// Piezas que se llevaron al interior antes de convertir.
    pub rescue: Vec<String>,
    /// Por qué falló el último intento. Los demás datos siguen siendo los del que está instalado.
    pub error: String,
}

/// Por carpeta del coche en Assetto Corsa.
pub type History = BTreeMap<String, Past>;

pub(crate) fn load<T: DeserializeOwned + Default>(path: &Path) -> T {
    let Ok(text) = fs::read_to_string(path) else { return T::default() };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        let _ = fs::rename(path, path.with_extension("roto"));
        T::default()
    })
}

pub(crate) fn save<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    fs::create_dir_all(path.parent().unwrap_or(Path::new(".")))?;
    let temp = path.with_extension("nuevo");
    fs::write(&temp, serde_json::to_string_pretty(value)?)?;
    fs::rename(temp, path)
}

pub fn settings(dir: &Path) -> Settings {
    load(&dir.join("ajustes.json"))
}

pub fn save_settings(dir: &Path, settings: &Settings) -> io::Result<()> {
    save(&dir.join("ajustes.json"), settings)
}

pub fn history(dir: &Path) -> History {
    load(&dir.join("historial.json"))
}

pub fn save_history(dir: &Path, history: &History) -> io::Result<()> {
    save(&dir.join("historial.json"), history)
}

/// Un coche que seguía en la cola al cerrar.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Pending {
    pub want: crate::engine::Want,
    /// Ya convertido y comprobado: solo falta instalarlo.
    pub built: bool,
    pub secs: f64,
    pub interior: Option<u64>,
}

pub fn queue(dir: &Path) -> Vec<Pending> {
    load(&dir.join("cola.json"))
}

pub fn save_queue(dir: &Path, queue: &[Pending]) -> io::Result<()> {
    save(&dir.join("cola.json"), &queue)
}
