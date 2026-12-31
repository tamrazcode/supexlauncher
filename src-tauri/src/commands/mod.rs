use std::collections::BTreeMap;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use tauri::{AppHandle, Emitter, State};

use crate::auth::microsoft::{self, DeviceCodeInfo, McProfile};
use crate::auth::yggdrasil::{self, YggdrasilLoginResult, YggdrasilProfile};
use crate::auth::{self, Account, AuthStatus, CreateOfflineAccountRequest, SavedSkin};
use crate::config::{
    atomic_write, collect_storage_breakdown, collect_system_info, AppSettings, StorageBreakdown,
    SystemInfo,
};
use crate::diagnostics::{self, CrashAnalysis, McLogsUploadResult};
use crate::downloader::{ProgressCallback, TaskProgressEvent};
use crate::error::{AppError, AppResult};
use crate::import::{self, DetectedExternalInstance};
use crate::instances::{self, CreateInstanceRequest, Instance, UpdateInstanceRequest};
use crate::java::{self, JavaRuntime};
use crate::launcher::{self, ProcessStats};
use crate::marketplace::{
    self, MarketplaceProjectDetails, MarketplaceSearchResponse, MarketplaceVersion,
    ModUpdateItem, ModUpdateReport, ModpackUpdateInfo, ModrinthHashProject,
};
use crate::p2p::{self, JoinedRoomInfo, LanWorldAnnouncement, P2pTunnelInfo};
use crate::storage::{self, GcReport, InstalledResource, ModSnapshot, ResourceKind};
use crate::updater::{self, UpdateInfo};
use crate::versions::modloaders::{self, LoaderVersionInfo};
use crate::versions::{self, VersionManifestV2};
use crate::worlds::{self, GlobalScreenshotInfo, ScreenshotInfo, ServerPingResult, WorldInfo};
use crate::AppState;

// ─── System & Settings ────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_system_locale() -> String {
    crate::i18n::detect_system_locale().to_string()
}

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
pub fn get_storage_breakdown(state: State<'_, AppState>) -> AppResult<StorageBreakdown> {
    Ok(collect_storage_breakdown(&state.paths))
}

fn shift_hue_rgb(r: u8, g: u8, b: u8, deg: f32) -> (u8, u8, u8) {
    let rf = r as f32 / 255.0;
    let gf = g as f32 / 255.0;
    let bf = b as f32 / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let d = max - min;
    // Keep dark obsidian background & neutral grays untouched
    if d < 0.08 {
        return (r, g, b);
    }
    let l = (max + min) * 0.5;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let mut h = if (max - rf).abs() < 1e-6 {
        ((gf - bf) / d) + if gf < bf { 6.0 } else { 0.0 }
    } else if (max - gf).abs() < 1e-6 {
        ((bf - rf) / d) + 2.0
    } else {
        ((rf - gf) / d) + 4.0
    };
    h = (h * 60.0 + deg).rem_euclid(360.0) / 360.0;

    let hue2rgb = |p: f32, q: f32, mut t: f32| -> f32 {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            return p + (q - p) * 6.0 * t;
        }
        if t < 0.5 {
            return q;
        }
        if t < 2.0 / 3.0 {
            return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
        }
        p
    };

    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    let nr = (hue2rgb(p, q, h + 1.0 / 3.0) * 255.0).round().clamp(0.0, 255.0) as u8;
    let ng = (hue2rgb(p, q, h) * 255.0).round().clamp(0.0, 255.0) as u8;
    let nb = (hue2rgb(p, q, h - 1.0 / 3.0) * 255.0).round().clamp(0.0, 255.0) as u8;
    (nr, ng, nb)
}

#[tauri::command]
pub fn set_app_accent_icon(app: AppHandle, accent_color: String) -> AppResult<()> {
    use tauri::Manager;
    let deg: f32 = match accent_color.as_str() {
        "blue" => 60.0,
        "violet" => 115.0,
        "amber" => -118.0,
        "rose" => 192.0,
        "cyan" => 30.0,
        _ => 0.0,
    };

    let base = tauri::image::Image::from_bytes(include_bytes!("../../icons/128x128.png"))
        .map_err(|e| AppError::Other(e.to_string()))?;
    let w = base.width();
    let h = base.height();
    let mut rgba = base.rgba().to_vec();

    if deg.abs() > 0.1 {
        for px in rgba.chunks_exact_mut(4) {
            if px[3] > 0 {
                let (nr, ng, nb) = shift_hue_rgb(px[0], px[1], px[2], deg);
                px[0] = nr;
                px[1] = ng;
                px[2] = nb;
            }
        }
    }

    let img = tauri::image::Image::new_owned(rgba, w, h);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_icon(img.clone());
    }
    if let Some(tray) = app.tray_by_id("supex-tray") {
        let _ = tray.set_icon(Some(img));
    }
    Ok(())
}

#[tauri::command]
pub fn save_background_image(
    state: State<'_, AppState>,
    data_url: String,
) -> AppResult<String> {
    let (header, b64) = data_url
        .split_once(',')
        .ok_or_else(|| AppError::Validation("Invalid background image data URL".into()))?;
    let ext = if header.contains("jpeg") || header.contains("jpg") {
        "jpg"
    } else if header.contains("webp") {
        "webp"
    } else {
        "png"
    };
    let bytes = BASE64
        .decode(b64)
        .map_err(|_| AppError::Validation("Invalid base64 image".into()))?;
    let dest = state.paths.theme_dir().join(format!("background.{}", ext));
    atomic_write(&dest, &bytes)?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn load_local_image_data_url(path: String) -> AppResult<Option<String>> {
    let p = Path::new(&path);
    if !p.is_file() {
        return Ok(None);
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase());
    let mime = match ext.as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("ico") => "image/x-icon",
        Some("bmp") => "image/bmp",
        _ => return Err(AppError::Security("Only image files are allowed".into())),
    };
    const MAX_IMAGE_BYTES: u64 = 25 * 1024 * 1024;
    if std::fs::metadata(p)?.len() > MAX_IMAGE_BYTES {
        return Err(AppError::Validation("Image file is too large (max 25 MB)".into()));
    }
    let bytes = std::fs::read(p)?;
    Ok(Some(format!("data:{};base64,{}", mime, BASE64.encode(bytes))))
}

#[tauri::command]
pub fn open_path_in_explorer(path: String) -> AppResult<()> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(AppError::NotFound(format!("Path does not exist: {}", path)));
    }
    #[cfg(windows)]
    {
        if target.is_file() {
            Command::new("explorer").arg(format!("/select,{}", path)).spawn()?;
        } else {
            Command::new("explorer").arg(&path).spawn()?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if target.is_file() {
            Command::new("open").args(["-R", &path]).spawn()?;
        } else {
            Command::new("open").arg(&path).spawn()?;
        }
    }
    #[cfg(target_os = "linux")]
    {
        let open_target = if target.is_file() {
            target.parent().unwrap_or(target)
        } else {
            target
        };
        Command::new("xdg-open").arg(open_target).spawn()?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_external_url(url: String) -> AppResult<()> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| AppError::Security("Invalid external URL".into()))?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err(AppError::Security("Only http/https URLs are allowed".into()));
    }
    let safe_url = parsed.as_str();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // Use rundll32 url.dll,FileProtocolHandler instead of `cmd /C start` to avoid
        // shell metacharacter injection (&, |, ^, %) in query strings and untrusted URLs.
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", safe_url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(safe_url).spawn()?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open").arg(safe_url).spawn()?;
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
pub fn list_saved_skins(state: State<'_, AppState>) -> AppResult<Vec<SavedSkin>> {
    auth::list_saved_skins(&state.db)
}

#[tauri::command]
pub async fn save_skin_to_library(
    state: State<'_, AppState>,
    name: String,
    model: String,
    data_url: Option<String>,
    username_lookup: Option<String>,
) -> AppResult<SavedSkin> {
    auth::save_skin_to_library(
        &state.db,
        &state.paths,
        state.downloader.client(),
        name,
        model,
        data_url,
        username_lookup,
    )
    .await
}

#[tauri::command]
pub fn delete_saved_skin(state: State<'_, AppState>, id: String) -> AppResult<()> {
    auth::delete_saved_skin(&state.db, &id)
}

#[tauri::command]
pub async fn apply_saved_skin(
    state: State<'_, AppState>,
    account_id: String,
    skin_id: String,
) -> AppResult<Account> {
    auth::apply_saved_skin(&state.db, state.downloader.client(), &account_id, &skin_id).await
}

#[tauri::command]
pub async fn list_all_screenshots(
    state: State<'_, AppState>,
) -> AppResult<Vec<GlobalScreenshotInfo>> {
    let insts = instances::list_instances(&state.db, &state.paths)?;
    tokio::task::spawn_blocking(move || worlds::list_all_screenshots(&insts))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?
}

#[tauri::command]
pub fn copy_text_to_clipboard(text: String) -> AppResult<()> {
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        const CF_UNICODETEXT: u32 = 13;
        const GMEM_MOVEABLE: u32 = 0x0002;

        #[link(name = "user32")]
        extern "system" {
            fn OpenClipboard(hwnd: *mut c_void) -> i32;
            fn EmptyClipboard() -> i32;
            fn SetClipboardData(format: u32, mem: *mut c_void) -> *mut c_void;
            fn CloseClipboard() -> i32;
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
            fn GlobalLock(mem: *mut c_void) -> *mut c_void;
            fn GlobalUnlock(mem: *mut c_void) -> i32;
            fn GlobalFree(mem: *mut c_void) -> *mut c_void;
        }

        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let byte_len = wide.len() * std::mem::size_of::<u16>();

        unsafe {
            let mut opened = false;
            for _ in 0..10 {
                if OpenClipboard(std::ptr::null_mut()) != 0 {
                    opened = true;
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            if !opened {
                return Err(AppError::Other("Не удалось открыть буфер обмена Windows".into()));
            }
            EmptyClipboard();
            let hmem = GlobalAlloc(GMEM_MOVEABLE, byte_len);
            if hmem.is_null() {
                CloseClipboard();
                return Err(AppError::Other("Не удалось выделить память для буфера обмена".into()));
            }
            let ptr = GlobalLock(hmem) as *mut u16;
            if ptr.is_null() {
                GlobalFree(hmem);
                CloseClipboard();
                return Err(AppError::Other("Не удалось заблокировать память буфера обмена".into()));
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
            GlobalUnlock(hmem);
            if SetClipboardData(CF_UNICODETEXT, hmem).is_null() {
                GlobalFree(hmem);
                CloseClipboard();
                return Err(AppError::Other("Не удалось записать текст в буфер обмена".into()));
            }
            CloseClipboard();
        }
    }
    #[cfg(not(windows))]
    {
        let _ = text;
    }
    Ok(())
}

#[tauri::command]
pub fn copy_image_to_clipboard(state: State<'_, AppState>, path: String) -> AppResult<()> {
    worlds::copy_image_to_clipboard(&state.paths, &path)
}

#[tauri::command]
pub async fn upload_screenshot_to_catbox(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<String> {
    worlds::upload_screenshot_to_catbox(&state.paths, state.downloader.client(), &path).await
}

#[tauri::command]
pub fn delete_screenshot_file(state: State<'_, AppState>, path: String) -> AppResult<()> {
    worlds::delete_screenshot(&state.paths, &path)
}

#[tauri::command]
pub fn delete_account(state: State<'_, AppState>, id: String) -> AppResult<()> {
    auth::delete_account(&state.db, &id)
}

#[tauri::command]
pub fn get_auth_statuses() -> Vec<AuthStatus> {
    auth::get_auth_statuses()
}

#[tauri::command]
pub async fn refresh_microsoft_tokens(
    state: State<'_, AppState>,
    force: Option<bool>,
) -> AppResult<Vec<AuthStatus>> {
    Ok(auth::refresh_all_microsoft_accounts(
        &state.db,
        state.downloader.client(),
        force.unwrap_or(true),
    )
    .await)
}

#[tauri::command]
pub async fn ms_start_device_code(state: State<'_, AppState>) -> AppResult<DeviceCodeInfo> {
    microsoft::start_device_code_flow(state.downloader.client()).await
}

#[tauri::command]
pub async fn ms_poll_device_code(
    state: State<'_, AppState>,
    device_code: String,
) -> AppResult<Option<Account>> {
    let maybe_auth =
        microsoft::poll_device_code_once(state.downloader.client(), &device_code).await?;
    match maybe_auth {
        Some(auth_res) => {
            let acc = auth::upsert_microsoft_account(&state.db, &auth_res)?;
            auth::mark_microsoft_session_valid(
                &state.db,
                &acc.id,
                &acc.username,
                auth_res.tokens.expires_at,
            );
            Ok(Some(acc))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn yggdrasil_login(
    state: State<'_, AppState>,
    api_url: String,
    username: String,
    password: String,
) -> AppResult<YggdrasilLoginResult> {
    yggdrasil::authenticate(state.downloader.client(), &api_url, &username, &password).await
}

#[tauri::command]
pub async fn yggdrasil_save_profile(
    state: State<'_, AppState>,
    api_url: String,
    profile: YggdrasilProfile,
    access_token: String,
    client_token: String,
) -> AppResult<Account> {
    auth::upsert_yggdrasil_account(&state.db, &api_url, &profile, access_token, client_token)
}

#[tauri::command]
pub async fn get_microsoft_profile_details(
    state: State<'_, AppState>,
    account_id: String,
) -> AppResult<McProfile> {
    let tok =
        auth::get_valid_microsoft_token(&state.db, state.downloader.client(), &account_id).await?;
    microsoft::fetch_mc_profile(state.downloader.client(), &tok).await
}

#[tauri::command]
pub async fn upload_microsoft_skin(
    state: State<'_, AppState>,
    account_id: String,
    png_base64: String,
    variant: String,
) -> AppResult<Account> {
    let clean_b64 = png_base64
        .split_once(',')
        .map(|(_, rhs)| rhs)
        .unwrap_or(&png_base64);
    let png_bytes = BASE64
        .decode(clean_b64)
        .map_err(|_| AppError::Validation("Некорректные данные PNG-скина".into()))?;
    let tok =
        auth::get_valid_microsoft_token(&state.db, state.downloader.client(), &account_id).await?;
    let profile =
        microsoft::upload_mc_skin(state.downloader.client(), &tok, png_bytes, &variant).await?;
    let active_skin = profile
        .skins
        .iter()
        .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
        .or_else(|| profile.skins.first());
    let active_cape = profile
        .capes
        .iter()
        .find(|c| c.state.eq_ignore_ascii_case("ACTIVE"));
    let model = active_skin
        .map(|s| {
            if s.variant.eq_ignore_ascii_case("SLIM") {
                "slim"
            } else {
                "classic"
            }
        })
        .unwrap_or("classic");
    auth::update_account_skin_fields(
        &state.db,
        &account_id,
        active_skin.map(|s| s.url.as_str()),
        model,
        active_cape.map(|c| c.url.as_str()),
    )
}

#[tauri::command]
pub async fn set_microsoft_cape(
    state: State<'_, AppState>,
    account_id: String,
    cape_id: Option<String>,
) -> AppResult<Account> {
    let tok =
        auth::get_valid_microsoft_token(&state.db, state.downloader.client(), &account_id).await?;
    let profile =
        microsoft::set_mc_cape(state.downloader.client(), &tok, cape_id.as_deref()).await?;
    let active_skin = profile
        .skins
        .iter()
        .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
        .or_else(|| profile.skins.first());
    let active_cape = profile
        .capes
        .iter()
        .find(|c| c.state.eq_ignore_ascii_case("ACTIVE"));
    let model = active_skin
        .map(|s| {
            if s.variant.eq_ignore_ascii_case("SLIM") {
                "slim"
            } else {
                "classic"
            }
        })
        .unwrap_or("classic");
    auth::update_account_skin_fields(
        &state.db,
        &account_id,
        active_skin.map(|s| s.url.as_str()),
        model,
        active_cape.map(|c| c.url.as_str()),
    )
}

#[tauri::command]
pub fn set_offline_skin(
    state: State<'_, AppState>,
    account_id: String,
    skin_data_url: Option<String>,
    skin_model: String,
) -> AppResult<Account> {
    let model = if skin_model.eq_ignore_ascii_case("slim") {
        "slim"
    } else {
        "classic"
    };
    auth::update_account_skin_fields(
        &state.db,
        &account_id,
        skin_data_url.as_deref(),
        model,
        None,
    )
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

#[tauri::command]
pub fn set_instance_icon(
    state: State<'_, AppState>,
    instance_id: String,
    icon_value: Option<String>,
) -> AppResult<Instance> {
    instances::set_instance_icon(&state.db, &state.paths, &instance_id, icon_value)
}

#[tauri::command]
pub fn clone_instance(
    state: State<'_, AppState>,
    id: String,
    new_name: String,
    copy_worlds: bool,
    copy_configs: bool,
    copy_mods: Option<bool>,
    copy_resourcepacks: Option<bool>,
    copy_shaderpacks: Option<bool>,
    copy_screenshots: Option<bool>,
) -> AppResult<Instance> {
    instances::clone_instance(
        &state.db,
        &state.paths,
        &id,
        new_name,
        copy_worlds,
        copy_configs,
        copy_mods.unwrap_or(true),
        copy_resourcepacks.unwrap_or(true),
        copy_shaderpacks.unwrap_or(true),
        copy_screenshots.unwrap_or(false),
    )
}

#[tauri::command]
pub async fn scan_external_launchers() -> Vec<DetectedExternalInstance> {
    tokio::task::spawn_blocking(import::scan_external_launchers)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub fn import_external_instance(
    state: State<'_, AppState>,
    source_path: String,
    name: String,
    mc_version: String,
    loader_type: String,
    loader_version: Option<String>,
) -> AppResult<Instance> {
    import::import_external_instance(
        &state.db,
        &state.paths,
        &source_path,
        name,
        mc_version,
        loader_type,
        loader_version,
    )
}

#[tauri::command]
pub fn import_curseforge_zip(
    state: State<'_, AppState>,
    zip_path: String,
    name_override: Option<String>,
) -> AppResult<Instance> {
    import::import_curseforge_zip(
        &state.db,
        &state.paths,
        Path::new(&zip_path),
        name_override,
    )
}

#[tauri::command]
pub fn create_mod_snapshot(
    state: State<'_, AppState>,
    instance_id: String,
    label: String,
) -> AppResult<ModSnapshot> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    storage::create_mod_snapshot(&state.paths, Path::new(&inst.dir_path), &label)
}

#[tauri::command]
pub fn list_mod_snapshots(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<Vec<ModSnapshot>> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    storage::list_mod_snapshots(Path::new(&inst.dir_path))
}

#[tauri::command]
pub fn restore_mod_snapshot(
    state: State<'_, AppState>,
    instance_id: String,
    snapshot_id: String,
) -> AppResult<usize> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    storage::restore_mod_snapshot(&state.paths, Path::new(&inst.dir_path), &snapshot_id)
}

#[tauri::command]
pub fn set_mods_enabled_batch(
    state: State<'_, AppState>,
    instance_id: String,
    enabled_files: Vec<String>,
) -> AppResult<()> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    storage::set_mods_enabled_batch(Path::new(&inst.dir_path), &enabled_files)
}

#[tauri::command]
pub async fn get_instance_process_stats(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<Option<ProcessStats>> {
    let procs = state.processes.clone();
    Ok(tokio::task::spawn_blocking(move || procs.get_stats(&instance_id))
        .await
        .ok()
        .flatten())
}

// ─── Launch & Tasks ───────────────────────────────────────────────────────────

#[tauri::command]
pub async fn launch_instance(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    account_id: Option<String>,
    quick_play_server: Option<String>,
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
        quick_play_server,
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
pub fn kill_instance(
    state: State<'_, AppState>,
    instance_id: String,
    account_id: Option<String>,
) -> AppResult<()> {
    state.processes.kill(&instance_id, account_id.as_deref())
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
    let app_for_cb = app.clone();
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app_for_cb.emit("task://progress", evt);
    });
    let path = updater::download_and_install_update(
        &app,
        &state.downloader,
        &state.paths,
        info,
        Some(cb),
    )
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

// ─── Phase 3: Modloaders & Global CAS Storage ─────────────────────────────────

#[tauri::command]
pub async fn fetch_loader_versions(
    state: State<'_, AppState>,
    loader_type: String,
    mc_version: String,
) -> AppResult<Vec<LoaderVersionInfo>> {
    modloaders::fetch_loader_versions(state.downloader.client(), &loader_type, &mc_version).await
}

#[tauri::command]
pub async fn list_instance_resources(
    state: State<'_, AppState>,
    instance_id: String,
    kind: ResourceKind,
) -> AppResult<Vec<InstalledResource>> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    tokio::task::spawn_blocking(move || storage::list_instance_resources(&dir, kind))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?
}

/// Resolves a world folder name against the instance's `saves/` directory.
fn resolve_world_dir(inst: &Instance, world_folder: &str) -> AppResult<std::path::PathBuf> {
    let folder = world_folder.trim();
    if folder.is_empty() {
        return Err(AppError::Validation(
            "Сначала выберите мир для датапаков".into(),
        ));
    }
    let worlds = worlds::list_worlds(Path::new(&inst.dir_path))?;
    let world = worlds
        .into_iter()
        .find(|w| w.folder_name == folder)
        .ok_or_else(|| AppError::NotFound(format!("World not found: {}", folder)))?;
    Ok(std::path::PathBuf::from(world.path))
}

/// Lists datapacks inside a concrete world (`saves/<world>/datapacks`).
#[tauri::command]
pub fn list_world_resources(
    state: State<'_, AppState>,
    instance_id: String,
    world_folder: String,
    kind: ResourceKind,
) -> AppResult<Vec<InstalledResource>> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    let world_dir = resolve_world_dir(&inst, &world_folder)?;
    storage::list_instance_resources(&world_dir, kind)
}

#[tauri::command]
pub fn import_instance_resource(
    state: State<'_, AppState>,
    instance_id: String,
    file_path: String,
    kind: Option<ResourceKind>,
) -> AppResult<InstalledResource> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    storage::import_resource_to_instance(&state.paths, &dir, Path::new(&file_path), kind)
}

#[tauri::command]
pub fn toggle_resource_enabled(state: State<'_, AppState>, path: String) -> AppResult<String> {
    storage::toggle_resource_enabled(&state.paths, &path)
}

#[tauri::command]
pub fn delete_instance_resource(state: State<'_, AppState>, path: String) -> AppResult<()> {
    storage::delete_resource(&state.paths, &path)
}

#[tauri::command]
pub fn run_storage_gc(state: State<'_, AppState>) -> AppResult<GcReport> {
    storage::run_garbage_collector(&state.paths)
}

// ─── Phase 4: Marketplace & Modpacks ──────────────────────────────────────────

#[tauri::command]
pub async fn marketplace_search(
    state: State<'_, AppState>,
    source: String,
    query: String,
    project_type: String,
    mc_version: Option<String>,
    loader: Option<String>,
    categories: Option<Vec<String>>,
    sort: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
    curseforge_api_key: Option<String>,
) -> AppResult<MarketplaceSearchResponse> {
    if source == "curseforge" {
        marketplace::search_curseforge(
            state.downloader.client(),
            curseforge_api_key.as_deref().unwrap_or(""),
            &query,
            &project_type,
            mc_version.as_deref(),
            offset.unwrap_or(0),
            limit.unwrap_or(20),
        )
        .await
    } else {
        marketplace::search_modrinth(
            state.downloader.client(),
            &query,
            &project_type,
            mc_version.as_deref(),
            loader.as_deref(),
            categories.as_deref(),
            sort.as_deref(),
            offset.unwrap_or(0),
            limit.unwrap_or(20),
        )
        .await
    }
}

#[tauri::command]
pub async fn lookup_modrinth_by_hashes(
    state: State<'_, AppState>,
    hashes: Vec<String>,
) -> AppResult<std::collections::HashMap<String, ModrinthHashProject>> {
    marketplace::lookup_modrinth_projects_by_hashes(state.downloader.client(), &hashes).await
}

#[tauri::command]
pub async fn marketplace_get_projects_batch(
    state: State<'_, AppState>,
    project_ids: Vec<String>,
) -> AppResult<Vec<ModrinthHashProject>> {
    marketplace::get_modrinth_projects_batch(state.downloader.client(), &project_ids).await
}

#[tauri::command]
pub async fn marketplace_get_versions(
    state: State<'_, AppState>,
    project_id: String,
    mc_version: Option<String>,
    loader: Option<String>,
) -> AppResult<Vec<MarketplaceVersion>> {
    marketplace::get_modrinth_versions(
        state.downloader.client(),
        &project_id,
        mc_version.as_deref(),
        loader.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn marketplace_get_project_details(
    state: State<'_, AppState>,
    source: String,
    project_id: String,
    curseforge_api_key: Option<String>,
) -> AppResult<MarketplaceProjectDetails> {
    marketplace::get_project_details(
        state.downloader.client(),
        &source,
        &project_id,
        curseforge_api_key.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn marketplace_install_modpack(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    project_id: String,
    version_id: Option<String>,
    name_override: Option<String>,
    icon_url: Option<String>,
) -> AppResult<Instance> {
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    let inst = marketplace::install_modpack_from_marketplace(
        &state.downloader,
        &state.db,
        &state.paths,
        &source,
        &project_id,
        version_id.as_deref(),
        name_override,
        icon_url,
        Some(cb),
    )
    .await?;

    if source == "modrinth" {
        if let Ok(versions) =
            marketplace::get_modrinth_versions(state.downloader.client(), &project_id, None, None)
                .await
        {
            let matched = version_id
                .as_deref()
                .and_then(|vid| versions.iter().find(|v| v.id == vid))
                .or_else(|| versions.first());
            if let Some(v) = matched {
                let _ = marketplace::save_installed_modpack_meta(
                    Path::new(&inst.dir_path),
                    &marketplace::InstalledModpackMeta {
                        source: "modrinth".into(),
                        project_id: project_id.clone(),
                        version_id: v.id.clone(),
                        version_number: v.version_number.clone(),
                        title: inst.name.clone(),
                    },
                );
            }
        }
    }

    Ok(inst)
}

#[tauri::command]
pub async fn check_modpack_update(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<Option<ModpackUpdateInfo>> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    marketplace::check_modpack_update(state.downloader.client(), Path::new(&inst.dir_path)).await
}

#[tauri::command]
pub async fn apply_modpack_update(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    version_id: String,
) -> AppResult<Instance> {
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    marketplace::apply_modpack_update(
        &state.downloader,
        &state.db,
        &state.paths,
        &instance_id,
        &version_id,
        Some(cb),
    )
    .await
}

#[tauri::command]
pub async fn marketplace_install_project(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    project_id: String,
    version_id: Option<String>,
    kind: ResourceKind,
    world_folder: Option<String>,
) -> AppResult<Vec<String>> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    // Datapacks live inside a world, not at the instance root.
    let target_dir = if kind == ResourceKind::Datapack {
        resolve_world_dir(&inst, world_folder.as_deref().unwrap_or(""))?
    } else {
        std::path::PathBuf::from(&inst.dir_path)
    };
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    marketplace::install_modrinth_project(
        &state.downloader,
        &state.paths,
        &target_dir,
        &project_id,
        version_id.as_deref(),
        &inst.mc_version,
        &inst.loader_type,
        kind,
        Some(cb),
    )
    .await
}

#[tauri::command]
pub async fn check_instance_mod_updates(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<Vec<ModUpdateItem>> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    marketplace::check_instance_mod_updates_modrinth(
        state.downloader.client(),
        Path::new(&inst.dir_path),
        &inst.mc_version,
        &inst.loader_type,
    )
    .await
}

#[tauri::command]
pub async fn update_instance_mods(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<ModUpdateReport> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    marketplace::update_instance_mods_modrinth(
        &state.downloader,
        &state.paths,
        Path::new(&inst.dir_path),
        &inst.mc_version,
        &inst.loader_type,
        Some(cb),
    )
    .await
}

#[tauri::command]
pub async fn install_modpack_mrpack(
    app: AppHandle,
    state: State<'_, AppState>,
    mrpack_path: String,
    name_override: Option<String>,
) -> AppResult<Instance> {
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    marketplace::install_mrpack(
        &state.downloader,
        &state.db,
        &state.paths,
        Path::new(&mrpack_path),
        name_override,
        Some(cb),
    )
    .await
}

#[tauri::command]
pub fn export_modpack_mrpack(
    state: State<'_, AppState>,
    instance_id: String,
    dest_path: String,
) -> AppResult<String> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    marketplace::export_instance_mrpack(&inst, Path::new(&dest_path))
}

// ─── Phase 5: Worlds, Servers, Screenshots, Configs & Diagnostics ─────────────

#[tauri::command]
pub fn list_instance_worlds(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<Vec<WorldInfo>> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::list_worlds(&dir)
}

#[tauri::command]
pub fn backup_instance_world(
    state: State<'_, AppState>,
    instance_id: String,
    folder_name: String,
) -> AppResult<String> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::backup_world(&dir, &folder_name)
}

#[tauri::command]
pub fn delete_instance_world(
    state: State<'_, AppState>,
    instance_id: String,
    folder_name: String,
) -> AppResult<()> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::delete_world(&dir, &folder_name)
}

#[tauri::command]
pub async fn list_instance_screenshots(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<Vec<ScreenshotInfo>> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    tokio::task::spawn_blocking(move || worlds::list_screenshots(&dir))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?
}

#[tauri::command]
pub fn read_instance_options(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<BTreeMap<String, String>> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::read_options_txt(&dir)
}

#[tauri::command]
pub fn write_instance_options(
    state: State<'_, AppState>,
    instance_id: String,
    options: BTreeMap<String, String>,
) -> AppResult<()> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::write_options_txt(&dir, options)
}

#[tauri::command]
pub fn list_instance_configs(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<Vec<String>> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::list_config_files(&dir)
}

#[tauri::command]
pub fn read_instance_config(
    state: State<'_, AppState>,
    instance_id: String,
    rel_path: String,
) -> AppResult<String> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::read_config_file(&dir, &rel_path)
}

#[tauri::command]
pub fn write_instance_config(
    state: State<'_, AppState>,
    instance_id: String,
    rel_path: String,
    content: String,
) -> AppResult<()> {
    let dir = instances::instance_dir_checked(&state.paths, &instance_id)?;
    worlds::write_config_file(&dir, &rel_path, &content)
}

#[tauri::command]
pub async fn ping_mc_server(address: String) -> ServerPingResult {
    worlds::ping_minecraft_server(&address).await
}

#[tauri::command]
pub fn analyze_crash_log(log_text: String) -> CrashAnalysis {
    diagnostics::analyze_crash_log(&log_text)
}

#[tauri::command]
pub async fn upload_log_to_mclogs(
    state: State<'_, AppState>,
    log_text: String,
) -> AppResult<McLogsUploadResult> {
    diagnostics::upload_to_mclogs(state.downloader.client(), &log_text).await
}

// ─── Phase 6: P2P LAN Discovery & Broadcast ───────────────────────────────────

#[tauri::command]
pub async fn discover_lan_worlds(timeout_ms: Option<u64>) -> AppResult<Vec<LanWorldAnnouncement>> {
    p2p::discover_lan_worlds(timeout_ms.unwrap_or(2000)).await
}

#[tauri::command]
pub fn send_server_command(instance_id: String, command: String) -> AppResult<()> {
    crate::servers::send_server_command(&instance_id, &command)
}

#[tauri::command]
pub fn read_server_properties(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<BTreeMap<String, String>> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    crate::servers::read_server_properties(Path::new(&inst.dir_path))
}

#[tauri::command]
pub fn write_server_properties(
    state: State<'_, AppState>,
    instance_id: String,
    properties: BTreeMap<String, String>,
) -> AppResult<()> {
    let inst = instances::get_instance(&state.db, &state.paths, &instance_id)?
        .ok_or_else(|| AppError::NotFound("Instance not found".into()))?;
    crate::servers::write_server_properties(Path::new(&inst.dir_path), properties)
}

#[tauri::command]
pub async fn broadcast_lan_world(motd: String, port: u16) -> AppResult<()> {
    p2p::broadcast_lan_world(&motd, port).await
}

#[tauri::command]
pub async fn start_p2p_tunnel(
    local_port: u16,
    relay_host: Option<String>,
) -> AppResult<P2pTunnelInfo> {
    p2p::start_p2p_tunnel(local_port, relay_host).await
}

#[tauri::command]
pub fn stop_p2p_tunnel() {
    p2p::stop_p2p_tunnel();
}

#[tauri::command]
pub fn get_p2p_tunnel_status() -> Option<P2pTunnelInfo> {
    p2p::get_p2p_tunnel_status()
}

#[tauri::command]
pub async fn join_p2p_room(
    room_code: String,
    motd: Option<String>,
) -> AppResult<JoinedRoomInfo> {
    p2p::join_p2p_room(&room_code, motd).await
}

#[tauri::command]
pub fn leave_p2p_room() {
    p2p::leave_p2p_room();
}

#[tauri::command]
pub fn get_joined_p2p_room() -> Option<JoinedRoomInfo> {
    p2p::get_joined_p2p_room()
}

#[tauri::command]
pub async fn export_instance_share_code(
    state: State<'_, AppState>,
    instance_id: String,
) -> AppResult<String> {
    marketplace::export_instance_share_code(
        &state.db,
        &state.paths,
        state.downloader.client(),
        &instance_id,
    )
    .await
}

#[tauri::command]
pub async fn import_instance_share_code(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
    name_override: Option<String>,
) -> AppResult<Instance> {
    let cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app.emit("task://progress", evt);
    });
    marketplace::import_instance_share_code(
        &state.downloader,
        &state.db,
        &state.paths,
        &code,
        name_override,
        Some(cb),
    )
    .await
}
