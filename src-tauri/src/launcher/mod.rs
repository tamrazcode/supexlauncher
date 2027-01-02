use std::collections::HashMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use chrono::Utc;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;
use zip::ZipArchive;

use crate::auth::{self, Account};
use crate::config::{AppSettings, LauncherPaths};
use crate::db::Database;
use crate::downloader::{DownloadItem, Downloader, ProgressCallback, TaskProgressEvent};
use crate::error::{AppError, AppResult};
use crate::instances::{self, Instance};
use crate::java::{self, sanitize_archive_path};
use crate::versions::{
    self, AssetIndexFile, RuleContext, VersionJson, RESOURCES_BASE_URL,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceLogEvent {
    pub instance_id: String,
    pub timestamp: i64,
    pub level: String,  // "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL"
    pub stream: String, // "stdout" | "stderr" | "launcher"
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceStatusEvent {
    pub instance_id: String,
    pub account_id: Option<String>,
    pub status: String, // "preparing" | "downloading" | "launching" | "running" | "exited" | "crashed"
    pub exit_code: Option<i32>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessStats {
    pub pid: u32,
    pub memory_mb: u64,
    pub cpu_percent: f32,
    pub uptime_secs: u64,
}

struct RunningEntry {
    account_id: Option<String>,
    kill_tx: Option<oneshot::Sender<()>>,
    pid: Option<u32>,
    started_at: Instant,
}

#[derive(Clone)]
pub struct ProcessRegistry {
    running: Arc<Mutex<HashMap<String, Vec<RunningEntry>>>>,
    sys: Arc<Mutex<sysinfo::System>>,
}

impl Default for ProcessRegistry {
    fn default() -> Self {
        Self {
            running: Arc::new(Mutex::new(HashMap::new())),
            sys: Arc::new(Mutex::new(sysinfo::System::new())),
        }
    }
}

impl ProcessRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_running(&self, instance_id: &str) -> bool {
        let map = self.running.lock().unwrap_or_else(|e| e.into_inner());
        map.get(instance_id).map(|v| !v.is_empty()).unwrap_or(false)
    }

    pub fn is_running_for_account(&self, instance_id: &str, account_id: Option<&str>) -> bool {
        let map = self.running.lock().unwrap_or_else(|e| e.into_inner());
        map.get(instance_id)
            .map(|list| list.iter().any(|e| e.account_id.as_deref() == account_id))
            .unwrap_or(false)
    }

    pub fn list_running(&self) -> Vec<String> {
        let map = self.running.lock().unwrap_or_else(|e| e.into_inner());
        map.iter()
            .filter(|(_, v)| !v.is_empty())
            .map(|(k, _)| k.clone())
            .collect()
    }

    pub(crate) fn register_external(
        &self,
        instance_id: String,
        pid: Option<u32>,
        kill_tx: oneshot::Sender<()>,
    ) {
        self.insert_for_account(instance_id, None, pid, kill_tx);
    }

    pub(crate) fn unregister_external(&self, instance_id: &str) {
        self.remove_for_account(instance_id, None);
    }

    fn insert_for_account(
        &self,
        instance_id: String,
        account_id: Option<String>,
        pid: Option<u32>,
        kill_tx: oneshot::Sender<()>,
    ) {
        let mut map = self.running.lock().unwrap_or_else(|e| e.into_inner());
        let list = map.entry(instance_id).or_default();
        list.retain(|e| e.account_id != account_id);
        list.push(RunningEntry {
            account_id,
            kill_tx: Some(kill_tx),
            pid,
            started_at: Instant::now(),
        });
    }

    pub fn get_stats(&self, instance_id: &str) -> Option<ProcessStats> {
        let (pid, uptime_secs) = {
            let map = self.running.lock().ok()?;
            let entry = map.get(instance_id)?.last()?;
            (entry.pid?, entry.started_at.elapsed().as_secs())
        };
        let mut sys = self.sys.lock().ok()?;
        let spid = sysinfo::Pid::from_u32(pid);
        sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[spid]), true);
        let proc = sys.process(spid)?;
        Some(ProcessStats {
            pid,
            memory_mb: proc.memory() / (1024 * 1024),
            cpu_percent: proc.cpu_usage(),
            uptime_secs,
        })
    }

    fn remove_for_account(&self, instance_id: &str, account_id: Option<&str>) {
        let mut map = self.running.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(list) = map.get_mut(instance_id) {
            list.retain(|e| e.account_id.as_deref() != account_id);
            if list.is_empty() {
                map.remove(instance_id);
            }
        }
    }

    pub fn kill(&self, instance_id: &str, account_id: Option<&str>) -> AppResult<()> {
        let mut map = self.running.lock().unwrap_or_else(|e| e.into_inner());
        let list = map.get_mut(instance_id).ok_or_else(|| {
            AppError::NotFound(format!("Instance {} is not running", instance_id))
        })?;
        for entry in list.iter_mut() {
            if account_id.is_none() || entry.account_id.as_deref() == account_id {
                if let Some(tx) = entry.kill_tx.take() {
                    let _ = tx.send(());
                }
            }
        }
        Ok(())
    }
}

pub fn emit_status(
    app: &AppHandle,
    instance_id: &str,
    status: &str,
    exit_code: Option<i32>,
    message: Option<String>,
) {
    emit_status_for_account(app, instance_id, None, status, exit_code, message);
}

pub fn emit_status_for_account(
    app: &AppHandle,
    instance_id: &str,
    account_id: Option<String>,
    status: &str,
    exit_code: Option<i32>,
    message: Option<String>,
) {
    let _ = app.emit(
        "instance://status",
        InstanceStatusEvent {
            instance_id: instance_id.to_string(),
            account_id,
            status: status.to_string(),
            exit_code,
            message,
        },
    );
}

pub fn emit_log(app: &AppHandle, instance_id: &str, stream: &str, line: impl Into<String>) {
    let line = line.into();
    let level = detect_log_level(&line, stream);
    let _ = app.emit(
        "instance://log",
        InstanceLogEvent {
            instance_id: instance_id.to_string(),
            timestamp: Utc::now().timestamp_millis(),
            level: level.to_string(),
            stream: stream.to_string(),
            line,
        },
    );
}

pub fn detect_log_level(line: &str, stream: &str) -> &'static str {
    let upper = line.to_uppercase();
    if upper.contains("/FATAL") || upper.contains("[FATAL]") || upper.contains("OUTOFMEMORYERROR") {
        "FATAL"
    } else if upper.contains("/ERROR")
        || upper.contains("[ERROR]")
        || upper.contains("EXCEPTION")
        || upper.contains("CAUSED BY:")
        || stream == "stderr"
    {
        "ERROR"
    } else if upper.contains("/WARN") || upper.contains("[WARN]") {
        "WARN"
    } else if upper.contains("/DEBUG") || upper.contains("[DEBUG]") {
        "DEBUG"
    } else {
        "INFO"
    }
}

/// Safely extracts native libraries (`.dll`/`.so`/`.dylib`) from native JARs with Zip Slip protection.
pub fn extract_natives_safe(
    natives: &[(PathBuf, Vec<String>)],
    natives_dir: &Path,
) -> AppResult<()> {
    if natives_dir.exists() {
        let _ = fs::remove_dir_all(natives_dir);
    }
    fs::create_dir_all(natives_dir)?;

    for (jar_path, excludes) in natives {
        if !jar_path.is_file() {
            continue;
        }
        let file = File::open(jar_path)?;
        let mut archive = ZipArchive::new(file)?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let name = entry.name().to_string();
            if entry.is_dir() || name.starts_with("META-INF/") {
                continue;
            }
            if excludes.iter().any(|ex| name.starts_with(ex)) {
                continue;
            }
            let safe_rel = sanitize_archive_path(&name)?;
            let out_path = natives_dir.join(safe_rel);
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut out_file = File::create(&out_path)?;
            io::copy(&mut entry, &mut out_file)?;
        }
    }
    Ok(())
}

/// Materializes legacy assets for old Minecraft versions (`virtual` or `map_to_resources`).
fn prepare_legacy_assets(
    index: &AssetIndexFile,
    paths: &LauncherPaths,
    instance_dir: &Path,
) -> AppResult<PathBuf> {
    let target_root = if index.map_to_resources {
        instance_dir.join("resources")
    } else {
        paths.assets_dir().join("virtual").join("legacy")
    };

    for (rel_name, obj) in &index.objects {
        let prefix = &obj.hash[0..2.min(obj.hash.len())];
        let src = paths.assets_dir().join("objects").join(prefix).join(&obj.hash);
        if !src.is_file() {
            continue;
        }
        let safe_rel = sanitize_archive_path(rel_name)?;
        let dst = target_root.join(safe_rel);
        if dst.is_file() {
            continue;
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        // Prefer hardlink to save disk space, fallback to copy
        if fs::hard_link(&src, &dst).is_err() {
            let _ = fs::copy(&src, &dst);
        }
    }

    Ok(target_root)
}

fn substitute_placeholders(arg: &str, vars: &HashMap<&str, String>) -> String {
    let mut out = arg.to_string();
    for (k, v) in vars {
        let needle = format!("${{{}}}", k);
        if out.contains(&needle) {
            out = out.replace(&needle, v);
        }
    }
    out
}

/// Forge and NeoForge put `-DignoreList=client-extra,${version_name}.jar` in their
/// version JSON. `version_name` is the loader id here, so the vanilla client jar
/// would stay on the module path as a second automatic module and cause a split
/// package (`ResolutionException`). Always add the real vanilla jar file name.
fn with_vanilla_client_in_ignore_list(arg: &str, vanilla_jar_name: &str) -> String {
    if vanilla_jar_name.is_empty() {
        return arg.to_string();
    }
    let Some(list) = arg.strip_prefix("-DignoreList=") else {
        return arg.to_string();
    };
    if list
        .split(',')
        .any(|entry| entry.trim().eq_ignore_ascii_case(vanilla_jar_name))
    {
        return arg.to_string();
    }
    if list.trim().is_empty() {
        format!("-DignoreList={}", vanilla_jar_name)
    } else {
        format!("{},{}", arg, vanilla_jar_name)
    }
}

fn supports_modern_quick_play(mc_version: &str) -> bool {
    let parts: Vec<u32> = mc_version
        .split(['.', '-'])
        .take(2)
        .filter_map(|p| p.parse::<u32>().ok())
        .collect();
    match parts.as_slice() {
        [major, ..] if *major >= 26 => true,
        [1, minor, ..] if *minor >= 20 => true,
        _ => false,
    }
}

pub fn build_classpath_string(entries: &[PathBuf]) -> String {
    let sep = if cfg!(windows) { ";" } else { ":" };
    entries
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join(sep)
}

/// Full Phase 1 Vanilla launch pipeline: resolve version, Java, libraries, assets, natives, spawn & stream logs.
pub async fn launch_instance(
    app: AppHandle,
    db: Database,
    paths: LauncherPaths,
    downloader: Downloader,
    registry: ProcessRegistry,
    instance_id: String,
    account_id_override: Option<String>,
    quick_play_server_override: Option<String>,
) -> AppResult<()> {
    let instance: Instance = instances::get_instance(&db, &paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound(format!("Instance {} not found", instance_id)))?;

    if crate::servers::is_server_loader(&instance.loader_type) {
        if registry.is_running(&instance_id) {
            return Err(AppError::Launch("Server is already running".into()));
        }
        return crate::servers::launch_server_instance(
            app, db, paths, downloader, registry, instance,
        )
        .await;
    }

    let settings: AppSettings = db.load_app_settings(&paths.root)?;

    // Resolve account: explicit override -> instance-bound -> globally active
    let account: Account = if let Some(acc_id) = account_id_override.or(instance.account_id.clone()) {
        auth::get_account(&db, &acc_id)?
            .ok_or_else(|| AppError::NotFound("Selected account not found".into()))?
    } else {
        auth::get_active_account(&db)?.ok_or_else(|| {
            AppError::Validation(
                "No active account. Create an offline account in Accounts first.".into(),
            )
        })?
    };

    if registry.is_running_for_account(&instance_id, Some(&account.id)) {
        return Err(AppError::Launch(
            "Этот инстанс уже запущен под выбранным аккаунтом".into(),
        ));
    }

    let active_acc_id = Some(account.id.clone());
    emit_status_for_account(&app, &instance_id, active_acc_id.clone(), "preparing", None, None);
    emit_log(
        &app,
        &instance_id,
        "launcher",
        format!(
            "[Supex] Preparing {} (Minecraft {} / {}) as {}",
            instance.name, instance.mc_version, instance.loader_type, account.username
        ),
    );

    let progress_cb: ProgressCallback = {
        let app = app.clone();
        Arc::new(move |evt: TaskProgressEvent| {
            let _ = app.emit("task://progress", evt);
        })
    };

    // 1. Resolve Java runtime first (needed by Forge/NeoForge processors too)
    let base_vanilla =
        versions::ensure_version_json(downloader.client(), &paths, &instance.mc_version).await?;
    let required_java = versions::recommended_java_major(&base_vanilla);
    let java_path: PathBuf = if let Some(custom) = instance
        .java_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        PathBuf::from(custom)
    } else if let Some(default_java) = settings
        .default_java_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        PathBuf::from(default_java)
    } else if let Some(found) = java::find_best_java_for_major(&db, required_java)? {
        PathBuf::from(found.path)
    } else {
        emit_log(
            &app,
            &instance_id,
            "launcher",
            format!(
                "[Supex] Scanning system for Java {}...",
                required_java
            ),
        );
        let db_scan = db.clone();
        let paths_scan = paths.clone();
        let _ = tokio::task::spawn_blocking(move || {
            java::detect_and_sync_java_runtimes(&db_scan, &paths_scan)
        })
        .await;

        if let Some(found) = java::find_best_java_for_major(&db, required_java)? {
            PathBuf::from(found.path)
        } else {
            emit_status(
                &app,
                &instance_id,
                "downloading",
                None,
                Some(format!("Installing Java {}...", required_java)),
            );
            emit_log(
                &app,
                &instance_id,
                "launcher",
                format!(
                    "[Supex] Java {} not found locally. Downloading Java {} (Adoptium / Azul Zulu / Mojang)...",
                    required_java, required_java
                ),
            );
            let installed = java::install_adoptium_java(
                &downloader,
                &db,
                &paths,
                required_java,
                Some(progress_cb.clone()),
            )
            .await?;
            PathBuf::from(installed.path)
        }
    };

    if !java_path.is_file() {
        return Err(AppError::Java(format!(
            "Configured Java executable does not exist: {}",
            java_path.display()
        )));
    }

    emit_log(
        &app,
        &instance_id,
        "launcher",
        format!("[Supex] Using Java: {}", java_path.display()),
    );

    // 2. Ensure Vanilla client JAR exists before running Forge/NeoForge processors
    let client_jar_path = paths
        .versions_dir()
        .join(&instance.mc_version)
        .join(format!("{}.jar", instance.mc_version));
    if let Some(client_dl) = base_vanilla
        .downloads
        .as_ref()
        .and_then(|d| d.client.as_ref())
    {
        if instance.loader_type == "forge" || instance.loader_type == "neoforge" {
            downloader
                .download_single(
                    &format!("client-jar-{}", instance_id),
                    &format!("Minecraft {} — Клиент", instance.mc_version),
                    "client",
                    DownloadItem {
                        url: client_dl.url.clone(),
                        dest: client_jar_path.clone(),
                        sha1: client_dl.sha1.clone(),
                        sha256: None,
                        size: client_dl.size,
                    },
                    Some(progress_cb.clone()),
                )
                .await?;
        }
    }

    // 3. Resolve effective VersionJson (Vanilla or merged Fabric/Quilt/Forge/NeoForge/LiteLoader)
    let version_json: VersionJson = versions::modloaders::resolve_effective_version(
        &downloader,
        &paths,
        &instance.mc_version,
        &instance.loader_type,
        instance.loader_version.as_deref(),
        Some(&java_path),
        Some(progress_cb.clone()),
    )
    .await?;

    // 3. Build RuleContext & resolve libraries + client JAR
    let mut features = HashMap::new();
    let has_custom_res = instance.window_width.or(settings.default_window_width).is_some()
        && instance.window_height.or(settings.default_window_height).is_some();
    features.insert("has_custom_resolution".to_string(), has_custom_res);
    features.insert("is_demo_user".to_string(), false);
    let rule_ctx = RuleContext::current(features);

    let resolved_libs = versions::resolve_libraries(&version_json, &paths, &rule_ctx);

    let mut download_queue: Vec<DownloadItem> = resolved_libs.downloads;

    // Client JAR (uses base Vanilla MC version path)
    if let Some(client_dl) = version_json
        .downloads
        .as_ref()
        .and_then(|d| d.client.as_ref())
    {
        download_queue.push(DownloadItem {
            url: client_dl.url.clone(),
            dest: client_jar_path.clone(),
            sha1: client_dl.sha1.clone(),
            sha256: None,
            size: client_dl.size,
        });
    }

    // 4. Download client + libraries
    emit_status(&app, &instance_id, "downloading", None, Some("Downloading game files...".into()));
    downloader
        .download_batch(
            &format!("libs-{}", instance_id),
            &format!("Minecraft {} — Библиотеки", instance.mc_version),
            "libraries",
            download_queue,
            settings.max_concurrent_downloads,
            Some(progress_cb.clone()),
        )
        .await?;

    // 5. Download asset index & asset objects
    let mut game_assets_dir = paths.assets_dir().join("virtual").join("legacy");
    let asset_index_id = version_json
        .asset_index
        .as_ref()
        .map(|a| a.id.clone())
        .or_else(|| version_json.assets.clone())
        .unwrap_or_else(|| "legacy".to_string());

    if let Some(asset_info) = &version_json.asset_index {
        let index_path = paths
            .assets_dir()
            .join("indexes")
            .join(format!("{}.json", asset_info.id));

        downloader
            .download_single(
                &format!("asset-idx-{}", instance_id),
                &format!("Minecraft {} — Индекс ассетов", instance.mc_version),
                "assets-index",
                DownloadItem {
                    url: asset_info.url.clone(),
                    dest: index_path.clone(),
                    sha1: Some(asset_info.sha1.clone()),
                    sha256: None,
                    size: Some(asset_info.size),
                },
                Some(progress_cb.clone()),
            )
            .await?;

        let raw_idx = fs::read(&index_path)?;
        let asset_index: AssetIndexFile = serde_json::from_slice(&raw_idx)?;

        let mut asset_items = Vec::with_capacity(asset_index.objects.len());
        let mut seen_hashes = std::collections::HashSet::new();
        for obj in asset_index.objects.values() {
            if !seen_hashes.insert(obj.hash.clone()) {
                continue;
            }
            let prefix = &obj.hash[0..2.min(obj.hash.len())];
            let url = format!("{}/{}/{}", RESOURCES_BASE_URL, prefix, obj.hash);
            let dest = paths
                .assets_dir()
                .join("objects")
                .join(prefix)
                .join(&obj.hash);
            asset_items.push(DownloadItem {
                url,
                dest,
                sha1: Some(obj.hash.clone()),
                sha256: None,
                size: Some(obj.size),
            });
        }

        downloader
            .download_batch(
                &format!("assets-{}", instance_id),
                &format!("Minecraft {} — Ассеты", instance.mc_version),
                "assets",
                asset_items,
                settings.max_concurrent_downloads,
                Some(progress_cb.clone()),
            )
            .await?;

        if asset_index.r#virtual || asset_index.map_to_resources {
            let inst_dir_path = PathBuf::from(&instance.dir_path);
            game_assets_dir = prepare_legacy_assets(&asset_index, &paths, &inst_dir_path)?;
        }
    }

    // 6. Extract natives safely into a per-launch directory so multi-account launches never clash
    let inst_dir = PathBuf::from(&instance.dir_path);
    instances::ensure_instance_layout(&inst_dir)?;
    let launch_nonce = &uuid::Uuid::new_v4().simple().to_string()[..8];
    let safe_ver_id = version_json.id.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let natives_dir = inst_dir.join(format!("natives-{}-{}", safe_ver_id, launch_nonce));
    extract_natives_safe(&resolved_libs.natives, &natives_dir)?;

    // 7. Build classpath (libraries + client jar)
    let vanilla_client_jar_name = client_jar_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut classpath_entries = resolved_libs.classpath;
    classpath_entries.push(client_jar_path);
    let classpath_str = build_classpath_string(&classpath_entries);

    // 8. Resolve live launch credentials (auto-refreshes Microsoft / prepares Authlib-Injector)
    let launch_auth = auth::resolve_launch_credentials(
        &db,
        &downloader,
        &paths,
        &account,
        Some(progress_cb.clone()),
    )
    .await?;

    // 9. Assemble JVM + Game arguments with placeholders
    let (mem_min_opt, mem_max_opt): (Option<u32>, Option<u32>) = if instance.use_global_memory {
        match settings.memory_mode.as_str() {
            "unassigned" => (None, None),
            "auto" => {
                let sys = crate::config::collect_system_info(&paths.root);
                let auto_max = (((sys.available_memory_mb / 2).clamp(2048, 8192) / 512) * 512) as u32;
                (Some(512), Some(auto_max.max(1024)))
            }
            _ => {
                let mn = settings.default_min_memory_mb.max(128);
                let mx = settings.default_max_memory_mb.max(mn);
                (Some(mn), Some(mx))
            }
        }
    } else {
        let mn = instance
            .min_memory_mb
            .unwrap_or(settings.default_min_memory_mb)
            .max(128);
        let mx = instance
            .max_memory_mb
            .unwrap_or(settings.default_max_memory_mb)
            .max(mn);
        (Some(mn), Some(mx))
    };

    let effective_width = instance.window_width.or(settings.default_window_width);
    let effective_height = instance.window_height.or(settings.default_window_height);
    let effective_fullscreen = instance.fullscreen || settings.default_fullscreen;

    let mut vars: HashMap<&str, String> = HashMap::new();
    vars.insert("auth_player_name", launch_auth.username.clone());
    vars.insert("version_name", version_json.id.clone());
    vars.insert("game_directory", inst_dir.to_string_lossy().to_string());
    vars.insert("assets_root", paths.assets_dir().to_string_lossy().to_string());
    vars.insert("game_assets", game_assets_dir.to_string_lossy().to_string());
    vars.insert("assets_index_name", asset_index_id);
    vars.insert("auth_uuid", launch_auth.uuid_nodash.clone());
    vars.insert("auth_access_token", launch_auth.access_token.clone());
    vars.insert("clientid", "0".to_string());
    vars.insert("auth_xuid", launch_auth.xuid.clone());
    vars.insert("user_type", launch_auth.user_type.clone());
    vars.insert("user_properties", "{}".to_string());
    vars.insert(
        "version_type",
        version_json
            .version_type
            .clone()
            .unwrap_or_else(|| "release".to_string()),
    );
    vars.insert("natives_directory", natives_dir.to_string_lossy().to_string());
    vars.insert("launcher_name", "Supex".to_string());
    vars.insert("launcher_version", env!("CARGO_PKG_VERSION").to_string());
    vars.insert("classpath", classpath_str.clone());
    vars.insert(
        "classpath_separator",
        if cfg!(windows) { ";" } else { ":" }.to_string(),
    );
    vars.insert(
        "library_directory",
        paths.libraries_dir().to_string_lossy().to_string(),
    );
    if let Some(w) = effective_width {
        vars.insert("resolution_width", w.to_string());
    }
    if let Some(h) = effective_height {
        vars.insert("resolution_height", h.to_string());
    }

    let mut final_args: Vec<String> = Vec::new();
    // Memory, Log4Shell protection, JVM preset & Authlib-Injector (if Yggdrasil)
    if let Some(mn) = mem_min_opt {
        final_args.push(format!("-Xms{}M", mn));
    }
    if let Some(mx) = mem_max_opt {
        final_args.push(format!("-Xmx{}M", mx));
    }
    final_args.push("-Dlog4j2.formatMsgNoLookups=true".to_string());

    let preset_name = instance
        .jvm_preset
        .as_deref()
        .unwrap_or(settings.default_jvm_preset.as_str());
    let effective_preset = if preset_name == "zgc" && required_java < 21 {
        emit_log(
            &app,
            &instance_id,
            "launcher",
            format!(
                "[Supex] Generational ZGC requires Java 21+, falling back to Aikar G1GC for Java {}",
                required_java
            ),
        );
        "aikar"
    } else {
        preset_name
    };
    final_args.extend(crate::config::jvm_preset_flags(effective_preset));
    final_args.extend(launch_auth.extra_jvm_args);

    // Custom JVM args (global + instance)
    if instance.use_global_jvm_args {
        for a in &settings.default_jvm_args {
            if !a.trim().is_empty() {
                final_args.push(a.trim().to_string());
            }
        }
    }
    for a in &instance.jvm_args {
        if !a.trim().is_empty() {
            final_args.push(a.trim().to_string());
        }
    }

    if let Some(arguments) = &version_json.arguments {
        let jvm_args = versions::collect_arguments(&arguments.jvm, &rule_ctx);
        for a in jvm_args {
            let substituted = substitute_placeholders(&a, &vars);
            final_args.push(with_vanilla_client_in_ignore_list(
                &substituted,
                &vanilla_client_jar_name,
            ));
        }
        final_args.push(version_json.main_class.clone());

        let game_args = versions::collect_arguments(&arguments.game, &rule_ctx);
        for a in game_args {
            final_args.push(substitute_placeholders(&a, &vars));
        }
    } else {
        final_args.push(format!(
            "-Djava.library.path={}",
            natives_dir.to_string_lossy()
        ));
        final_args.push("-cp".to_string());
        final_args.push(classpath_str);
        final_args.push(version_json.main_class.clone());

        if let Some(mc_args) = &version_json.minecraft_arguments {
            for token in mc_args.split_whitespace() {
                final_args.push(substitute_placeholders(token, &vars));
            }
        }
        if has_custom_res {
            if let (Some(w), Some(h)) = (effective_width, effective_height) {
                final_args.push("--width".to_string());
                final_args.push(w.to_string());
                final_args.push("--height".to_string());
                final_args.push(h.to_string());
            }
        }
    }

    if effective_fullscreen {
        final_args.push("--fullscreen".to_string());
    }

    // Quick Play (override or per-instance; supports both MC 1.20+ --quickPlayMultiplayer and legacy --server/--port)
    let effective_qp: Option<(&str, String)> = if let Some(srv) =
        quick_play_server_override.filter(|s| !s.trim().is_empty())
    {
        Some(("multiplayer", srv.trim().to_string()))
    } else if let (Some(qp_type), Some(qp_target)) =
        (&instance.quick_play_type, &instance.quick_play_target)
    {
        if !qp_target.trim().is_empty() {
            Some((qp_type.as_str(), qp_target.trim().to_string()))
        } else {
            None
        }
    } else {
        None
    };

    if let Some((qp_type, qp_target)) = effective_qp {
        let supports_quick_play = supports_modern_quick_play(&instance.mc_version);
        match qp_type {
            "singleplayer" if supports_quick_play => {
                final_args.push("--quickPlaySingleplayer".to_string());
                final_args.push(qp_target);
            }
            "multiplayer" => {
                if supports_quick_play {
                    final_args.push("--quickPlayMultiplayer".to_string());
                    final_args.push(qp_target);
                } else {
                    let (h, p) = match qp_target.rsplit_once(':') {
                        Some((host, port)) => (host, port),
                        None => (qp_target.as_str(), "25565"),
                    };
                    final_args.push("--server".to_string());
                    final_args.push(h.to_string());
                    final_args.push("--port".to_string());
                    final_args.push(p.to_string());
                }
            }
            _ => {}
        }
    }

    for ga in &instance.game_args {
        if !ga.trim().is_empty() {
            final_args.push(ga.trim().to_string());
        }
    }

    // Optional Pre-launch hook
    if let Some(pre_cmd) = instance
        .pre_launch_command
        .as_deref()
        .or(settings.default_pre_launch_command.as_deref())
        .filter(|s| !s.trim().is_empty())
    {
        emit_log(
            &app,
            &instance_id,
            "launcher",
            format!("[Supex] Running pre-launch command: {}", pre_cmd),
        );
        let _ = run_hook_command(pre_cmd, &inst_dir).await;
    }

    // 10. Spawn Minecraft process (supporting optional wrapper_command)
    emit_status_for_account(&app, &instance_id, active_acc_id.clone(), "launching", None, None);
    emit_log(
        &app,
        &instance_id,
        "launcher",
        format!(
            "[Supex] Launching {} (mainClass: {})",
            instance.mc_version, version_json.main_class
        ),
    );

    let wrapper_cmd = instance
        .wrapper_command
        .as_deref()
        .or(settings.default_wrapper_command.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut cmd = if let Some(wrapper) = wrapper_cmd {
        let mut parts = wrapper.split_whitespace();
        if let Some(prog) = parts.next() {
            let mut c = Command::new(prog);
            c.args(parts);
            c.arg(&java_path);
            c
        } else {
            Command::new(&java_path)
        }
    } else {
        Command::new(&java_path)
    };
    cmd.current_dir(&inst_dir)
        .args(&final_args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    for (k, v) in &settings.default_env_vars {
        cmd.env(k, v);
    }
    for (k, v) in &instance.env_vars {
        cmd.env(k, v);
    }

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Launch(format!("Failed to start Java process: {}", e)))?;

    let pid = child.id();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();

    registry.insert_for_account(instance_id.clone(), active_acc_id.clone(), pid, kill_tx);
    let history_id = instances::record_launch_start(&db, &instance_id, Some(&account.id))?;
    let started = Instant::now();

    emit_status_for_account(&app, &instance_id, active_acc_id.clone(), "running", None, None);
    let rpc_enabled = settings.discord_rpc_enabled;
    if rpc_enabled {
        crate::discord::set_playing_activity(
            &instance.name,
            &instance.mc_version,
            &instance.loader_type,
        );
    }

    // Stream stdout
    if let Some(out) = stdout {
        let app_clone = app.clone();
        let inst_id = instance_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(out).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                emit_log(&app_clone, &inst_id, "stdout", line);
            }
        });
    }

    // Stream stderr
    if let Some(err) = stderr {
        let app_clone = app.clone();
        let inst_id = instance_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(err).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                emit_log(&app_clone, &inst_id, "stderr", line);
            }
        });
    }

    // Monitor process exit or kill signal
    let registry_clone = registry.clone();
    let db_clone = db.clone();
    let app_clone = app.clone();
    let inst_id = instance_id.clone();
    let post_exit_cmd = instance
        .post_exit_command
        .clone()
        .or_else(|| settings.default_post_exit_command.clone())
        .filter(|s| !s.trim().is_empty());
    let inst_dir_for_exit = inst_dir.clone();
    let natives_dir_for_exit = natives_dir.clone();
    tokio::spawn(async move {
        let exit_code = tokio::select! {
            status_res = child.wait() => {
                match status_res {
                    Ok(status) => status.code(),
                    Err(_) => Some(-1),
                }
            }
            _ = &mut kill_rx => {
                emit_log(&app_clone, &inst_id, "launcher", "[Supex] Force-killing Minecraft process...");
                let _ = child.kill().await;
                let _ = child.wait().await;
                Some(-9)
            }
        };

        registry_clone.remove_for_account(&inst_id, active_acc_id.as_deref());
        let _ = fs::remove_dir_all(&natives_dir_for_exit);
        if rpc_enabled && !registry_clone.is_running(&inst_id) {
            crate::discord::clear_activity();
        }
        let elapsed = started.elapsed().as_secs() as i64;
        let _ = instances::record_launch_end(&db_clone, &history_id, &inst_id, elapsed, exit_code);

        if let Some(post_cmd) = post_exit_cmd {
            emit_log(
                &app_clone,
                &inst_id,
                "launcher",
                format!("[Supex] Running post-exit command: {}", post_cmd),
            );
            let _ = run_hook_command(&post_cmd, &inst_dir_for_exit).await;
        }

        let status_label = match exit_code {
            Some(0) => "exited",
            _ => "crashed",
        };
        emit_status_for_account(
            &app_clone,
            &inst_id,
            active_acc_id.clone(),
            status_label,
            exit_code,
            None,
        );
        emit_log(
            &app_clone,
            &inst_id,
            "launcher",
            format!(
                "[Supex] Process exited with code {} ({}s played)",
                exit_code.map(|c| c.to_string()).unwrap_or_else(|| "unknown".into()),
                elapsed
            ),
        );
    });

    Ok(())
}

async fn run_hook_command(raw_cmd: &str, cwd: &Path) -> AppResult<()> {
    #[cfg(windows)]
    {
        let mut c = Command::new("cmd");
        c.args(["/C", raw_cmd]).current_dir(cwd).creation_flags(0x0800_0000);
        let _ = c.status().await;
    }
    #[cfg(not(windows))]
    {
        let mut c = Command::new("sh");
        c.args(["-c", raw_cmd]).current_dir(cwd);
        let _ = c.status().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn substitutes_placeholders_and_detects_levels() {
        let mut vars = HashMap::new();
        vars.insert("auth_player_name", "Steve".to_string());
        vars.insert("version_name", "1.21.4".to_string());
        assert_eq!(
            substitute_placeholders("--username=${auth_player_name}", &vars),
            "--username=Steve"
        );

        assert_eq!(detect_log_level("[12:00:00] [main/INFO]: Starting", "stdout"), "INFO");
        assert_eq!(detect_log_level("[12:00:00] [main/WARN]: Low memory", "stdout"), "WARN");
        assert_eq!(detect_log_level("[12:00:00] [main/ERROR]: Crash!", "stdout"), "ERROR");
        assert_eq!(detect_log_level("java.lang.OutOfMemoryError: Java heap", "stderr"), "FATAL");
    }

    #[test]
    fn adds_vanilla_client_to_forge_and_neoforge_ignore_list() {
        let neoforge = "-DignoreList=client-extra,neoforge-21.1.268.jar";
        assert_eq!(
            with_vanilla_client_in_ignore_list(neoforge, "1.21.1.jar"),
            "-DignoreList=client-extra,neoforge-21.1.268.jar,1.21.1.jar"
        );
        let forge = "-DignoreList=client-extra,1.20.1-forge-47.4.0.jar";
        assert_eq!(
            with_vanilla_client_in_ignore_list(forge, "1.20.1.jar"),
            "-DignoreList=client-extra,1.20.1-forge-47.4.0.jar,1.20.1.jar"
        );
    }

    #[test]
    fn ignore_list_fix_is_idempotent_and_does_not_touch_other_args() {
        let already = "-DignoreList=client-extra,1.21.1.jar,neoforge-21.1.268.jar";
        assert_eq!(
            with_vanilla_client_in_ignore_list(already, "1.21.1.jar"),
            already
        );
        let empty = "-DignoreList=";
        assert_eq!(
            with_vanilla_client_in_ignore_list(empty, "1.19.2.jar"),
            "-DignoreList=1.19.2.jar"
        );
        assert_eq!(
            with_vanilla_client_in_ignore_list("--version neoforge-21.1.268", "1.21.1.jar"),
            "--version neoforge-21.1.268"
        );
        assert_eq!(
            with_vanilla_client_in_ignore_list("-DignoreList=client-extra", ""),
            "-DignoreList=client-extra"
        );
    }
}
