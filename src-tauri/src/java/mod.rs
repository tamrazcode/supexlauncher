use std::collections::HashSet;
use std::fs::{self, File};
use std::io;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use chrono::Utc;
use flate2::read::GzDecoder;
use regex::Regex;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tar::Archive;
use uuid::Uuid;
use zip::ZipArchive;

use crate::config::LauncherPaths;
use crate::db::Database;
use crate::downloader::{DownloadItem, Downloader, ProgressCallback};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaRuntime {
    pub id: String,
    pub path: String,
    pub major_version: u32,
    pub full_version: String,
    pub vendor: Option<String>,
    pub arch: String,
    pub is_managed: bool,
    pub last_verified_at: i64,
}

#[derive(Debug, Deserialize)]
struct AdoptiumAsset {
    binary: AdoptiumBinary,
    version: AdoptiumVersion,
}

#[derive(Debug, Deserialize)]
struct AdoptiumBinary {
    package: AdoptiumPackage,
}

#[derive(Debug, Deserialize)]
struct AdoptiumPackage {
    link: String,
    checksum: Option<String>,
    size: Option<u64>,
    name: String,
}

#[derive(Debug, Deserialize)]
struct AdoptiumVersion {
    semver: Option<String>,
}

pub fn java_executable_name() -> &'static str {
    if cfg!(windows) {
        "java.exe"
    } else {
        "java"
    }
}

/// Parses `java -version` output into (major_version, full_version, vendor, arch).
pub fn parse_java_version_output(output: &str) -> Option<(u32, String, Option<String>, String)> {
    let ver_re = Regex::new(r#"version\s+"([^"]+)""#).ok()?;
    let full_version = ver_re
        .captures(output)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())?;

    let major = parse_major_version(&full_version)?;

    let lower = output.to_lowercase();
    let vendor = if lower.contains("temurin") || lower.contains("adoptium") {
        Some("Eclipse Adoptium".to_string())
    } else if lower.contains("zulu") || lower.contains("azul") {
        Some("Azul Zulu".to_string())
    } else if lower.contains("corretto") {
        Some("Amazon Corretto".to_string())
    } else if lower.contains("microsoft") {
        Some("Microsoft".to_string())
    } else if lower.contains("liberica") || lower.contains("bellsoft") {
        Some("BellSoft Liberica".to_string())
    } else if lower.contains("graalvm") {
        Some("GraalVM".to_string())
    } else if lower.contains("openjdk") {
        Some("OpenJDK".to_string())
    } else if lower.contains("oracle") || lower.contains("java(tm)") {
        Some("Oracle".to_string())
    } else {
        None
    };

    let arch = if lower.contains("aarch64") || lower.contains("arm64") {
        "arm64".to_string()
    } else if lower.contains("64-bit") || lower.contains("x86_64") || lower.contains("amd64") {
        "x64".to_string()
    } else {
        "x86".to_string()
    };

    Some((major, full_version, vendor, arch))
}

pub fn parse_major_version(full_version: &str) -> Option<u32> {
    let clean = full_version.split(['-', '_', '+']).next()?;
    let parts: Vec<&str> = clean.split('.').collect();
    let first: u32 = parts.first()?.parse().ok()?;
    if first == 1 {
        parts.get(1)?.parse().ok()
    } else {
        Some(first)
    }
}

pub fn inspect_java_binary(java_path: &Path, is_managed: bool) -> AppResult<JavaRuntime> {
    if !java_path.is_file() {
        return Err(AppError::Java(format!(
            "Java binary not found: {}",
            java_path.display()
        )));
    }

    let mut cmd = Command::new(java_path);
    cmd.arg("-version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd.output().map_err(|e| {
        AppError::Java(format!(
            "Failed to execute {}: {}",
            java_path.display(),
            e
        ))
    })?;

    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );

    let (major_version, full_version, vendor, arch) = parse_java_version_output(&combined)
        .ok_or_else(|| {
            AppError::Java(format!(
                "Could not parse java -version output from {}",
                java_path.display()
            ))
        })?;

    let canonical = fs::canonicalize(java_path).unwrap_or_else(|_| java_path.to_path_buf());
    // Strip Windows extended path prefix `\\?\` if present for cleaner display & compatibility
    let path_str = strip_win_verbatim(&canonical);

    Ok(JavaRuntime {
        id: Uuid::new_v4().to_string(),
        path: path_str,
        major_version,
        full_version,
        vendor,
        arch,
        is_managed,
        last_verified_at: Utc::now().timestamp(),
    })
}

fn strip_win_verbatim(path: &Path) -> String {
    let s = path.to_string_lossy().to_string();
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        s
    }
}

/// Scans standard system locations + launcher managed Java folder, verifies each binary, and updates SQLite.
pub fn detect_and_sync_java_runtimes(
    db: &Database,
    paths: &LauncherPaths,
) -> AppResult<Vec<JavaRuntime>> {
    let mut candidates: Vec<(PathBuf, bool)> = Vec::new();
    let exe_name = java_executable_name();

    // 1. Launcher-managed runtimes
    collect_java_under(&paths.java_dir(), exe_name, true, 3, &mut candidates);

    // 2. JAVA_HOME
    if let Ok(java_home) = std::env::var("JAVA_HOME") {
        let p = PathBuf::from(java_home).join("bin").join(exe_name);
        if p.is_file() {
            candidates.push((p, false));
        }
    }

    // 3. PATH entries
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let p = dir.join(exe_name);
            if p.is_file() {
                candidates.push((p, false));
            }
        }
    }

    // 4. OS-specific standard install directories
    #[cfg(windows)]
    {
        let roots = [
            r"C:\Program Files\Java",
            r"C:\Program Files\Eclipse Adoptium",
            r"C:\Program Files\AdoptOpenJDK",
            r"C:\Program Files\Zulu",
            r"C:\Program Files\Microsoft",
            r"C:\Program Files\BellSoft",
            r"C:\Program Files\Amazon Corretto",
            r"C:\Program Files (x86)\Java",
        ];
        for r in roots {
            collect_java_under(Path::new(r), exe_name, false, 3, &mut candidates);
        }
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let mojang_rt = PathBuf::from(local_app)
                .join(r"Packages\Microsoft.4297127D64EC6_8wekyb3d8bbwe\LocalCache\Local\runtime");
            collect_java_under(&mojang_rt, exe_name, false, 5, &mut candidates);
        }
    }

    #[cfg(target_os = "macos")]
    {
        collect_java_under(
            Path::new("/Library/Java/JavaVirtualMachines"),
            exe_name,
            false,
            5,
            &mut candidates,
        );
    }

    #[cfg(target_os = "linux")]
    {
        for r in ["/usr/lib/jvm", "/usr/lib64/jvm", "/opt/jdk", "/usr/java"] {
            collect_java_under(Path::new(r), exe_name, false, 3, &mut candidates);
        }
    }

    let mut seen_paths = HashSet::new();
    let mut verified = Vec::new();

    for (cand_path, is_managed) in candidates {
        let canonical = fs::canonicalize(&cand_path).unwrap_or(cand_path);
        let key = strip_win_verbatim(&canonical).to_lowercase();
        if !seen_paths.insert(key) {
            continue;
        }
        if let Ok(rt) = inspect_java_binary(&canonical, is_managed) {
            upsert_java_runtime(db, &rt)?;
            verified.push(rt);
        }
    }

    // Prune DB records whose files no longer exist
    let existing = list_java_runtimes(db)?;
    for rt in existing {
        if !Path::new(&rt.path).is_file() {
            let _ = db.with_conn(|conn| {
                conn.execute("DELETE FROM java_runtimes WHERE id = ?1", params![rt.id])?;
                Ok(())
            });
        }
    }

    list_java_runtimes(db)
}

fn collect_java_under(
    dir: &Path,
    exe_name: &str,
    is_managed: bool,
    max_depth: usize,
    out: &mut Vec<(PathBuf, bool)>,
) {
    if !dir.is_dir() || max_depth == 0 {
        return;
    }
    let direct_bin = dir.join("bin").join(exe_name);
    if direct_bin.is_file() {
        out.push((direct_bin, is_managed));
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                collect_java_under(&p, exe_name, is_managed, max_depth - 1, out);
            }
        }
    }
}

pub fn upsert_java_runtime(db: &Database, rt: &JavaRuntime) -> AppResult<()> {
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO java_runtimes (
                id, path, major_version, full_version, vendor, arch, is_managed, last_verified_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(path) DO UPDATE SET
                major_version = excluded.major_version,
                full_version = excluded.full_version,
                vendor = excluded.vendor,
                arch = excluded.arch,
                is_managed = MAX(java_runtimes.is_managed, excluded.is_managed),
                last_verified_at = excluded.last_verified_at",
            params![
                rt.id,
                rt.path,
                rt.major_version,
                rt.full_version,
                rt.vendor,
                rt.arch,
                if rt.is_managed { 1 } else { 0 },
                rt.last_verified_at
            ],
        )?;
        Ok(())
    })
}

pub fn list_java_runtimes(db: &Database) -> AppResult<Vec<JavaRuntime>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, path, major_version, full_version, vendor, arch, is_managed, last_verified_at
             FROM java_runtimes
             ORDER BY major_version DESC, is_managed DESC, path ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(JavaRuntime {
                id: row.get(0)?,
                path: row.get(1)?,
                major_version: row.get(2)?,
                full_version: row.get(3)?,
                vendor: row.get(4)?,
                arch: row.get(5)?,
                is_managed: row.get::<_, i64>(6)? != 0,
                last_verified_at: row.get(7)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    })
}

/// Finds the best installed Java runtime matching `required_major`.
pub fn find_best_java_for_major(db: &Database, required_major: u32) -> AppResult<Option<JavaRuntime>> {
    let runtimes = list_java_runtimes(db)?;
    // Prefer exact major version match that actually exists on disk
    if let Some(exact) = runtimes
        .iter()
        .find(|r| r.major_version == required_major && Path::new(&r.path).is_file())
    {
        return Ok(Some(exact.clone()));
    }
    Ok(None)
}

/// Downloads and installs Eclipse Adoptium Temurin runtime for `major_version` into `<DataRoot>/java/`.
pub async fn install_adoptium_java(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    major_version: u32,
    on_progress: Option<ProgressCallback>,
) -> AppResult<JavaRuntime> {
    let os = match std::env::consts::OS {
        "windows" => "windows",
        "macos" => "mac",
        _ => "linux",
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "aarch64",
        "x86" => "x32",
        _ => "x64",
    };

    // Prefer JRE for smaller footprint; fall back to JDK if JRE is unavailable for this major/arch
    let mut assets: Vec<AdoptiumAsset> = Vec::new();
    for image_type in ["jre", "jdk"] {
        let url = format!(
            "https://api.adoptium.net/v3/assets/latest/{}/hotspot?os={}&architecture={}&image_type={}",
            major_version, os, arch, image_type
        );
        let resp = downloader.client().get(&url).send().await?;
        if resp.status().is_success() {
            let parsed: Vec<AdoptiumAsset> = resp.json().await?;
            if !parsed.is_empty() {
                assets = parsed;
                break;
            }
        }
    }

    let asset = assets.into_iter().next().ok_or_else(|| {
        AppError::Java(format!(
            "No Adoptium Temurin build found for Java {} ({}/{})",
            major_version, os, arch
        ))
    })?;

    let archive_path = paths.temp_dir().join(&asset.binary.package.name);
    let task_id = format!("java-install-{}", major_version);
    let title = format!(
        "Java {} ({})",
        major_version,
        asset.version.semver.as_deref().unwrap_or("Temurin")
    );

    downloader
        .download_single(
            &task_id,
            &title,
            "downloading",
            DownloadItem {
                url: asset.binary.package.link,
                dest: archive_path.clone(),
                sha1: None,
                sha256: asset.binary.package.checksum,
                size: asset.binary.package.size,
            },
            on_progress,
        )
        .await?;

    let target_dir = paths.java_dir().join(format!("temurin-{}", major_version));
    if target_dir.exists() {
        let _ = fs::remove_dir_all(&target_dir);
    }
    fs::create_dir_all(&target_dir)?;

    let archive_clone = archive_path.clone();
    let target_clone = target_dir.clone();
    tokio::task::spawn_blocking(move || extract_archive_safe(&archive_clone, &target_clone))
        .await
        .map_err(|e| AppError::Other(format!("Java extraction task failed: {}", e)))??;

    let _ = fs::remove_file(&archive_path);

    let mut found = Vec::new();
    collect_java_under(&target_dir, java_executable_name(), true, 4, &mut found);
    let (java_bin, _) = found.into_iter().next().ok_or_else(|| {
        AppError::Java(format!(
            "Java binary not found after extracting into {}",
            target_dir.display()
        ))
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(&java_bin) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = fs::set_permissions(&java_bin, perms);
        }
    }

    let runtime = inspect_java_binary(&java_bin, true)?;
    upsert_java_runtime(db, &runtime)?;
    Ok(runtime)
}

/// Safely extracts a `.zip` or `.tar.gz` archive with Zip Slip protection.
pub fn extract_archive_safe(archive_path: &Path, dest_dir: &Path) -> AppResult<()> {
    let name = archive_path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    if name.ends_with(".zip") {
        let file = File::open(archive_path)?;
        let mut archive = ZipArchive::new(file)?;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            let rel_path = sanitize_archive_path(entry.name())?;
            let out_path = dest_dir.join(rel_path);
            if entry.is_dir() {
                fs::create_dir_all(&out_path)?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut out_file = File::create(&out_path)?;
                io::copy(&mut entry, &mut out_file)?;
            }
        }
        Ok(())
    } else if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
        let file = File::open(archive_path)?;
        let gz = GzDecoder::new(file);
        let mut archive = Archive::new(gz);
        for entry_res in archive.entries()? {
            let mut entry = entry_res?;
            let raw_path = entry.path()?.to_string_lossy().to_string();
            let rel_path = sanitize_archive_path(&raw_path)?;
            let out_path = dest_dir.join(rel_path);
            if entry.header().entry_type().is_dir() {
                fs::create_dir_all(&out_path)?;
            } else if entry.header().entry_type().is_file() {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut out_file = File::create(&out_path)?;
                io::copy(&mut entry, &mut out_file)?;
            }
        }
        Ok(())
    } else {
        Err(AppError::Other(format!(
            "Unsupported Java archive format: {}",
            name
        )))
    }
}

/// Validates an archive entry path against Zip Slip (path traversal).
pub fn sanitize_archive_path(raw: &str) -> AppResult<PathBuf> {
    let normalized = raw.replace('\\', "/");
    let path = Path::new(&normalized);
    let mut clean = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::Security(format!(
                    "Zip Slip detected in archive entry: {}",
                    raw
                )));
            }
        }
    }
    Ok(clean)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_java_8_and_java_21_version_strings() {
        let j8 = r#"openjdk version "1.8.0_482"
OpenJDK Runtime Environment (Temurin)(build 1.8.0_482-b08)
OpenJDK 64-Bit Server VM (Temurin)(build 25.482-b08, mixed mode)"#;
        let (major, full, vendor, arch) = parse_java_version_output(j8).unwrap();
        assert_eq!(major, 8);
        assert_eq!(full, "1.8.0_482");
        assert_eq!(vendor.as_deref(), Some("Eclipse Adoptium"));
        assert_eq!(arch, "x64");

        let j21 = r#"openjdk version "21.0.6" 2025-01-21 LTS
OpenJDK Runtime Environment Temurin-21.0.6+7 (build 21.0.6+7-LTS)
OpenJDK 64-Bit Server VM Temurin-21.0.6+7 (build 21.0.6+7-LTS, mixed mode)"#;
        let (major, full, vendor, arch) = parse_java_version_output(j21).unwrap();
        assert_eq!(major, 21);
        assert_eq!(full, "21.0.6");
        assert_eq!(vendor.as_deref(), Some("Eclipse Adoptium"));
        assert_eq!(arch, "x64");
    }

    #[test]
    fn blocks_zip_slip_paths() {
        assert!(sanitize_archive_path("jdk-21/bin/java.exe").is_ok());
        assert!(sanitize_archive_path("../../evil.dll").is_err());
        assert!(sanitize_archive_path("/etc/passwd").is_err());
        assert!(sanitize_archive_path(r"..\outside.txt").is_err());
    }
}
