use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use zip::ZipArchive;

use crate::config::LauncherPaths;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ResourceKind {
    Mod,
    Plugin,
    Resourcepack,
    Shaderpack,
    Datapack,
}

impl ResourceKind {
    pub fn folder_name(&self) -> &'static str {
        match self {
            ResourceKind::Mod => "mods",
            ResourceKind::Plugin => "plugins",
            ResourceKind::Resourcepack => "resourcepacks",
            ResourceKind::Shaderpack => "shaderpacks",
            ResourceKind::Datapack => "datapacks",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledResource {
    pub file_name: String,
    pub path: String,
    pub kind: ResourceKind,
    pub enabled: bool,
    pub size_bytes: u64,
    pub sha1: String,
    pub mod_id: Option<String>,
    pub name: String,
    pub version: Option<String>,
    pub description: Option<String>,
    pub loader: Option<String>,
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GcReport {
    pub removed_files: usize,
    pub freed_bytes: u64,
}

#[derive(Debug, Default, Clone)]
pub struct ParsedModMetadata {
    pub detected_kind: Option<ResourceKind>,
    pub mod_id: Option<String>,
    pub name: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub loader: Option<String>,
    pub icon_data_url: Option<String>,
}

fn extract_zip_icon(archive: &mut ZipArchive<File>, entry_path: &str) -> Option<String> {
    let clean = entry_path.trim().trim_start_matches('/');
    if clean.is_empty() {
        return None;
    }
    let mut entry = archive.by_name(clean).ok()?;
    if entry.size() == 0 || entry.size() > 512 * 1024 {
        return None;
    }
    let mut bytes = Vec::new();
    entry.read_to_end(&mut bytes).ok()?;
    let lower = clean.to_lowercase();
    let mime = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else {
        "image/png"
    };
    Some(format!("data:{};base64,{}", mime, BASE64.encode(&bytes)))
}

fn extract_json_icon_path(val: &serde_json::Value) -> Option<String> {
    if let Some(s) = val.as_str() {
        return Some(s.to_string());
    }
    if let Some(obj) = val.as_object() {
        let mut best: Option<(u32, String)> = None;
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                let sz = k.parse::<u32>().unwrap_or(0);
                if best.as_ref().map(|b| sz >= b.0).unwrap_or(true) {
                    best = Some((sz, s.to_string()));
                }
            }
        }
        return best.map(|b| b.1);
    }
    None
}

pub fn resources_pool_dir(paths: &LauncherPaths) -> PathBuf {
    paths.root.join("resources")
}

pub fn is_valid_sha1(sha1: &str) -> bool {
    sha1.len() == 40 && sha1.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn cas_object_path(paths: &LauncherPaths, sha1: &str) -> PathBuf {
    let clean: String = sha1
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect::<String>()
        .to_lowercase();
    let prefix = if clean.len() >= 2 { &clean[0..2] } else { "00" };
    resources_pool_dir(paths).join(prefix).join(if clean.is_empty() { "invalid" } else { &clean })
}

pub fn compute_file_sha1(path: &Path) -> AppResult<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha1::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Links `src` into `dst` using a hardlink (zero extra disk space), falling back to copy if cross-device.
pub fn hardlink_or_copy(src: &Path, dst: &Path) -> AppResult<()> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    if dst.exists() {
        let _ = fs::remove_file(dst);
    }
    if fs::hard_link(src, dst).is_err() {
        fs::copy(src, dst)?;
    }
    Ok(())
}

/// Stores a file into the global CAS pool (`<DataRoot>/resources/<hh>/<sha1>`) atomically and returns `(sha1, pool_path)`.
pub fn store_in_cas(paths: &LauncherPaths, src_file: &Path) -> AppResult<(String, PathBuf)> {
    let sha1 = compute_file_sha1(src_file)?;
    let pool_path = cas_object_path(paths, &sha1);
    if !pool_path.is_file() {
        if let Some(parent) = pool_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp_path = pool_path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
        if let Err(e) = fs::copy(src_file, &tmp_path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(e.into());
        }
        if fs::rename(&tmp_path, &pool_path).is_err() {
            // Another thread/process may have stored the identical hash concurrently
            let _ = fs::remove_file(&tmp_path);
            if !pool_path.is_file() {
                fs::copy(src_file, &pool_path)?;
            }
        }
    }
    Ok((sha1, pool_path))
}

fn read_zip_string(archive: &mut ZipArchive<File>, name: &str) -> Option<String> {
    let mut entry = archive.by_name(name).ok()?;
    let mut s = String::new();
    entry.read_to_string(&mut s).ok()?;
    Some(s)
}

/// Inspects a `.jar` / `.zip` archive to extract mod/resourcepack/shaderpack metadata cleanly.
pub fn parse_archive_metadata(path: &Path) -> ParsedModMetadata {
    let mut meta = ParsedModMetadata::default();
    let Ok(file) = File::open(path) else {
        return meta;
    };
    let Ok(mut archive) = ZipArchive::new(file) else {
        return meta;
    };

    // 1. Fabric (`fabric.mod.json`)
    if let Some(s) = read_zip_string(&mut archive, "fabric.mod.json") {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
            meta.detected_kind = Some(ResourceKind::Mod);
            meta.loader = Some("fabric".to_string());
            meta.mod_id = v.get("id").and_then(|x| x.as_str()).map(String::from);
            meta.name = v.get("name").and_then(|x| x.as_str()).map(String::from);
            meta.version = v.get("version").and_then(|x| x.as_str()).map(String::from);
            meta.description = v
                .get("description")
                .and_then(|x| x.as_str())
                .map(String::from);
            if let Some(icon_path) = v.get("icon").and_then(extract_json_icon_path) {
                meta.icon_data_url = extract_zip_icon(&mut archive, &icon_path);
            }
            return meta;
        }
    }

    // 2. Quilt (`quilt.mod.json`)
    if let Some(s) = read_zip_string(&mut archive, "quilt.mod.json") {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
            meta.detected_kind = Some(ResourceKind::Mod);
            meta.loader = Some("quilt".to_string());
            if let Some(ql) = v.get("quilt_loader") {
                meta.mod_id = ql.get("id").and_then(|x| x.as_str()).map(String::from);
                meta.version = ql.get("version").and_then(|x| x.as_str()).map(String::from);
                if let Some(m) = ql.get("metadata") {
                    meta.name = m.get("name").and_then(|x| x.as_str()).map(String::from);
                    meta.description = m
                        .get("description")
                        .and_then(|x| x.as_str())
                        .map(String::from);
                    if let Some(icon_path) = m.get("icon").and_then(extract_json_icon_path) {
                        meta.icon_data_url = extract_zip_icon(&mut archive, &icon_path);
                    }
                }
            }
            return meta;
        }
    }

    // 3. NeoForge / Forge (`META-INF/neoforge.mods.toml` or `META-INF/mods.toml`)
    for (toml_name, loader_name) in [
        ("META-INF/neoforge.mods.toml", "neoforge"),
        ("META-INF/mods.toml", "forge"),
    ] {
        if let Some(s) = read_zip_string(&mut archive, toml_name) {
            meta.detected_kind = Some(ResourceKind::Mod);
            meta.loader = Some(loader_name.to_string());
            meta.mod_id = extract_toml_field(&s, "modId");
            meta.name = extract_toml_field(&s, "displayName");
            meta.version = extract_toml_field(&s, "version");
            if let Some(logo) = extract_toml_field(&s, "logoFile") {
                meta.icon_data_url = extract_zip_icon(&mut archive, &logo);
            }
            return meta;
        }
    }

    // 4. Legacy Forge (`mcmod.info`)
    if let Ok(mut entry) = archive.by_name("mcmod.info") {
        let mut s = String::new();
        if entry.read_to_string(&mut s).is_ok() {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
                let first = v
                    .as_array()
                    .and_then(|a| a.first())
                    .or_else(|| v.get("modList").and_then(|a| a.as_array()).and_then(|a| a.first()));
                if let Some(obj) = first {
                    meta.detected_kind = Some(ResourceKind::Mod);
                    meta.loader = Some("forge".to_string());
                    meta.mod_id = obj.get("modid").and_then(|x| x.as_str()).map(String::from);
                    meta.name = obj.get("name").and_then(|x| x.as_str()).map(String::from);
                    meta.version = obj.get("version").and_then(|x| x.as_str()).map(String::from);
                    meta.description = obj
                        .get("description")
                        .and_then(|x| x.as_str())
                        .map(String::from);
                    return meta;
                }
            }
        }
    }

    // 5. Shaderpack (`shaders/` folder inside zip)
    for i in 0..archive.len().min(64) {
        if let Ok(entry) = archive.by_index(i) {
            if entry.name().starts_with("shaders/") {
                meta.detected_kind = Some(ResourceKind::Shaderpack);
                return meta;
            }
        }
    }

    // 6. Resourcepack / Datapack (`pack.mcmeta`)
    if let Some(s) = read_zip_string(&mut archive, "pack.mcmeta") {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
            meta.detected_kind = Some(ResourceKind::Resourcepack);
            meta.description = v
                .get("pack")
                .and_then(|p| p.get("description"))
                .and_then(|d| d.as_str())
                .map(String::from);
            meta.icon_data_url = extract_zip_icon(&mut archive, "pack.png");
            return meta;
        }
    }

    meta
}

fn extract_toml_field(content: &str, key: &str) -> Option<String> {
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix(key) {
            let rest = rest.trim_start();
            if let Some(val_part) = rest.strip_prefix('=') {
                let val = val_part.trim().trim_matches('"').trim_matches('\'');
                if !val.is_empty() && !val.starts_with("${") {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

/// Imports a file into global CAS and hardlinks it into the appropriate folder of an instance.
pub fn import_resource_to_instance(
    paths: &LauncherPaths,
    instance_dir: &Path,
    src_file: &Path,
    kind_override: Option<ResourceKind>,
) -> AppResult<InstalledResource> {
    if !src_file.is_file() {
        return Err(AppError::NotFound(format!(
            "Source file not found: {}",
            src_file.display()
        )));
    }

    let meta = parse_archive_metadata(src_file);
    let kind = kind_override
        .or(meta.detected_kind)
        .unwrap_or_else(|| {
            let lower = src_file
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if lower.ends_with(".jar") {
                ResourceKind::Mod
            } else {
                ResourceKind::Resourcepack
            }
        });

    let (sha1, pool_path) = store_in_cas(paths, src_file)?;
    let file_name = src_file
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| AppError::Validation("Invalid file name".into()))?;
    let target = instance_dir.join(kind.folder_name()).join(&file_name);
    hardlink_or_copy(&pool_path, &target)?;

    let size_bytes = fs::metadata(&target)?.len();
    Ok(InstalledResource {
        name: meta.name.unwrap_or_else(|| file_name.clone()),
        file_name,
        path: target.to_string_lossy().to_string(),
        kind,
        enabled: true,
        size_bytes,
        sha1,
        mod_id: meta.mod_id,
        version: meta.version,
        description: meta.description,
        loader: meta.loader,
        icon_data_url: meta.icon_data_url,
    })
}

fn resource_meta_cache(
) -> &'static Mutex<HashMap<(String, u64, u64), (String, ParsedModMetadata)>> {
    static CACHE: OnceLock<Mutex<HashMap<(String, u64, u64), (String, ParsedModMetadata)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Lists all installed resources of `kind` inside an instance directory (with fast mtime/size metadata cache).
pub fn list_instance_resources(
    instance_dir: &Path,
    kind: ResourceKind,
) -> AppResult<Vec<InstalledResource>> {
    let dir = instance_dir.join(kind.folder_name());
    if !dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut out = Vec::new();
    for entry in fs::read_dir(&dir)?.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let file_name = entry.file_name().to_string_lossy().to_string();
        let lower = file_name.to_lowercase();
        let enabled = !lower.ends_with(".disabled");
        let base_lower = lower.strip_suffix(".disabled").unwrap_or(&lower);
        if !base_lower.ends_with(".jar") && !base_lower.ends_with(".zip") {
            continue;
        }

        let meta_fs = entry.metadata().ok();
        let size_bytes = meta_fs.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime_secs = meta_fs
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let path_str = path.to_string_lossy().to_string();
        let cache_key = (path_str.clone(), size_bytes, mtime_secs);

        let (sha1, parsed) = if let Some(cached) = resource_meta_cache()
            .lock()
            .ok()
            .and_then(|c| c.get(&cache_key).cloned())
        {
            cached
        } else {
            let s = compute_file_sha1(&path).unwrap_or_default();
            let p = parse_archive_metadata(&path);
            if let Ok(mut c) = resource_meta_cache().lock() {
                if c.len() > 4000 {
                    c.clear();
                }
                c.insert(cache_key, (s.clone(), p.clone()));
            }
            (s, p)
        };

        out.push(InstalledResource {
            name: parsed.name.unwrap_or_else(|| {
                file_name
                    .strip_suffix(".disabled")
                    .unwrap_or(&file_name)
                    .to_string()
            }),
            file_name,
            path: path_str,
            kind: kind.clone(),
            enabled,
            size_bytes,
            sha1,
            mod_id: parsed.mod_id,
            version: parsed.version,
            description: parsed.description,
            loader: parsed.loader,
            icon_data_url: parsed.icon_data_url,
        });
    }

    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

fn validate_resource_path(paths: &LauncherPaths, path_str: &str) -> AppResult<PathBuf> {
    let path = PathBuf::from(path_str);
    if !path.is_file() {
        return Err(AppError::NotFound(format!("Resource not found: {}", path_str)));
    }
    let canon_target = fs::canonicalize(&path)?;
    let canon_root = fs::canonicalize(paths.instances_dir())?;
    if !canon_target.starts_with(&canon_root) {
        return Err(AppError::Security(
            "Resource path must reside inside the Supex instances directory".into(),
        ));
    }
    let parent_name = canon_target
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    if !matches!(
        parent_name.as_str(),
        "mods" | "plugins" | "resourcepacks" | "shaderpacks" | "datapacks"
    ) {
        return Err(AppError::Security(
            "Resource must be inside a recognized resource folder".into(),
        ));
    }
    let file_name_low = canon_target
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    if !(file_name_low.ends_with(".jar")
        || file_name_low.ends_with(".zip")
        || file_name_low.ends_with(".jar.disabled")
        || file_name_low.ends_with(".zip.disabled"))
    {
        return Err(AppError::Security(
            "Only .jar and .zip resource files can be modified".into(),
        ));
    }
    Ok(canon_target)
}

/// Toggles `.jar` <-> `.jar.disabled` (or `.zip` <-> `.zip.disabled`).
pub fn toggle_resource_enabled(paths: &LauncherPaths, path_str: &str) -> AppResult<String> {
    let path = validate_resource_path(paths, path_str)?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| AppError::Validation("Invalid resource path".into()))?;

    let next_name = if let Some(stripped) = name.strip_suffix(".disabled") {
        stripped.to_string()
    } else {
        format!("{}.disabled", name)
    };
    let next_path = path.with_file_name(next_name);
    fs::rename(&path, &next_path)?;
    Ok(next_path.to_string_lossy().to_string())
}

pub fn delete_resource(paths: &LauncherPaths, path_str: &str) -> AppResult<()> {
    let path = validate_resource_path(paths, path_str)?;
    fs::remove_file(path)?;
    Ok(())
}

// ─── Mod Snapshots & Rollback (1.3) + Batch Toggle for Mod Bisect (1.4) ───────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotModEntry {
    pub file_name: String,
    pub sha1: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModSnapshot {
    pub id: String,
    pub label: String,
    pub created_at: i64,
    pub mod_count: usize,
    pub files: Vec<SnapshotModEntry>,
}

pub fn create_mod_snapshot(
    paths: &LauncherPaths,
    instance_dir: &Path,
    label: &str,
) -> AppResult<ModSnapshot> {
    let mods_dir = instance_dir.join("mods");
    let mut files = Vec::new();
    if mods_dir.is_dir() {
        for entry in fs::read_dir(&mods_dir)?.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().to_string();
            let low = file_name.to_lowercase();
            if !(low.ends_with(".jar") || low.ends_with(".jar.disabled")) {
                continue;
            }
            let (sha1, _) = store_in_cas(paths, &p)?;
            files.push(SnapshotModEntry {
                enabled: !low.ends_with(".disabled"),
                file_name,
                sha1,
            });
        }
    }
    let now = chrono::Utc::now().timestamp();
    let suffix = &uuid::Uuid::new_v4().simple().to_string()[..6];
    let id = format!("snap-{}-{}", chrono::Utc::now().timestamp_millis(), suffix);
    let snap = ModSnapshot {
        id: id.clone(),
        label: if label.trim().is_empty() {
            "Снапшот модов".to_string()
        } else {
            label.trim().to_string()
        },
        created_at: now,
        mod_count: files.len(),
        files,
    };
    let snap_dir = instance_dir.join("supex-snapshots");
    fs::create_dir_all(&snap_dir)?;
    crate::config::atomic_write_json(&snap_dir.join(format!("{}.json", id)), &snap)?;
    Ok(snap)
}

pub fn list_mod_snapshots(instance_dir: &Path) -> AppResult<Vec<ModSnapshot>> {
    let snap_dir = instance_dir.join("supex-snapshots");
    if !snap_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(&snap_dir)?.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(snap) = serde_json::from_str::<ModSnapshot>(&raw) {
                    out.push(snap);
                }
            }
        }
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(out)
}

pub fn restore_mod_snapshot(
    paths: &LauncherPaths,
    instance_dir: &Path,
    snapshot_id: &str,
) -> AppResult<usize> {
    if snapshot_id.contains("..") || snapshot_id.contains('/') || snapshot_id.contains('\\') {
        return Err(AppError::Security("Invalid snapshot id".into()));
    }
    let snap_path = instance_dir
        .join("supex-snapshots")
        .join(format!("{}.json", snapshot_id));
    let raw = fs::read_to_string(&snap_path)
        .map_err(|_| AppError::NotFound("Снапшот не найден".into()))?;
    let snap: ModSnapshot = serde_json::from_str(&raw)?;

    let mods_dir = instance_dir.join("mods");
    fs::create_dir_all(&mods_dir)?;
    // Remove current mod files
    for entry in fs::read_dir(&mods_dir)?.flatten() {
        let p = entry.path();
        if p.is_file() {
            let low = entry.file_name().to_string_lossy().to_lowercase();
            if low.ends_with(".jar") || low.ends_with(".jar.disabled") {
                let _ = fs::remove_file(&p);
            }
        }
    }

    let mut restored = 0usize;
    for item in &snap.files {
        if !is_valid_sha1(&item.sha1) {
            continue;
        }
        if item.file_name.is_empty()
            || item.file_name.contains("..")
            || item.file_name.contains('/')
            || item.file_name.contains('\\')
        {
            continue;
        }
        let pool_path = cas_object_path(paths, &item.sha1);
        if pool_path.is_file() {
            let target = mods_dir.join(&item.file_name);
            hardlink_or_copy(&pool_path, &target)?;
            restored += 1;
        }
    }
    Ok(restored)
}

/// Enables/disables mods in batch by base filename (used by Mod Bisect).
pub fn set_mods_enabled_batch(
    instance_dir: &Path,
    enabled_base_names: &[String],
) -> AppResult<()> {
    let enabled_set: HashSet<String> = enabled_base_names
        .iter()
        .map(|s| s.strip_suffix(".disabled").unwrap_or(s).to_lowercase())
        .collect();
    let mods_dir = instance_dir.join("mods");
    if !mods_dir.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(&mods_dir)?.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let low = name.to_lowercase();
        if !(low.ends_with(".jar") || low.ends_with(".jar.disabled")) {
            continue;
        }
        let is_disabled = low.ends_with(".disabled");
        let base_name = name.strip_suffix(".disabled").unwrap_or(&name);
        let should_enable = enabled_set.contains(&base_name.to_lowercase());
        if should_enable && is_disabled {
            let _ = fs::rename(&p, mods_dir.join(base_name));
        } else if !should_enable && !is_disabled {
            let _ = fs::rename(&p, mods_dir.join(format!("{}.disabled", base_name)));
        }
    }
    Ok(())
}

/// Garbage collector: deletes files from `<DataRoot>/resources/` that are not referenced by any instance.
pub fn run_garbage_collector(paths: &LauncherPaths) -> AppResult<GcReport> {
    let pool = resources_pool_dir(paths);
    if !pool.is_dir() {
        return Ok(GcReport {
            removed_files: 0,
            freed_bytes: 0,
        });
    }

    // Collect SHA-1 hashes of all files referenced across all instances
    let mut active_hashes: HashSet<String> = HashSet::new();
    if let Ok(inst_entries) = fs::read_dir(paths.instances_dir()) {
        for inst in inst_entries.flatten() {
            let inst_path = inst.path();
            if !inst_path.is_dir() {
                continue;
            }
            for sub in ["mods", "plugins", "resourcepacks", "shaderpacks"] {
                let dir = inst_path.join(sub);
                if let Ok(files) = fs::read_dir(dir) {
                    for f in files.flatten() {
                        if f.path().is_file() {
                            if let Ok(h) = compute_file_sha1(&f.path()) {
                                active_hashes.insert(h);
                            }
                        }
                    }
                }
            }
            // Also preserve world datapacks stored via CAS
            let saves_dir = inst_path.join("saves");
            if let Ok(worlds) = fs::read_dir(saves_dir) {
                for world in worlds.flatten() {
                    let dp_dir = world.path().join("datapacks");
                    if let Ok(files) = fs::read_dir(dp_dir) {
                        for f in files.flatten() {
                            if f.path().is_file() {
                                if let Ok(h) = compute_file_sha1(&f.path()) {
                                    active_hashes.insert(h);
                                }
                            }
                        }
                    }
                }
            }
            // Preserve files referenced by mod rollback snapshots
            if let Ok(snaps) = list_mod_snapshots(&inst_path) {
                for s in snaps {
                    for f in s.files {
                        active_hashes.insert(f.sha1);
                    }
                }
            }
        }
    }

    let mut removed_files = 0usize;
    let mut freed_bytes = 0u64;

    for prefix_dir in fs::read_dir(&pool)?.flatten() {
        if !prefix_dir.path().is_dir() {
            continue;
        }
        for obj in fs::read_dir(prefix_dir.path())?.flatten() {
            let p = obj.path();
            if !p.is_file() {
                continue;
            }
            let hash_name = obj.file_name().to_string_lossy().to_string();
            if !active_hashes.contains(&hash_name) {
                let sz = obj.metadata().map(|m| m.len()).unwrap_or(0);
                if fs::remove_file(&p).is_ok() {
                    removed_files += 1;
                    freed_bytes += sz;
                }
            }
        }
    }

    Ok(GcReport {
        removed_files,
        freed_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn cas_hardlinks_and_gc_work_end_to_end() {
        let dir = tempdir().unwrap();
        let paths = LauncherPaths::from_root(dir.path().to_path_buf()).unwrap();
        let inst_a = paths.instances_dir().join("inst-a");
        let inst_b = paths.instances_dir().join("inst-b");
        fs::create_dir_all(inst_a.join("mods")).unwrap();
        fs::create_dir_all(inst_b.join("mods")).unwrap();

        // Create a dummy Fabric mod JAR
        let src_jar = dir.path().join("sodium.jar");
        {
            let file = File::create(&src_jar).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            zip.start_file("fabric.mod.json", opts).unwrap();
            zip.write_all(
                br#"{"id":"sodium","name":"Sodium","version":"0.6.0","description":"Fast renderer"}"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }

        let res_a = import_resource_to_instance(&paths, &inst_a, &src_jar, None).unwrap();
        let res_b = import_resource_to_instance(&paths, &inst_b, &src_jar, None).unwrap();
        assert_eq!(res_a.mod_id.as_deref(), Some("sodium"));
        assert_eq!(res_a.name, "Sodium");
        assert_eq!(res_a.sha1, res_b.sha1);

        // Toggle disable -> enable
        let disabled = toggle_resource_enabled(&paths, &res_a.path).unwrap();
        assert!(disabled.ends_with(".disabled"));
        let enabled = toggle_resource_enabled(&paths, &disabled).unwrap();
        assert!(!enabled.ends_with(".disabled"));

        // GC should remove nothing while referenced
        let gc1 = run_garbage_collector(&paths).unwrap();
        assert_eq!(gc1.removed_files, 0);

        // Remove from both instances -> GC frees CAS entry
        delete_resource(&paths, &enabled).unwrap();
        delete_resource(&paths, &res_b.path).unwrap();
        let gc2 = run_garbage_collector(&paths).unwrap();
        assert_eq!(gc2.removed_files, 1);
        assert!(gc2.freed_bytes > 0);
    }
}
