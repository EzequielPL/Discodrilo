//! Tabla `upload_history` (RF-5, ADR 0026, punto 29): subidas terminadas de cada usuario.
//! Se escribe en la misma transacción que cierra la subida en `uploads`
//! ([`super::uploads::complete`] y [`super::uploads::delete_recorded`]).

use sqlx::{Row, SqliteConnection};

use super::Db;
use crate::uploads::history::UploadResult;

/// Entradas que se conservan por usuario; al anotar otra se borran las más antiguas.
pub const MAX_PER_USER: u32 = 5000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryRow {
    pub id: String,
    pub share_id: String,
    pub path: String,
    pub length: u64,
    pub result: UploadResult,
    pub finished_at: String,
}

/// Última entrada de una página (orden por `finished_at` e `id` descendentes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    pub finished_at: String,
    pub id: String,
}

fn row_to_entry(row: &sqlx::sqlite::SqliteRow) -> Result<HistoryRow, sqlx::Error> {
    let result: String = row.try_get("result")?;
    let length: i64 = row.try_get("length")?;
    Ok(HistoryRow {
        id: row.try_get("id")?,
        share_id: row.try_get("share_id")?,
        path: row.try_get("path")?,
        length: u64::try_from(length)
            .map_err(|_| sqlx::Error::Decode("longitud negativa".into()))?,
        result: UploadResult::parse(&result)
            .ok_or_else(|| sqlx::Error::Decode("resultado de subida desconocido".into()))?,
        finished_at: row.try_get("finished_at")?,
    })
}

/// Copia la subida `id` al historial de su creador. No hace nada si la fila ya no
/// existe o ya estaba anotada.
pub(super) async fn record(
    conn: &mut SqliteConnection,
    id: &str,
    result: UploadResult,
    finished_at: &str,
) -> Result<(), sqlx::Error> {
    let user_id: Option<String> = sqlx::query_scalar(
        "INSERT INTO upload_history (id, user_id, share_id, path, length, result, finished_at)
         SELECT id, user_id, share_id, COALESCE(final_path, target_path), length, ?, ?
         FROM uploads WHERE id = ?
         ON CONFLICT (id) DO NOTHING
         RETURNING user_id",
    )
    .bind(result.as_str())
    .bind(finished_at)
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some(user_id) = user_id else {
        return Ok(());
    };
    sqlx::query(
        "DELETE FROM upload_history WHERE id IN (
             SELECT id FROM upload_history WHERE user_id = ?
             ORDER BY finished_at DESC, id DESC LIMIT -1 OFFSET ?)",
    )
    .bind(user_id)
    .bind(MAX_PER_USER)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Página del historial del usuario, de la más reciente a la más antigua.
pub async fn list(
    db: &Db,
    user_id: &str,
    after: Option<&Position>,
    limit: u32,
) -> Result<Vec<HistoryRow>, sqlx::Error> {
    const COLUMNS: &str = "id, share_id, path, length, result, finished_at";
    let rows = match after {
        None => {
            sqlx::query(&format!(
                "SELECT {COLUMNS} FROM upload_history WHERE user_id = ?
                 ORDER BY finished_at DESC, id DESC LIMIT ?"
            ))
            .bind(user_id)
            .bind(limit)
            .fetch_all(db.pool())
            .await?
        }
        Some(position) => {
            sqlx::query(&format!(
                "SELECT {COLUMNS} FROM upload_history
                 WHERE user_id = ? AND (finished_at, id) < (?, ?)
                 ORDER BY finished_at DESC, id DESC LIMIT ?"
            ))
            .bind(user_id)
            .bind(&position.finished_at)
            .bind(&position.id)
            .bind(limit)
            .fetch_all(db.pool())
            .await?
        }
    };
    rows.iter().map(row_to_entry).collect()
}

/// Borra todo el historial del usuario.
pub async fn clear(db: &Db, user_id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM upload_history WHERE user_id = ?")
        .bind(user_id)
        .execute(db.pool())
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn count(db: &Db, user_id: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM upload_history WHERE user_id = ?")
            .bind(user_id)
            .fetch_one(db.pool())
            .await
            .expect("cuenta")
    }

    #[tokio::test]
    async fn only_the_most_recent_entries_of_each_user_are_kept() {
        let dir = tempfile::tempdir().expect("carpeta temporal");
        let db = Db::open(dir.path()).await.expect("abre la base");
        for sql in [
            "INSERT INTO users (id, username, username_key, password_hash, role, created_at, updated_at)
             VALUES ('u1', 'ana', 'ana', 'x', 'user', 't', 't'),
                    ('u2', 'luis', 'luis', 'x', 'user', 't', 't')",
            "INSERT INTO shares (id, name, first_seen_at, last_seen_at) VALUES ('s1', 'docs', 't', 't')",
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
             INSERT INTO upload_history (id, user_id, share_id, path, length, result, finished_at)
             SELECT 'a' || i, 'u1', 's1', 'a.txt', 1, 'completed', printf('2026-%05d', i) FROM n",
            "INSERT INTO upload_history (id, user_id, share_id, path, length, result, finished_at)
             VALUES ('b1', 'u2', 's1', 'b.txt', 1, 'completed', '2020-00001')",
            "INSERT INTO uploads (id, user_id, share_id, target_path, staging_name, length,
                 \"offset\", conflict_policy, state, created_at, last_activity_at, expires_at)
             VALUES ('nueva', 'u1', 's1', 'c.txt', 'st', 1, 1, 'fail', 'committing', 't', 't', 't')",
        ] {
            sqlx::query(sql).execute(db.pool()).await.expect(sql);
        }
        let done = super::super::uploads::complete(&db, "nueva", None, "2026-99999", "t")
            .await
            .expect("completa");
        assert!(done);
        assert_eq!(count(&db, "u1").await, i64::from(MAX_PER_USER));
        assert_eq!(count(&db, "u2").await, 1, "cada usuario tiene su cupo");
        let page = list(&db, "u1", None, 1).await.expect("lista");
        assert_eq!(page[0].id, "nueva");
        let oldest: String =
            sqlx::query_scalar("SELECT MIN(finished_at) FROM upload_history WHERE user_id = 'u1'")
                .fetch_one(db.pool())
                .await
                .expect("mínimo");
        assert_eq!(oldest, "2026-00002", "se borra la más antigua");
    }
}
