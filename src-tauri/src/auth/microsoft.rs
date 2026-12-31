use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::auth::secrets::StoredTokens;
use crate::error::{AppError, AppResult};

/// Approved Azure AD App ID for Supex / Lumos Minecraft authentication (personal MSA).
pub const MS_CLIENT_ID: &str = "052bbcf4-5c9a-4fed-9045-3585a5fa9a14";

const MS_DEVICE_CODE_URL: &str =
    "https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode";
const MS_TOKEN_URL: &str =
    "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const XBL_AUTH_URL: &str = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_AUTH_URL: &str = "https://xsts.auth.xboxlive.com/xsts/authorize";
const MC_LOGIN_XBOX_URL: &str =
    "https://api.minecraftservices.com/authentication/login_with_xbox";
const MC_ENTITLEMENTS_URL: &str =
    "https://api.minecraftservices.com/entitlements/mcstore";
const MC_PROFILE_URL: &str = "https://api.minecraftservices.com/minecraft/profile";
const MC_SKINS_URL: &str = "https://api.minecraftservices.com/minecraft/profile/skins";
const MC_CAPES_ACTIVE_URL: &str =
    "https://api.minecraftservices.com/minecraft/profile/capes/active";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeInfo {
    pub user_code: String,
    pub device_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct MsDeviceCodeResponse {
    user_code: String,
    device_code: String,
    verification_uri: String,
    expires_in: u64,
    #[serde(default = "default_interval")]
    interval: u64,
    #[serde(default)]
    message: String,
}

fn default_interval() -> u64 {
    5
}

#[derive(Debug, Deserialize)]
struct MsTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MsTokenErrorResponse {
    error: String,
    error_description: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct XboxAuthResponse {
    token: String,
    display_claims: XboxDisplayClaims,
}

#[derive(Debug, Deserialize)]
struct XboxDisplayClaims {
    xui: Vec<XboxXui>,
}

#[derive(Debug, Deserialize)]
struct XboxXui {
    uhs: String,
    #[serde(default)]
    xid: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct XstsErrorBody {
    x_err: Option<u64>,
    message: Option<String>,
}

#[derive(Debug, Deserialize)]
struct McLoginResponse {
    access_token: String,
    expires_in: i64,
}

#[derive(Debug, Deserialize)]
struct McEntitlementsResponse {
    #[serde(default)]
    items: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McSkin {
    pub id: String,
    pub state: String,
    pub url: String,
    pub variant: String, // "CLASSIC" | "SLIM"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McCape {
    pub id: String,
    pub state: String,
    pub url: String,
    pub alias: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McProfile {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub skins: Vec<McSkin>,
    #[serde(default)]
    pub capes: Vec<McCape>,
}

pub struct MicrosoftAuthResult {
    pub profile: McProfile,
    pub tokens: StoredTokens,
}

/// Step 1: Request a Microsoft OAuth2 Device Code for personal Microsoft accounts.
pub async fn start_device_code_flow(client: &Client) -> AppResult<DeviceCodeInfo> {
    let resp = client
        .post(MS_DEVICE_CODE_URL)
        .form(&[
            ("client_id", MS_CLIENT_ID),
            ("scope", "XboxLive.signin offline_access"),
        ])
        .send()
        .await?
        .error_for_status()?;

    let raw: MsDeviceCodeResponse = resp.json().await?;
    Ok(DeviceCodeInfo {
        user_code: raw.user_code,
        device_code: raw.device_code,
        verification_uri: raw.verification_uri,
        expires_in: raw.expires_in,
        interval: raw.interval.max(2),
        message: raw.message,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DevicePollStatus {
    Pending,
    Completed { account_id: String },
    Expired,
    Declined,
}

/// Step 2: Poll Microsoft token endpoint once; if authorized, completes XBL -> XSTS -> MC Services chain.
pub async fn poll_device_code_once(
    client: &Client,
    device_code: &str,
) -> AppResult<Option<MicrosoftAuthResult>> {
    let resp = client
        .post(MS_TOKEN_URL)
        .form(&[
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ("client_id", MS_CLIENT_ID),
            ("device_code", device_code),
        ])
        .send()
        .await?;

    if !resp.status().is_success() {
        let err_body: MsTokenErrorResponse = resp.json().await.unwrap_or(MsTokenErrorResponse {
            error: "unknown_error".into(),
            error_description: None,
        });
        return match err_body.error.as_str() {
            "authorization_pending" | "slow_down" => Ok(None),
            "expired_token" => Err(AppError::Validation(
                "Код авторизации Microsoft истёк. Запустите вход заново.".into(),
            )),
            "authorization_declined" => Err(AppError::Validation(
                "Вход через Microsoft был отклонён пользователем.".into(),
            )),
            other => Err(AppError::Other(format!(
                "Microsoft OAuth error ({}): {}",
                other,
                err_body.error_description.unwrap_or_default()
            ))),
        };
    }

    let ms_tok: MsTokenResponse = resp.json().await?;
    let auth_res = exchange_ms_token_for_minecraft(client, &ms_tok.access_token, ms_tok.refresh_token).await?;
    Ok(Some(auth_res))
}

/// Refreshes an expired Microsoft -> Minecraft session using the stored `refresh_token`.
pub async fn refresh_microsoft_session(
    client: &Client,
    refresh_token: &str,
) -> AppResult<MicrosoftAuthResult> {
    let resp = client
        .post(MS_TOKEN_URL)
        .form(&[
            ("client_id", MS_CLIENT_ID),
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
            ("scope", "XboxLive.signin offline_access"),
        ])
        .send()
        .await?;

    if !resp.status().is_success() {
        let http_status = resp.status();
        let err_body = resp.json().await.unwrap_or(MsTokenErrorResponse {
            error: "unknown_error".into(),
            error_description: None,
        });
        let code = err_body.error.to_lowercase();
        // Refresh token expired / revoked / requires interactive consent.
        if matches!(
            code.as_str(),
            "invalid_grant" | "interaction_required" | "consent_required" | "login_required"
        ) {
            return Err(AppError::Validation(
                "Сессия Microsoft истекла — пожалуйста, войдите в аккаунт заново.".into(),
            ));
        }
        if http_status.is_server_error() {
            return Err(AppError::Other(format!(
                "Сервер Microsoft временно недоступен (HTTP {}). Попробуем позже.",
                http_status.as_u16()
            )));
        }
        let description: String = err_body
            .error_description
            .unwrap_or_default()
            .chars()
            .take(200)
            .collect();
        return Err(AppError::Other(format!(
            "Не удалось обновить токен Microsoft ({}): {}",
            code, description
        )));
    }

    let ms_tok: MsTokenResponse = resp.json().await?;
    let next_refresh = ms_tok
        .refresh_token
        .or_else(|| Some(refresh_token.to_string()));
    exchange_ms_token_for_minecraft(client, &ms_tok.access_token, next_refresh).await
}

/// Executes XBL -> XSTS -> Minecraft Services -> Entitlements -> Profile chain.
async fn exchange_ms_token_for_minecraft(
    client: &Client,
    ms_access_token: &str,
    refresh_token: Option<String>,
) -> AppResult<MicrosoftAuthResult> {
    // 1. Xbox Live (XBL)
    let xbl_resp = client
        .post(XBL_AUTH_URL)
        .header("Accept", "application/json")
        .json(&json!({
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": format!("d={}", ms_access_token)
            },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }))
        .send()
        .await?
        .error_for_status()?;

    let xbl: XboxAuthResponse = xbl_resp.json().await?;
    let uhs = xbl
        .display_claims
        .xui
        .first()
        .map(|x| x.uhs.clone())
        .ok_or_else(|| AppError::Other("Missing Xbox Live user hash (uhs)".into()))?;

    // 2. XSTS
    let xsts_resp = client
        .post(XSTS_AUTH_URL)
        .header("Accept", "application/json")
        .json(&json!({
            "Properties": {
                "SandboxId": "RETAIL",
                "UserTokens": [xbl.token]
            },
            "RelyingParty": "rp://api.minecraftservices.com/",
            "TokenType": "JWT"
        }))
        .send()
        .await?;

    if !xsts_resp.status().is_success() {
        let status = xsts_resp.status();
        let err_body: XstsErrorBody = xsts_resp.json().await.unwrap_or(XstsErrorBody {
            x_err: None,
            message: None,
        });
        let msg = explain_xsts_error(err_body.x_err, err_body.message.as_deref());
        let is_permanent_account_error = matches!(
            err_body.x_err,
            Some(2148916233 | 2148916235 | 2148916236 | 2148916237 | 2148916238)
        );
        if is_permanent_account_error || status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(AppError::Validation(msg));
        }
        return Err(AppError::Other(msg));
    }

    let xsts: XboxAuthResponse = xsts_resp.json().await?;
    let xuid = xsts
        .display_claims
        .xui
        .first()
        .and_then(|x| x.xid.clone());

    // 3. Minecraft Services login_with_xbox
    let mc_resp = client
        .post(MC_LOGIN_XBOX_URL)
        .json(&json!({
            "identityToken": format!("XBL3.0 x={};{}", uhs, xsts.token)
        }))
        .send()
        .await?
        .error_for_status()?;

    let mc_login: McLoginResponse = mc_resp.json().await?;
    let expires_at = Utc::now().timestamp() + mc_login.expires_in.saturating_sub(60);

    // 4. Verify Minecraft ownership (entitlements)
    let ent_resp = client
        .get(MC_ENTITLEMENTS_URL)
        .bearer_auth(&mc_login.access_token)
        .send()
        .await?
        .error_for_status()?;
    let ent: McEntitlementsResponse = ent_resp.json().await?;
    if ent.items.is_empty() {
        return Err(AppError::Validation(
            "На этом аккаунте Microsoft не найдена лицензия Minecraft: Java Edition (или Game Pass).".into(),
        ));
    }

    // 5. Fetch Minecraft Profile (UUID, username, skins, capes)
    let profile_resp = client
        .get(MC_PROFILE_URL)
        .bearer_auth(&mc_login.access_token)
        .send()
        .await?;

    if !profile_resp.status().is_success() {
        return Err(AppError::Validation(
            "Профиль Minecraft не найден. Откройте minecraft.net и задайте игровой никнейм.".into(),
        ));
    }

    let profile: McProfile = profile_resp.json().await?;

    Ok(MicrosoftAuthResult {
        profile,
        tokens: StoredTokens {
            access_token: mc_login.access_token,
            refresh_token,
            expires_at: Some(expires_at),
            xuid,
            client_token: None,
        },
    })
}

/// Fetches the current Minecraft profile (skins, capes, username) for a valid MC access token.
pub async fn fetch_mc_profile(client: &Client, mc_access_token: &str) -> AppResult<McProfile> {
    let resp = client
        .get(MC_PROFILE_URL)
        .bearer_auth(mc_access_token)
        .send()
        .await?
        .error_for_status()?;
    Ok(resp.json().await?)
}

/// Uploads a new PNG skin to Minecraft Services.
pub async fn upload_mc_skin(
    client: &Client,
    mc_access_token: &str,
    png_bytes: Vec<u8>,
    variant: &str, // "classic" | "slim"
) -> AppResult<McProfile> {
    let norm_variant = if variant.eq_ignore_ascii_case("slim") {
        "slim"
    } else {
        "classic"
    };

    let part = reqwest::multipart::Part::bytes(png_bytes)
        .file_name("skin.png")
        .mime_str("image/png")
        .map_err(|e| AppError::Other(e.to_string()))?;

    let form = reqwest::multipart::Form::new()
        .text("variant", norm_variant.to_string())
        .part("file", part);

    let resp = client
        .post(MC_SKINS_URL)
        .bearer_auth(mc_access_token)
        .multipart(form)
        .send()
        .await?
        .error_for_status()?;

    Ok(resp.json().await?)
}

/// Activates a cape (or hides all capes when `cape_id` is None) on Minecraft Services.
pub async fn set_mc_cape(
    client: &Client,
    mc_access_token: &str,
    cape_id: Option<&str>,
) -> AppResult<McProfile> {
    let resp = if let Some(cid) = cape_id {
        client
            .put(MC_CAPES_ACTIVE_URL)
            .bearer_auth(mc_access_token)
            .json(&json!({ "capeId": cid }))
            .send()
            .await?
            .error_for_status()?
    } else {
        client
            .delete(MC_CAPES_ACTIVE_URL)
            .bearer_auth(mc_access_token)
            .send()
            .await?
            .error_for_status()?
    };
    Ok(resp.json().await?)
}

pub fn explain_xsts_error(x_err: Option<u64>, fallback: Option<&str>) -> String {
    match x_err {
        Some(2148916233) => {
            "У этого аккаунта Microsoft нет профиля Xbox Live. Зайдите на xbox.com и создайте профиль.".into()
        }
        Some(2148916235) => "Xbox Live недоступен в вашем регионе.".into(),
        Some(2148916236) | Some(2148916237) => {
            "Требуется подтверждение возраста в аккаунте Microsoft/Xbox.".into()
        }
        Some(2148916238) => {
            "Это детский аккаунт Microsoft. Взрослый должен добавить его в семейную группу на account.microsoft.com.".into()
        }
        Some(code) => format!(
            "Ошибка Xbox XSTS ({}): {}",
            code,
            fallback.unwrap_or("неизвестная ошибка")
        ),
        None => format!(
            "Ошибка авторизации Xbox XSTS: {}",
            fallback.unwrap_or("неизвестная ошибка")
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explains_known_xsts_error_codes() {
        assert!(explain_xsts_error(Some(2148916233), None).contains("Xbox Live"));
        assert!(explain_xsts_error(Some(2148916238), None).contains("детский аккаунт"));
    }
}
