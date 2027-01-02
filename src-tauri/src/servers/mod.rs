use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};

use crate::config::{atomic_write, LauncherPaths};
use crate::db::Database;
use crate::downloader::{DownloadItem, Downloader, ProgressCallback, TaskProgressEvent};
use crate::error::{AppError, AppResult};
use crate::instances::{self, Instance};
use crate::java;
use crate::launcher::{emit_log, emit_status, ProcessRegistry};
use crate::versions;

pub fn is_server_loader(loader_type: &str) -> bool {
    matches!(
        loader_type.to_lowercase().as_str(),
        "paper" | "purpur" | "vanilla-server"
    )
}

fn server_stdin_map() -> &'static Mutex<HashMap<String, mpsc::UnboundedSender<String>>> {
    static MAP: OnceLock<Mutex<HashMap<String, mpsc::UnboundedSender<String>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn send_server_command(instance_id: &str, command: &str) -> AppResult<()> {
    let tx = server_stdin_map()
        .lock()
        .ok()
        .and_then(|m| m.get(instance_id).cloned())
        .ok_or_else(|| AppError::Other("Сервер сейчас не запущен".into()))?;
    tx.send(command.trim().to_string())
        .map_err(|_| AppError::Other("Не удалось отправить команду в консоль сервера".into()))?;
    Ok(())
}

pub fn read_server_properties(instance_dir: &Path) -> AppResult<BTreeMap<String, String>> {
    let path = instance_dir.join("server.properties");
    let mut map = BTreeMap::new();
    if !path.is_file() {
        map.insert("server-port".into(), "25565".into());
        map.insert("max-players".into(), "20".into());
        map.insert("online-mode".into(), "true".into());
        map.insert("pvp".into(), "true".into());
        map.insert("difficulty".into(), "normal".into());
        map.insert("motd".into(), "Supex Minecraft Server".into());
        map.insert("white-list".into(), "false".into());
        return Ok(map);
    }
    let raw = fs::read_to_string(&path)?;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    Ok(map)
}

pub fn write_server_properties(
    instance_dir: &Path,
    props: BTreeMap<String, String>,
) -> AppResult<()> {
    let mut lines = vec!["# Managed by Supex Launcher".to_string()];
    for (k, v) in props {
        lines.push(format!("{}={}", k, v));
    }
    atomic_write(
        &instance_dir.join("server.properties"),
        lines.join("\n").as_bytes(),
    )
}

async fn resolve_server_jar_url(
    downloader: &Downloader,
    paths: &LauncherPaths,
    loader: &str,
    mc_version: &str,
) -> AppResult<(String, String)> {
    match loader.to_lowercase().as_str() {
        "paper" => {
            let url = format!(
                "https://api.papermc.io/v2/projects/paper/versions/{}/builds",
                mc_version
            );
            let raw: serde_json::Value = downloader
                .client()
                .get(&url)
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            let latest = raw
                .get("builds")
                .and_then(|b| b.as_array())
                .and_then(|a| a.last())
                .ok_or_else(|| {
                    AppError::NotFound(format!("Нет сборок Paper для Minecraft {}", mc_version))
                })?;
            let build_num = latest.get("build").and_then(|n| n.as_u64()).unwrap_or(0);
            let file_name = latest
                .get("downloads")
                .and_then(|d| d.get("application"))
                .and_then(|a| a.get("name"))
                .and_then(|n| n.as_str())
                .map(String::from)
                .unwrap_or_else(|| format!("paper-{}-{}.jar", mc_version, build_num));
            let dl_url = format!(
                "https://api.papermc.io/v2/projects/paper/versions/{}/builds/{}/downloads/{}",
                mc_version, build_num, file_name
            );
            Ok((dl_url, "server.jar".to_string()))
        }
        "purpur" => {
            let dl_url = format!(
                "https://api.purpurmc.org/v2/purpur/{}/latest/download",
                mc_version
            );
            Ok((dl_url, "server.jar".to_string()))
        }
        _ => {
            // Vanilla server from Mojang Piston Meta
            let manifest = versions::fetch_version_manifest(downloader.client(), paths, false).await?;
            let summary = manifest
                .versions
                .iter()
                .find(|v| v.id == mc_version)
                .ok_or_else(|| {
                    AppError::NotFound(format!("Версия Minecraft {} не найдена", mc_version))
                })?;
            let vjson: serde_json::Value = downloader
                .client()
                .get(&summary.url)
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            let dl_url = vjson
                .get("downloads")
                .and_then(|d| d.get("server"))
                .and_then(|s| s.get("url"))
                .and_then(|u| u.as_str())
                .ok_or_else(|| {
                    AppError::NotFound(format!(
                        "У версии {} нет серверного jar-файла",
                        mc_version
                    ))
                })?
                .to_string();
            Ok((dl_url, "server.jar".to_string()))
        }
    }
}

pub async fn launch_server_instance(
    app: AppHandle,
    db: Database,
    paths: LauncherPaths,
    downloader: Downloader,
    registry: ProcessRegistry,
    instance: Instance,
) -> AppResult<()> {
    let instance_id = instance.id.clone();
    if registry.is_running(&instance_id) {
        return Err(AppError::Launch("Этот сервер уже запущен".into()));
    }
    let inst_dir = PathBuf::from(&instance.dir_path);
    fs::create_dir_all(&inst_dir)?;
    fs::create_dir_all(inst_dir.join("plugins"))?;

    let app_for_cb = app.clone();
    let progress_cb: ProgressCallback = Arc::new(move |evt: TaskProgressEvent| {
        let _ = app_for_cb.emit("task://progress", evt);
    });

    emit_status(&app, &instance_id, "preparing", None, Some("Подготовка сервера...".into()));

    // Ensure eula.txt is accepted
    let eula_path = inst_dir.join("eula.txt");
    if !eula_path.is_file() {
        atomic_write(&eula_path, b"eula=true\n")?;
    }

    // Download server.jar if missing or if loader/mc_version changed
    let server_jar = inst_dir.join("server.jar");
    let server_meta_path = inst_dir.join("supex-server.json");
    let desired_sig = format!("{}:{}", instance.loader_type, instance.mc_version);
    let current_sig = fs::read_to_string(&server_meta_path).unwrap_or_default();
    if !server_jar.is_file() || current_sig.trim() != desired_sig {
        emit_status(
            &app,
            &instance_id,
            "downloading",
            None,
            Some(format!(
                "Скачивание ядра {} ({})...",
                instance.loader_type, instance.mc_version
            )),
        );
        let (url, _) = resolve_server_jar_url(
            &downloader,
            &paths,
            &instance.loader_type,
            &instance.mc_version,
        )
        .await?;
        downloader
            .download_single(
                &format!("srv-{}", instance_id),
                &format!("Ядро {} {}", instance.loader_type, instance.mc_version),
                "downloading",
                DownloadItem {
                    url,
                    dest: server_jar.clone(),
                    sha1: None,
                    sha256: None,
                    size: None,
                },
                Some(progress_cb.clone()),
            )
            .await?;
        let _ = atomic_write(&server_meta_path, desired_sig.as_bytes());
    }

    // Resolve Java
    let required_java = versions::recommended_java_major_from_id(&instance.mc_version);
    let settings = db.load_app_settings(&paths.root)?;
    let java_path = if let Some(custom) = instance
        .java_path
        .as_deref()
        .or(settings.default_java_path.as_deref())
        .filter(|s| !s.trim().is_empty())
    {
        PathBuf::from(custom)
    } else {
        let db_scan = db.clone();
        let paths_scan = paths.clone();
        let _ = tokio::task::spawn_blocking(move || {
            java::detect_and_sync_java_runtimes(&db_scan, &paths_scan)
        })
        .await;
        if let Some(found) = java::find_best_java_for_major(&db, required_java)? {
            PathBuf::from(found.path)
        } else {
            let installed = java::install_adoptium_java(
                &downloader,
                &db,
                &paths,
                required_java,
                Some(progress_cb.clone()),
            )
            .await?;
            PathBuf::from(installed.path)
        }
    };

    let min_mem = instance
        .min_memory_mb
        .unwrap_or(settings.default_min_memory_mb)
        .max(256);
    let max_mem = instance
        .max_memory_mb
        .unwrap_or(settings.default_max_memory_mb)
        .max(min_mem);

    let mut args = vec![
        format!("-Xms{}M", min_mem),
        format!("-Xmx{}M", max_mem),
        "-Dlog4j2.formatMsgNoLookups=true".to_string(),
    ];
    let preset_name = instance
        .jvm_preset
        .as_deref()
        .unwrap_or(settings.default_jvm_preset.as_str());
    let effective_preset = if preset_name == "zgc" && required_java < 21 {
        emit_log(
            &app,
            &instance_id,
            "launcher",
            format!(
                "[Supex] Generational ZGC requires Java 21+, falling back to Aikar G1GC for Java {}",
                required_java
            ),
        );
        "aikar"
    } else {
        preset_name
    };
    args.extend(crate::config::jvm_preset_flags(effective_preset));
    if instance.use_global_jvm_args {
        args.extend(settings.default_jvm_args.iter().cloned());
    }
    args.extend(instance.jvm_args.iter().cloned());
    args.push("-jar".to_string());
    args.push("server.jar".to_string());
    args.push("nogui".to_string());

    emit_status(&app, &instance_id, "launching", None, None);
    emit_log(
        &app,
        &instance_id,
        "launcher",
        format!(
            "[Supex] Starting {} server ({}) with Java {}",
            instance.loader_type, instance.mc_version, required_java
        ),
    );

    let mut cmd = Command::new(&java_path);
    cmd.current_dir(&inst_dir)
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    for (k, v) in &settings.default_env_vars {
        cmd.env(k, v);
    }
    for (k, v) in &instance.env_vars {
        cmd.env(k, v);
    }

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Launch(format!("Failed to start server Java process: {}", e)))?;

    let pid = child.id();
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();
    let (cmd_tx, mut cmd_rx) = mpsc::unbounded_channel::<String>();

    if let Ok(mut map) = server_stdin_map().lock() {
        map.insert(instance_id.clone(), cmd_tx);
    }

    registry.register_external(instance_id.clone(), pid, kill_tx);
    let history_id = instances::record_launch_start(&db, &instance_id, None)?;
    let started = Instant::now();

    emit_status(&app, &instance_id, "running", None, None);

    // Interactive stdin writer
    if let Some(mut child_stdin) = stdin {
        let app_clone = app.clone();
        let inst_id = instance_id.clone();
        tokio::spawn(async move {
            while let Some(line) = cmd_rx.recv().await {
                emit_log(&app_clone, &inst_id, "launcher", format!("> {}", line));
                let with_nl = format!("{}\n", line);
                if child_stdin.write_all(with_nl.as_bytes()).await.is_err() {
                    break;
                }
                let _ = child_stdin.flush().await;
            }
        });
    }

    if let Some(out) = stdout {
        let app_clone = app.clone();
        let inst_id = instance_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(out).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                emit_log(&app_clone, &inst_id, "stdout", line);
            }
        });
    }

    if let Some(err) = stderr {
        let app_clone = app.clone();
        let inst_id = instance_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(err).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                emit_log(&app_clone, &inst_id, "stderr", line);
            }
        });
    }

    let registry_clone = registry.clone();
    let db_clone = db.clone();
    let app_clone = app.clone();
    let inst_id = instance_id.clone();
    tokio::spawn(async move {
        let exit_code = tokio::select! {
            status_res = child.wait() => {
                match status_res {
                    Ok(status) => status.code(),
                    Err(_) => Some(-1),
                }
            }
            _ = &mut kill_rx => {
                emit_log(&app_clone, &inst_id, "launcher", "[Supex] Sending graceful 'stop' to Minecraft server...");
                let _ = send_server_command(&inst_id, "stop");
                match tokio::time::timeout(std::time::Duration::from_secs(12), child.wait()).await {
                    Ok(Ok(status)) => status.code().or(Some(0)),
                    _ => {
                        emit_log(&app_clone, &inst_id, "launcher", "[Supex] Server did not stop in 12s, force-killing...");
                        let _ = child.kill().await;
                        let _ = child.wait().await;
                        Some(0)
                    }
                }
            }
        };

        if let Ok(mut map) = server_stdin_map().lock() {
            map.remove(&inst_id);
        }
        registry_clone.unregister_external(&inst_id);
        let elapsed = started.elapsed().as_secs() as i64;
        let _ = instances::record_launch_end(&db_clone, &history_id, &inst_id, elapsed, exit_code);
        let status_label = match exit_code {
            Some(0) | None => "exited",
            _ => "crashed",
        };
        emit_status(&app_clone, &inst_id, status_label, exit_code, None);
    });

    Ok(())
}
