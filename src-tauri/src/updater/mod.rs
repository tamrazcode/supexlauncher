use std::path::PathBuf;
use std::process::Command;

use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::config::LauncherPaths;
use crate::downloader::{DownloadItem, Downloader, ProgressCallback};
use crate::error::{AppError, AppResult};

pub const GITHUB_REPO: &str = "tamrazcode/supexlauncher";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub body: String,
    pub html_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub published_at: Option<String>,
    pub is_direct_binary: bool,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

/// Compares two semver strings (with optional leading `v`). Returns true if `latest > current`.
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let parse = |s: &str| -> Vec<u64> {
        s.trim()
            .trim_start_matches(['v', 'V'])
            .split(['-', '+'])
            .next()
            .unwrap_or("")
            .split('.')
            .filter_map(|p| p.parse::<u64>().ok())
            .collect()
    };

    let c = parse(current);
    let l = parse(latest);
    let max_len = c.len().max(l.len());
    for i in 0..max_len {
        let cv = c.get(i).copied().unwrap_or(0);
        let lv = l.get(i).copied().unwrap_or(0);
        if lv > cv {
            return true;
        }
        if lv < cv {
            return false;
        }
    }
    false
}

/// Selects the best update asset: prefers direct `supex.exe` for zero-click silent self-replace,
/// falling back to `Supex-Setup.exe` if only installer is present.
fn select_platform_asset(assets: &[GitHubAsset]) -> Option<(&GitHubAsset, bool)> {
    if cfg!(windows) {
        if let Some(direct) = assets.iter().find(|a| {
            let n = a.name.to_lowercase();
            n == "supex.exe" || (n.ends_with(".exe") && !n.contains("setup"))
        }) {
            return Some((direct, true));
        }
        if let Some(setup) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".exe"))
        {
            return Some((setup, false));
        }
        assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".msi"))
            .map(|a| (a, false))
    } else if cfg!(target_os = "macos") {
        assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".dmg"))
            .map(|a| (a, false))
    } else {
        assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".appimage"))
            .map(|a| (a, true))
            .or_else(|| {
                assets
                    .iter()
                    .find(|a| a.name.to_lowercase().ends_with(".deb"))
                    .map(|a| (a, false))
            })
    }
}

pub async fn check_for_updates(client: &Client) -> AppResult<UpdateInfo> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let url = format!(
        "https://api.github.com/repos/{}/releases/latest",
        GITHUB_REPO
    );

    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            current_version: current_version.clone(),
            latest_version: current_version,
            has_update: false,
            release_name: String::new(),
            body: String::new(),
            html_url: format!("https://github.com/{}/releases", GITHUB_REPO),
            download_url: None,
            asset_name: None,
            asset_size: None,
            published_at: None,
            is_direct_binary: false,
        });
    }

    let release: GitHubRelease = resp.error_for_status()?.json().await?;
    let latest_clean = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let has_update = is_newer_version(&current_version, &latest_clean);
    let selected = select_platform_asset(&release.assets);

    Ok(UpdateInfo {
        current_version,
        latest_version: latest_clean,
        has_update,
        release_name: release.name.unwrap_or_else(|| release.tag_name.clone()),
        body: release.body.unwrap_or_default(),
        html_url: release.html_url,
        download_url: selected.map(|(a, _)| a.browser_download_url.clone()),
        asset_name: selected.map(|(a, _)| a.name.clone()),
        asset_size: selected.map(|(a, _)| a.size),
        published_at: release.published_at,
        is_direct_binary: selected.map(|(_, d)| d).unwrap_or(false),
    })
}

/// Downloads the update and applies it automatically without manual installer clicks:
/// - For direct `supex.exe`: spawns a hidden helper script that waits for exit, replaces the binary, and relaunches Supex.
/// - For installer fallback: launches the installer directly.
pub async fn download_and_install_update(
    app: &AppHandle,
    downloader: &Downloader,
    paths: &LauncherPaths,
    _info: UpdateInfo,
    on_progress: Option<ProgressCallback>,
) -> AppResult<PathBuf> {
    // Re-fetch latest release metadata right before downloading so stale UI-cached
    // asset sizes cannot trigger a false Size Mismatch error and we never trust arbitrary URLs.
    let info = check_for_updates(downloader.client()).await?;
    let download_url = info.download_url.ok_or_else(|| {
        AppError::NotFound(
            "No update binary found for this OS in the latest GitHub Release".into(),
        )
    })?;
    if !download_url.starts_with("https://github.com/tamrazcode/supexlauncher/releases/download/") {
        return Err(AppError::Security(
            "Refusing to download update from untrusted URL".into(),
        ));
    }
    let raw_name = if info.is_direct_binary {
        format!("supex-update-{}.exe", info.latest_version)
    } else {
        info.asset_name
            .unwrap_or_else(|| format!("Supex-{}-setup.exe", info.latest_version))
    };
    let file_name = std::path::Path::new(&raw_name)
        .file_name()
        .map(|n| n.to_string_lossy().replace(['/', '\\'], "_"))
        .filter(|n| !n.is_empty() && n != "." && n != "..")
        .unwrap_or_else(|| "supex-update.exe".to_string());
    let dest = paths.temp_dir().join(&file_name);

    downloader
        .download_single(
            "supex-self-update",
            &format!("Обновление Supex v{}", info.latest_version),
            "updating",
            DownloadItem {
                url: download_url,
                dest: dest.clone(),
                sha1: None,
                sha256: None,
                size: info.asset_size,
            },
            on_progress,
        )
        .await?;

    #[cfg(windows)]
    {
        if info.is_direct_binary {
            if let Ok(current_exe) = std::env::current_exe() {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                let pid = std::process::id();
                let src = dest.to_string_lossy().replace('\'', "''");
                let dst = current_exe.to_string_lossy().replace('\'', "''");
                let ps_script = format!(
                    "$p = {pid}; \
                     for ($i = 0; $i -lt 60; $i++) {{ \
                       if (-not (Get-Process -Id $p -ErrorAction SilentlyContinue)) {{ break }}; \
                       Start-Sleep -Milliseconds 250 \
                     }}; \
                     Start-Sleep -Milliseconds 300; \
                     for ($r = 0; $r -lt 10; $r++) {{ \
                       try {{ Move-Item -Force -Path '{src}' -Destination '{dst}' -ErrorAction Stop; break }} \
                       catch {{ Start-Sleep -Milliseconds 400 }} \
                     }}; \
                     Start-Process -FilePath '{dst}'",
                );
                Command::new("powershell")
                    .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_script])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()?;
                app.exit(0);
                return Ok(dest);
            }
        }
        Command::new(&dest).spawn()?;
    }

    #[cfg(target_os = "macos")]
    {
        let _ = app;
        Command::new("open").arg(&dest).spawn()?;
    }

    #[cfg(target_os = "linux")]
    {
        let _ = app;
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(&dest) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = std::fs::set_permissions(&dest, perms);
        }
        Command::new("xdg-open").arg(&dest).spawn()?;
    }

    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_correctly() {
        assert!(is_newer_version("0.1.0", "0.2.0"));
        assert!(is_newer_version("0.1.0", "v0.1.1"));
        assert!(is_newer_version("0.9.9", "1.0.0"));
        assert!(!is_newer_version("0.2.0", "0.2.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(is_newer_version("0.1.0", "v0.2.0-beta.1"));
    }
}
