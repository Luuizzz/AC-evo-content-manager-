//! El resumen de una tanda, para pegarlo donde haga falta sin datos de quien lo pega.

use crate::engine::{Item, State};

/// Cambia el nombre de la carpeta de usuario por <usuario>, con cualquiera de las dos barras.
pub fn redact(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let (mut out, mut at) = (String::with_capacity(text.len()), 0);
    while let Some(found) = ["users\\", "users/", "/home/"].iter().filter_map(|p| lower[at..].find(p).map(|i| at + i + p.len())).min() {
        out.push_str(&text[at..found]);
        let rest = &text[found..];
        // En un texto con las barras escapadas vienen dos seguidas.
        let lead = rest.len() - rest.trim_start_matches(['\\', '/']).len();
        let end = lead + rest[lead..].find(['\\', '/', '\n', '"', '\'']).unwrap_or(rest.len() - lead);
        out.push_str(&rest[..lead]);
        out.push_str(if end > lead { "<usuario>" } else { "" });
        at = found + end;
    }
    out + &text[at..]
}

pub fn text(items: &[Item]) -> String {
    let count = |s: State| items.iter().filter(|i| i.state == s).count();
    let bare = items.iter().filter(|i| i.state == State::Done && i.interior == Some(0)).count();
    let mut lines = vec![
        format!("AC a EVO {}", env!("CARGO_PKG_VERSION")),
        format!("En EVO: {} ({bare} sin interior). Fallaron: {}. Parados: {}", count(State::Done), count(State::Failed), count(State::Stopped)),
    ];
    for item in items.iter().filter(|i| i.state.ended()) {
        let what = match item.state {
            State::Failed => format!("falló: {}", item.error),
            State::Stopped => "parado".into(),
            _ if item.interior == Some(0) => "sin interior".into(),
            _ => "bien".into(),
        };
        let extra = if item.want.rescue.is_empty() || item.state != State::Done { "" } else { " (interior rescatado)" };
        lines.push(format!("- {} [{}]{extra}: {what}", item.want.name, item.want.folder));
        lines.extend(item.warnings.iter().map(|w| format!("    aviso: {w}")));
        if item.state == State::Failed {
            let log = item.log.lock().unwrap_or_else(|e| e.into_inner());
            lines.extend(log.iter().skip(log.len().saturating_sub(8)).map(|l| format!("    {l}")));
        }
    }
    redact(&lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_user_name_never_leaves() {
        let text = "a C:\\Users\\Ana Ruiz\\AppData\\x y c:/users/ana/b, /home/ana\nfin ñ";
        assert_eq!(redact(text), "a C:\\Users\\<usuario>\\AppData\\x y c:/users/<usuario>/b, /home/<usuario>\nfin ñ");
        assert_eq!(redact(r#""C:\\Users\\Ana\\x""#), r#""C:\\Users\\<usuario>\\x""#);
        assert_eq!(redact("nada que tapar"), "nada que tapar");
    }
}
