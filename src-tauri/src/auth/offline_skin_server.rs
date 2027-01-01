use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::OnceCell;

use crate::error::AppResult;

#[derive(Clone)]
struct OfflineSkinEntry {
    username: String,
    uuid_nodash: String,
    model: String,
    png_bytes: Vec<u8>,
}

struct ServerState {
    port: u16,
    by_uuid: Mutex<HashMap<String, OfflineSkinEntry>>,
    by_name: Mutex<HashMap<String, OfflineSkinEntry>>,
}

static SERVER: OnceCell<Arc<ServerState>> = OnceCell::const_new();

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h1), Some(h2)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h1 << 4) | h2) as u8);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn build_profile_json(entry: &OfflineSkinEntry, port: u16) -> String {
    let skin_url = format!("http://127.0.0.1:{}/textures/{}.png", port, entry.uuid_nodash);
    let skin_obj = if entry.model.eq_ignore_ascii_case("slim") {
        json!({
            "url": skin_url,
            "metadata": { "model": "slim" }
        })
    } else {
        json!({ "url": skin_url })
    };

    let textures_payload = json!({
        "timestamp": chrono::Utc::now().timestamp_millis(),
        "profileId": entry.uuid_nodash,
        "profileName": entry.username,
        "textures": {
            "SKIN": skin_obj
        }
    });
    let textures_b64 = BASE64.encode(textures_payload.to_string().as_bytes());

    json!({
        "id": entry.uuid_nodash,
        "name": entry.username,
        "properties": [
            {
                "name": "textures",
                "value": textures_b64
            }
        ]
    })
    .to_string()
}

fn build_metadata_json() -> String {
    json!({
        "meta": {
            "serverName": "Supex Local Skins",
            "implementationName": "supex-offline-yggdrasil",
            "implementationVersion": env!("CARGO_PKG_VERSION"),
            "feature.no_mojang_namespace": true,
            "feature.enable_profile_key": false
        },
        "skinDomains": ["127.0.0.1", "localhost"]
    })
    .to_string()
}

async fn write_http_response(
    sock: &mut tokio::net::TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        status,
        content_type,
        body.len()
    );
    let _ = sock.write_all(header.as_bytes()).await;
    let _ = sock.write_all(body).await;
    let _ = sock.flush().await;
}

/// Ensures the embedded local Yggdrasil skin server is running, registers the offline player's skin,
/// and returns `(api_url, prefetched_base64)`.
pub async fn register_offline_skin(
    username: &str,
    uuid_nodash: &str,
    model: &str,
    png_bytes: Vec<u8>,
) -> AppResult<(String, String)> {
    let state = SERVER
        .get_or_try_init(|| async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
            let port = listener.local_addr()?.port();
            let created = Arc::new(ServerState {
                port,
                by_uuid: Mutex::new(HashMap::new()),
                by_name: Mutex::new(HashMap::new()),
            });
            let srv_state = created.clone();
            tokio::spawn(async move {
                loop {
                    let Ok((mut sock, _)) = listener.accept().await else {
                        break;
                    };
                    let st = srv_state.clone();
                    tokio::spawn(async move {
                        let mut buf = [0u8; 4096];
                        let Ok(Ok(n)) =
                            tokio::time::timeout(Duration::from_secs(5), sock.read(&mut buf)).await
                        else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let first_line = req.lines().next().unwrap_or("");
                        let path = first_line.split_whitespace().nth(1).unwrap_or("/");
                        let (route, query) = path.split_once('?').unwrap_or((path, ""));

                        if route == "/" || route.is_empty() {
                            let body = build_metadata_json();
                            write_http_response(
                                &mut sock,
                                "200 OK",
                                "application/json; charset=utf-8",
                                body.as_bytes(),
                            )
                            .await;
                        } else if let Some(rest) = route.strip_prefix("/textures/") {
                            let key = rest.trim_end_matches(".png").replace('-', "").to_lowercase();
                            let png = st
                                .by_uuid
                                .lock()
                                .ok()
                                .and_then(|m| m.get(&key).map(|e| e.png_bytes.clone()));
                            if let Some(bytes) = png {
                                write_http_response(&mut sock, "200 OK", "image/png", &bytes).await;
                            } else {
                                write_http_response(
                                    &mut sock,
                                    "404 Not Found",
                                    "text/plain",
                                    b"Not Found",
                                )
                                .await;
                            }
                        } else if let Some(uuid_raw) =
                            route.strip_prefix("/sessionserver/session/minecraft/profile/")
                        {
                            let key = uuid_raw.replace('-', "").to_lowercase();
                            let entry = st.by_uuid.lock().ok().and_then(|m| m.get(&key).cloned());
                            if let Some(e) = entry {
                                let body = build_profile_json(&e, st.port);
                                write_http_response(
                                    &mut sock,
                                    "200 OK",
                                    "application/json",
                                    body.as_bytes(),
                                )
                                .await;
                            } else {
                                write_http_response(
                                    &mut sock,
                                    "204 No Content",
                                    "application/json",
                                    b"",
                                )
                                .await;
                            }
                        } else if route == "/sessionserver/session/minecraft/hasJoined" {
                            let uname_raw = query
                                .split('&')
                                .find_map(|kv| kv.strip_prefix("username="))
                                .unwrap_or("");
                            let uname = percent_decode(uname_raw).to_lowercase();
                            let entry = st.by_name.lock().ok().and_then(|m| m.get(&uname).cloned());
                            if let Some(e) = entry {
                                let body = build_profile_json(&e, st.port);
                                write_http_response(
                                    &mut sock,
                                    "200 OK",
                                    "application/json",
                                    body.as_bytes(),
                                )
                                .await;
                            } else {
                                write_http_response(
                                    &mut sock,
                                    "204 No Content",
                                    "application/json",
                                    b"",
                                )
                                .await;
                            }
                        } else {
                            write_http_response(
                                &mut sock,
                                "204 No Content",
                                "application/json",
                                b"",
                            )
                            .await;
                        }
                    });
                }
            });
            Ok::<Arc<ServerState>, crate::error::AppError>(created)
        })
        .await?
        .clone();

    let clean_uuid = uuid_nodash.replace('-', "").to_lowercase();
    let entry = OfflineSkinEntry {
        username: username.to_string(),
        uuid_nodash: clean_uuid.clone(),
        model: model.to_string(),
        png_bytes,
    };
    if let Ok(mut map) = state.by_uuid.lock() {
        map.insert(clean_uuid, entry.clone());
    }
    if let Ok(mut map) = state.by_name.lock() {
        map.insert(username.to_lowercase(), entry);
    }

    let api_url = format!("http://127.0.0.1:{}", state.port);
    let prefetched = BASE64.encode(build_metadata_json().as_bytes());
    Ok((api_url, prefetched))
}
