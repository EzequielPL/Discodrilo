-- Aviso de versiones nuevas (RF-12, ADR 0031): una sola fila con el interruptor del
-- admin y la última respuesta de GitHub.
-- El interruptor tiene que sobrevivir a los reinicios, y guardar la respuesta evita
-- preguntar en cada arranque: se consulta una vez al día.
-- checked_at: última consulta que terminó bien (NULL: ninguna).
-- latest_version / published_at: última versión publicada (NULL: no hay ninguna).

CREATE TABLE update_check (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    checked_at     TEXT,
    latest_version TEXT,
    published_at   TEXT,
    CHECK ((latest_version IS NULL) = (published_at IS NULL)),
    CHECK (latest_version IS NULL OR checked_at IS NOT NULL)
);
INSERT INTO update_check (id) VALUES (1);
