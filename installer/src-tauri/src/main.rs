#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

use futures_util::StreamExt;
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

const GITHUB_LATEST_API: &str =
    "https://api.github.com/repos/tamrazcode/supexlauncher/releases/latest";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct JavaCheckSummary {
    has_java_8: bool,
    has_java_17: bool,
    has_java_21: bool,
    found_versions: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallProgress {
    stage: String,
    percent: u8,
    detail: String,
}

#[derive(Debug, Deserialize)]
struct ReleasePayload {
    tag_name: String,
    #[serde(default)]
    assets: Vec<ReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct ReleaseAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[tauri::command]
fn get_default_install_dir() -> String {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        PathBuf::from(local)
            .join("Programs")
            .join("Supex")
            .to_string_lossy()
            .to_string()
    } else {
        r"C:\Program Files\Supex".to_string()
    }
}

#[tauri::command]
fn browse_install_dir(initial: String) -> Option<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let escaped = initial.replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms; \
             $f = New-Object System.Windows.Forms.FolderBrowserDialog; \
             $f.Description = 'Выберите папку установки Supex Launcher'; \
             if (Test-Path '{}') {{ $f.SelectedPath = '{}' }}; \
             if ($f.ShowDialog() -eq 'OK') {{ Write-Output $f.SelectedPath }}",
            escaped, escaped
        );
        let out = Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;
        let selected = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if selected.is_empty() {
            None
        } else {
            Some(selected)
        }
    }
    #[cfg(not(windows))]
    {
        let _ = initial;
        None
    }
}

#[tauri::command]
fn check_system_java() -> JavaCheckSummary {
    let mut candidates = Vec::new();
    let exe = if cfg!(windows) { "java.exe" } else { "java" };

    if let Ok(jh) = std::env::var("JAVA_HOME") {
        let f = PathBuf::from(jh).join("bin").join(exe);
        if f.is_file() {
            candidates.push(f);
        }
    }
    if let Ok(p) = std::env::var("PATH") {
        for dir in std::env::split_paths(&p) {
            let f = dir.join(exe);
            if f.is_file() {
                candidates.push(f);
            }
        }
    }
    #[cfg(windows)]
    {
        for root in [
            r"C:\Program Files\Java",
            r"C:\Program Files\Eclipse Adoptium",
            r"C:\Program Files\AdoptOpenJDK",
            r"C:\Program Files\Zulu",
            r"C:\Program Files\Microsoft",
            r"C:\Program Files\BellSoft",
            r"C:\Program Files\Amazon Corretto",
            r"C:\Program Files\GraalVM",
            r"C:\Program Files\Semeru",
            r"C:\Program Files\SapMachine",
            r"C:\Program Files (x86)\Java",
        ] {
            collect_java(Path::new(root), exe, 3, &mut candidates);
        }
        if let Ok(up) = std::env::var("USERPROFILE") {
            collect_java(&PathBuf::from(up).join(".jdks"), exe, 4, &mut candidates);
        }
    }

    let ver_re = Regex::new(r#"version\s+"([^"]+)""#).unwrap();
    let mut has_8 = false;
    let mut has_17 = false;
    let mut has_21 = false;
    let mut found = Vec::new();

    for cand in candidates {
        let mut cmd = Command::new(&cand);
        cmd.arg("-version");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        if let Ok(out) = cmd.output() {
            let text = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            if let Some(cap) = ver_re.captures(&text).and_then(|c| c.get(1)) {
                let v = cap.as_str().to_string();
                let major: u32 = {
                    let clean = v.split(['-', '_', '+']).next().unwrap_or("");
                    let parts: Vec<&str> = clean.split('.').collect();
                    let first: u32 = parts.first().and_then(|s| s.parse().ok()).unwrap_or(0);
                    if first == 1 {
                        parts.get(1).and_then(|s| s.parse().ok()).unwrap_or(0)
                    } else {
                        first
                    }
                };
                if major == 8 {
                    has_8 = true;
                } else if major == 17 {
                    has_17 = true;
                } else if major == 21 {
                    has_21 = true;
                }
                if !found.contains(&v) {
                    found.push(v);
                }
            }
        }
    }

    JavaCheckSummary {
        has_java_8: has_8,
        has_java_17: has_17,
        has_java_21: has_21,
        found_versions: found,
    }
}

fn collect_java(dir: &Path, exe: &str, depth: usize, out: &mut Vec<PathBuf>) {
    if !dir.is_dir() || depth == 0 {
        return;
    }
    let bin = dir.join("bin").join(exe);
    if bin.is_file() {
        out.push(bin);
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.path().is_dir() {
                collect_java(&e.path(), exe, depth - 1, out);
            }
        }
    }
}

#[tauri::command]
async fn run_install(
    app: AppHandle,
    install_dir: String,
    desktop_shortcut: bool,
    start_menu_shortcut: bool,
) -> Result<String, String> {
    let emit = |stage: &str, percent: u8, detail: &str| {
        let _ = app.emit(
            "install://progress",
            InstallProgress {
                stage: stage.to_string(),
                percent,
                detail: detail.to_string(),
            },
        );
    };

    let target_dir = PathBuf::from(&install_dir);
    fs::create_dir_all(&target_dir).map_err(|e| format!("Не удалось создать папку: {}", e))?;
    let target_exe = target_dir.join("supex.exe");

    // Check if a local supex.exe sits beside the installer (offline bundle), otherwise fetch from GitHub Releases
    let local_payload = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("supex.exe")))
        .filter(|p| p.is_file());

    let mut installed_version = env!("CARGO_PKG_VERSION").to_string();

    if let Some(src_exe) = local_payload {
        emit("copying", 45, "Копирование файлов Supex...");
        fs::copy(&src_exe, &target_exe).map_err(|e| format!("Ошибка копирования: {}", e))?;
        emit("copying", 80, "Файлы скопированы");
    } else {
        emit("fetching", 10, "Поиск последнего релиза на GitHub...");
        let client = Client::builder()
            .user_agent("Supex-Setup/0.1.0")
            .build()
            .map_err(|e| e.to_string())?;

        let resp = client
            .get(GITHUB_LATEST_API)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Ошибка соединения с GitHub: {}", e))?;

        if !resp.status().is_success() {
            return Err("На GitHub ещё не опубликован релиз Supex. Создайте тег v0.1.0 или положите supex.exe рядом с установщиком.".into());
        }

        let release: ReleasePayload = resp.json().await.map_err(|e| e.to_string())?;
        installed_version = release.tag_name.trim_start_matches('v').to_string();

        let asset = release
            .assets
            .iter()
            .find(|a| {
                let n = a.name.to_lowercase();
                n == "supex.exe" || (n.ends_with(".exe") && !n.contains("setup"))
            })
            .ok_or_else(|| "В последнем релизе GitHub не найден файл supex.exe".to_string())?;

        emit(
            "downloading",
            15,
            &format!("Скачивание Supex v{}...", installed_version),
        );

        let dl_resp = client
            .get(&asset.browser_download_url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?;

        let total = asset.size.max(1);
        let mut downloaded: u64 = 0;
        let mut stream = dl_resp.bytes_stream();
        let mut file = File::create(&target_exe).map_err(|e| e.to_string())?;

        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| e.to_string())?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            downloaded += bytes.len() as u64;
            let pct = 15 + ((downloaded * 65) / total).min(65) as u8;
            emit(
                "downloading",
                pct,
                &format!(
                    "Загружено {:.1} / {:.1} МБ",
                    downloaded as f64 / 1_048_576.0,
                    total as f64 / 1_048_576.0
                ),
            );
        }
        file.flush().map_err(|e| e.to_string())?;
    }

    emit("shortcuts", 88, "Создание ярлыков и регистрация в Windows...");
    #[cfg(windows)]
    {
        create_windows_shortcuts_and_registry(
            &target_exe,
            &target_dir,
            &installed_version,
            desktop_shortcut,
            start_menu_shortcut,
        );
    }

    emit("done", 100, "Установка Supex завершена!");
    Ok(target_exe.to_string_lossy().to_string())
}

#[cfg(windows)]
fn create_windows_shortcuts_and_registry(
    exe_path: &Path,
    install_dir: &Path,
    version: &str,
    desktop: bool,
    start_menu: bool,
) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let exe_s = exe_path.to_string_lossy().replace('\'', "''");
    let dir_s = install_dir.to_string_lossy().replace('\'', "''");
    // Dedicated .ico in the install folder: Explorer caches icons by path, so
    // pointing shortcuts at a new file reliably replaces the old cached icon.
    let icon_path = install_dir.join("supex.ico");
    let _ = fs::write(&icon_path, include_bytes!("../icons/icon.ico"));
    let icon_s = icon_path.to_string_lossy().replace('\'', "''");

    let mut script = String::from("$ws = New-Object -ComObject WScript.Shell; ");
    if desktop {
        script.push_str(&format!(
            "$d = [Environment]::GetFolderPath('Desktop'); \
             $s = $ws.CreateShortcut((Join-Path $d 'Supex.lnk')); \
             $s.TargetPath = '{}'; $s.WorkingDirectory = '{}'; $s.IconLocation = '{},0'; $s.Save(); ",
            exe_s, dir_s, icon_s
        ));
    }
    if start_menu {
        script.push_str(&format!(
            "$sm = [Environment]::GetFolderPath('Programs'); \
             $s2 = $ws.CreateShortcut((Join-Path $sm 'Supex.lnk')); \
             $s2.TargetPath = '{}'; $s2.WorkingDirectory = '{}'; $s2.IconLocation = '{},0'; $s2.Save(); ",
            exe_s, dir_s, icon_s
        ));
    }

    // Multilingual windowed uninstaller (WinForms) with a "delete app data" checkbox.
    let uninstall_ps1 = install_dir.join("uninstall.ps1");
    let _ = fs::write(&uninstall_ps1, include_str!("../../uninstaller.ps1"));
    let uninstall_cmd = format!(
        "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"{}\"",
        uninstall_ps1.to_string_lossy()
    );
    let uninstall_cmd_esc = uninstall_cmd.replace('\'', "''");
    let quiet_cmd_esc = format!("{} -Quiet", uninstall_cmd_esc);
    let version_esc = version.replace('\'', "''");
    let size_kb = fs::metadata(exe_path).map(|m| m.len() / 1024).unwrap_or(20480);

    // Register in HKCU Uninstall for Windows Settings -> Installed Apps & Control Panel
    script.push_str(&format!(
        "$k = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SupexLauncher'; \
         New-Item -Path $k -Force | Out-Null; \
         Set-ItemProperty -Path $k -Name 'DisplayName' -Value 'Supex Launcher'; \
         Set-ItemProperty -Path $k -Name 'DisplayVersion' -Value '{}'; \
         Set-ItemProperty -Path $k -Name 'Publisher' -Value 'Supex Team'; \
         Set-ItemProperty -Path $k -Name 'InstallLocation' -Value '{}'; \
         Set-ItemProperty -Path $k -Name 'DisplayIcon' -Value '{},0'; \
         Set-ItemProperty -Path $k -Name 'UninstallString' -Value '{}'; \
         Set-ItemProperty -Path $k -Name 'QuietUninstallString' -Value '{}'; \
         Set-ItemProperty -Path $k -Name 'NoModify' -Type DWord -Value 1; \
         Set-ItemProperty -Path $k -Name 'NoRepair' -Type DWord -Value 1; \
         Set-ItemProperty -Path $k -Name 'EstimatedSize' -Type DWord -Value {}; \
         Start-Process ie4uinit.exe -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue;",
        version_esc, dir_s, icon_s, uninstall_cmd_esc, quiet_cmd_esc, size_kb
    ));

    let _ = Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

#[tauri::command]
fn launch_installed_supex(exe_path: String) -> Result<(), String> {
    Command::new(&exe_path)
        .spawn()
        .map_err(|e| format!("Не удалось запустить Supex: {}", e))?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_default_install_dir,
            browse_install_dir,
            check_system_java,
            run_install,
            launch_installed_supex
        ])
        .run(tauri::generate_context!())
        .expect("error while running Supex Setup");
}
