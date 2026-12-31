use std::collections::BTreeMap;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use zip::{write::SimpleFileOptions, ZipWriter};

use crate::config::{atomic_write, LauncherPaths};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldInfo {
    pub folder_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub last_modified: i64,
    pub icon_data_url: Option<String>,
    pub datapacks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotInfo {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_at: i64,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalScreenshotInfo {
    pub instance_id: String,
    pub instance_name: String,
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_at: i64,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerPingResult {
    pub address: String,
    pub online: bool,
    pub motd: String,
    pub version_name: Option<String>,
    pub players_online: Option<u64>,
    pub players_max: Option<u64>,
    pub latency_ms: Option<u64>,
}

fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                total += dir_size(&p);
            } else if let Ok(m) = e.metadata() {
                total += m.len();
            }
        }
    }
    total
}

pub fn list_worlds(instance_dir: &Path) -> AppResult<Vec<WorldInfo>> {
    let saves_dir = instance_dir.join("saves");
    if !saves_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut out = Vec::new();
    for entry in fs::read_dir(&saves_dir)?.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let folder_name = entry.file_name().to_string_lossy().to_string();
        let last_modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let icon_path = path.join("icon.png");
        let icon_data_url = if icon_path.is_file() {
            fs::read(&icon_path)
                .ok()
                .map(|b| format!("data:image/png;base64,{}", BASE64.encode(b)))
        } else {
            None
        };

        let mut datapacks = Vec::new();
        let dp_dir = path.join("datapacks");
        if dp_dir.is_dir() {
            if let Ok(dp_entries) = fs::read_dir(&dp_dir) {
                for dp in dp_entries.flatten() {
                    datapacks.push(dp.file_name().to_string_lossy().to_string());
                }
            }
        }

        out.push(WorldInfo {
            folder_name,
            path: path.to_string_lossy().to_string(),
            size_bytes: dir_size(&path),
            last_modified,
            icon_data_url,
            datapacks,
        });
    }

    out.sort_by(|a, b| b.last_modified.cmp(&a.last_modified));
    Ok(out)
}

pub fn backup_world(instance_dir: &Path, folder_name: &str) -> AppResult<String> {
    if folder_name.contains("..") || folder_name.contains('/') || folder_name.contains('\\') {
        return Err(AppError::Security("Invalid world folder name".into()));
    }
    let world_dir = instance_dir.join("saves").join(folder_name);
    if !world_dir.is_dir() {
        return Err(AppError::NotFound("World folder not found".into()));
    }

    let backups_dir = instance_dir.join("backups");
    fs::create_dir_all(&backups_dir)?;
    let ts = Utc::now().format("%Y%m%d-%H%M%S");
    let zip_path = backups_dir.join(format!("{}-{}.zip", folder_name, ts));

    let file = File::create(&zip_path)?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    zip_dir_recursive(&mut zip, &world_dir, folder_name, opts)?;
    zip.finish()?;

    Ok(zip_path.to_string_lossy().to_string())
}

fn zip_dir_recursive(
    zip: &mut ZipWriter<File>,
    dir: &Path,
    prefix: &str,
    opts: SimpleFileOptions,
) -> AppResult<()> {
    for entry in fs::read_dir(dir)?.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let entry_path = format!("{}/{}", prefix, name);
        if p.is_dir() {
            zip_dir_recursive(zip, &p, &entry_path, opts)?;
        } else if p.is_file() {
            zip.start_file(&entry_path, opts)?;
            let mut f = File::open(&p)?;
            std::io::copy(&mut f, zip)?;
        }
    }
    Ok(())
}

pub fn delete_world(instance_dir: &Path, folder_name: &str) -> AppResult<()> {
    if folder_name.contains("..") || folder_name.contains('/') || folder_name.contains('\\') {
        return Err(AppError::Security("Invalid world folder name".into()));
    }
    let world_dir = instance_dir.join("saves").join(folder_name);
    if world_dir.is_dir() {
        fs::remove_dir_all(&world_dir)?;
    }
    Ok(())
}

pub fn list_screenshots(instance_dir: &Path) -> AppResult<Vec<ScreenshotInfo>> {
    let dir = instance_dir.join("screenshots");
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(&dir)?.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.to_lowercase().ends_with(".png") {
            continue;
        }
        let meta = entry.metadata()?;
        let modified_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let Ok(bytes) = fs::read(&p) else {
            continue;
        };
        out.push(ScreenshotInfo {
            file_name: name,
            path: p.to_string_lossy().to_string(),
            size_bytes: meta.len(),
            modified_at,
            data_url: format!("data:image/png;base64,{}", BASE64.encode(bytes)),
        });
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(out)
}

pub fn list_all_screenshots(
    instances: &[crate::instances::Instance],
) -> AppResult<Vec<GlobalScreenshotInfo>> {
    let mut out = Vec::new();
    for inst in instances {
        let dir = PathBuf::from(&inst.dir_path).join("screenshots");
        if !dir.is_dir() {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.to_lowercase().ends_with(".png") {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let modified_at = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let Ok(bytes) = fs::read(&p) else {
                continue;
            };
            out.push(GlobalScreenshotInfo {
                instance_id: inst.id.clone(),
                instance_name: inst.name.clone(),
                file_name: name,
                path: p.to_string_lossy().to_string(),
                size_bytes: meta.len(),
                modified_at,
                data_url: format!("data:image/png;base64,{}", BASE64.encode(bytes)),
            });
        }
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(out)
}

fn validate_screenshot_path(paths: &LauncherPaths, path_str: &str) -> AppResult<PathBuf> {
    let p = Path::new(path_str);
    if !p.is_file() {
        return Err(AppError::NotFound("Screenshot file not found".into()));
    }
    let canon_target = fs::canonicalize(p)?;
    let canon_root = fs::canonicalize(paths.instances_dir())?;
    if !canon_target.starts_with(&canon_root) {
        return Err(AppError::Security(
            "Screenshot must reside inside the Supex instances directory".into(),
        ));
    }
    let ext = canon_target
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase());
    if !matches!(ext.as_deref(), Some("png") | Some("jpg") | Some("jpeg") | Some("webp")) {
        return Err(AppError::Security("Only image files are allowed".into()));
    }
    const MAX_SCREENSHOT_BYTES: u64 = 50 * 1024 * 1024;
    if fs::metadata(&canon_target)?.len() > MAX_SCREENSHOT_BYTES {
        return Err(AppError::Validation("Screenshot is too large (max 50 MB)".into()));
    }
    Ok(canon_target)
}

pub fn copy_image_to_clipboard(paths: &LauncherPaths, path_str: &str) -> AppResult<()> {
    let canon = validate_screenshot_path(paths, path_str)?;
    let safe_str = canon.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let esc = safe_str.replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms; \
             Add-Type -AssemblyName System.Drawing; \
             $img = [System.Drawing.Image]::FromFile('{}'); \
             [System.Windows.Forms.Clipboard]::SetImage($img); \
             $img.Dispose()",
            esc
        );
        let status = std::process::Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .status()?;
        if !status.success() {
            return Err(AppError::Other(
                "Не удалось скопировать изображение в буфер обмена".into(),
            ));
        }
    }
    #[cfg(not(windows))]
    {
        let _ = safe_str;
    }
    Ok(())
}

pub async fn upload_screenshot_to_catbox(
    paths: &LauncherPaths,
    client: &reqwest::Client,
    path_str: &str,
) -> AppResult<String> {
    let p = validate_screenshot_path(paths, path_str)?;
    let file_name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "screenshot.png".to_string());
    let bytes = fs::read(&p)?;

    // 1. Primary: freeimage.host (direct CDN https://iili.io/... works globally without VPN)
    if let Ok(part) = reqwest::multipart::Part::bytes(bytes.clone())
        .file_name(file_name.clone())
        .mime_str("image/png")
    {
        let form = reqwest::multipart::Form::new()
            .text("key", "6d207e02198a847aa98d0a2a901485a5")
            .text("action", "upload")
            .text("format", "json")
            .part("source", part);
        if let Ok(resp) = client
            .post("https://freeimage.host/api/1/upload")
            .multipart(form)
            .send()
            .await
        {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(url) = val
                    .get("image")
                    .and_then(|img| img.get("url").or_else(|| img.get("display_url")))
                    .and_then(|u| u.as_str())
                {
                    if url.starts_with("https://") {
                        return Ok(url.to_string());
                    }
                }
            }
        }
    }

    // 2. Fallback: tmpfiles.org
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(file_name)
        .mime_str("image/png")
        .map_err(|e| AppError::Other(e.to_string()))?;
    let form = reqwest::multipart::Form::new().part("file", part);
    let val: serde_json::Value = client
        .post("https://tmpfiles.org/api/v1/upload")
        .multipart(form)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let raw_url = val
        .get("data")
        .and_then(|d| d.get("url"))
        .and_then(|u| u.as_str())
        .ok_or_else(|| AppError::Other("Не удалось получить ссылку на загруженный скриншот".into()))?;
    let direct = raw_url
        .replacen("http://tmpfiles.org/", "https://tmpfiles.org/dl/", 1)
        .replacen("https://tmpfiles.org/", "https://tmpfiles.org/dl/", 1);
    Ok(direct)
}

pub fn delete_screenshot(
    paths: &crate::config::LauncherPaths,
    path_str: &str,
) -> AppResult<()> {
    let p = Path::new(path_str);
    if !p.is_file() {
        return Ok(());
    }
    let canon_inst = fs::canonicalize(paths.instances_dir())?;
    let canon_target = fs::canonicalize(p)?;
    if !canon_target.starts_with(&canon_inst) {
        return Err(AppError::Security(
            "Screenshot path must be inside instances directory".into(),
        ));
    }
    if !canon_target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("png"))
        .unwrap_or(false)
    {
        return Err(AppError::Security("Only PNG screenshots can be deleted".into()));
    }
    fs::remove_file(canon_target)?;
    Ok(())
}

pub fn read_options_txt(instance_dir: &Path) -> AppResult<BTreeMap<String, String>> {
    let path = instance_dir.join("options.txt");
    let mut map = BTreeMap::new();
    if !path.is_file() {
        return Ok(map);
    }
    let raw = fs::read_to_string(&path)?;
    for line in raw.lines() {
        if let Some((k, v)) = line.split_once(':') {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    Ok(map)
}

pub fn write_options_txt(
    instance_dir: &Path,
    options: BTreeMap<String, String>,
) -> AppResult<()> {
    let mut lines = Vec::with_capacity(options.len());
    for (k, v) in options {
        lines.push(format!("{}:{}", k, v));
    }
    atomic_write(
        &instance_dir.join("options.txt"),
        lines.join("\n").as_bytes(),
    )
}

pub fn list_config_files(instance_dir: &Path) -> AppResult<Vec<String>> {
    let cfg_dir = instance_dir.join("config");
    if !cfg_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    collect_configs(&cfg_dir, &cfg_dir, &mut out);
    out.sort();
    Ok(out)
}

fn collect_configs(root: &Path, dir: &Path, out: &mut Vec<String>) {
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                collect_configs(root, &p, out);
            } else if p.is_file() {
                if let Ok(rel) = p.strip_prefix(root) {
                    let s = rel.to_string_lossy().replace('\\', "/");
                    let low = s.to_lowercase();
                    if low.ends_with(".toml")
                        || low.ends_with(".json")
                        || low.ends_with(".json5")
                        || low.ends_with(".properties")
                        || low.ends_with(".cfg")
                        || low.ends_with(".txt")
                    {
                        out.push(s);
                    }
                }
            }
        }
    }
}

pub fn read_config_file(instance_dir: &Path, rel_path: &str) -> AppResult<String> {
    let target = resolve_safe_config_path(instance_dir, rel_path)?;
    Ok(fs::read_to_string(target)?)
}

pub fn write_config_file(instance_dir: &Path, rel_path: &str, content: &str) -> AppResult<()> {
    let target = resolve_safe_config_path(instance_dir, rel_path)?;
    atomic_write(&target, content.as_bytes())
}

fn resolve_safe_config_path(instance_dir: &Path, rel_path: &str) -> AppResult<PathBuf> {
    let clean = crate::java::sanitize_archive_path(rel_path)?;
    Ok(instance_dir.join("config").join(clean))
}

// ─── Minecraft Server List Ping (SLP) ─────────────────────────────────────────

fn encode_varint(mut val: u32) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let mut byte = (val & 0x7F) as u8;
        val >>= 7;
        if val != 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if val == 0 {
            break;
        }
    }
    out
}

async fn read_varint<R: tokio::io::AsyncRead + Unpin>(reader: &mut R) -> AppResult<u32> {
    let mut result = 0u32;
    let mut shift = 0u32;
    loop {
        let mut b = [0u8; 1];
        reader.read_exact(&mut b).await?;
        result |= ((b[0] & 0x7F) as u32) << shift;
        if (b[0] & 0x80) == 0 {
            return Ok(result);
        }
        shift += 7;
        if shift >= 35 {
            return Err(AppError::Other("Invalid VarInt from Minecraft server".into()));
        }
    }
}

fn strip_mc_formatting(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '§' {
            let _ = chars.next();
        } else {
            out.push(c);
        }
    }
    out.trim().to_string()
}

fn extract_motd_text(val: &serde_json::Value) -> String {
    fn collect(v: &serde_json::Value, buf: &mut String) {
        match v {
            serde_json::Value::String(s) => buf.push_str(s),
            serde_json::Value::Array(arr) => {
                for item in arr {
                    collect(item, buf);
                }
            }
            serde_json::Value::Object(map) => {
                if let Some(serde_json::Value::String(t)) = map.get("text") {
                    buf.push_str(t);
                }
                if let Some(extra) = map.get("extra") {
                    collect(extra, buf);
                }
            }
            _ => {}
        }
    }
    let mut raw = String::new();
    collect(val, &mut raw);
    strip_mc_formatting(&raw)
}

/// Performs an async Minecraft Server List Ping (SLP) against `host[:port]` (default port 25565).
pub async fn ping_minecraft_server(address: &str) -> ServerPingResult {
    let trimmed = address.trim();
    let (host, port) = if let Some(rest) = trimmed.strip_prefix('[') {
        if let Some((h, after)) = rest.split_once(']') {
            let p = after
                .strip_prefix(':')
                .and_then(|s| s.parse::<u16>().ok())
                .unwrap_or(25565);
            (h.to_string(), p)
        } else {
            (trimmed.to_string(), 25565)
        }
    } else if trimmed.matches(':').count() == 1 {
        match trimmed.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.parse::<u16>().unwrap_or(25565)),
            None => (trimmed.to_string(), 25565),
        }
    } else {
        (trimmed.to_string(), 25565)
    };

    let offline = |msg: &str| ServerPingResult {
        address: trimmed.to_string(),
        online: false,
        motd: msg.to_string(),
        version_name: None,
        players_online: None,
        players_max: None,
        latency_ms: None,
    };

    let start = Instant::now();
    let Ok(Ok(mut stream)) = tokio::time::timeout(
        Duration::from_secs(4),
        TcpStream::connect((host.as_str(), port)),
    )
    .await
    else {
        return offline("Сервер недоступен");
    };

    // Build Handshake packet (ID 0x00, protocol 765, next_state = 1 status)
    let mut hs = Vec::new();
    hs.push(0x00);
    hs.extend(encode_varint(765));
    hs.extend(encode_varint(host.len() as u32));
    hs.extend(host.as_bytes());
    hs.extend(port.to_be_bytes());
    hs.extend(encode_varint(1));

    let mut packet = encode_varint(hs.len() as u32);
    packet.extend(hs);
    // Status Request packet (length=1, ID=0x00)
    packet.push(0x01);
    packet.push(0x00);

    if stream.write_all(&packet).await.is_err() {
        return offline("Ошибка отправки запроса");
    }

    let read_res = tokio::time::timeout(Duration::from_secs(4), async {
        let _pkt_len = read_varint(&mut stream).await?;
        let _pkt_id = read_varint(&mut stream).await?;
        let json_len = read_varint(&mut stream).await? as usize;
        if json_len > 256 * 1024 {
            return Err(AppError::Other("SLP payload too large".into()));
        }
        let mut buf = vec![0u8; json_len];
        stream.read_exact(&mut buf).await?;
        let val: serde_json::Value = serde_json::from_slice(&buf)?;
        Ok::<serde_json::Value, AppError>(val)
    })
    .await;

    let latency_ms = start.elapsed().as_millis() as u64;
    match read_res {
        Ok(Ok(val)) => {
            let motd = val
                .get("description")
                .map(extract_motd_text)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Minecraft Server".to_string());
            ServerPingResult {
                address: trimmed.to_string(),
                online: true,
                motd,
                version_name: val
                    .get("version")
                    .and_then(|v| v.get("name"))
                    .and_then(|n| n.as_str())
                    .map(String::from),
                players_online: val
                    .get("players")
                    .and_then(|p| p.get("online"))
                    .and_then(|n| n.as_u64()),
                players_max: val
                    .get("players")
                    .and_then(|p| p.get("max"))
                    .and_then(|n| n.as_u64()),
                latency_ms: Some(latency_ms),
            }
        }
        _ => offline("Не удалось прочитать ответ сервера"),
    }
}
