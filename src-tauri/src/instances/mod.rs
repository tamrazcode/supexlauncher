use std::fs;
use std::path::PathBuf;

use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::config::{atomic_write_json, LauncherPaths};
use crate::db::Database;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub name: String,
    pub group_name: Option<String>,
    pub description: Option<String>,
    pub icon_path: Option<String>,
    pub mc_version: String,
    pub loader_type: String,
    pub loader_version: Option<String>,
    pub java_path: Option<String>,
    pub min_memory_mb: Option<u32>,
    pub max_memory_mb: Option<u32>,
    pub jvm_args: Vec<String>,
    pub window_width: Option<u32>,
    pub window_height: Option<u32>,
    pub fullscreen: bool,
    pub account_id: Option<String>,
    pub playtime_seconds: i64,
    pub created_at: i64,
    pub last_played_at: Option<i64>,
    pub dir_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInstanceRequest {
    pub name: String,
    pub mc_version: String,
    #[serde(default = "default_loader")]
    pub loader_type: String,
    pub loader_version: Option<String>,
    pub group_name: Option<String>,
    pub description: Option<String>,
    pub java_path: Option<String>,
    pub min_memory_mb: Option<u32>,
    pub max_memory_mb: Option<u32>,
    #[serde(default)]
    pub jvm_args: Vec<String>,
    pub window_width: Option<u32>,
    pub window_height: Option<u32>,
    #[serde(default)]
    pub fullscreen: bool,
}

fn default_loader() -> String {
    "vanilla".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstanceRequest {
    pub id: String,
    pub name: Option<String>,
    pub group_name: Option<String>,
    pub description: Option<String>,
    pub mc_version: Option<String>,
    pub loader_type: Option<String>,
    pub loader_version: Option<String>,
    pub java_path: Option<String>,
    pub clear_java_path: Option<bool>,
    pub min_memory_mb: Option<u32>,
    pub max_memory_mb: Option<u32>,
    pub jvm_args: Option<Vec<String>>,
    pub window_width: Option<u32>,
    pub window_height: Option<u32>,
    pub fullscreen: Option<bool>,
    pub account_id: Option<String>,
}

pub fn instance_dir(paths: &LauncherPaths, id: &str) -> PathBuf {
    paths.instances_dir().join(id)
}

pub fn ensure_instance_layout(dir: &PathBuf) -> AppResult<()> {
    for sub in [
        "mods",
        "resourcepacks",
        "shaderpacks",
        "saves",
        "config",
        "screenshots",
        "logs",
        "crash-reports",
    ] {
        fs::create_dir_all(dir.join(sub))?;
    }
    Ok(())
}

fn row_to_instance(row: &rusqlite::Row<'_>, paths: &LauncherPaths) -> rusqlite::Result<Instance> {
    let id: String = row.get(0)?;
    let jvm_raw: Option<String> = row.get(11)?;
    let jvm_args: Vec<String> = jvm_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let dir_path = instance_dir(paths, &id).to_string_lossy().to_string();

    Ok(Instance {
        id,
        name: row.get(1)?,
        group_name: row.get(2)?,
        description: row.get(3)?,
        icon_path: row.get(4)?,
        mc_version: row.get(5)?,
        loader_type: row.get(6)?,
        loader_version: row.get(7)?,
        java_path: row.get(8)?,
        min_memory_mb: row.get(9)?,
        max_memory_mb: row.get(10)?,
        jvm_args,
        window_width: row.get(12)?,
        window_height: row.get(13)?,
        fullscreen: row.get::<_, i64>(14)? != 0,
        account_id: row.get(15)?,
        playtime_seconds: row.get(16)?,
        created_at: row.get(17)?,
        last_played_at: row.get(18)?,
        dir_path,
    })
}

pub fn list_instances(db: &Database, paths: &LauncherPaths) -> AppResult<Vec<Instance>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, name, group_name, description, icon_path, mc_version, loader_type,
                    loader_version, java_path, min_memory_mb, max_memory_mb, jvm_args,
                    window_width, window_height, fullscreen, account_id, playtime_seconds,
                    created_at, last_played_at
             FROM instances
             ORDER BY COALESCE(last_played_at, created_at) DESC",
        )?;
        let rows = stmt.query_map([], |row| row_to_instance(row, paths))?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    })
}

pub fn get_instance(
    db: &Database,
    paths: &LauncherPaths,
    id: &str,
) -> AppResult<Option<Instance>> {
    db.with_conn(|conn| {
        let inst = conn
            .query_row(
                "SELECT id, name, group_name, description, icon_path, mc_version, loader_type,
                        loader_version, java_path, min_memory_mb, max_memory_mb, jvm_args,
                        window_width, window_height, fullscreen, account_id, playtime_seconds,
                        created_at, last_played_at
                 FROM instances WHERE id = ?1",
                params![id],
                |row| row_to_instance(row, paths),
            )
            .optional()?;
        Ok(inst)
    })
}

pub fn create_instance(
    db: &Database,
    paths: &LauncherPaths,
    req: CreateInstanceRequest,
) -> AppResult<Instance> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::Validation(
            "Instance name cannot be empty".to_string(),
        ));
    }
    let mc_version = req.mc_version.trim().to_string();
    if mc_version.is_empty() {
        return Err(AppError::Validation(
            "Minecraft version must be specified".to_string(),
        ));
    }

    let id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp();
    let jvm_json = serde_json::to_string(&req.jvm_args)?;
    let dir = instance_dir(paths, &id);
    ensure_instance_layout(&dir)?;

    let inst = Instance {
        id: id.clone(),
        name,
        group_name: req.group_name.filter(|s| !s.trim().is_empty()),
        description: req.description.filter(|s| !s.trim().is_empty()),
        icon_path: None,
        mc_version,
        loader_type: req.loader_type,
        loader_version: req.loader_version,
        java_path: req.java_path.filter(|s| !s.trim().is_empty()),
        min_memory_mb: req.min_memory_mb,
        max_memory_mb: req.max_memory_mb,
        jvm_args: req.jvm_args,
        window_width: req.window_width,
        window_height: req.window_height,
        fullscreen: req.fullscreen,
        account_id: None,
        playtime_seconds: 0,
        created_at: now,
        last_played_at: None,
        dir_path: dir.to_string_lossy().to_string(),
    };

    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO instances (
                id, name, group_name, description, icon_path, mc_version, loader_type,
                loader_version, java_path, min_memory_mb, max_memory_mb, jvm_args,
                window_width, window_height, fullscreen, account_id, playtime_seconds,
                created_at, last_played_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, 0, ?17, NULL)",
            params![
                inst.id,
                inst.name,
                inst.group_name,
                inst.description,
                inst.icon_path,
                inst.mc_version,
                inst.loader_type,
                inst.loader_version,
                inst.java_path,
                inst.min_memory_mb,
                inst.max_memory_mb,
                jvm_json,
                inst.window_width,
                inst.window_height,
                if inst.fullscreen { 1 } else { 0 },
                inst.account_id,
                inst.created_at,
            ],
        )?;
        Ok(())
    })?;

    atomic_write_json(&dir.join("instance.json"), &inst)?;
    Ok(inst)
}

pub fn update_instance(
    db: &Database,
    paths: &LauncherPaths,
    req: UpdateInstanceRequest,
) -> AppResult<Instance> {
    let mut inst = get_instance(db, paths, &req.id)?
        .ok_or_else(|| AppError::NotFound(format!("Instance {} not found", req.id)))?;

    if let Some(name) = req.name {
        let trimmed = name.trim().to_string();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Instance name cannot be empty".into()));
        }
        inst.name = trimmed;
    }
    if let Some(group) = req.group_name {
        inst.group_name = if group.trim().is_empty() {
            None
        } else {
            Some(group.trim().to_string())
        };
    }
    if let Some(desc) = req.description {
        inst.description = if desc.trim().is_empty() {
            None
        } else {
            Some(desc)
        };
    }
    if let Some(mc_ver) = req.mc_version {
        if !mc_ver.trim().is_empty() {
            inst.mc_version = mc_ver.trim().to_string();
        }
    }
    if let Some(lt) = req.loader_type {
        if !lt.trim().is_empty() {
            inst.loader_type = lt.trim().to_lowercase();
        }
    }
    if let Some(lv) = req.loader_version {
        inst.loader_version = if lv.trim().is_empty() {
            None
        } else {
            Some(lv.trim().to_string())
        };
    }
    if req.clear_java_path == Some(true) {
        inst.java_path = None;
    } else if let Some(jp) = req.java_path {
        inst.java_path = if jp.trim().is_empty() {
            None
        } else {
            Some(jp)
        };
    }
    if let Some(min_mem) = req.min_memory_mb {
        inst.min_memory_mb = Some(min_mem);
    }
    if let Some(max_mem) = req.max_memory_mb {
        inst.max_memory_mb = Some(max_mem);
    }
    if let Some(args) = req.jvm_args {
        inst.jvm_args = args;
    }
    if let Some(w) = req.window_width {
        inst.window_width = Some(w);
    }
    if let Some(h) = req.window_height {
        inst.window_height = Some(h);
    }
    if let Some(fs_flag) = req.fullscreen {
        inst.fullscreen = fs_flag;
    }
    if let Some(acc) = req.account_id {
        inst.account_id = if acc.trim().is_empty() {
            None
        } else {
            Some(acc)
        };
    }

    let jvm_json = serde_json::to_string(&inst.jvm_args)?;
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE instances SET
                name = ?1, group_name = ?2, description = ?3, mc_version = ?4,
                loader_type = ?5, loader_version = ?6,
                java_path = ?7, min_memory_mb = ?8, max_memory_mb = ?9, jvm_args = ?10,
                window_width = ?11, window_height = ?12, fullscreen = ?13, account_id = ?14
             WHERE id = ?15",
            params![
                inst.name,
                inst.group_name,
                inst.description,
                inst.mc_version,
                inst.loader_type,
                inst.loader_version,
                inst.java_path,
                inst.min_memory_mb,
                inst.max_memory_mb,
                jvm_json,
                inst.window_width,
                inst.window_height,
                if inst.fullscreen { 1 } else { 0 },
                inst.account_id,
                inst.id,
            ],
        )?;
        Ok(())
    })?;

    let dir = instance_dir(paths, &inst.id);
    if dir.is_dir() {
        let _ = atomic_write_json(&dir.join("instance.json"), &inst);
    }
    Ok(inst)
}

pub fn delete_instance(db: &Database, paths: &LauncherPaths, id: &str) -> AppResult<()> {
    let affected = db.with_conn(|conn| {
        let n = conn.execute("DELETE FROM instances WHERE id = ?1", params![id])?;
        Ok(n)
    })?;
    if affected == 0 {
        return Err(AppError::NotFound(format!("Instance {} not found", id)));
    }
    let dir = instance_dir(paths, id);
    if dir.exists() {
        fs::remove_dir_all(&dir)?;
    }
    Ok(())
}

pub fn record_launch_start(
    db: &Database,
    instance_id: &str,
    account_id: Option<&str>,
) -> AppResult<String> {
    let history_id = Uuid::new_v4().to_string();
    let now = Utc::now().timestamp();
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO launch_history (id, instance_id, account_id, started_at) VALUES (?1, ?2, ?3, ?4)",
            params![history_id, instance_id, account_id, now],
        )?;
        conn.execute(
            "UPDATE instances SET last_played_at = ?1 WHERE id = ?2",
            params![now, instance_id],
        )?;
        Ok(())
    })?;
    Ok(history_id)
}

pub fn record_launch_end(
    db: &Database,
    history_id: &str,
    instance_id: &str,
    elapsed_seconds: i64,
    exit_code: Option<i32>,
) -> AppResult<()> {
    let now = Utc::now().timestamp();
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE launch_history SET ended_at = ?1, exit_code = ?2 WHERE id = ?3",
            params![now, exit_code, history_id],
        )?;
        conn.execute(
            "UPDATE instances SET playtime_seconds = playtime_seconds + ?1 WHERE id = ?2",
            params![elapsed_seconds.max(0), instance_id],
        )?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn instance_crud_creates_isolated_layout() {
        let dir = tempdir().unwrap();
        let paths = LauncherPaths::from_root(dir.path().to_path_buf()).unwrap();
        let db = Database::open(&paths.db_path()).unwrap();

        let inst = create_instance(
            &db,
            &paths,
            CreateInstanceRequest {
                name: "Vanilla 1.21".into(),
                mc_version: "1.21.4".into(),
                loader_type: "vanilla".into(),
                loader_version: None,
                group_name: Some("Survival".into()),
                description: None,
                java_path: None,
                min_memory_mb: Some(512),
                max_memory_mb: Some(4096),
                jvm_args: vec![],
                window_width: None,
                window_height: None,
                fullscreen: false,
            },
        )
        .unwrap();

        let inst_path = PathBuf::from(&inst.dir_path);
        assert!(inst_path.join("mods").is_dir());
        assert!(inst_path.join("saves").is_dir());
        assert!(inst_path.join("instance.json").is_file());

        let updated = update_instance(
            &db,
            &paths,
            UpdateInstanceRequest {
                id: inst.id.clone(),
                name: Some("Vanilla 1.21 Renamed".into()),
                group_name: None,
                description: None,
                mc_version: None,
                loader_type: None,
                loader_version: None,
                java_path: None,
                clear_java_path: None,
                min_memory_mb: None,
                max_memory_mb: Some(6144),
                jvm_args: None,
                window_width: None,
                window_height: None,
                fullscreen: None,
                account_id: None,
            },
        )
        .unwrap();
        assert_eq!(updated.name, "Vanilla 1.21 Renamed");
        assert_eq!(updated.max_memory_mb, Some(6144));

        delete_instance(&db, &paths, &inst.id).unwrap();
        assert!(!inst_path.exists());
        assert!(list_instances(&db, &paths).unwrap().is_empty());
    }
}
