# AC a EVO

App de Windows en Rust y egui que convierte coches de Assetto Corsa en mods de Assetto Corsa EVO, en cola. Solo hace eso.

El conversor es el de [ACECM](https://github.com/WhoaThatCombo/AC-evo-content-manager-) (`../converter`), sin cambios. Esta carpeta añade la interfaz, la cola y la instalación.

## Qué hace

- Lista los coches de tu Assetto Corsa con su foto. También acepta carpetas sueltas: botón + o arrastrarlas a la ventana.
- Eliges varios y se convierten uno detrás de otro. Si uno falla, dice por qué y sigue con el siguiente.
- Comprueba cada coche antes de instalarlo en `Saved Games\ACE\mods`. Con EVO abierto, espera a que lo cierres.
- Marca los coches que salen **sin interior**, busca el motivo en el modelo (clic derecho, «Revisar su interior») y puede **rescatarlo**: convierte desde una copia temporal con esas piezas puestas donde el conversor las busca. El coche original no se toca. Es experimental: el resultado hay que mirarlo en EVO.
- **Vuelve atrás.** Al reemplazar o quitar un mod guarda el anterior, uno por coche, y lo devuelve si su SHA-256 no cambió. Si el anterior era de otra persona, ninguna conversión lo pisa.
- **Comprueba** si un mod instalado sigue como se instaló, comparando su SHA-256. Detecta cambios; no dice quién hizo el mod.
- Filtra los que fallaron o salieron sin interior, los reintenta de una vez y copia un informe sin tu nombre de usuario.
- La cola se puede pausar y sobrevive al cierre: al volver está en pausa.

## Qué no hace

- Circuitos: instalarlos obliga a escribir dentro del `content.kspkg` del juego.
- Coches protegidos por su autor que el conversor no puede abrir: aparecen como «Protegido».
- Rescatar el interior de un modelo con la protección de su autor, aunque el conversor pueda abrirlo.
- Conectarse a internet, abrir puertos o modificar los archivos de los juegos.

Los ajustes y la carpeta de trabajo están en `%LOCALAPPDATA%\AcAEvo`.

## Compilar

En Windows, con Rust y las Build Tools de Visual Studio:

```
cd convert-app
cargo build --release
```

Desde Linux, con mingw-w64: `./compilar-gnu.sh`.

`cargo test` prueba la cola con un conversor de mentira; no necesita los juegos.

## Cómo está hecho

- `cli.rs`: el conversor va dentro del mismo `.exe` y corre como proceso aparte. `build.rs` incluye su línea de comandos sin copiarla.
- `runner.rs`: lanza, escucha y para ese proceso. Si la app se cierra, Windows lo termina.
- `engine.rs`: la cola. `install.rs`: del trabajo al juego. `library.rs`: qué coches hay. `interior.rs`: por qué falta un interior. `rescue.rs`: la copia con el modelo retocado. `kept.rs`: la versión anterior y las huellas.
- `app.rs` y compañía: la interfaz.

## Licencia

GPL-3.0-or-later, como ACECM y su conversor: ver [LICENSE.txt](../LICENSE.txt) y [CREDITS.md](../CREDITS.md). Fuentes: Inter (OFL) y Lucide (ISC), con su licencia en `assets/fonts`.
