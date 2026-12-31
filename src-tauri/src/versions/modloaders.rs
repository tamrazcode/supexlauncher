use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use reqwest::Client;
use serde::{Deserialize, Serialize};
use zip::ZipArchive;

use crate::config::{atomic_write, LauncherPaths};
use crate::downloader::{DownloadItem, Downloader, ProgressCallback};
use crate::error::{AppError, AppResult};
use crate::versions::{
    ensure_version_json, maven_coord_to_path, ArgumentsSection, ArgumentEntry, Library,
    VersionJson,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoaderVersionInfo {
    pub version: String,
    pub stable: bool,
    pub mc_version: String,
}

#[derive(Debug, Deserialize)]
struct FabricLoaderEntry {
    loader: FabricLoaderMeta,
}

#[derive(Debug, Deserialize)]
struct FabricLoaderMeta {
    version: String,
    #[serde(default)]
    stable: bool,
}

#[derive(Debug, Deserialize)]
struct NeoForgeVersionsResp {
    versions: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct ForgePromotions {
    promos: HashMap<String, String>,
}

/// Fetches available versions for a modloader (`fabric`, `quilt`, `forge`, `neoforge`, `liteloader`).
pub async fn fetch_loader_versions(
    client: &Client,
    loader_type: &str,
    mc_version: &str,
) -> AppResult<Vec<LoaderVersionInfo>> {
    match loader_type.to_lowercase().as_str() {
        "fabric" => {
            let url = format!(
                "https://meta.fabricmc.net/v2/versions/loader/{}",
                mc_version
            );
            let entries: Vec<FabricLoaderEntry> = client
                .get(&url)
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            Ok(entries
                .into_iter()
                .map(|e| LoaderVersionInfo {
                    version: e.loader.version,
                    stable: e.loader.stable,
                    mc_version: mc_version.to_string(),
                })
                .collect())
        }
        "quilt" => {
            let url = format!(
                "https://meta.quiltmc.org/v3/versions/loader/{}",
                mc_version
            );
            let entries: Vec<FabricLoaderEntry> = client
                .get(&url)
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            Ok(entries
                .into_iter()
                .map(|e| {
                    let stable = !e.loader.version.contains("beta")
                        && !e.loader.version.contains("alpha");
                    LoaderVersionInfo {
                        version: e.loader.version,
                        stable,
                        mc_version: mc_version.to_string(),
                    }
                })
                .collect())
        }
        "neoforge" => {
            let url = "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
            let resp: NeoForgeVersionsResp = client
                .get(url)
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            // Support both classic 1.x (MC 1.21.4 -> "21.4.", MC 1.21 -> "21.0.")
            // and new year-based 26.x+ (MC 26.4.1 -> "26.4.1.", MC 26.4 -> "26.4.0.")
            let parts: Vec<&str> = mc_version.split('.').collect();
            let prefix = if parts.len() >= 2 && parts[0] == "1" {
                let minor = parts[1];
                let patch = parts.get(2).copied().unwrap_or("0");
                format!("{}.{}.", minor, patch)
            } else if parts.len() >= 3 {
                format!("{}.{}.{}.", parts[0], parts[1], parts[2])
            } else if parts.len() == 2 {
                format!("{}.{}.0.", parts[0], parts[1])
            } else {
                String::new()
            };
            let mut filtered: Vec<LoaderVersionInfo> = resp
                .versions
                .into_iter()
                .filter(|v| !prefix.is_empty() && v.starts_with(&prefix))
                .map(|v| LoaderVersionInfo {
                    stable: !v.contains("beta") && !v.contains("alpha"),
                    version: v,
                    mc_version: mc_version.to_string(),
                })
                .collect();
            filtered.reverse(); // newest first
            Ok(filtered)
        }
        "forge" => {
            let mut out: Vec<LoaderVersionInfo> = Vec::new();
            // 1. Check promotions_slim.json for recommended & latest
            if let Ok(resp) = client
                .get("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json")
                .send()
                .await
            {
                if let Ok(promos) = resp.json::<ForgePromotions>().await {
                    let rec_key = format!("{}-recommended", mc_version);
                    let lat_key = format!("{}-latest", mc_version);
                    if let Some(v) = promos.promos.get(&rec_key) {
                        out.push(LoaderVersionInfo {
                            version: v.clone(),
                            stable: true,
                            mc_version: mc_version.to_string(),
                        });
                    }
                    if let Some(v) = promos.promos.get(&lat_key) {
                        if !out.iter().any(|x| &x.version == v) {
                            out.push(LoaderVersionInfo {
                                version: v.clone(),
                                stable: false,
                                mc_version: mc_version.to_string(),
                            });
                        }
                    }
                }
            }
            // 2. Also fetch full maven-metadata.xml for additional versions
            if let Ok(resp) = client
                .get("https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml")
                .send()
                .await
            {
                if let Ok(xml) = resp.text().await {
                    let prefix = format!("{}-", mc_version);
                    let mut extras = Vec::new();
                    for segment in xml.split("<version>").skip(1) {
                        if let Some((ver, _)) = segment.split_once("</version>") {
                            if let Some(forge_ver) = ver.strip_prefix(&prefix) {
                                if !out.iter().any(|x| x.version == forge_ver) {
                                    extras.push(LoaderVersionInfo {
                                        version: forge_ver.to_string(),
                                        stable: false,
                                        mc_version: mc_version.to_string(),
                                    });
                                }
                            }
                        }
                    }
                    extras.reverse();
                    out.extend(extras.into_iter().take(40));
                }
            }
            Ok(out)
        }
        "liteloader" => {
            let resp: serde_json::Value = client
                .get("https://dl.liteloader.com/versions/versions.json")
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            let mut out = Vec::new();
            if let Some(mc_node) = resp.get("versions").and_then(|v| v.get(mc_version)) {
                if let Some(art) = mc_node
                    .get("artefacts")
                    .and_then(|a| a.get("com.mumfrey:liteloader"))
                    .and_then(|m| m.get("latest"))
                {
                    if let Some(ver) = art.get("version").and_then(|x| x.as_str()) {
                        out.push(LoaderVersionInfo {
                            version: ver.to_string(),
                            stable: true,
                            mc_version: mc_version.to_string(),
                        });
                    }
                }
            }
            Ok(out)
        }
        _ => Ok(Vec::new()),
    }
}

/// Merges a child modloader `VersionJson` on top of its Vanilla parent `VersionJson`.
pub fn merge_version_jsons(parent: VersionJson, child: VersionJson) -> VersionJson {
    // Child libraries first so classpath deduplication prefers loader's patched versions
    let mut libraries = child.libraries;
    libraries.extend(parent.libraries);

    let arguments = match (parent.arguments, child.arguments) {
        (Some(mut p), Some(c)) => {
            p.jvm.extend(c.jvm);
            p.game.extend(c.game);
            Some(p)
        }
        (Some(p), None) => Some(p),
        (None, Some(c)) => Some(c),
        (None, None) => None,
    };

    let minecraft_arguments = child.minecraft_arguments.or(parent.minecraft_arguments);

    VersionJson {
        id: child.id,
        version_type: child.version_type.or(parent.version_type),
        main_class: if child.main_class.is_empty() {
            parent.main_class
        } else {
            child.main_class
        },
        assets: child.assets.or(parent.assets),
        asset_index: child.asset_index.or(parent.asset_index),
        downloads: child.downloads.or(parent.downloads),
        libraries,
        java_version: child.java_version.or(parent.java_version),
        arguments,
        minecraft_arguments,
        inherits_from: None,
    }
}

/// Resolves the effective `VersionJson` for any instance (Vanilla, Fabric, Quilt, Forge, NeoForge, LiteLoader).
pub async fn resolve_effective_version(
    downloader: &Downloader,
    paths: &LauncherPaths,
    mc_version: &str,
    loader_type: &str,
    loader_version: Option<&str>,
    java_path: Option<&Path>,
    on_progress: Option<ProgressCallback>,
) -> AppResult<VersionJson> {
    let client = downloader.client();
    let vanilla = ensure_version_json(client, paths, mc_version).await?;

    let loader_lower = loader_type.to_lowercase();
    if loader_lower == "vanilla" || loader_lower.is_empty() {
        return Ok(vanilla);
    }

    let lv = match loader_version.filter(|s| !s.trim().is_empty()) {
        Some(v) => v.to_string(),
        None => {
            let list = fetch_loader_versions(client, &loader_lower, mc_version).await?;
            list.first()
                .map(|x| x.version.clone())
                .ok_or_else(|| {
                    AppError::NotFound(format!(
                        "No {} version found for Minecraft {}",
                        loader_type, mc_version
                    ))
                })?
        }
    };

    match loader_lower.as_str() {
        "fabric" => {
            let profile_id = format!("fabric-loader-{}-{}", lv, mc_version);
            let cache_path = paths
                .versions_dir()
                .join(&profile_id)
                .join(format!("{}.json", profile_id));
            let child: VersionJson = if cache_path.is_file() {
                serde_json::from_slice(&fs::read(&cache_path)?)?
            } else {
                let url = format!(
                    "https://meta.fabricmc.net/v2/versions/loader/{}/{}/profile/json",
                    mc_version, lv
                );
                let bytes = client.get(&url).send().await?.error_for_status()?.bytes().await?;
                let parsed: VersionJson = serde_json::from_slice(&bytes)?;
                atomic_write(&cache_path, &bytes)?;
                parsed
            };
            Ok(merge_version_jsons(vanilla, child))
        }
        "quilt" => {
            let profile_id = format!("quilt-loader-{}-{}", lv, mc_version);
            let cache_path = paths
                .versions_dir()
                .join(&profile_id)
                .join(format!("{}.json", profile_id));
            let child: VersionJson = if cache_path.is_file() {
                serde_json::from_slice(&fs::read(&cache_path)?)?
            } else {
                let url = format!(
                    "https://meta.quiltmc.org/v3/versions/loader/{}/{}/profile/json",
                    mc_version, lv
                );
                let bytes = client.get(&url).send().await?.error_for_status()?.bytes().await?;
                let parsed: VersionJson = serde_json::from_slice(&bytes)?;
                atomic_write(&cache_path, &bytes)?;
                parsed
            };
            Ok(merge_version_jsons(vanilla, child))
        }
        "neoforge" | "forge" => {
            install_forge_like(
                downloader,
                paths,
                &vanilla,
                &loader_lower,
                mc_version,
                &lv,
                java_path,
                on_progress,
            )
            .await
        }
        "liteloader" => {
            let mut child = VersionJson {
                id: format!("{}-LiteLoader-{}", mc_version, lv),
                version_type: Some("release".into()),
                main_class: "net.minecraft.launchwrapper.Launch".into(),
                assets: None,
                asset_index: None,
                downloads: None,
                libraries: vec![
                    Library {
                        name: format!("com.mumfrey:liteloader:{}", lv),
                        downloads: None,
                        url: Some("https://dl.liteloader.com/versions/".into()),
                        rules: vec![],
                        natives: None,
                        extract: None,
                    },
                    Library {
                        name: "net.minecraft:launchwrapper:1.12".into(),
                        downloads: None,
                        url: Some("https://libraries.minecraft.net/".into()),
                        rules: vec![],
                        natives: None,
                        extract: None,
                    },
                ],
                java_version: None,
                arguments: Some(ArgumentsSection {
                    game: vec![
                        ArgumentEntry::Simple("--tweakClass".into()),
                        ArgumentEntry::Simple(
                            "com.mumfrey.liteloader.launch.LiteLoaderTweaker".into(),
                        ),
                    ],
                    jvm: vec![],
                }),
                minecraft_arguments: None,
                inherits_from: Some(mc_version.to_string()),
            };
            if let Some(ref legacy_args) = vanilla.minecraft_arguments {
                child.minecraft_arguments = Some(format!(
                    "{} --tweakClass com.mumfrey.liteloader.launch.LiteLoaderTweaker",
                    legacy_args
                ));
            }
            Ok(merge_version_jsons(vanilla, child))
        }
        _ => Ok(vanilla),
    }
}

#[derive(Debug, Deserialize)]
struct ForgeInstallProfile {
    #[serde(default)]
    libraries: Vec<Library>,
    #[serde(default)]
    data: HashMap<String, ForgeDataEntry>,
    #[serde(default)]
    processors: Vec<ForgeProcessor>,
}

#[derive(Debug, Deserialize)]
struct ForgeDataEntry {
    client: String,
}

#[derive(Debug, Deserialize)]
struct ForgeProcessor {
    #[serde(default)]
    sides: Vec<String>,
    jar: String,
    #[serde(default)]
    classpath: Vec<String>,
    #[serde(default)]
    args: Vec<String>,
}

async fn install_forge_like(
    downloader: &Downloader,
    paths: &LauncherPaths,
    vanilla: &VersionJson,
    loader_type: &str,
    mc_version: &str,
    loader_ver: &str,
    java_path: Option<&Path>,
    on_progress: Option<ProgressCallback>,
) -> AppResult<VersionJson> {
    let profile_id = format!("{}-{}-{}", loader_type, mc_version, loader_ver);
    let profile_dir = paths.versions_dir().join(&profile_id);
    let version_json_path = profile_dir.join(format!("{}.json", profile_id));
    let marker_path = profile_dir.join(".installed");

    if version_json_path.is_file() && marker_path.is_file() {
        let child: VersionJson = serde_json::from_slice(&fs::read(&version_json_path)?)?;
        return Ok(merge_version_jsons(vanilla.clone(), child));
    }

    let installer_url = if loader_type == "neoforge" {
        format!(
            "https://maven.neoforged.net/releases/net/neoforged/neoforge/{v}/neoforge-{v}-installer.jar",
            v = loader_ver
        )
    } else {
        format!(
            "https://maven.minecraftforge.net/net/minecraftforge/forge/{mc}-{v}/forge-{mc}-{v}-installer.jar",
            mc = mc_version,
            v = loader_ver
        )
    };

    let installer_jar = paths.temp_dir().join(format!("{}-installer.jar", profile_id));
    downloader
        .download_single(
            &format!("installer-{}", profile_id),
            &format!("{} {} Installer", loader_type, loader_ver),
            "modloader",
            DownloadItem {
                url: installer_url,
                dest: installer_jar.clone(),
                sha1: None,
                sha256: None,
                size: None,
            },
            on_progress.clone(),
        )
        .await?;

    // Extract version.json & install_profile.json from installer JAR
    let (version_bytes, profile_bytes) = {
        let file = File::open(&installer_jar)?;
        let mut archive = ZipArchive::new(file)?;
        let mut v_bytes = Vec::new();
        if let Ok(mut e) = archive.by_name("version.json") {
            e.read_to_end(&mut v_bytes)?;
        }
        let mut p_bytes = Vec::new();
        if let Ok(mut e) = archive.by_name("install_profile.json") {
            e.read_to_end(&mut p_bytes)?;
        }
        (v_bytes, p_bytes)
    };

    // Legacy Forge (<= 1.12.2) embeds versionInfo inside install_profile.json
    let child_version: VersionJson = if !version_bytes.is_empty() {
        atomic_write(&version_json_path, &version_bytes)?;
        serde_json::from_slice(&version_bytes)?
    } else if !profile_bytes.is_empty() {
        let raw_profile: serde_json::Value = serde_json::from_slice(&profile_bytes)?;
        let ver_info = raw_profile.get("versionInfo").ok_or_else(|| {
            AppError::Other("Invalid Forge installer: missing version.json / versionInfo".into())
        })?;
        let serialized = serde_json::to_vec_pretty(ver_info)?;
        atomic_write(&version_json_path, &serialized)?;
        serde_json::from_slice(&serialized)?
    } else {
        return Err(AppError::Other(
            "Forge/NeoForge installer archive missing version metadata".into(),
        ));
    };

    // Run modern Forge/NeoForge processors if present and Java is available
    if !profile_bytes.is_empty() {
        if let Ok(install_profile) = serde_json::from_slice::<ForgeInstallProfile>(&profile_bytes) {
            if !install_profile.processors.is_empty() {
                // Download installer libraries required by processors
                let mut proc_dls = Vec::new();
                for lib in &install_profile.libraries {
                    if let Some(art) = lib.downloads.as_ref().and_then(|d| d.artifact.as_ref()) {
                        let rel = art
                            .path
                            .clone()
                            .or_else(|| maven_coord_to_path(&lib.name));
                        if let Some(rel_path) = rel {
                            proc_dls.push(DownloadItem {
                                url: art.url.clone(),
                                dest: paths.libraries_dir().join(rel_path),
                                sha1: art.sha1.clone(),
                                sha256: None,
                                size: art.size,
                            });
                        }
                    }
                }
                if !proc_dls.is_empty() {
                    downloader
                        .download_batch(
                            &format!("proc-libs-{}", profile_id),
                            &format!("{} — библиотеки инсталлятора", loader_type),
                            "modloader-libs",
                            proc_dls,
                            12,
                            on_progress,
                        )
                        .await?;
                }

                // Extract maven/ entries bundled inside the installer JAR if any
                let _ = extract_installer_maven(&installer_jar, &paths.libraries_dir());

                // Execute client-side processors
                if let Some(java_bin) = java_path {
                    let client_jar = paths
                        .versions_dir()
                        .join(mc_version)
                        .join(format!("{}.jar", mc_version));
                    let mut data_map: HashMap<String, String> = HashMap::new();
                    data_map.insert(
                        "MINECRAFT_JAR".into(),
                        client_jar.to_string_lossy().to_string(),
                    );
                    data_map.insert("SIDE".into(), "client".into());
                    data_map.insert(
                        "INSTALLER".into(),
                        installer_jar.to_string_lossy().to_string(),
                    );
                    data_map.insert(
                        "ROOT".into(),
                        paths.root.to_string_lossy().to_string(),
                    );

                    for (k, entry) in &install_profile.data {
                        let val = &entry.client;
                        if val.starts_with('[') && val.ends_with(']') {
                            let coord = &val[1..val.len() - 1];
                            if let Some(rel) = maven_coord_to_path(coord) {
                                data_map.insert(
                                    k.clone(),
                                    paths.libraries_dir().join(rel).to_string_lossy().to_string(),
                                );
                            }
                        } else if val.starts_with('/') {
                            // Extract embedded data file from installer jar into temp dir (Zip Slip safe)
                            let raw_rel = val.trim_start_matches('/');
                            if let Ok(safe_rel) = crate::java::sanitize_archive_path(raw_rel) {
                                let extracted = profile_dir.join(&safe_rel);
                                if let Ok(f) = File::open(&installer_jar) {
                                    if let Ok(mut arc) = ZipArchive::new(f) {
                                        if let Ok(mut zf) = arc.by_name(raw_rel) {
                                            if let Some(p) = extracted.parent() {
                                                let _ = fs::create_dir_all(p);
                                            }
                                            if let Ok(mut out) = File::create(&extracted) {
                                                let _ = std::io::copy(&mut zf, &mut out);
                                            }
                                        }
                                    }
                                }
                                data_map.insert(k.clone(), extracted.to_string_lossy().to_string());
                            }
                        } else {
                            data_map.insert(k.clone(), val.trim_matches('\'').to_string());
                        }
                    }

                    let cp_sep = if cfg!(windows) { ";" } else { ":" };
                    for proc in &install_profile.processors {
                        if !proc.sides.is_empty() && !proc.sides.iter().any(|s| s == "client") {
                            continue;
                        }
                        let Some(jar_rel) = maven_coord_to_path(&proc.jar) else {
                            continue;
                        };
                        let jar_full = paths.libraries_dir().join(jar_rel);
                        let Some(main_class) = read_jar_main_class(&jar_full) else {
                            continue;
                        };

                        let mut cp_parts = vec![jar_full.to_string_lossy().to_string()];
                        for cp_coord in &proc.classpath {
                            if let Some(r) = maven_coord_to_path(cp_coord) {
                                cp_parts.push(
                                    paths.libraries_dir().join(r).to_string_lossy().to_string(),
                                );
                            }
                        }

                        let resolved_args: Vec<String> = proc
                            .args
                            .iter()
                            .map(|a| resolve_processor_arg(a, &data_map, &paths.libraries_dir()))
                            .collect();

                        let mut cmd = tokio::process::Command::new(java_bin);
                        cmd.arg("-cp")
                            .arg(cp_parts.join(cp_sep))
                            .arg(&main_class)
                            .args(&resolved_args);
                        #[cfg(windows)]
                        {
                            cmd.creation_flags(0x0800_0000);
                        }
                        let status = cmd.status().await?;
                        if !status.success() {
                            return Err(AppError::Other(format!(
                                "Modloader processor {} failed with status {}",
                                proc.jar, status
                            )));
                        }
                    }
                    let _ = fs::write(&marker_path, b"ok");
                } else if install_profile
                    .processors
                    .iter()
                    .all(|p| !p.sides.is_empty() && !p.sides.iter().any(|s| s == "client"))
                {
                    let _ = fs::write(&marker_path, b"ok");
                }
            } else {
                let _ = fs::write(&marker_path, b"ok");
            }
        } else {
            let _ = fs::write(&marker_path, b"ok");
        }
    }

    let _ = fs::remove_file(&installer_jar);
    Ok(merge_version_jsons(vanilla.clone(), child_version))
}

fn extract_installer_maven(installer_jar: &Path, libraries_dir: &Path) -> AppResult<()> {
    let file = File::open(installer_jar)?;
    let mut archive = ZipArchive::new(file)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let name = entry.name().to_string();
        if let Some(rel) = name.strip_prefix("maven/") {
            if entry.is_dir() || rel.is_empty() {
                continue;
            }
            let safe_rel = crate::java::sanitize_archive_path(rel)?;
            let dest = libraries_dir.join(safe_rel);
            if let Some(p) = dest.parent() {
                fs::create_dir_all(p)?;
            }
            let mut out = File::create(&dest)?;
            std::io::copy(&mut entry, &mut out)?;
        }
    }
    Ok(())
}

fn read_jar_main_class(jar_path: &Path) -> Option<String> {
    let file = File::open(jar_path).ok()?;
    let mut archive = ZipArchive::new(file).ok()?;
    let mut mf = archive.by_name("META-INF/MANIFEST.MF").ok()?;
    let mut content = String::new();
    mf.read_to_string(&mut content).ok()?;
    // Handle RFC 822 / JAR manifest continuation lines (leading single space)
    let mut main_class: Option<String> = None;
    for line in content.lines() {
        let trimmed_cr = line.trim_end_matches('\r');
        if let Some(ref mut mc) = main_class {
            if let Some(cont) = trimmed_cr.strip_prefix(' ') {
                mc.push_str(cont.trim_end());
                continue;
            } else {
                break;
            }
        }
        if let Some(mc) = trimmed_cr.strip_prefix("Main-Class:") {
            main_class = Some(mc.trim().to_string());
        }
    }
    main_class.filter(|s| !s.is_empty())
}

fn resolve_processor_arg(arg: &str, data: &HashMap<String, String>, libraries_dir: &Path) -> String {
    if arg.starts_with('[') && arg.ends_with(']') {
        let coord = &arg[1..arg.len() - 1];
        if let Some(rel) = maven_coord_to_path(coord) {
            return libraries_dir.join(rel).to_string_lossy().to_string();
        }
    }
    let mut out = arg.to_string();
    for (k, v) in data {
        let needle = format!("{{{}}}", k);
        if out.contains(&needle) {
            out = out.replace(&needle, v);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_loader_version_on_top_of_vanilla() {
        let vanilla = VersionJson {
            id: "1.21.4".into(),
            version_type: Some("release".into()),
            main_class: "net.minecraft.client.main.Main".into(),
            assets: Some("19".into()),
            asset_index: None,
            downloads: None,
            libraries: vec![Library {
                name: "org.ow2.asm:asm:9.3".into(),
                downloads: None,
                url: None,
                rules: vec![],
                natives: None,
                extract: None,
            }],
            java_version: None,
            arguments: None,
            minecraft_arguments: None,
            inherits_from: None,
        };
        let fabric = VersionJson {
            id: "fabric-loader-0.16.10-1.21.4".into(),
            version_type: Some("release".into()),
            main_class: "net.fabricmc.loader.impl.launch.knot.KnotClient".into(),
            assets: None,
            asset_index: None,
            downloads: None,
            libraries: vec![Library {
                name: "org.ow2.asm:asm:9.7.1".into(),
                downloads: None,
                url: None,
                rules: vec![],
                natives: None,
                extract: None,
            }],
            java_version: None,
            arguments: None,
            minecraft_arguments: None,
            inherits_from: Some("1.21.4".into()),
        };

        let merged = merge_version_jsons(vanilla, fabric);
        assert_eq!(merged.main_class, "net.fabricmc.loader.impl.launch.knot.KnotClient");
        assert_eq!(merged.assets.as_deref(), Some("19"));
        assert_eq!(merged.libraries[0].name, "org.ow2.asm:asm:9.7.1");
    }
}
