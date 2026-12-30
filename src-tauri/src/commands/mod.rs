use std::path::Path;
use std::process::Command;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::auth::{self, Account, CreateOfflineAccountRequest};
use crate::config::{collect_system_info, AppSettings, SystemInfo};
use crate::downloader::{ProgressCallback, TaskProgressEvent};
use crate::error::{AppError, AppResult};
use crate::instances::{self, CreateInstanceRequest, Instance, UpdateInstanceRequest};
use crate::java::{self, JavaRuntime};
use crate::launcher;
use crate::updater::{self, UpdateInfo};
use crate::versions::{self, VersionManifestV2};
use crate::AppState;

// ─── System & Settings ────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_app_settings(state: State<'_, AppState>) -> AppResult<AppSettings> {
    state.db.load_app_settings(&state.paths.root)
}

#[tauri::command]
pub fn update_app_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    state.db.save_app_settings(&settings)?;
    Ok(settings)
}

#[tauri::command]
pub fn get_system_info(state: State<'_, AppState>) -> AppResult<SystemInfo> {
    Ok(collect_system_info(&state.paths.root))
}

#[tauri::command]
pub fn open_path_in_explorer(path: String) -> AppResult<()> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(AppError::NotFound(format!("Path does not exist: {}", path)));
    }
    #[cfg(windows)]
    {
        Command::new("explorer").arg(&path).spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&path).spawn()?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open").arg(&path).spawn()?;
    }
    Ok(())
}

// ─── Accounts ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_accounts(state: State<'_, AppState>) -> AppResult<Vec<Account>> {
    auth::list_accounts(&state.db)
}

#[tauri::command]
pub fn create_offline_account(
    state: State<'_, AppState>,
    request: CreateOfflineAccountRequest,
) -> AppResult<Account> {
    auth::create_offline_account(&state.db, request)
}

#[tauri::command]
pub fn set_active_account(state: State<'_, AppState>, id: String) -> AppResult<Account> {
    auth::set_active_account(&state.db, &id)
}

#[tauri::command]
pub fn delete_account(state: State<'_, AppState>, id: String) -> AppResult<()> {
    auth::delete_account(&state.db, &id)
}

// ─── Versions ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn fetch_mc_versions(
    state: State<'_, AppState>,
    force_refresh: Option<bool>,
) -> AppResult<VersionManifestV2> {
    versions::fetch_version_manifest(
        state.downloader.client(),
        &state.paths,
        force_refresh.unwrap_or(false),
    )
    .await
}

// ─── Java ─────────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_java_runtimes(state: State<'_, AppState>) -> AppResult<Vec<JavaRuntime>> {
    java::list_java_runtimes(&state.db)
}

#[tauri::command]
pub async fn detect_java_runtimes(state: State<'_, AppState>) -> AppResult<Vec<JavaRuntime>> {
    let db = state.db.clone();
    let paths = state.paths.clone();
    tokio::task::spawn_blocking(move || java::detect_and_sync_java_runtimes(&db, &paths))
        .await
        .map_err(|e| AppError::Other(format!("Java detection task failed: {}", e)))?
}

#[tauri::command]
pub async fn install_adoptium_java(
    app: AppHandle,
    state: State<'_, AppState>,
    major_version: u32,
) -> AppResult<JavaRuntime> {
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    java::install_adoptium_java(
        &state.downloader,
        &state.db,
        &state.paths,
        major_version,
        Some(cb),
    )
    .await
}

#[tauri::command]
pub fn get_recommended_java(mc_version: String) -> u32 {
    versions::recommended_java_major_from_id(&mc_version)
}

// ─── Instances ────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_instances(state: State<'_, AppState>) -> AppResult<Vec<Instance>> {
    instances::list_instances(&state.db, &state.paths)
}

#[tauri::command]
pub fn get_instance(state: State<'_, AppState>, id: String) -> AppResult<Option<Instance>> {
    instances::get_instance(&state.db, &state.paths, &id)
}

#[tauri::command]
pub fn create_instance(
    state: State<'_, AppState>,
    request: CreateInstanceRequest,
) -> AppResult<Instance> {
    instances::create_instance(&state.db, &state.paths, request)
}

#[tauri::command]
pub fn update_instance(
    state: State<'_, AppState>,
    request: UpdateInstanceRequest,
) -> AppResult<Instance> {
    instances::update_instance(&state.db, &state.paths, request)
}

#[tauri::command]
pub fn delete_instance(state: State<'_, AppState>, id: String) -> AppResult<()> {
    if state.processes.is_running(&id) {
        return Err(AppError::Launch(
            "Stop the instance before deleting it".into(),
        ));
    }
    instances::delete_instance(&state.db, &state.paths, &id)
}

// ─── Launch & Tasks ───────────────────────────────────────────────────────────

#[tauri::command]
pub async fn launch_instance(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    account_id: Option<String>,
) -> AppResult<()> {
    let db = state.db.clone();
    let paths = state.paths.clone();
    let downloader = state.downloader.clone();
    let processes = state.processes.clone();
    let app_for_err = app.clone();
    let id_for_err = instance_id.clone();

    if let Err(err) = launcher::launch_instance(
        app,
        db,
        paths,
        downloader,
        processes,
        instance_id,
        account_id,
    )
    .await
    {
        launcher::emit_log(
            &app_for_err,
            &id_for_err,
            "stderr",
            format!("[Supex] Launch failed: {}", err),
        );
        launcher::emit_status(
            &app_for_err,
            &id_for_err,
            "crashed",
            None,
            Some(err.to_string()),
        );
        return Err(err);
    }
    Ok(())
}

#[tauri::command]
pub fn kill_instance(state: State<'_, AppState>, instance_id: String) -> AppResult<()> {
    state.processes.kill(&instance_id)
}

#[tauri::command]
pub fn get_running_instances(state: State<'_, AppState>) -> Vec<String> {
    state.processes.list_running()
}

#[tauri::command]
pub fn cancel_task(state: State<'_, AppState>, task_id: String) -> bool {
    state.downloader.tasks().cancel(&task_id)
}

// ─── Auto-Updater & Onboarding ────────────────────────────────────────────────

#[tauri::command]
pub async fn check_for_updates(state: State<'_, AppState>) -> AppResult<UpdateInfo> {
    updater::check_for_updates(state.downloader.client()).await
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    info: UpdateInfo,
) -> AppResult<String> {
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    let path =
        updater::download_and_install_update(&state.downloader, &state.paths, info, Some(cb))
            .await?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn get_onboarding_completed(state: State<'_, AppState>) -> AppResult<bool> {
    Ok(state.db.get_setting("onboarding_completed")?.as_deref() == Some("true"))
}

#[tauri::command]
pub fn set_onboarding_completed(state: State<'_, AppState>, completed: bool) -> AppResult<()> {
    state
        .db
        .set_setting("onboarding_completed", if completed { "true" } else { "false" })
}
