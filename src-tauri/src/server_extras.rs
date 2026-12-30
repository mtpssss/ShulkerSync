use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

use crate::github_social::{ensure_cloud_allowed, validate_and_init_storage_repo, StorageRepoInitResult};
use crate::{
    escape_property_value, fetch_github_user, find_modpack_by_id, github_api_client, github_error,
    is_modrinth_loader, modpack_base_dir, modrinth_client, persist_servers, sanitize_modpack_name,
    validate_minecraft_version, validate_server_icon, write_server_properties, AppState,
    JavaInstallation, JavaManager, ModpackFolderRecord, ModrinthDownloadFile,
    ModrinthProjectVersion, ServerConfig, ServerManager, ServerState,
};

// ==================== Process Window Suppression ====================

pub fn apply_no_window_std(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

pub fn apply_no_window_tokio(cmd: &mut tokio::process::Command) -> &mut tokio::process::Command {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }
    cmd
}

// ==================== EULA & Smart Java Resolution ====================

pub fn is_eula_accepted(server_dir: &Path) -> bool {
    let eula_path = server_dir.join("eula.txt");
    let Ok(contents) = std::fs::read_to_string(eula_path) else {
        return false;
    };
    contents.lines().any(|line| {
        let trimmed = line.trim();
        !trimmed.starts_with('#')
            && trimmed
                .split_once('=')
                .is_some_and(|(k, v)| k.trim().eq_ignore_ascii_case("eula") && v.trim().eq_ignore_ascii_case("true"))
    })
}

pub fn ensure_eula_accepted(server_dir: &Path) -> Result<(), String> {
    if !server_dir.exists() {
        std::fs::create_dir_all(server_dir)
            .map_err(|e| format!("Could not create server directory: {}", e))?;
    }
    if is_eula_accepted(server_dir) {
        return Ok(());
    }
    let content = format!(
        "# Accepted via ShulkerSync ({})\n# https://aka.ms/MinecraftEULA\neula=true\n",
        Local::now().to_rfc2822()
    );
    std::fs::write(server_dir.join("eula.txt"), content)
        .map_err(|e| format!("Could not write eula.txt: {}", e))
}

pub fn parse_java_major(version: &str) -> Option<u32> {
    let trimmed = version.trim();
    if let Some(rest) = trimmed.strip_prefix("1.") {
        rest.split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|v| v.parse::<u32>().ok())
    } else {
        trimmed
            .split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|v| v.parse::<u32>().ok())
    }
}

pub fn strip_windows_verbatim_prefix(path: &str) -> String {
    let trimmed = path.trim();
    if let Some(rest) = trimmed.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = trimmed.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn write_server_pid_file(server_dir: &Path, pid: u32) {
    if pid > 0 {
        let _ = std::fs::write(server_dir.join(".shulkersync.pid"), pid.to_string());
    }
}

pub fn remove_server_pid_file(server_dir: &Path) {
    let _ = std::fs::remove_file(server_dir.join(".shulkersync.pid"));
}

/// If a previous ShulkerSync session terminated abruptly and left an orphaned java process
/// holding world/session.lock for this server directory, terminate it cleanly before starting.
pub fn cleanup_orphaned_server_pid(server_dir: &Path) -> Option<u32> {
    let pid_path = server_dir.join(".shulkersync.pid");
    let raw = std::fs::read_to_string(&pid_path).ok()?;
    let pid: u32 = raw.trim().parse().ok()?;
    let _ = std::fs::remove_file(&pid_path);

    #[cfg(target_os = "windows")]
    {
        // Only terminate if the PID is still an active java.exe process
        let mut check = std::process::Command::new("tasklist");
        check.args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"]);
        apply_no_window_std(&mut check);
        if let Ok(out) = check.output() {
            let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
            if text.contains("java.exe") {
                let mut kill = std::process::Command::new("taskkill");
                kill.args(["/F", "/PID", &pid.to_string()]);
                apply_no_window_std(&mut kill);
                let _ = kill.output();
                std::thread::sleep(std::time::Duration::from_millis(250));
                return Some(pid);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut kill = std::process::Command::new("kill");
        kill.args(["-TERM", &pid.to_string()]);
        if kill.status().map(|s| s.success()).unwrap_or(false) {
            std::thread::sleep(std::time::Duration::from_millis(250));
            return Some(pid);
        }
    }
    None
}

pub fn has_fatal_startup_log(recent_lines: &[String]) -> bool {
    let lower = recent_lines.join("\n").to_lowercase();
    lower.contains("failed to start the minecraft server")
        || lower.contains("directorylock")
        || lower.contains("locked a portion of the file")
        || lower.contains("failed to bind to port")
        || lower.contains("address already in use")
        || lower.contains("you need to agree to the eula")
        || lower.contains("unsupportedclassversionerror")
        || lower.contains("class file version")
        || lower.contains("unable to access jarfile")
        || lower.contains("invalid maximum heap size")
        || lower.contains("invalid initial heap size")
        || lower.contains("could not reserve enough space")
        || lower.contains("unrecognized vm option")
        || lower.contains("modloadingexception")
        || lower.contains("mixinapplyerror")
        || lower.contains("incompatible mods found")
}

pub fn required_java_major_for_mc(mc_version: &str) -> u32 {
    let nums: Vec<u32> = mc_version
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<u32>().ok())
        .collect();
    match nums.as_slice() {
        [major, ..] if *major >= 26 => 25,
        [1, minor, patch, ..] if *minor > 20 || (*minor == 20 && *patch >= 5) => 21,
        [1, minor] if *minor > 20 => 21,
        [1, minor, ..] if *minor >= 18 => 17,
        [1, 17, ..] => 17,
        _ => 8,
    }
}

/// Normalizes memory flags such as "1.5G" or " 2048m " into valid integer JVM -Xms/-Xmx values.
pub fn normalize_jvm_memory_arg(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim().to_uppercase();
    if trimmed.is_empty() {
        return fallback.to_string();
    }
    if let Some(gb_str) = trimmed.strip_suffix('G') {
        if let Ok(gb) = gb_str.trim().parse::<f64>() {
            if gb.is_finite() && gb > 0.0 {
                let mb = (gb * 1024.0).round() as u64;
                if mb >= 1024 && mb % 1024 == 0 {
                    return format!("{}G", mb / 1024);
                }
                return format!("{}M", mb.max(256));
            }
        }
    } else if let Some(mb_str) = trimmed.strip_suffix('M') {
        if let Ok(mb) = mb_str.trim().parse::<f64>() {
            if mb.is_finite() && mb > 0.0 {
                return format!("{}M", (mb.round() as u64).max(256));
            }
        }
    } else if let Ok(mb) = trimmed.parse::<u64>() {
        if mb > 0 {
            return format!("{}M", mb.max(256));
        }
    }
    fallback.to_string()
}

pub fn parse_memory_mb(raw: &str) -> Option<u64> {
    let trimmed = raw.trim().to_uppercase();
    if let Some(gb_str) = trimmed.strip_suffix('G') {
        gb_str.trim().parse::<f64>().ok().map(|v| (v * 1024.0).round() as u64)
    } else if let Some(mb_str) = trimmed.strip_suffix('M') {
        mb_str.trim().parse::<f64>().ok().map(|v| v.round() as u64)
    } else {
        trimmed.parse::<u64>().ok()
    }
}

pub fn select_best_java(
    installations: &[JavaInstallation],
    mc_version: &str,
    configured_path: Option<&str>,
    configured_version: &str,
    auto_detect: bool,
) -> (String, String) {
    let required_major = required_java_major_for_mc(mc_version);
    let cleaned_explicit = configured_path
        .map(strip_windows_verbatim_prefix)
        .filter(|p| !p.is_empty() && p != "java" && p != "java.exe");
    let explicit_path = cleaned_explicit.as_deref();

    // 1. If user explicitly disabled auto_detect, strictly honor their chosen binary or version
    if !auto_detect {
        if let Some(path) = explicit_path {
            if Path::new(path).is_file() {
                return (
                    path.to_string(),
                    format!("Using configured Java path ({})", path),
                );
            }
        }
        if let Some(target_major) = parse_java_major(configured_version) {
            if let Some(inst) = installations
                .iter()
                .find(|i| parse_java_major(&i.version) == Some(target_major))
            {
                return (
                    inst.path.clone(),
                    format!(
                        "Using selected Java {} ({}) for Minecraft {}",
                        inst.version, inst.vendor, mc_version
                    ),
                );
            }
        }
    }

    // 2. When auto_detect is ON: if explicit path exists AND matches the EXACT required major, prefer it
    if let Some(path) = explicit_path {
        if Path::new(path).is_file() {
            if let Some(inst) = installations.iter().find(|i| i.path.eq_ignore_ascii_case(path)) {
                if parse_java_major(&inst.version) == Some(required_major) {
                    return (
                        inst.path.clone(),
                        format!(
                            "Using Java {} ({}) for Minecraft {}",
                            inst.version, inst.vendor, mc_version
                        ),
                    );
                }
            }
        }
    }

    // 3. Always prefer an EXACT match for the Minecraft version's required Java major
    //    (prevents launching MC 1.16.5/1.20.1 on Java 21/25 when Java 8/17 is installed!)
    if let Some(inst) = installations
        .iter()
        .find(|i| parse_java_major(&i.version) == Some(required_major))
    {
        return (
            inst.path.clone(),
            format!(
                "Auto-selected Java {} ({}) for Minecraft {}",
                inst.version, inst.vendor, mc_version
            ),
        );
    }

    // 4. Closest compatible installed Java >= required_major
    let mut compatible: Vec<(&JavaInstallation, u32)> = installations
        .iter()
        .filter_map(|i| parse_java_major(&i.version).map(|m| (i, m)))
        .filter(|(_, m)| *m >= required_major)
        .collect();
    compatible.sort_by_key(|(_, m)| *m);
    if let Some((inst, _)) = compatible.first() {
        return (
            inst.path.clone(),
            format!(
                "Auto-selected compatible Java {} ({}) for Minecraft {} (recommended: Java {})",
                inst.version, inst.vendor, mc_version, required_major
            ),
        );
    }

    // 5. Fallback to any detected Java installation (better than failing on missing PATH)
    if let Some(inst) = installations.first() {
        return (
            inst.path.clone(),
            format!(
                "Warning: Minecraft {} requires Java {}, falling back to detected Java {}",
                mc_version, required_major, inst.version
            ),
        );
    }

    (
        "java".to_string(),
        format!(
            "Using system PATH 'java' (Minecraft {} requires Java {})",
            mc_version, required_major
        ),
    )
}

pub fn has_exact_java_major(installations: &[JavaInstallation], target_major: u32) -> bool {
    installations
        .iter()
        .any(|i| parse_java_major(&i.version) == Some(target_major))
}

pub async fn resolve_java_for_server(config: &ServerConfig) -> (String, String) {
    let installations = JavaManager::detect_java().await.unwrap_or_default();
    select_best_java(
        &installations,
        &config.version,
        config.java_path.as_deref(),
        &config.java_version,
        config.java_auto_detect,
    )
}

pub async fn resolve_java_for_installer(
    mc_version: &str,
    java_path: Option<&str>,
    java_version: &str,
) -> String {
    let installations = JavaManager::detect_java().await.unwrap_or_default();
    let (cmd, _) = select_best_java(&installations, mc_version, java_path, java_version, true);
    cmd
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CrashFixAction {
    pub id: String,
    pub label: String,
    pub description: String,
    pub kind: String, // "accept_eula" | "install_java" | "switch_port" | "disable_mod" | "increase_ram"
    pub value: Option<String>,
}

pub fn suggest_crash_fixes(
    recent_lines: &[String],
    config: Option<&ServerConfig>,
    next_free_port: u16,
) -> Vec<CrashFixAction> {
    let combined = recent_lines.join("\n");
    let lower = combined.to_lowercase();
    let mut fixes: Vec<CrashFixAction> = Vec::new();

    if lower.contains("you need to agree to the eula")
        || lower.contains("failed to load eula.txt")
        || lower.contains("go to eula.txt for more info")
    {
        fixes.push(CrashFixAction {
            id: "accept_eula".to_string(),
            label: "Accept EULA & Restart".to_string(),
            description: "Writes eula=true into eula.txt and relaunches the server.".to_string(),
            kind: "accept_eula".to_string(),
            value: None,
        });
    }

    if lower.contains("unsupportedclassversionerror") || lower.contains("class file version") {
        let req = config
            .map(|c| required_java_major_for_mc(&c.version))
            .unwrap_or(21);
        fixes.push(CrashFixAction {
            id: format!("install_java_{}", req),
            label: format!("Install & Bind Java {}", req),
            description: format!(
                "Downloads Eclipse Temurin Java {} and binds it as this server's runtime.",
                req
            ),
            kind: "install_java".to_string(),
            value: Some(req.to_string()),
        });
    }

    if lower.contains("failed to bind to port")
        || lower.contains("address already in use")
        || lower.contains("bindexception")
    {
        let current_port = config.map(|c| c.port).unwrap_or(25565);
        let target_port = if next_free_port == current_port {
            current_port.saturating_add(1)
        } else {
            next_free_port
        };
        fixes.push(CrashFixAction {
            id: format!("switch_port_{}", target_port),
            label: format!("Switch Port to {}", target_port),
            description: format!(
                "Changes server-port from {} to free port {} in config and server.properties.",
                current_port, target_port
            ),
            kind: "switch_port".to_string(),
            value: Some(target_port.to_string()),
        });
    }

    if lower.contains("outofmemoryerror") || lower.contains("java heap space") {
        let cur_max_mb = config
            .and_then(|c| parse_memory_mb(&c.memory_max))
            .unwrap_or(2048);
        let next_gb = (((cur_max_mb + 1024) as f64) / 1024.0).ceil().clamp(2.0, 32.0) as u64;
        let next_arg = format!("{}G", next_gb);
        fixes.push(CrashFixAction {
            id: format!("increase_ram_{}", next_arg),
            label: format!("Increase RAM to {}", next_arg),
            description: format!(
                "Raises maximum JVM heap (-Xmx) to {} to prevent OutOfMemory crashes.",
                next_arg
            ),
            kind: "increase_ram".to_string(),
            value: Some(next_arg),
        });
    }

    let is_mod_crash = lower.contains("noclassdeffounderror: net/minecraft/client")
        || lower.contains("classnotfoundexception: net.minecraft.client")
        || lower.contains("invalid dist dedicated_server")
        || lower.contains("mixinapplyerror")
        || lower.contains("modloadingexception")
        || lower.contains("incompatible mods found")
        || lower.contains("cannot load class")
        || lower.contains("environment type server");

    if is_mod_crash {
        if let Some(cfg) = config {
            let mods_dir = Path::new(&cfg.server_dir).join("mods");
            if mods_dir.is_dir() {
                let mut added_files = std::collections::HashSet::new();
                if let Ok(entries) = std::fs::read_dir(&mods_dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if !path.is_file() {
                            continue;
                        }
                        let file_name = entry.file_name().to_string_lossy().into_owned();
                        if !file_name.to_lowercase().ends_with(".jar") {
                            continue;
                        }
                        let info = inspect_jar_metadata(&path);
                        let id_mentioned = info
                            .mod_id
                            .as_deref()
                            .map(|mid| mid.len() >= 3 && lower.contains(&mid.to_lowercase()))
                            .unwrap_or(false);
                        if info.is_client_only || id_mentioned {
                            if added_files.insert(file_name.clone()) {
                                let reason = if info.is_client_only {
                                    "Detected as client-only mod inside dedicated server."
                                } else {
                                    "Mentioned directly in the server crash log."
                                };
                                fixes.push(CrashFixAction {
                                    id: format!("disable_mod_{}", file_name),
                                    label: format!("Disable {}", info.name),
                                    description: format!("{} Renames {} to .disabled.", reason, file_name),
                                    kind: "disable_mod".to_string(),
                                    value: Some(file_name),
                                });
                            }
                        }
                        if added_files.len() >= 4 {
                            break;
                        }
                    }
                }
            }
        }
    }

    fixes
}

// ==================== Crash Diagnostics ====================

pub fn analyze_server_crash(
    recent_lines: &[String],
    exit_code: Option<i32>,
    config: Option<&ServerConfig>,
) -> (String, Vec<String>) {
    let combined = recent_lines.join("\n");
    let lower = combined.to_lowercase();

    let reason = if lower.contains("you need to agree to the eula")
        || lower.contains("failed to load eula.txt")
        || lower.contains("go to eula.txt for more info")
    {
        "Minecraft EULA was not accepted in eula.txt. Click 'Accept EULA & Retry' or restart to auto-accept.".to_string()
    } else if lower.contains("unsupportedclassversionerror") || lower.contains("class file version") {
        let req = config
            .map(|c| required_java_major_for_mc(&c.version))
            .unwrap_or(21);
        format!(
            "Incompatible Java Runtime version. This server core requires Java {} or newer. Open the 'Java & RAM' tab to install or auto-select Java {}.",
            req, req
        )
    } else if lower.contains("failed to bind to port")
        || lower.contains("address already in use")
        || lower.contains("bindexception")
    {
        let port = config.map(|c| c.port).unwrap_or(25565);
        format!(
            "Port {} is already in use by another server or process. Stop the conflicting process or change 'server-port' in the server.properties tab.",
            port
        )
    } else if lower.contains("invalid maximum heap size")
        || lower.contains("could not reserve enough space")
        || lower.contains("initial heap size set to a larger value than the maximum")
        || lower.contains("unrecognized vm option")
    {
        "JVM rejected the memory or startup flags. Lower the allocated RAM or check custom JVM arguments in the 'Java & RAM' tab.".to_string()
    } else if lower.contains("unable to access jarfile")
        || lower.contains("no main manifest attribute")
        || lower.contains("could not find or load main class")
    {
        "Server JAR or launch argument file is missing or corrupted in the server folder.".to_string()
    } else if lower.contains("incompatible mods found")
        || lower.contains("modloadingexception")
        || lower.contains("mixinapplyerror")
        || lower.contains("missing or unsupported mandatory dependencies")
    {
        "Mod loader dependency or Mixin conflict detected. Check the Console log below for missing dependency mods.".to_string()
    } else if lower.contains("session.lock")
        || lower.contains("locked by another")
        || lower.contains("directorylock")
        || lower.contains("locked a portion of the file")
    {
        "World folder is locked by another running Minecraft instance (world/session.lock). Close the other server process or click Start again.".to_string()
    } else {
        match exit_code {
            Some(code) => format!(
                "Server process exited unexpectedly (exit code {}). Inspect the last console lines below.",
                code
            ),
            None => "Server process terminated unexpectedly. Inspect the console output for details.".to_string(),
        }
    };

    let tail: Vec<String> = recent_lines
        .iter()
        .rev()
        .filter(|l| !l.trim().is_empty())
        .take(12)
        .cloned()
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();

    (reason, tail)
}

// ==================== Live Player Management & Inspector ====================

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InventorySlotItem {
    pub slot: i32,
    pub id: String,
    pub display_name: String,
    pub count: u32,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct LivePlayerRuntime {
    pub username: String,
    pub online: bool,
    pub health: Option<f32>,
    pub food: Option<u32>,
    pub xp_level: Option<u32>,
    pub gamemode: Option<String>,
    pub last_seen: Option<String>,
    pub inventory: Vec<InventorySlotItem>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ServerPlayerRecord {
    pub username: String,
    pub uuid: Option<String>,
    pub online: bool,
    pub is_op: bool,
    pub is_banned: bool,
    pub ban_reason: Option<String>,
    pub health: Option<f32>,
    pub max_health: f32,
    pub food: Option<u32>,
    pub xp_level: Option<u32>,
    pub gamemode: Option<String>,
    pub last_seen: Option<String>,
    pub inventory: Vec<InventorySlotItem>,
}

#[derive(Debug, Deserialize)]
struct UserCacheEntry {
    name: String,
    uuid: Option<String>,
    #[serde(rename = "expiresOn")]
    expires_on: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct OpsEntry {
    uuid: String,
    name: String,
    level: u8,
    #[serde(rename = "bypassesPlayerLimit", default)]
    bypasses_player_limit: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct BannedPlayerEntry {
    uuid: String,
    name: String,
    created: String,
    source: String,
    expires: String,
    reason: String,
}

fn prettify_item_id(raw_id: &str) -> String {
    let stripped = raw_id.strip_prefix("minecraft:").unwrap_or(raw_id);
    stripped
        .split('_')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn parse_nbt_inventory(entity_nbt: &str) -> Vec<InventorySlotItem> {
    let Some(inv_idx) = entity_nbt.find("Inventory:") else {
        return Vec::new();
    };
    let after_key = &entity_nbt[inv_idx + "Inventory:".len()..];
    let Some(open_bracket_rel) = after_key.find('[') else {
        return Vec::new();
    };
    let slice = &after_key[open_bracket_rel..];

    // Match matching ']' accounting for nested braces/brackets
    let mut depth_bracket = 0i32;
    let mut in_quotes = false;
    let mut end_idx = None;
    let bytes = slice.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let ch = bytes[i] as char;
        if ch == '\\' && in_quotes {
            i += 2;
            continue;
        }
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if !in_quotes {
            if ch == '[' {
                depth_bracket += 1;
            } else if ch == ']' {
                depth_bracket -= 1;
                if depth_bracket == 0 {
                    end_idx = Some(i);
                    break;
                }
            }
        }
        i += 1;
    }

    let Some(end) = end_idx else {
        return Vec::new();
    };
    let list_body = &slice[1..end];

    // Split top-level `{ ... }` objects inside Inventory array
    let mut objects = Vec::new();
    let mut brace_depth = 0i32;
    let mut obj_start = None;
    in_quotes = false;
    let body_bytes = list_body.as_bytes();
    let mut j = 0;
    while j < body_bytes.len() {
        let ch = body_bytes[j] as char;
        if ch == '\\' && in_quotes {
            j += 2;
            continue;
        }
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if !in_quotes {
            if ch == '{' {
                if brace_depth == 0 {
                    obj_start = Some(j);
                }
                brace_depth += 1;
            } else if ch == '}' {
                brace_depth -= 1;
                if brace_depth == 0 {
                    if let Some(start) = obj_start.take() {
                        objects.push(&list_body[start..=j]);
                    }
                }
            }
        }
        j += 1;
    }

    let slot_re = regex::Regex::new(r"Slot:\s*(-?\d+)[bBsS]?").ok();
    let id_re = regex::Regex::new(r#"id:\s*"([^"]+)""#).ok();
    let count_re = regex::Regex::new(r"(?:count|Count):\s*(\d+)[bBsS]?").ok();

    let mut items = Vec::new();
    for obj in objects {
        let slot = slot_re
            .as_ref()
            .and_then(|re| re.captures(obj))
            .and_then(|c| c[1].parse::<i32>().ok())
            .unwrap_or(0);
        let Some(id) = id_re
            .as_ref()
            .and_then(|re| re.captures(obj))
            .map(|c| c[1].to_string())
        else {
            continue;
        };
        let count = count_re
            .as_ref()
            .and_then(|re| re.captures(obj))
            .and_then(|c| c[1].parse::<u32>().ok())
            .unwrap_or(1);
        items.push(InventorySlotItem {
            slot,
            display_name: prettify_item_id(&id),
            id,
            count,
        });
    }
    items.sort_by_key(|item| item.slot);
    items
}

pub fn process_player_stdout_line(
    app: &AppHandle,
    state: &AppState,
    server_id: &str,
    line: &str,
) -> Option<u32> {
    // Strip ANSI if any
    let clean = line.trim();
    let mut updated = false;
    let mut online_count_override: Option<u32> = None;

    // 1. Join detection: `]: Steve joined the game` or `]: Steve[/127.0.0.1:...] logged in`
    if let Some(idx) = clean.find(" joined the game") {
        let before = &clean[..idx];
        if let Some(name) = before.rsplit([':', ' ']).find(|s| !s.is_empty()) {
            let username = name.trim();
            if is_valid_mc_username(username) {
                let mut all = state.live_players.lock().unwrap();
                let server_map = all.entry(server_id.to_string()).or_default();
                let entry = server_map
                    .entry(username.to_lowercase())
                    .or_insert_with(|| LivePlayerRuntime {
                        username: username.to_string(),
                        ..Default::default()
                    });
                entry.username = username.to_string();
                entry.online = true;
                entry.last_seen = Some(Local::now().to_rfc3339());
                online_count_override = Some(server_map.values().filter(|p| p.online).count() as u32);
                updated = true;
                let _ = app.emit(
                    "server-event",
                    serde_json::json!({
                        "serverId": server_id,
                        "kind": "player_join",
                        "username": username,
                    }),
                );
            }
        }
    } else if let Some(idx) = clean.find(" left the game") {
        let before = &clean[..idx];
        if let Some(name) = before.rsplit([':', ' ']).find(|s| !s.is_empty()) {
            let username = name.trim();
            if is_valid_mc_username(username) {
                let mut all = state.live_players.lock().unwrap();
                let server_map = all.entry(server_id.to_string()).or_default();
                if let Some(entry) = server_map.get_mut(&username.to_lowercase()) {
                    entry.online = false;
                    entry.last_seen = Some(Local::now().to_rfc3339());
                }
                online_count_override = Some(server_map.values().filter(|p| p.online).count() as u32);
                updated = true;
                let _ = app.emit(
                    "server-event",
                    serde_json::json!({
                        "serverId": server_id,
                        "kind": "player_leave",
                        "username": username,
                    }),
                );
            }
        }
    }

    // 2. `/list` response: `There are 2 of a max of 20 players online: Steve, Alex`
    if let Some(idx) = clean.find("players online:") {
        let names_part = clean[idx + "players online:".len()..].trim();
        let active_names: Vec<String> = names_part
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| is_valid_mc_username(s))
            .collect();
        let mut all = state.live_players.lock().unwrap();
        let server_map = all.entry(server_id.to_string()).or_default();
        for existing in server_map.values_mut() {
            existing.online = false;
        }
        for name in &active_names {
            let entry = server_map
                .entry(name.to_lowercase())
                .or_insert_with(|| LivePlayerRuntime {
                    username: name.clone(),
                    ..Default::default()
                });
            entry.username = name.clone();
            entry.online = true;
            entry.last_seen = Some(Local::now().to_rfc3339());
        }
        online_count_override = Some(active_names.len() as u32);
        updated = true;
    }

    // 3. `/data get entity <Player>` response: `<Player> has the following entity data: { ... }`
    if let Some(idx) = clean.find(" has the following entity data: ") {
        let before = &clean[..idx];
        let payload = clean[idx + " has the following entity data: ".len()..].trim();
        if let Some(name) = before.rsplit([':', ' ']).find(|s| !s.is_empty()) {
            let username = name.trim();
            if is_valid_mc_username(username) && payload.starts_with('{') {
                let health_re = regex::Regex::new(r"Health:\s*([0-9]+(?:\.[0-9]+)?)[fFdD]?").ok();
                let food_re = regex::Regex::new(r"foodLevel:\s*(\d+)").ok();
                let xp_re = regex::Regex::new(r"XpLevel:\s*(\d+)").ok();
                let gm_re = regex::Regex::new(r"playerGameType:\s*(\d+)").ok();

                let mut all = state.live_players.lock().unwrap();
                let server_map = all.entry(server_id.to_string()).or_default();
                let entry = server_map
                    .entry(username.to_lowercase())
                    .or_insert_with(|| LivePlayerRuntime {
                        username: username.to_string(),
                        online: true,
                        ..Default::default()
                    });
                entry.username = username.to_string();
                entry.online = true;

                if let Some(hp) = health_re
                    .as_ref()
                    .and_then(|re| re.captures(payload))
                    .and_then(|c| c[1].parse::<f32>().ok())
                {
                    entry.health = Some(hp);
                }
                if let Some(food) = food_re
                    .as_ref()
                    .and_then(|re| re.captures(payload))
                    .and_then(|c| c[1].parse::<u32>().ok())
                {
                    entry.food = Some(food);
                }
                if let Some(xp) = xp_re
                    .as_ref()
                    .and_then(|re| re.captures(payload))
                    .and_then(|c| c[1].parse::<u32>().ok())
                {
                    entry.xp_level = Some(xp);
                }
                if let Some(gm_num) = gm_re
                    .as_ref()
                    .and_then(|re| re.captures(payload))
                    .and_then(|c| c[1].parse::<u32>().ok())
                {
                    entry.gamemode = Some(
                        match gm_num {
                            0 => "survival",
                            1 => "creative",
                            2 => "adventure",
                            3 => "spectator",
                            _ => "survival",
                        }
                        .to_string(),
                    );
                }
                if payload.contains("Inventory:") {
                    entry.inventory = parse_nbt_inventory(payload);
                }
                updated = true;
            }
        }
    }

    // 4. Gamemode change confirmation: `Set <Player>'s game mode to Creative Mode`
    if clean.contains("game mode to ") {
        let lower = clean.to_lowercase();
        let detected_gm = if lower.contains("creative") {
            Some("creative")
        } else if lower.contains("survival") {
            Some("survival")
        } else if lower.contains("adventure") {
            Some("adventure")
        } else if lower.contains("spectator") {
            Some("spectator")
        } else {
            None
        };
        if let Some(gm) = detected_gm {
            let mut all = state.live_players.lock().unwrap();
            if let Some(server_map) = all.get_mut(server_id) {
                for player in server_map.values_mut() {
                    if clean.contains(&player.username) {
                        player.gamemode = Some(gm.to_string());
                        updated = true;
                    }
                }
            }
        }
    }

    if updated {
        let _ = app.emit(
            "server-players-updated",
            serde_json::json!({ "serverId": server_id }),
        );
    }

    online_count_override
}

pub fn is_valid_mc_username(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 16
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn offline_uuid_for_username(username: &str) -> String {
    use sha1::{Digest, Sha1};
    let mut hasher = Sha1::new();
    hasher.update(format!("OfflinePlayer:{}", username).as_bytes());
    let digest = hasher.finalize();
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes).to_string()
}

pub fn collect_server_players(state: &AppState, server_id: &str) -> Result<Vec<ServerPlayerRecord>, String> {
    let server_dir = {
        let servers = state.servers.lock().unwrap();
        let cfg = servers
            .get(server_id)
            .ok_or_else(|| "Server not found".to_string())?;
        PathBuf::from(&cfg.server_dir)
    };

    let server_running = {
        let statuses = state.statuses.lock().unwrap();
        statuses
            .get(server_id)
            .is_some_and(|s| s.state == ServerState::Running)
    };

    let usercache: Vec<UserCacheEntry> = std::fs::read_to_string(server_dir.join("usercache.json"))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();

    let ops: Vec<OpsEntry> = std::fs::read_to_string(server_dir.join("ops.json"))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();

    let banned: Vec<BannedPlayerEntry> =
        std::fs::read_to_string(server_dir.join("banned-players.json"))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();

    let live_snapshot: HashMap<String, LivePlayerRuntime> = state
        .live_players
        .lock()
        .unwrap()
        .get(server_id)
        .cloned()
        .unwrap_or_default();

    let mut merged: HashMap<String, ServerPlayerRecord> = HashMap::new();

    for cached in usercache {
        if !is_valid_mc_username(&cached.name) {
            continue;
        }
        let key = cached.name.to_lowercase();
        merged.insert(
            key,
            ServerPlayerRecord {
                username: cached.name,
                uuid: cached.uuid,
                online: false,
                is_op: false,
                is_banned: false,
                ban_reason: None,
                health: None,
                max_health: 20.0,
                food: None,
                xp_level: None,
                gamemode: None,
                last_seen: cached.expires_on,
                inventory: Vec::new(),
            },
        );
    }

    for op in ops {
        if !is_valid_mc_username(&op.name) {
            continue;
        }
        let key = op.name.to_lowercase();
        let entry = merged.entry(key).or_insert_with(|| ServerPlayerRecord {
            username: op.name.clone(),
            uuid: Some(op.uuid.clone()),
            online: false,
            is_op: true,
            is_banned: false,
            ban_reason: None,
            health: None,
            max_health: 20.0,
            food: None,
            xp_level: None,
            gamemode: None,
            last_seen: None,
            inventory: Vec::new(),
        });
        entry.is_op = true;
        if entry.uuid.is_none() && !op.uuid.is_empty() {
            entry.uuid = Some(op.uuid);
        }
    }

    for ban in banned {
        if !is_valid_mc_username(&ban.name) {
            continue;
        }
        let key = ban.name.to_lowercase();
        let entry = merged.entry(key).or_insert_with(|| ServerPlayerRecord {
            username: ban.name.clone(),
            uuid: Some(ban.uuid.clone()),
            online: false,
            is_op: false,
            is_banned: true,
            ban_reason: Some(ban.reason.clone()),
            health: None,
            max_health: 20.0,
            food: None,
            xp_level: None,
            gamemode: None,
            last_seen: Some(ban.created.clone()),
            inventory: Vec::new(),
        });
        entry.is_banned = true;
        entry.ban_reason = Some(ban.reason);
        if entry.uuid.is_none() && !ban.uuid.is_empty() {
            entry.uuid = Some(ban.uuid);
        }
    }

    for (key, live) in live_snapshot {
        let entry = merged.entry(key).or_insert_with(|| ServerPlayerRecord {
            username: live.username.clone(),
            uuid: None,
            online: server_running && live.online,
            is_op: false,
            is_banned: false,
            ban_reason: None,
            health: live.health,
            max_health: 20.0,
            food: live.food,
            xp_level: live.xp_level,
            gamemode: live.gamemode.clone(),
            last_seen: live.last_seen.clone(),
            inventory: live.inventory.clone(),
        });
        entry.online = server_running && live.online;
        if live.health.is_some() {
            entry.health = live.health;
        }
        if live.food.is_some() {
            entry.food = live.food;
        }
        if live.xp_level.is_some() {
            entry.xp_level = live.xp_level;
        }
        if live.gamemode.is_some() {
            entry.gamemode = live.gamemode;
        }
        if live.last_seen.is_some() {
            entry.last_seen = live.last_seen;
        }
        if !live.inventory.is_empty() {
            entry.inventory = live.inventory;
        }
    }

    let mut list: Vec<ServerPlayerRecord> = merged.into_values().collect();
    list.sort_by(|a, b| {
        b.online
            .cmp(&a.online)
            .then_with(|| b.is_op.cmp(&a.is_op))
            .then_with(|| a.username.to_lowercase().cmp(&b.username.to_lowercase()))
    });
    Ok(list)
}

pub async fn send_raw_stdin(state: &AppState, server_id: &str, cmd: &str) -> Result<(), String> {
    use tokio::io::AsyncWriteExt;
    let mut processes = state.processes.lock().await;
    let child = processes
        .get_mut(server_id)
        .ok_or_else(|| "Server is currently offline. Start the server to run live in-game actions.".to_string())?;
    let stdin = child
        .stdin
        .as_mut()
        .ok_or_else(|| "Server console stdin is unavailable.".to_string())?;
    stdin
        .write_all(format!("{}\n", cmd.trim()).as_bytes())
        .await
        .map_err(|e| format!("Failed to send command to server: {}", e))?;
    stdin
        .flush()
        .await
        .map_err(|e| format!("Failed to flush command to server: {}", e))?;
    Ok(())
}

pub async fn inspect_player(
    state: &AppState,
    server_id: &str,
    username: &str,
) -> Result<ServerPlayerRecord, String> {
    let clean = username.trim();
    if !is_valid_mc_username(clean) {
        return Err("Invalid Minecraft player username.".to_string());
    }
    let is_running = state.processes.lock().await.contains_key(server_id);
    if is_running {
        let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean)).await;
        tokio::time::sleep(Duration::from_millis(280)).await;
    }
    let players = collect_server_players(state, server_id)?;
    players
        .into_iter()
        .find(|p| p.username.eq_ignore_ascii_case(clean))
        .ok_or_else(|| format!("Player '{}' not found on this server.", clean))
}

pub async fn execute_player_action(
    app: &AppHandle,
    state: &AppState,
    server_id: &str,
    username: &str,
    action: &str,
    value: Option<String>,
    reason: Option<String>,
) -> Result<String, String> {
    let clean_user = username.trim();
    if !is_valid_mc_username(clean_user) {
        return Err("Invalid Minecraft username.".to_string());
    }
    let server_dir = {
        let servers = state.servers.lock().unwrap();
        let cfg = servers
            .get(server_id)
            .ok_or_else(|| "Server not found".to_string())?;
        PathBuf::from(&cfg.server_dir)
    };
    let is_running = state.processes.lock().await.contains_key(server_id);
    let clean_reason = reason
        .unwrap_or_default()
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string();

    // Lookup known UUID from usercache if available
    let known_uuid = std::fs::read_to_string(server_dir.join("usercache.json"))
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<UserCacheEntry>>(&raw).ok())
        .and_then(|entries| {
            entries
                .into_iter()
                .find(|e| e.name.eq_ignore_ascii_case(clean_user))
                .and_then(|e| e.uuid)
        })
        .unwrap_or_else(|| offline_uuid_for_username(clean_user));

    let msg = match action {
        "kick" => {
            let cmd = if clean_reason.is_empty() {
                format!("kick {}", clean_user)
            } else {
                format!("kick {} {}", clean_user, clean_reason)
            };
            send_raw_stdin(state, server_id, &cmd).await?;
            format!("Kicked {}", clean_user)
        }
        "ban" => {
            if is_running {
                let cmd = if clean_reason.is_empty() {
                    format!("ban {}", clean_user)
                } else {
                    format!("ban {} {}", clean_user, clean_reason)
                };
                send_raw_stdin(state, server_id, &cmd).await?;
            } else {
                let path = server_dir.join("banned-players.json");
                let mut list: Vec<BannedPlayerEntry> = std::fs::read_to_string(&path)
                    .ok()
                    .and_then(|r| serde_json::from_str(&r).ok())
                    .unwrap_or_default();
                list.retain(|b| !b.name.eq_ignore_ascii_case(clean_user));
                list.push(BannedPlayerEntry {
                    uuid: known_uuid,
                    name: clean_user.to_string(),
                    created: Local::now().format("%Y-%m-%d %H:%M:%S %z").to_string(),
                    source: "ShulkerSync".to_string(),
                    expires: "forever".to_string(),
                    reason: if clean_reason.is_empty() {
                        "Banned by an operator.".to_string()
                    } else {
                        clean_reason
                    },
                });
                std::fs::write(&path, serde_json::to_string_pretty(&list).unwrap_or_default())
                    .map_err(|e| format!("Could not update banned-players.json: {}", e))?;
            }
            format!("Banned {}", clean_user)
        }
        "pardon" => {
            if is_running {
                send_raw_stdin(state, server_id, &format!("pardon {}", clean_user)).await?;
            }
            let path = server_dir.join("banned-players.json");
            if path.exists() {
                if let Ok(raw) = std::fs::read_to_string(&path) {
                    if let Ok(mut list) = serde_json::from_str::<Vec<BannedPlayerEntry>>(&raw) {
                        list.retain(|b| !b.name.eq_ignore_ascii_case(clean_user));
                        let _ = std::fs::write(&path, serde_json::to_string_pretty(&list).unwrap_or_default());
                    }
                }
            }
            format!("Unbanned {}", clean_user)
        }
        "op" => {
            if is_running {
                send_raw_stdin(state, server_id, &format!("op {}", clean_user)).await?;
            } else {
                let path = server_dir.join("ops.json");
                let mut list: Vec<OpsEntry> = std::fs::read_to_string(&path)
                    .ok()
                    .and_then(|r| serde_json::from_str(&r).ok())
                    .unwrap_or_default();
                if !list.iter().any(|o| o.name.eq_ignore_ascii_case(clean_user)) {
                    list.push(OpsEntry {
                        uuid: known_uuid,
                        name: clean_user.to_string(),
                        level: 4,
                        bypasses_player_limit: false,
                    });
                    std::fs::write(&path, serde_json::to_string_pretty(&list).unwrap_or_default())
                        .map_err(|e| format!("Could not update ops.json: {}", e))?;
                }
            }
            format!("Granted Operator (OP) to {}", clean_user)
        }
        "deop" => {
            if is_running {
                send_raw_stdin(state, server_id, &format!("deop {}", clean_user)).await?;
            }
            let path = server_dir.join("ops.json");
            if path.exists() {
                if let Ok(raw) = std::fs::read_to_string(&path) {
                    if let Ok(mut list) = serde_json::from_str::<Vec<OpsEntry>>(&raw) {
                        list.retain(|o| !o.name.eq_ignore_ascii_case(clean_user));
                        let _ = std::fs::write(&path, serde_json::to_string_pretty(&list).unwrap_or_default());
                    }
                }
            }
            format!("Revoked Operator (OP) from {}", clean_user)
        }
        "heal" => {
            send_raw_stdin(
                state,
                server_id,
                &format!("effect give {} minecraft:instant_health 1 10 true", clean_user),
            )
            .await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            if let Some(server_map) = state.live_players.lock().unwrap().get_mut(server_id) {
                if let Some(p) = server_map.get_mut(&clean_user.to_lowercase()) {
                    p.health = Some(20.0);
                }
            }
            format!("Restored health for {}", clean_user)
        }
        "feed" => {
            send_raw_stdin(
                state,
                server_id,
                &format!("effect give {} minecraft:saturation 2 10 true", clean_user),
            )
            .await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            if let Some(server_map) = state.live_players.lock().unwrap().get_mut(server_id) {
                if let Some(p) = server_map.get_mut(&clean_user.to_lowercase()) {
                    p.food = Some(20);
                }
            }
            format!("Restored hunger & saturation for {}", clean_user)
        }
        "gamemode" => {
            let mode = value.unwrap_or_else(|| "survival".to_string()).to_lowercase();
            if !matches!(mode.as_str(), "survival" | "creative" | "adventure" | "spectator") {
                return Err("Unsupported gamemode.".to_string());
            }
            send_raw_stdin(state, server_id, &format!("gamemode {} {}", mode, clean_user)).await?;
            if let Some(server_map) = state.live_players.lock().unwrap().get_mut(server_id) {
                if let Some(p) = server_map.get_mut(&clean_user.to_lowercase()) {
                    p.gamemode = Some(mode.clone());
                }
            }
            format!("Set {}'s gamemode to {}", clean_user, mode)
        }
        "xp_add" => {
            let levels: i32 = value
                .and_then(|v| v.parse::<i32>().ok())
                .unwrap_or(5);
            send_raw_stdin(
                state,
                server_id,
                &format!("xp add {} {} levels", clean_user, levels),
            )
            .await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            format!("Adjusted XP levels ({:+}) for {}", levels, clean_user)
        }
        "xp_set" => {
            let level: u32 = value
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(0)
                .min(10000);
            send_raw_stdin(
                state,
                server_id,
                &format!("xp set {} {} levels", clean_user, level),
            )
            .await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            format!("Set {}'s XP level to {}", clean_user, level)
        }
        "damage" => {
            let amount: f32 = value
                .and_then(|v| v.parse::<f32>().ok())
                .unwrap_or(5.0)
                .clamp(0.5, 100.0);
            send_raw_stdin(
                state,
                server_id,
                &format!("damage {} {} minecraft:generic", clean_user, amount),
            )
            .await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            format!("Dealt {} HP damage to {}", amount, clean_user)
        }
        "hunger_drain" => {
            let points: u32 = value
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(5)
                .clamp(1, 20);
            // Apply short high-amplifier Hunger effect to reliably drain hunger bars
            let amp = (points * 8).min(200);
            send_raw_stdin(
                state,
                server_id,
                &format!("effect give {} minecraft:hunger 3 {} true", clean_user, amp),
            )
            .await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            format!("Decreased hunger (~{}) for {}", points, clean_user)
        }
        "pm" => {
            let text = value
                .unwrap_or_default()
                .replace(['\r', '\n'], " ")
                .trim()
                .to_string();
            if text.is_empty() {
                return Err("Enter a private message to send.".to_string());
            }
            send_raw_stdin(state, server_id, &format!("tell {} {}", clean_user, text)).await?;
            format!("Sent PM to {}", clean_user)
        }
        "kill" => {
            send_raw_stdin(state, server_id, &format!("kill {}", clean_user)).await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            format!("Killed {}", clean_user)
        }
        "tp" => {
            let target = value
                .unwrap_or_default()
                .replace(['\r', '\n'], " ")
                .trim()
                .to_string();
            if target.is_empty() {
                return Err("Enter destination coordinates (x y z) or a target player.".to_string());
            }
            let cmd = if target.eq_ignore_ascii_case("spawn") {
                format!("tp {} 0 100 0", clean_user)
            } else {
                format!("tp {} {}", clean_user, target)
            };
            send_raw_stdin(state, server_id, &cmd).await?;
            format!("Teleported {} to {}", clean_user, target)
        }
        "effect_give" => {
            let spec = value
                .unwrap_or_else(|| "minecraft:speed 60 1".to_string())
                .replace(['\r', '\n'], " ")
                .trim()
                .to_string();
            if spec.is_empty() {
                return Err("Specify an effect to apply.".to_string());
            }
            send_raw_stdin(
                state,
                server_id,
                &format!("effect give {} {}", clean_user, spec),
            )
            .await?;
            format!("Applied effect '{}' to {}", spec, clean_user)
        }
        "effect_clear" => {
            send_raw_stdin(state, server_id, &format!("effect clear {}", clean_user)).await?;
            format!("Cleared all status effects on {}", clean_user)
        }
        "custom" => {
            let raw = value
                .unwrap_or_default()
                .replace(['\r', '\n'], " ")
                .trim()
                .trim_start_matches('/')
                .to_string();
            if raw.is_empty() {
                return Err("Enter a command to execute.".to_string());
            }
            let resolved = raw.replace("{player}", clean_user);
            send_raw_stdin(state, server_id, &resolved).await?;
            let _ = send_raw_stdin(state, server_id, &format!("data get entity {}", clean_user)).await;
            format!("Executed: /{}", resolved)
        }
        "clear_inventory" => {
            send_raw_stdin(state, server_id, &format!("clear {}", clean_user)).await?;
            if let Some(server_map) = state.live_players.lock().unwrap().get_mut(server_id) {
                if let Some(p) = server_map.get_mut(&clean_user.to_lowercase()) {
                    p.inventory.clear();
                }
            }
            format!("Cleared {}'s inventory", clean_user)
        }
        _ => return Err(format!("Unknown player action '{}'", action)),
    };

    tokio::time::sleep(Duration::from_millis(120)).await;
    let _ = app.emit(
        "server-players-updated",
        serde_json::json!({ "serverId": server_id }),
    );
    Ok(msg)
}

// ==================== Visual server.properties Editor ====================

fn unescape_property_value(raw: &str) -> String {
    let mut result = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            match chars.next() {
                Some('n') => result.push('\n'),
                Some('r') => result.push('\r'),
                Some('t') => result.push('\t'),
                Some(other) => result.push(other),
                None => result.push('\\'),
            }
        } else {
            result.push(ch);
        }
    }
    result
}

pub fn read_server_properties(
    state: &AppState,
    server_id: &str,
) -> Result<HashMap<String, String>, String> {
    let config = {
        let servers = state.servers.lock().unwrap();
        servers
            .get(server_id)
            .cloned()
            .ok_or_else(|| "Server not found".to_string())?
    };

    let mut props: HashMap<String, String> = HashMap::from([
        ("gamemode".to_string(), "survival".to_string()),
        ("difficulty".to_string(), "normal".to_string()),
        ("hardcore".to_string(), "false".to_string()),
        ("pvp".to_string(), "true".to_string()),
        ("white-list".to_string(), "false".to_string()),
        ("enforce-whitelist".to_string(), "false".to_string()),
        ("online-mode".to_string(), config.online_mode.to_string()),
        ("allow-flight".to_string(), config.allow_flight.to_string()),
        ("force-gamemode".to_string(), config.force_gamemode.to_string()),
        ("enable-command-block".to_string(), "false".to_string()),
        ("allow-nether".to_string(), "true".to_string()),
        ("spawn-monsters".to_string(), "true".to_string()),
        ("spawn-animals".to_string(), "true".to_string()),
        ("spawn-npcs".to_string(), "true".to_string()),
        ("generate-structures".to_string(), "true".to_string()),
        ("spawn-protection".to_string(), "16".to_string()),
        ("level-name".to_string(), "world".to_string()),
        ("level-seed".to_string(), String::new()),
        ("level-type".to_string(), "minecraft:normal".to_string()),
        ("motd".to_string(), config.motd.clone()),
        ("server-port".to_string(), config.port.to_string()),
        ("server-ip".to_string(), String::new()),
        ("max-players".to_string(), config.max_players.to_string()),
        ("view-distance".to_string(), config.view_distance.to_string()),
        ("simulation-distance".to_string(), config.simulation_distance.to_string()),
        ("entity-broadcast-range-percentage".to_string(), "100".to_string()),
        ("network-compression-threshold".to_string(), "256".to_string()),
        ("max-tick-time".to_string(), "60000".to_string()),
        ("sync-chunk-writes".to_string(), "true".to_string()),
        ("enable-status".to_string(), "true".to_string()),
        ("hide-online-players".to_string(), "false".to_string()),
        ("op-permission-level".to_string(), "4".to_string()),
        ("function-permission-level".to_string(), "2".to_string()),
        ("enable-query".to_string(), config.enable_query.to_string()),
        ("enable-rcon".to_string(), config.rcon_enabled.to_string()),
    ]);

    for (k, v) in &config.properties {
        props.insert(k.clone(), v.clone());
    }

    let path = Path::new(&config.server_dir).join("server.properties");
    if path.exists() {
        let raw = std::fs::read_to_string(&path)
            .map_err(|e| format!("Could not read server.properties: {}", e))?;
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('!') {
                continue;
            }
            // Split on first unescaped '='
            let bytes = trimmed.as_bytes();
            let mut split_at = None;
            let mut idx = 0;
            while idx < bytes.len() {
                if bytes[idx] == b'\\' {
                    idx += 2;
                    continue;
                }
                if bytes[idx] == b'=' {
                    split_at = Some(idx);
                    break;
                }
                idx += 1;
            }
            if let Some(pos) = split_at {
                let key = trimmed[..pos].trim().to_string();
                let val = unescape_property_value(trimmed[pos + 1..].trim());
                if !key.is_empty() {
                    props.insert(key, val);
                }
            }
        }
    }

    Ok(props)
}

pub async fn save_server_properties(
    app: &AppHandle,
    state: &AppState,
    server_id: &str,
    properties: HashMap<String, String>,
) -> Result<ServerConfig, String> {
    let mut updated_config = {
        let servers = state.servers.lock().unwrap();
        servers
            .get(server_id)
            .cloned()
            .ok_or_else(|| "Server not found".to_string())?
    };

    if let Some(port) = properties.get("server-port").and_then(|v| v.parse::<u16>().ok()) {
        if port > 0 {
            updated_config.port = port;
        }
    }
    if let Some(max_p) = properties.get("max-players").and_then(|v| v.parse::<u32>().ok()) {
        if max_p > 0 {
            updated_config.max_players = max_p;
        }
    }
    if let Some(motd) = properties.get("motd") {
        updated_config.motd = motd.clone();
    }
    if let Some(online) = properties.get("online-mode").and_then(|v| v.parse::<bool>().ok()) {
        updated_config.online_mode = online;
    }
    if let Some(flight) = properties.get("allow-flight").and_then(|v| v.parse::<bool>().ok()) {
        updated_config.allow_flight = flight;
    }
    if let Some(force_gm) = properties.get("force-gamemode").and_then(|v| v.parse::<bool>().ok()) {
        updated_config.force_gamemode = force_gm;
    }
    if let Some(vd) = properties.get("view-distance").and_then(|v| v.parse::<u32>().ok()) {
        if vd > 0 {
            updated_config.view_distance = vd;
        }
    }
    if let Some(sd) = properties.get("simulation-distance").and_then(|v| v.parse::<u32>().ok()) {
        if sd > 0 {
            updated_config.simulation_distance = sd;
        }
    }
    if let Some(eq) = properties.get("enable-query").and_then(|v| v.parse::<bool>().ok()) {
        updated_config.enable_query = eq;
    }
    if let Some(er) = properties.get("enable-rcon").and_then(|v| v.parse::<bool>().ok()) {
        updated_config.rcon_enabled = er;
    }

    updated_config.properties = properties.clone();
    updated_config.updated_at = Local::now();

    let server_dir = PathBuf::from(&updated_config.server_dir);
    if !server_dir.exists() {
        std::fs::create_dir_all(&server_dir)
            .map_err(|e| format!("Could not create server folder: {}", e))?;
    }

    // Write preserving comments + full custom map
    let props_path = server_dir.join("server.properties");
    let existing = std::fs::read_to_string(&props_path).unwrap_or_default();
    let mut written_keys = std::collections::HashSet::new();
    let mut lines = Vec::new();
    for line in existing.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() && !trimmed.starts_with('#') && !trimmed.starts_with('!') {
            if let Some((raw_key, _)) = line.split_once('=') {
                let key = raw_key.trim();
                if let Some(val) = properties.get(key) {
                    lines.push(format!("{}={}", key, escape_property_value(val)));
                    written_keys.insert(key.to_string());
                    continue;
                }
            }
        }
        lines.push(line.to_string());
    }
    let mut remaining: Vec<(&String, &String)> = properties
        .iter()
        .filter(|(k, _)| !written_keys.contains(*k))
        .collect();
    remaining.sort_by(|a, b| a.0.cmp(b.0));
    for (key, val) in remaining {
        lines.push(format!("{}={}", key, escape_property_value(val)));
    }
    let mut output = lines.join("\n");
    output.push('\n');
    std::fs::write(&props_path, output)
        .map_err(|e| format!("Could not save server.properties: {}", e))?;

    // Ensure standard ServerConfig properties stay synced too
    write_server_properties(&server_dir, &updated_config)?;

    {
        let mut servers = state.servers.lock().unwrap();
        servers.insert(server_id.to_string(), updated_config.clone());
    }
    persist_servers(state).await.map_err(|e| e.to_string())?;
    let all = state.servers.lock().unwrap().clone();
    let _ = app.emit("servers-updated", &all);

    Ok(updated_config)
}

// ==================== Server Files & Folder Operations ====================

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ServerFileEntry {
    pub name: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_at: Option<DateTime<Local>>,
}

pub fn list_server_files(
    state: &AppState,
    server_id: &str,
    relative_path: Option<String>,
) -> Result<Vec<ServerFileEntry>, String> {
    let base_dir = {
        let servers = state.servers.lock().unwrap();
        let cfg = servers
            .get(server_id)
            .ok_or_else(|| "Server not found".to_string())?;
        PathBuf::from(&cfg.server_dir)
    };
    if !base_dir.exists() {
        return Ok(Vec::new());
    }
    let canonical_base = std::fs::canonicalize(&base_dir)
        .map_err(|e| format!("Could not resolve server folder: {}", e))?;

    let rel = relative_path.unwrap_or_default();
    let rel_clean = rel.trim().trim_start_matches(['/', '\\']);
    let target = if rel_clean.is_empty() {
        canonical_base.clone()
    } else {
        let candidate = canonical_base.join(rel_clean);
        let canonical_target = std::fs::canonicalize(&candidate)
            .map_err(|e| format!("Could not inspect folder '{}': {}", rel_clean, e))?;
        if !canonical_target.starts_with(&canonical_base) {
            return Err("Path traversal outside the server directory is not allowed.".to_string());
        }
        canonical_target
    };

    if !target.is_dir() {
        return Err("Selected path is not a directory.".to_string());
    }

    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&target).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".git" {
            continue;
        }
        let rel_entry = entry
            .path()
            .strip_prefix(&canonical_base)
            .unwrap_or(entry.path().as_path())
            .to_string_lossy()
            .replace('\\', "/");
        let modified_at = meta.modified().ok().map(DateTime::<Local>::from);
        entries.push(ServerFileEntry {
            name,
            relative_path: rel_entry,
            is_dir: meta.is_dir(),
            size: if meta.is_file() { meta.len() } else { 0 },
            modified_at,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub fn open_local_folder(path: &str) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path is empty.".to_string());
    }
    let target = PathBuf::from(trimmed);
    let to_open = if target.exists() {
        target
    } else if let Some(parent) = target.parent().filter(|p| p.exists()) {
        parent.to_path_buf()
    } else {
        std::fs::create_dir_all(&target)
            .map_err(|e| format!("Folder does not exist and could not be created: {}", e))?;
        target
    };

    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("explorer");
        cmd.arg(&to_open);
        apply_no_window_std(&mut cmd);
        cmd.spawn()
            .map_err(|e| format!("Could not open folder in Explorer: {}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&to_open)
            .spawn()
            .map_err(|e| format!("Could not open folder in Finder: {}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&to_open)
            .spawn()
            .map_err(|e| format!("Could not open folder: {}", e))?;
    }
    Ok(())
}

fn copy_dir_filtered(src: &Path, dst: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if matches!(name.as_str(), ".git" | "backups" | "logs" | "crash-reports" | "session.lock") {
            continue;
        }
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let dest_path = dst.join(&name);
        if ty.is_dir() {
            copy_dir_filtered(&entry.path(), &dest_path)?;
        } else if ty.is_file() {
            std::fs::copy(entry.path(), dest_path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub async fn duplicate_server(
    app: &AppHandle,
    state: &AppState,
    source_server_id: &str,
    new_name: Option<String>,
) -> Result<ServerConfig, String> {
    let source = {
        let servers = state.servers.lock().unwrap();
        servers
            .get(source_server_id)
            .cloned()
            .ok_or_else(|| "Source server not found".to_string())?
    };

    let duplicate_name = new_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{} (Copy)", source.name));

    let documents = dirs::document_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Could not locate Documents directory".to_string())?;
    let base = documents.join("ShulkerSync Servers");
    let slug: String = duplicate_name
        .chars()
        .filter_map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_') {
                Some(c)
            } else if c.is_whitespace() {
                Some('-')
            } else {
                None
            }
        })
        .take(56)
        .collect();
    let folder_base = if slug.trim_matches('-').is_empty() {
        "server-copy"
    } else {
        slug.trim_matches('-')
    };
    let mut target_dir = base.join(folder_base);
    let mut suffix = 2;
    while target_dir.exists() {
        target_dir = base.join(format!("{}-{}", folder_base, suffix));
        suffix += 1;
    }

    let source_dir = PathBuf::from(&source.server_dir);
    if source_dir.exists() {
        let src_clone = source_dir.clone();
        let dst_clone = target_dir.clone();
        tokio::task::spawn_blocking(move || copy_dir_filtered(&src_clone, &dst_clone))
            .await
            .map_err(|e| format!("Copy task failed: {}", e))??;
    } else {
        std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
    }

    let new_id = format!("srv_{}", Uuid::new_v4().simple());
    let mut cloned = source.clone();
    cloned.id = new_id.clone();
    cloned.name = duplicate_name;
    cloned.server_dir = target_dir.to_string_lossy().into_owned();
    cloned.port = if source.port < 65500 { source.port + 1 } else { source.port };
    cloned.git_repo_url = None;
    cloned.git_auto_sync = false;
    cloned.created_at = Local::now();
    cloned.updated_at = Local::now();

    ensure_eula_accepted(&target_dir)?;
    write_server_properties(&target_dir, &cloned)?;

    {
        let mut servers = state.servers.lock().unwrap();
        servers.insert(new_id, cloned.clone());
    }
    persist_servers(state).await.map_err(|e| e.to_string())?;
    let all = state.servers.lock().unwrap().clone();
    let _ = app.emit("servers-updated", &all);
    ServerManager::emit_public_log(
        app,
        &cloned.id,
        &format!("Duplicated server from '{}'", source.name),
    );

    Ok(cloned)
}

// ==================== Modpack Disk Mods Management ====================

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModpackDiskModEntry {
    pub file_name: String,
    pub base_file_name: String,
    pub enabled: bool,
    pub size: u64,
    pub project_id: Option<String>,
    pub title: String,
    pub version_number: String,
    pub loader: String,
    pub server_side: String,
    pub on_disk: bool,
    pub source: String,
}

pub fn list_modpack_mods_disk(pack_id: &str) -> Result<Vec<ModpackDiskModEntry>, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, record) = find_modpack_by_id(&base_dir, pack_id)?;
    let mods_dir = pack_dir.join("mods");

    let mut meta_by_base: HashMap<String, _> = HashMap::new();
    for m in &record.mods {
        let base = m
            .file_name
            .strip_suffix(".disabled")
            .unwrap_or(&m.file_name)
            .to_lowercase();
        meta_by_base.insert(base, m.clone());
    }

    let mut entries = Vec::new();
    let mut seen_bases = std::collections::HashSet::new();

    if mods_dir.is_dir() {
        for entry in std::fs::read_dir(&mods_dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let meta = entry.metadata().map_err(|e| e.to_string())?;
            if !meta.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let lower = file_name.to_lowercase();
            let (enabled, base_file_name) = if lower.ends_with(".jar.disabled") {
                (
                    false,
                    file_name[..file_name.len() - ".disabled".len()].to_string(),
                )
            } else if lower.ends_with(".jar") {
                (true, file_name.clone())
            } else {
                continue;
            };

            let base_key = base_file_name.to_lowercase();
            seen_bases.insert(base_key.clone());

            if let Some(known) = meta_by_base.get(&base_key) {
                entries.push(ModpackDiskModEntry {
                    file_name,
                    base_file_name,
                    enabled,
                    size: meta.len(),
                    project_id: if known.project_id.is_empty() {
                        None
                    } else {
                        Some(known.project_id.clone())
                    },
                    title: known.title.clone(),
                    version_number: known.version_number.clone(),
                    loader: if known.loader.is_empty() {
                        record.loader.clone()
                    } else {
                        known.loader.clone()
                    },
                    server_side: if known.server_side.is_empty() {
                        "optional".to_string()
                    } else {
                        known.server_side.clone()
                    },
                    on_disk: true,
                    source: if !known.source.is_empty() {
                        known.source.clone()
                    } else if known.project_id.starts_with("cf:") || known.url.contains("forgecdn.net") {
                        "curseforge".to_string()
                    } else if known.url.starts_with("gh-vault://") {
                        "vault".to_string()
                    } else if known.project_id.starts_with("custom:") || known.url.is_empty() {
                        "custom".to_string()
                    } else {
                        "modrinth".to_string()
                    },
                });
            } else {
                let stem = base_file_name
                    .strip_suffix(".jar")
                    .unwrap_or(&base_file_name);
                entries.push(ModpackDiskModEntry {
                    file_name,
                    base_file_name: base_file_name.clone(),
                    enabled,
                    size: meta.len(),
                    project_id: None,
                    title: stem.replace(['_', '-'], " "),
                    version_number: "Local JAR".to_string(),
                    loader: record.loader.clone(),
                    server_side: "required".to_string(),
                    on_disk: true,
                    source: "custom".to_string(),
                });
            }
        }
    }

    // Include metadata entries whose JAR isn't currently on disk
    for m in &record.mods {
        let base_file_name = m
            .file_name
            .strip_suffix(".disabled")
            .unwrap_or(&m.file_name)
            .to_string();
        if seen_bases.contains(&base_file_name.to_lowercase()) {
            continue;
        }
        entries.push(ModpackDiskModEntry {
            file_name: m.file_name.clone(),
            base_file_name,
            enabled: !m.file_name.to_lowercase().ends_with(".disabled"),
            size: m.size,
            project_id: if m.project_id.is_empty() {
                None
            } else {
                Some(m.project_id.clone())
            },
            title: m.title.clone(),
            version_number: m.version_number.clone(),
            loader: if m.loader.is_empty() {
                record.loader.clone()
            } else {
                m.loader.clone()
            },
            server_side: if m.server_side.is_empty() {
                "optional".to_string()
            } else {
                m.server_side.clone()
            },
            on_disk: false,
            source: if !m.source.is_empty() {
                m.source.clone()
            } else if m.project_id.starts_with("cf:") || m.url.contains("forgecdn.net") {
                "curseforge".to_string()
            } else if m.url.starts_with("gh-vault://") {
                "vault".to_string()
            } else if m.project_id.starts_with("custom:") || m.url.is_empty() {
                "custom".to_string()
            } else {
                "modrinth".to_string()
            },
        });
    }

    entries.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    Ok(entries)
}

fn validate_safe_jar_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 250
        || name.contains(['/', '\\', ':'])
        || name == "."
        || name == ".."
    {
        return Err("Invalid mod filename.".to_string());
    }
    let lower = name.to_lowercase();
    if !lower.ends_with(".jar") && !lower.ends_with(".jar.disabled") {
        return Err("Only .jar or .jar.disabled mod files can be modified.".to_string());
    }
    Ok(())
}

pub fn toggle_modpack_mod(
    pack_id: &str,
    file_name: &str,
    enabled: bool,
) -> Result<Vec<ModpackDiskModEntry>, String> {
    validate_safe_jar_name(file_name)?;
    let base_dir = modpack_base_dir()?;
    let (pack_dir, _) = find_modpack_by_id(&base_dir, pack_id)?;
    let mods_dir = pack_dir.join("mods");

    let base_jar = file_name
        .strip_suffix(".disabled")
        .unwrap_or(file_name);
    let enabled_path = mods_dir.join(base_jar);
    let disabled_path = mods_dir.join(format!("{}.disabled", base_jar));

    if enabled {
        if disabled_path.is_file() {
            std::fs::rename(&disabled_path, &enabled_path)
                .map_err(|e| format!("Could not enable mod: {}", e))?;
        }
    } else if enabled_path.is_file() {
        std::fs::rename(&enabled_path, &disabled_path)
            .map_err(|e| format!("Could not disable mod: {}", e))?;
    }

    list_modpack_mods_disk(pack_id)
}

pub fn remove_modpack_mod(pack_id: &str, file_name: &str) -> Result<ModpackFolderRecord, String> {
    validate_safe_jar_name(file_name)?;
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, pack_id)?;
    let mods_dir = pack_dir.join("mods");

    let base_jar = file_name
        .strip_suffix(".disabled")
        .unwrap_or(file_name);
    let enabled_path = mods_dir.join(base_jar);
    let disabled_path = mods_dir.join(format!("{}.disabled", base_jar));

    if enabled_path.is_file() {
        std::fs::remove_file(&enabled_path)
            .map_err(|e| format!("Could not delete mod file: {}", e))?;
    }
    if disabled_path.is_file() {
        std::fs::remove_file(&disabled_path)
            .map_err(|e| format!("Could not delete disabled mod file: {}", e))?;
    }

    record.mods.retain(|m| {
        let m_base = m.file_name.strip_suffix(".disabled").unwrap_or(&m.file_name);
        !m_base.eq_ignore_ascii_case(base_jar)
    });
    let metadata = serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?;
    std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
        .map_err(|e| format!("Could not update modpack metadata: {}", e))?;

    Ok(record)
}

// ==================== GitHub Session Persistence, Browser OAuth & Vault Creation ====================

#[derive(Debug, Serialize, Deserialize, Default)]
struct LocalGithubSession {
    #[serde(default)]
    token: Option<String>,
    #[serde(default)]
    oauth_client_id: Option<String>,
}

fn github_session_file_path() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join("shulkersync").join("github_session.json"))
}

fn read_local_github_session() -> LocalGithubSession {
    let Some(path) = github_session_file_path() else {
        return LocalGithubSession::default();
    };
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_local_github_session(session: &LocalGithubSession) -> Result<(), String> {
    let Some(path) = github_session_file_path() else {
        return Ok(());
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create config directory: {}", e))?;
    }
    let content = serde_json::to_string_pretty(session).map_err(|e| e.to_string())?;
    std::fs::write(path, content)
        .map_err(|e| format!("Could not write local GitHub session: {}", e))
}

pub fn load_persisted_github_token(state: &AppState) {
    // Try keyring first, then local session file
    let keyring_tok = keyring::Entry::new("com.shulkersync.app", "github-personal-access-token")
        .ok()
        .and_then(|e| e.get_password().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let token = keyring_tok.or_else(|| {
        read_local_github_session()
            .token
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    });

    if let Some(tok) = token {
        *state.github_token.lock().unwrap() = Some(tok);
    }
}

pub fn save_github_token_persistent(state: &AppState, token: &str) -> Result<(), String> {
    let clean = token.trim().to_string();
    *state.github_token.lock().unwrap() = Some(clean.clone());

    // Best-effort OS Keyring write
    if let Ok(entry) = keyring::Entry::new("com.shulkersync.app", "github-personal-access-token") {
        let _ = entry.set_password(&clean);
    }

    // Reliable local config fallback so Windows keyring quirks never lose connection
    let mut session = read_local_github_session();
    session.token = Some(clean);
    write_local_github_session(&session)
}

pub fn clear_github_token_persistent(state: &AppState) {
    *state.github_token.lock().unwrap() = None;
    if let Ok(entry) = keyring::Entry::new("com.shulkersync.app", "github-personal-access-token") {
        let _ = entry.delete_credential();
    }
    let mut session = read_local_github_session();
    session.token = None;
    let _ = write_local_github_session(&session);
}

pub fn read_github_token_cached(state: &AppState) -> Result<String, String> {
    if let Some(cached) = state.github_token.lock().unwrap().clone() {
        if !cached.trim().is_empty() {
            return Ok(cached);
        }
    }
    load_persisted_github_token(state);
    state
        .github_token
        .lock()
        .unwrap()
        .clone()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "No GitHub account is connected.".to_string())
}

pub fn get_saved_oauth_client_id() -> Option<String> {
    std::env::var("SHULKERSYNC_GITHUB_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            read_local_github_session()
                .oauth_client_id
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
}

pub fn save_oauth_client_id(client_id: Option<String>) -> Result<(), String> {
    let mut session = read_local_github_session();
    session.oauth_client_id = client_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    write_local_github_session(&session)
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubDeviceFlowStart {
    pub client_id: String,
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Deserialize)]
struct GithubDeviceCodeApiResponse {
    device_code: Option<String>,
    user_code: Option<String>,
    verification_uri: Option<String>,
    expires_in: Option<u64>,
    interval: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubDevicePollResult {
    pub status: String,
    pub user: Option<crate::GithubUser>,
    pub interval: Option<u64>,
    pub message: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubAccessTokenApiResponse {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
    interval: Option<u64>,
}

pub async fn start_github_device_flow(
    client_id_input: Option<String>,
) -> Result<GithubDeviceFlowStart, String> {
    let client_id = client_id_input
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(get_saved_oauth_client_id)
        .ok_or_else(|| {
            "No GitHub OAuth Client ID is configured yet. Use 'Authorize in GitHub Browser' or enter your GitHub OAuth App Client ID.".to_string()
        })?;

    if client_id.len() > 120 || !client_id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')) {
        return Err("Invalid GitHub OAuth Client ID format.".to_string());
    }
    let _ = save_oauth_client_id(Some(client_id.clone()));

    let client = github_api_client()?;
    let resp = client
        .post("https://github.com/login/device/code")
        .header("Accept", "application/json")
        .form(&[
            ("client_id", client_id.as_str()),
            ("scope", "repo read:user"),
        ])
        .send()
        .await
        .map_err(|e| format!("Could not reach GitHub OAuth endpoint: {}", e))?;

    let payload: GithubDeviceCodeApiResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid response from GitHub Device Flow: {}", e))?;

    if let Some(err) = payload.error {
        let desc = payload.error_description.unwrap_or(err);
        return Err(format!("GitHub OAuth Device Flow error: {}", desc));
    }

    let verification_uri = payload
        .verification_uri
        .unwrap_or_else(|| "https://github.com/login/device".to_string());

    Ok(GithubDeviceFlowStart {
        client_id,
        device_code: payload
            .device_code
            .ok_or_else(|| "Missing device_code from GitHub".to_string())?,
        user_code: payload
            .user_code
            .ok_or_else(|| "Missing user_code from GitHub".to_string())?,
        verification_uri,
        expires_in: payload.expires_in.unwrap_or(900),
        interval: payload.interval.unwrap_or(5).max(5),
    })
}

pub async fn poll_github_device_flow(
    state: &AppState,
    client_id: String,
    device_code: String,
) -> Result<GithubDevicePollResult, String> {
    let client = github_api_client()?;
    let resp = client
        .post("https://github.com/login/oauth/access_token")
        .header("Accept", "application/json")
        .form(&[
            ("client_id", client_id.trim()),
            ("device_code", device_code.trim()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
        .map_err(|e| format!("Could not poll GitHub OAuth status: {}", e))?;

    let payload: GithubAccessTokenApiResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub OAuth token response: {}", e))?;

    if let Some(token) = payload.access_token.filter(|t| !t.trim().is_empty()) {
        let user = fetch_github_user(&token).await?;
        save_github_token_persistent(state, &token)?;
        *state.guest_mode.lock().unwrap() = false;
        return Ok(GithubDevicePollResult {
            status: "authorized".to_string(),
            user: Some(user),
            interval: None,
            message: None,
        });
    }

    match payload.error.as_deref() {
        Some("authorization_pending") => Ok(GithubDevicePollResult {
            status: "pending".to_string(),
            user: None,
            interval: payload.interval,
            message: None,
        }),
        Some("slow_down") => Ok(GithubDevicePollResult {
            status: "slow_down".to_string(),
            user: None,
            interval: Some(payload.interval.unwrap_or(10).max(8)),
            message: None,
        }),
        Some("expired_token") => Ok(GithubDevicePollResult {
            status: "expired".to_string(),
            user: None,
            interval: None,
            message: Some("Device code expired. Start sign-in again.".to_string()),
        }),
        Some("access_denied") => Ok(GithubDevicePollResult {
            status: "denied".to_string(),
            user: None,
            interval: None,
            message: Some("Authorization was cancelled on GitHub.".to_string()),
        }),
        Some(other) => Err(format!(
            "GitHub OAuth failed ({}): {}",
            other,
            payload.error_description.unwrap_or_default()
        )),
        None => Err("Unexpected response from GitHub OAuth.".to_string()),
    }
}

#[derive(Debug, Deserialize)]
struct CreatedRepoApi {
    full_name: String,
}

pub async fn create_and_init_private_vault_repo(
    state: &AppState,
    name: String,
) -> Result<StorageRepoInitResult, String> {
    ensure_cloud_allowed(state)?;
    let clean = name.trim();
    if clean.is_empty()
        || clean.len() > 90
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(
            "Enter a valid repository name using letters, numbers, hyphens, or underscores."
                .to_string(),
        );
    }

    let token = read_github_token_cached(state)?;
    let client = github_api_client()?;
    let resp = client
        .post("https://api.github.com/user/repos")
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .json(&serde_json::json!({
            "name": clean,
            "description": "ShulkerSync Private Cloud Vault (Configs, Friends & ACL)",
            "private": true,
            "auto_init": true
        }))
        .send()
        .await
        .map_err(|e| format!("Could not create private GitHub repository: {}", e))?;

    if !resp.status().is_success() {
        return Err(github_error(resp).await);
    }

    let created: CreatedRepoApi = resp
        .json()
        .await
        .map_err(|e| format!("Could not parse created repository response: {}", e))?;

    // Give GitHub a brief moment to commit auto_init README on default branch
    tokio::time::sleep(Duration::from_millis(900)).await;
    validate_and_init_storage_repo(state, created.full_name).await
}

// ==================== Modrinth Project Details, Dependencies & Modpack CRUD ====================

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthGalleryItem {
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthDependencyInfo {
    pub project_id: String,
    pub title: String,
    pub dependency_type: String,
    pub icon_url: Option<String>,
    pub file: Option<ModrinthDownloadFile>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthProjectDetails {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub body: String,
    pub icon_url: Option<String>,
    pub downloads: u64,
    pub categories: Vec<String>,
    pub client_side: String,
    pub server_side: String,
    pub gallery: Vec<ModrinthGalleryItem>,
    pub versions: Vec<ModrinthProjectVersion>,
    pub dependencies: Vec<ModrinthDependencyInfo>,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub website_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ModrinthProjectApiResponse {
    id: String,
    slug: String,
    title: String,
    description: String,
    #[serde(default)]
    body: String,
    icon_url: Option<String>,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    client_side: String,
    #[serde(default)]
    server_side: String,
    #[serde(default)]
    gallery: Vec<ModrinthGalleryApiItem>,
}

#[derive(Debug, Deserialize)]
struct ModrinthGalleryApiItem {
    url: String,
    title: Option<String>,
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ModrinthVersionWithDepsApi {
    id: String,
    version_number: String,
    version_type: String,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    files: Vec<ModrinthFileApi>,
    #[serde(default)]
    dependencies: Vec<ModrinthDepRefApi>,
}

#[derive(Debug, Deserialize)]
struct ModrinthFileApi {
    url: String,
    filename: String,
    size: u64,
    #[serde(default)]
    primary: bool,
}

#[derive(Debug, Deserialize)]
struct ModrinthDepRefApi {
    project_id: Option<String>,
    dependency_type: String,
}

pub async fn fetch_modrinth_project_details(
    project_id: &str,
    minecraft_version: &str,
    loader: &str,
) -> Result<ModrinthProjectDetails, String> {
    validate_minecraft_version(minecraft_version)?;
    if !is_modrinth_loader(loader) {
        return Err("Unsupported mod loader".to_string());
    }
    if project_id.is_empty()
        || project_id.len() > 64
        || !project_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
    {
        return Err("Invalid Modrinth project ID".to_string());
    }

    let client = modrinth_client()?;
    let project_resp = client
        .get(format!("https://api.modrinth.com/v2/project/{}", project_id))
        .send()
        .await
        .map_err(|e| format!("Could not load Modrinth project: {}", e))?
        .error_for_status()
        .map_err(|e| format!("Modrinth project request failed: {}", e))?;
    let project: ModrinthProjectApiResponse = project_resp
        .json()
        .await
        .map_err(|e| format!("Could not parse Modrinth project: {}", e))?;

    let gv_json = serde_json::to_string(&vec![minecraft_version]).map_err(|e| e.to_string())?;
    let loader_json = serde_json::to_string(&vec![loader]).map_err(|e| e.to_string())?;

    let ver_resp = client
        .get(format!(
            "https://api.modrinth.com/v2/project/{}/version",
            project.id
        ))
        .query(&[("game_versions", gv_json.as_str()), ("loaders", loader_json.as_str())])
        .send()
        .await
        .map_err(|e| format!("Could not load Modrinth versions: {}", e))?
        .error_for_status()
        .map_err(|e| format!("Modrinth versions request failed: {}", e))?;
    let raw_versions: Vec<ModrinthVersionWithDepsApi> = ver_resp
        .json()
        .await
        .map_err(|e| format!("Could not parse Modrinth versions: {}", e))?;

    let preferred_ver = raw_versions
        .iter()
        .find(|v| v.version_type == "release")
        .or_else(|| raw_versions.first());

    let mut dependencies = Vec::new();
    if let Some(primary_ver) = preferred_ver {
        let mut seen_deps = std::collections::HashSet::new();
        for dep in &primary_ver.dependencies {
            if !matches!(dep.dependency_type.as_str(), "required" | "optional") {
                continue;
            }
            let Some(dep_pid) = dep.project_id.as_deref() else {
                continue;
            };
            if !seen_deps.insert(dep_pid.to_string()) || dependencies.len() >= 8 {
                continue;
            }
            if let Ok(d_resp) = client
                .get(format!("https://api.modrinth.com/v2/project/{}", dep_pid))
                .send()
                .await
            {
                if d_resp.status().is_success() {
                    if let Ok(d_proj) = d_resp.json::<ModrinthProjectApiResponse>().await {
                        let mut dep_file = None;
                        if let Ok(dv_resp) = client
                            .get(format!("https://api.modrinth.com/v2/project/{}/version", dep_pid))
                            .query(&[
                                ("game_versions", gv_json.as_str()),
                                ("loaders", loader_json.as_str()),
                            ])
                            .send()
                            .await
                        {
                            if dv_resp.status().is_success() {
                                if let Ok(d_vers) =
                                    dv_resp.json::<Vec<ModrinthVersionWithDepsApi>>().await
                                {
                                    if let Some(best) = d_vers
                                        .iter()
                                        .find(|v| v.version_type == "release")
                                        .or_else(|| d_vers.first())
                                    {
                                        if let Some(f) = best
                                            .files
                                            .iter()
                                            .find(|f| f.primary)
                                            .or_else(|| best.files.first())
                                        {
                                            if f.filename.to_lowercase().ends_with(".jar") {
                                                dep_file = Some(ModrinthDownloadFile {
                                                    project_id: d_proj.id.clone(),
                                                    title: d_proj.title.clone(),
                                                    version_id: best.id.clone(),
                                                    version_number: best.version_number.clone(),
                                                    file_name: f.filename.clone(),
                                                    url: f.url.clone(),
                                                    size: f.size,
                                                    client_side: d_proj.client_side.clone(),
                                                    server_side: d_proj.server_side.clone(),
                                                    loader: loader.to_string(),
                                                    source: "modrinth".to_string(),
                                                });
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        dependencies.push(ModrinthDependencyInfo {
                            project_id: d_proj.id,
                            title: d_proj.title,
                            dependency_type: dep.dependency_type.clone(),
                            icon_url: d_proj.icon_url,
                            file: dep_file,
                        });
                    }
                }
            }
        }
    }

    let versions = raw_versions
        .into_iter()
        .map(|v| ModrinthProjectVersion {
            id: v.id,
            version_number: v.version_number,
            version_type: v.version_type,
            game_versions: v.game_versions,
            loaders: v.loaders,
            files: v
                .files
                .into_iter()
                .map(|f| crate::ModrinthFile {
                    url: f.url,
                    file_name: f.filename,
                    size: f.size,
                    primary: f.primary,
                })
                .collect(),
        })
        .collect();

    let website_url = Some(format!("https://modrinth.com/mod/{}", project.slug));
    Ok(ModrinthProjectDetails {
        project_id: project.id,
        slug: project.slug,
        title: project.title,
        description: project.description,
        body: project.body,
        icon_url: project.icon_url,
        downloads: project.downloads,
        categories: project.categories,
        client_side: project.client_side,
        server_side: project.server_side,
        gallery: project
            .gallery
            .into_iter()
            .take(8)
            .map(|g| ModrinthGalleryItem {
                url: g.url,
                title: g.title,
                description: g.description,
            })
            .collect(),
        versions,
        dependencies,
        source: "modrinth".to_string(),
        website_url,
    })
}

pub fn update_modpack_metadata(
    pack_id: &str,
    name: String,
    description: Option<String>,
    icon: Option<Vec<u8>>,
) -> Result<ModpackFolderRecord, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 80 {
        return Err("Modpack name must be between 1 and 80 characters.".to_string());
    }
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, pack_id)?;
    record.name = trimmed.to_string();
    record.description = description
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let Some(bytes) = icon.as_deref() {
        validate_server_icon(bytes)?;
        std::fs::write(pack_dir.join("icon.png"), bytes)
            .map_err(|e| format!("Could not save modpack icon: {}", e))?;
        use base64::Engine as _;
        record.icon = Some(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ));
    }

    let metadata = serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?;
    std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
        .map_err(|e| format!("Could not update modpack metadata: {}", e))?;
    Ok(record)
}

pub fn duplicate_modpack(pack_id: &str) -> Result<ModpackFolderRecord, String> {
    let base_dir = modpack_base_dir()?;
    let (source_dir, source_record) = find_modpack_by_id(&base_dir, pack_id)?;
    let new_name = format!("{} (Copy)", source_record.name);
    let slug = sanitize_modpack_name(&new_name)?;
    let mut target_dir = base_dir.join(&slug);
    let mut suffix = 2;
    while target_dir.exists() {
        target_dir = base_dir.join(format!("{}-{}", slug, suffix));
        suffix += 1;
    }

    copy_dir_filtered(&source_dir, &target_dir)?;

    let mut cloned = source_record;
    cloned.id = Uuid::new_v4().to_string();
    cloned.name = new_name;
    cloned.path = target_dir.to_string_lossy().into_owned();
    cloned.created_at = Local::now();

    let metadata = serde_json::to_vec_pretty(&cloned).map_err(|e| e.to_string())?;
    std::fs::write(target_dir.join("modrinth-pack.json"), metadata)
        .map_err(|e| format!("Could not save duplicated modpack metadata: {}", e))?;
    Ok(cloned)
}

pub fn delete_modpack(pack_id: &str) -> Result<(), String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, _) = find_modpack_by_id(&base_dir, pack_id)?;
    std::fs::remove_dir_all(&pack_dir)
        .map_err(|e| format!("Could not delete modpack folder: {}", e))
}

// ==================== Full Server Sync Manifest & Modpack Apply ====================

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncedServerManifest {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub server_type: String,
    pub version: String,
    pub loader_version: String,
    pub memory_min: String,
    pub memory_max: String,
    #[serde(default)]
    pub jvm_args: Vec<String>,
    pub port: u16,
    pub max_players: u32,
    pub motd: String,
    pub online_mode: bool,
    pub view_distance: u32,
    pub simulation_distance: u32,
    #[serde(default)]
    pub properties: HashMap<String, String>,
    #[serde(default)]
    pub icon_file: Option<String>,
    #[serde(default)]
    pub players_history: Vec<String>,
    #[serde(default)]
    pub installed_mods: Vec<String>,
    pub updated_at: String,
}

fn collect_known_player_names(server_dir: &Path, extra_players: &[String]) -> Vec<String> {
    let mut set = std::collections::BTreeSet::new();
    for p in extra_players {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            set.insert(trimmed.to_string());
        }
    }
    for file_name in ["usercache.json", "ops.json", "whitelist.json"] {
        let p = server_dir.join(file_name);
        if let Ok(raw) = std::fs::read_to_string(&p) {
            if let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
                for item in arr {
                    if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                        if !name.trim().is_empty() {
                            set.insert(name.trim().to_string());
                        }
                    }
                }
            }
        }
    }
    set.into_iter().collect()
}

fn collect_installed_mod_jars(server_dir: &Path) -> Vec<String> {
    let mods_dir = server_dir.join("mods");
    let Ok(entries) = std::fs::read_dir(&mods_dir) else {
        return Vec::new();
    };
    let mut mods = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.to_lowercase().ends_with(".jar") {
            mods.push(name);
        }
    }
    mods.sort();
    mods
}

/// Writes `shulkersync/server-manifest.json` inside the server directory so Git sync
/// carries server name, full settings, player history, installed mods, and icon cover.
pub fn write_server_manifest(
    server_dir: &Path,
    config: &ServerConfig,
    live_players: &[String],
) -> Result<(), String> {
    let meta_dir = server_dir.join("shulkersync");
    std::fs::create_dir_all(&meta_dir)
        .map_err(|e| format!("Could not create shulkersync metadata dir: {}", e))?;

    let icon_file = if server_dir.join("server-icon.png").is_file() {
        Some("server-icon.png".to_string())
    } else {
        config.icon.clone()
    };

    let manifest = SyncedServerManifest {
        schema_version: 1,
        id: config.id.clone(),
        name: config.name.clone(),
        description: config.description.clone(),
        server_type: config.r#type.clone(),
        version: config.version.clone(),
        loader_version: config.loader_version.clone().unwrap_or_default(),
        memory_min: config.memory_min.clone(),
        memory_max: config.memory_max.clone(),
        jvm_args: config.jvm_args.clone(),
        port: config.port,
        max_players: config.max_players,
        motd: config.motd.clone(),
        online_mode: config.online_mode,
        view_distance: config.view_distance,
        simulation_distance: config.simulation_distance,
        properties: config.properties.clone(),
        icon_file,
        players_history: collect_known_player_names(server_dir, live_players),
        installed_mods: collect_installed_mod_jars(server_dir),
        updated_at: Local::now().to_rfc3339(),
    };

    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    std::fs::write(meta_dir.join("server-manifest.json"), bytes)
        .map_err(|e| format!("Could not write server-manifest.json: {}", e))?;
    Ok(())
}

/// Reads `shulkersync/server-manifest.json` after a Git pull/clone and merges
/// synced name, settings, properties, and cover icon into the local ServerConfig.
pub fn apply_server_manifest_to_config(server_dir: &Path, config: &mut ServerConfig) -> bool {
    let manifest_path = server_dir.join("shulkersync").join("server-manifest.json");
    let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
        if server_dir.join("server-icon.png").is_file() && config.icon.is_none() {
            config.icon = Some("server-icon.png".to_string());
            return true;
        }
        return false;
    };
    let Ok(manifest) = serde_json::from_str::<SyncedServerManifest>(&raw) else {
        return false;
    };

    // Never overwrite this server's name or settings with a manifest belonging to a different server!
    if !manifest.id.trim().is_empty() && manifest.id.trim() != config.id.trim() {
        return false;
    }

    if !manifest.name.trim().is_empty() {
        config.name = manifest.name;
    }
    if manifest.description.is_some() {
        config.description = manifest.description;
    }
    if !manifest.server_type.trim().is_empty() {
        config.r#type = manifest.server_type;
    }
    if !manifest.version.trim().is_empty() {
        config.version = manifest.version;
    }
    if !manifest.loader_version.trim().is_empty() {
        config.loader_version = Some(manifest.loader_version);
    }
    if !manifest.memory_min.trim().is_empty() {
        config.memory_min = manifest.memory_min;
    }
    if !manifest.memory_max.trim().is_empty() {
        config.memory_max = manifest.memory_max;
    }
    if !manifest.jvm_args.is_empty() {
        config.jvm_args = manifest.jvm_args;
    }
    config.port = manifest.port;
    config.max_players = manifest.max_players;
    config.motd = manifest.motd;
    config.online_mode = manifest.online_mode;
    config.view_distance = manifest.view_distance;
    config.simulation_distance = manifest.simulation_distance;
    if !manifest.properties.is_empty() {
        config.properties = manifest.properties;
    }
    if server_dir.join("server-icon.png").is_file() {
        config.icon = Some("server-icon.png".to_string());
    } else if manifest.icon_file.is_some() {
        config.icon = manifest.icon_file;
    }
    config.updated_at = Local::now();
    true
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ApplyModpackResult {
    pub copied: usize,
    pub skipped_client_only: usize,
    pub skipped_names: Vec<String>,
    #[serde(default)]
    pub removed_client_only: usize,
    #[serde(default)]
    pub removed_names: Vec<String>,
    #[serde(default)]
    pub replaced_stale: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClientModPurgeResult {
    pub removed_count: usize,
    pub removed_names: Vec<String>,
    pub removed_files: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct JarModInfo {
    pub sha1: String,
    pub file_name: String,
    pub size: u64,
    pub mod_id: Option<String>,
    pub name: String,
    pub version: String,
    pub client_side: String,
    pub server_side: String,
    pub is_client_only: bool,
}

fn known_client_only_mod_id(mod_id: &str) -> bool {
    let lower = mod_id.trim().to_lowercase();
    matches!(
        lower.as_str(),
        "sodium"
            | "iris"
            | "oculus"
            | "optifine"
            | "modmenu"
            | "xaerominimap"
            | "xaeroworldmap"
            | "lambdynamiclights"
            | "ryoamiclights"
            | "dynamiclights"
            | "entity_texture_features"
            | "entity_model_features"
            | "immediatelyfast"
            | "reeses-sodium-options"
            | "reeses_sodium_options"
            | "sodium-extra"
            | "sodiumextra"
            | "sodiumoptionsapi"
            | "continuity"
            | "zoomify"
            | "ok_zoomer"
            | "wi_zoom"
            | "logical_zoom"
            | "sound_physics_remastered"
            | "presencefootsteps"
            | "firstperson"
            | "notenoughanimations"
            | "skinlayers3d"
            | "3dskinlayers"
            | "freecam"
            | "litematica"
            | "minihud"
            | "tweakeroo"
            | "itemscroller"
            | "malilib"
            | "rubidium"
            | "embeddium"
            | "embeddium_extra"
            | "textrues_embeddium_options"
            | "indium"
            | "ebe"
            | "enhancedblockentities"
            | "dynamic_fps"
            | "dynamicfps"
            | "cullleaves"
            | "moreculling"
            | "entityculling"
            | "blur"
            | "cherishedworlds"
            | "controlling"
            | "mousetweaks"
            | "inventoryprofilesnext"
            | "shulkerboxtooltip"
            | "legendarytooltips"
            | "chat_heads"
            | "chatheads"
            | "eatinganimationid"
            | "visuality"
            | "falling_leaves"
            | "fallingleaves"
            | "ambientsounds"
            | "betterf3"
            | "fancymenu"
            | "drippyloadingscreen"
            | "konkrete"
            | "melody"
            | "citresewn"
            | "animatica"
            | "capes"
            | "waveycapes"
            | "ears"
            | "detailab"
            | "neat"
            | "torohealth"
            | "betterthirdperson"
            | "shouldersurfing"
            | "cameraoverhaul"
            | "camera_utils"
            | "borderlessmining"
            | "fabrishot"
            | "screenshot_to_clipboard"
            | "fpsreducer"
            | "boostedbrightness"
            | "gammautils"
            | "fullbright"
            | "replaymod"
            | "flashback"
            | "worldeditcui"
            | "bobby"
            | "voxy"
            | "nvidium"
            | "vulkanmod"
            | "advancementplaques"
            | "itemborders"
            | "equipmentcompare"
            | "make_bubbles_pop"
            | "particular"
            | "subtle_effects"
            | "explosiveenhancement"
            | "status_effect_bars"
            | "raised"
            | "smoothboot"
            | "lazydfu"
            | "exordium"
            | "polytone"
            | "morechathistory"
            | "modelfix"
            | "language_reload"
            | "rrls"
            | "iceberg"
            | "prism"
    )
}

fn known_client_only_filename(file_name: &str) -> bool {
    let lower = file_name.trim().to_lowercase();
    let base = lower
        .trim_end_matches(".disabled")
        .trim_end_matches(".jar");
    const PREFIXES: &[&str] = &[
        "sodium-",
        "sodium+",
        "iris-",
        "oculus-",
        "optifine_",
        "optifine-",
        "modmenu-",
        "embeddium-",
        "rubidium-",
        "indium-",
        "xaerominimap",
        "xaero_minimap",
        "xaeroworldmap",
        "xaero_worldmap",
        "lambdynamiclights",
        "entity_texture_features",
        "entity_model_features",
        "immediatelyfast-",
        "reeses_sodium_options",
        "sodium-extra",
        "continuity-",
        "zoomify-",
        "ok_zoomer",
        "dynamic-fps",
        "dynamicfps",
        "entityculling",
        "moreculling",
        "litematica-",
        "minihud-",
        "tweakeroo-",
        "itemscroller-",
        "fancymenu",
        "drippyloadingscreen",
        "replaymod",
        "flashback-",
        "nvidium-",
        "vulkanmod-",
        "bobby-",
        "voxy-",
        "mousetweaks-",
        "controlling-",
        "betterf3-",
        "chat_heads-",
        "notenoughanimations",
        "3dskinlayers",
        "skinlayers3d",
        "waveycapes",
        "firstperson-",
    ];
    PREFIXES.iter().any(|p| base.starts_with(p))
}

fn mixin_configs_are_client_only(
    archive: &mut zip::ZipArchive<std::fs::File>,
    mixins_val: Option<&serde_json::Value>,
) -> bool {
    let Some(arr) = mixins_val.and_then(|v| v.as_array()) else {
        return true;
    };
    if arr.is_empty() {
        return true;
    }
    let mut saw_any = false;
    for item in arr {
        let (cfg_name, explicit_env) = if let Some(s) = item.as_str() {
            (s, None)
        } else if let Some(obj) = item.as_object() {
            let cfg = obj.get("config").and_then(|v| v.as_str()).unwrap_or("");
            let env = obj.get("environment").and_then(|v| v.as_str());
            (cfg, env)
        } else {
            continue;
        };
        if let Some(env) = explicit_env {
            if env.eq_ignore_ascii_case("client") {
                saw_any = true;
                continue;
            }
            return false;
        }
        if cfg_name.is_empty() {
            continue;
        }
        let Ok(mut entry) = archive.by_name(cfg_name) else {
            return false;
        };
        let mut raw = String::new();
        if std::io::Read::read_to_string(&mut entry, &mut raw).is_err() {
            return false;
        }
        let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return false;
        };
        let common_empty = json
            .get("mixins")
            .and_then(|v| v.as_array())
            .map(|a| a.is_empty())
            .unwrap_or(true);
        let server_empty = json
            .get("server")
            .and_then(|v| v.as_array())
            .map(|a| a.is_empty())
            .unwrap_or(true);
        let has_client = json
            .get("client")
            .and_then(|v| v.as_array())
            .is_some_and(|a| !a.is_empty());
        if !common_empty || !server_empty || !has_client {
            return false;
        }
        saw_any = true;
    }
    saw_any
}

fn compute_file_sha1(path: &Path) -> String {
    use sha1::{Digest, Sha1};
    let Ok(bytes) = std::fs::read(path) else {
        return String::new();
    };
    let mut hasher = Sha1::new();
    hasher.update(&bytes);
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{:02x}", b)).collect()
}

fn clean_mod_name_from_filename(file_name: &str) -> String {
    let base = file_name
        .trim_end_matches(".disabled")
        .trim_end_matches(".jar");
    let cleaned = base.replace(['_', '+'], " ");
    cleaned.trim().to_string()
}

/// Inspects a local `.jar` mod file (Fabric, Quilt, Forge, NeoForge, legacy mcmod.info)
/// to extract its real name, version, modId, SHA-1 hash, and client/server side compatibility.
pub fn inspect_jar_metadata(jar_path: &Path) -> JarModInfo {
    let file_name = jar_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown.jar")
        .trim_end_matches(".disabled")
        .to_string();
    let size = jar_path.metadata().map(|m| m.len()).unwrap_or(0);
    let sha1 = compute_file_sha1(jar_path);

    let mut mod_id: Option<String> = None;
    let mut name = clean_mod_name_from_filename(&file_name);
    let mut version = String::new();
    let mut client_side = "optional".to_string();
    let mut server_side = "optional".to_string();
    let mut is_client_only = false;

    let read_zip_text = |archive: &mut zip::ZipArchive<std::fs::File>, entry_name: &str| -> Option<String> {
        let mut entry = archive.by_name(entry_name).ok()?;
        let mut raw = String::new();
        std::io::Read::read_to_string(&mut entry, &mut raw).ok()?;
        Some(raw)
    };

    if let Ok(file) = std::fs::File::open(jar_path) {
        if let Ok(mut archive) = zip::ZipArchive::new(file) {
            // 1. Fabric (`fabric.mod.json`)
            if let Some(raw) = read_zip_text(&mut archive, "fabric.mod.json") {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(id) = json.get("id").and_then(|v| v.as_str()) {
                        mod_id = Some(id.to_string());
                    }
                    if let Some(n) = json.get("name").and_then(|v| v.as_str()) {
                        if !n.trim().is_empty() {
                            name = n.trim().to_string();
                        }
                    }
                    if let Some(v) = json.get("version").and_then(|v| v.as_str()) {
                        version = v.trim().to_string();
                    }
                    if let Some(env) = json.get("environment").and_then(|v| v.as_str()) {
                        match env.to_lowercase().as_str() {
                            "client" => {
                                is_client_only = true;
                                client_side = "required".to_string();
                                server_side = "unsupported".to_string();
                            }
                            "server" => {
                                client_side = "unsupported".to_string();
                                server_side = "required".to_string();
                            }
                            _ => {}
                        }
                    }
                    // Heuristic: Fabric mod with ONLY client/modmenu entrypoints and no common/server mixins
                    if !is_client_only && server_side != "required" {
                        if let Some(eps) = json.get("entrypoints").and_then(|v| v.as_object()) {
                            let has_client_ep = eps
                                .get("client")
                                .and_then(|v| v.as_array())
                                .is_some_and(|a| !a.is_empty())
                                || eps
                                    .get("modmenu")
                                    .and_then(|v| v.as_array())
                                    .is_some_and(|a| !a.is_empty());
                            let has_common_or_server_ep = ["main", "server", "preLaunch"]
                                .iter()
                                .any(|k| {
                                    eps.get(*k)
                                        .and_then(|v| v.as_array())
                                        .is_some_and(|a| !a.is_empty())
                                });
                            if has_client_ep
                                && !has_common_or_server_ep
                                && mixin_configs_are_client_only(&mut archive, json.get("mixins"))
                            {
                                is_client_only = true;
                                client_side = "required".to_string();
                                server_side = "unsupported".to_string();
                            }
                        }
                    }
                }
            }
            // 2. Quilt (`quilt.mod.json`)
            else if let Some(raw) = read_zip_text(&mut archive, "quilt.mod.json") {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(id) = json.pointer("/quilt_loader/id").and_then(|v| v.as_str()) {
                        mod_id = Some(id.to_string());
                    }
                    if let Some(n) = json.pointer("/quilt_loader/metadata/name").and_then(|v| v.as_str()) {
                        if !n.trim().is_empty() {
                            name = n.trim().to_string();
                        }
                    }
                    if let Some(v) = json.pointer("/quilt_loader/version").and_then(|v| v.as_str()) {
                        version = v.trim().to_string();
                    }
                    if let Some(env) = json.pointer("/minecraft/environment").and_then(|v| v.as_str()) {
                        if env.eq_ignore_ascii_case("client") {
                            is_client_only = true;
                            client_side = "required".to_string();
                            server_side = "unsupported".to_string();
                        }
                    }
                    if !is_client_only {
                        if let Some(eps) = json.pointer("/quilt_loader/entrypoints").and_then(|v| v.as_object()) {
                            let has_client_ep = eps
                                .get("client_init")
                                .and_then(|v| v.as_array())
                                .is_some_and(|a| !a.is_empty());
                            let has_common_ep = ["init", "server_init"].iter().any(|k| {
                                eps.get(*k)
                                    .and_then(|v| v.as_array())
                                    .is_some_and(|a| !a.is_empty())
                            });
                            if has_client_ep
                                && !has_common_ep
                                && mixin_configs_are_client_only(&mut archive, json.get("mixin"))
                            {
                                is_client_only = true;
                                client_side = "required".to_string();
                                server_side = "unsupported".to_string();
                            }
                        }
                    }
                }
            }
            // 3. NeoForge / Forge (`META-INF/neoforge.mods.toml` or `META-INF/mods.toml`)
            else if let Some(raw) = read_zip_text(&mut archive, "META-INF/neoforge.mods.toml")
                .or_else(|| read_zip_text(&mut archive, "META-INF/mods.toml"))
            {
                let id_re = regex::Regex::new(r#"(?m)^\s*modId\s*=\s*"([^"]+)""#).ok();
                let name_re = regex::Regex::new(r#"(?m)^\s*displayName\s*=\s*"([^"]+)""#).ok();
                let ver_re = regex::Regex::new(r#"(?m)^\s*version\s*=\s*"([^"]+)""#).ok();
                let client_only_re = regex::Regex::new(r#"(?mi)^\s*clientSideOnly\s*=\s*true"#).ok();
                let display_test_re = regex::Regex::new(r#"(?mi)displayTest\s*=\s*"(?:IGNORE_ALL_VERSION|NONE)""#).ok();
                let side_client_re = regex::Regex::new(r#"(?mi)side\s*=\s*"CLIENT""#).ok();

                if let Some(cap) = id_re.and_then(|r| r.captures(&raw)) {
                    mod_id = Some(cap[1].to_string());
                }
                if let Some(cap) = name_re.and_then(|r| r.captures(&raw)) {
                    let dn = cap[1].trim();
                    if !dn.is_empty() {
                        name = dn.to_string();
                    }
                }
                if let Some(cap) = ver_re.and_then(|r| r.captures(&raw)) {
                    let v = cap[1].trim();
                    if !v.contains("${") {
                        version = v.to_string();
                    }
                }
                if client_only_re.is_some_and(|r| r.is_match(&raw)) {
                    is_client_only = true;
                    client_side = "required".to_string();
                    server_side = "unsupported".to_string();
                } else if display_test_re.is_some_and(|r| r.is_match(&raw))
                    && side_client_re.is_some_and(|r| r.is_match(&raw))
                {
                    is_client_only = true;
                    client_side = "required".to_string();
                    server_side = "unsupported".to_string();
                }
            }
            // 4. Legacy Forge (`mcmod.info`)
            else if let Some(raw) = read_zip_text(&mut archive, "mcmod.info") {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                    let first = json
                        .as_array()
                        .and_then(|a| a.first())
                        .or_else(|| json.get("modList").and_then(|v| v.as_array()).and_then(|a| a.first()));
                    if let Some(item) = first {
                        if let Some(id) = item.get("modid").and_then(|v| v.as_str()) {
                            mod_id = Some(id.to_string());
                        }
                        if let Some(n) = item.get("name").and_then(|v| v.as_str()) {
                            if !n.trim().is_empty() {
                                name = n.trim().to_string();
                            }
                        }
                        if let Some(v) = item.get("version").and_then(|v| v.as_str()) {
                            version = v.trim().to_string();
                        }
                    }
                }
            }
        }
    }

    if !is_client_only {
        if let Some(ref id) = mod_id {
            if known_client_only_mod_id(id) {
                is_client_only = true;
                client_side = "required".to_string();
                server_side = "unsupported".to_string();
            }
        } else if known_client_only_filename(&file_name) {
            is_client_only = true;
            client_side = "required".to_string();
            server_side = "unsupported".to_string();
        }
    }

    JarModInfo {
        sha1,
        file_name,
        size,
        mod_id,
        name,
        version,
        client_side,
        server_side,
        is_client_only,
    }
}

/// Identifies a batch of `.jar` files via Modrinth's SHA-1 hash API (`/v2/version_files` + `/v2/projects`),
/// falling back cleanly to local `.jar` metadata (`fabric.mod.json` / `mods.toml`) for private/custom mods.
pub async fn identify_jars_with_modrinth(
    jar_paths: &[PathBuf],
    loader_hint: &str,
) -> Vec<crate::ModpackModRecord> {
    let local_infos: Vec<JarModInfo> = jar_paths.iter().map(|p| inspect_jar_metadata(p)).collect();
    let hashes: Vec<String> = local_infos
        .iter()
        .filter(|i| !i.sha1.is_empty())
        .map(|i| i.sha1.clone())
        .collect();

    let mut mr_versions: HashMap<String, serde_json::Value> = HashMap::new();
    let mut mr_projects: HashMap<String, serde_json::Value> = HashMap::new();

    if !hashes.is_empty() {
        if let Ok(client) = modrinth_client() {
            if let Ok(resp) = client
                .post("https://api.modrinth.com/v2/version_files")
                .json(&serde_json::json!({
                    "hashes": hashes,
                    "algorithm": "sha1"
                }))
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(map) = resp.json::<HashMap<String, serde_json::Value>>().await {
                        mr_versions = map;
                    }
                }
            }

            let project_ids: Vec<String> = mr_versions
                .values()
                .filter_map(|v| v.get("project_id").and_then(|p| p.as_str()).map(|s| s.to_string()))
                .collect::<std::collections::HashSet<_>>()
                .into_iter()
                .collect();

            if !project_ids.is_empty() {
                if let Ok(ids_json) = serde_json::to_string(&project_ids) {
                    if let Ok(resp) = client
                        .get("https://api.modrinth.com/v2/projects")
                        .query(&[("ids", ids_json)])
                        .send()
                        .await
                    {
                        if resp.status().is_success() {
                            if let Ok(list) = resp.json::<Vec<serde_json::Value>>().await {
                                for proj in list {
                                    if let Some(pid) = proj.get("id").and_then(|v| v.as_str()) {
                                        mr_projects.insert(pid.to_string(), proj);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    local_infos
        .into_iter()
        .map(|info| {
            if let Some(ver) = mr_versions.get(&info.sha1) {
                let project_id = ver
                    .get("project_id")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string();
                let version_id = ver
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string();
                let version_number = ver
                    .get("version_number")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| info.version.clone());
                let url = ver
                    .get("files")
                    .and_then(|f| f.as_array())
                    .and_then(|arr| {
                        arr.iter()
                            .find(|item| {
                                item.get("hashes")
                                    .and_then(|h| h.get("sha1"))
                                    .and_then(|s| s.as_str())
                                    == Some(info.sha1.as_str())
                            })
                            .or_else(|| arr.first())
                    })
                    .and_then(|f| f.get("url"))
                    .and_then(|u| u.as_str())
                    .unwrap_or_default()
                    .to_string();

                let proj = mr_projects.get(&project_id);
                let title = proj
                    .and_then(|p| p.get("title"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| info.name.clone());
                let client_side = proj
                    .and_then(|p| p.get("client_side"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| info.client_side.clone());
                let server_side = proj
                    .and_then(|p| p.get("server_side"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| info.server_side.clone());

                crate::ModpackModRecord {
                    project_id,
                    title,
                    version_id,
                    version_number,
                    file_name: info.file_name,
                    url,
                    size: info.size,
                    client_side,
                    server_side,
                    loader: loader_hint.to_string(),
                    source: "modrinth".to_string(),
                }
            } else {
                let short_hash: String = info.sha1.chars().take(10).collect();
                let custom_id = if let Some(ref mid) = info.mod_id {
                    format!("custom:{}", mid)
                } else {
                    format!("custom:{}", short_hash)
                };
                crate::ModpackModRecord {
                    project_id: custom_id,
                    title: info.name,
                    version_id: short_hash,
                    version_number: if info.version.is_empty() {
                        "custom".to_string()
                    } else {
                        info.version
                    },
                    file_name: info.file_name,
                    url: String::new(),
                    size: info.size,
                    client_side: info.client_side,
                    server_side: info.server_side,
                    loader: loader_hint.to_string(),
                    source: "custom".to_string(),
                }
            }
        })
        .collect()
}

/// Scans `<server_dir>/mods` and permanently removes any client-only `.jar` mods
/// detected via optional modpack metadata, JAR internals (`fabric.mod.json` / `quilt.mod.json` / `mods.toml`),
/// or known client-only mod IDs/filename prefixes.
pub fn purge_client_only_mods_in_dir(
    server_dir: &Path,
    pack_meta: Option<&[crate::ModpackModRecord]>,
) -> ClientModPurgeResult {
    let mods_dir = server_dir.join("mods");
    if !mods_dir.is_dir() {
        return ClientModPurgeResult {
            removed_count: 0,
            removed_names: Vec::new(),
            removed_files: Vec::new(),
        };
    }

    let mut meta_by_file: HashMap<String, &crate::ModpackModRecord> = HashMap::new();
    if let Some(list) = pack_meta {
        for m in list {
            meta_by_file.insert(m.file_name.to_lowercase(), m);
        }
    }

    let mut removed_names = Vec::new();
    let mut removed_files = Vec::new();

    if let Ok(entries) = std::fs::read_dir(&mods_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.to_lowercase().ends_with(".jar") {
                continue;
            }

            let mut should_remove = false;
            let mut display_name = name.clone();

            if let Some(meta) = meta_by_file.get(&name.to_lowercase()) {
                if meta.server_side.eq_ignore_ascii_case("unsupported") {
                    should_remove = true;
                    if !meta.title.trim().is_empty() {
                        display_name = meta.title.clone();
                    }
                }
            }

            if !should_remove {
                let info = inspect_jar_metadata(&path);
                if info.is_client_only {
                    should_remove = true;
                    if !info.name.trim().is_empty() {
                        display_name = info.name;
                    }
                }
            }

            if should_remove && std::fs::remove_file(&path).is_ok() {
                removed_names.push(display_name);
                removed_files.push(name);
            }
        }
    }

    ClientModPurgeResult {
        removed_count: removed_files.len(),
        removed_names,
        removed_files,
    }
}

/// Copies all enabled SERVER-COMPATIBLE `.jar` files from a local modpack into `<server_dir>/mods`,
/// automatically skipping client-only mods and purging any client-only (and optionally stale) mods
/// already present in the server's `mods/` folder.
pub fn apply_modpack_to_server(
    pack_id: &str,
    server_dir: &Path,
    clean_existing: bool,
) -> Result<ApplyModpackResult, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, record) = find_modpack_by_id(&base_dir, pack_id)?;
    apply_modpack_dir_to_server(&pack_dir, &record, server_dir, clean_existing)
}

pub(crate) fn apply_modpack_dir_to_server(
    pack_dir: &Path,
    record: &crate::ModpackFolderRecord,
    server_dir: &Path,
    clean_existing: bool,
) -> Result<ApplyModpackResult, String> {
    let src_mods = pack_dir.join("mods");
    if !src_mods.is_dir() {
        return Err("This modpack has no downloaded mods yet.".to_string());
    }
    let dst_mods = server_dir.join("mods");
    std::fs::create_dir_all(&dst_mods)
        .map_err(|e| format!("Could not create server mods folder: {}", e))?;

    let mut meta_by_file: HashMap<String, &crate::ModpackModRecord> = HashMap::new();
    for m in &record.mods {
        meta_by_file.insert(m.file_name.to_lowercase(), m);
    }

    // First pass: determine server-compatible JARs from the modpack
    let mut to_copy: Vec<(String, PathBuf)> = Vec::new();
    let mut skipped_names: Vec<String> = Vec::new();
    for entry in std::fs::read_dir(&src_mods)
        .map_err(|e| format!("Could not read modpack mods folder: {}", e))?
    {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.to_lowercase().ends_with(".jar") {
            continue;
        }

        // 1. Check Modrinth / CurseForge / manifest server_side metadata
        if let Some(meta) = meta_by_file.get(&name.to_lowercase()) {
            if meta.server_side.eq_ignore_ascii_case("unsupported") {
                skipped_names.push(if meta.title.is_empty() { name } else { meta.title.clone() });
                continue;
            }
        }

        // 2. Inspect the JAR itself (`fabric.mod.json` / `quilt.mod.json` / `mods.toml` / known client-only IDs)
        let jar_info = inspect_jar_metadata(&path);
        if jar_info.is_client_only {
            skipped_names.push(if jar_info.name.is_empty() { name } else { jar_info.name });
            continue;
        }

        to_copy.push((name, path));
    }

    let allowed_lower: std::collections::HashSet<String> =
        to_copy.iter().map(|(n, _)| n.to_lowercase()).collect();

    // Always purge existing client-only mods first so we can report them cleanly
    let pre_purge = purge_client_only_mods_in_dir(server_dir, Some(&record.mods));

    // Optionally remove stale server JARs that no longer belong to this modpack
    let mut replaced_stale = 0usize;
    if clean_existing {
        if let Ok(entries) = std::fs::read_dir(&dst_mods) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.to_lowercase().ends_with(".jar") && !allowed_lower.contains(&name.to_lowercase()) {
                    if std::fs::remove_file(&p).is_ok() {
                        replaced_stale += 1;
                    }
                }
            }
        }
    }

    let mut copied = 0usize;
    for (name, path) in &to_copy {
        std::fs::copy(path, dst_mods.join(name))
            .map_err(|e| format!("Could not copy {}: {}", name, e))?;
        copied += 1;
    }

    // Final safety sweep: guarantee zero client-only mods remain in `<server_dir>/mods`
    let post_purge = purge_client_only_mods_in_dir(server_dir, Some(&record.mods));
    let mut removed_names = pre_purge.removed_names;
    removed_names.extend(post_purge.removed_names);
    let removed_client_only = pre_purge.removed_count + post_purge.removed_count;

    // Record applied modpack marker on the server
    let marker = serde_json::json!({
        "packId": record.id,
        "packName": record.name,
        "minecraftVersion": record.minecraft_version,
        "loader": record.loader,
        "appliedAt": Local::now().to_rfc3339(),
        "copied": copied,
        "skippedClientOnly": skipped_names.len(),
        "removedClientOnly": removed_client_only,
    });
    if let Ok(bytes) = serde_json::to_vec_pretty(&marker) {
        let _ = std::fs::write(server_dir.join(".shulkersync-modpack.json"), bytes);
    }

    Ok(ApplyModpackResult {
        copied,
        skipped_client_only: skipped_names.len(),
        skipped_names,
        removed_client_only,
        removed_names,
        replaced_stale,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_minecraft_versions_to_required_java_major() {
        assert_eq!(required_java_major_for_mc("26.4"), 25);
        assert_eq!(required_java_major_for_mc("26.1"), 25);
        assert_eq!(required_java_major_for_mc("1.21.4"), 21);
        assert_eq!(required_java_major_for_mc("1.20.5"), 21);
        assert_eq!(required_java_major_for_mc("1.20.4"), 17);
        assert_eq!(required_java_major_for_mc("1.18.2"), 17);
        assert_eq!(required_java_major_for_mc("1.16.5"), 8);
        assert_eq!(normalize_jvm_memory_arg("1.5G", "1G"), "1536M");
        assert_eq!(normalize_jvm_memory_arg("5G", "2G"), "5G");
    }

    #[test]
    fn parses_nbt_inventory_slots_for_pre_and_post_1_20_5() {
        let sample = r#"{Health: 19.5f, foodLevel: 18, XpLevel: 7, playerGameType: 1, Inventory: [{Slot: 0b, count: 1, id: "minecraft:diamond_sword"}, {Slot: 9b, Count: 32b, id: "minecraft:cooked_beef"}]}"#;
        let items = parse_nbt_inventory(sample);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].slot, 0);
        assert_eq!(items[0].display_name, "Diamond Sword");
        assert_eq!(items[0].count, 1);
        assert_eq!(items[1].slot, 9);
        assert_eq!(items[1].display_name, "Cooked Beef");
        assert_eq!(items[1].count, 32);
    }

    #[test]
    fn detects_common_server_crash_causes() {
        let (eula_reason, _) = analyze_server_crash(
            &["[Server thread/INFO]: You need to agree to the EULA in order to run the server.".to_string()],
            Some(0),
            None,
        );
        assert!(eula_reason.contains("EULA"));

        let (port_reason, _) = analyze_server_crash(
            &["[Server thread/WARN]: **** FAILED TO BIND TO PORT!".to_string()],
            Some(1),
            None,
        );
        assert!(port_reason.contains("Port"));
    }

    #[test]
    fn select_best_java_picks_exact_major_for_every_mc_era() {
        let installs = vec![
            JavaInstallation {
                path: "C:\\Java\\jdk-25\\bin\\java.exe".to_string(),
                version: "25.0.1".to_string(),
                vendor: "Eclipse Adoptium".to_string(),
                architecture: "x64".to_string(),
                is_default: true,
            },
            JavaInstallation {
                path: "C:\\Java\\jdk-21\\bin\\java.exe".to_string(),
                version: "21.0.5".to_string(),
                vendor: "Eclipse Adoptium".to_string(),
                architecture: "x64".to_string(),
                is_default: false,
            },
            JavaInstallation {
                path: "C:\\Java\\jdk-17\\bin\\java.exe".to_string(),
                version: "17.0.13".to_string(),
                vendor: "Eclipse Adoptium".to_string(),
                architecture: "x64".to_string(),
                is_default: false,
            },
            JavaInstallation {
                path: "C:\\Java\\jdk-8\\bin\\java.exe".to_string(),
                version: "1.8.0_432".to_string(),
                vendor: "Eclipse Adoptium".to_string(),
                architecture: "x64".to_string(),
                is_default: false,
            },
        ];

        assert!(select_best_java(&installs, "1.16.5", None, "21", true).0.contains("jdk-8"));
        assert!(select_best_java(&installs, "1.20.1", None, "25", true).0.contains("jdk-17"));
        assert!(select_best_java(&installs, "1.21.4", None, "17", true).0.contains("jdk-21"));
        assert!(select_best_java(&installs, "26.1", None, "21", true).0.contains("jdk-25"));
    }

    #[test]
    fn select_best_java_respects_manual_override_when_auto_detect_disabled() {
        let installs = vec![
            JavaInstallation {
                path: "C:\\Java\\jdk-21\\bin\\java.exe".to_string(),
                version: "21.0.5".to_string(),
                vendor: "Eclipse Adoptium".to_string(),
                architecture: "x64".to_string(),
                is_default: true,
            },
            JavaInstallation {
                path: "C:\\Java\\jdk-17\\bin\\java.exe".to_string(),
                version: "17.0.13".to_string(),
                vendor: "Eclipse Adoptium".to_string(),
                architecture: "x64".to_string(),
                is_default: false,
            },
        ];

        let (chosen, _) = select_best_java(&installs, "1.21.4", None, "17", false);
        assert!(chosen.contains("jdk-17"));
    }

    #[test]
    fn inspect_jar_metadata_detects_client_only_fabric_and_forge_mods() {
        use std::io::Write;
        let tmp_dir = std::env::temp_dir().join(format!("shulker-jar-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let fabric_jar = tmp_dir.join("test-client-fabric.jar");
        {
            let file = std::fs::File::create(&fabric_jar).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("fabric.mod.json", zip::write::FileOptions::default()).unwrap();
            zip.write_all(br#"{"id":"myclientmod","name":"My Client Mod","version":"1.2.3","environment":"client"}"#).unwrap();
            zip.finish().unwrap();
        }
        let f_info = inspect_jar_metadata(&fabric_jar);
        assert!(f_info.is_client_only);
        assert_eq!(f_info.server_side, "unsupported");
        assert_eq!(f_info.name, "My Client Mod");

        let forge_jar = tmp_dir.join("test-client-forge.jar");
        {
            let file = std::fs::File::create(&forge_jar).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("META-INF/mods.toml", zip::write::FileOptions::default()).unwrap();
            zip.write_all(br#"modId="clientforge"
displayName="Client Forge Mod"
version="2.0.0"
clientSideOnly=true
"#).unwrap();
            zip.finish().unwrap();
        }
        let fg_info = inspect_jar_metadata(&forge_jar);
        assert!(fg_info.is_client_only);
        assert_eq!(fg_info.name, "Client Forge Mod");

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn suggest_crash_fixes_handles_eula_java_port_oom_and_client_mods() {
        let eula = suggest_crash_fixes(
            &["You need to agree to the EULA in order to run the server.".to_string()],
            None,
            25566,
        );
        assert!(eula.iter().any(|f| f.kind == "accept_eula"));

        let java = suggest_crash_fixes(
            &["java.lang.UnsupportedClassVersionError: compiled by a more recent version of the Java Runtime (class file version 65.0)".to_string()],
            None,
            25566,
        );
        assert!(java.iter().any(|f| f.kind == "install_java" && f.value.as_deref() == Some("21")));

        let port = suggest_crash_fixes(
            &["FAILED TO BIND TO PORT!".to_string()],
            None,
            25567,
        );
        assert!(port.iter().any(|f| f.kind == "switch_port" && f.value.as_deref() == Some("25567")));

        let oom = suggest_crash_fixes(
            &["java.lang.OutOfMemoryError: Java heap space".to_string()],
            None,
            25566,
        );
        assert!(oom.iter().any(|f| f.kind == "increase_ram"));
    }

    #[test]
    fn inspect_jar_metadata_detects_fabric_client_only_entrypoints_without_environment() {
        use std::io::Write;
        let tmp_dir = std::env::temp_dir().join(format!("shulker-ep-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let jar_path = tmp_dir.join("hud-helper.jar");
        {
            let file = std::fs::File::create(&jar_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("fabric.mod.json", zip::write::FileOptions::default()).unwrap();
            zip.write_all(
                br#"{"id":"hudhelper","name":"HUD Helper","version":"1.0.0","entrypoints":{"client":["dev.example.HudClient"]},"mixins":["hudhelper.mixins.json"]}"#,
            )
            .unwrap();
            zip.start_file("hudhelper.mixins.json", zip::write::FileOptions::default()).unwrap();
            zip.write_all(br#"{"client":["HudMixin"],"mixins":[]}"#).unwrap();
            zip.finish().unwrap();
        }
        let info = inspect_jar_metadata(&jar_path);
        assert!(info.is_client_only);
        assert_eq!(info.server_side, "unsupported");

        // Ensure purge removes client-only JAR and preserves server-safe JAR
        let srv_mods = tmp_dir.join("mods");
        std::fs::create_dir_all(&srv_mods).unwrap();
        std::fs::copy(&jar_path, srv_mods.join("hud-helper.jar")).unwrap();
        let common_jar = srv_mods.join("my-content-mod.jar");
        {
            let file = std::fs::File::create(&common_jar).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("fabric.mod.json", zip::write::FileOptions::default()).unwrap();
            zip.write_all(
                br#"{"id":"mycontent","name":"My Content Mod","version":"1.0.0","environment":"*","entrypoints":{"main":["dev.example.Main"]}}"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }

        let purge = purge_client_only_mods_in_dir(&tmp_dir, None);
        assert_eq!(purge.removed_count, 1);
        assert!(!srv_mods.join("hud-helper.jar").exists());
        assert!(srv_mods.join("my-content-mod.jar").is_file());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn apply_modpack_to_server_skips_and_purges_client_only_mods() {
        use std::io::Write;
        let tmp_dir = std::env::temp_dir().join(format!("shulker-apply-test-{}", Uuid::new_v4()));
        let pack_dir = tmp_dir.join("pack");
        let pack_mods = pack_dir.join("mods");
        let server_dir = tmp_dir.join("server");
        let server_mods = server_dir.join("mods");
        std::fs::create_dir_all(&pack_mods).unwrap();
        std::fs::create_dir_all(&server_mods).unwrap();

        let write_jar = |path: &Path, fabric_json: &[u8]| {
            let file = std::fs::File::create(path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("fabric.mod.json", zip::write::FileOptions::default()).unwrap();
            zip.write_all(fabric_json).unwrap();
            zip.finish().unwrap();
        };

        write_jar(
            &pack_mods.join("sodium-mc1.21.1.jar"),
            br#"{"id":"sodium","name":"Sodium","version":"0.6.0","environment":"client"}"#,
        );
        write_jar(
            &pack_mods.join("lithium-mc1.21.1.jar"),
            br#"{"id":"lithium","name":"Lithium","version":"0.14.0","environment":"*"}"#,
        );
        // Existing client-only mod and stale mod already on server
        write_jar(
            &server_mods.join("iris-old.jar"),
            br#"{"id":"iris","name":"Iris","version":"1.7.0","environment":"client"}"#,
        );
        write_jar(
            &server_mods.join("stale-mod.jar"),
            br#"{"id":"stalemod","name":"Stale Mod","version":"1.0.0","environment":"*"}"#,
        );

        let record = crate::ModpackFolderRecord {
            id: "pack-test".to_string(),
            name: "Test Pack".to_string(),
            description: None,
            minecraft_version: "1.21.1".to_string(),
            loader: "fabric".to_string(),
            loader_version: "0.16.9".to_string(),
            path: pack_dir.to_string_lossy().into_owned(),
            icon: None,
            mods: Vec::new(),
            linked_launcher: None,
            created_at: Local::now(),
        };

        let res = apply_modpack_dir_to_server(&pack_dir, &record, &server_dir, true).unwrap();
        assert_eq!(res.copied, 1);
        assert_eq!(res.skipped_client_only, 1);
        assert_eq!(res.removed_client_only, 1);
        assert_eq!(res.replaced_stale, 1);
        assert!(server_mods.join("lithium-mc1.21.1.jar").is_file());
        assert!(!server_mods.join("sodium-mc1.21.1.jar").exists());
        assert!(!server_mods.join("iris-old.jar").exists());
        assert!(!server_mods.join("stale-mod.jar").exists());
        assert!(server_dir.join(".shulkersync-modpack.json").is_file());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
