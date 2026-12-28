# 0026. Subida reanudable

- Estado: aceptada
- Fecha: 2026-12-07
- Requisitos: RF-5, §6, §7, §9; precisa ADR 0005 y 0008

## Decisión
1. **Destino**: `POST /api/v1/uploads` lleva en `Upload-Metadata` (base64, tus 1.0)
   `share_id`, `path` (ruta relativa completa del archivo, con las subcarpetas de
   una subida de carpeta) y `policy` ∈ {`fail`, `replace`, `rename`}; `filename` se
   admite y se ignora. «Omitir» no crea subida. Sin `Upload-Defer-Length`, sin
   `creation-with-upload`, `checksum`, `expiration` ni `concatenation`.
2. **Offset**: solo avanza al terminar un `PATCH` completo y tras `fsync`. Un cuerpo
   cortado a mitad se descarta (se trunca al offset confirmado); el cliente usa
   trozos de 8 MiB (ADR 0005), así que se repite como mucho un trozo.
3. **Publicación**: al confirmar el último byte (o en el `POST` si `Upload-Length:
   0`) se revalidan permisos, `ro` y conflictos, se crean los padres que falten
   (las carpetas existentes se fusionan) y se hace `rename` atómico. Si aparece un
   conflicto no previsto, la subida pasa a `conflict` y conserva el staging.
   `GET /api/v1/uploads/{id}` devuelve el estado en JSON y
   `POST /api/v1/uploads/{id}/finish {"policy"}` publica sin retransmitir (decidir
   un conflicto o reintentar una publicación cortada). El último `PATCH` responde
   204 aunque la subida quede en `conflict`; el cliente consulta el estado.
4. **Renombrar**: el nombre libre (`archivo (1).ext`, `(2)`…; las carpetas no
   tienen extensión) se calcula al publicar; si no cabe en 255 bytes, `conflict`.
5. **Reemplazar**: `rename` atómico sobre el archivo existente, sin papelera
   (ADR 0008). Si el destino es una carpeta (o un symlink), no se reemplaza: 409.
6. **Excluidos**: `.DS_Store`, `Thumbs.db`, `desktop.ini` y `._*` (sin distinguir
   mayúsculas) y cualquier componente oculto. El frontend no los envía; el
   servidor los rechaza al crear (400) y el plan los marca `excluded`.
7. **Restricciones**: solo quien creó la subida la ve o continúa (otros: 404);
   puede terminarla aunque ya no tenga permiso. Un segundo `PATCH` simultáneo → 409.
   Dos subidas activas al mismo destino → 409. Si `Upload-Length` supera el espacio
   libre conocido → 507 `INSUFFICIENT_STORAGE`; disco lleno a mitad → 507 y se
   puede reintentar. Cada petición revalida `editar` y el montaje escribible.
8. **Limpieza (24 h)**: las subidas sin actividad válida en 24 h se borran (staging y
   registro); los restos sin registro en `.discodrilo/uploads` con más de 24 h
   también. Las completadas conservan su registro 24 h para respuestas idempotentes.
9. **Recuperación**: al arrancar, `receiving` ajusta el staging al offset confirmado;
   `committing` se resuelve según el disco (sin staging y con destino → completada;
   con staging → vuelve a esperar `finish`); `terminating` termina el borrado.
10. **Aceptación de 20 GB**: procedimiento manual (`tests/acceptance`, fila 4) sobre
    la imagen; las pruebas automáticas usan archivos de decenas de MB, cortes en cada
    estado y SHA-256.

## Consecuencias
- Hacer `fsync` cada 8 MiB puede frenar discos mecánicos; el tamaño de trozo se
  ajusta tras medir.
- Un montaje anidado dentro del share impide publicar (`CROSS_DEVICE_OPERATION`); el
  staging se conserva hasta terminar o caducar.
- Reanudar tras cerrar el navegador requiere volver a elegir el archivo.

## Precisiones tras la auditoría (2026-12-07)
11. **Cupo**: cada usuario puede tener como mucho 1000 subidas sin completar
    (`receiving`, `committing`, `conflict`, `terminating`); el `POST` siguiente →
    409 `TOO_MANY_UPLOADS`. Las completadas no cuentan
    (`MAX_ACTIVE_UPLOADS_PER_USER`).
12. **Candado ocupado → 423**: un `PATCH` o `finish` con otra petición de la misma
    subida en curso, o un `DELETE` que sigue ocupado tras esperar 10 s, responde
    `423 UPLOAD_LOCKED` (reintentable en tus), no 409 como decía §7. Un cuerpo de
    `PATCH` cortado o sin datos durante 20 s → `408 TRANSFER_INTERRUPTED`,
    también reintentable. Tras un corte de red el `PATCH` viejo retiene el candado
    hasta esos 20 s; los reintentos del cliente (0, 1, 3, 5, 10, 20 y 30 s) lo
    cubren.
13. **Último `PATCH`**: la recepción y la publicación corren en una tarea que no
    se cancela con la petición; si el cliente se va tras el último byte, la subida
    se publica igual. Si aun así queda `receiving` con `offset == length` o
    `committing`, el cliente llama a `finish`.
14. **`finish` sobre `committing` sin staging** se da por publicada (`completed`),
    con el mismo criterio que la conciliación al arrancar (§9).
15. **Conciliación**: `committing` con staging vuelve a `receiving` con
    `offset == length` y espera `finish`; no se publica sola al arrancar.
16. **Peticiones**: `GET /uploads/{id}` y `finish` no son tus y no exigen
    `Tus-Resumable`. `HEAD` y `GET` solo exigen ser el creador (sin permisos
    sobre el share); `DELETE` en un share `ro` → 403 `SHARE_READ_ONLY` (no se puede
    borrar el staging).
17. **Padres**: un componente de la carpeta destino que es un archivo o un symlink
    es `parent_occupied` al publicar y `blocked` en el plan; nunca se sigue.
18. **Reemplazar** hace comprobación y `rename` (en Linux no hay intercambio
    atómico que lo evite): un symlink creado entre ambos se sustituye sin seguirlo,
    sin escape del share. En sistemas sin `RENAME_NOREPLACE`, «fallar» y
    «renombrar» usan una comprobación previa con la misma ventana.
19. **Carpetas**: las subcarpetas vacías de una subida de carpeta no se suben. Las
    carpetas padre creadas al publicar se quedan aunque la publicación acabe en
    conflicto.
20. **Shares ausentes**: la limpieza de 24 h borra solo la fila de las subidas
    caducadas de un share que ya no está montado (no toca el disco); si el share
    vuelve, su staging es un resto sin registro y se borra a las 24 h. En un share
    de solo lectura no se borra nada (ni filas ni staging) hasta que vuelva a ser
    escribible. La limpieza relee la fila con el candado y omite las subidas que
    se reanudaron durante la pasada.
21. **Cliente**: tras el último `PATCH`, si el estado es `receiving` completa o
    `committing`, llama a `finish`. Al cerrar sesión cancela lo que no terminó
    (§28) y borra las huellas de reanudación (`tus::discodrilo::…`) de
    `localStorage`. Si la sesión caduca a
    mitad, conserva la URL de la subida para reanudarla tras volver a iniciar
    sesión. El plan se trocea en llamadas de hasta 10000 rutas y unos 4 MiB de JSON.

## Precisiones tras la prueba de disco lleno (2026-12-17)

22. **Disco lleno a mitad de `PATCH`** (complementa el punto 7 de la decisión): si
    falla la escritura del staging, el servidor lee y descarta el resto del cuerpo
    (como mucho lo que faltaba de la subida, con el mismo plazo por trozo) antes
    de responder 507 `INSUFFICIENT_STORAGE`, y el staging vuelve al offset
    confirmado. Si respondía a mitad, la conexión se cerraba y el navegador veía
    un corte de red (`ERR_CONNECTION_ABORTED`) en lugar del 507: el panel mostraba
    «Sin conexión · reintentando…» y no «Disco lleno» (RF-5). Se vio en la
    aceptación con la v0.1.0 y un share en tmpfs de 50 MiB.

## Precisiones tras la revisión de requisitos (2026-12-22)

23. **Permiso al publicar** (complementa el punto 3): además de al empezar cada
    `PATCH`, el rol y el permiso se leen otra vez de la base de datos cuando ha
    llegado el último byte, justo antes de publicar. Si se retiraron mientras
    llegaba el cuerpo: 403, no se publica nada y el staging se conserva.
24. **`Upload-Metadata` en `HEAD`**: tus 1.0 exige devolverla si se envió al crear.
    Se devuelven las claves que el servidor usa (`share_id`, `path`, `policy`);
    `filename` y las demás no se guardan.
25. **`X-HTTP-Method-Override`**: tus 1.0 pide que el servidor lo interprete.
    `POST /uploads/{id}` admite `PATCH`, `DELETE` y `HEAD`, con el mismo CSRF y los
    mismos permisos; sin la cabecera, o con otro método, 405.
26. **Un fallo de `HEAD` no crea otra subida**: ante un 502 del proxy o un 401,
    tus-js-client olvida la URL y prueba con un `POST`, que chocaba (409) con la
    propia subida y la dejaba en error. El cliente fija `uploadUrl` con la URL
    conocida, así que cada reintento reanuda la misma; solo la descarta si `HEAD`
    responde 404 o 410. Ese 409 de `POST` se reintenta únicamente mientras haya una
    `uploadUrl`.
27. **La huella dura hasta completar**: transferir todos los bytes no es publicar.
    Se olvida cuando el estado es `completed` (o al cancelar), no en `onSuccess`;
    así un conflicto pendiente se puede decidir tras cerrar la pestaña, volviendo a
    elegir el archivo. Si la política elegida entonces es distinta de la que tenía
    la subida, se publica con ella sin preguntar otra vez.
28. **Cerrar sesión cancela en el servidor** las subidas sin terminar de ese
    navegador, también las de pestañas ya cerradas, antes de `POST /auth/logout`. Si
    no, ocupaban sus destinos hasta la limpieza de 24 h (desde §30 se podrían seguir o
    cancelar, pero quien cierra sesión no espera dejar nada pendiente).
    Espera como mucho 3 s y un fallo no impide salir.

## Precisiones: historial de subidas (2026-12-23)

29. **Historial por usuario**, pedido para la página «Transferencias» (ADR 0027 §91).
    Tabla `upload_history`: `uploads` no sirve, porque es el estado de trabajo de
    tus y borra las canceladas al momento y las completadas a las 24 h. Guarda
    metadatos de la operación (share, ruta, tamaño, resultado y fecha), ni contenidos
    ni un catálogo: el archivo puede haberse movido o borrado después.
    - Se anota en la misma transacción que cierra la subida: `completed` (con la
      ruta final), `cancelled` (la canceló su creador, también al cerrar sesión) o
      `abandoned` (borrada sin terminar: 24 h sin actividad o staging perdido).
    - No se anota lo que no llegó a crear una subida: archivos omitidos o un
      `POST /uploads` rechazado (sin permiso, sin espacio…).
    - `GET` y `DELETE /me/upload-history` solo tratan lo propio, también para el
      admin. Se conservan las 5000 últimas de cada usuario y se van con él.
    - La migración lo empieza con las completadas de las últimas 24 h.

## Precisiones: subidas a medias (2026-12-27)

30. **Lista de las propias sin completar**, pedida para seguirlas o cancelarlas desde
    cualquier navegador (ADR 0027 §108). `GET /me/uploads` devuelve las `receiving`,
    `committing` y `conflict` del usuario, de la más antigua a la más reciente, con lo
    que ya da `GET /uploads/{id}` y dos datos más. Sin tabla ni migración.
    - Solo las propias, también para el admin, y aunque ya no tenga permiso en la
      carpeta: puede cancelarlas. Continuarlas lo sigue exigiendo.
    - `active`: hay una petición en curso o la última fue hace menos de 3 s. Es
      orientativo, para no ofrecer «seguir» lo que se está enviando desde otra pestaña;
      quien impide escribir a la vez sigue siendo el candado de §12.
    - `expires_at`: cuándo la borra la limpieza si nadie la continúa.
    - Sin paginar: el cupo por usuario la limita a 1000.
    - El servidor no compara el archivo elegido con lo ya recibido; solo conoce el
      tamaño. La comprobación es del cliente y no protege de quien quiera mezclar dos
      archivos suyos.

## Precisiones: con qué se choca (2026-12-28)

31. **`POST /shares/{id}/upload-plan` describe lo que ya está**, pedido para decidir un conflicto con
    los dos archivos a la vista (ADR 0027 §116): `existing`, con `size` y `modified`, solo
    en los que responde `exists`.
    - No revela nada nuevo: el plan exige `editar`, y ese permiso ya deja listar la carpeta.
    - Es orientativo. Al publicar se vuelve a comprobar el destino, como siempre.
