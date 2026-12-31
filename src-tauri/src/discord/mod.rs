use std::sync::OnceLock;

/// Lightweight native Discord Rich Presence IPC client over Windows Named Pipes (`\\.\pipe\discord-ipc-0..9`).
/// Uses a single dedicated worker thread with an mpsc channel for strict FIFO ordering and zero thread leaks.
#[cfg(windows)]
const DISCORD_CLIENT_ID: &str = "1324777526731104356";

#[cfg(windows)]
enum RpcCommand {
    SetPlaying {
        details: String,
        state: String,
        started: i64,
    },
    Clear,
}

#[cfg(windows)]
fn write_frame(pipe: &mut std::fs::File, opcode: u32, payload: &serde_json::Value) -> bool {
    use std::io::{Read, Write};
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
    use serde_json::json;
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

#[cfg(windows)]
fn worker_tx() -> &'static std::sync::mpsc::Sender<RpcCommand> {
    static TX: OnceLock<std::sync::mpsc::Sender<RpcCommand>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<RpcCommand>();
        let _ = std::thread::Builder::new()
            .name("supex-discord-rpc".into())
            .spawn(move || {
                use serde_json::json;
                let mut pipe_opt: Option<std::fs::File> = None;
                while let Ok(cmd) = rx.recv() {
                    match cmd {
                        RpcCommand::SetPlaying {
                            details,
                            state,
                            started,
                        } => {
                            if pipe_opt.is_none() {
                                pipe_opt = connect_pipe();
                            }
                            if let Some(ref mut pipe) = pipe_opt {
                                let payload = json!({
                                    "cmd": "SET_ACTIVITY",
                                    "args": {
                                        "pid": std::process::id(),
                                        "activity": {
                                            "details": details,
                                            "state": state,
                                            "timestamps": { "start": started }
                                        }
                                    },
                                    "nonce": uuid::Uuid::new_v4().to_string()
                                });
                                if !write_frame(pipe, 1, &payload) {
                                    pipe_opt = None;
                                }
                            }
                        }
                        RpcCommand::Clear => {
                            if let Some(ref mut pipe) = pipe_opt {
                                let payload = json!({
                                    "cmd": "SET_ACTIVITY",
                                    "args": {
                                        "pid": std::process::id(),
                                        "activity": serde_json::Value::Null
                                    },
                                    "nonce": uuid::Uuid::new_v4().to_string()
                                });
                                let _ = write_frame(pipe, 1, &payload);
                            }
                            pipe_opt = None;
                        }
                    }
                }
            });
        tx
    })
}

pub fn set_playing_activity(instance_name: &str, mc_version: &str, loader: &str) {
    #[cfg(windows)]
    {
        let _ = worker_tx().send(RpcCommand::SetPlaying {
            details: format!("Minecraft {} ({})", mc_version, loader),
            state: format!("Playing {}", instance_name),
            started: chrono::Utc::now().timestamp(),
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
        let _ = worker_tx().send(RpcCommand::Clear);
    }
}
