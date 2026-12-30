use std::path::PathBuf;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::auth::secrets::StoredTokens;
use crate::config::LauncherPaths;
use crate::downloader::{DownloadItem, Downloader, ProgressCallback};
use crate::error::{AppError, AppResult};

pub const ELY_BY_API_URL: &str = "https://authserver.ely.by/api/authlib-injector";
pub const LITTLESKIN_API_URL: &str = "https://littleskin.cn/api/yggdrasil";
const AUTHLIB_INJECTOR_LATEST_URL: &str =
    "https://authlib-injector.yushi.moe/artifact/latest.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YggdrasilProfile {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YggdrasilLoginResult {
    pub api_url: String,
    pub access_token: String,
    pub client_token: String,
    pub available_profiles: Vec<YggdrasilProfile>,
    pub selected_profile: Option<YggdrasilProfile>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct YggdrasilAuthResponse {
    access_token: String,
    client_token: Option<String>,
    #[serde(default)]
    available_profiles: Vec<YggdrasilProfile>,
    selected_profile: Option<YggdrasilProfile>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct YggdrasilErrorResponse {
    error_message: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AuthlibInjectorLatest {
    download_url: String,
    checksums: Option<AuthlibChecksums>,
}

#[derive(Debug, Deserialize)]
struct AuthlibChecksums {
    sha256: Option<String>,
}

/// Discovers the canonical Yggdrasil API Location (follows `X-Authlib-Injector-API-Location` header if present).
pub async fn discover_api_location(client: &Client, input_url: &str) -> AppResult<String> {
    let mut url = input_url.trim().to_string();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        url = format!("https://{}", url);
    }

    let resp = client.get(&url).send().await?;
    if let Some(header_val) = resp.headers().get("x-authlib-injector-api-location") {
        if let Ok(loc) = header_val.to_str() {
            let resolved = if loc.starts_with("http://") || loc.starts_with("https://") {
                loc.to_string()
            } else {
                let base = reqwest::Url::parse(&url)
                    .map_err(|e| AppError::Validation(format!("Invalid Yggdrasil URL: {}", e)))?;
                base.join(loc)
                    .map_err(|e| AppError::Validation(format!("Invalid API location: {}", e)))?
                    .to_string()
            };
            return Ok(resolved.trim_end_matches('/').to_string());
        }
    }

    Ok(url.trim_end_matches('/').to_string())
}

/// Fetches Yggdrasil server metadata and returns it Base64-encoded for `-Dauthlibinjector.yggdrasil.prefetched`.
pub async fn prefetch_server_metadata(client: &Client, api_url: &str) -> AppResult<String> {
    let bytes = client
        .get(api_url)
        .send()
        .await?
        .error_for_status()?
        .bytes()
        .await?;
    Ok(BASE64.encode(bytes))
}

/// Authenticates against a Yggdrasil server (`POST <api_url>/authserver/authenticate`).
pub async fn authenticate(
    client: &Client,
    raw_api_url: &str,
    username: &str,
    password: &str,
) -> AppResult<YggdrasilLoginResult> {
    let api_url = discover_api_location(client, raw_api_url).await?;
    let client_token = Uuid::new_v4().simple().to_string();

    let resp = client
        .post(format!("{}/authserver/authenticate", api_url))
        .json(&json!({
            "agent": { "name": "Minecraft", "version": 1 },
            "username": username,
            "password": password,
            "clientToken": client_token,
            "requestUser": false
        }))
        .send()
        .await?;

    if !resp.status().is_success() {
        let err: YggdrasilErrorResponse = resp.json().await.unwrap_or(YggdrasilErrorResponse {
            error_message: None,
            error: None,
        });
        return Err(AppError::Validation(
            err.error_message
                .or(err.error)
                .unwrap_or_else(|| "Неверный логин или пароль Yggdrasil".into()),
        ));
    }

    let parsed: YggdrasilAuthResponse = resp.json().await?;
    Ok(YggdrasilLoginResult {
        api_url,
        access_token: parsed.access_token,
        client_token: parsed.client_token.unwrap_or(client_token),
        available_profiles: parsed.available_profiles,
        selected_profile: parsed.selected_profile,
    })
}

/// Refreshes a Yggdrasil token (optionally selecting a specific profile).
pub async fn refresh_token(
    client: &Client,
    api_url: &str,
    tokens: &StoredTokens,
    selected_profile: Option<&YggdrasilProfile>,
) -> AppResult<StoredTokens> {
    let mut body = json!({
        "accessToken": tokens.access_token,
        "clientToken": tokens.client_token.clone().unwrap_or_default(),
        "requestUser": false
    });
    if let Some(p) = selected_profile {
        body["selectedProfile"] = json!({ "id": p.id, "name": p.name });
    }

    let resp = client
        .post(format!("{}/authserver/refresh", api_url.trim_end_matches('/')))
        .json(&body)
        .send()
        .await?;

    if !resp.status().is_success() {
        return Err(AppError::Validation(
            "Сессия Yggdrasil истекла. Пожалуйста, войдите заново.".into(),
        ));
    }

    let parsed: YggdrasilAuthResponse = resp.json().await?;
    Ok(StoredTokens {
        access_token: parsed.access_token,
        refresh_token: None,
        expires_at: None,
        xuid: None,
        client_token: parsed.client_token.or_else(|| tokens.client_token.clone()),
    })
}

/// Ensures `authlib-injector.jar` is downloaded in `<DataRoot>/cache/authlib-injector.jar`.
pub async fn ensure_authlib_injector(
    downloader: &Downloader,
    paths: &LauncherPaths,
    on_progress: Option<ProgressCallback>,
) -> AppResult<PathBuf> {
    let jar_path = paths.cache_dir().join("authlib-injector.jar");
    if jar_path.is_file() && std::fs::metadata(&jar_path).map(|m| m.len() > 10_000).unwrap_or(false)
    {
        return Ok(jar_path);
    }

    let latest: AuthlibInjectorLatest = downloader
        .client()
        .get(AUTHLIB_INJECTOR_LATEST_URL)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    downloader
        .download_single(
            "authlib-injector",
            "Authlib-Injector",
            "downloading",
            DownloadItem {
                url: latest.download_url,
                dest: jar_path.clone(),
                sha1: None,
                sha256: latest.checksums.and_then(|c| c.sha256),
                size: None,
            },
            on_progress,
        )
        .await?;

    Ok(jar_path)
}
