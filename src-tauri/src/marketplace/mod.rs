use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

use crate::config::LauncherPaths;
use crate::db::Database;
use crate::downloader::{DownloadItem, Downloader, ProgressCallback};
use crate::error::{AppError, AppResult};
use crate::instances::{self, CreateInstanceRequest, Instance};
use crate::java::sanitize_archive_path;
use crate::storage::{self, ResourceKind};

const MODRINTH_API: &str = "https://api.modrinth.com/v2";
const CURSEFORGE_API: &str = "https://api.curseforge.com/v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceProject {
    pub id: String,
    pub slug: String,
    pub source: String, // "modrinth" | "curseforge"
    pub project_type: String,
    pub title: String,
    pub description: String,
    pub author: String,
    pub icon_url: Option<String>,
    pub featured_gallery: Option<String>,
    pub downloads: u64,
    pub categories: Vec<String>,
    pub versions: Vec<String>,
    pub date_modified: Option<String>,
    pub website_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthHashProject {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub icon_url: Option<String>,
    pub project_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModUpdateItem {
    pub sha1: String,
    pub path: String,
    pub file_name: String,
    pub name: String,
    pub project_id: String,
    pub current_version: Option<String>,
    pub latest_version_id: String,
    pub latest_version_number: String,
    pub latest_file_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceSearchResponse {
    pub hits: Vec<MarketplaceProject>,
    pub total_hits: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceDependency {
    pub project_id: Option<String>,
    pub version_id: Option<String>,
    pub dependency_type: String, // "required" | "optional" | "incompatible"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceGalleryImage {
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub featured: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceDonationLink {
    pub id: String,
    pub platform: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceMember {
    pub username: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceProjectDetails {
    pub id: String,
    pub slug: String,
    pub source: String,
    pub project_type: String,
    pub title: String,
    pub description: String,
    pub body: String,
    pub body_format: String, // "markdown" | "html"
    pub icon_url: Option<String>,
    pub downloads: u64,
    pub followers: u64,
    pub published: Option<String>,
    pub updated: Option<String>,
    pub license: Option<String>,
    pub license_url: Option<String>,
    pub categories: Vec<String>,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub client_side: Option<String>,
    pub server_side: Option<String>,
    pub website_url: String,
    pub source_url: Option<String>,
    pub wiki_url: Option<String>,
    pub discord_url: Option<String>,
    pub issues_url: Option<String>,
    pub donation_urls: Vec<MarketplaceDonationLink>,
    pub members: Vec<MarketplaceMember>,
    pub gallery: Vec<MarketplaceGalleryImage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketplaceVersion {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub version_number: String,
    pub version_type: String, // "release" | "beta" | "alpha"
    pub changelog: Option<String>,
    pub date_published: Option<String>,
    pub downloads: u64,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub download_url: String,
    pub file_name: String,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub dependencies: Vec<MarketplaceDependency>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModUpdateReport {
    pub checked: usize,
    pub updated: usize,
    pub updated_names: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct MrSearchResp {
    hits: Vec<MrSearchHit>,
    total_hits: u64,
}

#[derive(Debug, Deserialize)]
struct MrSearchHit {
    project_id: String,
    slug: String,
    project_type: String,
    title: String,
    description: String,
    author: String,
    icon_url: Option<String>,
    #[serde(default)]
    featured_gallery: Option<String>,
    /// Search API also returns unfeatured gallery URLs; use them when there is no featured image.
    #[serde(default)]
    gallery: Vec<String>,
    downloads: u64,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    versions: Vec<String>,
    #[serde(default)]
    date_modified: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MrVersion {
    id: String,
    project_id: String,
    name: String,
    version_number: String,
    #[serde(default)]
    version_type: Option<String>,
    #[serde(default)]
    changelog: Option<String>,
    #[serde(default)]
    date_published: Option<String>,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    files: Vec<MrFile>,
    #[serde(default)]
    dependencies: Vec<MrDependency>,
}

#[derive(Debug, Deserialize)]
struct MrFile {
    url: String,
    filename: String,
    #[serde(default)]
    primary: bool,
    size: u64,
    hashes: HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct MrDependency {
    project_id: Option<String>,
    version_id: Option<String>,
    dependency_type: String,
}

pub async fn search_modrinth(
    client: &Client,
    query: &str,
    project_type: &str,
    mc_version: Option<&str>,
    loader: Option<&str>,
    categories: Option<&[String]>,
    sort: Option<&str>,
    offset: usize,
    limit: usize,
) -> AppResult<MarketplaceSearchResponse> {
    let mut facets: Vec<Vec<String>> = vec![vec![format!("project_type:{}", project_type)]];
    if let Some(v) = mc_version.filter(|s| !s.trim().is_empty()) {
        facets.push(vec![format!("versions:{}", v)]);
    }
    if project_type == "mod" || project_type == "modpack" {
        if let Some(l) = loader.filter(|s| !s.trim().is_empty() && *s != "vanilla") {
            facets.push(vec![format!("categories:{}", l.to_lowercase())]);
        }
    }
    if let Some(cats) = categories {
        for cat in cats {
            let trimmed = cat.trim();
            if !trimmed.is_empty() {
                facets.push(vec![format!("categories:{}", trimmed.to_lowercase())]);
            }
        }
    }

    let facets_json = serde_json::to_string(&facets)?;
    let index = sort.unwrap_or("relevance");

    let resp: MrSearchResp = client
        .get(format!("{}/search", MODRINTH_API))
        .query(&[
            ("query", query.to_string()),
            ("facets", facets_json),
            ("index", index.to_string()),
            ("offset", offset.to_string()),
            ("limit", limit.clamp(1, 50).to_string()),
        ])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let hits = resp
        .hits
        .into_iter()
        .map(|h| {
            let featured_gallery = h
                .featured_gallery
                .filter(|s| !s.trim().is_empty())
                .or_else(|| h.gallery.first().cloned());
            let web_seg = match h.project_type.as_str() {
                "modpack" => "modpack",
                "resourcepack" => "resourcepack",
                "shader" => "shader",
                "datapack" => "datapack",
                _ => "mod",
            };
            MarketplaceProject {
                id: h.project_id,
                website_url: format!("https://modrinth.com/{}/{}", web_seg, h.slug),
                slug: h.slug,
                source: "modrinth".to_string(),
                project_type: h.project_type,
                title: h.title,
                description: h.description,
                author: h.author,
                icon_url: h.icon_url,
                featured_gallery,
                downloads: h.downloads,
                categories: h.categories,
                versions: h.versions,
                date_modified: h.date_modified,
            }
        })
        .collect();

    Ok(MarketplaceSearchResponse {
        hits,
        total_hits: resp.total_hits,
    })
}

pub async fn get_modrinth_versions(
    client: &Client,
    project_id: &str,
    mc_version: Option<&str>,
    loader: Option<&str>,
) -> AppResult<Vec<MarketplaceVersion>> {
    let mut query_params: Vec<(&str, String)> = Vec::new();
    if let Some(v) = mc_version.filter(|s| !s.trim().is_empty()) {
        query_params.push(("game_versions", serde_json::to_string(&vec![v])?));
    }
    if let Some(l) = loader.filter(|s| !s.trim().is_empty() && *s != "vanilla") {
        query_params.push(("loaders", serde_json::to_string(&vec![l.to_lowercase()])?));
    }

    let raw: Vec<MrVersion> = client
        .get(format!("{}/project/{}/version", MODRINTH_API, project_id))
        .query(&query_params)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    Ok(raw.into_iter().filter_map(map_mr_version).collect())
}

fn map_mr_version(v: MrVersion) -> Option<MarketplaceVersion> {
    let primary = v
        .files
        .iter()
        .find(|f| f.primary)
        .or_else(|| v.files.first())?;
    Some(MarketplaceVersion {
        id: v.id,
        project_id: v.project_id,
        name: v.name,
        version_number: v.version_number,
        version_type: v.version_type.unwrap_or_else(|| "release".into()),
        changelog: v.changelog,
        date_published: v.date_published,
        downloads: v.downloads,
        game_versions: v.game_versions,
        loaders: v.loaders,
        download_url: primary.url.clone(),
        file_name: primary.filename.clone(),
        sha1: primary.hashes.get("sha1").cloned(),
        size: Some(primary.size),
        dependencies: v
            .dependencies
            .into_iter()
            .map(|d| MarketplaceDependency {
                project_id: d.project_id,
                version_id: d.version_id,
                dependency_type: d.dependency_type,
            })
            .collect(),
    })
}

/// Fetches project summaries (title, icon, slug, type) for a list of Modrinth project IDs in one batch.
pub async fn get_modrinth_projects_batch(
    client: &Client,
    project_ids: &[String],
) -> AppResult<Vec<ModrinthHashProject>> {
    let mut unique: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for id in project_ids {
        let trimmed = id.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            unique.push(trimmed.to_string());
        }
    }
    if unique.is_empty() {
        return Ok(Vec::new());
    }

    #[derive(Deserialize)]
    struct MrBatchProject {
        id: String,
        slug: String,
        title: String,
        #[serde(default)]
        description: String,
        icon_url: Option<String>,
        #[serde(default)]
        project_type: String,
    }

    let mut out = Vec::new();
    for chunk in unique.chunks(50) {
        let ids_json = serde_json::to_string(chunk)?;
        let resp = client
            .get(format!("{}/projects", MODRINTH_API))
            .query(&[("ids", ids_json)])
            .send()
            .await?;
        if !resp.status().is_success() {
            continue;
        }
        let projects: Vec<MrBatchProject> = resp.json().await.unwrap_or_default();
        for p in projects {
            out.push(ModrinthHashProject {
                project_id: p.id,
                slug: p.slug,
                title: p.title,
                description: p.description,
                icon_url: p.icon_url,
                project_type: p.project_type,
            });
        }
    }
    Ok(out)
}

/// Installs a Modrinth project version (and recursively its `required` dependencies) into global CAS + instance hardlink.
pub async fn install_modrinth_project(
    downloader: &Downloader,
    paths: &LauncherPaths,
    instance_dir: &Path,
    project_id: &str,
    version_id: Option<&str>,
    mc_version: &str,
    loader: &str,
    kind: ResourceKind,
    on_progress: Option<ProgressCallback>,
) -> AppResult<Vec<String>> {
    let mut visited: HashSet<String> = HashSet::new();
    let mut installed_files: Vec<String> = Vec::new();
    let mut queue: Vec<(Option<String>, Option<String>)> = vec![(
        Some(project_id.to_string()),
        version_id.map(String::from),
    )];

    while let Some((pid_opt, vid_opt)) = queue.pop() {
        if let Some(ref pid) = pid_opt {
            if visited.contains(pid) {
                continue;
            }
        }

        let chosen: MarketplaceVersion = if let Some(exact_vid) = vid_opt {
            let raw: MrVersion = downloader
                .client()
                .get(format!("{}/version/{}", MODRINTH_API, exact_vid))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            map_mr_version(raw)
                .ok_or_else(|| AppError::NotFound("Version has no downloadable files".into()))?
        } else if let Some(pid) = pid_opt {
            let filter_loader = if kind == ResourceKind::Mod || kind == ResourceKind::Plugin {
                Some(loader)
            } else {
                None
            };
            let versions =
                get_modrinth_versions(downloader.client(), &pid, Some(mc_version), filter_loader)
                    .await?;
            versions
                .into_iter()
                .next()
                .ok_or_else(|| {
                    AppError::NotFound(format!(
                        "No compatible version found for project {} (MC {} / {})",
                        pid, mc_version, loader
                    ))
                })?
        } else {
            continue;
        };

        if !visited.insert(chosen.project_id.clone()) {
            continue;
        }

        let target_path = instance_dir.join(kind.folder_name()).join(&chosen.file_name);
        if !target_path.is_file() {
            // Download to temp, store in CAS, hardlink into instance
            let tmp_dest = paths.temp_dir().join(&chosen.file_name);
            downloader
                .download_single(
                    &format!("mr-{}", chosen.id),
                    &chosen.name,
                    "downloading",
                    DownloadItem {
                        url: chosen.download_url.clone(),
                        dest: tmp_dest.clone(),
                        sha1: chosen.sha1.clone(),
                        sha256: None,
                        size: chosen.size,
                    },
                    on_progress.clone(),
                )
                .await?;

            let (_sha1, pool_path) = storage::store_in_cas(paths, &tmp_dest)?;
            storage::hardlink_or_copy(&pool_path, &target_path)?;
            let _ = fs::remove_file(&tmp_dest);
            installed_files.push(chosen.file_name.clone());
        }

        // Enqueue required dependencies (supporting both project_id and version_id-only entries)
        for dep in chosen.dependencies {
            if dep.dependency_type == "required" {
                let already = dep
                    .project_id
                    .as_deref()
                    .map(|id| visited.contains(id))
                    .unwrap_or(false);
                if !already && (dep.project_id.is_some() || dep.version_id.is_some()) {
                    queue.push((dep.project_id, dep.version_id));
                }
            }
        }
    }

    Ok(installed_files)
}

/// Checks all installed mods in an instance against Modrinth by SHA-1 and returns which ones have updates available.
pub async fn check_instance_mod_updates_modrinth(
    client: &Client,
    instance_dir: &Path,
    mc_version: &str,
    loader: &str,
) -> AppResult<Vec<ModUpdateItem>> {
    let installed = storage::list_instance_resources(instance_dir, ResourceKind::Mod)?;
    if installed.is_empty() {
        return Ok(Vec::new());
    }

    let hashes: Vec<String> = installed.iter().map(|r| r.sha1.clone()).collect();
    let by_hash: HashMap<String, _> = installed
        .iter()
        .map(|r| (r.sha1.to_lowercase(), r.clone()))
        .collect();

    let loaders = if loader == "vanilla" || loader.is_empty() {
        vec!["fabric".to_string(), "forge".to_string(), "neoforge".to_string()]
    } else {
        vec![loader.to_lowercase()]
    };

    let resp: HashMap<String, MrVersion> = client
        .post(format!("{}/version_files/update", MODRINTH_API))
        .json(&json!({
            "hashes": hashes,
            "algorithm": "sha1",
            "loaders": loaders,
            "game_versions": [mc_version]
        }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let mut updates = Vec::new();
    for (old_hash, latest_raw) in resp {
        let Some(latest) = map_mr_version(latest_raw) else {
            continue;
        };
        if latest.sha1.as_deref().map(|s| s.to_lowercase()) == Some(old_hash.to_lowercase()) {
            continue;
        }
        let Some(old_res) = by_hash.get(&old_hash.to_lowercase()) else {
            continue;
        };
        updates.push(ModUpdateItem {
            sha1: old_res.sha1.clone(),
            path: old_res.path.clone(),
            file_name: old_res.file_name.clone(),
            name: old_res.name.clone(),
            project_id: latest.project_id,
            current_version: old_res.version.clone(),
            latest_version_id: latest.id,
            latest_version_number: latest.version_number,
            latest_file_name: latest.file_name,
        });
    }
    updates.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(updates)
}

/// Checks all installed mods in an instance against Modrinth by SHA-1 and updates outdated ones in 1 click.
pub async fn update_instance_mods_modrinth(
    downloader: &Downloader,
    paths: &LauncherPaths,
    instance_dir: &Path,
    mc_version: &str,
    loader: &str,
    on_progress: Option<ProgressCallback>,
) -> AppResult<ModUpdateReport> {
    let installed = storage::list_instance_resources(instance_dir, ResourceKind::Mod)?;
    if installed.is_empty() {
        return Ok(ModUpdateReport {
            checked: 0,
            updated: 0,
            updated_names: Vec::new(),
        });
    }

    let hashes: Vec<String> = installed.iter().map(|r| r.sha1.to_lowercase()).collect();
    let by_hash: HashMap<String, _> = installed
        .iter()
        .map(|r| (r.sha1.to_lowercase(), r.clone()))
        .collect();

    let loaders = if loader == "vanilla" || loader.is_empty() {
        vec!["fabric".to_string(), "forge".to_string(), "neoforge".to_string()]
    } else {
        vec![loader.to_lowercase()]
    };

    let resp: HashMap<String, MrVersion> = downloader
        .client()
        .post(format!("{}/version_files/update", MODRINTH_API))
        .json(&json!({
            "hashes": hashes,
            "algorithm": "sha1",
            "loaders": loaders,
            "game_versions": [mc_version]
        }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let mut updated_names = Vec::new();
    let has_any_update = resp.iter().any(|(old_hash, latest_raw)| {
        let primary_sha1 = latest_raw
            .files
            .iter()
            .find(|f| f.primary)
            .or_else(|| latest_raw.files.first())
            .and_then(|f| f.hashes.get("sha1"));
        primary_sha1.map(|s| s != old_hash).unwrap_or(false)
    });
    if has_any_update {
        let _ = storage::create_mod_snapshot(paths, instance_dir, "Перед обновлением модов");
    }
    for (old_hash, latest_raw) in resp {
        let Some(latest) = map_mr_version(latest_raw) else {
            continue;
        };
        if latest.sha1.as_deref().map(|s| s.to_lowercase()) == Some(old_hash.to_lowercase()) {
            continue; // Already up to date
        }
        let Some(old_res) = by_hash.get(&old_hash.to_lowercase()) else {
            continue;
        };

        let safe_name = Path::new(&latest.file_name)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .filter(|n| !n.is_empty() && n != "." && n != "..")
            .ok_or_else(|| AppError::Security("Invalid remote mod filename".into()))?;
        let tmp = paths
            .temp_dir()
            .join(format!("mod-upd-{}-{}", uuid::Uuid::new_v4(), safe_name));
        downloader
            .download_single(
                &format!("mod-upd-{}", latest.id),
                &format!("Обновление {}", old_res.name),
                "updating",
                DownloadItem {
                    url: latest.download_url,
                    dest: tmp.clone(),
                    sha1: latest.sha1,
                    sha256: None,
                    size: latest.size,
                },
                on_progress.clone(),
            )
            .await?;

        let (_, pool) = storage::store_in_cas(paths, &tmp)?;
        let final_name = if old_res.enabled {
            safe_name
        } else {
            format!("{}.disabled", safe_name)
        };
        let new_target = instance_dir.join("mods").join(&final_name);
        storage::hardlink_or_copy(&pool, &new_target)?;
        let _ = fs::remove_file(&tmp);
        if Path::new(&old_res.path) != new_target {
            let _ = fs::remove_file(&old_res.path);
        }
        updated_names.push(old_res.name.clone());
    }

    Ok(ModUpdateReport {
        checked: installed.len(),
        updated: updated_names.len(),
        updated_names,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MrPackIndex {
    name: String,
    #[serde(default)]
    summary: Option<String>,
    dependencies: HashMap<String, String>,
    #[serde(default)]
    files: Vec<MrPackFile>,
}

#[derive(Debug, Deserialize)]
struct MrPackFile {
    path: String,
    hashes: HashMap<String, String>,
    #[serde(default)]
    downloads: Vec<String>,
    #[serde(rename = "fileSize")]
    file_size: Option<u64>,
    env: Option<HashMap<String, String>>,
}

/// Installs a Modrinth `.mrpack` modpack file into a brand-new isolated Supex instance.
pub async fn install_mrpack(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    mrpack_path: &Path,
    name_override: Option<String>,
    on_progress: Option<ProgressCallback>,
) -> AppResult<Instance> {
    let index: MrPackIndex = {
        let f = File::open(mrpack_path)?;
        let mut arc = ZipArchive::new(f)?;
        let mut entry = arc
            .by_name("modrinth.index.json")
            .map_err(|_| AppError::Validation("Invalid .mrpack: missing modrinth.index.json".into()))?;
        let mut s = String::new();
        entry.read_to_string(&mut s)?;
        serde_json::from_str(&s)?
    };

    let mc_version = index
        .dependencies
        .get("minecraft")
        .cloned()
        .ok_or_else(|| AppError::Validation(".mrpack missing minecraft version".into()))?;

    let (loader_type, loader_version) = if let Some(v) = index.dependencies.get("fabric-loader") {
        ("fabric".to_string(), Some(v.clone()))
    } else if let Some(v) = index.dependencies.get("quilt-loader") {
        ("quilt".to_string(), Some(v.clone()))
    } else if let Some(v) = index.dependencies.get("neoforge") {
        ("neoforge".to_string(), Some(v.clone()))
    } else if let Some(v) = index.dependencies.get("forge") {
        ("forge".to_string(), Some(v.clone()))
    } else {
        ("vanilla".to_string(), None)
    };

    let inst = instances::create_instance(
        db,
        paths,
        CreateInstanceRequest {
            name: name_override
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(index.name),
            mc_version,
            loader_type,
            loader_version,
            group_name: Some("Modpacks".into()),
            description: index.summary,
            icon_path: None,
            icon_data_url: None,
            java_path: None,
            min_memory_mb: Some(512),
            max_memory_mb: Some(4096),
            jvm_args: vec![],
            window_width: None,
            window_height: None,
            fullscreen: false,
        },
    )?;

    let inst_dir = PathBuf::from(&inst.dir_path);

    // Download all client files declared in modrinth.index.json
    let mut dl_items = Vec::new();
    for mf in index.files {
        if let Some(env_map) = &mf.env {
            if env_map.get("client").map(|s| s.as_str()) == Some("unsupported") {
                continue;
            }
        }
        let Some(url) = mf.downloads.first() else {
            continue;
        };
        let safe_rel = sanitize_archive_path(&mf.path)?;
        dl_items.push(DownloadItem {
            url: url.clone(),
            dest: inst_dir.join(safe_rel),
            sha1: mf.hashes.get("sha1").cloned(),
            sha256: None,
            size: mf.file_size,
        });
    }

    downloader
        .download_batch(
            &format!("mrpack-{}", inst.id),
            &format!("Установка модпака {}", inst.name),
            "modpack",
            dl_items,
            12,
            on_progress,
        )
        .await?;

    // Extract overrides/ and client-overrides/ safely with Zip Slip protection
    let f = File::open(mrpack_path)?;
    let mut arc = ZipArchive::new(f)?;
    for i in 0..arc.len() {
        let mut entry = arc.by_index(i)?;
        let raw_name = entry.name().to_string();
        let rel = raw_name
            .strip_prefix("overrides/")
            .or_else(|| raw_name.strip_prefix("client-overrides/"));
        let Some(rel_str) = rel else {
            continue;
        };
        if rel_str.is_empty() || entry.is_dir() {
            continue;
        }
        let safe_rel = sanitize_archive_path(rel_str)?;
        let out_path = inst_dir.join(safe_rel);
        if let Some(p) = out_path.parent() {
            fs::create_dir_all(p)?;
        }
        let mut out_f = File::create(&out_path)?;
        std::io::copy(&mut entry, &mut out_f)?;
    }

    Ok(inst)
}

// ─── Modpack In-Place Update (1.5) ────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledModpackMeta {
    pub source: String,
    pub project_id: String,
    pub version_id: String,
    pub version_number: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackUpdateInfo {
    pub project_id: String,
    pub title: String,
    pub current_version_id: String,
    pub current_version_number: String,
    pub latest_version_id: String,
    pub latest_version_number: String,
    pub changelog: Option<String>,
    pub mc_version: Option<String>,
}

pub fn save_installed_modpack_meta(
    instance_dir: &Path,
    meta: &InstalledModpackMeta,
) -> AppResult<()> {
    crate::config::atomic_write_json(&instance_dir.join("supex-modpack.json"), meta)
}

pub fn load_installed_modpack_meta(instance_dir: &Path) -> Option<InstalledModpackMeta> {
    let raw = fs::read_to_string(instance_dir.join("supex-modpack.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub async fn check_modpack_update(
    client: &Client,
    instance_dir: &Path,
) -> AppResult<Option<ModpackUpdateInfo>> {
    let Some(meta) = load_installed_modpack_meta(instance_dir) else {
        return Ok(None);
    };
    if meta.source != "modrinth" {
        return Ok(None);
    }
    let versions = get_modrinth_versions(client, &meta.project_id, None, None).await?;
    let Some(latest) = versions.into_iter().next() else {
        return Ok(None);
    };
    if latest.id == meta.version_id {
        return Ok(None);
    }
    Ok(Some(ModpackUpdateInfo {
        project_id: meta.project_id,
        title: meta.title,
        current_version_id: meta.version_id,
        current_version_number: meta.version_number,
        latest_version_id: latest.id,
        latest_version_number: latest.version_number,
        changelog: latest.changelog,
        mc_version: latest.game_versions.first().cloned(),
    }))
}

pub async fn apply_modpack_update(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    instance_id: &str,
    version_id: &str,
    on_progress: Option<ProgressCallback>,
) -> AppResult<Instance> {
    let inst = instances::get_instance(db, paths, instance_id)?
        .ok_or_else(|| AppError::NotFound("Инстанс не найден".into()))?;
    let inst_dir = PathBuf::from(&inst.dir_path);
    let meta = load_installed_modpack_meta(&inst_dir)
        .ok_or_else(|| AppError::Validation("Этот инстанс не привязан к модпаку Modrinth".into()))?;

    // Save rollback snapshot before replacing mods
    let _ = storage::create_mod_snapshot(
        paths,
        &inst_dir,
        &format!("До обновления сборки ({})", meta.version_number),
    );

    let raw: MrVersion = downloader
        .client()
        .get(format!("{}/version/{}", MODRINTH_API, version_id))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let chosen = map_mr_version(raw)
        .ok_or_else(|| AppError::NotFound("У версии модпака нет файла .mrpack".into()))?;

    let safe_mrpack_name = Path::new(&chosen.file_name)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|n| !n.is_empty() && n != "." && n != "..")
        .unwrap_or_else(|| "modpack.mrpack".to_string());
    let tmp_mrpack = paths
        .temp_dir()
        .join(format!("mp-upd-{}-{}", uuid::Uuid::new_v4(), safe_mrpack_name));
    downloader
        .download_single(
            &format!("mp-upd-{}", chosen.id),
            &format!("Обновление сборки {}", meta.title),
            "updating",
            DownloadItem {
                url: chosen.download_url,
                dest: tmp_mrpack.clone(),
                sha1: chosen.sha1,
                sha256: None,
                size: chosen.size,
            },
            on_progress.clone(),
        )
        .await?;

    let index: MrPackIndex = {
        let f = File::open(&tmp_mrpack)?;
        let mut arc = ZipArchive::new(f)?;
        let mut entry = arc
            .by_name("modrinth.index.json")
            .map_err(|_| AppError::Validation("Invalid .mrpack".into()))?;
        let mut s = String::new();
        entry.read_to_string(&mut s)?;
        serde_json::from_str(&s)?
    };

    // Prepare and download all new pack files BEFORE touching mods/ so failed downloads never wipe mods
    let mut dl_items = Vec::new();
    let mut cas_links: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut file_mappings: Vec<(PathBuf, PathBuf)> = Vec::new();
    for f in &index.files {
        if let Some(env) = &f.env {
            if env.get("client").map(|s| s.as_str()) == Some("unsupported") {
                continue;
            }
        }
        let Some(url) = f.downloads.first() else {
            continue;
        };
        let safe_rel = sanitize_archive_path(&f.path)?;
        let target = inst_dir.join(&safe_rel);
        let sha1 = f.hashes.get("sha1").cloned();
        if let Some(ref h) = sha1 {
            let pool = storage::cas_object_path(paths, h);
            if pool.is_file() {
                cas_links.push((pool, target));
                continue;
            }
        }
        let tmp = paths.temp_dir().join(format!(
            "mrp-{}-{}",
            uuid::Uuid::new_v4(),
            safe_rel
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "file.bin".into())
        ));
        dl_items.push(DownloadItem {
            url: url.clone(),
            dest: tmp.clone(),
            sha1,
            sha256: f.hashes.get("sha256").cloned(),
            size: f.file_size,
        });
        file_mappings.push((tmp, target));
    }

    if !dl_items.is_empty() {
        downloader
            .download_batch(
                &format!("mp-upd-files-{}", chosen.id),
                &format!("Файлы сборки {}", meta.title),
                "downloading",
                dl_items,
                8,
                on_progress,
            )
            .await?;
    }

    // Now that all downloads succeeded, clear old mods/ while preserving saves/, screenshots/, options.txt, servers.dat
    let mods_dir = inst_dir.join("mods");
    if mods_dir.is_dir() {
        for e in fs::read_dir(&mods_dir)?.flatten() {
            if e.path().is_file() {
                let _ = fs::remove_file(e.path());
            }
        }
    }

    for (pool, target) in cas_links {
        storage::hardlink_or_copy(&pool, &target)?;
    }
    for (tmp, target) in file_mappings {
        if tmp.is_file() {
            let (_, pool) = storage::store_in_cas(paths, &tmp)?;
            storage::hardlink_or_copy(&pool, &target)?;
            let _ = fs::remove_file(&tmp);
        }
    }

    // Extract overrides/ safely without touching user saves/screenshots/options.txt/servers.dat
    {
        let f = File::open(&tmp_mrpack)?;
        let mut arc = ZipArchive::new(f)?;
        for i in 0..arc.len() {
            let mut entry = arc.by_index(i)?;
            let raw_name = entry.name().to_string();
            let rel = raw_name
                .strip_prefix("overrides/")
                .or_else(|| raw_name.strip_prefix("client-overrides/"));
            let Some(rel_str) = rel else {
                continue;
            };
            if rel_str.is_empty() || entry.is_dir() {
                continue;
            }
            let low = rel_str.to_lowercase();
            if low.starts_with("saves/")
                || low.starts_with("screenshots/")
                || low == "options.txt"
                || low == "servers.dat"
            {
                continue;
            }
            let safe_rel = sanitize_archive_path(rel_str)?;
            let out_path = inst_dir.join(safe_rel);
            if let Some(p) = out_path.parent() {
                fs::create_dir_all(p)?;
            }
            let mut out_f = File::create(&out_path)?;
            std::io::copy(&mut entry, &mut out_f)?;
        }
    }
    let _ = fs::remove_file(&tmp_mrpack);

    let mc_version = index
        .dependencies
        .get("minecraft")
        .cloned()
        .unwrap_or(inst.mc_version.clone());
    let (loader_type, loader_version) = if let Some(v) = index.dependencies.get("fabric-loader") {
        ("fabric".to_string(), Some(v.clone()))
    } else if let Some(v) = index.dependencies.get("quilt-loader") {
        ("quilt".to_string(), Some(v.clone()))
    } else if let Some(v) = index.dependencies.get("neoforge") {
        ("neoforge".to_string(), Some(v.clone()))
    } else if let Some(v) = index.dependencies.get("forge") {
        ("forge".to_string(), Some(v.clone()))
    } else {
        (inst.loader_type.clone(), inst.loader_version.clone())
    };

    let updated = instances::update_instance(
        db,
        paths,
        instances::UpdateInstanceRequest {
            id: inst.id.clone(),
            name: None,
            group_name: None,
            description: None,
            mc_version: Some(mc_version),
            loader_type: Some(loader_type),
            loader_version,
            icon_path: None,
            clear_icon: None,
            java_path: None,
            clear_java_path: None,
            min_memory_mb: None,
            max_memory_mb: None,
            jvm_args: None,
            window_width: None,
            window_height: None,
            fullscreen: None,
            account_id: None,
            tags: None,
            jvm_preset: None,
            game_args: None,
            env_vars: None,
            pre_launch_command: None,
            post_exit_command: None,
            wrapper_command: None,
            quick_play_type: None,
            quick_play_target: None,
            use_global_memory: None,
            use_global_jvm_args: None,
        },
    )?;

    save_installed_modpack_meta(
        &inst_dir,
        &InstalledModpackMeta {
            source: "modrinth".into(),
            project_id: meta.project_id,
            version_id: chosen.id,
            version_number: chosen.version_number,
            title: meta.title,
        },
    )?;

    Ok(updated)
}

// ─── Instance Share Code Export / Import (2.3) ────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ShareCodePayload {
    v: u8,
    name: String,
    mc: String,
    loader: String,
    lv: Option<String>,
    mods: Vec<String>,
}

/// Generates a compact `SUPEX:...` share code containing the instance's MC/loader and Modrinth mod project IDs.
pub async fn export_instance_share_code(
    db: &Database,
    paths: &LauncherPaths,
    client: &Client,
    instance_id: &str,
) -> AppResult<String> {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use flate2::{write::DeflateEncoder, Compression};

    let inst = instances::get_instance(db, paths, instance_id)?
        .ok_or_else(|| AppError::NotFound("Инстанс не найден".into()))?;
    let mods = storage::list_instance_resources(Path::new(&inst.dir_path), ResourceKind::Mod)?;
    let hashes: Vec<String> = mods
        .iter()
        .filter(|m| m.enabled && !m.sha1.is_empty())
        .map(|m| m.sha1.clone())
        .collect();
    let looked = lookup_modrinth_projects_by_hashes(client, &hashes).await.unwrap_or_default();
    let mut mod_ids: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for proj in looked.values() {
        if seen.insert(proj.project_id.clone()) {
            mod_ids.push(proj.project_id.clone());
        }
    }
    mod_ids.sort();

    let payload = ShareCodePayload {
        v: 1,
        name: inst.name,
        mc: inst.mc_version,
        loader: inst.loader_type,
        lv: inst.loader_version,
        mods: mod_ids,
    };
    let json_bytes = serde_json::to_vec(&payload)?;
    let mut enc = DeflateEncoder::new(Vec::new(), Compression::best());
    enc.write_all(&json_bytes)?;
    let compressed = enc.finish()?;
    Ok(format!("SUPEX:{}", URL_SAFE_NO_PAD.encode(compressed)))
}

/// Imports a `SUPEX:...` (or legacy `SUPEX1:...`) share code by creating a new instance and downloading all referenced Modrinth mods.
pub async fn import_instance_share_code(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    code: &str,
    name_override: Option<String>,
    on_progress: Option<ProgressCallback>,
) -> AppResult<Instance> {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use flate2::read::DeflateDecoder;

    let trimmed = code.trim();
    let body = trimmed
        .strip_prefix("SUPEX:")
        .or_else(|| trimmed.strip_prefix("SUPEX1:"))
        .ok_or_else(|| AppError::Validation("Код сборки должен начинаться с SUPEX:".into()))?;
    let compressed = URL_SAFE_NO_PAD
        .decode(body.trim())
        .map_err(|_| AppError::Validation("Некорректный формат кода сборки".into()))?;
    const MAX_SHARE_PAYLOAD: u64 = 2 * 1024 * 1024;
    let dec = DeflateDecoder::new(&compressed[..]);
    let mut raw = Vec::new();
    dec.take(MAX_SHARE_PAYLOAD + 1)
        .read_to_end(&mut raw)
        .map_err(|_| AppError::Validation("Повреждённый код сборки".into()))?;
    if raw.len() as u64 > MAX_SHARE_PAYLOAD {
        return Err(AppError::Security("Код сборки превышает допустимый размер".into()));
    }
    let payload: ShareCodePayload = serde_json::from_slice(&raw)?;

    let inst = instances::create_instance(
        db,
        paths,
        CreateInstanceRequest {
            name: name_override
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(payload.name),
            mc_version: payload.mc.clone(),
            loader_type: payload.loader.clone(),
            loader_version: payload.lv.clone(),
            group_name: None,
            description: Some(format!(
                "Импортировано по коду сборки Supex ({} модов)",
                payload.mods.len()
            )),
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

    let inst_dir = PathBuf::from(&inst.dir_path);
    for pid in payload.mods {
        let _ = install_modrinth_project(
            downloader,
            paths,
            &inst_dir,
            &pid,
            None,
            &payload.mc,
            &payload.loader,
            ResourceKind::Mod,
            on_progress.clone(),
        )
        .await;
    }

    Ok(inst)
}
pub fn export_instance_mrpack(inst: &Instance, dest_path: &Path) -> AppResult<String> {
    let inst_dir = PathBuf::from(&inst.dir_path);
    let mut deps = HashMap::new();
    deps.insert("minecraft".to_string(), inst.mc_version.clone());
    if let Some(lv) = &inst.loader_version {
        let key = match inst.loader_type.as_str() {
            "fabric" => "fabric-loader",
            "quilt" => "quilt-loader",
            "neoforge" => "neoforge",
            "forge" => "forge",
            _ => "",
        };
        if !key.is_empty() {
            deps.insert(key.to_string(), lv.clone());
        }
    }

    let index = json!({
        "formatVersion": 1,
        "game": "minecraft",
        "versionId": "1.0.0",
        "name": inst.name,
        "summary": inst.description.clone().unwrap_or_default(),
        "files": [],
        "dependencies": deps
    });

    if let Some(p) = dest_path.parent() {
        fs::create_dir_all(p)?;
    }
    let file = File::create(dest_path)?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    zip.start_file("modrinth.index.json", opts)?;
    zip.write_all(serde_json::to_string_pretty(&index)?.as_bytes())?;

    for sub in ["mods", "config", "resourcepacks", "shaderpacks"] {
        let src_sub = inst_dir.join(sub);
        if src_sub.is_dir() {
            add_dir_to_zip(&mut zip, &src_sub, &format!("overrides/{}", sub), opts)?;
        }
    }

    zip.finish()?;
    Ok(dest_path.to_string_lossy().to_string())
}

fn add_dir_to_zip(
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
            add_dir_to_zip(zip, &p, &entry_path, opts)?;
        } else if p.is_file() {
            zip.start_file(&entry_path, opts)?;
            let mut f = File::open(&p)?;
            std::io::copy(&mut f, zip)?;
        }
    }
    Ok(())
}

/// Searches CurseForge Core API v1 when an API key is configured.
pub async fn search_curseforge(
    client: &Client,
    api_key: &str,
    query: &str,
    project_type: &str,
    mc_version: Option<&str>,
    offset: usize,
    limit: usize,
) -> AppResult<MarketplaceSearchResponse> {
    if api_key.trim().is_empty() {
        return Err(AppError::Validation(
            "Для поиска по CurseForge укажите API-ключ в Настройках.".into(),
        ));
    }
    let class_id = match project_type {
        "modpack" => 4471,
        "resourcepack" => 12,
        "shader" => 6552,
        "world" => 17,
        "datapack" => 6945,
        _ => 6, // Mods
    };

    let mut params = vec![
        ("gameId", "432".to_string()),
        ("classId", class_id.to_string()),
        ("searchFilter", query.to_string()),
        ("index", offset.to_string()),
        ("pageSize", limit.clamp(1, 50).to_string()),
    ];
    if let Some(v) = mc_version.filter(|s| !s.trim().is_empty()) {
        params.push(("gameVersion", v.to_string()));
    }

    let raw: serde_json::Value = client
        .get(format!("{}/mods/search", CURSEFORGE_API))
        .header("x-api-key", api_key)
        .query(&params)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let mut hits = Vec::new();
    if let Some(arr) = raw.get("data").and_then(|d| d.as_array()) {
        for item in arr {
            let id = item.get("id").and_then(|x| x.as_u64()).unwrap_or(0);
            let slug = item
                .get("slug")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            hits.push(MarketplaceProject {
                id: id.to_string(),
                slug: slug.clone(),
                source: "curseforge".to_string(),
                project_type: project_type.to_string(),
                title: item
                    .get("name")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                description: item
                    .get("summary")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                author: item
                    .get("authors")
                    .and_then(|a| a.as_array())
                    .and_then(|a| a.first())
                    .and_then(|a| a.get("name"))
                    .and_then(|n| n.as_str())
                    .unwrap_or("Unknown")
                    .to_string(),
                icon_url: item
                    .get("logo")
                    .and_then(|l| l.get("thumbnailUrl"))
                    .and_then(|u| u.as_str())
                    .map(String::from),
                featured_gallery: item
                    .get("screenshots")
                    .and_then(|s| s.as_array())
                    .and_then(|a| a.first())
                    .and_then(|s| s.get("url"))
                    .and_then(|u| u.as_str())
                    .map(String::from),
                downloads: item
                    .get("downloadCount")
                    .and_then(|x| x.as_u64())
                    .unwrap_or(0),
                categories: vec![],
                versions: item
                    .get("latestFilesIndexes")
                    .and_then(|a| a.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|x| {
                                x.get("gameVersion").and_then(|v| v.as_str()).map(String::from)
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
                date_modified: item
                    .get("dateModified")
                    .and_then(|x| x.as_str())
                    .map(String::from),
                website_url: item
                    .get("links")
                    .and_then(|l| l.get("websiteUrl"))
                    .and_then(|u| u.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| format!("https://www.curseforge.com/minecraft/mc-mods/{}", slug)),
            });
        }
    }

    let total = raw
        .get("pagination")
        .and_then(|p| p.get("totalCount"))
        .and_then(|t| t.as_u64())
        .unwrap_or(hits.len() as u64);

    Ok(MarketplaceSearchResponse {
        hits,
        total_hits: total,
    })
}

/// Fetches full project details (body, gallery, links, versions, loaders) from Modrinth or CurseForge.
pub async fn get_project_details(
    client: &Client,
    source: &str,
    project_id: &str,
    curseforge_api_key: Option<&str>,
) -> AppResult<MarketplaceProjectDetails> {
    if source == "curseforge" {
        let key = curseforge_api_key.unwrap_or("").trim();
        if key.is_empty() {
            return Err(AppError::Validation(
                "Укажите CurseForge API Key в Настройках -> Сеть.".into(),
            ));
        }
        let mod_resp: serde_json::Value = client
            .get(format!("{}/mods/{}", CURSEFORGE_API, project_id))
            .header("x-api-key", key)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let data = mod_resp
            .get("data")
            .ok_or_else(|| AppError::NotFound("CurseForge project not found".into()))?;

        let desc_resp: serde_json::Value = client
            .get(format!("{}/mods/{}/description", CURSEFORGE_API, project_id))
            .header("x-api-key", key)
            .send()
            .await?
            .json()
            .await
            .unwrap_or_else(|_| json!({}));

        let body = desc_resp
            .get("data")
            .and_then(|d| d.as_str())
            .unwrap_or("")
            .to_string();

        let gallery = data
            .get("screenshots")
            .and_then(|s| s.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|s| {
                        Some(MarketplaceGalleryImage {
                            url: s.get("url")?.as_str()?.to_string(),
                            title: s.get("title").and_then(|t| t.as_str()).map(String::from),
                            description: s
                                .get("description")
                                .and_then(|d| d.as_str())
                                .map(String::from),
                            featured: false,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        let slug = data
            .get("slug")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let class_id = data.get("classId").and_then(|x| x.as_u64()).unwrap_or(6);
        let project_type = match class_id {
            4471 => "modpack",
            12 => "resourcepack",
            6552 => "shader",
            17 => "world",
            6945 => "datapack",
            _ => "mod",
        }
        .to_string();

        return Ok(MarketplaceProjectDetails {
            id: project_id.to_string(),
            slug: slug.clone(),
            source: "curseforge".into(),
            project_type,
            title: data
                .get("name")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            description: data
                .get("summary")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            body,
            body_format: "html".into(),
            icon_url: data
                .get("logo")
                .and_then(|l| l.get("url"))
                .and_then(|u| u.as_str())
                .map(String::from),
            downloads: data
                .get("downloadCount")
                .and_then(|x| x.as_u64())
                .unwrap_or(0),
            followers: 0,
            published: data
                .get("dateCreated")
                .and_then(|x| x.as_str())
                .map(String::from),
            updated: data
                .get("dateModified")
                .and_then(|x| x.as_str())
                .map(String::from),
            license: None,
            license_url: None,
            categories: data
                .get("categories")
                .and_then(|c| c.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.get("name").and_then(|n| n.as_str()).map(String::from))
                        .collect()
                })
                .unwrap_or_default(),
            game_versions: vec![],
            loaders: vec![],
            client_side: None,
            server_side: None,
            website_url: data
                .get("links")
                .and_then(|l| l.get("websiteUrl"))
                .and_then(|u| u.as_str())
                .map(String::from)
                .unwrap_or_else(|| format!("https://www.curseforge.com/minecraft/mc-mods/{}", slug)),
            source_url: data
                .get("links")
                .and_then(|l| l.get("sourceUrl"))
                .and_then(|u| u.as_str())
                .map(String::from),
            wiki_url: data
                .get("links")
                .and_then(|l| l.get("wikiUrl"))
                .and_then(|u| u.as_str())
                .map(String::from),
            discord_url: None,
            issues_url: data
                .get("links")
                .and_then(|l| l.get("issuesUrl"))
                .and_then(|u| u.as_str())
                .map(String::from),
            donation_urls: vec![],
            members: data
                .get("authors")
                .and_then(|a| a.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| {
                            let username = x.get("name")?.as_str()?.to_string();
                            Some(MarketplaceMember {
                                username,
                                name: None,
                                avatar_url: None,
                                role: "Author".into(),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default(),
            gallery,
        });
    }

    // Modrinth GET /v2/project/{id}
    let raw: serde_json::Value = client
        .get(format!("{}/project/{}", MODRINTH_API, project_id))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let slug = raw
        .get("slug")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let project_type = raw
        .get("project_type")
        .and_then(|x| x.as_str())
        .unwrap_or("mod")
        .to_string();

    let gallery = raw
        .get("gallery")
        .and_then(|g| g.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    Some(MarketplaceGalleryImage {
                        url: item.get("url")?.as_str()?.to_string(),
                        title: item.get("title").and_then(|t| t.as_str()).map(String::from),
                        description: item
                            .get("description")
                            .and_then(|d| d.as_str())
                            .map(String::from),
                        featured: item
                            .get("featured")
                            .and_then(|f| f.as_bool())
                            .unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let str_vec = |key: &str| -> Vec<String> {
        raw.get(key)
            .and_then(|a| a.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default()
    };

    let donation_urls = raw
        .get("donation_urls")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    Some(MarketplaceDonationLink {
                        id: item
                            .get("id")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string(),
                        platform: item
                            .get("platform")
                            .and_then(|x| x.as_str())
                            .unwrap_or("Donate")
                            .to_string(),
                        url: item.get("url")?.as_str()?.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    // Best-effort fetch of project team members from Modrinth
    let members: Vec<MarketplaceMember> = match client
        .get(format!("{}/project/{}/members", MODRINTH_API, project_id))
        .send()
        .await
    {
        Ok(resp) => match resp.json::<Vec<serde_json::Value>>().await {
            Ok(arr) => arr
                .into_iter()
                .filter_map(|item| {
                    let user = item.get("user")?;
                    let username = user.get("username")?.as_str()?.to_string();
                    Some(MarketplaceMember {
                        username,
                        name: user.get("name").and_then(|x| x.as_str()).map(String::from),
                        avatar_url: user
                            .get("avatar_url")
                            .and_then(|x| x.as_str())
                            .map(String::from),
                        role: item
                            .get("role")
                            .and_then(|x| x.as_str())
                            .unwrap_or("Member")
                            .to_string(),
                    })
                })
                .collect(),
            Err(_) => vec![],
        },
        Err(_) => vec![],
    };

    Ok(MarketplaceProjectDetails {
        id: raw
            .get("id")
            .and_then(|x| x.as_str())
            .unwrap_or(project_id)
            .to_string(),
        website_url: format!("https://modrinth.com/{}/{}", project_type, slug),
        slug,
        source: "modrinth".into(),
        project_type,
        title: raw
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        description: raw
            .get("description")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        body: raw
            .get("body")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        body_format: "markdown".into(),
        icon_url: raw
            .get("icon_url")
            .and_then(|x| x.as_str())
            .map(String::from),
        downloads: raw.get("downloads").and_then(|x| x.as_u64()).unwrap_or(0),
        followers: raw.get("followers").and_then(|x| x.as_u64()).unwrap_or(0),
        published: raw
            .get("published")
            .and_then(|x| x.as_str())
            .map(String::from),
        updated: raw
            .get("updated")
            .and_then(|x| x.as_str())
            .map(String::from),
        license: raw
            .get("license")
            .and_then(|l| l.get("name").or_else(|| l.get("id")))
            .and_then(|x| x.as_str())
            .map(String::from),
        license_url: raw
            .get("license")
            .and_then(|l| l.get("url"))
            .and_then(|x| x.as_str())
            .map(String::from),
        categories: str_vec("categories"),
        game_versions: str_vec("game_versions"),
        loaders: str_vec("loaders"),
        client_side: raw
            .get("client_side")
            .and_then(|x| x.as_str())
            .map(String::from),
        server_side: raw
            .get("server_side")
            .and_then(|x| x.as_str())
            .map(String::from),
        source_url: raw
            .get("source_url")
            .and_then(|x| x.as_str())
            .map(String::from),
        wiki_url: raw
            .get("wiki_url")
            .and_then(|x| x.as_str())
            .map(String::from),
        discord_url: raw
            .get("discord_url")
            .and_then(|x| x.as_str())
            .map(String::from),
        issues_url: raw
            .get("issues_url")
            .and_then(|x| x.as_str())
            .map(String::from),
        donation_urls,
        members,
        gallery,
    })
}

/// 1-Click Modpack Installer from Modrinth (downloads .mrpack + installs instance + downloads icon).
pub async fn install_modpack_from_marketplace(
    downloader: &Downloader,
    db: &Database,
    paths: &LauncherPaths,
    source: &str,
    project_id: &str,
    version_id: Option<&str>,
    name_override: Option<String>,
    icon_url: Option<String>,
    on_progress: Option<ProgressCallback>,
) -> AppResult<Instance> {
    if source != "modrinth" {
        return Err(AppError::Validation(
            "1-клик установка модпаков напрямую поддерживается для Modrinth; для CurseForge импортируйте .zip/.mrpack.".into(),
        ));
    }

    let chosen: MarketplaceVersion = if let Some(vid) = version_id.filter(|s| !s.trim().is_empty())
    {
        let raw: MrVersion = downloader
            .client()
            .get(format!("{}/version/{}", MODRINTH_API, vid))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        map_mr_version(raw)
            .ok_or_else(|| AppError::NotFound("У выбранной версии модпака нет файла".into()))?
    } else {
        let versions = get_modrinth_versions(downloader.client(), project_id, None, None).await?;
        versions
            .into_iter()
            .next()
            .ok_or_else(|| AppError::NotFound("Версии модпака не найдены".into()))?
    };

    let tmp_pack = paths.temp_dir().join(&chosen.file_name);
    downloader
        .download_single(
            &format!("mrpack-dl-{}", chosen.id),
            &format!("Загрузка {}", chosen.name),
            "downloading",
            DownloadItem {
                url: chosen.download_url,
                dest: tmp_pack.clone(),
                sha1: chosen.sha1,
                sha256: None,
                size: chosen.size,
            },
            on_progress.clone(),
        )
        .await?;

    let mut inst = install_mrpack(
        downloader,
        db,
        paths,
        &tmp_pack,
        name_override,
        on_progress,
    )
    .await?;
    let _ = fs::remove_file(&tmp_pack);

    // Best-effort save modpack description from Modrinth if instance description is empty
    if inst.description.as_deref().unwrap_or("").trim().is_empty() {
        if let Ok(resp) = downloader
            .client()
            .get(format!("{}/project/{}", MODRINTH_API, project_id))
            .send()
            .await
        {
            if let Ok(raw) = resp.json::<serde_json::Value>().await {
                let desc = raw
                    .get("description")
                    .and_then(|x| x.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                if let Some(d) = desc {
                    let req = instances::UpdateInstanceRequest {
                        id: inst.id.clone(),
                        description: Some(d.to_string()),
                        name: None,
                        group_name: None,
                        icon_path: None,
                        clear_icon: None,
                        mc_version: None,
                        loader_type: None,
                        loader_version: None,
                        java_path: None,
                        clear_java_path: None,
                        min_memory_mb: None,
                        max_memory_mb: None,
                        jvm_args: None,
                        window_width: None,
                        window_height: None,
                        fullscreen: None,
                        account_id: None,
                        tags: None,
                        jvm_preset: None,
                        game_args: None,
                        env_vars: None,
                        pre_launch_command: None,
                        post_exit_command: None,
                        wrapper_command: None,
                        quick_play_type: None,
                        quick_play_target: None,
                        use_global_memory: None,
                        use_global_jvm_args: None,
                    };
                    if let Ok(updated) = instances::update_instance(db, paths, req) {
                        inst = updated;
                    }
                }
            }
        }
    }

    // Download project icon into the newly created instance directory
    if let Some(url) = icon_url.filter(|s| s.starts_with("http")) {
        if let Ok(resp) = downloader.client().get(&url).send().await {
            if let Ok(bytes) = resp.bytes().await {
                let icon_file = PathBuf::from(&inst.dir_path).join("icon.png");
                if crate::config::atomic_write(&icon_file, &bytes).is_ok() {
                    if let Ok(updated) = instances::set_instance_icon(
                        db,
                        paths,
                        &inst.id,
                        Some(icon_file.to_string_lossy().to_string()),
                    ) {
                        inst = updated;
                    }
                }
            }
        }
    }

    Ok(inst)
}

/// Batch-resolves SHA-1 hashes of installed mods/resourcepacks/shaders to Modrinth projects (icons + slugs + projectIds).
pub async fn lookup_modrinth_projects_by_hashes(
    client: &Client,
    hashes: &[String],
) -> AppResult<HashMap<String, ModrinthHashProject>> {
    let clean: Vec<String> = hashes
        .iter()
        .map(|h| h.trim().to_lowercase())
        .filter(|h| h.len() == 40)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if clean.is_empty() {
        return Ok(HashMap::new());
    }

    let version_map: HashMap<String, serde_json::Value> = client
        .post(format!("{}/version_files", MODRINTH_API))
        .json(&json!({
            "hashes": clean,
            "algorithm": "sha1"
        }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let mut sha_to_pid: HashMap<String, String> = HashMap::new();
    let mut pids: HashSet<String> = HashSet::new();
    for (sha, val) in &version_map {
        if let Some(pid) = val.get("project_id").and_then(|x| x.as_str()) {
            sha_to_pid.insert(sha.to_lowercase(), pid.to_string());
            pids.insert(pid.to_string());
        }
    }
    if pids.is_empty() {
        return Ok(HashMap::new());
    }

    let pid_vec: Vec<String> = pids.into_iter().collect();
    let ids_param = serde_json::to_string(&pid_vec)?;
    let projects: Vec<serde_json::Value> = client
        .get(format!("{}/projects", MODRINTH_API))
        .query(&[("ids", ids_param)])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let mut pid_to_info: HashMap<String, ModrinthHashProject> = HashMap::new();
    for p in projects {
        let Some(pid) = p.get("id").and_then(|x| x.as_str()) else {
            continue;
        };
        pid_to_info.insert(
            pid.to_string(),
            ModrinthHashProject {
                project_id: pid.to_string(),
                slug: p
                    .get("slug")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                title: p
                    .get("title")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                description: p
                    .get("description")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                icon_url: p
                    .get("icon_url")
                    .and_then(|x| x.as_str())
                    .map(String::from),
                project_type: p
                    .get("project_type")
                    .and_then(|x| x.as_str())
                    .unwrap_or("mod")
                    .to_string(),
            },
        );
    }

    let mut out = HashMap::new();
    for (sha, pid) in sha_to_pid {
        if let Some(info) = pid_to_info.get(&pid) {
            out.insert(sha, info.clone());
        }
    }
    Ok(out)
}
