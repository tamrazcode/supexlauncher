use std::net::{Ipv4Addr, SocketAddrV4};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::net::UdpSocket;

use crate::error::AppResult;

const MINECRAFT_LAN_MULTICAST: Ipv4Addr = Ipv4Addr::new(224, 0, 2, 60);
const MINECRAFT_LAN_PORT: u16 = 4445;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanWorldAnnouncement {
    pub motd: String,
    pub port: u16,
    pub source_ip: String,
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
        // Port 4445 may already be bound without SO_REUSEADDR; return empty gracefully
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
                    if !found.iter().any(|x| x.port == port && x.source_ip == addr.ip().to_string())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_minecraft_lan_multicast_packet() {
        let parsed = parse_lan_packet("[MOTD]Steve - Survival[/MOTD][AD]51234[/AD]").unwrap();
        assert_eq!(parsed.0, "Steve - Survival");
        assert_eq!(parsed.1, 51234);
    }
}
