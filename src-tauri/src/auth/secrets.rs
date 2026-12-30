use keyring::Entry;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const SERVICE_NAME: &str = "com.supex.launcher.tokens";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTokens {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: Option<i64>,
    pub xuid: Option<String>,
    pub client_token: Option<String>,
}

/// Saves sensitive auth tokens in the OS Credential Manager / Keychain. Never logs token values.
pub fn save_tokens(account_id: &str, tokens: &StoredTokens) -> AppResult<()> {
    let entry = Entry::new(SERVICE_NAME, account_id)
        .map_err(|e| AppError::Security(format!("Keyring init failed: {}", e)))?;
    let payload = serde_json::to_string(tokens)?;
    entry
        .set_password(&payload)
        .map_err(|e| AppError::Security(format!("Failed to store credentials securely: {}", e)))?;
    Ok(())
}

/// Loads auth tokens from the OS Credential Manager / Keychain.
pub fn load_tokens(account_id: &str) -> AppResult<Option<StoredTokens>> {
    let entry = Entry::new(SERVICE_NAME, account_id)
        .map_err(|e| AppError::Security(format!("Keyring init failed: {}", e)))?;
    match entry.get_password() {
        Ok(raw) => {
            let parsed: StoredTokens = serde_json::from_str(&raw)?;
            Ok(Some(parsed))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Security(format!(
            "Failed to read credentials from system keychain: {}",
            e
        ))),
    }
}

/// Removes auth tokens for an account from the OS Credential Manager / Keychain.
pub fn delete_tokens(account_id: &str) -> AppResult<()> {
    let entry = Entry::new(SERVICE_NAME, account_id)
        .map_err(|e| AppError::Security(format!("Keyring init failed: {}", e)))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Security(format!(
            "Failed to delete credentials from system keychain: {}",
            e
        ))),
    }
}
