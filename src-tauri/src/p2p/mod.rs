use std::net::{Ipv4Addr, SocketAddrV4};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::oneshot;

use crate::error::{AppError, AppResult};

const MINECRAFT_LAN_MULTICAST: Ipv4Addr = Ipv4Addr::new(224, 0, 2, 60);
const MINECRAFT_LAN_PORT: u16 = 4445;
const DEFAULT_BORE_RELAY: &str = "bore.pub";
const BORE_CONTROL_PORT: u16 = 7835;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanWorldAnnouncement {
    pub motd: String,
    pub port: u16,
    pub source_ip: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct P2pTunnelInfo {
    pub room_code: String,
    pub public_address: String,
    pub local_port: u16,
    pub relay_host: String,
    pub remote_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinedRoomInfo {
    pub room_code: String,
    pub remote_address: String,
    pub local_proxy_port: u16,
    pub motd: String,
}

struct ActiveTunnel {
    info: P2pTunnelInfo,
    stop_tx: Option<oneshot::Sender<()>>,
}

struct ActiveJoinedRoom {
    info: JoinedRoomInfo,
    stop_tx: Option<oneshot::Sender<()>>,
}

fn tunnel_state() -> &'static Arc<Mutex<Option<ActiveTunnel>>> {
    static STATE: OnceLock<Arc<Mutex<Option<ActiveTunnel>>>> = OnceLock::new();
    STATE.get_or_init(|| Arc::new(Mutex::new(None)))
}

fn joined_state() -> &'static Arc<Mutex<Option<ActiveJoinedRoom>>> {
    static STATE: OnceLock<Arc<Mutex<Option<ActiveJoinedRoom>>>> = OnceLock::new();
    STATE.get_or_init(|| Arc::new(Mutex::new(None)))
}

/// Parses a Minecraft LAN multicast packet `[MOTD]...[/MOTD][AD]port[/AD]`.
pub fn parse_lan_packet(text: &str) -> Option<(String, u16)> {
    let motd_start = text.find("[MOTD]")? + 6;
    let motd_end = text[motd_start..].find("[/MOTD]")? + motd_start;
    let motd = text[motd_start..motd_end].to_string();

    let ad_start = text.find("[AD]")? + 4;
    let ad_end = text[ad_start..].find("[/AD]")? + ad_start;
    let port: u16 = text[ad_start..ad_end].trim().parse().ok()?;
    Some((motd, port))
}

/// Listens on Minecraft's UDP multicast `224.0.2.60:4445` for active Open-to-LAN worlds.
pub async fn discover_lan_worlds(timeout_ms: u64) -> AppResult<Vec<LanWorldAnnouncement>> {
    let socket = UdpSocket::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, MINECRAFT_LAN_PORT)).await;
    let Ok(sock) = socket else {
        return Ok(Vec::new());
    };
    let _ = sock.join_multicast_v4(MINECRAFT_LAN_MULTICAST, Ipv4Addr::UNSPECIFIED);

    let mut found: Vec<LanWorldAnnouncement> = Vec::new();
    let mut buf = [0u8; 1024];
    let deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms.clamp(500, 5000));

    while tokio::time::Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(remaining, sock.recv_from(&mut buf)).await {
            Ok(Ok((n, addr))) => {
                let text = String::from_utf8_lossy(&buf[..n]);
                if let Some((motd, port)) = parse_lan_packet(&text) {
                    if !found
                        .iter()
                        .any(|x| x.port == port && x.source_ip == addr.ip().to_string())
                    {
                        found.push(LanWorldAnnouncement {
                            motd,
                            port,
                            source_ip: addr.ip().to_string(),
                        });
                    }
                }
            }
            _ => break,
        }
    }

    Ok(found)
}

/// Broadcasts a Minecraft LAN world announcement on `224.0.2.60:4445`.
pub async fn broadcast_lan_world(motd: &str, port: u16) -> AppResult<()> {
    let sock = UdpSocket::bind("0.0.0.0:0").await?;
    let payload = format!("[MOTD]{}[/MOTD][AD]{}[/AD]", motd, port);
    let target = SocketAddrV4::new(MINECRAFT_LAN_MULTICAST, MINECRAFT_LAN_PORT);
    sock.send_to(payload.as_bytes(), target).await?;
    Ok(())
}

// ─── P2P Tunnel via Bore Protocol (2.1) ───────────────────────────────────────

#[derive(Debug, Serialize, Deserialize)]
enum BoreClientMsg {
    Hello(u16),
    Accept(String),
}

#[derive(Debug, Serialize, Deserialize)]
enum BoreServerMsg {
    Hello(u16),
    Heartbeat,
    Connection(String),
    Error(String),
}

async fn write_null_json<T: Serialize>(stream: &mut TcpStream, msg: &T) -> AppResult<()> {
    let mut data = serde_json::to_vec(msg)?;
    data.push(0);
    stream.write_all(&data).await?;
    Ok(())
}

async fn read_null_json<T: for<'de> Deserialize<'de>>(
    stream: &mut TcpStream,
    buf: &mut Vec<u8>,
) -> AppResult<T> {
    let mut tmp = [0u8; 512];
    loop {
        if let Some(pos) = buf.iter().position(|&b| b == 0) {
            let chunk: Vec<u8> = buf.drain(..=pos).collect();
            let slice = &chunk[..chunk.len() - 1];
            let parsed: T = serde_json::from_slice(slice)?;
            return Ok(parsed);
        }
        let n = stream.read(&mut tmp).await?;
        if n == 0 {
            return Err(AppError::Other("Соединение с P2P-ретранслятором закрыто".into()));
        }
        buf.extend_from_slice(&tmp[..n]);
        if buf.len() > 64 * 1024 {
            return Err(AppError::Other("Слишком большой пакет ретранслятора".into()));
        }
    }
}

pub fn encode_room_code(remote_port: u16) -> String {
    let mut n = remote_port as u32;
    const CHARS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let mut out = Vec::new();
    if n == 0 {
        out.push(b'0');
    } else {
        while n > 0 {
            out.push(CHARS[(n % 36) as usize]);
            n /= 36;
        }
        out.reverse();
    }
    format!("SUPEX-{}", String::from_utf8_lossy(&out))
}

pub fn decode_room_target(input: &str) -> AppResult<(String, String)> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("Введите код комнаты или адрес".into()));
    }
    let upper = trimmed.to_uppercase();
    if let Some(code) = upper.strip_prefix("SUPEX-") {
        let port = u16::from_str_radix(code.trim(), 36)
            .map_err(|_| AppError::Validation("Неверный формат кода комнаты SUPEX-XXXX".into()))?;
        return Ok((upper, format!("{}:{}", DEFAULT_BORE_RELAY, port)));
    }
    if trimmed.contains(':') {
        return Ok((trimmed.to_string(), trimmed.to_string()));
    }
    Err(AppError::Validation(
        "Укажите код вида SUPEX-XXXX или адрес host:port".into(),
    ))
}

pub async fn start_p2p_tunnel(
    local_port: u16,
    relay_host: Option<String>,
) -> AppResult<P2pTunnelInfo> {
    stop_p2p_tunnel();
    let relay = relay_host
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_BORE_RELAY.to_string());

    let mut control = tokio::time::timeout(
        Duration::from_secs(8),
        TcpStream::connect((relay.as_str(), BORE_CONTROL_PORT)),
    )
    .await
    .map_err(|_| AppError::Other("Таймаут подключения к P2P-ретранслятору".into()))??;

    write_null_json(&mut control, &BoreClientMsg::Hello(0)).await?;
    let mut read_buf = Vec::new();
    let first: BoreServerMsg = tokio::time::timeout(
        Duration::from_secs(8),
        read_null_json(&mut control, &mut read_buf),
    )
    .await
    .map_err(|_| AppError::Other("Ретранслятор не ответил на рукопожатие".into()))??;

    let remote_port = match first {
        BoreServerMsg::Hello(port) => port,
        BoreServerMsg::Error(e) => return Err(AppError::Other(e)),
        _ => {
            return Err(AppError::Other(
                "Неожиданный ответ от P2P-ретранслятора".into(),
            ))
        }
    };

    let room_code = if relay == DEFAULT_BORE_RELAY {
        encode_room_code(remote_port)
    } else {
        format!("{}:{}", relay, remote_port)
    };
    let info = P2pTunnelInfo {
        room_code,
        public_address: format!("{}:{}", relay, remote_port),
        local_port,
        relay_host: relay.clone(),
        remote_port,
    };

    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
    {
        let mut guard = tunnel_state().lock().unwrap();
        *guard = Some(ActiveTunnel {
            info: info.clone(),
            stop_tx: Some(stop_tx),
        });
    }

    let state_ref = tunnel_state().clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut stop_rx => break,
                msg = read_null_json::<BoreServerMsg>(&mut control, &mut read_buf) => {
                    match msg {
                        Ok(BoreServerMsg::Heartbeat) => {}
                        Ok(BoreServerMsg::Connection(conn_id)) => {
                            let relay_clone = relay.clone();
                            tokio::spawn(async move {
                                let Ok(mut remote) = TcpStream::connect((relay_clone.as_str(), BORE_CONTROL_PORT)).await else {
                                    return;
                                };
                                if write_null_json(&mut remote, &BoreClientMsg::Accept(conn_id)).await.is_err() {
                                    return;
                                }
                                let Ok(mut local) = TcpStream::connect(("127.0.0.1", local_port)).await else {
                                    return;
                                };
                                let _ = tokio::io::copy_bidirectional(&mut remote, &mut local).await;
                            });
                        }
                        _ => break,
                    }
                }
            }
        }
        if let Ok(mut guard) = state_ref.lock() {
            *guard = None;
        }
    });

    Ok(info)
}

pub fn stop_p2p_tunnel() {
    if let Ok(mut guard) = tunnel_state().lock() {
        if let Some(mut active) = guard.take() {
            if let Some(tx) = active.stop_tx.take() {
                let _ = tx.send(());
            }
        }
    }
}

pub fn get_p2p_tunnel_status() -> Option<P2pTunnelInfo> {
    tunnel_state()
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|a| a.info.clone()))
}

pub async fn join_p2p_room(
    room_code_or_addr: &str,
    motd: Option<String>,
) -> AppResult<JoinedRoomInfo> {
    leave_p2p_room();
    let (room_code, remote_address) = decode_room_target(room_code_or_addr)?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
    let local_proxy_port = listener.local_addr()?.port();
    let label = motd
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("Supex P2P ({})", room_code));

    let info = JoinedRoomInfo {
        room_code: room_code.clone(),
        remote_address: remote_address.clone(),
        local_proxy_port,
        motd: label.clone(),
    };

    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
    {
        let mut guard = joined_state().lock().unwrap();
        *guard = Some(ActiveJoinedRoom {
            info: info.clone(),
            stop_tx: Some(stop_tx),
        });
    }

    let state_ref = joined_state().clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(1500));
        loop {
            tokio::select! {
                _ = &mut stop_rx => break,
                _ = interval.tick() => {
                    let _ = broadcast_lan_world(&label, local_proxy_port).await;
                }
                accepted = listener.accept() => {
                    let Ok((mut client_sock, _)) = accepted else { break };
                    let target = remote_address.clone();
                    tokio::spawn(async move {
                        if let Ok(mut upstream) = TcpStream::connect(&target).await {
                            let _ = tokio::io::copy_bidirectional(&mut client_sock, &mut upstream).await;
                        }
                    });
                }
            }
        }
        if let Ok(mut guard) = state_ref.lock() {
            *guard = None;
        }
    });

    Ok(info)
}

pub fn leave_p2p_room() {
    if let Ok(mut guard) = joined_state().lock() {
        if let Some(mut active) = guard.take() {
            if let Some(tx) = active.stop_tx.take() {
                let _ = tx.send(());
            }
        }
    }
}

pub fn get_joined_p2p_room() -> Option<JoinedRoomInfo> {
    joined_state()
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|a| a.info.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_minecraft_lan_multicast_packet() {
        let parsed = parse_lan_packet("[MOTD]Steve - Survival[/MOTD][AD]51234[/AD]").unwrap();
        assert_eq!(parsed.0, "Steve - Survival");
        assert_eq!(parsed.1, 51234);
    }

    #[test]
    fn encodes_and_decodes_room_code_roundtrip() {
        let code = encode_room_code(42123);
        let (_, addr) = decode_room_target(&code).unwrap();
        assert_eq!(addr, "bore.pub:42123");
    }
}
