//! El conversor de ACECM dentro de este mismo .exe. Corre como proceso aparte para poder pararlo y
//! para que un fallo suyo no se lleve la ventana.

/// Con esta variable el .exe hace de conversor en vez de abrir la ventana.
pub const CHILD: &str = "AC_A_EVO_CONVERSOR";

/// Lo único que la app necesita del conversor.
const ALLOWED: [&str; 5] = ["car", "check-car", "car-id", "car-lock", "reset-car-settings"];

#[allow(warnings, clippy::all)]
mod aceconv_cli {
    include!(concat!(env!("OUT_DIR"), "/aceconv_cli.rs"));

    pub fn entry() {
        main();
    }
}

/// Devuelve `false` si toca abrir la ventana.
pub fn run_if_child() -> bool {
    if std::env::var_os(CHILD).is_none() {
        return false;
    }
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("interior") if args.len() > 2 => answer(crate::interior::plan(args[2].as_ref()).map(|p| p.text())),
        Some("interior-plan") if args.len() > 2 => {
            answer(crate::interior::plan(args[2].as_ref()).and_then(|p| Ok(serde_json::to_string(&p)?)));
        }
        Some("rescue") if args.len() > 4 => {
            let keys: Vec<&str> = args[4..].iter().map(String::as_str).collect();
            answer(crate::rescue::prepare(args[2].as_ref(), args[3].as_ref(), &keys).map(|()| "Interior rescatado en la copia".into()));
        }
        Some(command) if ALLOWED.contains(&command) => aceconv_cli::entry(),
        _ => {
            eprintln!("error: orden no admitida");
            std::process::exit(1);
        }
    }
    true
}

fn answer(result: anyhow::Result<String>) {
    match result {
        Ok(text) => println!("{text}"),
        Err(e) => {
            eprintln!("error: {e:#}");
            std::process::exit(1);
        }
    }
}
