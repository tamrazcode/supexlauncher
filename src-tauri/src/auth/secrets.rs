use keyring::Entry;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const SERVICE_NAME: &str = "com.supex.launcher.tokens";
/// Windows Credential Manager limits each blob to 2560 bytes (~1280 UTF-16 chars).
/// Splitting into 900-char chunks guarantees every entry fits safely on all OSes.
const CHUNK_SIZE: usize = 900;
const CHUNK_MARKER_PREFIX: &str = "__SUPEX_CHUNKS__:";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTokens {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: Option<i64>,
    pub xuid: Option<String>,
    pub client_token: Option<String>,
}

fn split_chunks(s: &str, max_chars: usize) -> Vec<String> {
    let chars: Vec<char> = s.chars().collect();
    chars
        .chunks(max_chars)
        .map(|c| c.iter().collect::<String>())
        .collect()
}

/// Saves sensitive auth tokens in the OS Credential Manager / Keychain, chunking if needed for Windows limits.
pub fn save_tokens(account_id: &str, tokens: &StoredTokens) -> AppResult<()> {
    let payload = serde_json::to_string(tokens)?;
    let chunks = split_chunks(&payload, CHUNK_SIZE);

    let root_entry = Entry::new(SERVICE_NAME, account_id)
        .map_err(|e| AppError::Security(format!("Keyring init failed: {}", e)))?;

    // Check previous chunk count so we can clean up orphaned trailing chunks if count shrinks
    let prev_chunks: usize = root_entry
        .get_password()
        .ok()
        .and_then(|raw| raw.strip_prefix(CHUNK_MARKER_PREFIX).and_then(|n| n.parse().ok()))
        .unwrap_or(0);

    if chunks.len() <= 1 {
        root_entry
            .set_password(&payload)
            .map_err(|e| AppError::Security(format!("Failed to store credentials securely: {}", e)))?;
        for idx in 0..prev_chunks {
            let key = format!("{}:c{}", account_id, idx);
            if let Ok(entry) = Entry::new(SERVICE_NAME, &key) {
                let _ = entry.delete_credential();
            }
        }
        return Ok(());
    }

    // Store each chunk in its own keyring entry
    for (idx, chunk) in chunks.iter().enumerate() {
        let key = format!("{}:c{}", account_id, idx);
        let entry = Entry::new(SERVICE_NAME, &key)
            .map_err(|e| AppError::Security(format!("Keyring chunk init failed: {}", e)))?;
        entry.set_password(chunk).map_err(|e| {
            AppError::Security(format!("Failed to store credential chunk {}: {}", idx, e))
        })?;
    }

    // Write chunk count marker in root entry
    let marker = format!("{}{}", CHUNK_MARKER_PREFIX, chunks.len());
    root_entry
        .set_password(&marker)
        .map_err(|e| AppError::Security(format!("Failed to store credential index: {}", e)))?;

    // Clean up any leftover chunks from a larger previous payload
    for idx in chunks.len()..prev_chunks {
        let key = format!("{}:c{}", account_id, idx);
        if let Ok(entry) = Entry::new(SERVICE_NAME, &key) {
            let _ = entry.delete_credential();
        }
    }
    Ok(())
}

/// Loads auth tokens from the OS Credential Manager / Keychain (transparently reassembling chunked entries).
pub fn load_tokens(account_id: &str) -> AppResult<Option<StoredTokens>> {
    let root_entry = Entry::new(SERVICE_NAME, account_id)
        .map_err(|e| AppError::Security(format!("Keyring init failed: {}", e)))?;
    let raw = match root_entry.get_password() {
        Ok(v) => v,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(e) => {
            return Err(AppError::Security(format!(
                "Failed to read credentials from system keychain: {}",
                e
            )));
        }
    };

    let full_payload = if let Some(count_str) = raw.strip_prefix(CHUNK_MARKER_PREFIX) {
        let count: usize = count_str
            .trim()
            .parse()
            .map_err(|_| AppError::Security("Corrupted keyring chunk index".into()))?;
        let mut combined = String::new();
        for idx in 0..count {
            let key = format!("{}:c{}", account_id, idx);
            let entry = Entry::new(SERVICE_NAME, &key)
                .map_err(|e| AppError::Security(format!("Keyring chunk init failed: {}", e)))?;
            let part = entry.get_password().map_err(|e| {
                AppError::Security(format!("Failed to read credential chunk {}: {}", idx, e))
            })?;
            combined.push_str(&part);
        }
        combined
    } else {
        raw
    };

    let parsed: StoredTokens = serde_json::from_str(&full_payload)?;
    Ok(Some(parsed))
}

/// Removes auth tokens (and any chunks) for an account from the OS Credential Manager / Keychain.
pub fn delete_tokens(account_id: &str) -> AppResult<()> {
    let root_entry = Entry::new(SERVICE_NAME, account_id)
        .map_err(|e| AppError::Security(format!("Keyring init failed: {}", e)))?;

    if let Ok(raw) = root_entry.get_password() {
        if let Some(count_str) = raw.strip_prefix(CHUNK_MARKER_PREFIX) {
            if let Ok(count) = count_str.trim().parse::<usize>() {
                for idx in 0..count {
                    let key = format!("{}:c{}", account_id, idx);
                    if let Ok(entry) = Entry::new(SERVICE_NAME, &key) {
                        let _ = entry.delete_credential();
                    }
                }
            }
        }
    }

    match root_entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Security(format!(
            "Failed to delete credentials from system keychain: {}",
            e
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_large_token_payload_into_safe_chunks() {
        let big = "a".repeat(3200);
        let chunks = split_chunks(&big, CHUNK_SIZE);
        assert_eq!(chunks.len(), 4);
        assert!(chunks.iter().all(|c| c.len() <= CHUNK_SIZE));
        assert_eq!(chunks.concat(), big);
    }
}
