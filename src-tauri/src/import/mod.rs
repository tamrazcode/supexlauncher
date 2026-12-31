use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use zip::ZipArchive;

use crate::config::LauncherPaths;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::instances::{self, CreateInstanceRequest, Instance};
use crate::java::sanitize_archive_path;
use crate::storage;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedExternalInstance {
    pub launcher_name: String,
    pub name: String,
    pub path: String,
    pub mc_version: String,
    pub loader_type: String,
    pub loader_version: Option<String>,
    pub mod_count: usize,
}

fn count_mods(game_dir: &Path) -> usize {
    let mods_dir = game_dir.join("mods");
    let Ok(entries) = fs::read_dir(mods_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| {
            let n = e.file_name().to_string_lossy().to_lowercase();
            n.ends_with(".jar") || n.ends_with(".jar.disabled")
        })
        .count()
}

fn parse_mmc_pack(inst_dir: &Path) -> (String, String, Option<String>) {
    let mut mc = "1.21.4".to_string();
    let mut loader = "vanilla".to_string();
    let mut loader_ver = None;

    let pack_path = inst_dir.join("mmc-pack.json");
    if let Ok(raw) = fs::read_to_string(pack_path) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(comps) = v.get("components").and_then(|c| c.as_array()) {
                for comp in comps {
                    let uid = comp.get("uid").and_then(|u| u.as_str()).unwrap_or("");
                    let ver = comp.get("version").and_then(|x| x.as_str()).map(String::from);
                    match uid {
                        "net.minecraft" => {
                            if let Some(v) = ver {
                                mc = v;
                            }
                        }
                        "net.fabricmc.fabric-loader" => {
                            loader = "fabric".to_string();
                            loader_ver = ver;
                        }
                        "org.quiltmc.quilt-loader" => {
                            loader = "quilt".to_string();
                            loader_ver = ver;
                        }
                        "net.minecraftforge" => {
                            loader = "forge".to_string();
                            loader_ver = ver;
                        }
                        "net.neoforged" => {
                            loader = "neoforge".to_string();
                            loader_ver = ver;
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    (mc, loader, loader_ver)
}

fn parse_instance_cfg_name(inst_dir: &Path, fallback: &str) -> String {
    let cfg = inst_dir.join("instance.cfg");
    if let Ok(raw) = fs::read_to_string(cfg) {
        for line in raw.lines() {
            if let Some(val) = line.strip_prefix("name=") {
                let t = val.trim();
                if !t.is_empty() {
                    return t.to_string();
                }
            }
        }
    }
    fallback.to_string()
}

fn scan_mmc_style(root: &Path, launcher_name: &str, out: &mut Vec<DetectedExternalInstance>) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let game_dir = if p.join(".minecraft").is_dir() {
            p.join(".minecraft")
        } else if p.join("minecraft").is_dir() {
            p.join("minecraft")
        } else {
            continue;
        };
        let fallback = entry.file_name().to_string_lossy().to_string();
        let name = parse_instance_cfg_name(&p, &fallback);
        let (mc_version, loader_type, loader_version) = parse_mmc_pack(&p);
        out.push(DetectedExternalInstance {
            launcher_name: launcher_name.to_string(),
            name,
            path: game_dir.to_string_lossy().to_string(),
            mc_version,
            loader_type,
            loader_version,
            mod_count: count_mods(&game_dir),
        });
    }
}

fn infer_loader_from_mods(game_dir: &Path) -> Option<String> {
    let mods_dir = game_dir.join("mods");
    let entries = fs::read_dir(mods_dir).ok()?;
    let mut neoforge = 0usize;
    let mut forge = 0usize;
    let mut fabric = 0usize;
    let mut quilt = 0usize;
    let mut checked = 0usize;

    for entry in entries.flatten() {
        if checked >= 20 {
            break;
        }
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if !p.is_file() || !(name.ends_with(".jar") || name.ends_with(".jar.disabled")) {
            continue;
        }
        let Ok(file) = File::open(&p) else {
            continue;
        };
        let Ok(mut arc) = ZipArchive::new(file) else {
            continue;
        };
        checked += 1;
        if arc.by_name("META-INF/neoforge.mods.toml").is_ok() {
            neoforge += 1;
        } else if arc.by_name("quilt.mod.json").is_ok() {
            quilt += 1;
        } else if arc.by_name("fabric.mod.json").is_ok() {
            fabric += 1;
        } else if arc.by_name("META-INF/mods.toml").is_ok() {
            forge += 1;
        }
    }

    let counts = [
        ("neoforge", neoforge),
        ("fabric", fabric),
        ("quilt", quilt),
        ("forge", forge),
    ];
    counts
        .into_iter()
        .max_by_key(|(_, c)| *c)
        .filter(|(_, c)| *c > 0)
        .map(|(l, _)| l.to_string())
}

fn extract_mc_version_from_text(text: &str) -> Option<String> {
    let re = regex::Regex::new(r"\b(1\.\d{1,2}(?:\.\d{1,2})?|2[5-9]\.\d+(?:\.\d+)?)\b").ok()?;
    re.find(text).map(|m| m.as_str().to_string())
}

fn load_modrinth_app_db_meta(
    modrinth_root: &Path,
) -> std::collections::HashMap<String, (String, String, String, Option<String>)> {
    use rusqlite::{Connection, OpenFlags};
    let mut map = std::collections::HashMap::new();
    let db_path = modrinth_root.join("app.db");
    if !db_path.is_file() {
        return map;
    }
    let Ok(conn) = Connection::open_with_flags(
        &db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return map;
    };

    // Modern Modrinth App schema (instances + instance_content_sets)
    if let Ok(mut stmt) = conn.prepare(
        "SELECT i.path, i.name, cs.game_version, cs.loader, cs.loader_version
         FROM instances i
         LEFT JOIN instance_content_sets cs ON cs.id = i.applied_content_set_id",
    ) {
        if let Ok(rows) = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        }) {
            for r in rows.flatten() {
                let (path_key, name, gv, loader, lv) = r;
                map.insert(
                    path_key.to_lowercase(),
                    (
                        name.unwrap_or_else(|| path_key.clone()),
                        gv.unwrap_or_default(),
                        loader.unwrap_or_default().to_lowercase(),
                        lv,
                    ),
                );
            }
        }
    }

    // Legacy Modrinth App SQLite schema (profiles table)
    if map.is_empty() {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT path, name, game_version, mod_loader, mod_loader_version FROM profiles",
        ) {
            if let Ok(rows) = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                ))
            }) {
                for r in rows.flatten() {
                    let (path_key, name, gv, loader, lv) = r;
                    map.insert(
                        path_key.to_lowercase(),
                        (
                            name.unwrap_or_else(|| path_key.clone()),
                            gv.unwrap_or_default(),
                            loader.unwrap_or_default().to_lowercase(),
                            lv,
                        ),
                    );
                }
            }
        }
    }

    map
}

fn scan_modrinth_app(root: &Path, out: &mut Vec<DetectedExternalInstance>) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let db_meta = root
        .parent()
        .map(load_modrinth_app_db_meta)
        .unwrap_or_default();

    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let fallback = entry.file_name().to_string_lossy().to_string();
        let mut name = fallback.clone();
        let mut mc = String::new();
        let mut loader = String::new();
        let mut loader_ver = None;

        if let Some((db_name, db_mc, db_loader, db_lv)) = db_meta.get(&fallback.to_lowercase()) {
            if !db_name.is_empty() {
                name = db_name.clone();
            }
            if !db_mc.is_empty() {
                mc = db_mc.clone();
            }
            if !db_loader.is_empty() {
                loader = db_loader.clone();
            }
            loader_ver = db_lv.clone();
        } else if let Ok(raw) = fs::read_to_string(p.join("profile.json")) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(n) = v
                    .get("metadata")
                    .and_then(|m| m.get("name"))
                    .and_then(|x| x.as_str())
                    .or_else(|| v.get("name").and_then(|x| x.as_str()))
                {
                    name = n.to_string();
                }
                if let Some(gv) = v
                    .get("metadata")
                    .and_then(|m| m.get("game_version"))
                    .and_then(|x| x.as_str())
                    .or_else(|| v.get("game_version").and_then(|x| x.as_str()))
                {
                    mc = gv.to_string();
                }
                if let Some(ld) = v
                    .get("metadata")
                    .and_then(|m| m.get("loader"))
                    .and_then(|x| x.as_str())
                    .or_else(|| v.get("loader").and_then(|x| x.as_str()))
                {
                    loader = ld.to_lowercase();
                }
                if let Some(lv) = v
                    .get("metadata")
                    .and_then(|m| m.get("loader_version"))
                    .and_then(|l| l.get("id"))
                    .and_then(|x| x.as_str())
                {
                    loader_ver = Some(lv.to_string());
                }
            }
        }

        if loader.is_empty() || loader == "vanilla" {
            if let Some(inferred) = infer_loader_from_mods(&p) {
                loader = inferred;
            } else if loader.is_empty() {
                loader = "vanilla".to_string();
            }
        }
        if mc.is_empty() {
            mc = extract_mc_version_from_text(&name)
                .or_else(|| extract_mc_version_from_text(&fallback))
                .unwrap_or_else(|| "1.21.4".to_string());
        }

        out.push(DetectedExternalInstance {
            launcher_name: "Modrinth App".to_string(),
            name,
            path: p.to_string_lossy().to_string(),
            mc_version: mc,
            loader_type: loader,
            loader_version: loader_ver,
            mod_count: count_mods(&p),
        });
    }
}

fn scan_xmcl(root: &Path, out: &mut Vec<DetectedExternalInstance>) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let cfg = p.join("instance.json");
        if !cfg.is_file() {
            continue;
        }
        let fallback = entry.file_name().to_string_lossy().to_string();
        let mut name = fallback;
        let mut mc = "1.21.4".to_string();
        let mut loader = "vanilla".to_string();
        let mut loader_ver = None;

        if let Ok(raw) = fs::read_to_string(&cfg) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(n) = v.get("name").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                    name = n.to_string();
                }
                if let Some(rt) = v.get("runtime") {
                    if let Some(m) = rt.get("minecraft").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                        mc = m.to_string();
                    }
                    for (k, ld_name) in [
                        ("fabricLoader", "fabric"),
                        ("quiltLoader", "quilt"),
                        ("neoForged", "neoforge"),
                        ("forge", "forge"),
                    ] {
                        if let Some(lv) = rt.get(k).and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                            loader = ld_name.to_string();
                            loader_ver = Some(lv.to_string());
                            break;
                        }
                    }
                }
            }
        }
        out.push(DetectedExternalInstance {
            launcher_name: "XMCL".to_string(),
            name,
            path: p.to_string_lossy().to_string(),
            mc_version: mc,
            loader_type: loader,
            loader_version: loader_ver,
            mod_count: count_mods(&p),
        });
    }
}

fn scan_curseforge(root: &Path, out: &mut Vec<DetectedExternalInstance>) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let fallback = entry.file_name().to_string_lossy().to_string();
        let mut name = fallback;
        let mut mc = "1.21.4".to_string();
        let mut loader = "vanilla".to_string();
        let mut loader_ver = None;

        if let Ok(raw) = fs::read_to_string(p.join("minecraftinstance.json")) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(n) = v.get("name").and_then(|x| x.as_str()) {
                    name = n.to_string();
                }
                if let Some(gv) = v.get("gameVersion").and_then(|x| x.as_str()) {
                    mc = gv.to_string();
                }
                if let Some(bl) = v.get("baseModLoader") {
                    if let Some(n) = bl.get("name").and_then(|x| x.as_str()) {
                        let low = n.to_lowercase();
                        if low.starts_with("fabric-") {
                            loader = "fabric".into();
                            loader_ver = Some(n[7..].to_string());
                        } else if low.starts_with("neoforge-") {
                            loader = "neoforge".into();
                            loader_ver = Some(n[9..].to_string());
                        } else if low.starts_with("forge-") {
                            loader = "forge".into();
                            loader_ver = Some(n[6..].to_string());
                        }
                    }
                }
            }
        }
        out.push(DetectedExternalInstance {
            launcher_name: "CurseForge".to_string(),
            name,
            path: p.to_string_lossy().to_string(),
            mc_version: mc,
            loader_type: loader,
            loader_version: loader_ver,
            mod_count: count_mods(&p),
        });
    }
}

/// Auto-detects instances from Prism Launcher, MultiMC, Modrinth App, XMCL, CurseForge, and vanilla `.minecraft`.
pub fn scan_external_launchers() -> Vec<DetectedExternalInstance> {
    let mut out = Vec::new();
    let appdata = std::env::var("APPDATA").ok().map(PathBuf::from);
    let userprofile = std::env::var("USERPROFILE").ok().map(PathBuf::from);

    if let Some(ref ad) = appdata {
        scan_mmc_style(&ad.join("PrismLauncher").join("instances"), "Prism Launcher", &mut out);
        scan_mmc_style(&ad.join("MultiMC").join("instances"), "MultiMC", &mut out);
        scan_modrinth_app(&ad.join("ModrinthApp").join("profiles"), &mut out);
        scan_xmcl(&ad.join("xmcl").join("instances"), &mut out);

        let vanilla = ad.join(".minecraft");
        if vanilla.is_dir() && (vanilla.join("saves").is_dir() || vanilla.join("mods").is_dir()) {
            out.push(DetectedExternalInstance {
                launcher_name: "Official .minecraft".to_string(),
                name: "Minecraft (.minecraft)".to_string(),
                path: vanilla.to_string_lossy().to_string(),
                mc_version: "1.21.4".to_string(),
                loader_type: "vanilla".to_string(),
                loader_version: None,
                mod_count: count_mods(&vanilla),
            });
        }
    }

    if let Some(ref up) = userprofile {
        scan_curseforge(&up.join("curseforge").join("minecraft").join("Instances"), &mut out);
    }

    out.sort_by(|a, b| a.launcher_name.cmp(&b.launcher_name).then(a.name.cmp(&b.name)));
    out
}

fn copy_dir_smart(src: &Path, dst: &Path, use_cas: bool, paths: &LauncherPaths) -> AppResult<()> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)?.flatten() {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_smart(&p, &target, false, paths)?;
        } else if p.is_file() {
            if use_cas {
                if let Ok((_, pool)) = storage::store_in_cas(paths, &p) {
                    let _ = storage::hardlink_or_copy(&pool, &target);
                    continue;
                }
            }
            let _ = fs::copy(&p, &target);
        }
    }
    Ok(())
}

/// Imports an external launcher's game directory into a brand-new isolated Supex instance.
pub fn import_external_instance(
    db: &Database,
    paths: &LauncherPaths,
    source_path: &str,
    name: String,
    mc_version: String,
    loader_type: String,
    loader_version: Option<String>,
) -> AppResult<Instance> {
    let src = PathBuf::from(source_path);
    if !src.is_dir() {
        return Err(AppError::NotFound(format!(
            "Папка исходного инстанса не найдена: {}",
            source_path
        )));
    }

    let inst = instances::create_instance(
        db,
        paths,
        CreateInstanceRequest {
            name: if name.trim().is_empty() {
                "Imported Instance".into()
            } else {
                name
            },
            mc_version,
            loader_type,
            loader_version,
            group_name: None,
            description: Some(format!("Импортировано из {}", source_path)),
            icon_path: None,
            icon_data_url: None,
            java_path: None,
            min_memory_mb: None,
            max_memory_mb: None,
            jvm_args: Vec::new(),
            window_width: None,
            window_height: None,
            fullscreen: false,
        },
    )?;

    let dst = PathBuf::from(&inst.dir_path);
    for cas_sub in ["mods", "resourcepacks", "shaderpacks"] {
        let _ = copy_dir_smart(&src.join(cas_sub), &dst.join(cas_sub), true, paths);
    }
    for plain_sub in ["config", "saves", "screenshots"] {
        let _ = copy_dir_smart(&src.join(plain_sub), &dst.join(plain_sub), false, paths);
    }
    for file_name in ["options.txt", "servers.dat"] {
        let sf = src.join(file_name);
        if sf.is_file() {
            let _ = fs::copy(&sf, dst.join(file_name));
        }
    }

    Ok(inst)
}

/// Imports a CurseForge `.zip` modpack (`manifest.json` + `overrides/`) into a new Supex instance.
pub fn import_curseforge_zip(
    db: &Database,
    paths: &LauncherPaths,
    zip_path: &Path,
    name_override: Option<String>,
) -> AppResult<Instance> {
    let f = File::open(zip_path)?;
    let mut arc = ZipArchive::new(f)?;

    let mut manifest_raw = String::new();
    {
        let mut mf = arc
            .by_name("manifest.json")
            .map_err(|_| AppError::Validation("Архив не содержит manifest.json (CurseForge)".into()))?;
        mf.read_to_string(&mut manifest_raw)?;
    }

    let manifest: serde_json::Value = serde_json::from_str(&manifest_raw)?;
    let mc_version = manifest
        .get("minecraft")
        .and_then(|m| m.get("version"))
        .and_then(|v| v.as_str())
        .unwrap_or("1.20.1")
        .to_string();

    let mut loader_type = "vanilla".to_string();
    let mut loader_version = None;
    if let Some(loaders) = manifest
        .get("minecraft")
        .and_then(|m| m.get("modLoaders"))
        .and_then(|l| l.as_array())
    {
        if let Some(primary) = loaders
            .iter()
            .find(|l| l.get("primary").and_then(|p| p.as_bool()).unwrap_or(false))
            .or_else(|| loaders.first())
        {
            if let Some(id) = primary.get("id").and_then(|x| x.as_str()) {
                let low = id.to_lowercase();
                if low.starts_with("fabric-") {
                    loader_type = "fabric".into();
                    loader_version = Some(id[7..].to_string());
                } else if low.starts_with("neoforge-") {
                    loader_type = "neoforge".into();
                    loader_version = Some(id[9..].to_string());
                } else if low.starts_with("forge-") {
                    loader_type = "forge".into();
                    loader_version = Some(id[6..].to_string());
                }
            }
        }
    }

    let pack_name = name_override
        .filter(|s| !s.trim().is_empty())
        .or_else(|| manifest.get("name").and_then(|n| n.as_str()).map(String::from))
        .unwrap_or_else(|| "CurseForge Modpack".to_string());

    let overrides_prefix = manifest
        .get("overrides")
        .and_then(|o| o.as_str())
        .unwrap_or("overrides")
        .trim_end_matches('/')
        .to_string();
    let prefix_slash = format!("{}/", overrides_prefix);

    let inst = instances::create_instance(
        db,
        paths,
        CreateInstanceRequest {
            name: pack_name,
            mc_version,
            loader_type,
            loader_version,
            group_name: None,
            description: Some("Импортировано из CurseForge .zip".into()),
            icon_path: None,
            icon_data_url: None,
            java_path: None,
            min_memory_mb: None,
            max_memory_mb: None,
            jvm_args: Vec::new(),
            window_width: None,
            window_height: None,
            fullscreen: false,
        },
    )?;

    let dst = PathBuf::from(&inst.dir_path);
    for i in 0..arc.len() {
        let mut entry = arc.by_index(i)?;
        let raw_name = entry.name().to_string();
        let Some(rel_str) = raw_name.strip_prefix(&prefix_slash) else {
            continue;
        };
        if rel_str.is_empty() || entry.is_dir() {
            continue;
        }
        let safe_rel = sanitize_archive_path(rel_str)?;
        let out_path = dst.join(safe_rel);
        if let Some(p) = out_path.parent() {
            fs::create_dir_all(p)?;
        }
        let mut out_f = File::create(&out_path)?;
        std::io::copy(&mut entry, &mut out_f)?;
    }

    Ok(inst)
}
