use std::collections::HashMap;
use std::net::{SocketAddr, UdpSocket};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command as TokioCommand};
use tokio::task::JoinHandle;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerTunnelStatus {
    pub server_id: String,
    pub mode: String, // "local" | "playit" | "duckdns"
    pub running: bool,
    pub public_address: Option<String>,
    pub claim_url: Option<String>,
    pub upnp_mapped: bool,
    pub last_message: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuckDnsUpdateResult {
    pub ok: bool,
    pub full_domain: String,
    pub public_ip: Option<String>,
    pub status: String,
    pub upnp_message: Option<String>,
}

struct ActiveTunnel {
    child: Option<Child>,
    task: Option<JoinHandle<()>>,
}

#[derive(Clone, Default)]
pub struct TunnelManager {
    statuses: Arc<Mutex<HashMap<String, ServerTunnelStatus>>>,
    active: Arc<tokio::sync::Mutex<HashMap<String, ActiveTunnel>>>,
}

impl TunnelManager {
    pub fn get_status(&self, server_id: &str) -> Option<ServerTunnelStatus> {
        self.statuses.lock().unwrap().get(server_id).cloned()
    }

    pub fn list_statuses(&self) -> HashMap<String, ServerTunnelStatus> {
        self.statuses.lock().unwrap().clone()
    }

    fn set_and_emit(&self, app: &AppHandle, status: ServerTunnelStatus) {
        self.statuses
            .lock()
            .unwrap()
            .insert(status.server_id.clone(), status.clone());
        let _ = app.emit("server-tunnel-status", &status);
    }

    pub async fn stop_tunnel(&self, app: Option<&AppHandle>, server_id: &str) {
        let was_running = {
            let mut map = self.statuses.lock().unwrap();
            if let Some(st) = map.get_mut(server_id) {
                if st.running {
                    st.last_message = Some("Stopping tunnel…".to_string());
                    if let Some(app_handle) = app {
                        let _ = app_handle.emit("server-tunnel-status", st.clone());
                    }
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };

        let removed = {
            let mut map = self.active.lock().await;
            map.remove(server_id)
        };
        if let Some(mut entry) = removed {
            if let Some(task) = entry.task.take() {
                task.abort();
            }
            if let Some(mut child) = entry.child.take() {
                let _ = child.start_kill();
            }
        }
        let updated = {
            let mut map = self.statuses.lock().unwrap();
            map.get_mut(server_id).map(|st| {
                st.running = false;
                if was_running {
                    st.last_message = Some("Tunnel stopped.".to_string());
                }
                st.clone()
            })
        };
        if let (Some(app_handle), Some(st)) = (app, updated) {
            let _ = app_handle.emit("server-tunnel-status", &st);
        }
    }

    pub async fn stop_all(&self) {
        let mut map = self.active.lock().await;
        for (_, mut entry) in map.drain() {
            if let Some(task) = entry.task.take() {
                task.abort();
            }
            if let Some(mut child) = entry.child.take() {
                let _ = child.start_kill();
            }
        }
    }

    pub async fn start_duckdns(
        &self,
        app: AppHandle,
        server_id: String,
        domain: String,
        current_ip: Option<String>,
        token: Option<String>,
        port: u16,
        auto_upnp: bool,
    ) -> Result<ServerTunnelStatus, String> {
        self.stop_tunnel(Some(&app), &server_id).await;

        let clean_sub = sanitize_duckdns_subdomain(&domain)?;
        let full_domain = format!("{}.duckdns.org", clean_sub);
        let public_address = if port == 25565 {
            full_domain.clone()
        } else {
            format!("{}:{}", full_domain, port)
        };

        self.set_and_emit(
            &app,
            ServerTunnelStatus {
                server_id: server_id.clone(),
                mode: "duckdns".to_string(),
                running: true,
                public_address: Some(public_address.clone()),
                claim_url: None,
                upnp_mapped: false,
                last_message: Some(format!("Verifying {}…", full_domain)),
                last_error: None,
            },
        );

        let clean_token = token.unwrap_or_default().trim().to_string();
        let update_res = verify_or_update_duckdns(
            &clean_sub,
            current_ip.as_deref(),
            if clean_token.is_empty() { None } else { Some(clean_token.as_str()) },
        )
        .await?;

        let mut upnp_mapped = false;
        let mut msg = format!(
            "{} ({}{})",
            full_domain,
            update_res.status,
            update_res
                .public_ip
                .as_deref()
                .map(|ip| format!(" · IP {}", ip))
                .unwrap_or_default()
        );

        if auto_upnp {
            let port_copy = port;
            match tokio::task::spawn_blocking(move || try_upnp_port_forward(port_copy)).await {
                Ok(Ok(upnp_msg)) => {
                    upnp_mapped = true;
                    msg = format!("{} · {}", msg, upnp_msg);
                }
                Ok(Err(upnp_err)) => {
                    msg = format!("{} · UPnP: {}", msg, upnp_err);
                }
                Err(_) => {}
            }
        }

        let status = ServerTunnelStatus {
            server_id: server_id.clone(),
            mode: "duckdns".to_string(),
            running: true,
            public_address: Some(public_address),
            claim_url: None,
            upnp_mapped,
            last_message: Some(msg),
            last_error: None,
        };
        self.set_and_emit(&app, status.clone());

        // Optional 5-minute DDNS refresher if token was provided
        let task = if !clean_token.is_empty() {
            let sub_clone = clean_sub.clone();
            let token_clone = clean_token.clone();
            let ip_clone = current_ip.clone();
            let manager_clone = self.clone();
            let app_clone = app.clone();
            let sid_clone = server_id.clone();
            Some(tokio::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_secs(300));
                interval.tick().await;
                loop {
                    interval.tick().await;
                    if let Err(err) =
                        verify_or_update_duckdns(&sub_clone, ip_clone.as_deref(), Some(&token_clone))
                            .await
                    {
                        if let Some(mut st) = manager_clone.get_status(&sid_clone) {
                            st.last_error = Some(err);
                            manager_clone.set_and_emit(&app_clone, st);
                        }
                    }
                }
            }))
        } else {
            None
        };

        self.active.lock().await.insert(
            server_id,
            ActiveTunnel { child: None, task },
        );

        Ok(status)
    }

    pub async fn start_playit(
        &self,
        app: AppHandle,
        server_id: String,
    ) -> Result<ServerTunnelStatus, String> {
        self.stop_tunnel(Some(&app), &server_id).await;

        self.set_and_emit(
            &app,
            ServerTunnelStatus {
                server_id: server_id.clone(),
                mode: "playit".to_string(),
                running: true,
                public_address: None,
                claim_url: None,
                upnp_mapped: false,
                last_message: Some("Starting Playit.gg tunnel…".to_string()),
                last_error: None,
            },
        );

        let bin_path = ensure_playit_binary(&app, &server_id, self).await?;

        let mut cmd = TokioCommand::new(&bin_path);
        cmd.arg("--stdout")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .stdin(Stdio::null());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not start Playit.gg agent: {}", e))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let status = ServerTunnelStatus {
            server_id: server_id.clone(),
            mode: "playit".to_string(),
            running: true,
            public_address: None,
            claim_url: None,
            upnp_mapped: false,
            last_message: Some("Connecting to Playit.gg edge servers…".to_string()),
            last_error: None,
        };
        self.set_and_emit(&app, status.clone());

        let manager_clone = self.clone();
        let app_clone = app.clone();
        let sid_clone = server_id.clone();

        let task = tokio::spawn(async move {
            let claim_re = Regex::new(r"https://playit\.gg/claim/[A-Za-z0-9_-]+").ok();
            let addr_re = Regex::new(
                r"([a-z0-9-]+\.(?:gl\.)?(?:joinmc\.link|tun\.ply\.gg|at\.ply\.gg|ply\.gg)(?::\d{2,5})?)",
            )
            .ok();

            let handle_line = |line: &str| {
                let clean = strip_ansi(line);
                let trimmed = clean.trim();
                if trimmed.is_empty() {
                    return;
                }
                let mut current = manager_clone.get_status(&sid_clone).unwrap_or(
                    ServerTunnelStatus {
                        server_id: sid_clone.clone(),
                        mode: "playit".to_string(),
                        running: true,
                        public_address: None,
                        claim_url: None,
                        upnp_mapped: false,
                        last_message: None,
                        last_error: None,
                    },
                );

                let mut changed = false;
                if let Some(re) = &claim_re {
                    if let Some(m) = re.find(trimmed) {
                        let url = m.as_str().to_string();
                        if current.claim_url.as_deref() != Some(url.as_str()) {
                            current.claim_url = Some(url);
                            current.last_message = Some(
                                "Open the activation link to claim your free Playit.gg Minecraft domain!"
                                    .to_string(),
                            );
                            changed = true;
                        }
                    }
                }
                if let Some(re) = &addr_re {
                    if let Some(cap) = re.captures(trimmed) {
                        if let Some(m) = cap.get(1) {
                            let addr = m.as_str().to_string();
                            if current.public_address.as_deref() != Some(addr.as_str()) {
                                current.public_address = Some(addr.clone());
                                current.last_message =
                                    Some(format!("Tunnel live! Connect via {}", addr));
                                changed = true;
                            }
                        }
                    }
                }
                if !changed
                    && (trimmed.to_lowercase().contains("tunnel running")
                        || trimmed.to_lowercase().contains("connected"))
                {
                    current.last_message = Some(trimmed.chars().take(120).collect());
                    changed = true;
                }

                if changed {
                    manager_clone.set_and_emit(&app_clone, current);
                }
            };

            if let Some(out) = stdout {
                let mut reader = BufReader::new(out).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    handle_line(&line);
                }
            }
            if let Some(err_stream) = stderr {
                let mut reader = BufReader::new(err_stream).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    handle_line(&line);
                }
            }
        });

        self.active.lock().await.insert(
            server_id,
            ActiveTunnel {
                child: Some(child),
                task: Some(task),
            },
        );

        Ok(status)
    }
}

fn strip_ansi(input: &str) -> String {
    let re = Regex::new(r"\x1B\[[0-9;?]*[A-Za-z]").unwrap();
    re.replace_all(input, "").to_string()
}

pub fn sanitize_duckdns_subdomain(raw: &str) -> Result<String, String> {
    let lower = raw.trim().to_lowercase();
    let stripped = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))
        .unwrap_or(&lower)
        .trim_end_matches('/')
        .strip_suffix(".duckdns.org")
        .unwrap_or(&lower)
        .trim()
        .to_string();

    if stripped.is_empty()
        || stripped.len() > 63
        || !stripped
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err(
            "Invalid DuckDNS subdomain. Use only letters, numbers, and hyphens (e.g. my-mc-server)."
                .to_string(),
        );
    }
    Ok(stripped)
}

pub async fn verify_or_update_duckdns(
    subdomain: &str,
    current_ip: Option<&str>,
    token: Option<&str>,
) -> Result<DuckDnsUpdateResult, String> {
    let clean_sub = sanitize_duckdns_subdomain(subdomain)?;
    let full_domain = format!("{}.duckdns.org", clean_sub);
    let clean_ip = current_ip
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let clean_token = token.map(str::trim).filter(|s| !s.is_empty());

    // If token is supplied, push update to DuckDNS API; otherwise verify DNS record directly
    if let Some(tok) = clean_token {
        let client = crate::modrinth_client()?;
        let mut query = vec![
            ("domains", clean_sub.as_str()),
            ("token", tok),
            ("verbose", "true"),
        ];
        if let Some(ip) = clean_ip {
            query.push(("ip", ip));
        }
        let resp = client
            .get("https://www.duckdns.org/update")
            .query(&query)
            .send()
            .await
            .map_err(|e| format!("Could not reach DuckDNS: {}", e))?;

        let text = resp
            .text()
            .await
            .map_err(|e| format!("Could not read DuckDNS response: {}", e))?;
        let lines: Vec<&str> = text.lines().map(str::trim).collect();
        if lines.first().copied() != Some("OK") {
            return Err(
                "DuckDNS rejected the update (KO). Double-check your domain name and token."
                    .to_string(),
            );
        }

        let public_ip = lines
            .get(1)
            .copied()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| clean_ip.map(|s| s.to_string()));
        let status = lines
            .last()
            .copied()
            .filter(|s| *s == "UPDATED" || *s == "NOCHANGE")
            .unwrap_or("OK")
            .to_string();

        return Ok(DuckDnsUpdateResult {
            ok: true,
            full_domain,
            public_ip,
            status,
            upnp_message: None,
        });
    }

    // Token-free mode: resolve DNS for <domain>.duckdns.org and compare with current_ip
    let lookup = tokio::net::lookup_host((full_domain.as_str(), 25565))
        .await
        .map_err(|e| format!("Could not resolve {} via DNS: {}", full_domain, e))?;
    let resolved_ip = lookup
        .filter(|addr| addr.is_ipv4())
        .map(|addr| addr.ip().to_string())
        .next()
        .or_else(|| clean_ip.map(|s| s.to_string()));

    let status = match (clean_ip, resolved_ip.as_deref()) {
        (Some(expected), Some(actual)) if expected == actual => "DNS MATCH".to_string(),
        (Some(expected), Some(actual)) => {
            format!("DNS points to {} (expected {})", actual, expected)
        }
        (_, Some(_)) => "DNS OK".to_string(),
        _ => "READY".to_string(),
    };

    Ok(DuckDnsUpdateResult {
        ok: true,
        full_domain,
        public_ip: resolved_ip,
        status,
        upnp_message: None,
    })
}

async fn ensure_playit_binary(
    app: &AppHandle,
    server_id: &str,
    manager: &TunnelManager,
) -> Result<PathBuf, String> {
    let base = dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ShulkerSync")
        .join("tunnels");
    std::fs::create_dir_all(&base)
        .map_err(|e| format!("Could not create tunnels directory: {}", e))?;

    #[cfg(target_os = "windows")]
    let bin_name = "playit-cli.exe";
    #[cfg(not(target_os = "windows"))]
    let bin_name = "playit-cli";

    let target_path = base.join(bin_name);
    if target_path.is_file() && target_path.metadata().map(|m| m.len() > 100_000).unwrap_or(false) {
        return Ok(target_path);
    }

    manager.set_and_emit(
        app,
        ServerTunnelStatus {
            server_id: server_id.to_string(),
            mode: "playit".to_string(),
            running: true,
            public_address: None,
            claim_url: None,
            upnp_mapped: false,
            last_message: Some("Downloading official Playit.gg tunnel agent…".to_string()),
            last_error: None,
        },
    );

    let client = crate::modrinth_client()?;
    let release: serde_json::Value = client
        .get("https://api.github.com/repos/playit-cloud/playit-agent/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not query Playit.gg release info: {}", e))?
        .error_for_status()
        .map_err(|e| format!("GitHub release lookup for Playit.gg failed: {}", e))?
        .json()
        .await
        .map_err(|e| format!("Invalid Playit.gg release response: {}", e))?;

    let assets = release
        .get("assets")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Playit.gg release contained no downloadable assets.".to_string())?;

    #[cfg(target_os = "windows")]
    let asset_url = assets
        .iter()
        .find(|a| {
            let name = a.get("name").and_then(|n| n.as_str()).unwrap_or("");
            name == "playit-windows-x86_64-signed.exe" || name == "playit-windows-x86_64.exe"
        })
        .or_else(|| {
            assets.iter().find(|a| {
                let name = a.get("name").and_then(|n| n.as_str()).unwrap_or("");
                name.starts_with("playit-windows-")
                    && !name.contains("gui")
                    && !name.contains("tray")
                    && name.ends_with(".exe")
            })
        })
        .and_then(|a| a.get("browser_download_url").and_then(|u| u.as_str()))
        .ok_or_else(|| "Could not find playit-windows-x86_64-signed.exe in latest release.".to_string())?;

    #[cfg(not(target_os = "windows"))]
    let asset_url = assets
        .iter()
        .find(|a| {
            let name = a.get("name").and_then(|n| n.as_str()).unwrap_or("");
            name.contains("linux") && name.contains("amd64")
        })
        .and_then(|a| a.get("browser_download_url").and_then(|u| u.as_str()))
        .ok_or_else(|| "Could not find compatible Playit.gg binary in latest release.".to_string())?;

    let bytes = client
        .get(asset_url)
        .send()
        .await
        .map_err(|e| format!("Could not download Playit.gg agent: {}", e))?
        .error_for_status()
        .map_err(|e| format!("Playit.gg agent download failed: {}", e))?
        .bytes()
        .await
        .map_err(|e| format!("Could not read Playit.gg binary: {}", e))?;

    std::fs::write(&target_path, &bytes)
        .map_err(|e| format!("Could not save Playit.gg agent: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&target_path, std::fs::Permissions::from_mode(0o755));
    }

    Ok(target_path)
}

fn detect_local_lan_ip() -> Result<String, String> {
    let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    sock.connect("8.8.8.8:80").map_err(|e| e.to_string())?;
    Ok(sock.local_addr().map_err(|e| e.to_string())?.ip().to_string())
}

pub fn try_upnp_port_forward(port: u16) -> Result<String, String> {
    let local_ip = detect_local_lan_ip()?;
    let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| format!("UDP bind failed: {}", e))?;
    sock.set_read_timeout(Some(Duration::from_millis(1600)))
        .ok();

    let search = concat!(
        "M-SEARCH * HTTP/1.1\r\n",
        "HOST: 239.255.255.250:1900\r\n",
        "MAN: \"ssdp:discover\"\r\n",
        "MX: 1\r\n",
        "ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n"
    );
    let target: SocketAddr = "239.255.255.250:1900".parse().unwrap();
    sock.send_to(search.as_bytes(), target)
        .map_err(|e| format!("SSDP discovery failed: {}", e))?;

    let mut buf = [0u8; 4096];
    let (n, _) = sock
        .recv_from(&mut buf)
        .map_err(|_| "Router did not respond to UPnP discovery (UPnP may be disabled).".to_string())?;
    let response = String::from_utf8_lossy(&buf[..n]);

    let location = response
        .lines()
        .find_map(|line| {
            let lower = line.to_ascii_lowercase();
            if lower.starts_with("location:") {
                Some(line[9..].trim().to_string())
            } else {
                None
            }
        })
        .ok_or_else(|| "Router UPnP response missing LOCATION header.".to_string())?;

    let rt = tokio::runtime::Handle::try_current()
        .map_err(|_| "Async runtime unavailable for UPnP".to_string())?;

    rt.block_on(async move {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(4))
            .build()
            .map_err(|e| e.to_string())?;

        let xml = client
            .get(&location)
            .send()
            .await
            .map_err(|e| format!("Could not read router UPnP descriptor: {}", e))?
            .text()
            .await
            .map_err(|e| e.to_string())?;

        let service_type = if xml.contains("WANIPConnection:2") {
            "urn:schemas-upnp-org:service:WANIPConnection:2"
        } else if xml.contains("WANIPConnection:1") {
            "urn:schemas-upnp-org:service:WANIPConnection:1"
        } else if xml.contains("WANPPPConnection:1") {
            "urn:schemas-upnp-org:service:WANPPPConnection:1"
        } else {
            return Err("Router does not expose UPnP WANIPConnection service.".to_string());
        };

        let svc_idx = xml
            .find(service_type)
            .ok_or_else(|| "UPnP service block not found.".to_string())?;
        let slice = &xml[svc_idx..];
        let ctrl_start = slice
            .find("<controlURL>")
            .ok_or_else(|| "UPnP controlURL not found.".to_string())?
            + "<controlURL>".len();
        let ctrl_end = slice[ctrl_start..]
            .find("</controlURL>")
            .ok_or_else(|| "Malformed UPnP controlURL.".to_string())?;
        let control_rel = slice[ctrl_start..ctrl_start + ctrl_end].trim();

        let base_url = reqwest::Url::parse(&location).map_err(|e| e.to_string())?;
        let control_url = base_url.join(control_rel).map_err(|e| e.to_string())?;

        let soap_body = format!(
            r#"<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:AddPortMapping xmlns:u="{service_type}">
      <NewRemoteHost></NewRemoteHost>
      <NewExternalPort>{port}</NewExternalPort>
      <NewProtocol>TCP</NewProtocol>
      <NewInternalPort>{port}</NewInternalPort>
      <NewInternalClient>{local_ip}</NewInternalClient>
      <NewEnabled>1</NewEnabled>
      <NewPortMappingDescription>ShulkerSync MC :{port}</NewPortMappingDescription>
      <NewLeaseDuration>0</NewLeaseDuration>
    </u:AddPortMapping>
  </s:Body>
</s:Envelope>"#
        );

        let resp = client
            .post(control_url)
            .header("Content-Type", "text/xml; charset=\"utf-8\"")
            .header("SOAPAction", format!("\"{}#AddPortMapping\"", service_type))
            .body(soap_body)
            .send()
            .await
            .map_err(|e| format!("UPnP AddPortMapping failed: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!(
                "Router rejected UPnP port mapping (HTTP {}).",
                resp.status().as_u16()
            ));
        }

        Ok(format!("UPnP opened port {} → {}", port, local_ip))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_duckdns_subdomains() {
        assert_eq!(sanitize_duckdns_subdomain("MyServer").unwrap(), "myserver");
        assert_eq!(
            sanitize_duckdns_subdomain("https://mc-friends.duckdns.org/").unwrap(),
            "mc-friends"
        );
        assert!(sanitize_duckdns_subdomain("bad domain!").is_err());
    }
}
