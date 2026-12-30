use chrono::Utc;
use md5::{Digest, Md5};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::Database;
use crate::error::{AppError, AppResult};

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
}
