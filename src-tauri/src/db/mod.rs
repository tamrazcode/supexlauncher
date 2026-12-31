use std::path::Path;
use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};

use crate::config::AppSettings;
use crate::error::AppResult;

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "
            PRAGMA busy_timeout = 5000;
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA synchronous = NORMAL;
            ",
        )?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.migrate()?;
        Ok(db)
    }

    pub fn with_conn<F, R>(&self, f: F) -> AppResult<R>
    where
        F: FnOnce(&Connection) -> AppResult<R>,
    {
        let guard = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        f(&guard)
    }

    fn migrate(&self) -> AppResult<()> {
        self.with_conn(|conn| {
            conn.execute_batch(
                "
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version INTEGER PRIMARY KEY,
                    applied_at INTEGER NOT NULL
                );
                ",
            )?;

            let current_version: i64 = conn
                .query_row(
                    "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                    [],
                    |row| row.get(0),
                )
                .unwrap_or(0);

            if current_version < 1 {
                conn.execute_batch(
                    "
                    CREATE TABLE IF NOT EXISTS settings (
                        key TEXT PRIMARY KEY,
                        value TEXT NOT NULL,
                        updated_at INTEGER NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS accounts (
                        id TEXT PRIMARY KEY,
                        account_type TEXT NOT NULL,
                        username TEXT NOT NULL,
                        uuid TEXT NOT NULL,
                        yggdrasil_url TEXT,
                        skin_url TEXT,
                        skin_model TEXT NOT NULL DEFAULT 'classic',
                        cape_url TEXT,
                        is_active INTEGER NOT NULL DEFAULT 0,
                        created_at INTEGER NOT NULL,
                        last_used_at INTEGER
                    );

                    CREATE TABLE IF NOT EXISTS instances (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        group_name TEXT,
                        description TEXT,
                        icon_path TEXT,
                        mc_version TEXT NOT NULL,
                        loader_type TEXT NOT NULL DEFAULT 'vanilla',
                        loader_version TEXT,
                        java_path TEXT,
                        min_memory_mb INTEGER,
                        max_memory_mb INTEGER,
                        jvm_args TEXT,
                        window_width INTEGER,
                        window_height INTEGER,
                        fullscreen INTEGER NOT NULL DEFAULT 0,
                        account_id TEXT,
                        playtime_seconds INTEGER NOT NULL DEFAULT 0,
                        created_at INTEGER NOT NULL,
                        last_played_at INTEGER
                    );

                    CREATE TABLE IF NOT EXISTS java_runtimes (
                        id TEXT PRIMARY KEY,
                        path TEXT NOT NULL UNIQUE,
                        major_version INTEGER NOT NULL,
                        full_version TEXT NOT NULL,
                        vendor TEXT,
                        arch TEXT NOT NULL,
                        is_managed INTEGER NOT NULL DEFAULT 0,
                        last_verified_at INTEGER NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS launch_history (
                        id TEXT PRIMARY KEY,
                        instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
                        account_id TEXT,
                        started_at INTEGER NOT NULL,
                        ended_at INTEGER,
                        exit_code INTEGER
                    );
                    ",
                )?;
                conn.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)",
                    params![Utc::now().timestamp()],
                )?;
            }

            if current_version < 2 {
                // Safely add Phase 7+ per-instance columns (tags, presets, hooks, Quick Play)
                let alter_stmts = [
                    "ALTER TABLE instances ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'",
                    "ALTER TABLE instances ADD COLUMN jvm_preset TEXT",
                    "ALTER TABLE instances ADD COLUMN game_args TEXT NOT NULL DEFAULT '[]'",
                    "ALTER TABLE instances ADD COLUMN env_vars TEXT NOT NULL DEFAULT '{}'",
                    "ALTER TABLE instances ADD COLUMN pre_launch_command TEXT",
                    "ALTER TABLE instances ADD COLUMN post_exit_command TEXT",
                    "ALTER TABLE instances ADD COLUMN wrapper_command TEXT",
                    "ALTER TABLE instances ADD COLUMN quick_play_type TEXT",
                    "ALTER TABLE instances ADD COLUMN quick_play_target TEXT",
                    "ALTER TABLE instances ADD COLUMN use_global_memory INTEGER NOT NULL DEFAULT 0",
                    "ALTER TABLE instances ADD COLUMN use_global_jvm_args INTEGER NOT NULL DEFAULT 1",
                ];
                for stmt in alter_stmts {
                    let _ = conn.execute(stmt, []);
                }
                conn.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)",
                    params![Utc::now().timestamp()],
                )?;
            }

            if current_version < 3 {
                conn.execute_batch(
                    "
                    CREATE TABLE IF NOT EXISTS auth_refresh_state (
                        account_id TEXT PRIMARY KEY,
                        last_attempt_at INTEGER,
                        last_success_at INTEGER,
                        failures INTEGER NOT NULL DEFAULT 0,
                        next_retry_at INTEGER,
                        reauth_required INTEGER NOT NULL DEFAULT 0,
                        last_error TEXT,
                        updated_at INTEGER NOT NULL
                    );
                    ",
                )?;
                conn.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?1)",
                    params![Utc::now().timestamp()],
                )?;
            }

            if current_version < 4 {
                conn.execute_batch(
                    "
                    CREATE TABLE IF NOT EXISTS saved_skins (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        file_path TEXT NOT NULL,
                        model TEXT NOT NULL DEFAULT 'classic',
                        created_at INTEGER NOT NULL
                    );
                    ",
                )?;
                conn.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?1)",
                    params![Utc::now().timestamp()],
                )?;
            }

            Ok(())
        })
    }

    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        self.with_conn(|conn| {
            let val = conn
                .query_row(
                    "SELECT value FROM settings WHERE key = ?1",
                    params![key],
                    |row| row.get(0),
                )
                .optional()?;
            Ok(val)
        })
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let now = Utc::now().timestamp();
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![key, value, now],
            )?;
            Ok(())
        })
    }

    pub fn load_app_settings(&self, default_root: &Path) -> AppResult<AppSettings> {
        let mut settings = AppSettings::default_for_root(default_root);
        if let Some(raw) = self.get_setting("app_settings")? {
            if let Ok(parsed) = serde_json::from_str::<AppSettings>(&raw) {
                settings = parsed;
            }
        }
        Ok(settings)
    }

    pub fn save_app_settings(&self, settings: &AppSettings) -> AppResult<()> {
        let raw = serde_json::to_string(settings)?;
        self.set_setting("app_settings", &raw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn migrations_and_settings_roundtrip() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("test.db")).unwrap();

        let defaults = db.load_app_settings(dir.path()).unwrap();
        assert_eq!(defaults.max_concurrent_downloads, 12);
        assert_eq!(defaults.locale, "auto");

        let mut updated = defaults.clone();
        updated.default_max_memory_mb = 6144;
    updated.locale = "ru".to_string();
        db.save_app_settings(&updated).unwrap();

        let loaded = db.load_app_settings(dir.path()).unwrap();
        assert_eq!(loaded.default_max_memory_mb, 6144);
    assert_eq!(loaded.locale, "ru");
    }
}
