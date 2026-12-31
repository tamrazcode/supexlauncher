pub mod modloaders;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;

use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::config::{atomic_write, LauncherPaths};
use crate::downloader::DownloadItem;
use crate::error::{AppError, AppResult};

pub const PISTON_MANIFEST_V2_URL: &str =
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
pub const RESOURCES_BASE_URL: &str = "https://resources.download.minecraft.net";
pub const LIBRARIES_BASE_URL: &str = "https://libraries.minecraft.net";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionManifestV2 {
    pub latest: LatestVersions,
    pub versions: Vec<VersionSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LatestVersions {
    pub release: String,
    pub snapshot: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionSummary {
    pub id: String,
    #[serde(rename = "type")]
    pub version_type: String, // "release" | "snapshot" | "old_beta" | "old_alpha"
    pub url: String,
    pub time: String,
    pub release_time: String,
    #[serde(default)]
    pub sha1: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionJson {
    pub id: String,
    #[serde(rename = "type")]
    pub version_type: Option<String>,
    pub main_class: String,
    pub assets: Option<String>,
    pub asset_index: Option<AssetIndexInfo>,
    pub downloads: Option<VersionDownloads>,
    #[serde(default)]
    pub libraries: Vec<Library>,
    pub java_version: Option<JavaVersionRequirement>,
    pub arguments: Option<ArgumentsSection>,
    pub minecraft_arguments: Option<String>,
    pub inherits_from: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetIndexInfo {
    pub id: String,
    pub sha1: String,
    pub size: u64,
    pub total_size: Option<u64>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetIndexFile {
    pub objects: HashMap<String, AssetObject>,
    #[serde(default)]
    pub r#virtual: bool,
    #[serde(default)]
    pub map_to_resources: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetObject {
    pub hash: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionDownloads {
    pub client: Option<DownloadArtifact>,
    pub server: Option<DownloadArtifact>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadArtifact {
    pub path: Option<String>,
    pub sha1: Option<String>,
    pub size: Option<u64>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaVersionRequirement {
    pub component: Option<String>,
    pub major_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub name: String,
    pub downloads: Option<LibraryDownloads>,
    pub url: Option<String>,
    #[serde(default)]
    pub rules: Vec<Rule>,
    pub natives: Option<HashMap<String, String>>,
    pub extract: Option<ExtractRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryDownloads {
    pub artifact: Option<DownloadArtifact>,
    #[serde(default)]
    pub classifiers: HashMap<String, DownloadArtifact>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractRule {
    #[serde(default)]
    pub exclude: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    pub action: String, // "allow" | "disallow"
    pub os: Option<OsRule>,
    pub features: Option<HashMap<String, bool>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OsRule {
    pub name: Option<String>,
    pub version: Option<String>,
    pub arch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArgumentsSection {
    #[serde(default)]
    pub game: Vec<ArgumentEntry>,
    #[serde(default)]
    pub jvm: Vec<ArgumentEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ArgumentEntry {
    Simple(String),
    Conditional {
        #[serde(default)]
        rules: Vec<Rule>,
        value: StringOrVec,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum StringOrVec {
    Single(String),
    Multiple(Vec<String>),
}

impl StringOrVec {
    pub fn into_vec(self) -> Vec<String> {
        match self {
            StringOrVec::Single(s) => vec![s],
            StringOrVec::Multiple(v) => v,
        }
    }
}

#[derive(Debug, Clone)]
pub struct RuleContext {
    pub os_name: String, // "windows" | "osx" | "linux"
    pub os_arch: String, // "x86" | "x64" | "arm64"
    pub os_version: String,
    pub features: HashMap<String, bool>,
}

impl RuleContext {
    pub fn current(features: HashMap<String, bool>) -> Self {
        let os_name = match std::env::consts::OS {
            "windows" => "windows",
            "macos" => "osx",
            _ => "linux",
        }
        .to_string();

        let os_arch = match std::env::consts::ARCH {
            "x86" => "x86",
            "aarch64" => "arm64",
            _ => "x64",
        }
        .to_string();

        Self {
            os_name,
            os_arch,
            os_version: String::new(),
            features,
        }
    }
}

/// Evaluates Mojang `rules` array. Empty rules means allowed.
pub fn rules_allow(rules: &[Rule], ctx: &RuleContext) -> bool {
    if rules.is_empty() {
        return true;
    }

    let mut allowed = false;
    for rule in rules {
        let mut matched = true;

        if let Some(os) = &rule.os {
            if let Some(name) = &os.name {
                if name != &ctx.os_name {
                    matched = false;
                }
            }
            if matched {
                if let Some(arch) = &os.arch {
                    let arch_match = match arch.as_str() {
                        "x86" => ctx.os_arch == "x86",
                        "x64" | "x86_64" | "amd64" => ctx.os_arch == "x64",
                        "arm64" | "aarch64" => ctx.os_arch == "arm64",
                        other => other == ctx.os_arch,
                    };
                    if !arch_match {
                        matched = false;
                    }
                }
            }
            if matched {
                if let Some(ver_regex) = &os.version {
                    if !ctx.os_version.is_empty() {
                        if let Ok(re) = Regex::new(ver_regex) {
                            if !re.is_match(&ctx.os_version) {
                                matched = false;
                            }
                        }
                    }
                }
            }
        }

        if matched {
            if let Some(feats) = &rule.features {
                for (k, expected) in feats {
                    let actual = ctx.features.get(k).copied().unwrap_or(false);
                    if actual != *expected {
                        matched = false;
                        break;
                    }
                }
            }
        }

        if matched {
            allowed = rule.action == "allow";
        }
    }

    allowed
}

/// Converts a Maven coordinate `group:artifact:version[:classifier][@ext]` into a relative path.
pub fn maven_coord_to_path(coord: &str) -> Option<String> {
    let (main_part, ext) = match coord.split_once('@') {
        Some((m, e)) => (m, e),
        None => (coord, "jar"),
    };
    let parts: Vec<&str> = main_part.split(':').collect();
    if parts.len() < 3 {
        return None;
    }
    let group_path = parts[0].replace('.', "/");
    let artifact = parts[1];
    let version = parts[2];
    let file_name = if parts.len() >= 4 && !parts[3].is_empty() {
        format!("{}-{}-{}.{}", artifact, version, parts[3], ext)
    } else {
        format!("{}-{}.{}", artifact, version, ext)
    };
    Some(format!("{}/{}/{}/{}", group_path, artifact, version, file_name))
}

/// Maven group:artifact[:classifier] key used for classpath deduplication.
pub fn maven_dedup_key(coord: &str) -> String {
    let main_part = coord.split('@').next().unwrap_or(coord);
    let parts: Vec<&str> = main_part.split(':').collect();
    if parts.len() >= 4 {
        format!("{}:{}:{}", parts[0], parts[1], parts[3])
    } else if parts.len() >= 2 {
        format!("{}:{}", parts[0], parts[1])
    } else {
        coord.to_string()
    }
}

pub async fn fetch_version_manifest(
    client: &Client,
    paths: &LauncherPaths,
    force_refresh: bool,
) -> AppResult<VersionManifestV2> {
    let cache_path = paths.cache_dir().join("version_manifest_v2.json");

    if !force_refresh && cache_path.is_file() {
        if let Ok(meta) = fs::metadata(&cache_path) {
            if let Ok(modified) = meta.modified() {
                if modified
                    .elapsed()
                    .map(|d| d.as_secs() < 15 * 60)
                    .unwrap_or(false)
                {
                    if let Ok(raw) = fs::read(&cache_path) {
                        if let Ok(parsed) = serde_json::from_slice::<VersionManifestV2>(&raw) {
                            return Ok(parsed);
                        }
                    }
                }
            }
        }
    }

    match client.get(PISTON_MANIFEST_V2_URL).send().await {
        Ok(resp) => {
            let bytes = resp.error_for_status()?.bytes().await?;
            let manifest: VersionManifestV2 = serde_json::from_slice(&bytes)?;
            let _ = atomic_write(&cache_path, &bytes);
            Ok(manifest)
        }
        Err(err) => {
            // Offline fallback to cached manifest if available
            if cache_path.is_file() {
                let raw = fs::read(&cache_path)?;
                let manifest: VersionManifestV2 = serde_json::from_slice(&raw)?;
                return Ok(manifest);
            }
            Err(AppError::Http(err))
        }
    }
}

/// Ensures `<versions>/<version_id>/<version_id>.json` is present locally and returns it parsed.
pub async fn ensure_version_json(
    client: &Client,
    paths: &LauncherPaths,
    version_id: &str,
) -> AppResult<VersionJson> {
    let version_dir = paths.versions_dir().join(version_id);
    let json_path = version_dir.join(format!("{}.json", version_id));

    if json_path.is_file() {
        let raw = fs::read(&json_path)?;
        if let Ok(parsed) = serde_json::from_slice::<VersionJson>(&raw) {
            return Ok(parsed);
        }
    }

    let manifest = fetch_version_manifest(client, paths, false).await?;
    let entry = manifest
        .versions
        .iter()
        .find(|v| v.id == version_id)
        .ok_or_else(|| AppError::NotFound(format!("Minecraft version {} not found", version_id)))?;

    let bytes = client
        .get(&entry.url)
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;

    let parsed: VersionJson = serde_json::from_slice(&bytes)?;
    atomic_write(&json_path, &bytes)?;
    Ok(parsed)
}

pub struct ResolvedLibraries {
    pub classpath: Vec<PathBuf>,
    pub natives: Vec<(PathBuf, Vec<String>)>, // (jar_path, exclude_prefixes)
    pub downloads: Vec<DownloadItem>,
}

/// Resolves all applicable libraries and native jars for the current platform, with classpath deduplication.
pub fn resolve_libraries(
    version: &VersionJson,
    paths: &LauncherPaths,
    ctx: &RuleContext,
) -> ResolvedLibraries {
    let mut classpath = Vec::new();
    let mut natives = Vec::new();
    let mut downloads = Vec::new();
    let mut seen_cp_keys: HashSet<String> = HashSet::new();
    let mut seen_dl_paths: HashSet<PathBuf> = HashSet::new();

    let arch_bits = if ctx.os_arch == "x86" { "32" } else { "64" };

    for lib in &version.libraries {
        if !rules_allow(&lib.rules, ctx) {
            continue;
        }

        // Standard library artifact
        let artifact_opt = lib
            .downloads
            .as_ref()
            .and_then(|d| d.artifact.as_ref());

        let is_natives_only = lib.natives.is_some() && artifact_opt.is_none();

        if !is_natives_only {
            let dedup_key = maven_dedup_key(&lib.name);
            if seen_cp_keys.insert(dedup_key) {
                if let Some(artifact) = artifact_opt {
                    let rel = artifact
                        .path
                        .clone()
                        .or_else(|| maven_coord_to_path(&lib.name));
                    if let Some(rel_path) = rel {
                        if let Ok(safe_rel) = crate::java::sanitize_archive_path(&rel_path) {
                            let dest = paths.libraries_dir().join(&safe_rel);
                            classpath.push(dest.clone());
                            if !artifact.url.trim().is_empty() && seen_dl_paths.insert(dest.clone())
                            {
                                downloads.push(DownloadItem {
                                    url: artifact.url.clone(),
                                    dest,
                                    sha1: artifact.sha1.clone(),
                                    sha256: None,
                                    size: artifact.size,
                                });
                            }
                        }
                    }
                } else if let Some(rel_path) = maven_coord_to_path(&lib.name) {
                    if let Ok(safe_rel) = crate::java::sanitize_archive_path(&rel_path) {
                        let base = lib
                            .url
                            .as_deref()
                            .unwrap_or(LIBRARIES_BASE_URL)
                            .trim_end_matches('/');
                        let url = format!("{}/{}", base, rel_path);
                        let dest = paths.libraries_dir().join(&safe_rel);
                        classpath.push(dest.clone());
                        if seen_dl_paths.insert(dest.clone()) {
                            downloads.push(DownloadItem {
                                url,
                                dest,
                                sha1: None,
                                sha256: None,
                                size: None,
                            });
                        }
                    }
                }
            }
        }

        // Native classifier artifact (used in MC <= 1.18.2; newer versions ship natives as normal artifacts)
        if let Some(natives_map) = &lib.natives {
            if let Some(classifier_tpl) = natives_map.get(&ctx.os_name) {
                let classifier = classifier_tpl.replace("${arch}", arch_bits);
                if let Some(native_art) = lib
                    .downloads
                    .as_ref()
                    .and_then(|d| d.classifiers.get(&classifier))
                {
                    let rel = native_art.path.clone().or_else(|| {
                        let base = lib.name.split('@').next().unwrap_or(&lib.name);
                        maven_coord_to_path(&format!("{}:{}", base, classifier))
                    });
                    if let Some(rel_path) = rel {
                        if let Ok(safe_rel) = crate::java::sanitize_archive_path(&rel_path) {
                            let dest = paths.libraries_dir().join(&safe_rel);
                            let excludes = lib
                                .extract
                                .as_ref()
                                .map(|e| e.exclude.clone())
                                .unwrap_or_default();
                            natives.push((dest.clone(), excludes));
                            if !native_art.url.trim().is_empty()
                                && seen_dl_paths.insert(dest.clone())
                            {
                                downloads.push(DownloadItem {
                                    url: native_art.url.clone(),
                                    dest,
                                    sha1: native_art.sha1.clone(),
                                    sha256: None,
                                    size: native_art.size,
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    ResolvedLibraries {
        classpath,
        natives,
        downloads,
    }
}

/// Evaluates an `ArgumentEntry` list against `RuleContext`.
pub fn collect_arguments(entries: &[ArgumentEntry], ctx: &RuleContext) -> Vec<String> {
    let mut out = Vec::new();
    for entry in entries {
        match entry {
            ArgumentEntry::Simple(s) => out.push(s.clone()),
            ArgumentEntry::Conditional { rules, value } => {
                if rules_allow(rules, ctx) {
                    out.extend(value.clone().into_vec());
                }
            }
        }
    }
    out
}

/// Recommended Java major version for a given Minecraft version JSON (with fallback for older MC versions).
pub fn recommended_java_major(version: &VersionJson) -> u32 {
    if let Some(jv) = &version.java_version {
        return jv.major_version;
    }
    recommended_java_major_from_id(&version.id)
}

pub fn recommended_java_major_from_id(mc_version: &str) -> u32 {
    let parts: Vec<u32> = mc_version
        .split('.')
        .filter_map(|p| p.parse::<u32>().ok())
        .collect();
    if parts.len() >= 2 && parts[0] == 1 {
        let minor = parts[1];
        let patch = parts.get(2).copied().unwrap_or(0);
        if minor >= 21 || (minor == 20 && patch >= 5) {
            return 21;
        }
        if minor >= 18 {
            return 17;
        }
        if minor == 17 {
            return 17;
        }
        return 8;
    }
    // Modern snapshots (e.g., 24w14a, 25w02a, 26.x)
    if let Some(prefix) = mc_version.get(0..2) {
        if let Ok(year) = prefix.parse::<u32>() {
            if year >= 24 {
                return 21;
            }
            if year >= 21 {
                return 17;
            }
        }
    }
    21
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_mojang_rules_correctly() {
        let win_ctx = RuleContext {
            os_name: "windows".into(),
            os_arch: "x64".into(),
            os_version: "10.0".into(),
            features: HashMap::from([("has_custom_resolution".into(), true)]),
        };
        let linux_ctx = RuleContext {
            os_name: "linux".into(),
            os_arch: "x64".into(),
            os_version: "6.8".into(),
            features: HashMap::new(),
        };

        // Allow all except osx
        let rules = vec![
            Rule {
                action: "allow".into(),
                os: None,
                features: None,
            },
            Rule {
                action: "disallow".into(),
                os: Some(OsRule {
                    name: Some("osx".into()),
                    version: None,
                    arch: None,
                }),
                features: None,
            },
        ];
        assert!(rules_allow(&rules, &win_ctx));
        assert!(rules_allow(&rules, &linux_ctx));

        // Feature rule
        let feat_rules = vec![Rule {
            action: "allow".into(),
            os: None,
            features: Some(HashMap::from([("has_custom_resolution".into(), true)])),
        }];
        assert!(rules_allow(&feat_rules, &win_ctx));
        assert!(!rules_allow(&feat_rules, &linux_ctx));
    }

    #[test]
    fn converts_maven_coordinates_and_dedup_keys() {
        assert_eq!(
            maven_coord_to_path("org.lwjgl:lwjgl:3.3.3"),
            Some("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar".to_string())
        );
        assert_eq!(
            maven_coord_to_path("org.lwjgl:lwjgl:3.3.3:natives-windows"),
            Some("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar".to_string())
        );
        assert_eq!(
            maven_dedup_key("com.google.guava:guava:32.1.2-jre"),
            "com.google.guava:guava"
        );
        assert_eq!(
            maven_dedup_key("org.lwjgl:lwjgl:3.3.3:natives-windows"),
            "org.lwjgl:lwjgl:natives-windows"
        );
    }

    #[test]
    fn deduplicates_classpath_libraries() {
        let dir = tempfile::tempdir().unwrap();
        let paths = LauncherPaths::from_root(dir.path().to_path_buf()).unwrap();
        let version = VersionJson {
            id: "1.21.4".into(),
            version_type: Some("release".into()),
            main_class: "net.minecraft.client.main.Main".into(),
            assets: None,
            asset_index: None,
            downloads: None,
            java_version: Some(JavaVersionRequirement {
                component: None,
                major_version: 21,
            }),
            arguments: None,
            minecraft_arguments: None,
            inherits_from: None,
            libraries: vec![
                Library {
                    name: "com.google.guava:guava:32.1.2-jre".into(),
                    downloads: None,
                    url: None,
                    rules: vec![],
                    natives: None,
                    extract: None,
                },
                Library {
                    name: "com.google.guava:guava:31.1-jre".into(),
                    downloads: None,
                    url: None,
                    rules: vec![],
                    natives: None,
                    extract: None,
                },
            ],
        };
        let ctx = RuleContext::current(HashMap::new());
        let resolved = resolve_libraries(&version, &paths, &ctx);
        assert_eq!(resolved.classpath.len(), 1);
        assert!(resolved.classpath[0].to_string_lossy().contains("32.1.2-jre"));
    }

    #[test]
    fn recommends_java_major_by_mc_version() {
        assert_eq!(recommended_java_major_from_id("1.12.2"), 8);
        assert_eq!(recommended_java_major_from_id("1.16.5"), 8);
        assert_eq!(recommended_java_major_from_id("1.20.1"), 17);
        assert_eq!(recommended_java_major_from_id("1.20.5"), 21);
        assert_eq!(recommended_java_major_from_id("1.21.4"), 21);
    }
}
