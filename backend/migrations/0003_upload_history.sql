-- Historial de subidas de cada usuario (RF-5, ADR 0026, punto 29), para la página
-- «Transferencias». `uploads` no sirve: es el estado de trabajo de tus, borra las
-- canceladas al momento y las completadas a las 24 h.
-- Solo metadatos de la operación: ni contenidos ni un catálogo de archivos (el
-- archivo puede haberse movido o borrado después).
-- id: el de la subida, así que cada una se anota como mucho una vez.
-- path: ruta con la que quedó publicada, o la pedida si no llegó a publicarse.
-- result: completed; cancelled (la canceló su creador); abandoned (se borró sin
--   terminar: 24 h sin actividad o staging perdido).

CREATE TABLE upload_history (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    share_id    TEXT NOT NULL REFERENCES shares (id),
    path        TEXT NOT NULL CHECK (path <> '' AND substr(path, 1, 1) <> '/'),
    length      INTEGER NOT NULL CHECK (length >= 0),
    result      TEXT NOT NULL CHECK (result IN ('completed', 'cancelled', 'abandoned')),
    finished_at TEXT NOT NULL
);
CREATE INDEX upload_history_user_idx ON upload_history (user_id, finished_at, id);

-- Las completadas en las últimas 24 h aún están en `uploads`: el historial empieza
-- con ellas.
INSERT INTO upload_history (id, user_id, share_id, path, length, result, finished_at)
SELECT id, user_id, share_id, COALESCE(final_path, target_path), length, 'completed', last_activity_at
FROM uploads
WHERE state = 'completed';
