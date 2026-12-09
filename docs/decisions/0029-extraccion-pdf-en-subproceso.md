# 0029. Extracción de texto PDF en un subproceso aislado

- Estado: aceptada
- Fecha: 2026-12-09
- Requisitos: RF-11, §6 (límites); sustituye las defensas 1 y 2 del ADR 0022 y
  precisa el «un proceso» del ADR 0002 y de `AGENTS.md`

## Contexto
La auditoría de la fase 6 reprodujo tres fallos graves de la extracción dentro del
proceso del servidor, que ninguna defensa interna puede contener:

- **A1**: un PDF de 723 B con un Form XObject que se dibuja a sí mismo (`/X1 Do`)
  hace recurrir sin límite a `pdf-extract` 0.12.1 (`Do`, `lib.rs` ~1860): la pila
  se desborda y el proceso del servidor **aborta** (no es un pánico recuperable).
- **A2**: un PDF de 2,9 KB con 12 niveles de XObject × 10 llamadas ejecuta
  indefinidamente y retiene para siempre el turno único de extracción.
- **A3**: la prevalidación léxica del ADR 0022 (defensa 1) se salta al menos de
  seis formas (espacios tras `stream`, `/obj` dentro del diccionario, `/Filter`
  anidado, nombres con escapes `#74`, doble `FlateDecode`, deflate crudo tras una
  cabecera zlib inválida; también `/Length` indirecto y `/Encr#79pt`), y además
  era cuadrática (9,9 s con 1 MiB).

## Decisión
1. **Subproceso del mismo binario**: cada extracción lanza `current_exe()` con el
   subcomando oculto `__extract-pdf` (no se documenta como uso). `main.rs` lo
   despacha antes que nada: sin leer la configuración, sin
   `privileges::prepare`, sin runtime de tokio y sin abrir `/data` ni `/shares`.
   El hijo hereda el usuario ya sin privilegios (`PUID:PGID`) y no abre archivos
   ni red.
2. **Entrada y salida**: el padre lee el archivo con las reglas de ruta de siempre
   (≤ 1 MB) y pasa los bytes por stdin; el hijo devuelve el texto por stdout, como
   mucho 1 MB + 1 bytes. El padre lee ese máximo: si sobra, corta en 1 MB sin
   partir un carácter y avisa (ADR 0009, 0022 §4). El stderr del hijo se lee
   acotado a 4 KB solo para el log de depuración; nunca llega al cliente.
3. **Códigos de salida**: 0 texto; 20 PDF cifrado (también con solo contraseña de
   propietario); 21 sin texto extraíble; 22 PDF dañado (incluido un pánico normal,
   recogido con `catch_unwind` dentro del hijo). Cualquier otra terminación
   (señal, código desconocido, tiempo agotado, desbordamiento de pila, falta de
   memoria) → `UNSUPPORTED_FILE_TYPE` «No se pudo extraer el texto del PDF.».
4. **Límites que el hijo se aplica al empezar** (Linux/Unix, crate `nix`):
   `RLIMIT_AS` 512 MiB, `RLIMIT_CPU` 10 s (duro 11 s), `RLIMIT_FSIZE` 0,
   `RLIMIT_NOFILE` 16 y `RLIMIT_CORE` 0; en Linux, además,
   `PR_SET_PDEATHSIG(SIGKILL)` y `PR_SET_NO_NEW_PRIVS`. Nunca se sube un límite
   duro ya más bajo. Si no puede aplicarlos, sale sin extraer (fallo genérico).
   En **Windows** (solo desarrollo) no hay límites del sistema: solo protegen el
   tiempo máximo y el proceso aparte.
5. **Padre** (`tokio::process`): entorno vacío (`env_clear`; en Windows solo
   `SystemRoot`), las tres tuberías, `kill_on_drop(true)`, escritura de stdin y
   lectura de stdout/stderr concurrentes, y **10 s** en total: si se agotan, el
   hijo se mata y se espera. Si la petición se cancela, el hijo muere igual.
6. **Concurrencia 1** (ADR 0022 defensa 3, se mantiene): un semáforo permite un
   solo hijo a la vez en todo el servidor; el turno se libera siempre (fin,
   muerte, tiempo o petición cancelada). No se sube a 2: con 512 MiB por hijo, 1
   acota la memoria extra del contenedor y un PDF hostil solo retrasa ≤ 10 s a
   los demás lectores de PDF.
7. **Sin prevalidación**: se elimina la defensa 1 del ADR 0022 (su protección era
   ilusoria) junto con `flate2` como dependencia de producción. Se conserva solo la
   firma `%PDF-` al principio para decidir que es un PDF. La defensa 2
   (`spawn_blocking` + `panic = "unwind"`) la sustituye el `catch_unwind` del hijo
   y el aislamiento del proceso.
8. **Ejecutable configurable solo en código**: `AppState::pdf` (`Extractor`) usa
   `current_exe()`; las pruebas de integración fijan
   `CARGO_BIN_EXE_discodrilo` (su propio ejecutable es el de la prueba). No hay
   variable de entorno para cambiarlo.

## Precisión del ADR 0002
«Un proceso» significa un único proceso **de larga duración** en el contenedor, sin
supervisor ni servicios auxiliares. La extracción PDF lanza hijos **efímeros** del
mismo binario, con los límites anteriores, uno a la vez, que mueren en ≤ 10 s.

## Consecuencias
- Un PDF hostil ya no puede tumbar el servidor ni bloquear el turno de extracción:
  A1 termina el hijo (pila), A2 lo corta el tiempo, A3 `RLIMIT_AS` (Linux) o el
  tiempo. Pruebas en `backend/tests/mcp.rs` con los PDF del auditor construidos a
  mano; la de las bombas de memoria solo en Linux.
- Cada lectura de PDF cuesta un `fork`/`exec` (milisegundos) además de la extracción.
- `panic = "unwind"` se mantiene en release: el `catch_unwind` del hijo lo necesita
  para distinguir «dañado» de un fallo genérico.
- Binario release musl amd64 con `strip`: 10 045 552 bytes frente a 9 975 696 antes
  del cambio (+69 856 B; `tokio` con `process` y `nix` con `resource`/`process`/
  `signal`), medido el 2026-12-09.
