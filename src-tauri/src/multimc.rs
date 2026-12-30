use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use chrono::Local;
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use uuid::Uuid;

use crate::{
    find_modpack_by_id, modpack_base_dir, sanitize_modpack_name, server_extras,
    ModpackFolderRecord,
};

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DetectedLauncherInstance {
    pub launcher: String,
    pub instance_name: String,
    pub instance_path: String,
    pub minecraft_dir: String,
    pub mods_dir: String,
    #[serde(default)]
    pub minecraft_version: Option<String>,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub loader_version: Option<String>,
    pub mod_count: usize,
    pub has_mmc_pack: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LinkedLauncherInfo {
    pub launcher: String,
    pub instance_name: String,
    pub instance_path: String,
    pub minecraft_dir: String,
    pub mods_dir: String,
    #[serde(default = "default_true")]
    pub auto_sync: bool,
    #[serde(default)]
    pub sync_configs: bool,
    #[serde(default)]
    pub last_synced_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LauncherSyncResult {
    pub direction: String,
    pub copied: usize,
    pub removed: usize,
    pub unchanged: usize,
    pub configs_copied: usize,
    pub total_mods: usize,
    pub mods_dir: String,
    pub message: String,
}

fn is_mod_jar_file(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.ends_with(".jar") || lower.ends_with(".jar.disabled")
}

fn count_mods_in_dir(mods_dir: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(mods_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| {
            e.path().is_file()
                && is_mod_jar_file(&e.file_name().to_string_lossy())
        })
        .count()
}

fn infer_launcher_name(path: &Path) -> String {
    let s = path.to_string_lossy().to_lowercase();
    if s.contains("elyprismlauncher") || s.contains("elyprism") {
        "ElyPrismLauncher".to_string()
    } else if s.contains("fjordlauncher") || s.contains("fjord") {
        "FjordLauncher".to_string()
    } else if s.contains("shatteredprism") {
        "ShatteredPrism".to_string()
    } else if s.contains("pollymc") {
        "PollyMC".to_string()
    } else if s.contains("prismlauncher") || s.contains("prism launcher") || s.contains("prism") {
        "Prism Launcher".to_string()
    } else if s.contains("polymc") {
        "PolyMC".to_string()
    } else if s.contains("ultimmc") {
        "UltimMC".to_string()
    } else if s.contains("multimc") {
        "MultiMC".to_string()
    } else {
        "MultiMC / Fork".to_string()
    }
}

fn parse_instance_cfg_name(cfg_path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(cfg_path).ok()?;
    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("name=") {
            let name = val.trim();
            if !name.is_empty() {
                return Some(name.to_string());
            }
        }
    }
    None
}

fn parse_mmc_pack_components(
    mmc_pack_path: &Path,
) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(raw) = std::fs::read_to_string(mmc_pack_path) else {
        return (None, None, None);
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return (None, None, None);
    };
    let Some(components) = json.get("components").and_then(|v| v.as_array()) else {
        return (None, None, None);
    };

    let mut mc_version: Option<String> = None;
    let mut loader: Option<String> = None;
    let mut loader_version: Option<String> = None;

    for comp in components {
        let uid = comp
            .get("uid")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_lowercase();
        let ver = comp
            .get("version")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        if uid == "net.minecraft" {
            mc_version = ver;
        } else if uid == "net.fabricmc.fabric-loader" {
            loader = Some("fabric".to_string());
            loader_version = ver;
        } else if uid == "org.quiltmc.quilt-loader" {
            loader = Some("quilt".to_string());
            loader_version = ver;
        } else if uid == "net.neoforged" || uid == "net.neoforged.neoforge" {
            loader = Some("neoforge".to_string());
            loader_version = ver;
        } else if uid == "net.minecraftforge" || uid == "net.minecraftforge.forge" {
            loader = Some("forge".to_string());
            loader_version = ver;
        }
    }

    (mc_version, loader, loader_version)
}

fn find_minecraft_subdir(instance_dir: &Path) -> PathBuf {
    let dot_mc = instance_dir.join(".minecraft");
    if dot_mc.is_dir() {
        return dot_mc;
    }
    let plain_mc = instance_dir.join("minecraft");
    if plain_mc.is_dir() {
        return plain_mc;
    }
    // Prism/MultiMC default on Windows/Linux is `.minecraft`, though older MultiMC uses `minecraft`
    let dot_mc_cfg = instance_dir.join("instance.cfg");
    if dot_mc_cfg.is_file() {
        return plain_mc;
    }
    dot_mc
}

/// Inspects a user-selected directory (instance root, `.minecraft`/`minecraft`, or `mods` folder)
/// and resolves MultiMC/Prism/PolyMC metadata.
pub fn inspect_instance_path(
    path: &Path,
    launcher_hint: Option<&str>,
) -> Result<DetectedLauncherInstance, String> {
    let raw_path = server_extras::strip_windows_verbatim_prefix(&path.to_string_lossy());
    let target = PathBuf::from(&raw_path);
    if !target.exists() {
        return Err(format!("Folder does not exist: {}", target.display()));
    }
    if !target.is_dir() {
        return Err(format!("Selected path is not a folder: {}", target.display()));
    }

    let file_name_lower = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();

    let (instance_dir, minecraft_dir, mods_dir) = if target.join("instance.cfg").is_file()
        || target.join("mmc-pack.json").is_file()
    {
        let mc_dir = find_minecraft_subdir(&target);
        let mods = mc_dir.join("mods");
        (target.clone(), mc_dir, mods)
    } else if file_name_lower == "mods" {
        let mc_dir = target.parent().unwrap_or(&target).to_path_buf();
        let inst_dir = mc_dir
            .parent()
            .filter(|p| p.join("instance.cfg").is_file() || p.join("mmc-pack.json").is_file())
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| mc_dir.clone());
        (inst_dir, mc_dir, target.clone())
    } else if file_name_lower == ".minecraft" || file_name_lower == "minecraft" {
        let inst_dir = target
            .parent()
            .filter(|p| p.join("instance.cfg").is_file() || p.join("mmc-pack.json").is_file())
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| target.clone());
        let mods = target.join("mods");
        (inst_dir, target.clone(), mods)
    } else if target.join(".minecraft").is_dir() {
        let mc_dir = target.join(".minecraft");
        let mods = mc_dir.join("mods");
        (target.clone(), mc_dir, mods)
    } else if target.join("minecraft").is_dir() {
        let mc_dir = target.join("minecraft");
        let mods = mc_dir.join("mods");
        (target.clone(), mc_dir, mods)
    } else if target.join("mods").is_dir() {
        let mods = target.join("mods");
        (target.clone(), target.clone(), mods)
    } else {
        // Fallback: treat target as instance root expecting `.minecraft/mods`
        let mc_dir = target.join(".minecraft");
        let mods = mc_dir.join("mods");
        (target.clone(), mc_dir, mods)
    };

    let mmc_pack_path = instance_dir.join("mmc-pack.json");
    let has_mmc_pack = mmc_pack_path.is_file();
    let (minecraft_version, loader, loader_version) = if has_mmc_pack {
        parse_mmc_pack_components(&mmc_pack_path)
    } else {
        (None, None, None)
    };

    let instance_name = parse_instance_cfg_name(&instance_dir.join("instance.cfg"))
        .or_else(|| {
            instance_dir
                .file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| "Minecraft Instance".to_string());

    let launcher = launcher_hint
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| infer_launcher_name(&instance_dir));

    let mod_count = count_mods_in_dir(&mods_dir);

    Ok(DetectedLauncherInstance {
        launcher,
        instance_name,
        instance_path: instance_dir.to_string_lossy().into_owned(),
        minecraft_dir: minecraft_dir.to_string_lossy().into_owned(),
        mods_dir: mods_dir.to_string_lossy().into_owned(),
        minecraft_version,
        loader,
        loader_version,
        mod_count,
        has_mmc_pack,
    })
}

fn candidate_launcher_roots(extra_roots: &[PathBuf]) -> Vec<(String, PathBuf)> {
    let mut roots: Vec<(String, PathBuf)> = Vec::new();
    let launcher_folders: [(&str, &str); 8] = [
        ("Prism Launcher", "PrismLauncher"),
        ("PolyMC", "PolyMC"),
        ("MultiMC", "MultiMC"),
        ("UltimMC", "UltimMC"),
        ("ElyPrismLauncher", "ElyPrismLauncher"),
        ("FjordLauncher", "FjordLauncher"),
        ("PollyMC", "PollyMC"),
        ("ShatteredPrism", "ShatteredPrism"),
    ];

    if let Some(data_dir) = dirs::data_dir() {
        for (label, folder) in launcher_folders {
            roots.push((label.to_string(), data_dir.join(folder).join("instances")));
        }
    }

    if let Some(local_data) = dirs::data_local_dir() {
        for (label, folder) in launcher_folders {
            roots.push((
                label.to_string(),
                local_data.join("Programs").join(folder).join("instances"),
            ));
            roots.push((label.to_string(), local_data.join(folder).join("instances")));
        }
    }

    // Common portable locations on Windows drives & user folders
    #[cfg(target_os = "windows")]
    {
        for drive in ["C:\\", "D:\\", "E:\\"] {
            let dp = PathBuf::from(drive);
            for (label, folder) in [
                ("MultiMC", "MultiMC"),
                ("Prism Launcher", "PrismLauncher"),
                ("PolyMC", "PolyMC"),
                ("UltimMC", "UltimMC"),
                ("ElyPrismLauncher", "ElyPrismLauncher"),
                ("FjordLauncher", "FjordLauncher"),
                ("PollyMC", "PollyMC"),
            ] {
                roots.push((label.to_string(), dp.join(folder).join("instances")));
                roots.push((label.to_string(), dp.join("Games").join(folder).join("instances")));
            }
        }
    }

    for user_base in [dirs::document_dir(), dirs::desktop_dir(), dirs::home_dir()]
        .into_iter()
        .flatten()
    {
        for (label, folder) in [
            ("MultiMC", "MultiMC"),
            ("Prism Launcher", "PrismLauncher"),
            ("PolyMC", "PolyMC"),
            ("UltimMC", "UltimMC"),
        ] {
            roots.push((label.to_string(), user_base.join(folder).join("instances")));
        }
    }

    // Linux Flatpak paths
    #[cfg(not(target_os = "windows"))]
    if let Some(home) = dirs::home_dir() {
        roots.push((
            "Prism Launcher".to_string(),
            home.join(".var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher/instances"),
        ));
        roots.push((
            "PolyMC".to_string(),
            home.join(".var/app/org.polymc.PolyMC/data/PolyMC/instances"),
        ));
        roots.push((
            "Prism Launcher".to_string(),
            home.join(".local/share/PrismLauncher/instances"),
        ));
        roots.push((
            "MultiMC".to_string(),
            home.join(".local/share/multimc/instances"),
        ));
    }

    for extra in extra_roots {
        roots.push((infer_launcher_name(extra), extra.clone()));
    }

    roots
}

/// Scans standard MultiMC, Prism Launcher, PolyMC, UltimMC, ElyPrism, Fjord, PollyMC,
/// and ShatteredPrism folders for existing instances.
pub fn detect_launcher_instances(extra_roots: &[PathBuf]) -> Vec<DetectedLauncherInstance> {
    let mut found: Vec<DetectedLauncherInstance> = Vec::new();
    let mut seen_paths: HashSet<String> = HashSet::new();

    for (launcher_label, root) in candidate_launcher_roots(extra_roots) {
        if !root.is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&root) else {
            continue;
        };
        for entry in entries.flatten() {
            let inst_path = entry.path();
            if !inst_path.is_dir() {
                continue;
            }
            let dir_name = entry.file_name().to_string_lossy().into_owned();
            if dir_name.starts_with('.')
                || dir_name.eq_ignore_ascii_case("_MMC_TEMP")
                || dir_name.eq_ignore_ascii_case(".LAUNCHER_TEMP")
                || dir_name.eq_ignore_ascii_case("_LAUNCHER_TEMP")
            {
                continue;
            }
            if !inst_path.join("instance.cfg").is_file()
                && !inst_path.join("mmc-pack.json").is_file()
            {
                continue;
            }
            if let Ok(info) = inspect_instance_path(&inst_path, Some(&launcher_label)) {
                let key = info.instance_path.replace('/', "\\").to_lowercase();
                if seen_paths.insert(key) {
                    found.push(info);
                }
            }
        }
    }

    found.sort_by(|a, b| {
        a.launcher
            .to_lowercase()
            .cmp(&b.launcher.to_lowercase())
            .then_with(|| a.instance_name.to_lowercase().cmp(&b.instance_name.to_lowercase()))
    });
    found
}

fn save_modpack_record(pack_dir: &Path, record: &ModpackFolderRecord) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(record).map_err(|e| e.to_string())?;
    std::fs::write(pack_dir.join("modrinth-pack.json"), bytes)
        .map_err(|e| format!("Could not save modpack metadata: {}", e))
}

fn compute_sha1_fast(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let mut hasher = Sha1::new();
    hasher.update(&bytes);
    Some(
        hasher
            .finalize()
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect(),
    )
}

fn files_identical(a: &Path, b: &Path) -> bool {
    let (Ok(ma), Ok(mb)) = (a.metadata(), b.metadata()) else {
        return false;
    };
    if ma.len() != mb.len() {
        return false;
    }
    match (compute_sha1_fast(a), compute_sha1_fast(b)) {
        (Some(ha), Some(hb)) => ha == hb,
        _ => false,
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<usize, String> {
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    let mut count = 0usize;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let sp = entry.path();
        let dp = dst.join(entry.file_name());
        if sp.is_dir() {
            count += copy_dir_recursive(&sp, &dp)?;
        } else if sp.is_file() {
            if !dp.exists() || !files_identical(&sp, &dp) {
                std::fs::copy(&sp, &dp)
                    .map_err(|e| format!("Could not copy config {}: {}", sp.display(), e))?;
                count += 1;
            }
        }
    }
    Ok(count)
}

/// Binds a ShulkerSync modpack to a MultiMC (or fork) instance folder.
pub fn link_modpack_to_launcher(
    pack_id: &str,
    target_path: &Path,
    launcher_override: Option<String>,
    auto_sync: bool,
    sync_configs: bool,
) -> Result<ModpackFolderRecord, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, pack_id)?;
    let info = inspect_instance_path(target_path, launcher_override.as_deref())?;
    std::fs::create_dir_all(&info.mods_dir)
        .map_err(|e| format!("Could not access launcher mods folder '{}': {}", info.mods_dir, e))?;

    record.linked_launcher = Some(LinkedLauncherInfo {
        launcher: info.launcher,
        instance_name: info.instance_name,
        instance_path: info.instance_path,
        minecraft_dir: info.minecraft_dir,
        mods_dir: info.mods_dir,
        auto_sync,
        sync_configs,
        last_synced_at: record
            .linked_launcher
            .as_ref()
            .and_then(|l| l.last_synced_at.clone()),
    });

    save_modpack_record(&pack_dir, &record)?;
    Ok(record)
}

pub fn unlink_modpack_from_launcher(pack_id: &str) -> Result<ModpackFolderRecord, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, pack_id)?;
    record.linked_launcher = None;
    save_modpack_record(&pack_dir, &record)?;
    Ok(record)
}

/// Mirrors all `.jar` / `.jar.disabled` mods (and optionally `config/`) from `src_mods` to `dst_mods`.
fn mirror_mods_dir(src_mods: &Path, dst_mods: &Path) -> Result<(usize, usize, usize), String> {
    std::fs::create_dir_all(dst_mods)
        .map_err(|e| format!("Could not create mods folder '{}': {}", dst_mods.display(), e))?;

    let mut src_files: HashMap<String, PathBuf> = HashMap::new();
    if src_mods.is_dir() {
        for entry in std::fs::read_dir(src_mods).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if is_mod_jar_file(&name) {
                src_files.insert(name, path);
            }
        }
    }

    let mut copied = 0usize;
    let mut unchanged = 0usize;
    for (name, src_path) in &src_files {
        let dst_path = dst_mods.join(name);
        if dst_path.is_file() && files_identical(src_path, &dst_path) {
            unchanged += 1;
        } else {
            std::fs::copy(src_path, &dst_path)
                .map_err(|e| format!("Could not copy {}: {}", name, e))?;
            copied += 1;
        }
    }

    let src_lower: HashSet<String> = src_files.keys().map(|k| k.to_lowercase()).collect();
    let mut removed = 0usize;
    for entry in std::fs::read_dir(dst_mods).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_mod_jar_file(&name) && !src_lower.contains(&name.to_lowercase()) {
            std::fs::remove_file(&path)
                .map_err(|e| format!("Could not remove stale mod {}: {}", name, e))?;
            removed += 1;
        }
    }

    Ok((copied, removed, unchanged))
}

/// Pushes all mods (including client-only mods!) from ShulkerSync to the linked MultiMC/fork instance.
pub fn sync_modpack_to_launcher(
    pack_id: &str,
) -> Result<(ModpackFolderRecord, LauncherSyncResult), String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, pack_id)?;
    let Some(linked) = record.linked_launcher.clone() else {
        return Err("This modpack is not linked to a MultiMC / Prism instance yet.".to_string());
    };

    let src_mods = pack_dir.join("mods");
    let dst_mods = PathBuf::from(&linked.mods_dir);
    let (copied, removed, unchanged) = mirror_mods_dir(&src_mods, &dst_mods)?;

    let mut configs_copied = 0usize;
    let src_cfg = pack_dir.join("config");
    if linked.sync_configs && src_cfg.is_dir() {
        let dst_cfg = PathBuf::from(&linked.minecraft_dir).join("config");
        configs_copied = copy_dir_recursive(&src_cfg, &dst_cfg)?;
    }

    let total_mods = count_mods_in_dir(&dst_mods);
    let now = Local::now().to_rfc3339();
    if let Some(ref mut l) = record.linked_launcher {
        l.last_synced_at = Some(now);
    }
    save_modpack_record(&pack_dir, &record)?;

    let msg = format!(
        "Synced {} mod{} to {} ({} copied, {} removed, {} unchanged{}).",
        total_mods,
        if total_mods == 1 { "" } else { "s" },
        linked.instance_name,
        copied,
        removed,
        unchanged,
        if configs_copied > 0 {
            format!(", {} config files updated", configs_copied)
        } else {
            String::new()
        }
    );

    Ok((
        record,
        LauncherSyncResult {
            direction: "push".to_string(),
            copied,
            removed,
            unchanged,
            configs_copied,
            total_mods,
            mods_dir: linked.mods_dir,
            message: msg,
        },
    ))
}

/// Pulls mods from the linked MultiMC/fork instance into ShulkerSync and identifies them via Modrinth SHA-1 + JAR metadata.
pub async fn pull_modpack_from_launcher(
    pack_id: &str,
) -> Result<(ModpackFolderRecord, LauncherSyncResult), String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, pack_id)?;
    let Some(linked) = record.linked_launcher.clone() else {
        return Err("This modpack is not linked to a MultiMC / Prism instance yet.".to_string());
    };

    let src_mods = PathBuf::from(&linked.mods_dir);
    if !src_mods.is_dir() {
        return Err(format!(
            "Linked launcher mods folder does not exist: {}",
            src_mods.display()
        ));
    }
    let dst_mods = pack_dir.join("mods");
    let (copied, removed, unchanged) = mirror_mods_dir(&src_mods, &dst_mods)?;

    let mut jar_paths: Vec<PathBuf> = Vec::new();
    for entry in std::fs::read_dir(&dst_mods).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let p = entry.path();
        if p.is_file() && is_mod_jar_file(&entry.file_name().to_string_lossy()) {
            jar_paths.push(p);
        }
    }

    let prev_vault_urls: HashMap<String, String> = record
        .mods
        .iter()
        .filter(|m| m.url.starts_with("gh-vault://"))
        .map(|m| (m.file_name.to_lowercase(), m.url.clone()))
        .collect();

    let mut identified =
        server_extras::identify_jars_with_modrinth(&jar_paths, &record.loader).await;
    for m in &mut identified {
        if m.url.is_empty() {
            if let Some(vault_url) = prev_vault_urls.get(&m.file_name.to_lowercase()) {
                m.url = vault_url.clone();
            }
        }
    }

    record.mods = identified;
    let total_mods = record.mods.len();
    if let Some(ref mut l) = record.linked_launcher {
        l.last_synced_at = Some(Local::now().to_rfc3339());
    }
    save_modpack_record(&pack_dir, &record)?;

    let msg = format!(
        "Pulled {} mod{} from {} ({} copied, {} removed, {} unchanged).",
        total_mods,
        if total_mods == 1 { "" } else { "s" },
        linked.instance_name,
        copied,
        removed,
        unchanged
    );

    Ok((
        record,
        LauncherSyncResult {
            direction: "pull".to_string(),
            copied,
            removed,
            unchanged,
            configs_copied: 0,
            total_mods,
            mods_dir: linked.mods_dir,
            message: msg,
        },
    ))
}

/// Imports an existing MultiMC/Prism/PolyMC/fork instance directly as a new linked ShulkerSync modpack.
pub async fn create_modpack_from_launcher(
    instance_path: &Path,
    custom_name: Option<String>,
    auto_sync: bool,
) -> Result<(ModpackFolderRecord, LauncherSyncResult), String> {
    let info = inspect_instance_path(instance_path, None)?;
    let name = custom_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| info.instance_name.clone());

    let folder_name = sanitize_modpack_name(&name)?;
    let base_dir = modpack_base_dir()?;
    let mut pack_dir = base_dir.join(&folder_name);
    if pack_dir.exists() {
        let short = &Uuid::new_v4().to_string()[..6];
        pack_dir = base_dir.join(format!("{}-{}", folder_name, short));
    }
    std::fs::create_dir_all(pack_dir.join("mods"))
        .map_err(|e| format!("Could not create modpack folder: {}", e))?;

    let new_id = Uuid::new_v4().to_string();
    let loader = info.loader.clone().unwrap_or_else(|| "fabric".to_string());
    let minecraft_version = info
        .minecraft_version
        .clone()
        .unwrap_or_else(|| "1.21.1".to_string());
    let loader_version = info.loader_version.clone().unwrap_or_default();

    let record = ModpackFolderRecord {
        id: new_id.clone(),
        name,
        description: Some(format!("Imported from {} ({})", info.launcher, info.instance_name)),
        minecraft_version,
        loader,
        loader_version,
        path: pack_dir.to_string_lossy().into_owned(),
        icon: None,
        mods: Vec::new(),
        linked_launcher: Some(LinkedLauncherInfo {
            launcher: info.launcher,
            instance_name: info.instance_name,
            instance_path: info.instance_path,
            minecraft_dir: info.minecraft_dir,
            mods_dir: info.mods_dir,
            auto_sync,
            sync_configs: false,
            last_synced_at: None,
        }),
        created_at: Local::now(),
    };
    save_modpack_record(&pack_dir, &record)?;
    pull_modpack_from_launcher(&new_id).await
}

/// Best-effort automatic push to the linked MultiMC/fork instance when auto-sync is enabled.
pub fn auto_sync_linked_launcher_if_enabled(pack_id: &str) {
    let Ok(base_dir) = modpack_base_dir() else {
        return;
    };
    let Ok((_dir, record)) = find_modpack_by_id(&base_dir, pack_id) else {
        return;
    };
    if record.linked_launcher.as_ref().is_some_and(|l| l.auto_sync) {
        let _ = sync_modpack_to_launcher(pack_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_instance_cfg_and_mmc_pack_for_prism_and_multimc() {
        let tmp = std::env::temp_dir().join(format!("shulker_mmc_test_{}", Uuid::new_v4()));
        let mc_dir = tmp.join(".minecraft");
        let mods_dir = mc_dir.join("mods");
        std::fs::create_dir_all(&mods_dir).unwrap();
        std::fs::write(tmp.join("instance.cfg"), "InstanceType=OneSix\nname=My Prism Pack\n").unwrap();
        std::fs::write(
            tmp.join("mmc-pack.json"),
            r#"{
              "formatVersion": 1,
              "components": [
                { "uid": "net.minecraft", "version": "1.21.1" },
                { "uid": "net.fabricmc.fabric-loader", "version": "0.16.9" }
              ]
            }"#,
        )
        .unwrap();
        std::fs::write(mods_dir.join("sodium.jar"), b"fake").unwrap();

        // Works when selecting instance root, .minecraft, or mods dir
        let from_root = inspect_instance_path(&tmp, Some("Prism Launcher")).unwrap();
        assert_eq!(from_root.launcher, "Prism Launcher");
        assert_eq!(from_root.instance_name, "My Prism Pack");
        assert_eq!(from_root.minecraft_version.as_deref(), Some("1.21.1"));
        assert_eq!(from_root.loader.as_deref(), Some("fabric"));
        assert_eq!(from_root.loader_version.as_deref(), Some("0.16.9"));
        assert_eq!(from_root.mod_count, 1);

        let from_mods = inspect_instance_path(&mods_dir, None).unwrap();
        assert_eq!(from_mods.instance_name, "My Prism Pack");
        assert_eq!(from_mods.minecraft_version.as_deref(), Some("1.21.1"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn push_sync_copies_enabled_and_disabled_mods_and_prunes_stale_jars() {
        let tmp = std::env::temp_dir().join(format!("shulker_mmc_sync_{}", Uuid::new_v4()));
        let src = tmp.join("pack_mods");
        let dst = tmp.join("instance_mods");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&dst).unwrap();

        std::fs::write(src.join("sodium.jar"), b"client-mod-bytes").unwrap();
        std::fs::write(src.join("lithium.jar.disabled"), b"disabled-mod").unwrap();
        std::fs::write(dst.join("old-stale.jar"), b"remove-me").unwrap();
        std::fs::write(dst.join("sodium.jar"), b"client-mod-bytes").unwrap();

        let (copied, removed, unchanged) = mirror_mods_dir(&src, &dst).unwrap();
        assert_eq!(copied, 1);
        assert_eq!(removed, 1);
        assert_eq!(unchanged, 1);
        assert!(dst.join("sodium.jar").is_file());
        assert!(dst.join("lithium.jar.disabled").is_file());
        assert!(!dst.join("old-stale.jar").exists());

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
