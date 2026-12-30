pub mod auth;
pub mod commands;
pub mod config;
pub mod db;
pub mod downloader;
pub mod error;
pub mod instances;
pub mod java;
pub mod launcher;
pub mod updater;
pub mod versions;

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
            commands::open_path_in_explorer,
            commands::list_accounts,
            commands::create_offline_account,
            commands::set_active_account,
            commands::delete_account,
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
            commands::launch_instance,
            commands::kill_instance,
            commands::get_running_instances,
            commands::cancel_task,
            commands::check_for_updates,
            commands::install_update,
            commands::get_onboarding_completed,
            commands::set_onboarding_completed,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Supex");
}
