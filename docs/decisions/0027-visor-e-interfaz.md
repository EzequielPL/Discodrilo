# 0027. Visor e interfaz completa

- Estado: aceptada
- Fecha: 2026-12-07
- Requisitos: RF-9, §6 (UI), §7, §9; precisa ADR 0004, 0006 y 0024

## Decisión
1. **Endpoint**: `GET /api/v1/shares/{id}/preview?path=` (también `HEAD`). Requiere
   `view` (el admin siempre); mismas reglas de ruta, ocultos y symlinks que la
   descarga (ADR 0024). Carpetas → 400. Tipo no admitido → 415
   `UNSUPPORTED_FILE_TYPE`. Texto de más de 1 MiB (1 048 576 bytes) → 413
   `PAYLOAD_TOO_LARGE`. Soporta `Range`, `ETag` e `If-Range` como la descarga.
2. **Tipos** (lista cerrada, por extensión sin distinguir mayúsculas; nunca se
   examina el contenido):
   - Imagen: jpg/jpeg, png, gif, webp, avif, bmp, ico, svg (`image/svg+xml`).
   - PDF: pdf (`application/pdf`).
   - Texto (`text/plain; charset=utf-8`, siempre, sea cual sea el original): txt,
     md, log, csv, tsv, json, xml, yaml/yml, toml, ini, conf, cfg, env, srt, vtt,
     nfo, sh, bash, ps1, bat, py, js, mjs, cjs, ts, tsx, jsx, css, scss, html, htm,
     rs, go, java, kt, c, h, cpp, hpp, cs, rb, php, sql, lua, swift, dockerfile,
     gitignore… (sin extensión → no admitido). HTML y XML también como
     `text/plain`: nunca se interpretan.
3. **Cabeceras** en toda respuesta 2xx/206: `X-Content-Type-Options: nosniff`,
   `Content-Security-Policy: default-src 'none'; img-src 'self' data:;
   style-src 'unsafe-inline'; sandbox`, `Content-Disposition: inline` (nombre en
   `filename*` UTF-8), `Cache-Control: private, no-cache`,
   `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: no-referrer`.
4. **SVG sin scripts**: la interfaz lo muestra con `<img>` y el servidor añade la
   CSP `sandbox`, por si se abre directamente.
5. **PDF**: `pdfjs-dist` (versión reciente, worker local, cargado bajo demanda),
   con `isEvalSupported: false`, `enableScripting: false` y sin formularios
   interactivos; se renderiza en `<canvas>` página a página.
6. **Texto**: la interfaz lo decodifica como UTF-8 sustituyendo bytes inválidos y lo
   muestra en `<pre>` sin resaltado; más de 1 MiB → aviso y descarga.
7. **Navegación**: el archivo abierto va en la URL (`?ver=<nombre>`); Atrás cierra el
   visor. Anterior/siguiente recorre los archivos (no carpetas) de la carpeta
   actual en el orden de la tabla; los no admitidos muestran «No se puede
   previsualizar» con descarga. Teclas ← → y Esc. Descarga siempre visible.
8. **Menú lateral**: lista las carpetas autorizadas. «Transferencias» no es una
   página: abre y despliega el panel de subidas.
9. **Tipografía**: Geist y Geist Mono servidas localmente (paquetes
   `@fontsource-variable`, licencia OFL).
10. **Accesibilidad**: contraste AA en ambos temas (ADR 0006), foco visible, foco
    atrapado en diálogos, `prefers-reduced-motion`. axe en las E2E sin
    infracciones `serious` ni `critical`.
11. **E2E**: Playwright en `tests/e2e`, solo Chromium (escritorio y móvil), contra
    el binario real con shares temporales; job aparte en `ci.yml`.

## Fuera de alcance
Vídeo, audio, miniaturas, Office, edición de texto y selector de tema.

## Consecuencias
- pdf.js añade ≈ 1,5 MB a la imagen, descargado solo al abrir un PDF.
- Los casos con symlinks y permisos reales de las E2E solo corren en CI (Linux).

## Precisiones tras la auditoría (2026-12-08)
12. **CSP de la SPA**: `index.html` y todos sus recursos (no `/api` ni `/mcp`)
    llevan `Content-Security-Policy: default-src 'self'; script-src 'self';
    worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:
    blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri
    'none'; frame-ancestors 'none'; form-action 'self'`. El `index.html` de Vite
    no tiene scripts en línea; pdf.js (chunk dinámico) y su worker (`worker-src`)
    son del mismo origen y las fuentes Geist, locales. `'unsafe-inline'` solo en
    estilos (atributos `style` de React). Las E2E, incluidos el PDF pintado y
    axe, pasan con ella sin violaciones. Además bloquea cualquier manejador en
    línea (p. ej. de un SVG insertado por error).
13. **pdf.js 6**: ya no existe `isEvalSupported` (no genera código con `eval` ni
    `new Function`) y `enableScripting` solo lo lee la capa de anotaciones HTML,
    que no se usa; el motor de scripts (`pdf.sandbox`) no se carga. Se pasan
    igualmente, con `enableXfa: false`, por si una versión futura las recupera.
14. **Anotaciones**: `AnnotationMode.ENABLE`: se pinta en el canvas la apariencia
    de las anotaciones (sellos, campos rellenos), sin capa HTML ni formularios
    interactivos.
15. **Límites del PDF**: zoom acotado a 25–400 %; el canvas no pasa de 2^24
    píxeles (ancho × alto × dpr², como `maxCanvasPixels` de pdf.js): por encima se
    reduce la resolución de render y se mantiene el tamaño en pantalla.
16. **Sin cmaps, fuentes estándar, wasm ni perfiles ICC de pdf.js**: servirlos
    amplía alcance y tamaño de la imagen. Algunos PDF (CJK con cmaps externos,
    imágenes JPEG 2000, perfiles ICC, fuentes estándar no incrustadas) pueden
    verse mal o fallar; el error ofrece la descarga.
17. **Cerrar sesión** responde con `Clear-Site-Data: "cache"` para que no queden
    previsualizaciones en la caché del navegador (solo la caché: la cookie ya se
    borra y el almacenamiento local guarda preferencias).
18. **Teclado**: ← → no cambian de archivo si el foco está en contenido que aún se
    puede desplazar en esa dirección (texto sin ajuste, PDF ampliado, que es
    enfocable); al llegar al borde, sí. Un avance que espera la página siguiente
    del listado se descarta si entretanto se cierra el visor o cambian la carpeta
    o el archivo.
19. **Backend del visor**:
    - El tipo se comprueba tras la autorización y las reglas de ruta de la
      descarga: un 415 nunca revela más que la descarga.
    - Una carpeta (también la raíz) → 400 `INVALID_INPUT`.
    - Sin 304: no se evalúa `If-None-Match` (`ETag` e `If-Range` como la descarga).
    - `.ico` → `image/x-icon`.
    - Un symlink interno se clasifica por la extensión del enlace, no del destino.
    - 413 (texto de más de 1 MiB) también con `Range` y con `HEAD`.
    - `Dockerfile` sin extensión no se admite (solo `*.dockerfile`).
    - `UNSUPPORTED_FILE_TYPE` pasa de 400 a 415.
    - `nosniff` va en el contenido y en los errores del propio visor; los
      rechazos previos (401, 409, consulta mal formada) son errores comunes JSON.
