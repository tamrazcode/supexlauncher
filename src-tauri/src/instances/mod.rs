use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::config::{atomic_write, atomic_write_json, LauncherPaths};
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
    pub icon_data_url: Option<String>,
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
    #[serde(default)]
    pub tags: Vec<String>,
    pub jvm_preset: Option<String>,
    #[serde(default)]
    pub game_args: Vec<String>,
    #[serde(default)]
    pub env_vars: HashMap<String, String>,
    pub pre_launch_command: Option<String>,
    pub post_exit_command: Option<String>,
    pub wrapper_command: Option<String>,
    pub quick_play_type: Option<String>,
    pub quick_play_target: Option<String>,
    #[serde(default)]
    pub use_global_memory: bool,
    #[serde(default = "default_true")]
    pub use_global_jvm_args: bool,
}

fn default_true() -> bool {
    true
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
    pub icon_path: Option<String>,
    pub icon_data_url: Option<String>,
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
    pub icon_path: Option<String>,
    pub clear_icon: Option<bool>,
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
    pub tags: Option<Vec<String>>,
    pub jvm_preset: Option<String>,
    pub game_args: Option<Vec<String>>,
    pub env_vars: Option<HashMap<String, String>>,
    pub pre_launch_command: Option<String>,
    pub post_exit_command: Option<String>,
    pub wrapper_command: Option<String>,
    pub quick_play_type: Option<String>,
    pub quick_play_target: Option<String>,
    pub use_global_memory: Option<bool>,
    pub use_global_jvm_args: Option<bool>,
}

pub fn validate_instance_id(id: &str) -> AppResult<()> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains(':')
        || trimmed == "."
    {
        return Err(AppError::Security(format!("Invalid instance id: {}", id)));
    }
    Ok(())
}

pub fn instance_dir(paths: &LauncherPaths, id: &str) -> PathBuf {
    paths.instances_dir().join(id)
}

pub fn instance_dir_checked(paths: &LauncherPaths, id: &str) -> AppResult<PathBuf> {
    validate_instance_id(id)?;
    Ok(paths.instances_dir().join(id))
}

pub fn ensure_instance_layout(dir: &Path) -> AppResult<()> {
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

fn load_icon_data_url(icon_path: &Option<String>) -> Option<String> {
    let raw = icon_path.as_deref()?;
    if raw.starts_with("preset:") || raw.starts_with("data:") || raw.starts_with("http") {
        return None;
    }
    let p = Path::new(raw);
    if !p.is_file() {
        return None;
    }
    let mime = match p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("ico") => "image/x-icon",
        Some("bmp") => "image/bmp",
        _ => return None,
    };
    const MAX_ICON_BYTES: u64 = 10 * 1024 * 1024;
    if fs::metadata(p).ok()?.len() > MAX_ICON_BYTES {
        return None;
    }
    let bytes = fs::read(p).ok()?;
    Some(format!("data:{};base64,{}", mime, BASE64.encode(bytes)))
}

fn persist_icon_data_url(inst_dir: &Path, data_url: &str) -> AppResult<String> {
    let (header, b64) = data_url
        .split_once(',')
        .ok_or_else(|| AppError::Validation("Invalid image data URL".into()))?;
    let ext = if header.contains("jpeg") || header.contains("jpg") {
        "jpg"
    } else if header.contains("webp") {
        "webp"
    } else if header.contains("gif") {
        "gif"
    } else {
        "png"
    };
    let bytes = BASE64
        .decode(b64)
        .map_err(|_| AppError::Validation("Invalid base64 image data".into()))?;
    let target = inst_dir.join(format!("icon.{}", ext));
    atomic_write(&target, &bytes)?;
    Ok(target.to_string_lossy().to_string())
}

const SELECT_INSTANCE_COLS: &str = "
    id, name, group_name, description, icon_path, mc_version, loader_type,
    loader_version, java_path, min_memory_mb, max_memory_mb, jvm_args,
    window_width, window_height, fullscreen, account_id, playtime_seconds,
    created_at, last_played_at,
    tags, jvm_preset, game_args, env_vars, pre_launch_command, post_exit_command,
    wrapper_command, quick_play_type, quick_play_target, use_global_memory, use_global_jvm_args
";

fn row_to_instance(row: &rusqlite::Row<'_>, paths: &LauncherPaths) -> rusqlite::Result<Instance> {
    let id: String = row.get(0)?;
    let icon_path: Option<String> = row.get(4)?;
    let jvm_raw: Option<String> = row.get(11)?;
    let jvm_args: Vec<String> = jvm_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let tags_raw: Option<String> = row.get(19)?;
    let tags: Vec<String> = tags_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let game_args_raw: Option<String> = row.get(21)?;
    let game_args: Vec<String> = game_args_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let env_raw: Option<String> = row.get(22)?;
    let env_vars: HashMap<String, String> = env_raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    let dir_path = instance_dir(paths, &id).to_string_lossy().to_string();
    let icon_data_url = load_icon_data_url(&icon_path);

    Ok(Instance {
        id,
        name: row.get(1)?,
        group_name: row.get(2)?,
        description: row.get(3)?,
        icon_path,
        icon_data_url,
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
        tags,
        jvm_preset: row.get(20)?,
        game_args,
        env_vars,
        pre_launch_command: row.get(23)?,
        post_exit_command: row.get(24)?,
        wrapper_command: row.get(25)?,
        quick_play_type: row.get(26)?,
        quick_play_target: row.get(27)?,
        use_global_memory: row.get::<_, i64>(28)? != 0,
        use_global_jvm_args: row.get::<_, i64>(29)? != 0,
    })
}

pub fn list_instances(db: &Database, paths: &LauncherPaths) -> AppResult<Vec<Instance>> {
    db.with_conn(|conn| {
        let sql = format!(
            "SELECT {} FROM instances ORDER BY COALESCE(last_played_at, created_at) DESC",
            SELECT_INSTANCE_COLS
        );
        let mut stmt = conn.prepare(&sql)?;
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
        let sql = format!("SELECT {} FROM instances WHERE id = ?1", SELECT_INSTANCE_COLS);
        let inst = conn
            .query_row(&sql, params![id], |row| row_to_instance(row, paths))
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

    let resolved_icon_path = if let Some(ref data_url) = req.icon_data_url {
        if !data_url.trim().is_empty() {
            Some(persist_icon_data_url(&dir, data_url)?)
        } else {
            req.icon_path.filter(|s| !s.trim().is_empty())
        }
    } else {
        req.icon_path.filter(|s| !s.trim().is_empty())
    };
    let icon_data_url = load_icon_data_url(&resolved_icon_path);

    let inst = Instance {
        id: id.clone(),
        name,
        group_name: req.group_name.filter(|s| !s.trim().is_empty()),
        description: req.description.filter(|s| !s.trim().is_empty()),
        icon_path: resolved_icon_path,
        icon_data_url,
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
        tags: Vec::new(),
        jvm_preset: None,
        game_args: Vec::new(),
        env_vars: HashMap::new(),
        pre_launch_command: None,
        post_exit_command: None,
        wrapper_command: None,
        quick_play_type: None,
        quick_play_target: None,
        use_global_memory: false,
        use_global_jvm_args: true,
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

pub fn set_instance_icon(
    db: &Database,
    paths: &LauncherPaths,
    instance_id: &str,
    icon_value: Option<String>,
) -> AppResult<Instance> {
    let dir = instance_dir_checked(paths, instance_id)?;
    let stored_path = match icon_value {
        None => None,
        Some(ref v) if v.trim().is_empty() => None,
        Some(ref v) if v.starts_with("preset:") => Some(v.clone()),
        Some(ref v) if v.starts_with("data:") => Some(persist_icon_data_url(&dir, v)?),
        Some(v) => {
            let p = Path::new(&v);
            if p.is_file() {
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_lowercase());
                if !matches!(
                    ext.as_deref(),
                    Some("png") | Some("jpg") | Some("jpeg") | Some("webp") | Some("gif") | Some("ico") | Some("bmp")
                ) {
                    return Err(AppError::Validation("Only image files are allowed as icons".into()));
                }
                const MAX_ICON_BYTES: u64 = 10 * 1024 * 1024;
                if fs::metadata(p)?.len() > MAX_ICON_BYTES {
                    return Err(AppError::Validation("Icon file is too large (max 10 MB)".into()));
                }
                fs::create_dir_all(&dir)?;
                let dst = dir.join(format!("icon.{}", ext.as_deref().unwrap_or("png")));
                if p.canonicalize().ok() != dst.canonicalize().ok() {
                    fs::copy(p, &dst)?;
                }
                Some(dst.to_string_lossy().to_string())
            } else {
                Some(v)
            }
        }
    };

    db.with_conn(|conn| {
        conn.execute(
            "UPDATE instances SET icon_path = ?1 WHERE id = ?2",
            params![stored_path, instance_id],
        )?;
        Ok(())
    })?;

    let inst = get_instance(db, paths, instance_id)?
        .ok_or_else(|| AppError::NotFound(format!("Instance {} not found", instance_id)))?;
    if dir.is_dir() {
        let _ = atomic_write_json(&dir.join("instance.json"), &inst);
    }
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
    if req.clear_icon == Some(true) {
        inst.icon_path = None;
    } else if let Some(ip) = req.icon_path {
        inst.icon_path = if ip.trim().is_empty() { None } else { Some(ip) };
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
        inst.java_path = if jp.trim().is_empty() { None } else { Some(jp) };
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
        inst.account_id = if acc.trim().is_empty() { None } else { Some(acc) };
    }
    if let Some(tags) = req.tags {
        inst.tags = tags;
    }
    if let Some(preset) = req.jvm_preset {
        inst.jvm_preset = if preset.trim().is_empty() || preset == "inherit" {
            None
        } else {
            Some(preset)
        };
    }
    if let Some(ga) = req.game_args {
        inst.game_args = ga;
    }
    if let Some(ev) = req.env_vars {
        inst.env_vars = ev;
    }
    if let Some(cmd) = req.pre_launch_command {
        inst.pre_launch_command = if cmd.trim().is_empty() { None } else { Some(cmd) };
    }
    if let Some(cmd) = req.post_exit_command {
        inst.post_exit_command = if cmd.trim().is_empty() { None } else { Some(cmd) };
    }
    if let Some(cmd) = req.wrapper_command {
        inst.wrapper_command = if cmd.trim().is_empty() { None } else { Some(cmd) };
    }
    if let Some(qpt) = req.quick_play_type {
        inst.quick_play_type = if qpt.trim().is_empty() { None } else { Some(qpt) };
    }
    if let Some(qptg) = req.quick_play_target {
        inst.quick_play_target = if qptg.trim().is_empty() {
            None
        } else {
            Some(qptg)
        };
    }
    if let Some(ugm) = req.use_global_memory {
        inst.use_global_memory = ugm;
    }
    if let Some(ugj) = req.use_global_jvm_args {
        inst.use_global_jvm_args = ugj;
    }

    let jvm_json = serde_json::to_string(&inst.jvm_args)?;
    let tags_json = serde_json::to_string(&inst.tags)?;
    let game_args_json = serde_json::to_string(&inst.game_args)?;
    let env_json = serde_json::to_string(&inst.env_vars)?;

    db.with_conn(|conn| {
        conn.execute(
            "UPDATE instances SET
                name = ?1, group_name = ?2, description = ?3, icon_path = ?4,
                mc_version = ?5, loader_type = ?6, loader_version = ?7,
                java_path = ?8, min_memory_mb = ?9, max_memory_mb = ?10, jvm_args = ?11,
                window_width = ?12, window_height = ?13, fullscreen = ?14, account_id = ?15,
                tags = ?16, jvm_preset = ?17, game_args = ?18, env_vars = ?19,
                pre_launch_command = ?20, post_exit_command = ?21, wrapper_command = ?22,
                quick_play_type = ?23, quick_play_target = ?24,
                use_global_memory = ?25, use_global_jvm_args = ?26
             WHERE id = ?27",
            params![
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
                tags_json,
                inst.jvm_preset,
                game_args_json,
                env_json,
                inst.pre_launch_command,
                inst.post_exit_command,
                inst.wrapper_command,
                inst.quick_play_type,
                inst.quick_play_target,
                if inst.use_global_memory { 1 } else { 0 },
                if inst.use_global_jvm_args { 1 } else { 0 },
                inst.id,
            ],
        )?;
        Ok(())
    })?;

    inst.icon_data_url = load_icon_data_url(&inst.icon_path);
    let dir = instance_dir(paths, &inst.id);
    if dir.is_dir() {
        let _ = atomic_write_json(&dir.join("instance.json"), &inst);
    }
    Ok(inst)
}

/// Clones an existing instance into a new isolated directory (with options for worlds & configs).
pub fn clone_instance(
    db: &Database,
    paths: &LauncherPaths,
    source_id: &str,
    new_name: String,
    copy_worlds: bool,
    copy_configs: bool,
    copy_mods: bool,
    copy_resourcepacks: bool,
    copy_shaderpacks: bool,
    copy_screenshots: bool,
) -> AppResult<Instance> {
    let src = get_instance(db, paths, source_id)?
        .ok_or_else(|| AppError::NotFound(format!("Instance {} not found", source_id)))?;

    let created = create_instance(
        db,
        paths,
        CreateInstanceRequest {
            name: if new_name.trim().is_empty() {
                format!("{} (Копия)", src.name)
            } else {
                new_name
            },
            mc_version: src.mc_version,
            loader_type: src.loader_type,
            loader_version: src.loader_version,
            group_name: src.group_name,
            description: src.description,
            icon_path: src.icon_path.clone(),
            icon_data_url: None,
            java_path: src.java_path,
            min_memory_mb: src.min_memory_mb,
            max_memory_mb: src.max_memory_mb,
            jvm_args: src.jvm_args,
            window_width: src.window_width,
            window_height: src.window_height,
            fullscreen: src.fullscreen,
        },
    )?;

    let src_dir = PathBuf::from(&src.dir_path);
    let dst_dir = PathBuf::from(&created.dir_path);

    // Detach cloned icon from source instance directory if it lives inside src_dir
    let mut cloned_icon_path = src.icon_path.clone();
    if let Some(ref icon_p) = src.icon_path {
        let p = Path::new(icon_p);
        if p.is_file() && p.starts_with(&src_dir) {
            if let Some(fname) = p.file_name() {
                let dst_icon = dst_dir.join(fname);
                if fs::copy(p, &dst_icon).is_ok() {
                    cloned_icon_path = Some(dst_icon.to_string_lossy().to_string());
                }
            }
        }
    }

    // Copy extended instance settings that CreateInstanceRequest doesn't carry
    let updated = update_instance(
        db,
        paths,
        UpdateInstanceRequest {
            id: created.id.clone(),
            name: None,
            group_name: None,
            description: None,
            icon_path: cloned_icon_path,
            clear_icon: Some(false),
            clear_java_path: Some(false),
            mc_version: None,
            loader_type: None,
            loader_version: None,
            java_path: None,
            min_memory_mb: None,
            max_memory_mb: None,
            jvm_args: None,
            window_width: None,
            window_height: None,
            fullscreen: None,
            account_id: src.account_id.clone(),
            tags: Some(src.tags.clone()),
            jvm_preset: src.jvm_preset.clone(),
            game_args: Some(src.game_args.clone()),
            env_vars: Some(src.env_vars.clone()),
            pre_launch_command: src.pre_launch_command.clone(),
            post_exit_command: src.post_exit_command.clone(),
            wrapper_command: src.wrapper_command.clone(),
            quick_play_type: src.quick_play_type.clone(),
            quick_play_target: src.quick_play_target.clone(),
            use_global_memory: Some(src.use_global_memory),
            use_global_jvm_args: Some(src.use_global_jvm_args),
        },
    )?;

    if copy_mods {
        let _ = copy_dir_recursive(&src_dir.join("mods"), &dst_dir.join("mods"), true);
    }
    if copy_resourcepacks {
        let _ = copy_dir_recursive(
            &src_dir.join("resourcepacks"),
            &dst_dir.join("resourcepacks"),
            true,
        );
    }
    if copy_shaderpacks {
        let _ = copy_dir_recursive(
            &src_dir.join("shaderpacks"),
            &dst_dir.join("shaderpacks"),
            true,
        );
    }
    if copy_configs {
        let _ = copy_dir_recursive(&src_dir.join("config"), &dst_dir.join("config"), false);
        for fname in ["options.txt", "servers.dat"] {
            let opt = src_dir.join(fname);
            if opt.is_file() {
                let _ = fs::copy(&opt, dst_dir.join(fname));
            }
        }
    }
    if copy_worlds {
        let _ = copy_dir_recursive(&src_dir.join("saves"), &dst_dir.join("saves"), false);
    }
    if copy_screenshots {
        let _ = copy_dir_recursive(
            &src_dir.join("screenshots"),
            &dst_dir.join("screenshots"),
            true,
        );
    }

    Ok(updated)
}

fn copy_dir_recursive(src: &Path, dst: &Path, prefer_hardlink: bool) -> AppResult<()> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)?.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_recursive(&p, &target, prefer_hardlink)?;
        } else if p.is_file() {
            if prefer_hardlink {
                if fs::hard_link(&p, &target).is_err() {
                    fs::copy(&p, &target)?;
                }
            } else {
                fs::copy(&p, &target)?;
            }
        }
    }
    Ok(())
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
                icon_path: Some("preset:emerald".into()),
                icon_data_url: None,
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
        assert_eq!(inst.icon_path.as_deref(), Some("preset:emerald"));

        let cloned = clone_instance(
            &db,
            &paths,
            &inst.id,
            "Clone 1".into(),
            false,
            true,
            true,
            true,
            true,
            false,
        )
        .unwrap();
        assert_eq!(cloned.name, "Clone 1");

        delete_instance(&db, &paths, &cloned.id).unwrap();
        delete_instance(&db, &paths, &inst.id).unwrap();
        assert!(!inst_path.exists());
        assert!(list_instances(&db, &paths).unwrap().is_empty());
    }
}
