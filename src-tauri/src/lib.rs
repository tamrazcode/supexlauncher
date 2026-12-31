pub mod auth;
pub mod commands;
pub mod config;
pub mod db;
pub mod diagnostics;
pub mod discord;
pub mod downloader;
pub mod error;
pub mod i18n;
pub mod import;
pub mod instances;
pub mod java;
pub mod launcher;
pub mod marketplace;
pub mod p2p;
pub mod servers;
pub mod storage;
pub mod updater;
pub mod versions;
pub mod worlds;

use config::LauncherPaths;
use db::Database;
use downloader::{Downloader, TaskManager};
use launcher::ProcessRegistry;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};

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
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // A second launch focuses the window of the already running app
            // (including when it is hidden to the tray) and exits immediately.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(state)
        .setup(|app| {
            let handle = app.handle();
            // Force the branded S icon at runtime too: Windows can keep the old
            // taskbar icon cached when the exe was replaced by an update.
            let brand_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png")).ok();
            if let Some(icon) = &brand_icon {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_icon(icon.clone());
                }
            }
            let app_state = app.state::<AppState>();
            let locale = app_state
                .db
                .load_app_settings(&app_state.paths.root)
                .map(|s| s.locale)
                .unwrap_or_else(|_| "en".to_string());
            let tr = |key: &str| i18n::tray(&locale, key);
            let show_item = MenuItem::with_id(handle, "tray_show", tr("tray_show"), true, None::<&str>)?;
            let hide_item = MenuItem::with_id(handle, "tray_hide", tr("tray_hide"), true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(handle)?;

            // Dynamic Instances submenu
            let inst_list = instances::list_instances(&app_state.db, &app_state.paths).unwrap_or_default();
            let mut inst_items: Vec<MenuItem<tauri::Wry>> = Vec::new();
            for inst in inst_list.iter().take(12) {
                let label = format!("{} ({})", inst.name, inst.mc_version);
                if let Ok(mi) = MenuItem::with_id(
                    handle,
                    format!("tray_inst:{}", inst.id),
                    label,
                    true,
                    None::<&str>,
                ) {
                    inst_items.push(mi);
                }
            }
            let inst_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = inst_items
                .iter()
                .map(|m| m as &dyn tauri::menu::IsMenuItem<tauri::Wry>)
                .collect();
            let instances_submenu = if inst_refs.is_empty() {
                let empty_item = MenuItem::with_id(handle, "tray_no_inst", tr("tray_no_inst"), false, None::<&str>)?;
                Submenu::with_items(handle, tr("tray_instances"), true, &[&empty_item])?
            } else {
                Submenu::with_items(handle, tr("tray_instances"), true, &inst_refs)?
            };

            let marketplace_item = MenuItem::with_id(handle, "tray_marketplace", tr("tray_marketplace"), true, None::<&str>)?;
            let lan_item = MenuItem::with_id(handle, "tray_lan", tr("tray_lan"), true, None::<&str>)?;
            let settings_item = MenuItem::with_id(handle, "tray_settings", tr("tray_settings"), true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(handle)?;
            let updates_item = MenuItem::with_id(handle, "tray_updates", tr("tray_updates"), true, None::<&str>)?;
            let data_dir_item = MenuItem::with_id(handle, "tray_data_dir", tr("tray_data_dir"), true, None::<&str>)?;
            let sep3 = PredefinedMenuItem::separator(handle)?;
            let restart_item = MenuItem::with_id(handle, "tray_restart", tr("tray_restart"), true, None::<&str>)?;
            let quit_item = MenuItem::with_id(handle, "tray_quit", tr("tray_quit"), true, None::<&str>)?;

            let tray_menu = Menu::with_items(
                handle,
                &[
                    &show_item,
                    &hide_item,
                    &sep1,
                    &instances_submenu,
                    &marketplace_item,
                    &lan_item,
                    &settings_item,
                    &sep2,
                    &updates_item,
                    &data_dir_item,
                    &sep3,
                    &restart_item,
                    &quit_item,
                ],
            )?;

            let show_main_window = |app_handle: &tauri::AppHandle| {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            };

            let mut tray_builder = TrayIconBuilder::with_id("supex-tray")
                .menu(&tray_menu)
                .tooltip("Supex Launcher")
                .show_menu_on_left_click(false)
                .on_tray_icon_event(move |tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .on_menu_event(move |app_handle, event| {
                    let id = event.id().as_ref();
                    if id == "tray_show" {
                        show_main_window(app_handle);
                    } else if id == "tray_hide" {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.hide();
                        }
                    } else if let Some(inst_id) = id.strip_prefix("tray_inst:") {
                        show_main_window(app_handle);
                        let _ = app_handle.emit(
                            "tray://navigate",
                            serde_json::json!({ "page": "instance-detail", "instanceId": inst_id }),
                        );
                    } else if id == "tray_marketplace" {
                        show_main_window(app_handle);
                        let _ = app_handle.emit(
                            "tray://navigate",
                            serde_json::json!({ "page": "marketplace" }),
                        );
                    } else if id == "tray_lan" {
                        show_main_window(app_handle);
                        let _ = app_handle.emit(
                            "tray://navigate",
                            serde_json::json!({ "page": "lan" }),
                        );
                    } else if id == "tray_settings" {
                        show_main_window(app_handle);
                        let _ = app_handle.emit(
                            "tray://navigate",
                            serde_json::json!({ "page": "settings" }),
                        );
                    } else if id == "tray_updates" {
                        show_main_window(app_handle);
                        let _ = app_handle.emit("tray://check-updates", ());
                    } else if id == "tray_data_dir" {
                        let st = app_handle.state::<AppState>();
                        let _ = commands::open_path_in_explorer(
                            st.paths.root.to_string_lossy().to_string(),
                        );
                    } else if id == "tray_restart" {
                        app_handle.restart();
                    } else if id == "tray_quit" {
                        app_handle.exit(0);
                    }
                });

            if let Some(icon) = brand_icon
                .clone()
                .or_else(|| app.default_window_icon().cloned())
            {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            // Proactive Microsoft token keeper: validate/refresh at startup and
            // every 15 minutes (refresh happens ~20 minutes before expiry).
            {
                let auth_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    loop {
                        let (db, client) = {
                            let st = auth_handle.state::<AppState>();
                            (st.db.clone(), st.downloader.client().clone())
                        };
                        let statuses =
                            auth::refresh_all_microsoft_accounts(&db, &client, false).await;
                        if !statuses.is_empty() {
                            let _ = auth_handle.emit("auth://token-status", &statuses);
                        }
                        tokio::time::sleep(std::time::Duration::from_secs(15 * 60)).await;
                    }
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // Minimize to system tray instead of terminating, like XMCL/Steam/Discord
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_system_locale,
            commands::get_app_settings,
            commands::update_app_settings,
            commands::get_system_info,
            commands::get_storage_breakdown,
            commands::set_app_accent_icon,
            commands::save_background_image,
            commands::load_local_image_data_url,
            commands::open_path_in_explorer,
            commands::open_external_url,
            commands::list_accounts,
            commands::get_auth_statuses,
            commands::refresh_microsoft_tokens,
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
            commands::list_saved_skins,
            commands::save_skin_to_library,
            commands::delete_saved_skin,
            commands::apply_saved_skin,
            commands::list_all_screenshots,
            commands::copy_text_to_clipboard,
            commands::copy_image_to_clipboard,
            commands::upload_screenshot_to_catbox,
            commands::delete_screenshot_file,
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
            commands::scan_external_launchers,
            commands::import_external_instance,
            commands::import_curseforge_zip,
            commands::create_mod_snapshot,
            commands::list_mod_snapshots,
            commands::restore_mod_snapshot,
            commands::set_mods_enabled_batch,
            commands::get_instance_process_stats,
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
            commands::list_world_resources,
            commands::import_instance_resource,
            commands::toggle_resource_enabled,
            commands::delete_instance_resource,
            commands::run_storage_gc,
            commands::marketplace_search,
            commands::lookup_modrinth_by_hashes,
            commands::marketplace_get_projects_batch,
            commands::marketplace_get_versions,
            commands::marketplace_get_project_details,
            commands::marketplace_install_modpack,
            commands::check_modpack_update,
            commands::apply_modpack_update,
            commands::marketplace_install_project,
            commands::check_instance_mod_updates,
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
            commands::send_server_command,
            commands::read_server_properties,
            commands::write_server_properties,
            commands::broadcast_lan_world,
            commands::start_p2p_tunnel,
            commands::stop_p2p_tunnel,
            commands::get_p2p_tunnel_status,
            commands::join_p2p_room,
            commands::leave_p2p_room,
            commands::get_joined_p2p_room,
            commands::export_instance_share_code,
            commands::import_instance_share_code,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Supex");
}
