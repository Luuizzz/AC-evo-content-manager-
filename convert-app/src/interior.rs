//! Por qué un coche se queda sin interior, y qué piezas podrían serlo. El conversor solo lleva al
//! habitáculo lo que cuelga de un nodo llamado exactamente COCKPIT_HR o STEER_HR.

use std::path::Path;

use aceconv::ac1::car::Car;
use aceconv::ac1::kn5::{self, Kn5, Node, NodeKind};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

/// Piezas que se ofrecen como mucho: van en la orden que recibe el conversor.
const MOST: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Kind {
    /// Un habitáculo que existe pero está apagado.
    Off,
    /// Piezas con nombre o material de habitáculo colgadas de otro sitio.
    Loose,
    /// El habitáculo de baja calidad.
    Low,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Piece {
    /// Orden del nodo en el archivo y su nombre: `12:INTERIOR`.
    pub key: String,
    pub name: String,
    pub triangles: usize,
    pub kind: Kind,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Plan {
    pub model: String,
    /// Lleva la marca de protección de su autor, aunque el conversor pueda abrirlo.
    pub sealed: bool,
    pub cockpit: usize,
    pub steer: usize,
    /// Cristales y espejos del habitáculo: solos no cuentan como interior.
    pub glass: usize,
    pub pieces: Vec<Piece>,
    pub top: Vec<String>,
}

/// Palabras enteras del nombre: PAINT_BODY no es INT y CABINET no es CABIN.
fn cabin_name(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    name.split(|c: char| !c.is_ascii_alphabetic()).any(|w| {
        matches!(w, "INT" | "DASH" | "CABIN" | "SEAT" | "SEATS" | "STEER" | "STEERINGWHEEL")
            || ["COCKPIT", "INTERIOR", "DASHBOARD"].iter().any(|s| w.starts_with(s))
    })
}

/// Lo que se mueve con las ruedas nunca es habitáculo, aunque se llame STEER.
fn running_gear(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    ["WHEEL_", "SUSP_", "HUB_", "DISC_", "RIM_"].iter().any(|p| name.starts_with(p))
}

pub fn is(name: &str, wanted: &str) -> bool {
    name.eq_ignore_ascii_case(wanted)
}

/// Triángulos de un nodo. Con `hidden`, también los de las ramas apagadas, que el conversor se salta.
fn triangles(node: &Node, hidden: bool, count: &dyn Fn(i32) -> bool) -> usize {
    if !node.active && !hidden {
        return 0;
    }
    let own = match &node.kind {
        NodeKind::Mesh(m) if m.renderable && m.visible && count(m.material_id) => m.index_count() / 3,
        _ => 0,
    };
    own + node.children.iter().map(|n| triangles(n, hidden, count)).sum::<usize>()
}

fn size(node: &Node) -> usize {
    1 + node.children.iter().map(size).sum::<usize>()
}

fn has_cockpit(node: &Node) -> bool {
    let own = |n: &str| ["COCKPIT_HR", "STEER_HR", "COCKPIT_LR"].iter().any(|c| is(n, c));
    node.children.iter().any(|n| own(&n.name) || has_cockpit(n))
}

struct Walk<'a> {
    model: &'a Kn5<'a>,
    plan: Plan,
}

impl Walk<'_> {
    fn glass(&self, material: i32) -> bool {
        let material = usize::try_from(material).ok().and_then(|m| self.model.materials.get(m));
        material.is_some_and(|m| ["glass", "windscreen", "mirror"].iter().any(|w| m.shader.to_lowercase().contains(w) || m.name.to_lowercase().contains(w)))
    }

    fn piece(&mut self, node: &Node, index: usize, triangles: usize, kind: Kind) {
        if triangles > 0 {
            self.plan.pieces.push(Piece { key: format!("{index}:{}", node.name), name: node.name.clone(), triangles, kind });
        }
    }

    fn node(&mut self, node: &Node, index: usize, active: bool) {
        let active = active && node.active;
        let folder = matches!(node.kind, NodeKind::Transform(_));
        if is(&node.name, "COCKPIT_LR") {
            return self.piece(node, index, triangles(node, true, &|_| true), Kind::Low);
        }
        if folder && (is(&node.name, "COCKPIT_HR") || is(&node.name, "STEER_HR")) {
            let all = if active { triangles(node, false, &|_| true) } else { 0 };
            let solid = if active { triangles(node, false, &|m| !self.glass(m)) } else { 0 };
            self.plan.glass += all - solid;
            *(if is(&node.name, "STEER_HR") { &mut self.plan.steer } else { &mut self.plan.cockpit }) += solid;
            if all == 0 {
                self.piece(node, index, triangles(node, true, &|_| true), Kind::Off);
            }
            return;
        }
        if running_gear(&node.name) {
            return;
        }
        let material = match &node.kind {
            NodeKind::Mesh(m) => usize::try_from(m.material_id).ok().and_then(|m| self.model.materials.get(m)).map_or("", |m| m.name.as_str()),
            _ => "",
        };
        let cabin = cabin_name(&node.name) || cabin_name(material);
        // Dentro de una pieza con otro nombre puede estar el COCKPIT_HR de verdad.
        if active && cabin && !has_cockpit(node) {
            return self.piece(node, index, triangles(node, false, &|_| true), Kind::Loose);
        }
        self.children(node, index, active);
    }

    fn children(&mut self, node: &Node, index: usize, active: bool) {
        let mut next = index + 1;
        for child in &node.children {
            self.node(child, next, active);
            next += size(child);
        }
    }
}

pub fn plan_of(model: &Kn5) -> Plan {
    let mut walk = Walk { model, plan: Plan::default() };
    walk.children(&model.root, 0, true);
    let mut plan = walk.plan;
    if plan.cockpit > 0 {
        plan.pieces.clear();
    }
    plan.pieces.sort_by_key(|p| (p.kind as u8, std::cmp::Reverse(p.triangles)));
    plan.pieces.truncate(MOST);
    let name = |n: &Node| if n.active { n.name.clone() } else { format!("{} (apagado)", n.name) };
    plan.top = model.root.children.iter().take(60).map(name).collect();
    plan
}

pub fn plan(dir: &Path) -> Result<Plan> {
    let car = Car::open(dir)?;
    let mut plan = plan_of(&car.kn5()?);
    plan.model = car.kn5_path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    plan.sealed = sealed(&car.kn5_path)?;
    if plan.sealed {
        plan.pieces.clear();
    }
    Ok(plan)
}

/// Mira el archivo tal como está en el disco: `Car` ya lo entrega descifrado.
pub fn sealed(model: &Path) -> Result<bool> {
    let file = std::fs::File::open(model).with_context(|| model.display().to_string())?;
    // SAFETY: solo se lee, y nadie más escribe en el coche mientras tanto.
    let bytes = unsafe { memmap2::Mmap::map(&file)? };
    Ok(kn5::protected(&bytes))
}

impl Plan {
    /// Las piezas que se marcan de entrada: las de la causa más probable, nunca todas mezcladas.
    pub fn suggested(&self) -> impl Iterator<Item = &Piece> {
        let first = self.pieces.first().map(|p| p.kind);
        self.pieces.iter().filter(move |p| Some(p.kind) == first)
    }

    pub fn verdict(&self) -> String {
        let has = |kind| self.pieces.iter().any(|p| p.kind == kind);
        match self {
            p if p.cockpit > 0 => format!("El modelo trae un interior que el conversor reconoce ({} triángulos).", p.cockpit),
            p if p.sealed => "El modelo lleva la protección de su autor, así que esta app no lo modifica.".into(),
            _ if has(Kind::Off) => "El interior existe, pero está apagado en el modelo y el conversor se lo salta.".into(),
            _ if has(Kind::Loose) => "Hay piezas de habitáculo, pero no cuelgan de COCKPIT_HR, el único sitio donde mira el conversor.".into(),
            _ if has(Kind::Low) => "Solo trae el interior de baja calidad, que el conversor no usa.".into(),
            p if p.steer > 0 => "El conversor solo reconoce el volante. No encontré el resto del interior.".into(),
            p if p.glass > 0 => "Del interior solo reconozco cristales y espejos.".into(),
            _ => "El modelo no trae ningún interior reconocible.".into(),
        }
    }

    pub fn text(&self) -> String {
        let mut lines = vec![format!("Modelo: {}", self.model), format!("Interior: {}", self.verdict())];
        for piece in self.pieces.iter().take(20) {
            let kind = match piece.kind {
                Kind::Off => "Apagado",
                Kind::Loose => "Fuera de COCKPIT_HR",
                Kind::Low => "Baja calidad",
            };
            lines.push(format!("{kind}: {} ({} triángulos)", piece.name, piece.triangles));
        }
        lines.push(format!("Nodos principales: {}", self.top.join(", ")));
        lines.join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rescue::sample::{car, folder, mesh};

    fn plan(inside: Vec<u8>) -> Plan {
        plan_of(&kn5::parse(&car(vec![folder("BODY", true, vec![mesh("g", 0), inside])])).unwrap())
    }

    #[test]
    fn every_way_to_lose_the_interior_is_told_apart() {
        let says = |inside| plan(inside).verdict();
        assert!(says(folder("cockpit_hr", true, vec![mesh("g", 0)])).contains("reconoce (1 "));
        assert!(says(folder("COCKPIT_HR", false, vec![mesh("g", 0)])).contains("apagado"));
        assert!(says(folder("X", false, vec![folder("COCKPIT_HR", true, vec![mesh("g", 0)])])).contains("apagado"));
        assert!(says(folder("INTERIOR_MAIN", true, vec![mesh("g", 0)])).contains("no cuelgan"));
        assert!(says(folder("INTERIOR", true, vec![folder("COCKPIT_HR", true, vec![mesh("g", 0)])])).contains("reconoce"));
        assert!(says(folder("COCKPIT_LR", true, vec![mesh("g", 0)])).contains("baja calidad"));
        assert!(says(folder("COCKPIT_HR", true, vec![mesh("g", 2)])).contains("cristales"));
        assert!(says(folder("STEER_HR", true, vec![mesh("g", 0)])).contains("volante"));
        assert!(says(folder("CHASSIS", true, vec![mesh("g", 0)])).contains("ningún"));
    }

    #[test]
    fn only_cabin_parts_are_offered() {
        for name in ["PAINT_BODY", "PRINT", "CABINET", "SUSP_LF"] {
            assert_eq!(plan(folder(name, true, vec![mesh("g", 0)])).pieces, [], "{name}");
        }
        assert_eq!(plan(folder("SUSP_LF", true, vec![folder("STEER_ARM", true, vec![mesh("g", 0)])])).pieces, []);
        // Una malla suelta se reconoce por su material.
        let found = plan(mesh("Object042", 1)).pieces;
        assert_eq!((found.len(), found[0].kind, found[0].key.as_str()), (1, Kind::Loose, "3:Object042"));
    }
}
