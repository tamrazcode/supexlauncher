pub mod microsoft;
pub mod offline_skin_server;
pub mod secrets;
pub mod yggdrasil;

use std::collections::HashMap;
use std::sync::OnceLock;

use chrono::Utc;
use md5::{Digest, Md5};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::microsoft::MicrosoftAuthResult;
use crate::auth::secrets::StoredTokens;
use crate::auth::yggdrasil::YggdrasilProfile;
use crate::config::LauncherPaths;
use crate::db::Database;
use crate::downloader::{Downloader, ProgressCallback};
use crate::error::{AppError, AppResult};

const PROACTIVE_REFRESH_MARGIN_SECS: i64 = 20 * 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub account_id: String,
    pub username: String,
    /// "valid" | "reauth_required" | "error"
    pub status: String,
    pub expires_at: Option<i64>,
    pub checked_at: i64,
    pub last_refresh_at: Option<i64>,
    pub error: Option<String>,
}

fn auth_status_store() -> &'static std::sync::Mutex<HashMap<String, AuthStatus>> {
    static STORE: OnceLock<std::sync::Mutex<HashMap<String, AuthStatus>>> = OnceLock::new();
    STORE.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

fn refresh_guard() -> &'static tokio::sync::Mutex<()> {
    static GUARD: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    GUARD.get_or_init(|| tokio::sync::Mutex::new(()))
}

pub fn get_auth_statuses() -> Vec<AuthStatus> {
    let mut list: Vec<AuthStatus> = auth_status_store()
        .lock()
        .map(|map| map.values().cloned().collect())
        .unwrap_or_default();
    list.sort_by(|a, b| a.username.to_lowercase().cmp(&b.username.to_lowercase()));
    list
}

fn store_auth_status(status: &AuthStatus) {
    if let Ok(mut map) = auth_status_store().lock() {
        map.insert(status.account_id.clone(), status.clone());
    }
}

pub fn remove_auth_status(account_id: &str) {
    if let Ok(mut map) = auth_status_store().lock() {
        map.remove(account_id);
    }
}

fn previous_last_refresh(account_id: &str) -> Option<i64> {
    auth_status_store()
        .lock()
        .ok()
        .and_then(|map| map.get(account_id).and_then(|s| s.last_refresh_at))
}

#[derive(Debug, Clone, Default)]
struct RefreshState {
    last_attempt_at: Option<i64>,
    last_success_at: Option<i64>,
    failures: i64,
    next_retry_at: Option<i64>,
    reauth_required: bool,
    last_error: Option<String>,
}

fn load_refresh_state(db: &Database, account_id: &str) -> RefreshState {
    db.with_conn(|conn| {
        let state = conn
            .query_row(
                "SELECT last_attempt_at, last_success_at, failures, next_retry_at, reauth_required, last_error
                 FROM auth_refresh_state WHERE account_id = ?1",
                params![account_id],
                |row| {
                    Ok(RefreshState {
                        last_attempt_at: row.get(0)?,
                        last_success_at: row.get(1)?,
                        failures: row.get(2)?,
                        next_retry_at: row.get(3)?,
                        reauth_required: row.get::<_, i64>(4)? != 0,
                        last_error: row.get(5)?,
                    })
                },
            )
            .optional()?;
        Ok(state.unwrap_or_default())
    })
    .unwrap_or_default()
}

fn save_refresh_state(db: &Database, account_id: &str, state: &RefreshState) {
    let now = Utc::now().timestamp();
    let _ = db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO auth_refresh_state
                (account_id, last_attempt_at, last_success_at, failures, next_retry_at, reauth_required, last_error, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(account_id) DO UPDATE SET
                last_attempt_at = excluded.last_attempt_at,
                last_success_at = excluded.last_success_at,
                failures = excluded.failures,
                next_retry_at = excluded.next_retry_at,
                reauth_required = excluded.reauth_required,
                last_error = excluded.last_error,
                updated_at = excluded.updated_at",
            params![
                account_id,
                state.last_attempt_at,
                state.last_success_at,
                state.failures,
                state.next_retry_at,
                if state.reauth_required { 1 } else { 0 },
                state.last_error,
                now
            ],
        )?;
        Ok(())
    });
}

fn failure_backoff_secs(failures: i64) -> i64 {
    let exp = failures.saturating_sub(1).clamp(0, 10) as u32;
    300_i64.saturating_mul(1_i64 << exp).min(6 * 3600)
}

pub fn mark_microsoft_session_valid(
    db: &Database,
    account_id: &str,
    username: &str,
    expires_at: Option<i64>,
) {
    let now = Utc::now().timestamp();
    store_auth_status(&AuthStatus {
        account_id: account_id.to_string(),
        username: username.to_string(),
        status: "valid".into(),
        expires_at,
        checked_at: now,
        last_refresh_at: Some(now),
        error: None,
    });
    save_refresh_state(
        db,
        account_id,
        &RefreshState {
            last_attempt_at: Some(now),
            last_success_at: Some(now),
            failures: 0,
            next_retry_at: None,
            reauth_required: false,
            last_error: None,
        },
    );
}

fn auth_error_status(
    account: &Account,
    err: &AppError,
    expires_at: Option<i64>,
    last_refresh_at: Option<i64>,
) -> AuthStatus {
    let reauth = matches!(err, AppError::Validation(_));
    AuthStatus {
        account_id: account.id.clone(),
        username: account.username.clone(),
        status: if reauth { "reauth_required" } else { "error" }.into(),
        expires_at,
        checked_at: Utc::now().timestamp(),
        last_refresh_at,
        error: Some(err.to_string()),
    }
}

fn persist_refresh_failure(
    db: &Database,
    account: &Account,
    err: &AppError,
    expires_at: Option<i64>,
) -> AuthStatus {
    let now = Utc::now().timestamp();
    let mut state = load_refresh_state(db, &account.id);
    state.last_attempt_at = Some(now);
    state.last_error = Some(err.to_string());
    if matches!(err, AppError::Validation(_)) {
        state.reauth_required = true;
        state.next_retry_at = None;
    } else {
        state.failures = state.failures.saturating_add(1);
        state.next_retry_at = Some(now + failure_backoff_secs(state.failures));
    }
    save_refresh_state(db, &account.id, &state);
    let status = auth_error_status(account, err, expires_at, state.last_success_at);
    store_auth_status(&status);
    status
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AccountType {
    Offline,
    Microsoft,
    Yggdrasil,
}

impl AccountType {
    pub fn as_str(&self) -> &'static str {
        match self {
            AccountType::Offline => "offline",
            AccountType::Microsoft => "microsoft",
            AccountType::Yggdrasil => "yggdrasil",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s {
            "microsoft" => AccountType::Microsoft,
            "yggdrasil" => AccountType::Yggdrasil,
            _ => AccountType::Offline,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub account_type: AccountType,
    pub username: String,
    pub uuid: String,
    pub yggdrasil_url: Option<String>,
    pub skin_url: Option<String>,
    pub skin_model: String,
    pub cape_url: Option<String>,
    pub is_active: bool,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOfflineAccountRequest {
    pub username: String,
    pub custom_uuid: Option<String>,
    #[serde(default)]
    pub allow_non_standard_username: bool,
}

/// Generates Minecraft's standard deterministic Offline UUID (Java `UUID.nameUUIDFromBytes("OfflinePlayer:" + username)`).
pub fn offline_uuid(username: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(b"OfflinePlayer:");
    hasher.update(username.as_bytes());
    let mut bytes: [u8; 16] = hasher.finalize().into();

    // Set version to 3 (name-based MD5)
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    // Set variant to RFC 4122 (IETF)
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    Uuid::from_bytes(bytes).hyphenated().to_string()
}

pub fn validate_username(username: &str, allow_non_standard: bool) -> AppResult<()> {
    let trimmed = username.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Username cannot be empty".to_string(),
        ));
    }
    if allow_non_standard {
        if trimmed.len() > 32 {
            return Err(AppError::Validation(
                "Username must be at most 32 characters".to_string(),
            ));
        }
        return Ok(());
    }
    if trimmed.len() < 3 || trimmed.len() > 16 {
        return Err(AppError::Validation(
            "Minecraft username must be 3–16 characters (a-z, A-Z, 0-9, _)".to_string(),
        ));
    }
    if !trimmed.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(AppError::Validation(
            "Minecraft username may only contain Latin letters, digits, and underscore".to_string(),
        ));
    }
    Ok(())
}

pub fn normalize_uuid(raw: &str) -> AppResult<String> {
    let parsed = Uuid::parse_str(raw.trim())
        .map_err(|_| AppError::Validation(format!("Invalid UUID format: {}", raw)))?;
    Ok(parsed.hyphenated().to_string())
}

pub fn list_accounts(db: &Database) -> AppResult<Vec<Account>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, account_type, username, uuid, yggdrasil_url, skin_url, skin_model,
                    cape_url, is_active, created_at, last_used_at
             FROM accounts
             ORDER BY is_active DESC, COALESCE(last_used_at, created_at) DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let acc_type: String = row.get(1)?;
            Ok(Account {
                id: row.get(0)?,
                account_type: AccountType::from_str(&acc_type),
                username: row.get(2)?,
                uuid: row.get(3)?,
                yggdrasil_url: row.get(4)?,
                skin_url: row.get(5)?,
                skin_model: row.get(6)?,
                cape_url: row.get(7)?,
                is_active: row.get::<_, i64>(8)? != 0,
                created_at: row.get(9)?,
                last_used_at: row.get(10)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    })
}

pub fn get_account(db: &Database, id: &str) -> AppResult<Option<Account>> {
    db.with_conn(|conn| {
        let acc = conn
            .query_row(
                "SELECT id, account_type, username, uuid, yggdrasil_url, skin_url, skin_model,
                        cape_url, is_active, created_at, last_used_at
                 FROM accounts WHERE id = ?1",
                params![id],
                |row| {
                    let acc_type: String = row.get(1)?;
                    Ok(Account {
                        id: row.get(0)?,
                        account_type: AccountType::from_str(&acc_type),
                        username: row.get(2)?,
                        uuid: row.get(3)?,
                        yggdrasil_url: row.get(4)?,
                        skin_url: row.get(5)?,
                        skin_model: row.get(6)?,
                        cape_url: row.get(7)?,
                        is_active: row.get::<_, i64>(8)? != 0,
                        created_at: row.get(9)?,
                        last_used_at: row.get(10)?,
                    })
                },
            )
            .optional()?;
        Ok(acc)
    })
}

pub fn get_active_account(db: &Database) -> AppResult<Option<Account>> {
    db.with_conn(|conn| {
        let acc = conn
            .query_row(
                "SELECT id, account_type, username, uuid, yggdrasil_url, skin_url, skin_model,
                        cape_url, is_active, created_at, last_used_at
                 FROM accounts WHERE is_active = 1 LIMIT 1",
                [],
                |row| {
                    let acc_type: String = row.get(1)?;
                    Ok(Account {
                        id: row.get(0)?,
                        account_type: AccountType::from_str(&acc_type),
                        username: row.get(2)?,
                        uuid: row.get(3)?,
                        yggdrasil_url: row.get(4)?,
                        skin_url: row.get(5)?,
                        skin_model: row.get(6)?,
                        cape_url: row.get(7)?,
                        is_active: row.get::<_, i64>(8)? != 0,
                        created_at: row.get(9)?,
                        last_used_at: row.get(10)?,
                    })
                },
            )
            .optional()?;
        Ok(acc)
    })
}

pub fn create_offline_account(
    db: &Database,
    req: CreateOfflineAccountRequest,
) -> AppResult<Account> {
    let username = req.username.trim().to_string();
    validate_username(&username, req.allow_non_standard_username)?;

    let player_uuid = match req.custom_uuid {
        Some(ref custom) if !custom.trim().is_empty() => normalize_uuid(custom)?,
        _ => offline_uuid(&username),
    };

    let now = Utc::now().timestamp();
    let id = Uuid::new_v4().to_string();

    db.with_conn(|conn| {
        let has_any: i64 =
            conn.query_row("SELECT COUNT(*) FROM accounts", [], |row| row.get(0))?;
        let is_active = if has_any == 0 { 1 } else { 0 };

        conn.execute(
            "INSERT INTO accounts (
                id, account_type, username, uuid, yggdrasil_url, skin_url, skin_model,
                cape_url, is_active, created_at, last_used_at
             ) VALUES (?1, ?2, ?3, ?4, NULL, NULL, 'classic', NULL, ?5, ?6, ?6)",
            params![id, AccountType::Offline.as_str(), username, player_uuid, is_active, now],
        )?;

        Ok(Account {
            id,
            account_type: AccountType::Offline,
            username,
            uuid: player_uuid,
            yggdrasil_url: None,
            skin_url: None,
            skin_model: "classic".to_string(),
            cape_url: None,
            is_active: is_active != 0,
            created_at: now,
            last_used_at: Some(now),
        })
    })
}

pub fn set_active_account(db: &Database, id: &str) -> AppResult<Account> {
    let now = Utc::now().timestamp();
    db.with_conn(|conn| {
        let exists: i64 = conn.query_row(
            "SELECT COUNT(*) FROM accounts WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )?;
        if exists == 0 {
            return Err(AppError::NotFound(format!("Account {} not found", id)));
        }
        conn.execute("UPDATE accounts SET is_active = 0", [])?;
        conn.execute(
            "UPDATE accounts SET is_active = 1, last_used_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Ok(())
    })?;
    get_account(db, id)?.ok_or_else(|| AppError::NotFound(format!("Account {} not found", id)))
}

pub fn delete_account(db: &Database, id: &str) -> AppResult<()> {
    let _ = secrets::delete_tokens(id);
    remove_auth_status(id);
    db.with_conn(|conn| {
        let was_active: i64 = conn
            .query_row(
                "SELECT is_active FROM accounts WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0);

        let affected = conn.execute("DELETE FROM accounts WHERE id = ?1", params![id])?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Account {} not found", id)));
        }
        conn.execute(
            "DELETE FROM auth_refresh_state WHERE account_id = ?1",
            params![id],
        )?;

        if was_active != 0 {
            if let Some(next_id) = conn
                .query_row(
                    "SELECT id FROM accounts ORDER BY COALESCE(last_used_at, created_at) DESC LIMIT 1",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .optional()?
            {
                conn.execute(
                    "UPDATE accounts SET is_active = 1 WHERE id = ?1",
                    params![next_id],
                )?;
            }
        }
        Ok(())
    })
}

/// Inserts or updates a Microsoft account in SQLite and stores its tokens in the OS Keychain.
pub fn upsert_microsoft_account(
    db: &Database,
    auth: &MicrosoftAuthResult,
) -> AppResult<Account> {
    upsert_microsoft_account_inner(db, auth, true)
}

fn upsert_microsoft_account_inner(
    db: &Database,
    auth: &MicrosoftAuthResult,
    set_active: bool,
) -> AppResult<Account> {
    let norm_uuid = normalize_uuid(&auth.profile.id)?;
    let active_skin = auth
        .profile
        .skins
        .iter()
        .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
        .or_else(|| auth.profile.skins.first());
    let skin_url = active_skin.map(|s| s.url.clone());
    let skin_model = active_skin
        .map(|s| {
            if s.variant.eq_ignore_ascii_case("SLIM") {
                "slim".to_string()
            } else {
                "classic".to_string()
            }
        })
        .unwrap_or_else(|| "classic".to_string());
    let cape_url = auth
        .profile
        .capes
        .iter()
        .find(|c| c.state.eq_ignore_ascii_case("ACTIVE"))
        .map(|c| c.url.clone());

    let now = Utc::now().timestamp();

    let account_id: String = db.with_conn(|conn| {
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM accounts WHERE account_type = 'microsoft' AND uuid = ?1",
                params![norm_uuid],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(id) = existing_id {
            if set_active {
                conn.execute("UPDATE accounts SET is_active = 0", [])?;
                conn.execute(
                    "UPDATE accounts SET username = ?1, skin_url = ?2, skin_model = ?3, cape_url = ?4, is_active = 1, last_used_at = ?5 WHERE id = ?6",
                    params![auth.profile.name, skin_url, skin_model, cape_url, now, id],
                )?;
            } else {
                conn.execute(
                    "UPDATE accounts SET username = ?1, skin_url = ?2, skin_model = ?3, cape_url = ?4 WHERE id = ?5",
                    params![auth.profile.name, skin_url, skin_model, cape_url, id],
                )?;
            }
            Ok(id)
        } else {
            let id = Uuid::new_v4().to_string();
            if set_active {
                conn.execute("UPDATE accounts SET is_active = 0", [])?;
            }
            conn.execute(
                "INSERT INTO accounts (
                    id, account_type, username, uuid, yggdrasil_url, skin_url, skin_model,
                    cape_url, is_active, created_at, last_used_at
                 ) VALUES (?1, 'microsoft', ?2, ?3, NULL, ?4, ?5, ?6, ?7, ?8, ?8)",
                params![
                    id,
                    auth.profile.name,
                    norm_uuid,
                    skin_url,
                    skin_model,
                    cape_url,
                    if set_active { 1 } else { 0 },
                    now
                ],
            )?;
            Ok(id)
        }
    })?;

    secrets::save_tokens(&account_id, &auth.tokens)?;
    get_account(db, &account_id)?
        .ok_or_else(|| AppError::NotFound("Account not found after upsert".into()))
}

/// Inserts or updates a Yggdrasil account in SQLite and stores its tokens in the OS Keychain.
pub fn upsert_yggdrasil_account(
    db: &Database,
    api_url: &str,
    profile: &YggdrasilProfile,
    access_token: String,
    client_token: String,
) -> AppResult<Account> {
    let norm_uuid = normalize_uuid(&profile.id)?;
    let now = Utc::now().timestamp();

    let account_id: String = db.with_conn(|conn| {
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM accounts WHERE account_type = 'yggdrasil' AND uuid = ?1 AND yggdrasil_url = ?2",
                params![norm_uuid, api_url],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(id) = existing_id {
            conn.execute("UPDATE accounts SET is_active = 0", [])?;
            conn.execute(
                "UPDATE accounts SET username = ?1, is_active = 1, last_used_at = ?2 WHERE id = ?3",
                params![profile.name, now, id],
            )?;
            Ok(id)
        } else {
            let id = Uuid::new_v4().to_string();
            conn.execute("UPDATE accounts SET is_active = 0", [])?;
            conn.execute(
                "INSERT INTO accounts (
                    id, account_type, username, uuid, yggdrasil_url, skin_url, skin_model,
                    cape_url, is_active, created_at, last_used_at
                 ) VALUES (?1, 'yggdrasil', ?2, ?3, ?4, NULL, 'classic', NULL, 1, ?5, ?5)",
                params![id, profile.name, norm_uuid, api_url, now],
            )?;
            Ok(id)
        }
    })?;

    secrets::save_tokens(
        &account_id,
        &StoredTokens {
            access_token,
            refresh_token: None,
            expires_at: None,
            xuid: None,
            client_token: Some(client_token),
        },
    )?;

    get_account(db, &account_id)?
        .ok_or_else(|| AppError::NotFound("Yggdrasil account not found after upsert".into()))
}

pub fn update_account_skin_fields(
    db: &Database,
    account_id: &str,
    skin_url: Option<&str>,
    skin_model: &str,
    cape_url: Option<&str>,
) -> AppResult<Account> {
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE accounts SET skin_url = ?1, skin_model = ?2, cape_url = ?3 WHERE id = ?4",
            params![skin_url, skin_model, cape_url, account_id],
        )?;
        Ok(())
    })?;
    get_account(db, account_id)?
        .ok_or_else(|| AppError::NotFound(format!("Account {} not found", account_id)))
}

#[derive(Debug, Clone)]
pub struct LaunchAuth {
    pub username: String,
    pub uuid_nodash: String,
    pub access_token: String,
    pub user_type: String,
    pub xuid: String,
    pub extra_jvm_args: Vec<String>,
}

/// Ensures valid launch credentials (auto-refreshes Microsoft tokens & prepares Authlib-Injector for Yggdrasil).
pub async fn resolve_launch_credentials(
    db: &Database,
    downloader: &Downloader,
    paths: &LauncherPaths,
    account: &Account,
    on_progress: Option<ProgressCallback>,
) -> AppResult<LaunchAuth> {
    match account.account_type {
        AccountType::Offline => {
            let uuid_nodash = account.uuid.replace('-', "");
            let mut extra_jvm_args = Vec::new();

            // If the offline account has a custom skin, spin up our embedded local Yggdrasil
            // skin server and attach authlib-injector so Minecraft actually renders the skin in-game.
            if let Some(skin_src) = account.skin_url.as_deref().filter(|s| !s.trim().is_empty()) {
                use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
                let png_bytes_opt: Option<Vec<u8>> = if skin_src.starts_with("data:") {
                    skin_src
                        .split_once(',')
                        .and_then(|(_, b64)| BASE64.decode(b64.trim()).ok())
                } else if skin_src.starts_with("http://") || skin_src.starts_with("https://") {
                    match downloader.client().get(skin_src).send().await {
                        Ok(resp) if resp.status().is_success() => {
                            resp.bytes().await.ok().map(|b| b.to_vec())
                        }
                        _ => None,
                    }
                } else {
                    // Only allow reading local skin files inside `<DataRoot>/skins/`
                    let skins_dir = paths.root.join("skins");
                    std::fs::canonicalize(skin_src)
                        .ok()
                        .zip(std::fs::canonicalize(&skins_dir).ok())
                        .filter(|(target, root)| target.starts_with(root))
                        .and_then(|(target, _)| std::fs::read(target).ok())
                };

                if let Some(png_bytes) = png_bytes_opt {
                    match yggdrasil::ensure_authlib_injector(downloader, paths, on_progress).await {
                        Ok(jar_path) => {
                            match offline_skin_server::register_offline_skin(
                                &account.username,
                                &uuid_nodash,
                                &account.skin_model,
                                png_bytes,
                            )
                            .await
                            {
                                Ok((api_url, prefetched)) => {
                                    extra_jvm_args.push(format!(
                                        "-javaagent:{}={}",
                                        jar_path.display(),
                                        api_url
                                    ));
                                    extra_jvm_args.push(format!(
                                        "-Dauthlibinjector.yggdrasil.prefetched={}",
                                        prefetched
                                    ));
                                    extra_jvm_args
                                        .push("-Dauthlibinjector.noShowServerName".to_string());
                                }
                                Err(e) => {
                                    tracing::warn!(
                                        "Failed to start offline skin server for '{}': {}",
                                        account.username,
                                        e
                                    );
                                }
                            }
                        }
                        Err(e) => {
                            tracing::warn!(
                                "Failed to ensure authlib-injector for offline skin ('{}'): {}",
                                account.username,
                                e
                            );
                        }
                    }
                } else {
                    tracing::warn!(
                        "Could not load offline skin source for '{}': {}",
                        account.username,
                        skin_src
                    );
                }
            }

            Ok(LaunchAuth {
                username: account.username.clone(),
                uuid_nodash,
                access_token: "0".to_string(),
                user_type: "legacy".to_string(),
                xuid: "0".to_string(),
                extra_jvm_args,
            })
        }
        AccountType::Microsoft => {
            let mut tokens = match secrets::load_tokens(&account.id)? {
                Some(tokens) => tokens,
                None => {
                    let err = AppError::Validation(
                        "Токены Microsoft не найдены в системном хранилище. Войдите в аккаунт заново."
                            .into(),
                    );
                    store_auth_status(&auth_error_status(
                        account,
                        &err,
                        None,
                        previous_last_refresh(&account.id),
                    ));
                    return Err(err);
                }
            };

            let now = Utc::now().timestamp();
            let expired = tokens.expires_at.map(|exp| now >= exp - 300).unwrap_or(true);
            let mut username = account.username.clone();
            let mut uuid = account.uuid.clone();

            if expired {
                let _guard = refresh_guard().lock().await;
                // Re-read tokens after acquiring lock in case a background refresh just rotated them.
                if let Some(latest_tokens) = secrets::load_tokens(&account.id)? {
                    tokens = latest_tokens;
                }
                let now_locked = Utc::now().timestamp();
                let still_expired = tokens
                    .expires_at
                    .map(|exp| now_locked >= exp - 300)
                    .unwrap_or(true);
                if still_expired {
                    let refresh_state = load_refresh_state(db, &account.id);
                    if refresh_state.reauth_required {
                        return Err(AppError::Validation(
                            refresh_state.last_error.unwrap_or_else(|| {
                                "Сессия Microsoft истекла — войдите в аккаунт заново.".into()
                            }),
                        ));
                    }
                    let refresh = match tokens.refresh_token.as_deref() {
                        Some(refresh) => refresh,
                        None => {
                            let err = AppError::Validation(
                                "Токен Microsoft истёк. Пожалуйста, выполните вход заново.".into(),
                            );
                            persist_refresh_failure(db, account, &err, tokens.expires_at);
                            return Err(err);
                        }
                    };
                    let refreshed = match microsoft::refresh_microsoft_session(
                        downloader.client(),
                        refresh,
                    )
                    .await
                    {
                        Ok(refreshed) => refreshed,
                        Err(err) => {
                            persist_refresh_failure(db, account, &err, tokens.expires_at);
                            return Err(err);
                        }
                    };
                    let updated = upsert_microsoft_account_inner(db, &refreshed, false)?;
                    mark_microsoft_session_valid(
                        db,
                        &updated.id,
                        &updated.username,
                        refreshed.tokens.expires_at,
                    );
                    username = updated.username;
                    uuid = updated.uuid;
                    tokens = refreshed.tokens;
                }
            }

            Ok(LaunchAuth {
                username,
                uuid_nodash: uuid.replace('-', ""),
                access_token: tokens.access_token,
                user_type: "msa".to_string(),
                xuid: tokens.xuid.unwrap_or_else(|| "0".to_string()),
                extra_jvm_args: Vec::new(),
            })
        }
        AccountType::Yggdrasil => {
            let api_url = account.yggdrasil_url.as_deref().ok_or_else(|| {
                AppError::Validation("Yggdrasil API URL missing for account".into())
            })?;
            let tokens = secrets::load_tokens(&account.id)?.ok_or_else(|| {
                AppError::Validation(
                    "Токены Yggdrasil не найдены. Войдите в аккаунт заново.".into(),
                )
            })?;

            let jar_path =
                yggdrasil::ensure_authlib_injector(downloader, paths, on_progress).await?;
            let mut extra = vec![format!("-javaagent:{}={}", jar_path.display(), api_url)];
            if let Ok(prefetched) =
                yggdrasil::prefetch_server_metadata(downloader.client(), api_url).await
            {
                extra.push(format!(
                    "-Dauthlibinjector.yggdrasil.prefetched={}",
                    prefetched
                ));
            }

            Ok(LaunchAuth {
                username: account.username.clone(),
                uuid_nodash: account.uuid.replace('-', ""),
                access_token: tokens.access_token,
                user_type: "mojang".to_string(),
                xuid: "0".to_string(),
                extra_jvm_args: extra,
            })
        }
    }
}

/// Returns a fresh Microsoft access token for profile/skin/cape API operations.
pub async fn get_valid_microsoft_token(
    db: &Database,
    client: &reqwest::Client,
    account_id: &str,
) -> AppResult<String> {
    let mut tokens = secrets::load_tokens(account_id)?.ok_or_else(|| {
        AppError::Validation("Токены Microsoft не найдены. Войдите заново.".into())
    })?;
    let now = Utc::now().timestamp();
    if tokens.expires_at.map(|exp| now >= exp - 300).unwrap_or(true) {
        let _guard = refresh_guard().lock().await;
        if let Some(latest_tokens) = secrets::load_tokens(account_id)? {
            tokens = latest_tokens;
        }
        let now_locked = Utc::now().timestamp();
        if tokens.expires_at.map(|exp| now_locked >= exp - 300).unwrap_or(true) {
            let refresh_state = load_refresh_state(db, account_id);
            if refresh_state.reauth_required {
                return Err(AppError::Validation(
                    refresh_state.last_error.unwrap_or_else(|| {
                        "Сессия Microsoft истекла — войдите в аккаунт заново.".into()
                    }),
                ));
            }
            if let Some(next_retry) = refresh_state.next_retry_at {
                if now_locked < next_retry {
                    return Err(AppError::Other(
                        refresh_state.last_error.unwrap_or_else(|| {
                            "Не удалось обновить токен Microsoft. Повторим позже.".into()
                        }),
                    ));
                }
            }
            let refresh = match tokens.refresh_token.as_deref() {
                Some(refresh) => refresh,
                None => {
                    let err = AppError::Validation("Токен Microsoft истёк. Войдите заново.".into());
                    if let Ok(Some(account)) = get_account(db, account_id) {
                        persist_refresh_failure(db, &account, &err, tokens.expires_at);
                    }
                    return Err(err);
                }
            };
            let refreshed = match microsoft::refresh_microsoft_session(client, refresh).await {
                Ok(refreshed) => refreshed,
                Err(err) => {
                    if let Ok(Some(account)) = get_account(db, account_id) {
                        persist_refresh_failure(db, &account, &err, tokens.expires_at);
                    }
                    return Err(err);
                }
            };
            let updated = upsert_microsoft_account_inner(db, &refreshed, false)?;
            mark_microsoft_session_valid(
                db,
                &updated.id,
                &updated.username,
                refreshed.tokens.expires_at,
            );
            tokens = refreshed.tokens;
        }
    }
    Ok(tokens.access_token)
}

async fn refresh_microsoft_account(
    db: &Database,
    client: &reqwest::Client,
    account: &Account,
    force: bool,
) -> AuthStatus {
    let now = Utc::now().timestamp();
    let state = load_refresh_state(db, &account.id);
    let last_refresh = state.last_success_at.or_else(|| previous_last_refresh(&account.id));
    let tokens = match secrets::load_tokens(&account.id) {
        Ok(Some(tokens)) => tokens,
        Ok(None) => {
            let err = AppError::Validation(
                "Токены Microsoft не найдены. Войдите в аккаунт заново.".into(),
            );
            return persist_refresh_failure(db, account, &err, None);
        }
        Err(err) => return persist_refresh_failure(db, account, &err, None),
    };
    let expires_at = tokens.expires_at;

    // Manual "Check tokens" bypasses the failure backoff, but not more than
    // once per minute so repeated clicks cannot spam the Microsoft endpoint.
    if force && state.last_attempt_at.map(|t| now - t < 60).unwrap_or(false) {
        if state.reauth_required {
            return AuthStatus {
                account_id: account.id.clone(),
                username: account.username.clone(),
                status: "reauth_required".into(),
                expires_at,
                checked_at: now,
                last_refresh_at: state.last_success_at,
                error: state.last_error.clone(),
            };
        }
        if let Some(err) = state.last_error.clone() {
            return AuthStatus {
                account_id: account.id.clone(),
                username: account.username.clone(),
                status: "error".into(),
                expires_at,
                checked_at: now,
                last_refresh_at: state.last_success_at,
                error: Some(err),
            };
        }
        return AuthStatus {
            account_id: account.id.clone(),
            username: account.username.clone(),
            status: "valid".into(),
            expires_at,
            checked_at: now,
            last_refresh_at: state.last_success_at,
            error: None,
        };
    }

    // A refresh token rejected by Microsoft stays rejected until the user signs
    // in again (or explicitly presses "Check tokens"). Do not hammer the endpoint.
    if !force && state.reauth_required {
        return AuthStatus {
            account_id: account.id.clone(),
            username: account.username.clone(),
            status: "reauth_required".into(),
            expires_at,
            checked_at: now,
            last_refresh_at: state.last_success_at,
            error: state.last_error.clone(),
        };
    }

    // Transient failures (network, 429, 5xx) use exponential backoff persisted
    // in SQLite, so restarting the launcher does not reset the cooldown.
    if !force {
        if let Some(next_retry) = state.next_retry_at {
            if now < next_retry {
                let still_valid = expires_at.map(|exp| exp > now + 300).unwrap_or(false);
                if still_valid {
                    return AuthStatus {
                        account_id: account.id.clone(),
                        username: account.username.clone(),
                        status: "valid".into(),
                        expires_at,
                        checked_at: now,
                        last_refresh_at: state.last_success_at,
                        error: None,
                    };
                }
                return AuthStatus {
                    account_id: account.id.clone(),
                    username: account.username.clone(),
                    status: "error".into(),
                    expires_at,
                    checked_at: now,
                    last_refresh_at: state.last_success_at,
                    error: state.last_error.clone().or_else(|| {
                        Some("Не удалось обновить токен Microsoft. Повторим позже.".into())
                    }),
                };
            }
        }
    }

    let needs_refresh = force
        || expires_at
            .map(|exp| now >= exp - PROACTIVE_REFRESH_MARGIN_SECS)
            .unwrap_or(true);
    if !needs_refresh {
        return AuthStatus {
            account_id: account.id.clone(),
            username: account.username.clone(),
            status: "valid".into(),
            expires_at,
            checked_at: now,
            last_refresh_at: last_refresh,
            error: None,
        };
    }

    let Some(refresh_token) = tokens.refresh_token.as_deref() else {
        let err = AppError::Validation(
            "Токен обновления Microsoft не найден. Войдите в аккаунт заново.".into(),
        );
        return persist_refresh_failure(db, account, &err, expires_at);
    };

    match microsoft::refresh_microsoft_session(client, refresh_token).await {
        Ok(refreshed) => {
            let refreshed_expires = refreshed.tokens.expires_at;
            match upsert_microsoft_account_inner(db, &refreshed, false) {
                Ok(updated) => {
                    mark_microsoft_session_valid(
                        db,
                        &updated.id,
                        &updated.username,
                        refreshed_expires,
                    );
                    let done_at = Utc::now().timestamp();
                    AuthStatus {
                        account_id: updated.id.clone(),
                        username: updated.username.clone(),
                        status: "valid".into(),
                        expires_at: refreshed_expires,
                        checked_at: done_at,
                        last_refresh_at: Some(done_at),
                        error: None,
                    }
                }
                Err(err) => persist_refresh_failure(db, account, &err, refreshed_expires),
            }
        }
        Err(err) => persist_refresh_failure(db, account, &err, expires_at),
    }
}

/// Proactively validates/refreshes every Microsoft account. Serialized so a manual
/// click and the background timer never rotate the same refresh token concurrently.
pub async fn refresh_all_microsoft_accounts(
    db: &Database,
    client: &reqwest::Client,
    force: bool,
) -> Vec<AuthStatus> {
    let _guard = refresh_guard().lock().await;
    let Ok(accounts) = list_accounts(db) else {
        return Vec::new();
    };
    let mut statuses = Vec::new();
    for account in accounts
        .into_iter()
        .filter(|a| a.account_type == AccountType::Microsoft)
    {
        let status = refresh_microsoft_account(db, client, &account, force).await;
        store_auth_status(&status);
        statuses.push(status);
    }
    statuses
}

// ─── Global Skin Library ──────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSkin {
    pub id: String,
    pub name: String,
    pub model: String,
    pub data_url: String,
    pub created_at: i64,
}

pub fn list_saved_skins(db: &Database) -> AppResult<Vec<SavedSkin>> {
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
    let rows: Vec<(String, String, String, String, i64)> = db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, name, file_path, model, created_at FROM saved_skins ORDER BY created_at DESC",
        )?;
        let iter = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })?;
        let mut out = Vec::new();
        for item in iter {
            out.push(item?);
        }
        Ok(out)
    })?;

    let mut out = Vec::new();
    for (id, name, file_path, model, created_at) in rows {
        let Ok(bytes) = std::fs::read(&file_path) else {
            continue;
        };
        out.push(SavedSkin {
            id,
            name,
            model,
            data_url: format!("data:image/png;base64,{}", BASE64.encode(&bytes)),
            created_at,
        });
    }
    Ok(out)
}

pub async fn save_skin_to_library(
    db: &Database,
    paths: &LauncherPaths,
    client: &reqwest::Client,
    name: String,
    model: String,
    data_url: Option<String>,
    username_lookup: Option<String>,
) -> AppResult<SavedSkin> {
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};

    let skin_bytes: Vec<u8> = if let Some(raw_url) = data_url.filter(|s| !s.trim().is_empty()) {
        let trimmed = raw_url.trim();
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            let parsed = reqwest::Url::parse(trimmed)
                .map_err(|_| AppError::Validation("Некорректный URL скина".into()))?;
            if parsed.scheme() != "https" {
                return Err(AppError::Security("Скин по URL должен загружаться по HTTPS".into()));
            }
            let host = parsed.host_str().unwrap_or("").to_lowercase();
            if host.is_empty()
                || host == "localhost"
                || host.ends_with(".local")
                || host.parse::<std::net::IpAddr>().is_ok()
            {
                return Err(AppError::Security("Запрещённый хост для загрузки скина".into()));
            }
            let resp = client.get(parsed).send().await?.error_for_status()?;
            resp.bytes().await?.to_vec()
        } else {
            let b64 = trimmed
                .split_once(',')
                .map(|(_, b)| b)
                .unwrap_or(trimmed);
            BASE64
                .decode(b64.trim())
                .map_err(|_| AppError::Validation("Некорректные данные PNG скина".into()))?
        }
    } else if let Some(nick) = username_lookup.filter(|s| !s.trim().is_empty()) {
        let clean = nick.trim();
        if clean.is_empty()
            || clean.len() > 16
            || !clean.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            return Err(AppError::Validation(
                "Ник игрока должен содержать 1–16 латинских букв, цифр или _".into(),
            ));
        }
        let url = format!("https://mc-heads.net/skin/{}", clean);
        let resp = client.get(&url).send().await?.error_for_status()?;
        resp.bytes().await?.to_vec()
    } else {
        return Err(AppError::Validation(
            "Укажите PNG-файл скина или ник игрока".into(),
        ));
    };

    const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if skin_bytes.len() < 64
        || skin_bytes.len() > 2 * 1024 * 1024
        || !skin_bytes.starts_with(PNG_MAGIC)
    {
        return Err(AppError::Validation(
            "Файл скина должен быть корректным PNG (до 2 МБ)".into(),
        ));
    }

    let id = Uuid::new_v4().to_string();
    let skins_dir = paths.root.join("skins");
    std::fs::create_dir_all(&skins_dir)?;
    let file_path = skins_dir.join(format!("{}.png", id));
    crate::config::atomic_write(&file_path, &skin_bytes)?;

    let clean_name = if name.trim().is_empty() {
        "Skin".to_string()
    } else {
        name.trim().to_string()
    };
    let clean_model = if model == "slim" { "slim" } else { "classic" }.to_string();
    let now = Utc::now().timestamp();
    let file_path_str = file_path.to_string_lossy().to_string();

    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO saved_skins (id, name, file_path, model, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, clean_name, file_path_str, clean_model, now],
        )?;
        Ok(())
    })?;

    Ok(SavedSkin {
        id,
        name: clean_name,
        model: clean_model,
        data_url: format!("data:image/png;base64,{}", BASE64.encode(&skin_bytes)),
        created_at: now,
    })
}

pub fn delete_saved_skin(db: &Database, id: &str) -> AppResult<()> {
    let file_path: Option<String> = db.with_conn(|conn| {
        let p = conn
            .query_row(
                "SELECT file_path FROM saved_skins WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        conn.execute("DELETE FROM saved_skins WHERE id = ?1", params![id])?;
        Ok(p)
    })?;
    if let Some(p) = file_path {
        let _ = std::fs::remove_file(p);
    }
    Ok(())
}

pub async fn apply_saved_skin(
    db: &Database,
    client: &reqwest::Client,
    account_id: &str,
    skin_id: &str,
) -> AppResult<Account> {
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
    let account = get_account(db, account_id)?
        .ok_or_else(|| AppError::NotFound("Аккаунт не найден".into()))?;
    let (file_path, model): (String, String) = db
        .with_conn(|conn| {
            conn.query_row(
                "SELECT file_path, model FROM saved_skins WHERE id = ?1",
                params![skin_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(AppError::from)
        })?
        .ok_or_else(|| AppError::NotFound("Скин не найден в библиотеке".into()))?;

    let bytes = std::fs::read(&file_path)?;
    match account.account_type {
        AccountType::Microsoft => {
            let token = get_valid_microsoft_token(db, client, account_id).await?;
            let profile = microsoft::upload_mc_skin(client, &token, bytes, &model).await?;
            let active_skin = profile
                .skins
                .iter()
                .find(|s| s.state.eq_ignore_ascii_case("ACTIVE"))
                .or_else(|| profile.skins.first());
            let active_cape = profile
                .capes
                .iter()
                .find(|c| c.state.eq_ignore_ascii_case("ACTIVE"));
            update_account_skin_fields(
                db,
                account_id,
                active_skin.map(|s| s.url.as_str()),
                &model,
                active_cape.map(|c| c.url.as_str()),
            )
        }
        _ => {
            let data_url = format!("data:image/png;base64,{}", BASE64.encode(&bytes));
            update_account_skin_fields(
                db,
                account_id,
                Some(&data_url),
                &model,
                account.cape_url.as_deref(),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn offline_uuid_matches_minecraft_standard() {
        // Known Java UUID.nameUUIDFromBytes("OfflinePlayer:Notch") = b50ad385-829d-3141-a216-7e7d7539ba7f
        assert_eq!(offline_uuid("Notch"), "b50ad385-829d-3141-a216-7e7d7539ba7f");
        // Known Java UUID.nameUUIDFromBytes("OfflinePlayer:Steve") = 9c8e99e3-825f-3724-8f1d-f159e628b801
        let steve = offline_uuid("Steve");
        assert_eq!(steve.len(), 36);
        assert_eq!(&steve[14..15], "3"); // UUID v3
    }

    #[test]
    fn account_crud_and_active_fallback() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("acc.db")).unwrap();

        let a1 = create_offline_account(
            &db,
            CreateOfflineAccountRequest {
                username: "PlayerOne".into(),
                custom_uuid: None,
                allow_non_standard_username: false,
            },
        )
        .unwrap();
        assert!(a1.is_active);

        let a2 = create_offline_account(
            &db,
            CreateOfflineAccountRequest {
                username: "PlayerTwo".into(),
                custom_uuid: None,
                allow_non_standard_username: false,
            },
        )
        .unwrap();
        assert!(!a2.is_active);

        set_active_account(&db, &a2.id).unwrap();
        assert_eq!(get_active_account(&db).unwrap().unwrap().id, a2.id);

        delete_account(&db, &a2.id).unwrap();
        assert_eq!(get_active_account(&db).unwrap().unwrap().id, a1.id);
    }

    #[test]
    fn username_validation_enforced() {
        assert!(validate_username("ab", false).is_err());
        assert!(validate_username("valid_user123", false).is_ok());
        assert!(validate_username("bad name!", false).is_err());
        assert!(validate_username("bad name!", true).is_ok());
    }

    #[test]
    fn refresh_backoff_grows_and_caps() {
        assert_eq!(failure_backoff_secs(0), 300);
        assert_eq!(failure_backoff_secs(1), 300);
        assert_eq!(failure_backoff_secs(2), 600);
        assert_eq!(failure_backoff_secs(4), 2400);
        assert_eq!(failure_backoff_secs(30), 6 * 3600);
    }

    #[test]
    fn refresh_state_is_persisted_across_restarts() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("refresh.db")).unwrap();
        let state = RefreshState {
            last_attempt_at: Some(1000),
            last_success_at: Some(900),
            failures: 3,
            next_retry_at: Some(2200),
            reauth_required: false,
            last_error: Some("temporary network error".into()),
        };
        save_refresh_state(&db, "acc-1", &state);
        let loaded = load_refresh_state(&db, "acc-1");
        assert_eq!(loaded.last_attempt_at, Some(1000));
        assert_eq!(loaded.last_success_at, Some(900));
        assert_eq!(loaded.failures, 3);
        assert_eq!(loaded.next_retry_at, Some(2200));
        assert!(!loaded.reauth_required);
        assert_eq!(loaded.last_error.as_deref(), Some("temporary network error"));

        // In-memory statuses and persisted state are independent, but deletion must clear both.
        store_auth_status(&AuthStatus {
            account_id: "acc-1".into(),
            username: "Steve".into(),
            status: "error".into(),
            expires_at: None,
            checked_at: 1000,
            last_refresh_at: Some(900),
            error: Some("x".into()),
        });
        remove_auth_status("acc-1");
        assert!(get_auth_statuses().is_empty());
    }
}
