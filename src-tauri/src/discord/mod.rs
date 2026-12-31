use std::io::{Read, Write};
use std::sync::{Mutex, OnceLock};

use serde_json::json;

/// Lightweight native Discord Rich Presence IPC client over Windows Named Pipes (`\\.\pipe\discord-ipc-0..9`).
/// Silently no-ops if Discord is not running or on unsupported platforms.
const DISCORD_CLIENT_ID: &str = "1324777526731104356";

struct RpcSession {
    #[cfg(windows)]
    pipe: std::fs::File,
}

fn rpc_slot() -> &'static Mutex<Option<RpcSession>> {
    static SLOT: OnceLock<Mutex<Option<RpcSession>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

#[cfg(windows)]
fn write_frame(pipe: &mut std::fs::File, opcode: u32, payload: &serde_json::Value) -> bool {
    let Ok(bytes) = serde_json::to_vec(payload) else {
        return false;
    };
    let mut header = [0u8; 8];
    header[0..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..8].copy_from_slice(&(bytes.len() as u32).to_le_bytes());
    if pipe.write_all(&header).is_err() || pipe.write_all(&bytes).is_err() {
        return false;
    }
    let _ = pipe.flush();
    // Drain single response frame non-critically
    let mut resp_hdr = [0u8; 8];
    if pipe.read_exact(&mut resp_hdr).is_ok() {
        let len = u32::from_le_bytes([resp_hdr[4], resp_hdr[5], resp_hdr[6], resp_hdr[7]]) as usize;
        if len > 0 && len < 64 * 1024 {
            let mut dump = vec![0u8; len];
            let _ = pipe.read_exact(&mut dump);
        }
    }
    true
}

#[cfg(windows)]
fn connect_pipe() -> Option<std::fs::File> {
    use std::fs::OpenOptions;
    for i in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{}", i);
        if let Ok(mut f) = OpenOptions::new().read(true).write(true).open(&path) {
            let handshake = json!({
                "v": 1,
                "client_id": DISCORD_CLIENT_ID
            });
            if write_frame(&mut f, 0, &handshake) {
                return Some(f);
            }
        }
    }
    None
}

pub fn set_playing_activity(instance_name: &str, mc_version: &str, loader: &str) {
    #[cfg(windows)]
    {
        let details = format!("Minecraft {} ({})", mc_version, loader);
        let state_text = format!("Playing {}", instance_name);
        let started = chrono::Utc::now().timestamp();
        std::thread::spawn(move || {
            let Ok(mut guard) = rpc_slot().lock() else {
                return;
            };
            if guard.is_none() {
                if let Some(pipe) = connect_pipe() {
                    *guard = Some(RpcSession { pipe });
                }
            }
            if let Some(ref mut sess) = *guard {
                let payload = json!({
                    "cmd": "SET_ACTIVITY",
                    "args": {
                        "pid": std::process::id(),
                        "activity": {
                            "details": details,
                            "state": state_text,
                            "timestamps": { "start": started }
                        }
                    },
                    "nonce": uuid::Uuid::new_v4().to_string()
                });
                if !write_frame(&mut sess.pipe, 1, &payload) {
                    *guard = None;
                }
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (instance_name, mc_version, loader);
    }
}

pub fn clear_activity() {
    #[cfg(windows)]
    {
        std::thread::spawn(|| {
            let Ok(mut guard) = rpc_slot().lock() else {
                return;
            };
            if let Some(ref mut sess) = *guard {
                let payload = json!({
                    "cmd": "SET_ACTIVITY",
                    "args": {
                        "pid": std::process::id(),
                        "activity": serde_json::Value::Null
                    },
                    "nonce": uuid::Uuid::new_v4().to_string()
                });
                let _ = write_frame(&mut sess.pipe, 1, &payload);
            }
            *guard = None;
        });
    }
}
