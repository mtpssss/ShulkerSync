use std::io::{Read, Write};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const DEFAULT_DISCORD_CLIENT_ID: &str = "1583425313851973634";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordRpcActivity {
    pub server_id: String,
    pub server_name: String,
    pub mc_version: String,
    pub players_online: u32,
    pub max_players: u32,
    pub world_time: String,
    pub started_at_unix: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordRpcStatus {
    pub enabled: bool,
    pub connected: bool,
    pub client_id: String,
    pub discord_username: Option<String>,
    pub active_server: Option<String>,
    pub details: Option<String>,
    pub state: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
struct IdlePresence {
    details: String,
    state: String,
    started_at_unix: i64,
}

enum WorkerSignal {
    Sync,
    Reconnect,
    Shutdown,
}

#[derive(Clone)]
pub struct DiscordRpcManager {
    inner: Arc<Mutex<DiscordRpcInner>>,
    tx: Sender<WorkerSignal>,
}

struct DiscordRpcInner {
    enabled: bool,
    client_id: String,
    connected: bool,
    discord_username: Option<String>,
    current: Option<DiscordRpcActivity>,
    idle: IdlePresence,
    last_error: Option<String>,
}

#[cfg(target_os = "windows")]
type IpcStream = std::fs::File;

#[cfg(unix)]
type IpcStream = std::os::unix::net::UnixStream;

impl Default for DiscordRpcManager {
    fn default() -> Self {
        let inner = Arc::new(Mutex::new(DiscordRpcInner {
            enabled: true,
            client_id: DEFAULT_DISCORD_CLIENT_ID.to_string(),
            connected: false,
            discord_username: None,
            current: None,
            idle: IdlePresence {
                details: "In ShulkerSync".to_string(),
                state: "Minecraft Server Manager".to_string(),
                started_at_unix: now_unix(),
            },
            last_error: None,
        }));

        let (tx, rx) = mpsc::channel::<WorkerSignal>();
        let worker_inner = inner.clone();

        std::thread::Builder::new()
            .name("shulkersync-discord-rpc".to_string())
            .spawn(move || run_ipc_worker(worker_inner, rx))
            .ok();

        Self { inner, tx }
    }
}

impl DiscordRpcManager {
    pub fn get_status(&self) -> DiscordRpcStatus {
        let guard = self.inner.lock().unwrap();
        let (active_server, details, state) = match &guard.current {
            Some(act) => (
                Some(act.server_name.clone()),
                Some(format!("Hosting {} · MC {}", act.server_name, act.mc_version)),
                Some(format!(
                    "Players: {}/{} · {}",
                    act.players_online, act.max_players, act.world_time
                )),
            ),
            None => (
                None,
                Some(guard.idle.details.clone()),
                Some(guard.idle.state.clone()),
            ),
        };
        DiscordRpcStatus {
            enabled: guard.enabled,
            connected: guard.connected,
            client_id: guard.client_id.clone(),
            discord_username: guard.discord_username.clone(),
            active_server,
            details,
            state,
            last_error: guard.last_error.clone(),
        }
    }

    pub fn set_enabled(&self, enabled: bool) -> DiscordRpcStatus {
        {
            let mut guard = self.inner.lock().unwrap();
            guard.enabled = enabled;
            if !enabled {
                guard.connected = false;
                guard.discord_username = None;
                guard.last_error = None;
            }
        }
        let _ = self.tx.send(WorkerSignal::Sync);
        self.get_status()
    }

    pub fn set_client_id(&self, client_id: String) -> DiscordRpcStatus {
        let trimmed = client_id.trim();
        let next_id = if trimmed.is_empty() {
            DEFAULT_DISCORD_CLIENT_ID.to_string()
        } else {
            trimmed.to_string()
        };
        {
            let mut guard = self.inner.lock().unwrap();
            guard.client_id = next_id;
            guard.last_error = None;
        }
        let _ = self.tx.send(WorkerSignal::Reconnect);
        self.get_status()
    }

    pub fn reconnect(&self) -> DiscordRpcStatus {
        {
            let mut guard = self.inner.lock().unwrap();
            guard.last_error = None;
        }
        let _ = self.tx.send(WorkerSignal::Reconnect);
        self.get_status()
    }

    pub fn set_idle_presence(&self, details: String, state: Option<String>) {
        let trimmed_details = details.trim();
        if trimmed_details.is_empty() {
            return;
        }
        let changed = {
            let mut guard = self.inner.lock().unwrap();
            let next_state = state
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Minecraft Server Manager".to_string());
            let is_diff =
                guard.idle.details != trimmed_details || guard.idle.state != next_state;
            if is_diff {
                guard.idle.details = trimmed_details.to_string();
                guard.idle.state = next_state;
            }
            is_diff && guard.current.is_none()
        };
        if changed {
            let _ = self.tx.send(WorkerSignal::Sync);
        }
    }

    pub fn update_activity(&self, activity: DiscordRpcActivity) {
        {
            let mut guard = self.inner.lock().unwrap();
            guard.current = Some(activity);
        }
        let _ = self.tx.send(WorkerSignal::Sync);
    }

    pub fn update_live_stats(
        &self,
        server_id: &str,
        players_online: Option<u32>,
        world_time: Option<String>,
    ) {
        let updated = {
            let mut guard = self.inner.lock().unwrap();
            if let Some(ref mut current) = guard.current {
                if current.server_id == server_id {
                    if let Some(count) = players_online {
                        current.players_online = count;
                    }
                    if let Some(time_label) = world_time {
                        current.world_time = time_label;
                    }
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };
        if updated {
            let _ = self.tx.send(WorkerSignal::Sync);
        }
    }

    pub fn clear_for_server(&self, server_id: &str) {
        let matched = {
            let mut guard = self.inner.lock().unwrap();
            let matches = guard
                .current
                .as_ref()
                .is_some_and(|act| act.server_id == server_id);
            if matches {
                guard.current = None;
            }
            matches
        };
        if matched {
            let _ = self.tx.send(WorkerSignal::Sync);
        }
    }

    pub fn shutdown(&self) {
        let _ = self.tx.send(WorkerSignal::Shutdown);
    }
}

fn build_activity_json(inner: &DiscordRpcInner) -> serde_json::Value {
    match &inner.current {
        Some(activity) => {
            let details = format!("Hosting {} · MC {}", activity.server_name, activity.mc_version);
            let state = format!(
                "Players: {}/{} · {}",
                activity.players_online, activity.max_players, activity.world_time
            );
            serde_json::json!({
                "details": details,
                "state": state,
                "timestamps": {
                    "start": activity.started_at_unix
                },
                "assets": {
                    "large_image": "shulkersync_logo",
                    "large_text": format!("ShulkerSync · {}", activity.server_name),
                    "small_image": "minecraft_block",
                    "small_text": format!("Minecraft {}", activity.mc_version)
                }
            })
        }
        None => serde_json::json!({
            "details": inner.idle.details,
            "state": inner.idle.state,
            "timestamps": {
                "start": inner.idle.started_at_unix
            },
            "assets": {
                "large_image": "shulkersync_logo",
                "large_text": "ShulkerSync"
            }
        }),
    }
}

fn run_ipc_worker(inner: Arc<Mutex<DiscordRpcInner>>, rx: mpsc::Receiver<WorkerSignal>) {
    let mut conn: Option<(IpcStream, String)> = None;

    // Give the app a moment to hydrate persisted settings on startup, then connect
    let mut force_reconnect = false;
    loop {
        let (enabled, client_id, activity_json) = {
            let guard = inner.lock().unwrap();
            (
                guard.enabled,
                guard.client_id.clone(),
                build_activity_json(&guard),
            )
        };

        if !enabled {
            if let Some((mut stream, _)) = conn.take() {
                let _ = send_clear_on_stream(&mut stream);
            }
            let mut guard = inner.lock().unwrap();
            guard.connected = false;
            guard.discord_username = None;
            guard.last_error = None;
        } else {
            // Reconnect if client_id changed or explicit reconnect requested
            if force_reconnect
                || conn
                    .as_ref()
                    .is_some_and(|(_, cid)| cid != &client_id)
            {
                if let Some((mut stream, _)) = conn.take() {
                    let _ = send_clear_on_stream(&mut stream);
                }
                force_reconnect = false;
            }

            if conn.is_none() {
                match connect_and_handshake(&client_id) {
                    Ok((stream, username)) => {
                        conn = Some((stream, client_id.clone()));
                        let mut guard = inner.lock().unwrap();
                        guard.connected = true;
                        guard.discord_username = username;
                        guard.last_error = None;
                    }
                    Err(err) => {
                        let mut guard = inner.lock().unwrap();
                        guard.connected = false;
                        guard.discord_username = None;
                        guard.last_error = Some(err);
                    }
                }
            }

            if let Some((ref mut stream, _)) = conn {
                match send_activity_on_stream(stream, &activity_json) {
                    Ok(()) => {
                        let mut guard = inner.lock().unwrap();
                        guard.connected = true;
                        guard.last_error = None;
                    }
                    Err(err) => {
                        // Drop broken pipe so next cycle reconnects cleanly
                        conn = None;
                        let mut guard = inner.lock().unwrap();
                        guard.connected = false;
                        guard.discord_username = None;
                        guard.last_error = Some(err);
                    }
                }
            }
        }

        // Wait for next signal or retry connection every 10 seconds if disconnected
        let wait_time = if enabled && conn.is_none() {
            Duration::from_secs(10)
        } else {
            Duration::from_secs(30)
        };

        match rx.recv_timeout(wait_time) {
            Ok(WorkerSignal::Sync) => {
                // Drain coalesced signals
                while let Ok(sig) = rx.try_recv() {
                    match sig {
                        WorkerSignal::Reconnect => force_reconnect = true,
                        WorkerSignal::Shutdown => {
                            if let Some((mut stream, _)) = conn.take() {
                                let _ = send_clear_on_stream(&mut stream);
                            }
                            return;
                        }
                        WorkerSignal::Sync => {}
                    }
                }
            }
            Ok(WorkerSignal::Reconnect) => {
                force_reconnect = true;
            }
            Ok(WorkerSignal::Shutdown) | Err(RecvTimeoutError::Disconnected) => {
                if let Some((mut stream, _)) = conn.take() {
                    let _ = send_clear_on_stream(&mut stream);
                }
                return;
            }
            Err(RecvTimeoutError::Timeout) => {
                // Periodic health / auto-reconnect tick
            }
        }
    }
}

fn connect_and_handshake(client_id: &str) -> Result<(IpcStream, Option<String>), String> {
    let mut stream = open_discord_ipc()?;
    let handshake = serde_json::json!({
        "v": 1,
        "client_id": client_id,
    });
    write_ipc_frame(&mut stream, 0, &handshake)?;
    let (opcode, resp) = read_ipc_frame(&mut stream)?;

    if opcode == 2 {
        let msg = resp
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Discord rejected the RPC handshake (check Client ID).");
        return Err(msg.to_string());
    }
    if resp.get("evt").and_then(|v| v.as_str()) == Some("ERROR") {
        let msg = resp
            .get("data")
            .and_then(|d| d.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("Discord IPC returned an error.");
        return Err(msg.to_string());
    }

    let username = resp
        .get("data")
        .and_then(|d| d.get("user"))
        .and_then(|u| u.get("username"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    Ok((stream, username))
}

fn send_activity_on_stream(
    stream: &mut IpcStream,
    activity: &serde_json::Value,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": std::process::id(),
            "activity": activity,
        },
        "nonce": Uuid::new_v4().to_string(),
    });
    write_ipc_frame(stream, 1, &payload)?;
    let (opcode, resp) = read_ipc_frame(stream)?;
    if opcode == 2 || resp.get("evt").and_then(|v| v.as_str()) == Some("ERROR") {
        let msg = resp
            .get("data")
            .and_then(|d| d.get("message"))
            .or_else(|| resp.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("Discord rejected SET_ACTIVITY.");
        return Err(msg.to_string());
    }
    Ok(())
}

fn send_clear_on_stream(stream: &mut IpcStream) -> Result<(), String> {
    let payload = serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": std::process::id(),
            "activity": serde_json::Value::Null
        },
        "nonce": Uuid::new_v4().to_string(),
    });
    write_ipc_frame(stream, 1, &payload)?;
    let _ = read_ipc_frame(stream);
    Ok(())
}

pub fn format_minecraft_time(ticks: u64) -> String {
    let day = (ticks / 24000) + 1;
    let day_ticks = ticks % 24000;
    let total_minutes = ((day_ticks + 6000) % 24000) * 60 / 1000;
    let hours = (total_minutes / 60) % 24;
    let minutes = total_minutes % 60;
    let phase = if day_ticks < 12000 {
        "Day"
    } else if day_ticks < 13000 {
        "Sunset"
    } else if day_ticks < 23000 {
        "Night"
    } else {
        "Sunrise"
    };
    format!("Day {} · {:02}:{:02} ({})", day, hours, minutes, phase)
}

pub fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn write_ipc_frame<W: Write>(
    stream: &mut W,
    opcode: u32,
    payload: &serde_json::Value,
) -> Result<(), String> {
    let json = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
    let mut header = [0u8; 8];
    header[0..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..8].copy_from_slice(&(json.len() as u32).to_le_bytes());
    stream
        .write_all(&header)
        .map_err(|e| format!("IPC write header failed: {}", e))?;
    stream
        .write_all(&json)
        .map_err(|e| format!("IPC write payload failed: {}", e))?;
    stream
        .flush()
        .map_err(|e| format!("IPC flush failed: {}", e))?;
    Ok(())
}

fn read_ipc_frame<R: Read>(stream: &mut R) -> Result<(u32, serde_json::Value), String> {
    let mut header = [0u8; 8];
    stream
        .read_exact(&mut header)
        .map_err(|e| format!("IPC read header failed: {}", e))?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if length > 1024 * 1024 {
        return Err("Discord IPC frame too large".to_string());
    }
    let mut buf = vec![0u8; length];
    stream
        .read_exact(&mut buf)
        .map_err(|e| format!("IPC read payload failed: {}", e))?;
    let value = serde_json::from_slice(&buf)
        .map_err(|e| format!("Invalid Discord IPC JSON: {}", e))?;
    Ok((opcode, value))
}

#[cfg(target_os = "windows")]
fn open_discord_ipc() -> Result<std::fs::File, String> {
    use std::fs::OpenOptions;
    for index in 0..10 {
        let pipe = format!(r"\\.\pipe\discord-ipc-{}", index);
        if let Ok(file) = OpenOptions::new().read(true).write(true).open(&pipe) {
            return Ok(file);
        }
    }
    Err("Discord desktop client is not running (no IPC pipe found).".to_string())
}

#[cfg(unix)]
fn open_discord_ipc() -> Result<std::os::unix::net::UnixStream, String> {
    use std::os::unix::net::UnixStream;
    let mut dirs = Vec::new();
    for key in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
        if let Ok(val) = std::env::var(key) {
            dirs.push(val);
        }
    }
    dirs.push("/tmp".to_string());
    for dir in dirs {
        for index in 0..10 {
            let candidates = [
                format!("{}/discord-ipc-{}", dir, index),
                format!("{}/app/com.discordapp.Discord/discord-ipc-{}", dir, index),
                format!("{}/snap.discord/discord-ipc-{}", dir, index),
            ];
            for path in candidates {
                if let Ok(stream) = UnixStream::connect(&path) {
                    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
                    let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(2)));
                    return Ok(stream);
                }
            }
        }
    }
    Err("Discord desktop client is not running (no IPC socket found).".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_minecraft_world_time() {
        assert_eq!(format_minecraft_time(0), "Day 1 · 06:00 (Day)");
        assert_eq!(format_minecraft_time(6000), "Day 1 · 12:00 (Day)");
        assert_eq!(format_minecraft_time(18000), "Day 1 · 00:00 (Night)");
        assert_eq!(format_minecraft_time(24000), "Day 2 · 06:00 (Day)");
    }
}
