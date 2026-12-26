-- El admin elige qué carpetas se comparten (RF-13, ADR 0034): un montaje de /shares
-- ya no se añade solo.
-- added: 1 si está añadida; 0 si se quitó. Al quitarla se conservan la fila, los
-- permisos y la papelera por si se vuelve a añadir.
-- name sigue identificando el share: el nombre del montaje («Disco E») o el del
-- montaje, una «/» y la ruta relativa de la carpeta («Disco E/Fotos/2024»). El nombre
-- de un montaje no puede contener «/», así que no se confunden.
-- Lo que ya se compartía sigue añadido.

ALTER TABLE shares ADD COLUMN added INTEGER NOT NULL DEFAULT 0 CHECK (added IN (0, 1));
UPDATE shares SET added = 1;
