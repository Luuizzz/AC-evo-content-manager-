//! La cola de principio a fin en carpetas temporales. Este mismo ejecutable hace de conversor cuando
//! la app lo lanza (por eso no usa el arnés de pruebas); el nombre de cada coche decide cómo se porta.

use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

use ac_a_evo::cli::CHILD;
use ac_a_evo::engine::{Engine, Item, State, Want};
use ac_a_evo::install::{self, Health, Owner, owner};
use ac_a_evo::kept;
use ac_a_evo::library;
use ac_a_evo::runner::Runner;
use ac_a_evo::store;
use ac_a_evo::system::Places;

fn fake(args: &[String]) -> i32 {
    match args[1].as_str() {
        "car-id" => args[2..].iter().for_each(|f| println!("{f}\tks_{f}_prueba")),
        "car-lock" => return 1,
        "car" => {
            let (source, out, id) = (Path::new(&args[2]), Path::new(&args[3]), &args[5]);
            let folder = source.file_name().unwrap().to_string_lossy().into_owned();
            fs::write(out.join(format!("{id}.kspkg.part")), "medio").unwrap();
            match folder.as_str() {
                "lento" => std::thread::sleep(Duration::from_secs(60)),
                "roto" => {
                    eprintln!("error: el modelo no tiene ruedas");
                    return 1;
                }
                _ => {}
            }
            // Cada conversión sale distinta, para distinguir una versión de la siguiente.
            let turn = out.join("_vez");
            let n = fs::read_to_string(&turn).ok().and_then(|t| t.parse::<u32>().ok()).unwrap_or(0) + 1;
            fs::write(&turn, n.to_string()).unwrap();
            fs::write(out.join(format!("{id}.kspkg.part")), format!("paquete {n}")).unwrap();
            fs::rename(out.join(format!("{id}.kspkg.part")), out.join(format!("{id}.kspkg"))).unwrap();
            fs::write(out.join(format!("{id}.json")), format!("{{\"cars\":[{{\"aceconv_source\":\"{folder}\"}}]}}")).unwrap();
            if folder == "vacio" && !source.join("rescatado").is_file() {
                println!("note: geometry: no interior parts - placeholder interior");
            }
            println!("note: geometry: exterior 9 tris (LODs 1/1/1/1), interior 7 tris (LODs 1/1/1/1)");
        }
        "rescue" => {
            assert_eq!(args[4..], ["2:INTERIOR", "5:g ñ"]);
            let copy = Path::new(&args[3]).join("content/cars").join(Path::new(&args[2]).file_name().unwrap());
            fs::create_dir_all(&copy).unwrap();
            fs::write(copy.join("rescatado"), "x").unwrap();
        }
        "check-car" if args[2].contains("ks_malo") => return 2,
        "interior" => println!("Interior: hay piezas de habitáculo, pero no cuelgan de COCKPIT_HR"),
        _ => {}
    }
    0
}

fn until(engine: &Engine, what: &str, done: impl Fn(&[Item]) -> bool) -> Vec<Item> {
    let start = Instant::now();
    loop {
        let items = engine.snapshot().items;
        if done(&items) {
            return items;
        }
        let states: Vec<_> = items.iter().map(|i| (&i.want.folder, i.state)).collect();
        assert!(start.elapsed().as_secs() < 30, "{what}: {states:?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if std::env::var_os(CHILD).is_some() {
        std::process::exit(fake(&args));
    }
    let root = std::env::temp_dir().join(format!("ac a evo ñ ({})", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let cars = root.join("ac").join("content").join("cars");
    for name in ["bueno", "vacio", "roto", "malo", "lento", "cerrado"] {
        fs::create_dir_all(cars.join(name).join("ui")).unwrap();
        fs::write(cars.join(name).join("data.acd"), "x").unwrap();
        fs::write(cars.join(name).join("a.kn5"), if name == "cerrado" { "__AC_SHADERS_PATCH_KN5ENC" } else { "x" }).unwrap();
        fs::write(cars.join(name).join("ui/ui_car.json"), format!("{{\"name\":\"Coche {name}\"}}")).unwrap();
    }
    fs::create_dir_all(cars.join("no_es_un_coche")).unwrap();
    fs::write(root.join("content.kspkg"), "x").unwrap();
    let data = root.join("datos");
    let places =
        Places { content: Some(root.join("content.kspkg")), cars: Some(cars.clone()), ace: root.join("ACE"), work: data.join("trabajo"), kept: data.join("anteriores") };
    let runner = Runner { exe: std::env::current_exe().unwrap(), places: places.clone() };
    let mods = places.mods();

    // El mismo nombre de carpeta en otro sitio no desaparece sin avisar.
    let twin = root.join("descargas").join("bueno");
    fs::create_dir_all(&twin).unwrap();
    fs::write(twin.join("data.acd"), "x").unwrap();
    fs::write(twin.join("a.kn5"), "x").unwrap();
    let library = library::scan(&runner, &[root.join("descargas").join("bueno")]).unwrap();
    assert_eq!(library.hidden, [twin]);
    let list = library.cars;
    assert_eq!(list.len(), 6);
    assert_eq!(list.iter().filter(|c| c.locked).map(|c| c.folder.as_str()).collect::<Vec<_>>(), ["cerrado"]);
    let want = |name: &str| {
        let car = list.iter().find(|c| c.folder == name).unwrap();
        Want { folder: car.folder.clone(), name: car.name.clone(), dir: car.dir.clone(), id: car.id.clone(), rescue: Vec::new() }
    };

    // Uno detrás de otro, y los que fallan no detienen a los demás.
    let engine = Engine::spawn(&data, || {});
    engine.configure(runner.clone(), true);
    assert_eq!(engine.add(["roto", "malo", "vacio", "bueno"].map(want).into()), 4);
    let items = until(&engine, "cola", |i| i.iter().all(|i| i.state.ended()));
    let states: Vec<_> = items.iter().map(|i| i.state).collect();
    assert_eq!(states, [State::Failed, State::Failed, State::Done, State::Done]);
    assert_eq!(items[0].error, "el modelo no tiene ruedas");
    assert_eq!((items[2].interior, items[3].interior), (Some(0), Some(7)));
    assert!(items[2].log.lock().unwrap().iter().any(|l| l.contains("COCKPIT_HR")));
    assert_eq!(owner(&mods, "ks_bueno_prueba", "bueno"), Owner::Same);
    assert_eq!(owner(&mods, "ks_bueno_prueba", "otro"), Owner::Other);
    assert_eq!(owner(&mods, "ks_malo_prueba", "malo"), Owner::Nobody);
    let left = || fs::read_dir(&places.work).unwrap().flatten().filter(|e| e.file_name() != "_vez").count();
    assert_eq!(left(), 0, "no queda nada en la carpeta de trabajo");
    assert!(store::history(&data)["bueno"].ok && !store::history(&data)["roto"].ok);

    // Parar el que está en marcha deja seguir al siguiente; repetir uno que espera no lo duplica.
    engine.clear();
    engine.add(vec![want("lento"), want("bueno")]);
    assert_eq!(engine.add(vec![want("bueno")]), 0);
    let part = places.work.join("ks_lento_prueba.kspkg.part");
    until(&engine, "arranque", |_| part.is_file());
    engine.remove(engine.snapshot().items[0].n);
    let items = until(&engine, "parar uno", |i| i.iter().all(|i| i.state.ended()));
    assert_eq!(items.iter().map(|i| i.state).collect::<Vec<_>>(), [State::Stopped, State::Done]);
    assert_eq!(left(), 0);

    // Parar todo vacía lo que espera.
    engine.clear();
    engine.add(vec![want("lento"), want("bueno"), want("vacio")]);
    until(&engine, "arranque", |_| part.is_file());
    engine.stop_all();
    let items = until(&engine, "parar todo", |i| i.iter().all(|i| i.state.ended()));
    assert_eq!(items.len(), 1);

    versions(&runner, &engine, &want);
    survives(&runner, engine, &data, &want);
    fs::remove_dir_all(&root).unwrap();
    println!("cola: bien");
}

fn finish(engine: &Engine, want: Want) -> Item {
    engine.clear();
    engine.add(vec![want]);
    until(engine, "uno", |i| i.iter().all(|i| i.state.ended())).remove(0)
}

/// Reemplazar, quitar y volver atrás, con la huella de cada versión.
fn versions(runner: &Runner, engine: &Engine, want: &dyn Fn(&str) -> Want) {
    let places = &runner.places;
    let mods = places.mods();
    let id = "ks_bueno_prueba";
    let live = || fs::read_to_string(mods.join(format!("{id}.kspkg"))).unwrap();
    let past = || engine.past("bueno").filter(|p| p.ok);
    let leftovers = || fs::read_dir(&mods).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).count();

    assert_eq!(finish(engine, want("bueno")).state, State::Done);
    let first = live();
    assert!(matches!(install::check(places, id, past().as_ref()), Health::Intact(_)));
    assert_eq!(finish(engine, want("bueno")).state, State::Done);
    let second = live();
    assert_ne!(first, second);

    // Volver cambia una por otra, así que se puede ir y venir.
    let back = || engine.record("bueno", install::restore(runner, id, "bueno", past()).unwrap());
    back();
    assert_eq!(live(), first);
    assert!(matches!(install::check(places, id, past().as_ref()), Health::Intact(_)));
    back();
    assert_eq!(live(), second);

    // Un paquete tocado se nota, y una versión guardada que cambió no vuelve al juego.
    fs::write(mods.join(format!("{id}.kspkg")), "otra cosa").unwrap();
    assert!(matches!(install::check(places, id, past().as_ref()), Health::Changed(_)));
    let saved = kept::file(places, id, "kspkg");
    fs::write(&saved, "manipulado").unwrap();
    assert!(install::restore(runner, id, "bueno", past()).unwrap_err().starts_with("La versión guardada cambió"));
    assert_eq!((live().as_str(), saved.is_file()), ("otra cosa", true));

    // Quitar también guarda.
    install::remove(places, id, "bueno", past()).unwrap();
    assert_eq!(owner(&mods, id, "bueno"), Owner::Nobody);
    back();
    assert_eq!(live(), "otra cosa");

    // El mod de otra persona no se quita, y si se reemplaza es el que se conserva pase lo que pase después.
    kept::forget(places, id).unwrap();
    fs::write(mods.join(format!("{id}.kspkg")), "ajeno").unwrap();
    fs::remove_file(mods.join(format!("{id}.json"))).unwrap();
    assert!(install::remove(places, id, "bueno", None).is_err());
    finish(engine, want("bueno"));
    finish(engine, want("bueno"));
    install::remove(places, id, "bueno", past()).unwrap();
    assert_eq!(kept::card(places, id).map(|c| c.own), Some(false));
    back();
    assert_eq!(live(), "ajeno");
    assert!(!mods.join(format!("{id}.json")).exists() && past().is_none());

    // Si no se puede guardar la versión anterior, no se reemplaza.
    let aside = places.kept.with_extension("aparte");
    fs::rename(&places.kept, &aside).unwrap();
    fs::write(&places.kept, "estorbo").unwrap();
    assert_eq!(finish(engine, want("bueno")).state, State::Failed);
    assert_eq!((live().as_str(), mods.join(format!("{id}.json")).exists()), ("ajeno", false));
    fs::remove_file(&places.kept).unwrap();
    fs::rename(&aside, &places.kept).unwrap();

    // Un corte a mitad de cambio se arregla al abrir.
    fs::rename(mods.join(format!("{id}.kspkg")), mods.join(format!("{id}.kspkg.viejo.tmp"))).unwrap();
    fs::write(mods.join(format!("{id}.kspkg.nuevo.tmp")), "medio").unwrap();
    install::recover(places);
    assert_eq!((live().as_str(), leftovers()), ("ajeno", 0));

    // Cortado con el json nuevo ya puesto: el mod de otra persona no hereda nuestro json.
    let tmp = |ext: &str, tag: &str| mods.join(format!("{id}.{ext}.{tag}.tmp"));
    let json = mods.join(format!("{id}.json"));
    fs::rename(mods.join(format!("{id}.kspkg")), tmp("kspkg", "viejo")).unwrap();
    fs::write(tmp("json", "viejo"), "").unwrap();
    fs::write(&json, "{\"cars\":[{\"aceconv_source\":\"bueno\"}]}").unwrap();
    install::recover(places);
    assert_eq!((owner(&mods, id, "bueno"), leftovers()), (Owner::Other, 0));

    // Cortado con el nuevo dentro y otra conversión guardada: el ajeno sustituye a la guardada, no se borra.
    kept::forget(places, id).unwrap();
    let old = places.work.join("otra");
    fs::write(&old, "conversión vieja").unwrap();
    kept::keep(places, id, &|_| old.clone(), kept::Card { own: true, ..Default::default() }).unwrap();
    fs::remove_file(&old).unwrap();
    fs::rename(mods.join(format!("{id}.kspkg")), tmp("kspkg", "viejo")).unwrap();
    fs::write(mods.join(format!("{id}.kspkg")), "nuevo").unwrap();
    fs::write(&json, "{\"cars\":[{\"aceconv_source\":\"bueno\"}]}").unwrap();
    // La siguiente conversión lo arregla antes de tocar nada, aunque no se haya vuelto a abrir la app.
    finish(engine, want("bueno"));
    assert_eq!(leftovers(), 0);
    assert_eq!(fs::read_to_string(kept::file(places, id, "kspkg")).unwrap(), "ajeno");

    // Con las piezas elegidas, el mismo coche sale con interior, y la copia temporal se borra.
    assert_eq!(finish(engine, want("vacio")).interior, Some(0));
    let item = finish(engine, Want { rescue: vec!["2:INTERIOR".into(), "5:g ñ".into()], ..want("vacio") });
    assert_eq!((item.state, item.interior), (State::Done, Some(7)));
    assert!(engine.past("vacio").unwrap().rescue.len() == 2 && !places.work.join("rescate").exists());

    // Un intento fallido no borra lo que se sabe del que está instalado.
    engine.record("roto", engine.past("vacio"));
    assert_eq!(finish(engine, want("roto")).state, State::Failed);
    let past = engine.past("roto").unwrap();
    assert!(past.ok && past.interior == Some(7) && past.error.contains("ruedas"));
}

/// Cerrar con la cola a medias y volver a abrir.
fn survives(runner: &Runner, engine: Engine, data: &Path, want: &dyn Fn(&str) -> Want) {
    let work = &runner.places.work;
    engine.clear();
    engine.add(["lento", "bueno", "vacio"].map(want).into());
    until(&engine, "arranque", |_| work.join("ks_lento_prueba.kspkg.part").is_file());
    let start = Instant::now();
    drop(engine);
    assert!(start.elapsed().as_secs() < 5, "cerrar no espera a que termine");
    fs::write(work.join("ks_nadie.kspkg"), "x").unwrap();

    let engine = Engine::spawn(data, || {});
    engine.configure(runner.clone(), true);
    let snap = engine.snapshot();
    assert!(snap.paused && !work.join("ks_nadie.kspkg").exists());
    assert_eq!(snap.items.iter().map(|i| i.want.folder.as_str()).collect::<Vec<_>>(), ["lento", "bueno", "vacio"]);
    std::thread::sleep(Duration::from_millis(100));
    assert!(engine.snapshot().items.iter().all(|i| i.state == State::Waiting), "en pausa no empieza nada");
    engine.remove(snap.items[0].n);
    engine.pause(false);
    let items = until(&engine, "seguir", |i| i.iter().all(|i| i.state.ended()));
    assert!(items.iter().all(|i| i.state == State::Done));
    drop(engine);
    assert!(store::queue(data).is_empty());

    // Uno ya convertido se instala al volver, sin convertirlo otra vez.
    let mut built = want("lento");
    built.id = "ks_listo".into();
    fs::write(work.join("ks_listo.kspkg"), "listo").unwrap();
    fs::write(work.join("ks_listo.json"), "{}").unwrap();
    store::save_queue(data, &[store::Pending { want: built, built: true, secs: 1.0, interior: Some(3) }]).unwrap();
    let engine = Engine::spawn(data, || {});
    engine.configure(runner.clone(), true);
    until(&engine, "instalar", |i| i[0].state == State::Done);
    assert!(runner.places.mods().join("ks_listo.kspkg").is_file());
}
