use std::fs;
use std::path::{Path, PathBuf};

use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub data_root: String,
    pub max_concurrent_downloads: usize,
    pub default_min_memory_mb: u32,
    pub default_max_memory_mb: u32,
    pub default_java_path: Option<String>,
    pub default_jvm_args: Vec<String>,
    pub theme: String,
    pub locale: String,
    pub on_launch_behavior: String, // "keep" | "minimize" | "hide"
}

impl AppSettings {
    pub fn default_for_root(data_root: &Path) -> Self {
        Self {
            data_root: data_root.to_string_lossy().to_string(),
            max_concurrent_downloads: 12,
            default_min_memory_mb: 512,
            default_max_memory_mb: 4096,
            default_java_path: None,
            default_jvm_args: Vec::new(),
            theme: "dark".to_string(),
            locale: "ru".to_string(),
            on_launch_behavior: "keep".to_string(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct LauncherPaths {
    pub root: PathBuf,
}

impl LauncherPaths {
    pub fn resolve_default() -> AppResult<Self> {
        // Support portable mode if a `portable.txt` marker exists beside the executable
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
        ] {
            fs::create_dir_all(dir)?;
        }
        Ok(())
    }
}

/// Atomically write bytes to `target` using write-to-temp + rename.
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
        // On Windows, rename over an existing file can fail if target exists; remove & retry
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

/// Atomically write a JSON-serializable value to `target`.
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
