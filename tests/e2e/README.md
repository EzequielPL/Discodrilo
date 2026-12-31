# Pruebas end-to-end

Playwright (solo Chromium) contra el **binario real** con shares temporales
(ADR 0004 y 0027 §11). Proyecto npm propio en esta carpeta.

## Ejecutarlas

```bash
# 1. Frontend compilado (el binario lo embebe) y binario de depuración
(cd frontend && npm ci && npm run build)
cargo build -p discodrilo

# 2. Dependencias y navegador (una vez)
cd tests/e2e
npm ci
npx playwright install chromium          # en Linux/CI: --with-deps chromium

# 3. Pruebas
npm test                                  # preparación + escritorio + móvil
npm run test:escritorio                   # o: npx playwright test --project=móvil
npm run report                            # informe HTML de la última ejecución
```

`global-setup.ts` (con `support/servidor.ts`) busca `target/debug/discodrilo(.exe)` (o
`$CARGO_TARGET_DIR/debug/…`, o la ruta de `DISCODRILO_BIN`), crea un directorio
temporal con `shares/` y `data/`, lo arranca con `DISCODRILO_SHARES_DIR` /
`DISCODRILO_DATA_DIR` (ADR 0017) en un puerto libre de `127.0.0.1` y lo para al
terminar (también si Playwright se interrumpe con Ctrl+C o SIGTERM). También levanta un
GitHub simulado (`DISCODRILO_RELEASES_URL`): las pruebas no salen a internet. Si falta el
binario o el frontend, borra el temporal antes de fallar. Con
`DISCODRILO_E2E_KEEP=1` se conserva el temporal (incluye `servidor.log`).

En depuración rust-embed lee `frontend/dist` del disco; la CI compila con
`cargo build -p discodrilo --features rust-embed/debug-embed` para probar los
recursos incrustados como en release (también vale en local).

Carpetas montadas: `Documentos` (con `notas.txt`, `Proyectos/` y `Visor/` con PNG,
SVG con `<script>`, PDF mínimo válido, texto y un `.bin` no previsualizable) y
`Fotos`. En Linux, además, `Documentos/Enlaces/fuera` es un symlink que sale del
share. Montarlas no las comparte (ADR 0034): `preparación` añade las dos enteras.
`Disco escritorio` y `Disco movil` quedan sin añadir para `carpetas.spec.ts`, uno por
proyecto. El servidor las ve todas como carpetas: un disco exige un dispositivo montado de
verdad, así que en `discos.spec.ts` se simulan.

## Proyectos

| Proyecto | Qué hace |
|---|---|
| `preparación` | Bienvenida (validación, primer admin y primera carpeta), usuarios `editora` (`editar`) y `lector` (`ver`) y sus sesiones |
| `escritorio` | Todos los `specs/*.spec.ts` con Desktop Chrome |
| `móvil` | Los mismos con un Pixel 7 emulado en Chromium |

## Flujos cubiertos (`specs/`)

| Archivo | Flujo |
|---|---|
| `preparacion.setup.ts` | Setup: la bienvenida cabe sin scroll a 1280×720, 1366×768, 1920×1080 y 390×844 (ADR 0027 §56); errores de validación, crear admin, «Elige tus carpetas» añade una carpeta montada entera, que se puede volver a abrir como «Ya añadida», y sale solo esa en Inicio (ADR 0034), la bienvenida desaparece |
| `auth.spec.ts` | Login: marca, un solo `h1`, panel ilustrado solo en escritorio (oculto a la tecnología de apoyo, sin imágenes externas), sin desbordar en móvil y botón de 44 px; sin scroll a 1280×720, 1366×768 y 1920×1080 (§56); error y retorno a la ruta original; ver la contraseña sin perder el foco ni el cursor (§135); cerrar sesión |
| `explorador.spec.ts` | Doble clic real del ratón a 768, 1024, 1220, 1280, 1366 y 1440 px, en Cuadrícula y en Lista: abre la carpeta pulsada y la barra no cambia de alto ni desborda al seleccionar (ADR 0027 §81); un clic en el nombre abre la carpeta o el archivo sin seleccionarlo, el segundo clic de un doble clic no toca lo que aparece debajo, y mano en el nombre y flecha en la fila (§141 y §142); carpeta con punto: abrir, recargar y enlace directo (§85); menú contextual sobre la fila (§80), la cabecera de columnas con y sin selección, las tarjetas de Inicio, el menú lateral y las migas, y sin el menú del navegador salvo en los campos de texto (§94); acciones visibles para admin, `editar` y `ver` (en escritorio, «Subir» con Archivos y Carpeta y «Nueva carpeta» como botón aparte en la misma línea, que se oculta con selección, §62); `ver` no puede modificar (tampoco por API); búsqueda con la carpeta de cada resultado y sin resultados (estado vacío); menú lateral; Geist servida como `font/woff2`; symlink deshabilitado (solo Linux) |
| `vistas.spec.ts` | Vistas de las carpetas (ADR 0027 §103 y §109): Cuadrícula al empezar, con los archivos en tabla debajo; «Ver las N carpetas» con más de 8 (4 en móvil en Cuadrícula) en las dos vistas y el foco en la primera que aparece (§111), y todas si no hay archivos (§120); Lista, con las carpetas en su propia tabla sin casillas, la de archivos igual que antes y «Modificado» alineado, que se recuerda al recargar y en otra carpeta; sin «Vista» en una carpeta vacía ni en una que solo tiene archivos (§131). En las dos vistas, selección sin casillas en las carpetas: clic, Ctrl, Mayús (también hasta un archivo), Escape, flechas, Inicio, Fin, Ctrl+A e Intro, con la marca visible, la casilla de cabecera solo para los archivos y sin que se mueva nada al seleccionar (escritorio); pulsación larga, toques y «Seleccionar» del menú (móvil); con una carpeta seleccionada, axe en claro y oscuro y sin desbordar a 320, 390, 768 y 1280 px. A 1024×768, dos líneas de carpetas con su desplazamiento, por teclado y con la rueda, y todas si hay alto (§151); la barra del listado, solo con el ratón encima (§152) |
| `subidas.spec.ts` | Subida con conflicto: tamaño de los dos archivos, axe en claro y oscuro y «Guardar los dos» (ADR 0027 §116); la subida sigue al navegar a Papelera y con el panel oculto (PATCH de tus retenido) y acaba en el historial de «Transferencias», también tras recargar; una cancelada aparece en el historial de su usuario, que no ve las de otros y puede borrarlo, con axe en claro y oscuro (ADR 0026 §29); cancelar con una parte subida pregunta antes, con axe en claro y oscuro (ADR 0027 §124); un 502 en `PATCH` y en `HEAD` reanuda la misma subida, con un solo `POST` y contenido idéntico (ADR 0026 §26); conflicto sin decidir que se resuelve tras recargar (§27); subidas a medias en «Transferencias» (ADR 0027 §108): seguir tras recargar y desde otro navegador con contenido idéntico y sin otro `POST`, rechazo de un archivo de otro tamaño, enlace desde «Revisar la subida», cancelar y volver a subir, y conflicto decidido sin elegir el archivo, con axe en claro y oscuro; cerrar sesión pregunta antes, cancela la subida a medias y libera el destino (§28 y ADR 0027 §144); soltar archivos (arrastre real de Chromium por CDP) con `ver` en el explorador o en Inicio no muestra overlay, no sube nada, no cambia la URL y el navegador no lo abre (`dragover` cancelado con efecto `none`), y con `editar` sigue subiendo (ADR 0027 §54) |
| `mover.spec.ts` | Mover y «Deshacer», comprobado en disco (ADR 0027 §126); con el nombre ocupado, «Guardar los dos» sin tocar el que estaba y vuelta con el nombre original (§125); aviso al renombrar sin la extensión (§128); axe en claro y oscuro |
| `papelera.spec.ts` | Eliminar sin diálogo y «Deshacer» con uno y con varios, comprobado en disco (ADR 0027 §113); el aviso no tapa las últimas filas ni mueve ninguna al salir o irse, tampoco con el teclado, y una lista corta no se alarga (§150, escritorio); restaurar desde la Papelera: aviso de 30 días, «Ubicación original», aviso «Se restauró … en …»; admin: «Todas» y filtro por carpeta, confirmación de «Vaciar papelera» con el alcance de cada caso (se cancela), borrado definitivo con el botón de icono (nombre accesible, `title`, 44 px en móvil, en la misma fila que «Restaurar») y confirmación |
| `estados.spec.ts` | Estados vacíos y errores: carpeta vacía con `editar` (zona de soltar que llega al pie de la ventana a 1280×720 y 1920×1080 sin scroll de página, «Subir ▾» abre el menú con Archivos y Carpeta, «Nueva carpeta» abre el diálogo; en móvil sin borde) y con `ver` (texto neutro); carpeta inexistente (404) con «Ir a «Documentos»» e «Ir a Inicio»; axe en claro y oscuro en carpeta vacía, búsqueda sin resultados y 404 |
| `visor.spec.ts` | Imagen, SVG sin ejecutar su `<script>` ni sus manejadores `onload`/`onerror` (`window.__svg` sigue sin definir; en `<img>` y abierto directamente con CSP `sandbox`), PDF pintado en `<canvas>`, texto en Geist Mono, no previsualizable, anterior/siguiente, ← y Atrás cierra; PDF de una página sin navegación de páginas. PDF de 12 páginas (ADR 0027 §32–36 y §63): las 12 páginas en el DOM una debajo de otra y centradas, nunca más de 4 canvas (la primera se libera al desplazarse), un solo desplazable; desplazarse cambia el campo, Fin/Inicio/Av Pág desplazan de forma nativa, ir a página desplaza hasta ella (arriba) y la pinta; a 1440 px la página no pasa de 56,25rem (1012,5 px con la escala de 112,5 %: 170 %), en móvil a 390 px ajusta al ancho y la barra cabe en una fila con áreas de 44 px; ir a página (Intro, salir del campo, valores fuera de rango, ← → en el campo no cambian de archivo, Escape cierra). Nombre largo en dos líneas en móvil con `title`, «Ajustar líneas» como interruptor y «No encontrado» sin Descargar; axe en claro y oscuro |
| `robustez.spec.ts` | Uso diario (ADR 0024 §16 y 0027 §156–160): números por su valor; textos en Windows-1252 y UTF-16; JPEG cortado al 60 y al 98,5 % con aviso, y sin él uno entero y un PNG transparente llamado `.jpg`; descargar un archivo ya borrado avisa y actualiza la lista; 520 archivos: «500 de 10.520 seleccionados», casilla a medias y barra en una línea de 640 a 1440 px (en móvil, a 320 px); la web con y sin gzip |
| `movil.spec.ts` | Lista compacta, menú por elemento (con «Seleccionar»; en una carpeta, «Descargar» la baja en ZIP, ADR 0027 §129), nombre de carpeta en dos líneas (§130), pulsación larga, botón flotante (Subir archivos, Subir carpeta, Crear carpeta), «Descargar todo» solo sin selección (§143) y barra de secciones al pie sin carpetas: cabe sin desplazarse, se entra en una carpeta desde el mosaico del Inicio, migas y título dicen dónde se está e Inicio queda marcado como sección (`aria-current="true"`, ADR 0027 §114) (solo `móvil`) |
| `interfaz.spec.ts` | Explorador (ADR 0027 §20–27): a 1440 px título, «N elementos», barra en una línea y sin scroll de página; caja ajustada con pocas filas; teclado (flechas, Mayús, Ctrl, Espacio, Inicio) y foco al entrar/volver (Intro, Atrás, migas); títulos de pestaña. Móvil: un solo scroll, migas compactas con «…», casilla táctil, barra de selección en una fila, aviso sin solaparla y sin selección al crear; axe en esos estados. Escala de escritorio (§50): a 1280 y 1920 px, 1rem = 18 / 20 px y la fila virtual (y la cabecera de columnas) mide 3rem y empieza donde acaba la anterior, también tras desplazar (sin solapes). Inicio (§51): a 1440 y 1920 px usa el mismo ancho y columna que el explorador, mosaico alineado a la izquierda, insignia sin estirarse y sin scroll horizontal. Menú lateral con muchas carpetas (§67, §101 y §122): solo se desplazan ellas, con degradado y sin barra a la vista en reposo; los grupos se pliegan y se recuerda, axe desplegados y plegados. Detalles (§37–43): botones de 44 px en móvil y 2,5rem en escritorio, borrado múltiple y «Deshacer», diálogo «Renombrar», insignias de permiso con axe en claro y oscuro, sin Papelera para `ver` (en móvil, sin carpetas en la barra), que no tiene «Transferencias» (§149). Barra móvil (§114): a 360 y 390 px, las 5 secciones del admin al pie en una fila, de 44 px, con su nombre a la vista, sin desbordar, axe en claro y oscuro. Usuario al pie del menú de escritorio y en la cabecera de móvil (§89 y §115): nombre o inicial, menú con «Mi cuenta» y «Cerrar sesión» entero a la vista desplegado y contraído, axe en claro y oscuro |
| `disposicion.spec.ts` | Bloque 9 (ADR 0027 §57–61): «Usuarios» en móvil como lista sin scroll horizontal, menú «⋯» de 44 px con «Eliminar usuario» y su confirmación (§117), desactivado con su motivo en el único administrador (§119), y axe en claro y oscuro (en escritorio, tabla); panel de subidas a 1280×720, 1920×1080 y en móvil: al aparecer, ocultarse, cerrarse y volver no mueve filas, cajas ni scroll (ADR 0027 §91), no se cruza con el menú lateral ni con el botón «Subir» ni la barra de selección de móvil, cerrado la última fila se puede pulsar y, oculto, el cocodrilo acaba en un ✓ y se va (§95); mismo contenedor (x y ancho) y título alineado en Inicio, explorador, Transferencias, Papelera, Mi cuenta, Usuarios y 404; a 768 px la tabla oculta «Tipo» y cabe entera en las dos vistas (§107); Inicio sin carpetas con «Hola» como título, sin franja ni flecha de subir, axe en claro y oscuro, y la ficha de un usuario normal sin el aviso del único administrador; contorno de foco entero en el menú lateral y en las filas (§133) |
| `buscador.spec.ts` | Buscador flotante (ADR 0027 §93): en Inicio, un campo en escritorio (§115) y la lupa en móvil (44 px); Ctrl+F lo abre sin mover el contenido, flechas e Intro hasta abrir el resultado, con el visor abierto no se intercepta, el historial sigue tras recargar y un clic fuera cierra (solo escritorio); cabe en la ventana, Escape borra y luego cierra devolviendo el foco, axe en claro y oscuro vacío, con resultados en todas las carpetas y en una, y con historial |
| `actualizaciones.spec.ts` | Versiones nuevas (RF-12, ADR 0031 y 0032): Ajustes consulta de verdad un GitHub simulado y guarda el interruptor; aviso emergente, contador y panel de Notificaciones dentro de la ventana, «Cómo actualizar» y Ajustes con axe en claro y oscuro; panel junto al menú contraído; la guía cabe en la ventana, se desplaza hasta el final y no corta ninguna orden; sin ser admin no hay nada ni se entra por la dirección |
| `carpetas.spec.ts` | Carpetas y discos (RF-13, ADR 0034): Inicio avisa de lo montado sin añadir; desde Ajustes se añade una carpeta de un montaje con el teclado (el foco sigue a la carpeta abierta y vuelve al botón) y se quita, e Inicio cambia sin recargar; un montaje con algo añadido aún se puede añadir entero, y una carpeta añadida se abre pero no se añade dos veces; un montaje y una carpeta suya a la vez, sin simular (§12): quien solo tiene la carpeta no ve el montaje, ni por API, y quien tiene el montaje no puede renombrar ni eliminar la carpeta, con el aviso de que se comparte por separado; el enlace a una carpeta quitada lo dice; Ajustes, «Añadir carpeta», «Quitar» y el paso de la bienvenida con axe en claro y oscuro, sin desbordar; sin ser admin no hay aviso ni se entra, tampoco por API |
| `discos.spec.ts` | Discos enteros, con las respuestas del servidor simuladas (ADR 0034 §11–13): Inicio con barra, cifras y «Casi lleno», carpetas con su disco y, si no se ve el disco, lo libre, y el aviso de lo que falta por añadir; menú lateral desplegado y contraído; permisos de un usuario con lo que incluye un disco y lo que ya da; Ajustes con «Casi lleno», la ubicación de cada carpeta y «Quitar disco»; guía «Cómo conectar otro disco o carpeta»: foco, órdenes y ejemplo que siguen a la ruta, el nombre y «Solo lectura», errores, ninguna petición al escribir (salvo la letra de las órdenes), cabe en la ventana y no corta ninguna orden. axe en claro y oscuro y sin desbordar desde 320 px |
| `usuarios.spec.ts` | Permisos sin guardar (ADR 0027 §112): fila marcada, barra al pie a la vista (en móvil, encima de la de secciones), pregunta al salir, guardar, descartar y salir sin guardar, comprobado por API. Datos (§118): «Guardar datos» solo activo con cambios, pregunta al cerrar sesión (solo se cancela: la sesión es compartida) y al pasar a administrador; axe en claro y oscuro. Crear usuario sin datos lleva al primer error (§139). Con el teclado, el contorno del foco cabe entero y no queda bajo la barra móvil (§140) |
| `accesibilidad.spec.ts` | axe (WCAG 2.x A/AA) sin infracciones `serious`/`critical` en login, Inicio, explorador, búsqueda, visor, panel de subidas, Transferencias, aviso con «Deshacer», Papelera, Mi cuenta, Usuarios, Usuario y 404, en tema claro y oscuro |

El análisis de axe compartido está en `support/axe.ts`. En móvil mide con la barra de secciones al
final del contenido, para que un botón a medio tapar al pie no cuente como pequeño.

Omitidas en Windows: el caso de symlinks (crear symlinks exige privilegios);
corre en la CI (Linux, job `e2e` de `.github/workflows/ci.yml`). El formulario
de la bienvenida no se analiza con axe porque deja de existir tras el setup; el paso de
las carpetas, sí (`carpetas.spec.ts`).

## Capturas del README

`npm run capturas` (configuración `playwright.capturas.config.ts`, carpeta
`capturas/`) no es una prueba: arranca el mismo binario con datos de ejemplo
(`capturas/preparar.ts`: «Películas», «Documentos», «Fotos» y «Disco E» enteras y, aparte,
una carpeta de «Disco E»; imágenes y PDF generados) y guarda en `docs/screenshots/` las capturas del
README, en tema claro y oscuro, escritorio 1280×800 y un Pixel 7 a escala CSS. Que
«Disco E» sea un disco y el espacio de todo son simulados: sin dispositivos montados solo
hay carpetas, y no se muestra el espacio del equipo donde se hacen. Mismos requisitos
previos que las pruebas; el temporal se borra al terminar.
