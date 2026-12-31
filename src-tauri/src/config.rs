use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

fn default_accent() -> String {
    "emerald".to_string()
}
fn default_bg_type() -> String {
    "grid".to_string()
}
fn default_bg_blur() -> u32 {
    8
}
fn default_bg_dim() -> u32 {
    60
}
fn default_glass_opacity() -> u32 {
    88
}
fn default_memory_mode() -> String {
    "manual".to_string()
}

fn default_jvm_preset() -> String {
    "default".to_string()
}
fn default_mirror() -> String {
    "official".to_string()
}
fn default_link_mode() -> String {
    "hardlink".to_string()
}
fn default_true() -> bool {
    true
}
fn default_update_channel() -> String {
    "stable".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub data_root: String,
    pub max_concurrent_downloads: usize,
    pub default_min_memory_mb: u32,
    pub default_max_memory_mb: u32,
    #[serde(default = "default_memory_mode")]
    pub memory_mode: String, // "unassigned" | "auto" | "manual"
    pub default_java_path: Option<String>,
    pub default_jvm_args: Vec<String>,
    pub theme: String,
    pub locale: String,
    pub on_launch_behavior: String, // "keep" | "minimize" | "hide"

    // Appearance (XMCL-level personalization)
    #[serde(default = "default_accent")]
    pub accent_color: String,
    #[serde(default = "default_bg_type")]
    pub background_type: String, // "grid" | "solid" | "gradient" | "image"
    #[serde(default)]
    pub background_image_path: Option<String>,
    #[serde(default = "default_bg_blur")]
    pub background_blur: u32,
    #[serde(default = "default_bg_dim")]
    pub background_dim: u32,
    #[serde(default = "default_glass_opacity")]
    pub glass_opacity: u32,
    #[serde(default)]
    pub sidebar_collapsed: bool,

    // Launch & JVM defaults
    #[serde(default = "default_jvm_preset")]
    pub default_jvm_preset: String, // "default" | "aikar" | "zgc" | "shenandoah" | "g1gc" | "custom"
    #[serde(default)]
    pub default_window_width: Option<u32>,
    #[serde(default)]
    pub default_window_height: Option<u32>,
    #[serde(default)]
    pub default_fullscreen: bool,
    #[serde(default)]
    pub default_env_vars: HashMap<String, String>,
    #[serde(default)]
    pub default_pre_launch_command: Option<String>,
    #[serde(default)]
    pub default_post_exit_command: Option<String>,
    #[serde(default)]
    pub default_wrapper_command: Option<String>,

    // Network & Marketplace
    #[serde(default)]
    pub download_speed_limit_kbps: Option<u64>,
    #[serde(default = "default_mirror")]
    pub download_mirror: String, // "official" | "bmclapi" | "custom"
    #[serde(default)]
    pub custom_mirror_url: Option<String>,
    #[serde(default)]
    pub proxy_url: Option<String>,
    #[serde(default)]
    pub curseforge_api_key: Option<String>,

    // Storage & Integrations
    #[serde(default = "default_link_mode")]
    pub storage_link_mode: String, // "hardlink" | "symlink" | "copy"
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    #[serde(default = "default_update_channel")]
    pub update_channel: String, // "stable" | "beta"
    #[serde(default)]
    pub discord_rpc_enabled: bool,
}

impl AppSettings {
    pub fn default_for_root(data_root: &Path) -> Self {
        Self {
            data_root: data_root.to_string_lossy().to_string(),
            max_concurrent_downloads: 12,
            default_min_memory_mb: 512,
            default_max_memory_mb: 4096,
            memory_mode: default_memory_mode(),
            default_java_path: None,
            default_jvm_args: Vec::new(),
            theme: "dark".to_string(),
            locale: "auto".to_string(),
            on_launch_behavior: "keep".to_string(),
            accent_color: default_accent(),
            background_type: default_bg_type(),
            background_image_path: None,
            background_blur: default_bg_blur(),
            background_dim: default_bg_dim(),
            glass_opacity: default_glass_opacity(),
            sidebar_collapsed: false,
            default_jvm_preset: default_jvm_preset(),
            default_window_width: None,
            default_window_height: None,
            default_fullscreen: false,
            default_env_vars: HashMap::new(),
            default_pre_launch_command: None,
            default_post_exit_command: None,
            default_wrapper_command: None,
            download_speed_limit_kbps: None,
            download_mirror: default_mirror(),
            custom_mirror_url: None,
            proxy_url: None,
            curseforge_api_key: None,
            storage_link_mode: default_link_mode(),
            auto_check_updates: true,
            update_channel: default_update_channel(),
            discord_rpc_enabled: false,
        }
    }
}

/// Returns recommended JVM GC flags for a named preset.
pub fn jvm_preset_flags(preset: &str) -> Vec<String> {
    match preset {
        "aikar" => vec![
            "-XX:+UseG1GC",
            "-XX:+ParallelRefProcEnabled",
            "-XX:MaxGCPauseMillis=200",
            "-XX:+UnlockExperimentalVMOptions",
            "-XX:+DisableExplicitGC",
            "-XX:+AlwaysPreTouch",
            "-XX:G1NewSizePercent=30",
            "-XX:G1MaxNewSizePercent=40",
            "-XX:G1HeapRegionSize=8M",
            "-XX:G1ReservePercent=20",
            "-XX:G1HeapWastePercent=5",
            "-XX:G1MixedGCCountTarget=4",
            "-XX:InitiatingHeapOccupancyPercent=15",
        ]
        .into_iter()
        .map(String::from)
        .collect(),
        "zgc" => vec!["-XX:+UseZGC", "-XX:+ZGenerational"]
            .into_iter()
            .map(String::from)
            .collect(),
        "shenandoah" => vec!["-XX:+UseShenandoahGC"]
            .into_iter()
            .map(String::from)
            .collect(),
        "g1gc" => vec![
            "-XX:+UseG1GC",
            "-XX:MaxGCPauseMillis=50",
            "-XX:+UnlockExperimentalVMOptions",
        ]
        .into_iter()
        .map(String::from)
        .collect(),
        _ => Vec::new(),
    }
}

#[derive(Debug, Clone)]
pub struct LauncherPaths {
    pub root: PathBuf,
}

impl LauncherPaths {
    pub fn resolve_default() -> AppResult<Self> {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(exe_dir) = exe.parent() {
                if exe_dir.join("portable.txt").exists() {
                    let paths = Self {
                        root: exe_dir.join("supex-data"),
                    };
                    paths.ensure_dirs()?;
                    return Ok(paths);
                }
            }
        }

        let proj = ProjectDirs::from("com", "supex", "Supex").ok_or_else(|| {
            AppError::Other("Unable to determine system application data directory".into())
        })?;
        let paths = Self {
            root: proj.data_local_dir().to_path_buf(),
        };
        paths.ensure_dirs()?;
        Ok(paths)
    }

    pub fn from_root(root: PathBuf) -> AppResult<Self> {
        let paths = Self { root };
        paths.ensure_dirs()?;
        Ok(paths)
    }

    pub fn db_path(&self) -> PathBuf {
        self.root.join("supex.db")
    }

    pub fn instances_dir(&self) -> PathBuf {
        self.root.join("instances")
    }

    pub fn versions_dir(&self) -> PathBuf {
        self.root.join("versions")
    }

    pub fn libraries_dir(&self) -> PathBuf {
        self.root.join("libraries")
    }

    pub fn assets_dir(&self) -> PathBuf {
        self.root.join("assets")
    }

    pub fn java_dir(&self) -> PathBuf {
        self.root.join("java")
    }

    pub fn cache_dir(&self) -> PathBuf {
        self.root.join("cache")
    }

    pub fn temp_dir(&self) -> PathBuf {
        self.root.join("tmp")
    }

    pub fn theme_dir(&self) -> PathBuf {
        self.root.join("theme")
    }

    pub fn ensure_dirs(&self) -> AppResult<()> {
        for dir in [
            &self.root,
            &self.instances_dir(),
            &self.versions_dir(),
            &self.libraries_dir(),
            &self.assets_dir(),
            &self.assets_dir().join("indexes"),
            &self.assets_dir().join("objects"),
            &self.java_dir(),
            &self.cache_dir(),
            &self.temp_dir(),
            &self.theme_dir(),
        ] {
            fs::create_dir_all(dir)?;
        }
        Ok(())
    }
}

pub fn atomic_write(target: &Path, data: &[u8]) -> AppResult<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let file_name = target
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let tmp_path = target.with_file_name(format!(".{}.{}.tmp", file_name, Uuid::new_v4()));
    fs::write(&tmp_path, data)?;
    if let Err(err) = fs::rename(&tmp_path, target) {
        if target.exists() {
            let _ = fs::remove_file(target);
            fs::rename(&tmp_path, target)?;
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(AppError::Io(err));
        }
    }
    Ok(())
}

pub fn atomic_write_json<T: Serialize>(target: &Path, value: &T) -> AppResult<()> {
    let bytes = serde_json::to_vec_pretty(value)?;
    atomic_write(target, &bytes)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub os: String,
    pub arch: String,
    pub total_memory_mb: u64,
    pub available_memory_mb: u64,
    pub data_root: String,
    pub app_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageBreakdown {
    pub instances_bytes: u64,
    pub resources_bytes: u64,
    pub assets_bytes: u64,
    pub libraries_bytes: u64,
    pub java_bytes: u64,
    pub cache_bytes: u64,
    pub total_bytes: u64,
}

fn dir_size_bytes(path: &Path) -> u64 {
    if !path.is_dir() {
        return 0;
    }
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                total += dir_size_bytes(&p);
            } else if let Ok(m) = e.metadata() {
                total += m.len();
            }
        }
    }
    total
}

pub fn collect_storage_breakdown(paths: &LauncherPaths) -> StorageBreakdown {
    let instances_bytes = dir_size_bytes(&paths.instances_dir());
    let resources_bytes = dir_size_bytes(&paths.root.join("resources"));
    let assets_bytes = dir_size_bytes(&paths.assets_dir());
    let libraries_bytes = dir_size_bytes(&paths.libraries_dir());
    let java_bytes = dir_size_bytes(&paths.java_dir());
    let cache_bytes = dir_size_bytes(&paths.cache_dir());
    StorageBreakdown {
        instances_bytes,
        resources_bytes,
        assets_bytes,
        libraries_bytes,
        java_bytes,
        cache_bytes,
        total_bytes: instances_bytes
            + resources_bytes
            + assets_bytes
            + libraries_bytes
            + java_bytes
            + cache_bytes,
    }
}

pub fn collect_system_info(data_root: &Path) -> SystemInfo {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    SystemInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        total_memory_mb: sys.total_memory() / (1024 * 1024),
        available_memory_mb: sys.available_memory() / (1024 * 1024),
        data_root: data_root.to_string_lossy().to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}
