pub mod auth;
pub mod commands;
pub mod config;
pub mod db;
pub mod diagnostics;
pub mod downloader;
pub mod error;
pub mod instances;
pub mod java;
pub mod launcher;
pub mod marketplace;
pub mod p2p;
pub mod storage;
pub mod updater;
pub mod versions;
pub mod worlds;

use config::LauncherPaths;
use db::Database;
use downloader::{Downloader, TaskManager};
use launcher::ProcessRegistry;

pub struct AppState {
    pub paths: LauncherPaths,
    pub db: Database,
    pub downloader: Downloader,
    pub processes: ProcessRegistry,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "supex_lib=info,warn".into()),
        )
        .init();

    let paths = LauncherPaths::resolve_default().expect("Failed to initialize Supex data root");
    let db = Database::open(&paths.db_path()).expect("Failed to open Supex SQLite database");
    let tasks = TaskManager::new();
    let downloader = Downloader::new(tasks).expect("Failed to create HTTP downloader");
    let processes = ProcessRegistry::new();

    // Perform initial non-blocking Java detection in background
    let db_bg = db.clone();
    let paths_bg = paths.clone();
    std::thread::spawn(move || {
        let _ = java::detect_and_sync_java_runtimes(&db_bg, &paths_bg);
    });

    let state = AppState {
        paths,
        db,
        downloader,
        processes,
    };

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::get_app_settings,
            commands::update_app_settings,
            commands::get_system_info,
            commands::get_storage_breakdown,
            commands::save_background_image,
            commands::load_local_image_data_url,
            commands::open_path_in_explorer,
            commands::open_external_url,
            commands::list_accounts,
            commands::create_offline_account,
            commands::set_active_account,
            commands::delete_account,
            commands::ms_start_device_code,
            commands::ms_poll_device_code,
            commands::yggdrasil_login,
            commands::yggdrasil_save_profile,
            commands::get_microsoft_profile_details,
            commands::upload_microsoft_skin,
            commands::set_microsoft_cape,
            commands::set_offline_skin,
            commands::fetch_mc_versions,
            commands::list_java_runtimes,
            commands::detect_java_runtimes,
            commands::install_adoptium_java,
            commands::get_recommended_java,
            commands::list_instances,
            commands::get_instance,
            commands::create_instance,
            commands::update_instance,
            commands::delete_instance,
            commands::set_instance_icon,
            commands::clone_instance,
            commands::launch_instance,
            commands::kill_instance,
            commands::get_running_instances,
            commands::cancel_task,
            commands::check_for_updates,
            commands::install_update,
            commands::get_onboarding_completed,
            commands::set_onboarding_completed,
            commands::fetch_loader_versions,
            commands::list_instance_resources,
            commands::import_instance_resource,
            commands::toggle_resource_enabled,
            commands::delete_instance_resource,
            commands::run_storage_gc,
            commands::marketplace_search,
            commands::marketplace_get_versions,
            commands::marketplace_get_project_details,
            commands::marketplace_install_modpack,
            commands::marketplace_install_project,
            commands::update_instance_mods,
            commands::install_modpack_mrpack,
            commands::export_modpack_mrpack,
            commands::list_instance_worlds,
            commands::backup_instance_world,
            commands::delete_instance_world,
            commands::list_instance_screenshots,
            commands::read_instance_options,
            commands::write_instance_options,
            commands::list_instance_configs,
            commands::read_instance_config,
            commands::write_instance_config,
            commands::ping_mc_server,
            commands::analyze_crash_log,
            commands::upload_log_to_mclogs,
            commands::discover_lan_worlds,
            commands::broadcast_lan_world,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Supex");
}
