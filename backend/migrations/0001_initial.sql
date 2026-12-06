-- Esquema inicial de Discodrilo. Solo metadatos de la aplicación; nunca contenido
-- ni catálogo de archivos. Tiempos en UTC como texto RFC 3339 con formato fijo
-- 'YYYY-MM-DDTHH:MM:SS.sssZ' (milisegundos y 'Z' siempre), para que la comparación
-- de texto equivalga a la cronológica.
-- Rutas siempre relativas al share, separadas por '/', sin '/' inicial.

CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL CHECK (length(trim(username)) > 0),
    username_key  TEXT NOT NULL UNIQUE,          -- nombre normalizado (minúsculas)
    password_hash TEXT NOT NULL,                 -- argon2id (PHC)
    role          TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

-- Un share se identifica por su nombre bajo /shares (ADR 0007).
CREATE TABLE shares (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL UNIQUE,
    first_seen_at TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL
);

-- La ausencia de fila equivale a 'ninguno'.
CREATE TABLE permissions (
    user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    share_id TEXT NOT NULL REFERENCES shares (id) ON DELETE CASCADE,
    level    TEXT NOT NULL CHECK (level IN ('view', 'edit')),
    PRIMARY KEY (user_id, share_id)
);
CREATE INDEX permissions_share_idx ON permissions (share_id);

CREATE TABLE sessions (
    id_hash    TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,                    -- en claro: sin la cookie no autentica (ADR 0018)
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE mcp_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at   TEXT
);
CREATE INDEX mcp_tokens_user_idx ON mcp_tokens (user_id);

CREATE TABLE uploads (
    id               TEXT PRIMARY KEY,
    user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    share_id         TEXT NOT NULL REFERENCES shares (id),
    target_path      TEXT NOT NULL CHECK (target_path <> '' AND substr(target_path, 1, 1) <> '/'),
    staging_name     TEXT NOT NULL UNIQUE,       -- generado por el servidor
    length           INTEGER NOT NULL CHECK (length >= 0),
    "offset"         INTEGER NOT NULL DEFAULT 0,
    conflict_policy  TEXT NOT NULL CHECK (conflict_policy IN ('fail', 'replace', 'rename', 'skip')),
    state            TEXT NOT NULL CHECK (state IN ('receiving', 'committing', 'conflict', 'terminating', 'completed')),
    created_at       TEXT NOT NULL,
    last_activity_at TEXT NOT NULL,
    expires_at       TEXT NOT NULL,
    CHECK ("offset" >= 0 AND "offset" <= length)
);
CREATE INDEX uploads_user_idx ON uploads (user_id);
CREATE INDEX uploads_expires_idx ON uploads (expires_at);
-- Impide dos subidas activas hacia el mismo destino.
CREATE UNIQUE INDEX uploads_active_target_idx ON uploads (share_id, target_path)
    WHERE state IN ('receiving', 'committing', 'conflict', 'terminating');

CREATE TABLE trash_entries (
    id               TEXT PRIMARY KEY,
    share_id         TEXT NOT NULL REFERENCES shares (id),
    original_path    TEXT NOT NULL CHECK (original_path <> '' AND substr(original_path, 1, 1) <> '/'),
    stored_name      TEXT NOT NULL,              -- generado por el servidor
    entry_type       TEXT NOT NULL CHECK (entry_type IN ('file', 'dir', 'symlink')),
    deleted_by       TEXT REFERENCES users (id) ON DELETE SET NULL,
    deleted_by_label TEXT NOT NULL,              -- conserva la autoría si se borra el usuario
    deleted_at       TEXT NOT NULL,
    purge_after      TEXT NOT NULL,
    state            TEXT NOT NULL CHECK (state IN ('deleting', 'trashed', 'restoring', 'purging')),
    restore_path     TEXT,
    UNIQUE (share_id, stored_name)
);
CREATE INDEX trash_share_idx ON trash_entries (share_id, deleted_at);
CREATE INDEX trash_purge_idx ON trash_entries (purge_after);
