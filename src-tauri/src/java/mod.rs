use std::collections::{HashMap, HashSet};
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

const MOJANG_JAVA_MANIFEST_URL: &str =
    "https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";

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

#[derive(Debug, Deserialize)]
struct AzulPackage {
    download_url: String,
    name: String,
    #[serde(default)]
    sha256_hash: Option<String>,
    #[serde(default)]
    java_version: Vec<u32>,
    #[serde(default)]
    crac_supported: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct MojangRuntimeEntry {
    manifest: MojangManifestRef,
    version: MojangRuntimeVersion,
}

#[derive(Debug, Deserialize)]
struct MojangManifestRef {
    url: String,
}

#[derive(Debug, Deserialize)]
struct MojangRuntimeVersion {
    name: String,
}

#[derive(Debug, Deserialize)]
struct MojangRuntimeFilesManifest {
    files: HashMap<String, MojangRuntimeFileNode>,
}

#[derive(Debug, Deserialize)]
struct MojangRuntimeFileNode {
    #[serde(rename = "type")]
    node_type: String,
    #[serde(default)]
    executable: bool,
    #[serde(default)]
    downloads: Option<MojangRuntimeDownloads>,
    #[serde(default)]
    target: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MojangRuntimeDownloads {
    raw: Option<MojangRuntimeDownloadInfo>,
}

#[derive(Debug, Deserialize)]
struct MojangRuntimeDownloadInfo {
    url: String,
    sha1: Option<String>,
    size: Option<u64>,
}

pub fn java_executable_name() -> &'static str {
    if cfg!(windows) {
        "java.exe"
    } else {
        "java"
    }
}

fn detect_vendor_from_text(text: &str) -> Option<String> {
    let lower = text.to_lowercase();
    if lower.contains("temurin") || lower.contains("adoptium") || lower.contains("adoptopenjdk") {
        Some("Eclipse Adoptium".to_string())
    } else if lower.contains("zulu") || lower.contains("azul") {
        Some("Azul Zulu".to_string())
    } else if lower.contains("corretto") || lower.contains("amazon") {
        Some("Amazon Corretto".to_string())
    } else if lower.contains("microsoft") {
        Some("Microsoft".to_string())
    } else if lower.contains("liberica") || lower.contains("bellsoft") {
        Some("BellSoft Liberica".to_string())
    } else if lower.contains("graalvm") || lower.contains("graal") {
        Some("GraalVM".to_string())
    } else if lower.contains("semeru") || lower.contains("openj9") || lower.contains("ibm") {
        Some("IBM Semeru".to_string())
    } else if lower.contains("sapmachine") || lower.contains("sap se") {
        Some("SAP SapMachine".to_string())
    } else if lower.contains("jetbrains") || lower.contains("jbr") {
        Some("JetBrains Runtime".to_string())
    } else if lower.contains("dragonwell") || lower.contains("alibaba") {
        Some("Alibaba Dragonwell".to_string())
    } else if lower.contains("kona") || lower.contains("tencent") {
        Some("Tencent Kona".to_string())
    } else if lower.contains("openlogic") {
        Some("OpenLogic".to_string())
    } else if lower.contains("red hat") || lower.contains("redhat") || lower.contains("mandrel") {
        Some("Red Hat".to_string())
    } else if lower.contains("oracle") || lower.contains("java(tm)") {
        Some("Oracle".to_string())
    } else if lower.contains("openjdk") {
        Some("OpenJDK".to_string())
    } else {
        None
    }
}

/// Reads optional `release` file in JDK/JRE root (`../release` relative to `bin/java`) for vendor & arch hints.
fn read_java_release_hints(java_path: &Path) -> (Option<String>, Option<String>) {
    let Some(root) = java_path.parent().and_then(|bin| bin.parent()) else {
        return (None, None);
    };
    let release_file = root.join("release");
    let Ok(content) = fs::read_to_string(release_file) else {
        return (None, None);
    };

    let mut implementor: Option<String> = None;
    let mut os_arch: Option<String> = None;

    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("IMPLEMENTOR=") {
            let clean = val.trim_matches('"').trim();
            if !clean.is_empty() {
                implementor = detect_vendor_from_text(clean).or_else(|| Some(clean.to_string()));
            }
        } else if let Some(val) = trimmed.strip_prefix("OS_ARCH=") {
            let clean = val.trim_matches('"').trim().to_lowercase();
            if clean.contains("aarch64") || clean.contains("arm64") {
                os_arch = Some("arm64".to_string());
            } else if clean.contains("amd64") || clean.contains("x86_64") || clean.contains("x64") {
                os_arch = Some("x64".to_string());
            } else if clean.contains("i386") || clean.contains("i586") || clean.contains("x86") {
                os_arch = Some("x86".to_string());
            }
        }
    }

    (implementor, os_arch)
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
    let vendor = detect_vendor_from_text(output);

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
    let clean = full_version.split(['-', '_', '+', 'u']).next()?;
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

    let (major_version, full_version, mut vendor, mut arch) =
        parse_java_version_output(&combined).ok_or_else(|| {
            AppError::Java(format!(
                "Could not parse java -version output from {}",
                java_path.display()
            ))
        })?;

    let canonical = fs::canonicalize(java_path).unwrap_or_else(|_| java_path.to_path_buf());
    // Strip Windows extended path prefix `\\?\` if present for cleaner display & compatibility
    let path_str = strip_win_verbatim(&canonical);

    let (rel_vendor, rel_arch) = read_java_release_hints(&canonical);
    if vendor.is_none() || vendor.as_deref() == Some("OpenJDK") {
        if let Some(rv) = rel_vendor {
            vendor = Some(rv);
        } else if let Some(pv) = detect_vendor_from_text(&path_str) {
            vendor = Some(pv);
        } else if path_str.to_lowercase().contains("runtime")
            && (path_str.to_lowercase().contains("minecraft")
                || path_str.to_lowercase().contains("mojang"))
        {
            vendor = Some("Mojang Runtime".to_string());
        }
    }
    if arch == "x86" {
        if let Some(ra) = rel_arch {
            arch = ra;
        }
    }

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

fn looks_like_java_dir_name(name: &str) -> bool {
    let l = name.to_lowercase();
    const KEYWORDS: &[&str] = &[
        "java",
        "jdk",
        "jre",
        "jbr",
        "jvm",
        "temurin",
        "adoptium",
        "adoptopenjdk",
        "zulu",
        "azul",
        "corretto",
        "amazon",
        "liberica",
        "bellsoft",
        "graal",
        "semeru",
        "openj9",
        "sapmachine",
        "openjdk",
        "oracle",
        "microsoft",
        "jetbrains",
        "dragonwell",
        "kona",
        "openlogic",
        "mandrel",
        "redhat",
        "runtime",
    ];
    KEYWORDS.iter().any(|k| l.contains(k))
}

/// Scans a container folder (e.g. `Program Files`, `%LOCALAPPDATA%\Programs`) smartly:
/// inspects any child that directly has `bin/java`, `jre/bin/java`, `jbr/bin/java`,
/// or whose name matches any known Java vendor/keyword.
fn smart_scan_container_dir(
    container: &Path,
    exe_name: &str,
    out: &mut Vec<(PathBuf, bool)>,
) {
    if !container.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(container) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let direct_bin = p.join("bin").join(exe_name);
        let jre_bin = p.join("jre").join("bin").join(exe_name);
        let jbr_bin = p.join("jbr").join("bin").join(exe_name);
        if direct_bin.is_file() {
            out.push((direct_bin, false));
        }
        if jre_bin.is_file() {
            out.push((jre_bin, false));
        }
        if jbr_bin.is_file() {
            out.push((jbr_bin, false));
        }
        if looks_like_java_dir_name(&name) {
            collect_java_under(&p, exe_name, false, 4, out);
        }
    }
}

#[cfg(windows)]
fn collect_java_from_windows_registry(exe_name: &str, out: &mut Vec<(PathBuf, bool)>) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let keys = [
        r"HKLM\SOFTWARE\JavaSoft",
        r"HKLM\SOFTWARE\WOW6432Node\JavaSoft",
        r"HKLM\SOFTWARE\Eclipse Adoptium",
        r"HKLM\SOFTWARE\AdoptOpenJDK",
        r"HKLM\SOFTWARE\Azul Systems",
        r"HKLM\SOFTWARE\BellSoft",
        r"HKLM\SOFTWARE\Microsoft\JDK",
        r"HKLM\SOFTWARE\Amazon\Corretto",
        r"HKLM\SOFTWARE\Semeru",
        r"HKLM\SOFTWARE\IBM\Semeru",
        r"HKLM\SOFTWARE\SAP\SapMachine",
        r"HKLM\SOFTWARE\OpenLogic",
        r"HKCU\SOFTWARE\JavaSoft",
        r"HKCU\SOFTWARE\Eclipse Adoptium",
    ];

    for key in keys {
        let Ok(output) = Command::new("reg")
            .args(["query", key, "/s"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            continue;
        };
        if !output.status.success() {
            continue;
        }
        let text = String::from_utf8_lossy(&output.stdout);
        for line in text.lines() {
            let trimmed = line.trim();
            if !(trimmed.contains("REG_SZ") || trimmed.contains("REG_EXPAND_SZ")) {
                continue;
            }
            let lower = trimmed.to_lowercase();
            if !(lower.starts_with("javahome")
                || lower.starts_with("path")
                || lower.starts_with("installationpath")
                || lower.starts_with("currentversion")
                || lower.starts_with("home"))
            {
                continue;
            }
            let val = if let Some((_, rhs)) = trimmed.split_once("REG_EXPAND_SZ") {
                rhs.trim()
            } else if let Some((_, rhs)) = trimmed.split_once("REG_SZ") {
                rhs.trim()
            } else {
                continue;
            };
            if val.len() < 3 || !val.contains('\\') {
                continue;
            }
            let base = PathBuf::from(val);
            let direct = base.join("bin").join(exe_name);
            if direct.is_file() {
                out.push((direct, false));
            } else if base.join(exe_name).is_file() {
                out.push((base.join(exe_name), false));
            } else if base.is_dir() {
                collect_java_under(&base, exe_name, false, 2, out);
            }
        }
    }
}

fn collect_java_from_which(exe_name: &str, out: &mut Vec<(PathBuf, bool)>) {
    #[cfg(windows)]
    let res = {
        use std::os::windows::process::CommandExt;
        Command::new("where")
            .arg(exe_name)
            .creation_flags(0x0800_0000)
            .output()
    };
    #[cfg(not(windows))]
    let res = Command::new("which").args(["-a", exe_name]).output();

    if let Ok(output) = res {
        if output.status.success() {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                let p = PathBuf::from(line.trim());
                if p.is_file() {
                    out.push((p, false));
                }
            }
        }
    }
}

/// Scans standard system locations, registry, all drives, version managers, other Minecraft launchers,
/// and launcher managed Java folder, verifies each binary in parallel, and updates SQLite.
pub fn detect_and_sync_java_runtimes(
    db: &Database,
    paths: &LauncherPaths,
) -> AppResult<Vec<JavaRuntime>> {
    let mut candidates: Vec<(PathBuf, bool)> = Vec::new();
    let exe_name = java_executable_name();

    // 1. Launcher-managed runtimes
    collect_java_under(&paths.java_dir(), exe_name, true, 4, &mut candidates);

    // 2. All JAVA / JDK / JRE / GRAALVM environment variables
    for (k, v) in std::env::vars() {
        let ku = k.to_uppercase();
        if ku.contains("JAVA") || ku.contains("JDK") || ku.contains("JRE") || ku.contains("GRAAL") {
            for part in std::env::split_paths(&v) {
                if part.is_file()
                    && part
                        .file_name()
                        .map(|n| n.to_string_lossy().eq_ignore_ascii_case(exe_name))
                        .unwrap_or(false)
                {
                    candidates.push((part, false));
                } else if part.is_dir() {
                    let direct = part.join("bin").join(exe_name);
                    if direct.is_file() {
                        candidates.push((direct, false));
                    } else if part.join(exe_name).is_file() {
                        candidates.push((part.join(exe_name), false));
                    }
                }
            }
        }
    }

    // 3. PATH entries & `where`/`which`
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let p = dir.join(exe_name);
            if p.is_file() {
                candidates.push((p, false));
            }
        }
    }
    collect_java_from_which(exe_name, &mut candidates);

    // 4. OS-specific comprehensive discovery
    #[cfg(windows)]
    {
        // 4a. Windows Registry (finds any vendor installed via MSI/EXE on any drive)
        collect_java_from_windows_registry(exe_name, &mut candidates);

        // 4b. All existing drives (C:\ .. Z:\): Program Files, Program Files (x86), and root Java dirs
        for drive_letter in b'C'..=b'Z' {
            let root = PathBuf::from(format!("{}:\\", drive_letter as char));
            if !root.is_dir() {
                continue;
            }
            smart_scan_container_dir(&root.join("Program Files"), exe_name, &mut candidates);
            smart_scan_container_dir(&root.join("Program Files (x86)"), exe_name, &mut candidates);

            // Root-level Java folders (e.g. D:\Java, D:\JDK, C:\jdk-21, etc.)
            if let Ok(entries) = fs::read_dir(&root) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if !p.is_dir() {
                        continue;
                    }
                    let name = entry.file_name().to_string_lossy().to_string();
                    if looks_like_java_dir_name(&name) {
                        collect_java_under(&p, exe_name, false, 3, &mut candidates);
                    }
                }
            }
        }

        // 4c. Scoop global
        smart_scan_container_dir(Path::new(r"C:\ProgramData\scoop\apps"), exe_name, &mut candidates);

        // 4d. User profile: IDEs, version managers, other launchers
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            let home = PathBuf::from(&user_profile);
            for rel in [
                ".jdks",
                r".gradle\jdks",
                r".sdkman\candidates\java",
                r".jabba\jdk",
                r".asdf\installs\java",
                r".mise\installs\java",
                r"curseforge\minecraft\Install\runtime",
                r".lunarclient\jre",
            ] {
                collect_java_under(&home.join(rel), exe_name, false, 5, &mut candidates);
            }
            smart_scan_container_dir(&home.join(r"scoop\apps"), exe_name, &mut candidates);
        }

        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let la = PathBuf::from(&local_app);
            smart_scan_container_dir(&la.join("Programs"), exe_name, &mut candidates);
            for rel in [
                r"Packages\Microsoft.4297127D64EC6_8wekyb3d8bbwe\LocalCache\Local\runtime",
                r"mise\installs\java",
                r"JetBrains\Toolbox\apps",
            ] {
                collect_java_under(&la.join(rel), exe_name, false, 5, &mut candidates);
            }
        }

        if let Ok(roaming_app) = std::env::var("APPDATA") {
            let ra = PathBuf::from(&roaming_app);
            for rel in [
                r".minecraft\runtime",
                r"ModrinthApp\meta\java_versions",
                r"com.modrinth.theseus\meta\java_versions",
                r"PrismLauncher\java",
                r"MultiMC\java",
                r"xmcl\java",
                r"ATLauncher\runtimes",
                r".tlauncher\jvms",
                r"Badlion Client\jre",
                r".feather\java",
            ] {
                collect_java_under(&ra.join(rel), exe_name, false, 5, &mut candidates);
            }
        }

        // Classic Win32 Minecraft Launcher runtime
        collect_java_under(
            Path::new(r"C:\Program Files (x86)\Minecraft Launcher\runtime"),
            exe_name,
            false,
            5,
            &mut candidates,
        );
    }

    #[cfg(target_os = "macos")]
    {
        for r in [
            "/Library/Java/JavaVirtualMachines",
            "/opt/homebrew/opt",
            "/usr/local/opt",
        ] {
            smart_scan_container_dir(Path::new(r), exe_name, &mut candidates);
            collect_java_under(Path::new(r), exe_name, false, 5, &mut candidates);
        }
        if let Ok(home) = std::env::var("HOME") {
            let h = PathBuf::from(home);
            for rel in [
                "Library/Java/JavaVirtualMachines",
                ".jdks",
                ".gradle/jdks",
                ".sdkman/candidates/java",
                ".jabba/jdk",
                ".asdf/installs/java",
                ".mise/installs/java",
                "Library/Application Support/minecraft/runtime",
                "Library/Application Support/ModrinthApp/meta/java_versions",
                "Library/Application Support/PrismLauncher/java",
            ] {
                collect_java_under(&h.join(rel), exe_name, false, 5, &mut candidates);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        for r in ["/usr/lib/jvm", "/usr/lib64/jvm", "/usr/lib/sdk", "/opt/jdk", "/opt/java", "/usr/java"] {
            collect_java_under(Path::new(r), exe_name, false, 4, &mut candidates);
        }
        smart_scan_container_dir(Path::new("/opt"), exe_name, &mut candidates);
        if let Ok(home) = std::env::var("HOME") {
            let h = PathBuf::from(home);
            for rel in [
                ".jdks",
                ".gradle/jdks",
                ".sdkman/candidates/java",
                ".jabba/jdk",
                ".asdf/installs/java",
                ".mise/installs/java",
                ".local/share/mise/installs/java",
                ".minecraft/runtime",
                ".local/share/PrismLauncher/java",
                ".config/ModrinthApp/meta/java_versions",
            ] {
                collect_java_under(&h.join(rel), exe_name, false, 5, &mut candidates);
            }
        }
    }

    // Deduplicate candidate paths before spawning `java -version`
    let mut seen_paths = HashSet::new();
    let mut unique_candidates: Vec<(PathBuf, bool)> = Vec::new();

    for (cand_path, is_managed) in candidates {
        // Ignore Windows Store shim `WindowsApps\java.exe` which opens MS Store or hangs
        let lower_raw = cand_path.to_string_lossy().to_lowercase();
        if lower_raw.contains("windowsapps") {
            continue;
        }
        let canonical = fs::canonicalize(&cand_path).unwrap_or(cand_path);
        let key = strip_win_verbatim(&canonical).to_lowercase();
        if seen_paths.insert(key) {
            unique_candidates.push((canonical, is_managed));
        }
    }

    // Inspect candidates in parallel (bounded chunks so we never spawn too many processes at once)
    let mut inspected: Vec<JavaRuntime> = Vec::new();
    for chunk in unique_candidates.chunks(8) {
        let batch: Vec<Option<JavaRuntime>> = std::thread::scope(|s| {
            let handles: Vec<_> = chunk
                .iter()
                .map(|(p, managed)| {
                    let p = p.clone();
                    let managed = *managed;
                    s.spawn(move || inspect_java_binary(&p, managed).ok())
                })
                .collect();
            handles
                .into_iter()
                .map(|h| h.join().ok().flatten())
                .collect()
        });
        for rt in batch.into_iter().flatten() {
            inspected.push(rt);
        }
    }

    for rt in &inspected {
        upsert_java_runtime(db, rt)?;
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
        // Don't recurse deeper into a JDK root's lib/jmods/include folders, except `jre/`
        let nested_jre = dir.join("jre").join("bin").join(exe_name);
        if nested_jre.is_file() {
            out.push((nested_jre, is_managed));
        }
        return;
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

fn preferred_arch_for_host() -> &'static str {
    match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86" => "x86",
        _ => "x64",
    }
}

/// Finds the best installed Java runtime matching `required_major`.
/// Prefers host-native 64-bit architecture, Supex-managed runtimes, and newer patch versions.
pub fn find_best_java_for_major(db: &Database, required_major: u32) -> AppResult<Option<JavaRuntime>> {
    let runtimes = list_java_runtimes(db)?;
    let target_arch = preferred_arch_for_host();

    let mut matching: Vec<JavaRuntime> = runtimes
        .into_iter()
        .filter(|r| r.major_version == required_major && Path::new(&r.path).is_file())
        .collect();

    if matching.is_empty() {
        return Ok(None);
    }

    matching.sort_by(|a, b| {
        let a_arch = a.arch == target_arch;
        let b_arch = b.arch == target_arch;
        b_arch
            .cmp(&a_arch)
            .then_with(|| (b.arch != "x86").cmp(&(a.arch != "x86")))
            .then_with(|| b.is_managed.cmp(&a.is_managed))
            .then_with(|| b.full_version.cmp(&a.full_version))
    });

    Ok(matching.into_iter().next())
}

/// Downloads and installs a Java runtime for `major_version` into `<DataRoot>/java/`.
/// Automatically falls back across 3 independent providers:
/// 1. Eclipse Adoptium Temurin (JRE -> JDK)
/// 2. Azul Zulu (JRE -> JDK, direct cdn.azul.com)
/// 3. Mojang Official Java Runtime (piston-data.mojang.com)
pub async fn install_adoptium_java(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    major_version: u32,
    on_progress: Option<ProgressCallback>,
) -> AppResult<JavaRuntime> {
    let mut errors: Vec<String> = Vec::new();

    // Provider 1: Eclipse Adoptium Temurin
    match try_install_adoptium(downloader, db, paths, major_version, on_progress.clone()).await {
        Ok(rt) => return Ok(rt),
        Err(AppError::Cancelled) => return Err(AppError::Cancelled),
        Err(err) => {
            tracing::warn!(major_version, error = %err, "Adoptium Java install failed, falling back to Azul Zulu");
            errors.push(format!("Adoptium: {}", err));
        }
    }

    // Provider 2: Azul Zulu (independent CDN, does not rely on GitHub Releases)
    match try_install_azul_zulu(downloader, db, paths, major_version, on_progress.clone()).await {
        Ok(rt) => return Ok(rt),
        Err(AppError::Cancelled) => return Err(AppError::Cancelled),
        Err(err) => {
            tracing::warn!(major_version, error = %err, "Azul Zulu Java install failed, falling back to Mojang Runtime");
            errors.push(format!("Azul Zulu: {}", err));
        }
    }

    // Provider 3: Mojang Official Java Runtime (piston-data.mojang.com)
    match try_install_mojang_runtime(downloader, db, paths, major_version, on_progress).await {
        Ok(rt) => return Ok(rt),
        Err(AppError::Cancelled) => return Err(AppError::Cancelled),
        Err(err) => {
            tracing::warn!(major_version, error = %err, "Mojang Java runtime install failed");
            errors.push(format!("Mojang: {}", err));
        }
    }

    Err(AppError::Java(format!(
        "Failed to download Java {} from all providers ({})",
        major_version,
        errors.join(" | ")
    )))
}

async fn try_install_adoptium(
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

    let mut assets: Vec<AdoptiumAsset> = Vec::new();
    let mut last_api_err: Option<String> = None;

    for image_type in ["jre", "jdk"] {
        let url = format!(
            "https://api.adoptium.net/v3/assets/latest/{}/hotspot?os={}&architecture={}&image_type={}",
            major_version, os, arch, image_type
        );
        match downloader.fetch_bytes_resilient(&url).await {
            Ok(bytes) => match serde_json::from_slice::<Vec<AdoptiumAsset>>(&bytes) {
                Ok(parsed) if !parsed.is_empty() => {
                    assets = parsed;
                    break;
                }
                Ok(_) => {
                    last_api_err = Some(format!("empty {} asset list", image_type));
                }
                Err(e) => {
                    let snippet = String::from_utf8_lossy(&bytes[..bytes.len().min(160)]);
                    last_api_err = Some(format!(
                        "invalid JSON for {}: {} (body: {})",
                        image_type,
                        e,
                        snippet.replace('\n', " ")
                    ));
                }
            },
            Err(e) => {
                last_api_err = Some(e.to_string());
            }
        }
    }

    let asset = assets.into_iter().next().ok_or_else(|| {
        AppError::Java(format!(
            "No Adoptium Temurin build found for Java {} ({}/{}): {}",
            major_version,
            os,
            arch,
            last_api_err.unwrap_or_else(|| "unknown error".into())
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

    extract_and_register_java(
        db,
        paths,
        &archive_path,
        &format!("temurin-{}", major_version),
    )
    .await
}

async fn try_install_azul_zulu(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    major_version: u32,
    on_progress: Option<ProgressCallback>,
) -> AppResult<JavaRuntime> {
    let (os, archive_type) = match std::env::consts::OS {
        "windows" => ("windows", "zip"),
        "macos" => ("macos", "tar.gz"),
        _ => ("linux", "tar.gz"),
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm",
        "x86" => "x86",
        _ => "x64",
    };

    let mut chosen: Option<AzulPackage> = None;
    let mut last_api_err: Option<String> = None;

    for pkg_type in ["jre", "jdk"] {
        let url = format!(
            "https://api.azul.com/metadata/v1/zulu/packages/?java_version={}&os={}&arch={}&archive_type={}&java_package_type={}&latest=true&release_status=ga&javafx_bundled=false",
            major_version, os, arch, archive_type, pkg_type
        );
        match downloader.fetch_bytes_resilient(&url).await {
            Ok(bytes) => match serde_json::from_slice::<Vec<AzulPackage>>(&bytes) {
                Ok(mut parsed) if !parsed.is_empty() => {
                    // Prefer standard non-CRaC builds first
                    parsed.sort_by_key(|p| {
                        let is_crac = p.crac_supported.unwrap_or(false)
                            || p.name.to_lowercase().contains("-crac-");
                        is_crac
                    });
                    chosen = parsed.into_iter().next();
                    break;
                }
                Ok(_) => {
                    last_api_err = Some(format!("empty {} list", pkg_type));
                }
                Err(e) => {
                    last_api_err = Some(format!("invalid JSON for {}: {}", pkg_type, e));
                }
            },
            Err(e) => {
                last_api_err = Some(e.to_string());
            }
        }
    }

    let pkg = chosen.ok_or_else(|| {
        AppError::Java(format!(
            "No Azul Zulu build found for Java {} ({}/{}): {}",
            major_version,
            os,
            arch,
            last_api_err.unwrap_or_else(|| "unknown error".into())
        ))
    })?;

    let ver_label = if pkg.java_version.is_empty() {
        "Zulu".to_string()
    } else {
        format!(
            "Zulu {}",
            pkg.java_version
                .iter()
                .map(|n| n.to_string())
                .collect::<Vec<_>>()
                .join(".")
        )
    };
    let archive_path = paths.temp_dir().join(&pkg.name);
    let task_id = format!("java-install-{}", major_version);
    let title = format!("Java {} ({})", major_version, ver_label);

    downloader
        .download_single(
            &task_id,
            &title,
            "downloading",
            DownloadItem {
                url: pkg.download_url,
                dest: archive_path.clone(),
                sha1: None,
                sha256: pkg.sha256_hash,
                size: None,
            },
            on_progress,
        )
        .await?;

    extract_and_register_java(
        db,
        paths,
        &archive_path,
        &format!("zulu-{}", major_version),
    )
    .await
}

async fn try_install_mojang_runtime(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    major_version: u32,
    on_progress: Option<ProgressCallback>,
) -> AppResult<JavaRuntime> {
    let platform_key = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "aarch64") => "windows-arm64",
        ("windows", "x86") => "windows-x86",
        ("windows", _) => "windows-x64",
        ("macos", "aarch64") => "mac-os-arm64",
        ("macos", _) => "mac-os",
        (_, "x86") => "linux-i386",
        _ => "linux",
    };

    let raw_all = downloader
        .fetch_bytes_resilient(MOJANG_JAVA_MANIFEST_URL)
        .await?;
    let all_platforms: HashMap<String, HashMap<String, Vec<MojangRuntimeEntry>>> =
        serde_json::from_slice(&raw_all)?;

    let components = all_platforms.get(platform_key).ok_or_else(|| {
        AppError::Java(format!("Mojang runtime platform {} not found", platform_key))
    })?;

    // Find a component whose version matches `major_version`
    let preferred_names: &[&str] = match major_version {
        8 => &["jre-legacy"],
        16 => &["java-runtime-alpha"],
        17 => &["java-runtime-gamma", "java-runtime-beta"],
        21 => &["java-runtime-delta"],
        25 => &["java-runtime-epsilon"],
        _ => &[],
    };

    let mut selected_entry: Option<&MojangRuntimeEntry> = None;
    for name in preferred_names {
        if let Some(entry) = components.get(*name).and_then(|v| v.first()) {
            selected_entry = Some(entry);
            break;
        }
    }
    if selected_entry.is_none() {
        for entries in components.values() {
            if let Some(entry) = entries.first() {
                if parse_major_version(&entry.version.name) == Some(major_version) {
                    selected_entry = Some(entry);
                    break;
                }
            }
        }
    }

    let entry = selected_entry.ok_or_else(|| {
        AppError::Java(format!(
            "No Mojang runtime available for Java {} on {}",
            major_version, platform_key
        ))
    })?;

    let raw_manifest = downloader.fetch_bytes_resilient(&entry.manifest.url).await?;
    let manifest: MojangRuntimeFilesManifest = serde_json::from_slice(&raw_manifest)?;

    let target_dir = paths.java_dir().join(format!("mojang-{}", major_version));
    if target_dir.exists() {
        let _ = fs::remove_dir_all(&target_dir);
    }
    fs::create_dir_all(&target_dir)?;

    let mut download_items: Vec<DownloadItem> = Vec::new();
    let mut executable_paths: Vec<PathBuf> = Vec::new();
    let mut symlinks: Vec<(PathBuf, String)> = Vec::new();

    for (rel_str, node) in &manifest.files {
        let safe_rel = sanitize_archive_path(rel_str)?;
        let out_path = target_dir.join(safe_rel);
        match node.node_type.as_str() {
            "directory" => {
                fs::create_dir_all(&out_path)?;
            }
            "file" => {
                if let Some(raw) = node.downloads.as_ref().and_then(|d| d.raw.as_ref()) {
                    download_items.push(DownloadItem {
                        url: raw.url.clone(),
                        dest: out_path.clone(),
                        sha1: raw.sha1.clone(),
                        sha256: None,
                        size: raw.size,
                    });
                    if node.executable {
                        executable_paths.push(out_path);
                    }
                }
            }
            "link" => {
                if let Some(target) = &node.target {
                    symlinks.push((out_path, target.clone()));
                }
            }
            _ => {}
        }
    }

    let task_id = format!("java-install-{}", major_version);
    let title = format!("Java {} (Mojang {})", major_version, entry.version.name);
    downloader
        .download_batch(&task_id, &title, "downloading", download_items, 8, on_progress)
        .await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::{symlink, PermissionsExt};
        for (link_path, target) in symlinks {
            if let Some(parent) = link_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = symlink(target, link_path);
        }
        for exec_path in executable_paths {
            if let Ok(meta) = fs::metadata(&exec_path) {
                let mut perms = meta.permissions();
                perms.set_mode(0o755);
                let _ = fs::set_permissions(&exec_path, perms);
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = (symlinks, executable_paths);
    }

    let mut found = Vec::new();
    collect_java_under(&target_dir, java_executable_name(), true, 4, &mut found);
    let (java_bin, _) = found.into_iter().next().ok_or_else(|| {
        AppError::Java(format!(
            "Java binary not found after installing Mojang runtime into {}",
            target_dir.display()
        ))
    })?;

    let runtime = inspect_java_binary(&java_bin, true)?;
    upsert_java_runtime(db, &runtime)?;
    Ok(runtime)
}

async fn extract_and_register_java(
    db: &Database,
    paths: &LauncherPaths,
    archive_path: &Path,
    folder_name: &str,
) -> AppResult<JavaRuntime> {
    let target_dir = paths.java_dir().join(folder_name);
    if target_dir.exists() {
        let _ = fs::remove_dir_all(&target_dir);
    }
    fs::create_dir_all(&target_dir)?;

    let archive_clone = archive_path.to_path_buf();
    let target_clone = target_dir.clone();
    tokio::task::spawn_blocking(move || extract_archive_safe(&archive_clone, &target_clone))
        .await
        .map_err(|e| AppError::Other(format!("Java extraction task failed: {}", e)))??;

    let _ = fs::remove_file(archive_path);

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

        let j25_zulu = r#"openjdk version "25.0.5" 2026-10-20
OpenJDK Runtime Environment Zulu25.38+201-CA (build 25.0.5+2)
OpenJDK 64-Bit Server VM Zulu25.38+201-CA (build 25.0.5+2, mixed mode, sharing)"#;
        let (major, full, vendor, arch) = parse_java_version_output(j25_zulu).unwrap();
        assert_eq!(major, 25);
        assert_eq!(full, "25.0.5");
        assert_eq!(vendor.as_deref(), Some("Azul Zulu"));
        assert_eq!(arch, "x64");

        assert_eq!(parse_major_version("8u51-cacert462b08"), Some(8));
        assert_eq!(parse_major_version("25.0.5.1-1"), Some(25));
    }

    #[test]
    fn blocks_zip_slip_paths() {
        assert!(sanitize_archive_path("jdk-21/bin/java.exe").is_ok());
        assert!(sanitize_archive_path("../../evil.dll").is_err());
        assert!(sanitize_archive_path("/etc/passwd").is_err());
        assert!(sanitize_archive_path(r"..\outside.txt").is_err());
    }
}
