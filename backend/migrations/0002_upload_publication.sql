-- Fase 4 (ADR 0026): resultado de la publicación de una subida.
-- final_path: ruta relativa con la que quedó publicada (difiere de target_path si
--   se renombró a `archivo (1).ext`); NULL mientras no se publica, o si la
--   conciliación no puede saber el nombre elegido.
-- conflict_reason: motivo del conflicto cuando state = 'conflict'.

ALTER TABLE uploads ADD COLUMN final_path TEXT
    CHECK (final_path IS NULL OR (final_path <> '' AND substr(final_path, 1, 1) <> '/'));
ALTER TABLE uploads ADD COLUMN conflict_reason TEXT
    CHECK (conflict_reason IS NULL OR conflict_reason IN ('exists', 'is_directory', 'parent_occupied', 'name_too_long'));
CREATE INDEX uploads_share_idx ON uploads (share_id);
