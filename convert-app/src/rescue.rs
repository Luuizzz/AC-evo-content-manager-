//! Rescata un interior que el conversor no ve: prepara una copia temporal del coche con el modelo
//! retocado. El original no se toca, y un modelo protegido por su autor se rechaza.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use aceconv::ac1::car::{Car, find_ci};
use aceconv::ac1::kn5;
use aceconv::car::geometry::flatten;
use anyhow::{Context, Result, bail, ensure};

use crate::interior::{self, is};

const COCKPIT: &str = "COCKPIT_HR";

/// Dónde está cada cosa de un nodo dentro del archivo.
struct Spot {
    start: usize,
    name: usize,
    active: usize,
    label: String,
    on: bool,
    parent: Option<usize>,
    mesh: bool,
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn skip(&mut self, n: usize) -> Result<usize> {
        let from = self.at;
        self.at = from.checked_add(n).filter(|e| *e <= self.bytes.len()).context("el modelo termina antes de tiempo")?;
        Ok(from)
    }

    fn number(&mut self) -> Result<i32> {
        let at = self.skip(4)?;
        Ok(i32::from_le_bytes(self.bytes[at..at + 4].try_into()?))
    }

    fn count(&mut self) -> Result<usize> {
        Ok(self.number()?.max(0) as usize)
    }

    fn text(&mut self) -> Result<(usize, String)> {
        let n = self.count()?;
        let at = self.skip(n)?;
        Ok((at, String::from_utf8_lossy(&self.bytes[at..at + n]).into_owned()))
    }

    fn node(&mut self, parent: Option<usize>, depth: usize, spots: &mut Vec<Spot>) -> Result<()> {
        ensure!(depth <= kn5::MAX_DEPTH, "el modelo tiene demasiados niveles");
        let start = self.at;
        let kind = self.number()?;
        let (name, label) = self.text()?;
        let children = self.count()?;
        let active = self.skip(1)?;
        match kind {
            1 => drop(self.skip(64)?),
            2 | 3 => {
                self.skip(3)?;
                if kind == 3 {
                    for _ in 0..self.count()? {
                        self.text()?;
                        self.skip(64)?;
                    }
                }
                let vertices = self.count()?;
                self.skip(vertices.saturating_mul(if kind == 3 { 76 } else { 44 }))?;
                let indices = self.count()?;
                self.skip(indices.saturating_mul(2))?;
                self.skip(if kind == 2 { 33 } else { 16 })?;
            }
            _ => {}
        }
        let own = spots.len();
        spots.push(Spot { start, name, active, label, on: self.bytes[active] != 0, parent, mesh: kind != 1 });
        for _ in 0..children {
            self.node(Some(own), depth + 1, spots)?;
        }
        Ok(())
    }
}

/// Los nodos en el orden del archivo, el mismo que numera `interior::plan_of`.
fn spots(bytes: &[u8]) -> Result<Vec<Spot>> {
    let mut r = Reader { bytes, at: 6 };
    if r.number()? > 5 {
        r.number()?;
    }
    for _ in 0..r.count()? {
        if r.number()? != 0 {
            r.text()?;
            let size = r.count()?;
            r.skip(size)?;
        }
    }
    for _ in 0..r.count()? {
        r.text()?;
        r.text()?;
        r.skip(6)?;
        for _ in 0..r.count()? {
            r.text()?;
            r.skip(40)?;
        }
        for _ in 0..r.count()? {
            r.text()?;
            r.skip(4)?;
            r.text()?;
        }
    }
    let mut spots = Vec::new();
    r.node(None, 0, &mut spots)?;
    Ok(spots)
}

/// Un nodo que no mueve nada, con un único hijo: el que venga detrás.
fn wrapper() -> Vec<u8> {
    let mut b = Vec::new();
    b.extend(1_i32.to_le_bytes());
    b.extend((COCKPIT.len() as i32).to_le_bytes());
    b.extend(COCKPIT.as_bytes());
    b.extend(1_i32.to_le_bytes());
    b.push(1);
    kn5::IDENTITY.iter().for_each(|f| b.extend(f.to_le_bytes()));
    b
}

/// El modelo con las piezas elegidas dentro del habitáculo. Nada más cambia de sitio ni de aspecto.
pub fn patch(bytes: &[u8], keys: &[&str]) -> Result<Vec<u8>> {
    ensure!(!kn5::protected(bytes), "El modelo está protegido por su autor");
    kn5::parse(bytes)?;
    let spots = spots(bytes)?;
    let mut chosen = Vec::new();
    for key in keys {
        let (index, name) = key.split_once(':').context("pieza mal escrita")?;
        let index: usize = index.parse()?;
        ensure!(index > 0 && spots.get(index).is_some_and(|s| s.label == name), "El modelo cambió desde que se revisó: vuelve a revisar su interior");
        chosen.push(index);
    }
    ensure!(!chosen.is_empty(), "No hay piezas elegidas");
    let above = |index: usize| std::iter::successors(spots[index].parent, |i| spots[*i].parent);
    let path: HashSet<usize> = chosen.iter().flat_map(|i| above(*i).chain([*i])).collect();
    let mut out = bytes.to_vec();
    let mut wraps = Vec::new();
    for &index in &chosen {
        let spot = &spots[index];
        // Una malla con ese nombre también se descarta, pero solo una carpeta hace de habitáculo.
        let low = is(&spot.label, "COCKPIT_LR");
        if low {
            let letter = spot.name + "COCKPIT_".len();
            out[letter] = if bytes[letter].is_ascii_lowercase() { b'h' } else { b'H' };
        }
        if spot.mesh || !(low || is(&spot.label, COCKPIT) || is(&spot.label, "STEER_HR")) {
            wraps.push(spot.start);
        }
        // Encender un padre apagado no debe enseñar lo demás que escondía.
        for up in above(index).filter(|i| *i != 0 && !spots[*i].on) {
            out[spots[up].active] = 1;
            for (child, s) in spots.iter().enumerate().filter(|(_, s)| s.parent == Some(up)) {
                if !path.contains(&child) {
                    out[s.active] = 0;
                }
            }
        }
        out[spot.active] = 1;
        let inside = |i: usize| above(i).any(|a| a == index);
        let shows = |i: usize| spots[i].mesh && spots[i].on && above(i).take_while(|a| *a != index).all(|a| spots[a].on);
        let below: Vec<usize> = (index + 1..spots.len()).take_while(|i| inside(*i)).collect();
        // Con el nodo encendido y todo lo de dentro apagado, lo apagado es el interior.
        if !spot.mesh && !below.iter().any(|i| shows(*i)) {
            below.iter().for_each(|i| out[spots[*i].active] = 1);
        }
    }
    wraps.sort_unstable();
    for at in wraps.into_iter().rev() {
        out.splice(at..at, wrapper());
    }
    let before = inside(&kn5::parse(bytes)?);
    let after = inside(&kn5::parse(&out).context("el modelo retocado no se puede leer")?);
    ensure!(after > before, "Esas piezas no bastan para tener un interior");
    Ok(out)
}

/// Cuántas mallas lleva el propio conversor al interior.
fn inside(model: &kn5::Kn5) -> usize {
    flatten(model, &mut Vec::new()).iter().filter(|i| i.cockpit).count()
}

fn copy_tree(from: &Path, to: &Path, skip: &Path) -> Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let (source, target) = (entry.path(), to.join(entry.file_name()));
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_tree(&source, &target, skip)?;
        } else if kind.is_file() && source != skip {
            fs::copy(&source, &target).with_context(|| source.display().to_string())?;
        }
    }
    Ok(())
}

fn copy_into(from: Option<PathBuf>, dir: &Path) -> Result<()> {
    if let Some(from) = from.filter(|f| f.is_file()) {
        fs::create_dir_all(dir)?;
        fs::copy(&from, dir.join(from.file_name().unwrap_or_default()))?;
    }
    Ok(())
}

/// Dónde queda la copia de un coche. Conserva el nombre: con él se descifra su data.acd.
pub fn copy_of(root: &Path, dir: &Path) -> PathBuf {
    root.join("content").join("cars").join(dir.file_name().unwrap_or_default())
}

/// Copia el coche a `root` como si fuera otro Assetto Corsa, con lo que el conversor busca alrededor.
pub fn prepare(dir: &Path, root: &Path, keys: &[&str]) -> Result<()> {
    let car = Car::open(dir)?;
    let model = car.kn5_path.clone();
    if interior::sealed(&model)? {
        bail!("El modelo está protegido por su autor, así que no lo modifico");
    }
    let patched = patch(&fs::read(&model)?, keys)?;
    let copy = copy_of(root, dir);
    copy_tree(dir, &copy, &model)?;
    fs::write(copy.join(model.strip_prefix(dir)?), patched)?;
    let Some(content) = dir.parent().and_then(Path::parent) else { return Ok(()) };
    let near = root.join("content");
    if content.join("fonts").is_dir() {
        copy_tree(&content.join("fonts"), &near.join("fonts"), Path::new(""))?;
    }
    copy_into(Some(content.join("sfx").join("GUIDs.txt")), &near.join("sfx"))?;
    if let Some(name) = car.ini("driver3d.ini").get("MODEL", "NAME") {
        copy_into(find_ci(&content.join("driver"), &format!("{}.kn5", name.trim())), &near.join("driver"))?;
    }
    if let Some(base) = content.parent() {
        let part = Path::new("extension").join("config").join("cars");
        let (from, to) = (base.join(&part), root.join(&part));
        for sub in ["loaded", "kunos", ""] {
            copy_into(find_ci(&from.join(sub), &format!("{}.ini", car.folder)), &to.join(sub))?;
        }
        if from.join("common").is_dir() {
            copy_tree(&from.join("common"), &to.join("common"), Path::new(""))?;
        }
    }
    Ok(())
}

/// Modelos de mentira para las pruebas, escritos byte a byte.
#[cfg(test)]
pub mod sample {
    fn text(b: &mut Vec<u8>, s: &str) {
        b.extend((s.len() as i32).to_le_bytes());
        b.extend(s.as_bytes());
    }

    fn head(kind: i32, name: &str, children: usize, active: bool) -> Vec<u8> {
        let mut b = kind.to_le_bytes().to_vec();
        text(&mut b, name);
        b.extend((children as i32).to_le_bytes());
        b.push(active.into());
        b
    }

    pub fn folder(name: &str, active: bool, children: Vec<Vec<u8>>) -> Vec<u8> {
        let mut b = head(1, name, children.len(), active);
        super::kn5::IDENTITY.iter().enumerate().for_each(|(i, f)| b.extend((if i == 12 { 2.0 } else { *f }).to_le_bytes()));
        b.extend(children.concat());
        b
    }

    /// Un triángulo. Materiales: 0 pintura, 1 de interior, 2 cristal.
    pub fn mesh(name: &str, material: i32) -> Vec<u8> {
        let mut b = head(2, name, 0, true);
        b.extend([1, 1, 0]);
        b.extend(3_i32.to_le_bytes());
        b.extend([0; 132]);
        b.extend(3_i32.to_le_bytes());
        b.extend([0; 6]);
        b.extend(material.to_le_bytes());
        b.extend([0; 28]);
        b.push(1);
        b
    }

    pub fn car(children: Vec<Vec<u8>>) -> Vec<u8> {
        let mut b = b"sc6969".to_vec();
        b.extend(6_i32.to_le_bytes());
        b.extend(0_i32.to_le_bytes());
        b.extend(2_i32.to_le_bytes());
        b.extend(0_i32.to_le_bytes());
        b.extend(1_i32.to_le_bytes());
        text(&mut b, "t.dds");
        b.extend(5_i32.to_le_bytes());
        b.extend(b"DDS x");
        b.extend(3_i32.to_le_bytes());
        for name in ["EXT_PAINT", "INT_LEATHER", "Glass"] {
            text(&mut b, name);
            text(&mut b, "ksPerPixel");
            b.extend([0; 6]);
            b.extend(1_i32.to_le_bytes());
            text(&mut b, "ksAmbient");
            b.extend([0; 40]);
            b.extend(1_i32.to_le_bytes());
            text(&mut b, "txDiffuse");
            b.extend(0_i32.to_le_bytes());
            text(&mut b, "t.dds");
        }
        b.extend(folder("root", true, children));
        b
    }
}

#[cfg(test)]
mod tests {
    use super::sample::{car, folder, mesh};
    use super::*;
    use crate::interior::plan_of;

    /// Lo que verá el conversor: cada malla, si va al interior y dónde está.
    fn seen(bytes: &[u8]) -> Vec<(String, bool, f64)> {
        let model = kn5::parse(bytes).unwrap();
        flatten(&model, &mut Vec::new()).into_iter().map(|i| (i.node.clone(), i.cockpit, i.world[12])).collect()
    }

    fn row(name: &str, cockpit: bool, x: f64) -> (String, bool, f64) {
        (name.into(), cockpit, x)
    }

    #[test]
    fn a_low_quality_interior_is_promoted() {
        let model = car(vec![mesh("body", 0), folder("Cockpit_lr", false, vec![mesh("dash", 1)])]);
        assert_eq!(seen(&model), [row("body", false, 2.0)]);
        let fixed = patch(&model, &["2:Cockpit_lr"]).unwrap();
        assert_eq!(fixed.len(), model.len());
        assert_eq!(seen(&fixed), [row("body", false, 2.0), row("dash", true, 4.0)]);
    }

    #[test]
    fn turning_on_a_branch_does_not_show_its_neighbours() {
        let hidden = vec![mesh("extra", 0), folder("COCKPIT_HR", true, vec![mesh("dash", 1)]), folder("Y", true, vec![mesh("other", 0)])];
        let model = car(vec![mesh("body", 0), folder("X", false, hidden)]);
        let fixed = patch(&model, &["4:COCKPIT_HR"]).unwrap();
        assert_eq!(seen(&fixed), [row("body", false, 2.0), row("dash", true, 6.0)]);
    }

    #[test]
    fn an_interior_switched_off_piece_by_piece_comes_back() {
        let off = folder("SEATS", false, vec![mesh("seat", 1)]);
        let model = car(vec![mesh("body", 0), folder("COCKPIT_HR", true, vec![off])]);
        assert_eq!(seen(&patch(&model, &["2:COCKPIT_HR"]).unwrap()).last().unwrap(), &row("seat", true, 6.0));
    }

    #[test]
    fn loose_parts_are_wrapped_where_they_are() {
        let model = car(vec![mesh("body", 0), folder("INTERIOR", true, vec![mesh("dash", 0)]), mesh("Object7", 1), mesh("tail", 0)]);
        let plan = plan_of(&kn5::parse(&model).unwrap());
        let keys: Vec<&str> = plan.suggested().map(|p| p.key.as_str()).collect();
        assert_eq!(keys, ["2:INTERIOR", "4:Object7"]);
        let fixed = patch(&model, &keys).unwrap();
        assert_eq!(fixed.len(), model.len() + 2 * 87);
        let wanted = [row("body", false, 2.0), row("dash", true, 4.0), row("Object7", true, 2.0), row("tail", false, 2.0)];
        assert_eq!(seen(&fixed), wanted);
        assert_eq!(plan_of(&kn5::parse(&fixed).unwrap()).cockpit, 2);
    }

    #[test]
    fn meshes_named_like_the_cabin_also_work() {
        let model = car(vec![mesh("body", 0), mesh("COCKPIT_LR", 1), mesh("Cockpit_HR", 1)]);
        let fixed = patch(&model, &["2:COCKPIT_LR", "3:Cockpit_HR"]).unwrap();
        assert_eq!(seen(&fixed), [row("body", false, 2.0), row("COCKPIT_HR", true, 2.0), row("Cockpit_HR", true, 2.0)]);
    }

    #[test]
    fn what_cannot_be_done_is_refused() {
        let model = car(vec![folder("INTERIOR", true, vec![mesh("dash", 0)])]);
        assert!(patch(&model, &["1:OTRO"]).is_err());
        assert!(patch(&model, &["99:INTERIOR"]).is_err());
        assert!(patch(&model, &[]).is_err());
        assert!(patch(&model[..model.len() - 5], &["1:INTERIOR"]).is_err());
        let locked = [model, b"__AC_SHADERS_PATCH_KN5ENC_v1__".to_vec()].concat();
        assert!(patch(&locked, &["1:INTERIOR"]).unwrap_err().to_string().contains("protegido"));
    }

    #[test]
    fn the_copy_brings_its_surroundings_and_leaves_the_original_alone() {
        let base = std::env::temp_dir().join(format!("ac-a-evo-rescate-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let ac = base.join("ac");
        let dir = ac.join("content/cars/bmw_acf");
        let write = |path: PathBuf, bytes: &[u8]| {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        };
        let model = car(vec![mesh("body", 0), folder("COCKPIT_LR", true, vec![mesh("dash", 1)])]);
        write(dir.join("bmw.kn5"), &model);
        write(dir.join("data/driver3d.ini"), b"[MODEL]\nNAME=Driver_70\n");
        write(dir.join("skins/rojo/preview.jpg"), b"x");
        write(ac.join("content/driver/driver_70.kn5"), b"d");
        write(ac.join("content/driver/otro.kn5"), b"d");
        write(ac.join("content/fonts/a.txt"), b"f");
        write(ac.join("content/sfx/GUIDs.txt"), b"g");
        write(ac.join("extension/config/cars/loaded/bmw_acf.ini"), b"c");
        let found = interior::plan(&dir).unwrap();
        let keys: Vec<&str> = found.pieces.iter().map(|p| p.key.as_str()).collect();
        let root = base.join("copia");
        prepare(&dir, &root, &keys).unwrap();
        let copy = copy_of(&root, &dir);
        assert_eq!(interior::plan(&copy).unwrap().cockpit, 1);
        assert_eq!(fs::read(dir.join("bmw.kn5")).unwrap(), model);
        assert!(copy.join("skins/rojo/preview.jpg").is_file());
        for file in ["content/driver/driver_70.kn5", "content/fonts/a.txt", "content/sfx/GUIDs.txt", "extension/config/cars/loaded/bmw_acf.ini"] {
            assert!(root.join(file).is_file(), "{file}");
        }
        assert!(!root.join("content/driver/otro.kn5").exists());
        fs::remove_dir_all(base).unwrap();
    }
}
