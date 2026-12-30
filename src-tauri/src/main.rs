#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod curseforge;
mod discord_rpc;
mod github_social;
mod multimc;
mod server_extras;
mod tunnel;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result};
use base64::Engine as _;
use chrono::{DateTime, Local};
use dirs;
use discord_rpc::{format_minecraft_time, now_unix, DiscordRpcActivity, DiscordRpcManager, DiscordRpcStatus};
use git2::{Repository, Signature, PushOptions, RemoteCallbacks, Cred, FetchOptions, MergeOptions, build::CheckoutBuilder, RepositoryInitOptions};
use github_social::{
    check_server_acl, ensure_cloud_allowed, AclUpdateResult, FriendRecord, ServerAclPermissions,
    SharedServerRecord, StorageRepoInitResult, UserSocialProfile,
};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sysinfo::{Pid, System};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tokio::process::Command as TokioCommand;
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;
use uuid::Uuid;

// ==================== Types ====================

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ServerConfig {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub r#type: String,
    pub version: String,
    pub loader_version: Option<String>,
    pub java_path: Option<String>,
    pub java_version: String,
    pub java_auto_detect: bool,
    pub java_allow_download: bool,
    pub memory_min: String,
    pub memory_max: String,
    pub jvm_args: Vec<String>,
    pub server_jar: String,
    #[serde(default)]
    pub server_launch_args: Vec<String>,
    pub server_dir: String,
    pub port: u16,
    pub query_port: Option<u16>,
    pub rcon_enabled: bool,
    pub rcon_host: String,
    pub rcon_port: u16,
    pub rcon_password: String,
    pub rcon_timeout: u64,
    pub enable_query: bool,
    pub max_players: u32,
    pub motd: String,
    pub online_mode: bool,
    pub force_gamemode: bool,
    pub allow_flight: bool,
    pub view_distance: u32,
    pub simulation_distance: u32,
    pub git_repo_url: Option<String>,
    pub git_branch: String,
    pub git_username: Option<String>,
    pub git_token: Option<String>,
    pub git_auto_sync: bool,
    pub git_sync_interval_secs: u64,
    pub git_sync_on_start: bool,
    pub git_sync_on_stop: bool,
    pub git_sync_on_change: bool,
    pub git_ignored_paths: Vec<String>,
    pub git_commit_message_template: String,
    pub backups_enabled: bool,
    pub backups_directory: String,
    pub backups_max_count: u32,
    pub backups_max_age_days: u32,
    pub backups_compression: bool,
    pub backups_include_worlds: bool,
    pub backups_include_configs: bool,
    pub backups_include_plugins: bool,
    pub backups_include_mods: bool,
    pub backups_schedule: Option<String>,
    pub backups_s3_enabled: bool,
    pub backups_s3_endpoint: Option<String>,
    pub backups_s3_region: Option<String>,
    pub backups_s3_bucket: Option<String>,
    pub backups_s3_path_prefix: Option<String>,
    pub backups_s3_access_key: Option<String>,
    pub backups_s3_secret_key: Option<String>,
    pub properties: HashMap<String, String>,
    pub created_at: DateTime<Local>,
    pub updated_at: DateTime<Local>,
    pub tags: Vec<String>,
    pub favorite: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerCreateRequest {
    id: String,
    name: String,
    #[serde(default)]
    icon: Option<String>,
    #[serde(rename = "type")]
    server_type: String,
    version: String,
    #[serde(default)]
    loader_version: Option<String>,
    #[serde(default)]
    java: JavaConfigInput,
    #[serde(default)]
    memory: MemoryConfigInput,
    #[serde(default)]
    jvm_args: Vec<String>,
    #[serde(default)]
    server_jar: String,
    server_dir: String,
    #[serde(default)]
    network: NetworkConfigInput,
    #[serde(default)]
    git: GitConfigInput,
    #[serde(default)]
    backups: BackupConfigInput,
    #[serde(default)]
    properties: HashMap<String, String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    favorite: bool,
}

impl ServerCreateRequest {
    fn into_server_config(
        &self,
        server_jar: String,
        server_launch_args: Vec<String>,
    ) -> ServerConfig {
        let rcon = self.network.rcon.as_ref();
        let s3 = self.backups.s3.as_ref();
        let credentials = self.git.credentials.as_ref();
        ServerConfig {
            id: self.id.clone(),
            name: self.name.trim().to_string(),
            description: None,
            icon: self.icon.clone(),
            r#type: self.server_type.clone(),
            version: self.version.clone(),
            loader_version: self.loader_version.clone(),
            java_path: self.java.path.clone(),
            java_version: nonempty_or(&self.java.version, "17"),
            java_auto_detect: self.java.auto_detect,
            java_allow_download: self.java.allow_download,
            memory_min: nonempty_or(&self.memory.min, "1G"),
            memory_max: nonempty_or(&self.memory.max, "4G"),
            jvm_args: self.jvm_args.clone(),
            server_jar,
            server_launch_args,
            server_dir: self.server_dir.clone(),
            port: nonzero_or(self.network.port, 25565),
            query_port: self.network.query_port,
            rcon_enabled: self.network.enable_rcon && rcon.is_some_and(|settings| settings.enabled),
            rcon_host: rcon.map(|settings| settings.host.clone()).unwrap_or_else(|| "127.0.0.1".to_string()),
            rcon_port: rcon.map(|settings| nonzero_or(settings.port, 25575)).unwrap_or(25575),
            rcon_password: rcon.map(|settings| settings.password.clone()).unwrap_or_default(),
            rcon_timeout: rcon.map(|settings| nonzero_or(settings.timeout, 5000)).unwrap_or(5000),
            enable_query: self.network.enable_query,
            max_players: nonzero_or(self.network.max_players, 20),
            motd: nonempty_or(&self.network.motd, "A Minecraft Server"),
            online_mode: self.network.online_mode,
            force_gamemode: self.network.force_gamemode,
            allow_flight: self.network.allow_flight,
            view_distance: nonzero_or(self.network.view_distance, 10),
            simulation_distance: nonzero_or(self.network.simulation_distance, 10),
            git_repo_url: self.git.repo_url.clone(),
            git_branch: nonempty_or(&self.git.branch, "main"),
            git_username: credentials.map(|value| value.username.clone()),
            git_token: credentials.map(|value| value.token.clone()),
            git_auto_sync: self.git.enabled && self.git.auto_sync,
            git_sync_interval_secs: nonzero_or(self.git.sync_interval, 300),
            git_sync_on_start: self.git.sync_on_start,
            git_sync_on_stop: self.git.sync_on_stop,
            git_sync_on_change: self.git.sync_on_change,
            git_ignored_paths: self.git.ignored_paths.clone(),
            git_commit_message_template: nonempty_or(
                &self.git.commit_message_template,
                "Auto-sync: {{timestamp}} - {{serverName}}",
            ),
            backups_enabled: self.backups.enabled,
            backups_directory: nonempty_or(&self.backups.directory, "./backups"),
            backups_max_count: nonzero_or(self.backups.max_backups, 10),
            backups_max_age_days: nonzero_or(self.backups.max_age_days, 30),
            backups_compression: self.backups.compression,
            backups_include_worlds: self.backups.include_worlds,
            backups_include_configs: self.backups.include_configs,
            backups_include_plugins: self.backups.include_plugins,
            backups_include_mods: self.backups.include_mods,
            backups_schedule: self.backups.schedule.clone(),
            backups_s3_enabled: s3.is_some_and(|value| value.enabled),
            backups_s3_endpoint: s3.map(|value| value.endpoint.clone()),
            backups_s3_region: s3.map(|value| value.region.clone()),
            backups_s3_bucket: s3.map(|value| value.bucket.clone()),
            backups_s3_path_prefix: s3.map(|value| value.path_prefix.clone()),
            backups_s3_access_key: s3.map(|value| value.access_key.clone()),
            backups_s3_secret_key: s3.map(|value| value.secret_key.clone()),
            properties: self.properties.clone(),
            created_at: Local::now(),
            updated_at: Local::now(),
            tags: self.tags.clone(),
            favorite: self.favorite,
        }
    }
}

fn nonempty_or(value: &str, fallback: &str) -> String {
    if value.trim().is_empty() {
        fallback.to_string()
    } else {
        value.trim().to_string()
    }
}

fn nonzero_or<T>(value: T, fallback: T) -> T
where
    T: Copy + PartialEq + From<u8>,
{
    if value == T::from(0) { fallback } else { value }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JavaConfigInput {
    path: Option<String>,
    version: String,
    auto_detect: bool,
    allow_download: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryConfigInput {
    min: String,
    max: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct NetworkConfigInput {
    port: u16,
    query_port: Option<u16>,
    rcon: Option<RconConfigInput>,
    enable_query: bool,
    enable_rcon: bool,
    max_players: u32,
    motd: String,
    online_mode: bool,
    force_gamemode: bool,
    allow_flight: bool,
    view_distance: u32,
    simulation_distance: u32,
}

impl Default for NetworkConfigInput {
    fn default() -> Self {
        Self {
            port: 25565,
            query_port: None,
            rcon: None,
            enable_query: false,
            enable_rcon: false,
            max_players: 20,
            motd: "A Minecraft Server".to_string(),
            online_mode: true,
            force_gamemode: false,
            allow_flight: false,
            view_distance: 10,
            simulation_distance: 10,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RconConfigInput {
    enabled: bool,
    host: String,
    port: u16,
    password: String,
    timeout: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct GitConfigInput {
    enabled: bool,
    repo_url: Option<String>,
    branch: String,
    credentials: Option<GitCredentials>,
    auto_sync: bool,
    sync_interval: u64,
    sync_on_start: bool,
    sync_on_stop: bool,
    sync_on_change: bool,
    ignored_paths: Vec<String>,
    commit_message_template: String,
}

impl Default for GitConfigInput {
    fn default() -> Self {
        Self {
            enabled: false,
            repo_url: None,
            branch: "main".to_string(),
            credentials: None,
            auto_sync: false,
            sync_interval: 300,
            sync_on_start: false,
            sync_on_stop: false,
            sync_on_change: false,
            ignored_paths: Vec::new(),
            commit_message_template: "Auto-sync: {{timestamp}} - {{serverName}}".to_string(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct BackupConfigInput {
    enabled: bool,
    directory: String,
    max_backups: u32,
    max_age_days: u32,
    compression: bool,
    include_worlds: bool,
    include_configs: bool,
    include_plugins: bool,
    include_mods: bool,
    schedule: Option<String>,
    s3: Option<S3ConfigInput>,
}

impl Default for BackupConfigInput {
    fn default() -> Self {
        Self {
            enabled: true,
            directory: "./backups".to_string(),
            max_backups: 10,
            max_age_days: 30,
            compression: true,
            include_worlds: true,
            include_configs: true,
            include_plugins: true,
            include_mods: true,
            schedule: None,
            s3: None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct S3ConfigInput {
    enabled: bool,
    endpoint: String,
    region: String,
    bucket: String,
    access_key: String,
    secret_key: String,
    path_prefix: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ServerStatus {
    pub id: String,
    pub state: ServerState,
    pub pid: Option<u32>,
    pub memory_usage_mb: Option<u64>,
    pub cpu_usage: Option<f32>,
    pub uptime_secs: Option<u64>,
    pub last_sync: Option<DateTime<Local>>,
    pub sync_status: SyncStatus,
    pub sync_error: Option<String>,
    pub players_online: u32,
    pub max_players: u32,
    pub motd: String,
    pub tps: Option<f32>,
    pub start_time: Option<DateTime<Local>>,
    #[serde(default)]
    pub last_exit_code: Option<i32>,
    #[serde(default)]
    pub crash_reason: Option<String>,
    #[serde(default)]
    pub crash_details: Option<Vec<String>>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum ServerState {
    Stopped,
    Starting,
    Running,
    Stopping,
    Error,
    Syncing,
    Updating,
    BackingUp,
    Restoring,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum SyncStatus {
    Idle,
    Syncing,
    Success,
    Error(String),
    Conflict,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: String,
    pub timestamp: DateTime<Local>,
    pub level: LogLevel,
    pub message: String,
    pub server_id: String,
    pub source: Option<String>,
    pub thread: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GitCredentials {
    pub username: String,
    pub token: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GitFileStatus {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct BackupInfo {
    pub id: String,
    pub server_id: String,
    pub name: String,
    pub r#type: String,
    pub status: String,
    pub path: String,
    pub size: u64,
    pub worlds: Vec<String>,
    pub started_at: DateTime<Local>,
    pub completed_at: Option<DateTime<Local>>,
    pub error: Option<String>,
    pub metadata: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ScheduledTask {
    pub id: String,
    pub server_id: String,
    pub r#type: String,
    pub cron: String,
    pub enabled: bool,
    pub config: HashMap<String, serde_json::Value>,
    pub last_run: Option<DateTime<Local>>,
    pub next_run: Option<DateTime<Local>>,
    pub run_count: u32,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct JavaInstallation {
    pub path: String,
    pub version: String,
    pub vendor: String,
    pub architecture: String,
    pub is_default: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ModpackInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub mc_version: String,
    pub loader: String,
    pub loader_version: String,
    pub url: String,
    pub icon: Option<String>,
    pub description: Option<String>,
    pub author: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthProjectHit {
    pub project_id: String,
    pub title: String,
    pub description: String,
    pub author: String,
    pub icon_url: Option<String>,
    pub downloads: u64,
    pub client_side: String,
    pub server_side: String,
    pub versions: Vec<String>,
    pub categories: Vec<String>,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub website_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ModrinthSearchResponse {
    hits: Vec<ModrinthSearchHit>,
}

#[derive(Debug, Deserialize)]
struct ModrinthSearchHit {
    project_id: String,
    project_type: String,
    title: String,
    description: String,
    author: String,
    icon_url: Option<String>,
    downloads: u64,
    client_side: Option<String>,
    server_side: Option<String>,
    #[serde(default)]
    versions: Vec<String>,
    #[serde(default)]
    categories: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthProjectVersion {
    pub id: String,
    #[serde(default, alias = "version_number")]
    pub version_number: String,
    #[serde(default, alias = "version_type")]
    pub version_type: String,
    #[serde(default, alias = "game_versions")]
    pub game_versions: Vec<String>,
    #[serde(default)]
    pub loaders: Vec<String>,
    #[serde(default)]
    pub files: Vec<ModrinthFile>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthFile {
    pub url: String,
    #[serde(alias = "filename", alias = "file_name")]
    pub file_name: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub primary: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthDownloadFile {
    pub project_id: String,
    pub title: String,
    pub version_id: String,
    pub version_number: String,
    pub file_name: String,
    pub url: String,
    pub size: u64,
    pub client_side: String,
    pub server_side: String,
    pub loader: String,
    #[serde(default)]
    pub source: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModpackFolderRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub minecraft_version: String,
    pub loader: String,
    #[serde(default)]
    pub loader_version: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub mods: Vec<ModpackModRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_launcher: Option<multimc::LinkedLauncherInfo>,
    #[serde(default = "Local::now")]
    pub created_at: DateTime<Local>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModpackModRecord {
    #[serde(default)]
    pub project_id: String,
    pub title: String,
    #[serde(default)]
    pub version_id: String,
    #[serde(default)]
    pub version_number: String,
    pub file_name: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub client_side: String,
    #[serde(default)]
    pub server_side: String,
    #[serde(default)]
    pub loader: String,
    #[serde(default)]
    pub source: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GithubUser {
    pub login: String,
    pub avatar_url: String,
    pub html_url: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GithubRepository {
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub private: bool,
    pub html_url: String,
    pub default_branch: String,
    pub permission: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GithubSyncResult {
    action: String,
    data: serde_json::Value,
}

#[derive(Debug, Deserialize)]
struct GithubUserResponse {
    login: String,
    avatar_url: String,
    html_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubRepositoryResponse {
    full_name: String,
    name: String,
    owner: GithubRepositoryOwner,
    private: bool,
    html_url: String,
    default_branch: String,
    permissions: Option<GithubPermissions>,
}

#[derive(Debug, Deserialize)]
struct GithubRepositoryOwner {
    login: String,
}

#[derive(Debug, Deserialize)]
struct GithubPermissions {
    admin: Option<bool>,
    maintain: Option<bool>,
    push: Option<bool>,
    triage: Option<bool>,
    pull: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct GithubRepositoryDetails {
    default_branch: String,
}

#[derive(Debug, Deserialize)]
struct GithubContentFile {
    sha: String,
    encoding: String,
    content: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct VersionManifest {
    pub latest: LatestVersions,
    pub versions: Vec<VersionInfo>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LatestVersions {
    pub release: String,
    pub snapshot: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub id: String,
    pub r#type: String,
    pub url: String,
    pub time: String,
    pub release_time: String,
    pub sha1: Option<String>,
    pub compliance_level: Option<u32>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ServerAutopilotConfig {
    #[serde(default)]
    pub auto_restart_on_crash: bool,
    #[serde(default = "default_max_crash_restarts")]
    pub max_crash_restarts: u32,
    #[serde(default)]
    pub scheduled_restart_hours: u32,
    #[serde(default = "default_true_flag")]
    pub backup_before_restart: bool,
    #[serde(default = "default_true_flag")]
    pub warn_players_before_restart: bool,
}

fn default_max_crash_restarts() -> u32 {
    3
}

fn default_true_flag() -> bool {
    true
}

impl Default for ServerAutopilotConfig {
    fn default() -> Self {
        Self {
            auto_restart_on_crash: false,
            max_crash_restarts: 3,
            scheduled_restart_hours: 0,
            backup_before_restart: true,
            warn_players_before_restart: true,
        }
    }
}

fn autopilot_store_path() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("ShulkerSync").join("autopilot.json"))
}

fn load_autopilot_map() -> HashMap<String, ServerAutopilotConfig> {
    let Some(path) = autopilot_store_path() else {
        return HashMap::new();
    };
    std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_autopilot_map(map: &HashMap<String, ServerAutopilotConfig>) -> Result<(), String> {
    let path = autopilot_store_path()
        .ok_or_else(|| "Could not locate app data directory".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec_pretty(map).map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())
}

// ==================== State ====================

#[derive(Clone)]
pub struct AppState {
    pub servers: Arc<Mutex<HashMap<String, ServerConfig>>>,
    pub statuses: Arc<Mutex<HashMap<String, ServerStatus>>>,
    pub processes: Arc<tokio::sync::Mutex<HashMap<String, tokio::process::Child>>>,
    pub log_senders: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<LogEntry>>>>,
    pub sync_handles: Arc<Mutex<HashMap<String, tokio::task::JoinHandle<()>>>>,
    pub file_watchers: Arc<Mutex<HashMap<String, notify::RecommendedWatcher>>>,
    pub metrics_handles: Arc<Mutex<HashMap<String, tokio::task::JoinHandle<()>>>>,
    pub autopilot_handles: Arc<Mutex<HashMap<String, tokio::task::JoinHandle<()>>>>,
    pub autopilot_configs: Arc<Mutex<HashMap<String, ServerAutopilotConfig>>>,
    pub crash_restart_history: Arc<Mutex<HashMap<String, Vec<i64>>>>,
    pub guest_mode: Arc<Mutex<bool>>,
    pub server_acls: Arc<Mutex<HashMap<String, ServerAclPermissions>>>,
    pub discord_rpc: DiscordRpcManager,
    pub tunnel_manager: tunnel::TunnelManager,
    pub recent_output: Arc<Mutex<HashMap<String, Vec<String>>>>,
    pub live_players: Arc<Mutex<HashMap<String, HashMap<String, server_extras::LivePlayerRuntime>>>>,
    pub github_token: Arc<Mutex<Option<String>>>,
    pub curseforge_api_key: Arc<Mutex<Option<String>>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            servers: Arc::new(Mutex::new(HashMap::new())),
            statuses: Arc::new(Mutex::new(HashMap::new())),
            processes: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
            log_senders: Arc::new(Mutex::new(HashMap::new())),
            sync_handles: Arc::new(Mutex::new(HashMap::new())),
            file_watchers: Arc::new(Mutex::new(HashMap::new())),
            metrics_handles: Arc::new(Mutex::new(HashMap::new())),
            autopilot_handles: Arc::new(Mutex::new(HashMap::new())),
            autopilot_configs: Arc::new(Mutex::new(load_autopilot_map())),
            crash_restart_history: Arc::new(Mutex::new(HashMap::new())),
            guest_mode: Arc::new(Mutex::new(false)),
            server_acls: Arc::new(Mutex::new(HashMap::new())),
            discord_rpc: DiscordRpcManager::default(),
            tunnel_manager: tunnel::TunnelManager::default(),
            recent_output: Arc::new(Mutex::new(HashMap::new())),
            live_players: Arc::new(Mutex::new(HashMap::new())),
            github_token: Arc::new(Mutex::new(None)),
            curseforge_api_key: Arc::new(Mutex::new(None)),
        }
    }
}

// ==================== Git Operations ====================

pub struct GitManager;

impl GitManager {
    pub fn ensure_gitignore(path: &Path, ignored_paths: &[String]) -> Result<()> {
        let gitignore_path = path.join(".gitignore");
        let mut content = if gitignore_path.exists() {
            std::fs::read_to_string(&gitignore_path).unwrap_or_default()
        } else {
            GITIGNORE_TEMPLATE.to_string()
        };

        let mut existing_lines: std::collections::HashSet<String> = content
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();

        let mandatory_ignores = [
            "server.jar",
            "libraries/",
            "versions/",
            "cache/",
            "bundler/",
            "logs/",
            "crash-reports/",
            "backups/",
            "webcache2/",
            "*.log",
            "*.log.gz",
            ".shulkersync.pid",
            "server.pid",
            "session.lock",
            "**/session.lock",
        ];

        let mut appended = false;
        for entry in mandatory_ignores
            .iter()
            .copied()
            .chain(ignored_paths.iter().map(|s| s.as_str()))
        {
            let trimmed = entry.trim();
            if trimmed.is_empty() || existing_lines.contains(trimmed) {
                continue;
            }
            if !content.ends_with('\n') && !content.is_empty() {
                content.push('\n');
            }
            content.push_str(trimmed);
            content.push('\n');
            existing_lines.insert(trimmed.to_string());
            appended = true;
        }

        if !gitignore_path.exists() || appended {
            std::fs::write(&gitignore_path, content)
                .with_context(|| format!("Failed to write .gitignore at {:?}", gitignore_path))?;
        }
        Ok(())
    }

    pub fn ensure_repo(
        path: &Path,
        remote_url: Option<&str>,
        branch: &str,
        ignored_paths: &[String],
    ) -> Result<Repository> {
        if !path.exists() {
            std::fs::create_dir_all(path)
                .with_context(|| format!("Failed to create server directory {:?}", path))?;
        }
        let target_branch = if branch.trim().is_empty() { "main" } else { branch.trim() };

        let repo = if path.join(".git").exists() {
            Repository::open(path)
                .with_context(|| format!("Failed to open git repository at {:?}", path))?
        } else {
            let mut opts = RepositoryInitOptions::new();
            opts.bare(false);
            opts.initial_head(target_branch);
            Repository::init_opts(path, &opts)
                .with_context(|| format!("Failed to initialize git repository at {:?}", path))?
        };

        Self::ensure_gitignore(path, ignored_paths)?;

        if let Some(url) = remote_url.map(str::trim).filter(|u| !u.is_empty()) {
            match repo.find_remote("origin") {
                Ok(existing) => {
                    if existing.url() != Some(url) {
                        repo.remote_set_url("origin", url)
                            .with_context(|| format!("Failed to update remote origin URL: {}", url))?;
                    }
                }
                Err(_) => {
                    repo.remote("origin", url)
                        .with_context(|| format!("Failed to add remote origin: {}", url))?;
                }
            }
        }

        if let Ok(mut cfg) = repo.config() {
            let _ = cfg.set_str(&format!("branch.{}.remote", target_branch), "origin");
            let _ = cfg.set_str(
                &format!("branch.{}.merge", target_branch),
                &format!("refs/heads/{}", target_branch),
            );
        }

        Ok(repo)
    }

    pub fn init_repo(path: &Path, remote_url: Option<&str>) -> Result<Repository> {
        let repo = Self::ensure_repo(path, remote_url, "main", &[])?;
        if repo.head().is_err() {
            Self::create_initial_commit(&repo, path, "main")?;
        }
        Ok(repo)
    }

    fn create_initial_commit(repo: &Repository, path: &Path, branch: &str) -> Result<()> {
        let mut index = repo.index()?;
        let signature = Signature::now("ShulkerSync", "sync@shulkersync.local")?;

        Self::ensure_gitignore(path, &[])?;
        index.add_path(Path::new(".gitignore"))?;

        let props_path = path.join("server.properties");
        if props_path.exists() {
            index.add_path(Path::new("server.properties"))?;
        }

        index.write()?;
        let tree_id = index.write_tree()?;
        let tree = repo.find_tree(tree_id)?;
        let refname = format!("refs/heads/{}", branch);

        repo.commit(
            Some(&refname),
            &signature,
            &signature,
            "Initial commit: Minecraft server setup",
            &tree,
            &[],
        )?;
        let _ = repo.set_head(&refname);

        Ok(())
    }

    pub fn pull(repo: &Repository, credentials: Option<&GitCredentials>, branch: &str) -> Result<String> {
        let target_branch = if branch.trim().is_empty() { "main" } else { branch.trim() };
        let mut remote = repo
            .find_remote("origin")
            .context("No 'origin' remote configured for this server repository")?;

        let mut callbacks = RemoteCallbacks::new();
        if let Some(creds) = credentials.cloned() {
            let mut attempts = 0u8;
            callbacks.credentials(move |_url, _username, _allowed| {
                attempts += 1;
                if attempts > 2 {
                    return Err(git2::Error::from_str(
                        "GitHub authentication failed. Please reconnect your GitHub account in Settings.",
                    ));
                }
                Cred::userpass_plaintext(&creds.username, &creds.token)
            });
        }

        let mut fetch_opts = FetchOptions::new();
        fetch_opts.remote_callbacks(callbacks);
        fetch_opts.download_tags(git2::AutotagOption::Auto);

        if let Err(err) = remote.fetch(&[target_branch], Some(&mut fetch_opts), None) {
            let msg = err.message().to_lowercase();
            if err.code() == git2::ErrorCode::NotFound
                || msg.contains("cannot find remote ref")
                || msg.contains("couldn't find remote ref")
                || msg.contains("reference not found")
                || msg.contains("no matching refs")
                || msg.contains("remote ref")
            {
                return Ok(format!(
                    "Remote branch '{}' does not exist yet — ready for initial push.",
                    target_branch
                ));
            }
            return Err(anyhow::anyhow!("Fetch failed: {}", err.message()));
        }

        let fetch_head = match repo.find_reference("FETCH_HEAD") {
            Ok(reference) => reference,
            Err(_) => {
                return Ok(format!(
                    "Remote repository has no commits on '{}' yet — ready for initial push.",
                    target_branch
                ));
            }
        };
        let fetch_commit = repo.reference_to_annotated_commit(&fetch_head)?;
        let (analysis, _pref) = repo.merge_analysis(&[&fetch_commit])?;

        if analysis.is_up_to_date() {
            return Ok(format!("Already up to date with origin/{}.", target_branch));
        }

        let refname = format!("refs/heads/{}", target_branch);
        if analysis.is_unborn() {
            repo.reference(
                &refname,
                fetch_commit.id(),
                true,
                "ShulkerSync initial pull",
            )?;
            repo.set_head(&refname)?;
            let mut checkout_opts = CheckoutBuilder::new();
            checkout_opts.force();
            repo.checkout_head(Some(&mut checkout_opts))?;
            return Ok(format!("Pulled initial branch '{}' from origin.", target_branch));
        }

        if analysis.is_fast_forward() {
            match repo.find_reference(&refname) {
                Ok(mut reference) => {
                    reference.set_target(fetch_commit.id(), "ShulkerSync fast-forward pull")?;
                }
                Err(_) => {
                    repo.reference(&refname, fetch_commit.id(), true, "ShulkerSync fast-forward pull")?;
                }
            }
            repo.set_head(&refname)?;
            let mut checkout_opts = CheckoutBuilder::new();
            checkout_opts.force();
            repo.checkout_head(Some(&mut checkout_opts))?;
            return Ok(format!("Fast-forwarded '{}' to latest remote commit.", target_branch));
        }

        if analysis.is_normal() {
            let head_commit = repo.head()?.peel_to_commit()?;
            let remote_commit = repo.find_commit(fetch_commit.id())?;
            let mut merge_opts = MergeOptions::new();
            let mut checkout_opts = CheckoutBuilder::new();
            checkout_opts.allow_conflicts(true);
            checkout_opts.force();
            let merge_res = repo.merge(&[&fetch_commit], Some(&mut merge_opts), Some(&mut checkout_opts));

            let has_conflicts = merge_res.is_err()
                || repo.index().map(|idx| idx.has_conflicts()).unwrap_or(true);

            if has_conflicts {
                // Binary world files (level.dat / region/*.mca) or unrelated initial commits cannot be 3-way merged;
                // cleanly sync working tree to latest origin/<branch> so Pull always succeeds reliably.
                let _ = repo.cleanup_state();
                repo.reference(
                    &refname,
                    remote_commit.id(),
                    true,
                    "ShulkerSync sync to remote branch",
                )?;
                repo.set_head(&refname)?;
                let mut reset_checkout = CheckoutBuilder::new();
                reset_checkout.force();
                repo.reset(
                    remote_commit.as_object(),
                    git2::ResetType::Hard,
                    Some(&mut reset_checkout),
                )?;
                return Ok(format!(
                    "Synced local server files to latest origin/{}.",
                    target_branch
                ));
            }

            let mut index = repo.index()?;
            let tree_id = index.write_tree_to(repo)?;
            let tree = repo.find_tree(tree_id)?;
            let signature = Signature::now("ShulkerSync", "sync@shulkersync.local")?;
            repo.commit(
                Some("HEAD"),
                &signature,
                &signature,
                &format!("Merge origin/{}", target_branch),
                &tree,
                &[&head_commit, &remote_commit],
            )?;
            let _ = repo.cleanup_state();
            return Ok(format!("Merged latest changes from origin/{}.", target_branch));
        }

        Ok(format!("Synced with origin/{}.", target_branch))
    }

    pub fn push(
        repo: &Repository,
        credentials: Option<&GitCredentials>,
        branch: &str,
        message: &str,
    ) -> Result<String> {
        let target_branch = if branch.trim().is_empty() { "main" } else { branch.trim() };
        let refname = format!("refs/heads/{}", target_branch);
        let mut remote = repo
            .find_remote("origin")
            .context("No 'origin' remote configured for this server repository")?;

        let mut index = repo.index()?;
        index.add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)?;
        index.update_all(["*"].iter(), None)?;
        index.write()?;

        let tree_id = index.write_tree()?;
        let tree = repo.find_tree(tree_id)?;
        let signature = Signature::now("ShulkerSync", "sync@shulkersync.local")?;

        let created_commit = match repo.head().ok().and_then(|h| h.peel_to_commit().ok()) {
            None => {
                repo.commit(
                    Some(&refname),
                    &signature,
                    &signature,
                    message,
                    &tree,
                    &[],
                )?;
                repo.set_head(&refname)?;
                true
            }
            Some(parent_commit) => {
                // Ensure the target branch ref points at HEAD before committing/pushing
                if repo.find_reference(&refname).is_err() {
                    repo.reference(&refname, parent_commit.id(), true, "Align target branch")?;
                }
                repo.set_head(&refname)?;
                if parent_commit.tree_id() != tree_id {
                    repo.commit(
                        Some(&refname),
                        &signature,
                        &signature,
                        message,
                        &tree,
                        &[&parent_commit],
                    )?;
                    true
                } else {
                    false
                }
            }
        };

        let mut callbacks = RemoteCallbacks::new();
        if let Some(creds) = credentials.cloned() {
            callbacks.credentials(move |_url, _username, _allowed| {
                Cred::userpass_plaintext(&creds.username, &creds.token)
            });
        }

        let mut push_opts = PushOptions::new();
        push_opts.remote_callbacks(callbacks);

        remote
            .push(&[&format!("{}:{}", refname, refname)], Some(&mut push_opts))
            .map_err(|err| anyhow::anyhow!("Push failed: {}", err.message()))?;

        if let Ok(mut cfg) = repo.config() {
            let _ = cfg.set_str(&format!("branch.{}.remote", target_branch), "origin");
            let _ = cfg.set_str(&format!("branch.{}.merge", target_branch), &refname);
        }

        if created_commit {
            Ok(format!("Committed and pushed changes to origin/{}.", target_branch))
        } else {
            Ok(format!("Pushed '{}' to origin (working tree clean).", target_branch))
        }
    }

    pub fn has_changes(repo: &Repository) -> Result<bool> {
        let mut status_opts = git2::StatusOptions::new();
        status_opts.include_untracked(true);
        status_opts.recurse_untracked_dirs(true);
        status_opts.exclude_submodules(true);

        let statuses = repo.statuses(Some(&mut status_opts))?;
        Ok(!statuses.is_empty())
    }

    pub fn get_status(repo: &Repository) -> Result<Vec<GitFileStatus>> {
        let mut status_opts = git2::StatusOptions::new();
        status_opts.include_untracked(true);
        status_opts.recurse_untracked_dirs(true);
        status_opts.exclude_submodules(true);

        let statuses = repo.statuses(Some(&mut status_opts))?;
        let mut result = Vec::new();

        for entry in statuses.iter() {
            let path = entry.path().unwrap_or("").to_string();
            let status = entry.status();
            let staged = status.intersects(
                git2::Status::INDEX_NEW
                    | git2::Status::INDEX_MODIFIED
                    | git2::Status::INDEX_DELETED
                    | git2::Status::INDEX_RENAMED
                    | git2::Status::INDEX_TYPECHANGE,
            );
            result.push(GitFileStatus {
                path,
                status: format!("{:?}", status),
                staged,
            });
        }

        Ok(result)
    }
}

const GITIGNORE_TEMPLATE: &str = r#"# Minecraft Server binaries & runtime caches (re-downloaded automatically)
server.jar
libraries/
versions/
cache/
bundler/

# Logs & crashes
logs/*
*.log
crash-reports/*
dumps/*

# World backups (keep latest locally)
backups/*

# Runtime & locks
*.pid
.shulkersync.pid
*.lock
session.lock

# IDE
.vscode/
.idea/
*.swp
*.swo

# OS
.DS_Store
Thumbs.db
"#;

// ==================== Server Management ====================

pub struct ServerManager;

impl ServerManager {
    pub async fn start_server(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
    ) -> Result<()> {
        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(&server_id).cloned()
        };

        let Some(config) = config else {
            return Err(anyhow::anyhow!("Server not found: {}", server_id));
        };

        if state.processes.lock().await.contains_key(&server_id) {
            return Err(anyhow::anyhow!("Server is already running"));
        }

        Self::update_status(&state, &server_id, ServerState::Starting, None).await;
        {
            state.recent_output.lock().unwrap().insert(server_id.clone(), Vec::new());
            if let Some(status) = state.statuses.lock().unwrap().get_mut(&server_id) {
                status.last_exit_code = None;
                status.crash_reason = None;
                status.crash_details = None;
            }
            if let Some(players) = state.live_players.lock().unwrap().get_mut(&server_id) {
                for p in players.values_mut() {
                    p.online = false;
                }
            }
        }

        let mut config = config;
        let is_guest = *state.guest_mode.lock().unwrap();
        let has_git_repo = config
            .git_repo_url
            .as_deref()
            .map(str::trim)
            .map(|u| !u.is_empty())
            .unwrap_or(false);
        if !is_guest && has_git_repo {
            Self::update_status(&state, &server_id, ServerState::Syncing, None).await;
            Self::emit_launch_progress(
                &app,
                &server_id,
                "checking_updates",
                22,
                "Checking remote repository for world, mods & settings updates…",
            );
            match GitSync::sync_before_start(&app, &state, &config).await {
                Ok(msg) => {
                    Self::emit_log(&app, &server_id, LogLevel::Info, &format!("Pre-start sync: {}", msg));
                    Self::emit_launch_progress(&app, &server_id, "synced", 58, &msg);
                    // Reload config in case server-manifest.json updated name/settings/icon
                    if let Some(refreshed) = state.servers.lock().unwrap().get(&server_id).cloned() {
                        config = refreshed;
                    }
                }
                Err(e) => {
                    Self::emit_log(&app, &server_id, LogLevel::Error, &format!("Pre-start sync failed: {}", e));
                }
            }
            Self::update_status(&state, &server_id, ServerState::Starting, None).await;
        } else {
            Self::emit_launch_progress(&app, &server_id, "preparing", 35, "Preparing server environment…");
        }

        let server_dir = PathBuf::from(&config.server_dir);
        if !server_dir.exists() {
            if let Err(err) = std::fs::create_dir_all(&server_dir) {
                let reason = format!("Could not create server directory {}: {}", server_dir.display(), err);
                Self::record_startup_failure(&app, &state, &server_id, &reason).await;
                return Err(anyhow::anyhow!(reason));
            }
        }
        if let Err(err) = server_extras::ensure_eula_accepted(&server_dir) {
            Self::record_startup_failure(&app, &state, &server_id, &err).await;
            return Err(anyhow::anyhow!(err));
        }

        if config.server_launch_args.is_empty()
            && !server_dir.join(&config.server_jar).is_file()
        {
            let reason = format!(
                "Server JAR '{}' was not found in {}",
                config.server_jar,
                server_dir.display()
            );
            Self::record_startup_failure(&app, &state, &server_id, &reason).await;
            return Err(anyhow::anyhow!(reason));
        }

        if let Some(orphan_pid) = server_extras::cleanup_orphaned_server_pid(&server_dir) {
            Self::emit_log(
                &app,
                &server_id,
                LogLevel::Warn,
                &format!(
                    "Terminated orphaned Java server process (PID {}) that was holding world/session.lock.",
                    orphan_pid
                ),
            );
        }

        // Auto-strip any client-only mods from modded server `mods/` before starting Java
        if matches!(
            config.r#type.to_lowercase().as_str(),
            "fabric" | "forge" | "neoforge" | "quilt" | "custom"
        ) {
            let purge = server_extras::purge_client_only_mods_in_dir(&server_dir, None);
            if purge.removed_count > 0 {
                let preview = purge.removed_names.iter().take(6).cloned().collect::<Vec<_>>().join(", ");
                let suffix = if purge.removed_names.len() > 6 { "…" } else { "" };
                Self::emit_log(
                    &app,
                    &server_id,
                    LogLevel::Warn,
                    &format!(
                        "Automatically removed {} client-only mod{} before startup: {}{}",
                        purge.removed_count,
                        if purge.removed_count == 1 { "" } else { "s" },
                        preview,
                        suffix
                    ),
                );
            }
        }

        // Auto-install exact required Java if auto-detect is enabled and the required major version is missing
        if config.java_auto_detect {
            let req_major = server_extras::required_java_major_for_mc(&config.version);
            let detected = JavaManager::detect_java().await.unwrap_or_default();
            if !server_extras::has_exact_java_major(&detected, req_major)
                && matches!(req_major, 8 | 11 | 17 | 21 | 25)
            {
                Self::emit_launch_progress(
                    &app,
                    &server_id,
                    "installing_java",
                    68,
                    &format!("Installing required Java {} (Eclipse Temurin)…", req_major),
                );
                Self::emit_log(
                    &app,
                    &server_id,
                    LogLevel::Info,
                    &format!(
                        "Minecraft {} requires Java {}, which was not found locally. Downloading Eclipse Temurin {}…",
                        config.version, req_major, req_major
                    ),
                );
                match JavaManager::download_java(app.clone(), req_major.to_string()).await {
                    Ok(installed_path) => {
                        Self::emit_log(
                            &app,
                            &server_id,
                            LogLevel::Info,
                            &format!("Installed Java {} at {}", req_major, installed_path),
                        );
                    }
                    Err(err) => {
                        Self::emit_log(
                            &app,
                            &server_id,
                            LogLevel::Warn,
                            &format!(
                                "Auto-install of Java {} failed ({}); will try available system Java.",
                                req_major, err
                            ),
                        );
                    }
                }
            }
        }

        let (java_cmd, java_note) = server_extras::resolve_java_for_server(&config).await;
        Self::emit_log(&app, &server_id, LogLevel::Info, &java_note);

        let mut mem_min = server_extras::normalize_jvm_memory_arg(&config.memory_min, "1G");
        let mem_max = server_extras::normalize_jvm_memory_arg(&config.memory_max, "2G");
        if let (Some(min_mb), Some(max_mb)) = (
            server_extras::parse_memory_mb(&mem_min),
            server_extras::parse_memory_mb(&mem_max),
        ) {
            if min_mb > max_mb {
                mem_min = mem_max.clone();
            }
        }

        let mut args = vec![
            format!("-Xms{}", mem_min),
            format!("-Xmx{}", mem_max),
        ];
        if config.jvm_args.is_empty() {
            // Apply modern G1GC (Aikar-tuned) flags automatically so Minecraft servers don't lag on GC pauses
            let max_mb = server_extras::parse_memory_mb(&mem_max).unwrap_or(2048);
            let (new_size, max_new_size, region_size, reserve, ihoc) = if max_mb >= 12288 {
                ("40", "50", "16M", "15", "20")
            } else {
                ("30", "40", "8M", "20", "15")
            };
            args.extend([
                "-XX:+UseG1GC".to_string(),
                "-XX:+ParallelRefProcEnabled".to_string(),
                "-XX:MaxGCPauseMillis=200".to_string(),
                "-XX:+UnlockExperimentalVMOptions".to_string(),
                "-XX:+DisableExplicitGC".to_string(),
                "-XX:+AlwaysPreTouch".to_string(),
                format!("-XX:G1NewSizePercent={}", new_size),
                format!("-XX:G1MaxNewSizePercent={}", max_new_size),
                format!("-XX:G1HeapRegionSize={}", region_size),
                format!("-XX:G1ReservePercent={}", reserve),
                "-XX:G1HeapWastePercent=5".to_string(),
                "-XX:G1MixedGCCountTarget=4".to_string(),
                format!("-XX:InitiatingHeapOccupancyPercent={}", ihoc),
                "-XX:G1MixedGCLiveThresholdPercent=90".to_string(),
                "-XX:G1RSetUpdatingPauseTimePercent=5".to_string(),
                "-XX:SurvivorRatio=32".to_string(),
                "-XX:+PerfDisableSharedMem".to_string(),
                "-XX:MaxTenuringThreshold=1".to_string(),
            ]);
        } else {
            args.extend(config.jvm_args.clone());
        }
        if config.server_launch_args.is_empty() {
            args.extend(["-jar".to_string(), config.server_jar.clone()]);
        } else {
            if config.server_launch_args.iter().any(|a| a == "@user_jvm_args.txt")
                && !server_dir.join("user_jvm_args.txt").exists()
            {
                let _ = std::fs::write(
                    server_dir.join("user_jvm_args.txt"),
                    "# ShulkerSync JVM launch arguments\n",
                );
            }
            for raw_arg in &config.server_launch_args {
                if cfg!(target_os = "windows") && raw_arg.ends_with("/unix_args.txt") {
                    let win_candidate = raw_arg.replace("/unix_args.txt", "/win_args.txt");
                    let rel = win_candidate.trim_start_matches('@');
                    if server_dir.join(rel).is_file() {
                        args.push(win_candidate);
                        continue;
                    }
                }
                args.push(raw_arg.clone());
            }
        }
        args.push("nogui".to_string());

        Self::emit_launch_progress(&app, &server_id, "launching", 82, "Starting Minecraft JVM process…");
        Self::emit_log(&app, &server_id, LogLevel::Info, &format!("Starting server with: {} {}", java_cmd, args.join(" ")));

        let mut cmd = TokioCommand::new(&java_cmd);
        cmd.args(&args)
            .current_dir(&server_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        server_extras::apply_no_window_tokio(&mut cmd);

        let child = match cmd.spawn() {
            Ok(child) => child,
            Err(err) => {
                let reason = format!(
                    "Failed to spawn Java process ({}): {}. Verify Java installation in the 'Java & RAM' tab.",
                    java_cmd, err
                );
                Self::record_startup_failure(&app, &state, &server_id, &reason).await;
                return Err(anyhow::anyhow!(reason));
            }
        };

        let pid = child.id().unwrap_or(0);
        server_extras::write_server_pid_file(&server_dir, pid);

        {
            let mut processes = state.processes.lock().await;
            processes.insert(server_id.clone(), child);
        }

        Self::update_status(&state, &server_id, ServerState::Running, Some(pid)).await;
        Self::update_start_time(&state, &server_id).await;
        Self::emit_launch_progress(&app, &server_id, "ready", 100, "Server process launched.");

        state.discord_rpc.update_activity(DiscordRpcActivity {
            server_id: server_id.clone(),
            server_name: config.name.clone(),
            mc_version: config.version.clone(),
            players_online: 0,
            max_players: config.max_players,
            world_time: "Day 1 · 06:00 (Day)".to_string(),
            started_at_unix: now_unix(),
        });

        Self::start_log_reader(app.clone(), state.clone(), server_id.clone()).await;
        Self::monitor_server_process(app.clone(), state.inner().clone(), server_id.clone());

        let is_guest = *state.guest_mode.lock().unwrap();
        if !is_guest && config.git_auto_sync && config.git_repo_url.is_some() {
            // Only periodic auto-sync with safe interval; never run live recursive file-watcher git commits while MC writes chunks
            GitSync::start_auto_sync(app.clone(), state.clone(), server_id.clone(), config.git_sync_interval_secs.max(300)).await;
        }
        Self::start_metrics_collector(app.clone(), state.clone(), server_id.clone()).await;
        Self::start_autopilot_scheduler(app.clone(), state.inner().clone(), server_id.clone());

        Ok(())
    }

    pub async fn stop_server(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
    ) -> Result<()> {
        Self::update_status(&state, &server_id, ServerState::Stopping, None).await;

        {
            let mut handles = state.sync_handles.lock().unwrap();
            if let Some(handle) = handles.remove(&server_id) {
                handle.abort();
            }
        }
        {
            let mut handles = state.autopilot_handles.lock().unwrap();
            if let Some(handle) = handles.remove(&server_id) {
                handle.abort();
            }
        }
        {
            let mut handles = state.metrics_handles.lock().unwrap();
            if let Some(handle) = handles.remove(&server_id) {
                handle.abort();
            }
        }
        {
            let mut watchers = state.file_watchers.lock().unwrap();
            watchers.remove(&server_id);
        }

        let child = state.processes.lock().await.remove(&server_id);
        if let Some(mut child) = child {
            if let Some(mut stdin) = child.stdin.take() {
                use tokio::io::AsyncWriteExt;
                let stop_cmd: &[u8] = if cfg!(target_os = "windows") {
                    b"stop\r\n"
                } else {
                    b"stop\n"
                };
                let _ = stdin.write_all(stop_cmd).await;
                let _ = stdin.flush().await;
                drop(stdin);
            }

            let timeout = Duration::from_secs(12);
            match tokio::time::timeout(timeout, child.wait()).await {
                Ok(Ok(status)) => {
                    Self::emit_log(&app, &server_id, LogLevel::Info, &format!("Server stopped with status: {}", status));
                }
                Ok(Err(e)) => {
                    Self::emit_log(&app, &server_id, LogLevel::Error, &format!("Error waiting for server: {}", e));
                }
                Err(_) => {
                    Self::emit_log(&app, &server_id, LogLevel::Warn, "Server didn't stop within 12s, forcing termination...");
                    let _ = child.kill().await;
                    let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
                }
            }
        }

        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(&server_id).cloned()
        };

        if let Some(ref config) = config {
            server_extras::remove_server_pid_file(Path::new(&config.server_dir));
        }

        if let Some(players) = state.live_players.lock().unwrap().get_mut(&server_id) {
            for p in players.values_mut() {
                p.online = false;
            }
        }
        state.discord_rpc.clear_for_server(&server_id);
        Self::update_status(&state, &server_id, ServerState::Stopped, None).await;
        let _ = app.emit("server-state", serde_json::json!({
            "serverId": server_id,
            "state": "stopped",
        }));

        // Always run automatic post-stop Git sync in background when a repo is linked (and sync-on-stop is enabled)
        let is_guest = *state.guest_mode.lock().unwrap();
        if let Some(config) = config {
            let has_repo = config
                .git_repo_url
                .as_deref()
                .map(str::trim)
                .map(|u| !u.is_empty())
                .unwrap_or(false);
            if !is_guest && config.git_sync_on_stop && has_repo {
                let app_bg = app.clone();
                let state_bg = state.inner().clone();
                let sid_bg = server_id.clone();
                tokio::spawn(async move {
                    ServerManager::emit_log(
                        &app_bg,
                        &sid_bg,
                        LogLevel::Info,
                        "Auto-syncing world, mods, players & settings to GitHub after shutdown…",
                    );
                    if let Err(e) = GitSync::sync_after_stop_inner(&app_bg, &state_bg, &config).await {
                        ServerManager::emit_log(
                            &app_bg,
                            &sid_bg,
                            LogLevel::Error,
                            &format!("Post-stop sync failed: {}", e),
                        );
                    }
                });
            }
        }

        Ok(())
    }

    pub async fn restart_server(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
    ) -> Result<()> {
        Self::stop_server(app.clone(), state.clone(), server_id.clone()).await?;
        tokio::time::sleep(Duration::from_secs(2)).await;
        Self::start_server(app, state, server_id).await
    }

    pub async fn send_command(
        state: State<'_, AppState>,
        server_id: String,
        command: String,
    ) -> Result<()> {
        if command.trim().is_empty() {
            return Err(anyhow::anyhow!("Command cannot be empty"));
        }
        let mut processes = state.processes.lock().await;
        let child = processes
            .get_mut(&server_id)
            .ok_or_else(|| anyhow::anyhow!("Server is not running"))?;
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| anyhow::anyhow!("Server console input is unavailable"))?;
        use tokio::io::AsyncWriteExt;
        stdin.write_all(format!("{}\n", command.trim()).as_bytes()).await?;
        stdin.flush().await?;
        Ok(())
    }

    async fn start_log_reader(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
    ) {
        let (stdout, stderr) = {
            let mut processes = state.processes.lock().await;
            processes
                .get_mut(&server_id)
                .map(|child| (child.stdout.take(), child.stderr.take()))
                .unwrap_or((None, None))
        };
        let state_inner = state.inner().clone();
        if let Some(stdout) = stdout {
            tokio::spawn(Self::stream_output(app.clone(), state_inner.clone(), server_id.clone(), stdout));
        }
        if let Some(stderr) = stderr {
            tokio::spawn(Self::stream_output(app, state_inner, server_id, stderr));
        }
    }

    async fn stream_output<R>(app: AppHandle, state: AppState, server_id: String, output: R)
    where
        R: tokio::io::AsyncRead + Unpin + Send + 'static,
    {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let mut lines = BufReader::new(output).lines();
        let players_list_re = regex::Regex::new(r"There are (\d+) of a max of (\d+) players online").ok();
        let time_re = regex::Regex::new(r"The time is (\d+)").ok();

        loop {
            match lines.next_line().await {
                Ok(Some(line)) => {
                    {
                        let mut buf = state.recent_output.lock().unwrap();
                        let entry_buf = buf.entry(server_id.clone()).or_default();
                        entry_buf.push(line.clone());
                        if entry_buf.len() > 45 {
                            let excess = entry_buf.len() - 45;
                            entry_buf.drain(0..excess);
                        }
                    }

                    // Track live players & world time for Discord RPC + Player Inspector + status
                    let mut players_update = server_extras::process_player_stdout_line(
                        &app,
                        &state,
                        &server_id,
                        &line,
                    );
                    let mut time_update: Option<String> = None;

                    if let Some(explicit_count) = players_update {
                        let mut statuses = state.statuses.lock().unwrap();
                        if let Some(status) = statuses.get_mut(&server_id) {
                            status.players_online = explicit_count;
                        }
                    } else if let Some(caps) = players_list_re.as_ref().and_then(|re| re.captures(&line)) {
                        if let Ok(online) = caps[1].parse::<u32>() {
                            let mut statuses = state.statuses.lock().unwrap();
                            if let Some(status) = statuses.get_mut(&server_id) {
                                status.players_online = online;
                            }
                            players_update = Some(online);
                        }
                    }

                    if let Some(caps) = time_re.as_ref().and_then(|re| re.captures(&line)) {
                        if let Ok(ticks) = caps[1].parse::<u64>() {
                            time_update = Some(format_minecraft_time(ticks));
                        }
                    } else if line.contains("Set the time to") {
                        if let Some(ticks) = line
                            .split("Set the time to")
                            .nth(1)
                            .and_then(|rest| rest.trim().split_whitespace().next())
                            .and_then(|val| val.parse::<u64>().ok())
                        {
                            time_update = Some(format_minecraft_time(ticks));
                        }
                    }

                    if players_update.is_some() || time_update.is_some() {
                        state.discord_rpc.update_live_stats(&server_id, players_update, time_update);
                    }

                    let entry = LogEntry {
                        id: Uuid::new_v4().to_string(),
                        timestamp: Local::now(),
                        level: Self::parse_log_level(&line),
                        message: line,
                        server_id: server_id.clone(),
                        source: None,
                        thread: None,
                    };
                    let _ = app.emit("server-log", &entry);
                }
                Ok(None) => break,
                Err(error) => {
                    Self::emit_log(
                        &app,
                        &server_id,
                        LogLevel::Error,
                        &format!("Could not read server output: {}", error),
                    );
                    break;
                }
            }
        }
    }

    fn monitor_server_process(app: AppHandle, state: AppState, server_id: String) {
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                let result = {
                    let mut processes = state.processes.lock().await;
                    match processes.get_mut(&server_id) {
                        Some(child) => child.try_wait(),
                        None => break,
                    }
                };
                match result {
                    Ok(Some(exit_status)) => {
                        state.processes.lock().await.remove(&server_id);
                        if let Some(handle) = state.metrics_handles.lock().unwrap().remove(&server_id) {
                            handle.abort();
                        }
                        if let Some(handle) = state.sync_handles.lock().unwrap().remove(&server_id) {
                            handle.abort();
                        }
                        if let Some(handle) = state.autopilot_handles.lock().unwrap().remove(&server_id) {
                            handle.abort();
                        }
                        state.file_watchers.lock().unwrap().remove(&server_id);

                        // Allow stdout/stderr reader tasks a brief window to flush final crash lines
                        tokio::time::sleep(Duration::from_millis(160)).await;

                        let exit_code = exit_status.code();
                        let recent = state
                            .recent_output
                            .lock()
                            .unwrap()
                            .get(&server_id)
                            .cloned()
                            .unwrap_or_default();
                        let cfg = state.servers.lock().unwrap().get(&server_id).cloned();
                        if let Some(ref c) = cfg {
                            server_extras::remove_server_pid_file(Path::new(&c.server_dir));
                        }

                        // Minecraft often exits with code 0 even after logging "Failed to start the minecraft server"
                        let is_crash = !exit_status.success() || server_extras::has_fatal_startup_log(&recent);
                        let new_state = if is_crash {
                            ServerState::Error
                        } else {
                            ServerState::Stopped
                        };

                        if let Some(players) = state.live_players.lock().unwrap().get_mut(&server_id) {
                            for p in players.values_mut() {
                                p.online = false;
                            }
                        }
                        let _ = app.emit(
                            "server-players-updated",
                            serde_json::json!({ "serverId": server_id }),
                        );

                        let crash_diagnosis = if is_crash {
                            Some(server_extras::analyze_server_crash(
                                &recent,
                                exit_code,
                                cfg.as_ref(),
                            ))
                        } else {
                            None
                        };

                        if let Some(status) = state.statuses.lock().unwrap().get_mut(&server_id) {
                            status.state = new_state.clone();
                            status.pid = None;
                            status.start_time = None;
                            status.players_online = 0;
                            status.last_exit_code = exit_code;
                            if let Some((ref reason, ref details)) = crash_diagnosis {
                                status.crash_reason = Some(reason.clone());
                                status.crash_details = Some(details.clone());
                            } else {
                                status.crash_reason = None;
                                status.crash_details = None;
                            }
                        }
                        state.discord_rpc.clear_for_server(&server_id);
                        state.tunnel_manager.stop_tunnel(Some(&app), &server_id).await;
                        let state_name = if is_crash { "error" } else { "stopped" };
                        let _ = app.emit("server-state", serde_json::json!({
                            "serverId": server_id,
                            "state": state_name,
                            "exitCode": exit_code,
                            "crashReason": crash_diagnosis.as_ref().map(|(r, _)| r),
                            "crashDetails": crash_diagnosis.as_ref().map(|(_, d)| d),
                        }));
                        if let Some((reason, details)) = crash_diagnosis {
                            let _ = app.emit("server-crash", serde_json::json!({
                                "serverId": server_id,
                                "exitCode": exit_code,
                                "reason": reason,
                                "details": details,
                            }));
                            Self::emit_log(
                                &app,
                                &server_id,
                                LogLevel::Error,
                                &format!("[Crash Diagnostic] {}", reason),
                            );
                        }
                        Self::emit_log(
                            &app,
                            &server_id,
                            if exit_status.success() { LogLevel::Info } else { LogLevel::Error },
                            &format!("Server process exited with status {}", exit_status),
                        );

                        // Also auto-sync on clean in-game `/stop` shutdown
                        let is_guest = *state.guest_mode.lock().unwrap();
                        if !is_crash && !is_guest {
                            if let Some(cfg_sync) = cfg.clone() {
                                let has_repo = cfg_sync
                                    .git_repo_url
                                    .as_deref()
                                    .map(str::trim)
                                    .map(|u| !u.is_empty())
                                    .unwrap_or(false);
                                if cfg_sync.git_sync_on_stop && has_repo {
                                    let app_bg = app.clone();
                                    let state_bg = state.clone();
                                    let sid_bg = server_id.clone();
                                    tokio::spawn(async move {
                                        let _ = GitSync::sync_after_stop_inner(&app_bg, &state_bg, &cfg_sync).await.map_err(|e| {
                                            ServerManager::emit_log(
                                                &app_bg,
                                                &sid_bg,
                                                LogLevel::Error,
                                                &format!("Post-stop sync failed: {}", e),
                                            );
                                        });
                                    });
                                }
                            }
                        }

                        // Autopilot Crash Watchdog: auto-restart if enabled and within 10-minute retry budget
                        if is_crash {
                            let ap_cfg = state
                                .autopilot_configs
                                .lock()
                                .unwrap()
                                .get(&server_id)
                                .cloned()
                                .unwrap_or_default();
                            if ap_cfg.auto_restart_on_crash && ap_cfg.max_crash_restarts > 0 {
                                let now = now_unix() as i64;
                                let window_start = now - 600;
                                let attempt_opt = {
                                    let mut hist = state.crash_restart_history.lock().unwrap();
                                    let list = hist.entry(server_id.clone()).or_default();
                                    list.retain(|ts| *ts >= window_start);
                                    if (list.len() as u32) < ap_cfg.max_crash_restarts {
                                        list.push(now);
                                        Some(list.len() as u32)
                                    } else {
                                        None
                                    }
                                };
                                if let Some(attempt) = attempt_opt {
                                    Self::emit_log(
                                        &app,
                                        &server_id,
                                        LogLevel::Warn,
                                        &format!(
                                            "[Autopilot] Server crashed — auto-restarting in 5s (attempt {}/{})…",
                                            attempt, ap_cfg.max_crash_restarts
                                        ),
                                    );
                                    let app_ap = app.clone();
                                    let sid_ap = server_id.clone();
                                    tokio::spawn(async move {
                                        tokio::time::sleep(Duration::from_secs(5)).await;
                                        let st = app_ap.state::<AppState>();
                                        let still_stopped = !st.processes.lock().await.contains_key(&sid_ap);
                                        if still_stopped {
                                            if let Err(err) =
                                                ServerManager::start_server(app_ap.clone(), st, sid_ap.clone()).await
                                            {
                                                ServerManager::emit_log(
                                                    &app_ap,
                                                    &sid_ap,
                                                    LogLevel::Error,
                                                    &format!("[Autopilot] Auto-restart failed: {}", err),
                                                );
                                            }
                                        }
                                    });
                                } else {
                                    Self::emit_log(
                                        &app,
                                        &server_id,
                                        LogLevel::Error,
                                        &format!(
                                            "[Autopilot] Reached max crash auto-restarts ({} in 10m). Stopping watchdog.",
                                            ap_cfg.max_crash_restarts
                                        ),
                                    );
                                }
                            }
                        }
                        break;
                    }
                    Ok(None) => {}
                    Err(error) => {
                        Self::emit_log(
                            &app,
                            &server_id,
                            LogLevel::Error,
                            &format!("Could not monitor server process: {}", error),
                        );
                        break;
                    }
                }
            }
        });
    }

    fn parse_log_level(line: &str) -> LogLevel {
        let line_lower = line.to_lowercase();
        if line_lower.contains("[error]") || line_lower.contains("exception") || line_lower.contains("error:") {
            LogLevel::Error
        } else if line_lower.contains("[warn]") || line_lower.contains("warning") {
            LogLevel::Warn
        } else if line_lower.contains("[debug]") {
            LogLevel::Debug
        } else {
            LogLevel::Info
        }
    }

    fn start_autopilot_scheduler(app: AppHandle, state: AppState, server_id: String) {
        let ap_cfg = state
            .autopilot_configs
            .lock()
            .unwrap()
            .get(&server_id)
            .cloned()
            .unwrap_or_default();
        if ap_cfg.scheduled_restart_hours == 0 {
            if let Some(old) = state.autopilot_handles.lock().unwrap().remove(&server_id) {
                old.abort();
            }
            return;
        }
        let total_secs = (ap_cfg.scheduled_restart_hours as u64) * 3600;
        let app_clone = app.clone();
        let sid = server_id.clone();
        let handle = tokio::spawn(async move {
            let warn = ap_cfg.warn_players_before_restart;
            if warn && total_secs > 300 {
                tokio::time::sleep(Duration::from_secs(total_secs - 300)).await;
                let st = app_clone.state::<AppState>();
                let _ = ServerManager::send_command(
                    st,
                    sid.clone(),
                    "say [ShulkerSync] Scheduled restart in 5 minutes.".to_string(),
                )
                .await;
                tokio::time::sleep(Duration::from_secs(240)).await;
                let st = app_clone.state::<AppState>();
                let _ = ServerManager::send_command(
                    st,
                    sid.clone(),
                    "say [ShulkerSync] Scheduled restart in 60 seconds!".to_string(),
                )
                .await;
                tokio::time::sleep(Duration::from_secs(50)).await;
                let st = app_clone.state::<AppState>();
                let _ = ServerManager::send_command(
                    st,
                    sid.clone(),
                    "say [ShulkerSync] Restarting in 10 seconds — saving world...".to_string(),
                )
                .await;
                let _ = ServerManager::send_command(
                    app_clone.state::<AppState>(),
                    sid.clone(),
                    "save-all".to_string(),
                )
                .await;
                tokio::time::sleep(Duration::from_secs(10)).await;
            } else {
                tokio::time::sleep(Duration::from_secs(total_secs)).await;
            }

            let st = app_clone.state::<AppState>();
            let is_running = st.processes.lock().await.contains_key(&sid);
            if !is_running {
                return;
            }
            ServerManager::emit_log(
                &app_clone,
                &sid,
                LogLevel::Info,
                "[Autopilot] Running scheduled graceful restart…",
            );
            let _ = ServerManager::stop_server(app_clone.clone(), st, sid.clone()).await;
            if ap_cfg.backup_before_restart {
                let bkp = BackupInfo {
                    id: format!("bkp_{}", Uuid::new_v4().simple()),
                    server_id: sid.clone(),
                    name: format!("Autopilot Pre-Restart {}", Local::now().format("%Y-%m-%d %H:%M")),
                    r#type: "world_only".to_string(),
                    status: "pending".to_string(),
                    path: String::new(),
                    size: 0,
                    worlds: vec![],
                    started_at: Local::now(),
                    completed_at: None,
                    error: None,
                    metadata: HashMap::new(),
                };
                let _ = BackupManager::create_backup(
                    app_clone.clone(),
                    app_clone.state::<AppState>(),
                    sid.clone(),
                    bkp,
                )
                .await;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
            let _ = ServerManager::start_server(app_clone.clone(), app_clone.state::<AppState>(), sid).await;
        });

        let mut handles = state.autopilot_handles.lock().unwrap();
        if let Some(old) = handles.insert(server_id, handle) {
            old.abort();
        }
    }

    async fn start_metrics_collector(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
    ) {
        let processes = state.processes.clone();
        let server_id_clone = server_id.clone();

        let handle = tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(5));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

            loop {
                interval.tick().await;

                let pid = {
                    let procs = processes.lock().await;
                    procs.get(&server_id_clone).and_then(|c| c.id())
                };

                if let Some(pid) = pid {
                    if let Ok(metrics) = Self::collect_metrics(pid).await {
                        let _ = app.emit("server-metrics", serde_json::json!({
                            "server_id": server_id_clone,
                            "metrics": metrics
                        }));
                    }
                } else {
                    break;
                }
            }
        });

        let mut handles = state.metrics_handles.lock().unwrap();
        if let Some(old) = handles.insert(server_id, handle) {
            old.abort();
        }
    }

    async fn collect_metrics(pid: u32) -> Result<serde_json::Value> {
        let metrics = tokio::task::spawn_blocking(move || {
            let mut sys = System::new();
            let target_pid = Pid::from_u32(pid);
            // Refresh ONLY the target server PID instead of enumerating every process on Windows
            sys.refresh_process(target_pid);
            sys.refresh_memory();
            let total_mem = sys.total_memory();
            if let Some(proc_info) = sys.process(target_pid) {
                serde_json::json!({
                    "memory_used": proc_info.memory(),
                    "memory_max": total_mem,
                    "cpu_usage": proc_info.cpu_usage(),
                    "tps": 20.0,
                    "player_count": 0,
                    "entities": 0,
                    "tile_entities": 0,
                    "chunks_loaded": 0
                })
            } else {
                serde_json::json!({
                    "memory_used": 0,
                    "memory_max": total_mem,
                    "cpu_usage": 0.0,
                    "tps": 20.0,
                    "player_count": 0,
                    "entities": 0,
                    "tile_entities": 0,
                    "chunks_loaded": 0
                })
            }
        })
        .await?;
        Ok(metrics)
    }

    async fn update_status(
        state: &State<'_, AppState>,
        server_id: &str,
        new_state: ServerState,
        pid: Option<u32>,
    ) {
        let mut statuses = state.statuses.lock().unwrap();
        let status = statuses.entry(server_id.to_string()).or_insert(ServerStatus {
            id: server_id.to_string(),
            state: ServerState::Stopped,
            pid: None,
            memory_usage_mb: None,
            cpu_usage: None,
            uptime_secs: None,
            last_sync: None,
            sync_status: SyncStatus::Idle,
            sync_error: None,
            players_online: 0,
            max_players: 20,
            motd: "A Minecraft Server".to_string(),
            tps: None,
            start_time: None,
            last_exit_code: None,
            crash_reason: None,
            crash_details: None,
        });
        
        status.state = new_state;
        if let Some(pid) = pid {
            status.pid = Some(pid);
        }
    }

    async fn update_start_time(
        state: &State<'_, AppState>,
        server_id: &str,
    ) {
        let mut statuses = state.statuses.lock().unwrap();
        if let Some(status) = statuses.get_mut(server_id) {
            status.start_time = Some(Local::now());
        }
    }

    fn emit_log(app: &AppHandle, server_id: &str, level: LogLevel, message: &str) {
        let entry = LogEntry {
            id: Uuid::new_v4().to_string(),
            timestamp: Local::now(),
            level,
            message: message.to_string(),
            server_id: server_id.to_string(),
            source: None,
            thread: None,
        };
        let _ = app.emit("server-log", &entry);
    }

    async fn record_startup_failure(
        app: &AppHandle,
        state: &AppState,
        server_id: &str,
        reason: &str,
    ) {
        Self::emit_log(app, server_id, LogLevel::Error, reason);
        {
            let mut statuses = state.statuses.lock().unwrap();
            if let Some(status) = statuses.get_mut(server_id) {
                status.state = ServerState::Error;
                status.pid = None;
                status.start_time = None;
                status.crash_reason = Some(reason.to_string());
                status.crash_details = Some(vec![reason.to_string()]);
            }
        }
        let _ = app.emit("server-state", serde_json::json!({
            "serverId": server_id,
            "state": "error",
            "crashReason": reason,
            "crashDetails": [reason],
        }));
        let _ = app.emit("server-crash", serde_json::json!({
            "serverId": server_id,
            "reason": reason,
            "details": [reason],
        }));
    }

    pub fn emit_launch_progress(
        app: &AppHandle,
        server_id: &str,
        stage: &str,
        percent: u8,
        message: &str,
    ) {
        let _ = app.emit(
            "server-launch-progress",
            serde_json::json!({
                "serverId": server_id,
                "stage": stage,
                "percent": percent,
                "message": message,
            }),
        );
    }

    pub fn emit_public_log(app: &AppHandle, server_id: &str, message: &str) {
        Self::emit_log(app, server_id, LogLevel::Info, message);
    }
}

// ==================== Git Sync ====================

pub struct GitSync;

impl GitSync {
    fn resolve_credentials(state: &AppState, config: &ServerConfig) -> Option<GitCredentials> {
        if let (Some(u), Some(t)) = (config.git_username.as_ref(), config.git_token.as_ref()) {
            if !u.trim().is_empty() && !t.trim().is_empty() {
                return Some(GitCredentials {
                    username: u.trim().to_string(),
                    token: t.trim().to_string(),
                });
            }
        }
        if let Ok(token) = read_github_token(state) {
            if !token.trim().is_empty() {
                return Some(GitCredentials {
                    username: "x-access-token".to_string(),
                    token: token.trim().to_string(),
                });
            }
        }
        None
    }

    fn collect_live_player_names(state: &AppState, server_id: &str) -> Vec<String> {
        state
            .live_players
            .lock()
            .ok()
            .and_then(|map| map.get(server_id).map(|m| m.keys().cloned().collect()))
            .unwrap_or_default()
    }

    async fn apply_pulled_manifest(app: &AppHandle, state: &AppState, server_id: &str) {
        let updated_cfg = {
            let mut servers = state.servers.lock().unwrap();
            if let Some(cfg) = servers.get_mut(server_id) {
                let dir = PathBuf::from(&cfg.server_dir);
                if server_extras::apply_server_manifest_to_config(&dir, cfg) {
                    Some(cfg.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };
        if updated_cfg.is_some() {
            let _ = persist_servers(state).await;
            let all = state.servers.lock().unwrap().clone();
            let _ = app.emit("servers-updated", &all);
        }
    }

    /// Ensures every server in a shared storage repository gets its own isolated branch (`server/<id>`)
    /// so multiple servers never overwrite each other on `main` or rename one another via foreign manifests.
    pub fn effective_branch(server_id: &str, configured_branch: &str) -> String {
        let trimmed = configured_branch.trim();
        let is_default_shared = trimmed.is_empty()
            || trimmed.eq_ignore_ascii_case("main")
            || trimmed.eq_ignore_ascii_case("master");
        if is_default_shared {
            let safe_id: String = server_id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
                .collect();
            format!("server/{}", safe_id.trim_matches('-'))
        } else {
            trimmed.to_string()
        }
    }

    pub async fn sync_before_start(
        app: &AppHandle,
        state: &State<'_, AppState>,
        config: &ServerConfig,
    ) -> Result<String> {
        Self::set_sync_status(state, &config.id, SyncStatus::Syncing).await;

        let config_clone = config.clone();
        let effective_branch = Self::effective_branch(&config.id, &config.git_branch);
        let credentials = Self::resolve_credentials(state, config);

        let result = tokio::task::spawn_blocking(move || -> Result<String> {
            let repo_path = PathBuf::from(&config_clone.server_dir);
            let repo = GitManager::ensure_repo(
                &repo_path,
                config_clone.git_repo_url.as_deref(),
                &effective_branch,
                &config_clone.git_ignored_paths,
            )?;
            GitManager::pull(&repo, credentials.as_ref(), &effective_branch)
        })
        .await
        .map_err(|e| anyhow::anyhow!("Sync task failed: {}", e))?;

        match result {
            Ok(msg) => {
                Self::apply_pulled_manifest(app, state, &config.id).await;
                Self::set_sync_status(state, &config.id, SyncStatus::Success).await;
                Self::update_last_sync(state, &config.id).await;
                let _ = app.emit("sync-status", serde_json::json!({
                    "server_id": config.id,
                    "status": "success",
                    "message": msg
                }));
                Ok(msg)
            }
            Err(err) => {
                Self::set_sync_status(state, &config.id, SyncStatus::Error(err.to_string())).await;
                Err(err)
            }
        }
    }

    pub async fn sync_after_stop_inner(
        app: &AppHandle,
        state: &AppState,
        config: &ServerConfig,
    ) -> Result<()> {
        Self::set_sync_status(state, &config.id, SyncStatus::Syncing).await;

        let config_clone = config.clone();
        let effective_branch = Self::effective_branch(&config.id, &config.git_branch);
        let live_names = Self::collect_live_player_names(state, &config.id);
        let credentials = Self::resolve_credentials(state, config);
        let message = format!("Auto-sync: Server stopped at {}", Local::now().format("%Y-%m-%d %H:%M:%S"));

        let result = tokio::task::spawn_blocking(move || -> Result<String> {
            let repo_path = PathBuf::from(&config_clone.server_dir);
            let _ = server_extras::write_server_manifest(&repo_path, &config_clone, &live_names);
            let repo = GitManager::ensure_repo(
                &repo_path,
                config_clone.git_repo_url.as_deref(),
                &effective_branch,
                &config_clone.git_ignored_paths,
            )?;
            GitManager::push(&repo, credentials.as_ref(), &effective_branch, &message)
        })
        .await
        .map_err(|e| anyhow::anyhow!("Sync task failed: {}", e))?;

        match result {
            Ok(msg) => {
                Self::set_sync_status(state, &config.id, SyncStatus::Success).await;
                Self::update_last_sync(state, &config.id).await;
                let _ = app.emit("sync-status", serde_json::json!({
                    "server_id": config.id,
                    "status": "success",
                    "message": msg
                }));
                Ok(())
            }
            Err(err) => {
                Self::set_sync_status(state, &config.id, SyncStatus::Error(err.to_string())).await;
                Err(err)
            }
        }
    }

    pub async fn start_auto_sync(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
        interval_secs: u64,
    ) {
        if interval_secs < 60 {
            return; // Minimum 60 seconds
        }

        let app_clone = app.clone();
        let state_clone = state.inner().clone();
        let server_id_clone = server_id.clone();

        let handle = tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(interval_secs));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            // Skip immediate first tick so we don't git-push right as the server finishes starting
            interval.tick().await;
            
            loop {
                interval.tick().await;
                
                // Check if server is still running and auto-sync is enabled
                let should_sync = {
                    let servers = state_clone.servers.lock().unwrap();
                    let statuses = state_clone.statuses.lock().unwrap();
                    
                    if let (Some(config), Some(status)) = (servers.get(&server_id_clone), statuses.get(&server_id_clone)) {
                        config.git_auto_sync 
                            && config.git_repo_url.is_some() 
                            && status.state == ServerState::Running
                    } else {
                        false
                    }
                };
                
                if !should_sync {
                    break;
                }
                
                let _ = Self::auto_sync(&app_clone, &state_clone, &server_id_clone).await;
            }
        });

        let mut handles = state.sync_handles.lock().unwrap();
        if let Some(old) = handles.insert(server_id, handle) {
            old.abort();
        }
    }

    pub async fn auto_sync(
        app: &AppHandle,
        state: &AppState,
        server_id: &str,
    ) -> Result<()> {
        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(server_id).cloned()
        };

        let Some(config) = config else { return Ok(()) };
        if config.git_repo_url.is_none() { return Ok(()); }

        let credentials = Self::resolve_credentials(state, &config);
        let effective_branch = Self::effective_branch(&config.id, &config.git_branch);
        let config_clone = config.clone();
        let message = format!("Auto-sync: Changes at {}", Local::now().format("%Y-%m-%d %H:%M:%S"));

        let changed_and_pushed = tokio::task::spawn_blocking(move || -> Result<Option<String>> {
            let repo_path = PathBuf::from(&config_clone.server_dir);
            let repo = GitManager::ensure_repo(
                &repo_path,
                config_clone.git_repo_url.as_deref(),
                &effective_branch,
                &config_clone.git_ignored_paths,
            )?;
            if !GitManager::has_changes(&repo)? {
                return Ok(None);
            }
            let msg = GitManager::push(&repo, credentials.as_ref(), &effective_branch, &message)?;
            Ok(Some(msg))
        })
        .await
        .map_err(|e| anyhow::anyhow!("Auto-sync task failed: {}", e))??;

        if let Some(msg) = changed_and_pushed {
            Self::set_sync_status(state, server_id, SyncStatus::Success).await;
            Self::update_last_sync(state, server_id).await;

            let _ = app.emit("sync-status", serde_json::json!({
                "server_id": server_id,
                "status": "success",
                "message": msg
            }));
        }

        Ok(())
    }

    pub async fn manual_sync(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
        direction: SyncDirection,
    ) -> Result<String> {
        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(&server_id).cloned()
        };

        let Some(config) = config else { return Err(anyhow::anyhow!("Server not found")) };
        if config.git_repo_url.as_deref().map(str::trim).unwrap_or("").is_empty() {
            return Err(anyhow::anyhow!("No Git repository URL configured for this server"));
        }

        Self::set_sync_status(&state, &server_id, SyncStatus::Syncing).await;
        let credentials = Self::resolve_credentials(&state, &config);
        let live_names = Self::collect_live_player_names(&state, &server_id);
        let effective_branch = Self::effective_branch(&config.id, &config.git_branch);
        let config_clone = config.clone();
        let commit_msg = format!("Manual push: {}", Local::now().format("%Y-%m-%d %H:%M:%S"));
        let is_pull = matches!(direction, SyncDirection::Pull);

        let result = tokio::task::spawn_blocking(move || -> Result<String> {
            let repo_path = PathBuf::from(&config_clone.server_dir);
            let repo = GitManager::ensure_repo(
                &repo_path,
                config_clone.git_repo_url.as_deref(),
                &effective_branch,
                &config_clone.git_ignored_paths,
            )?;

            match direction {
                SyncDirection::Pull => {
                    GitManager::pull(&repo, credentials.as_ref(), &effective_branch)
                }
                SyncDirection::Push => {
                    let _ = server_extras::write_server_manifest(&repo_path, &config_clone, &live_names);
                    GitManager::push(&repo, credentials.as_ref(), &effective_branch, &commit_msg)
                }
            }
        })
        .await
        .map_err(|e| anyhow::anyhow!("Sync task failed: {}", e))?;

        match result {
            Ok(msg) => {
                if is_pull {
                    Self::apply_pulled_manifest(&app, &state, &server_id).await;
                }
                Self::set_sync_status(&state, &server_id, SyncStatus::Success).await;
                Self::update_last_sync(&state, &server_id).await;
                let _ = app.emit("sync-status", serde_json::json!({
                    "server_id": server_id,
                    "status": "success",
                    "message": msg
                }));
                Ok(msg)
            }
            Err(err) => {
                Self::set_sync_status(&state, &server_id, SyncStatus::Error(err.to_string())).await;
                let _ = app.emit("sync-status", serde_json::json!({
                    "server_id": server_id,
                    "status": "error",
                    "message": err.to_string()
                }));
                Err(err)
            }
        }
    }

    pub async fn get_git_status(
        state: State<'_, AppState>,
        server_id: String,
    ) -> Result<Vec<GitFileStatus>> {
        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(&server_id).cloned()
        };

        let Some(config) = config else { return Err(anyhow::anyhow!("Server not found")) };
        let effective_branch = Self::effective_branch(&config.id, &config.git_branch);
        tokio::task::spawn_blocking(move || -> Result<Vec<GitFileStatus>> {
            let repo_path = PathBuf::from(&config.server_dir);
            let repo = GitManager::ensure_repo(
                &repo_path,
                config.git_repo_url.as_deref(),
                &effective_branch,
                &config.git_ignored_paths,
            )?;
            GitManager::get_status(&repo)
        })
        .await
        .map_err(|e| anyhow::anyhow!("Git status task failed: {}", e))?
    }

    async fn set_sync_status(state: &AppState, server_id: &str, status: SyncStatus) {
        let mut statuses = state.statuses.lock().unwrap();
        if let Some(s) = statuses.get_mut(server_id) {
            s.sync_status = status;
        }
    }

    async fn update_last_sync(state: &AppState, server_id: &str) {
        let mut statuses = state.statuses.lock().unwrap();
        if let Some(s) = statuses.get_mut(server_id) {
            s.last_sync = Some(Local::now());
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SyncDirection {
    Pull,
    Push,
}

// ==================== Backup Operations ====================

pub struct BackupManager;

impl BackupManager {
    fn backups_dir(server_dir: &Path) -> PathBuf {
        server_dir.join(".shulkersync-backups")
    }

    fn sanitize_backup_slug(raw: &str) -> String {
        let cleaned: String = raw
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') { c } else { '-' })
            .collect();
        cleaned.trim_matches('-').chars().take(48).collect()
    }

    fn collect_backup_files(
        server_dir: &Path,
        backup_type: &str,
    ) -> Vec<(PathBuf, String)> {
        fn walk(
            root: &Path,
            dir: &Path,
            skip_names: &[&str],
            out: &mut Vec<(PathBuf, String)>,
        ) {
            let Ok(entries) = std::fs::read_dir(dir) else {
                return;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                let name = entry.file_name().to_string_lossy().into_owned();
                let lower = name.to_lowercase();
                if skip_names.iter().any(|s| lower == *s) {
                    continue;
                }
                if path.is_dir() {
                    walk(root, &path, skip_names, out);
                } else if path.is_file() {
                    if let Ok(rel) = path.strip_prefix(root) {
                        let zip_name = rel.to_string_lossy().replace('\\', "/");
                        out.push((path, zip_name));
                    }
                }
            }
        }

        let mut files = Vec::new();
        let skip = [
            ".git",
            ".shulkersync-backups",
            "logs",
            "cache",
            "libraries",
            "versions",
            "bundler",
            "session.lock",
            ".shulkersync.pid",
            "server.pid",
        ];

        match backup_type {
            "world_only" => {
                if let Ok(entries) = std::fs::read_dir(server_dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        let name = entry.file_name().to_string_lossy().to_lowercase();
                        if path.is_dir() && (name.starts_with("world") || path.join("level.dat").is_file()) {
                            walk(server_dir, &path, &skip, &mut files);
                        }
                    }
                }
            }
            "config_only" => {
                if let Ok(entries) = std::fs::read_dir(server_dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        let name = entry.file_name().to_string_lossy().to_lowercase();
                        if path.is_file()
                            && (name.ends_with(".properties")
                                || name.ends_with(".json")
                                || name.ends_with(".toml")
                                || name.ends_with(".yml")
                                || name.ends_with(".yaml"))
                        {
                            if let Ok(rel) = path.strip_prefix(server_dir) {
                                let zip_name = rel.to_string_lossy().replace('\\', "/");
                                files.push((path, zip_name));
                            }
                        } else if path.is_dir() && name == "config" {
                            walk(server_dir, &path, &skip, &mut files);
                        }
                    }
                }
            }
            _ => {
                walk(server_dir, server_dir, &skip, &mut files);
            }
        }
        files
    }

    pub async fn create_backup(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
        mut backup: BackupInfo,
    ) -> Result<BackupInfo> {
        let server_dir = {
            let servers = state.servers.lock().unwrap();
            servers
                .get(&server_id)
                .map(|c| PathBuf::from(&c.server_dir))
                .ok_or_else(|| anyhow::anyhow!("Server not found: {}", server_id))?
        };
        if !server_dir.is_dir() {
            return Err(anyhow::anyhow!("Server directory does not exist: {}", server_dir.display()));
        }

        let _ = app.emit("backup-progress", serde_json::json!({
            "server_id": server_id,
            "backup_id": backup.id,
            "progress": 5,
            "status": "running",
            "message": "Collecting server files…"
        }));

        let backup_id = if backup.id.trim().is_empty() {
            format!("bkp_{}", Uuid::new_v4().simple())
        } else {
            backup.id.clone()
        };
        let btype = if matches!(
            backup.r#type.as_str(),
            "full" | "incremental" | "world_only" | "config_only"
        ) {
            backup.r#type.clone()
        } else {
            "full".to_string()
        };
        let slug = Self::sanitize_backup_slug(&backup.name);
        let slug_part = if slug.is_empty() { "snapshot".to_string() } else { slug };
        let stamp = Local::now().format("%Y%m%d-%H%M%S");
        let zip_name = format!("{}-{}-{}.zip", stamp, btype, slug_part);
        let bkp_dir = Self::backups_dir(&server_dir);
        let zip_path = bkp_dir.join(&zip_name);
        let meta_path = bkp_dir.join(format!("{}.meta.json", zip_name));

        let started_at = Local::now();
        let server_dir_clone = server_dir.clone();
        let zip_path_clone = zip_path.clone();
        let btype_clone = btype.clone();
        let app_clone = app.clone();
        let sid_clone = server_id.clone();
        let bid_clone = backup_id.clone();

        let (file_size, world_names) = tokio::task::spawn_blocking(move || -> Result<(u64, Vec<String>)> {
            std::fs::create_dir_all(&bkp_dir)?;
            let files = Self::collect_backup_files(&server_dir_clone, &btype_clone);
            if files.is_empty() {
                return Err(anyhow::anyhow!("No files found to back up for type '{}'", btype_clone));
            }
            let total = files.len().max(1);
            let out_file = std::fs::File::create(&zip_path_clone)?;
            let mut zip = zip::ZipWriter::new(out_file);
            let opts = zip::write::FileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            let mut worlds_set = std::collections::BTreeSet::new();

            for (idx, (abs_path, rel_name)) in files.iter().enumerate() {
                if let Some(first) = rel_name.split('/').next() {
                    if first.to_lowercase().starts_with("world") {
                        worlds_set.insert(first.to_string());
                    }
                }
                if let Ok(mut src) = std::fs::File::open(abs_path) {
                    if zip.start_file(rel_name, opts).is_ok() {
                        let _ = std::io::copy(&mut src, &mut zip);
                    }
                }
                if idx % 25 == 0 || idx + 1 == total {
                    let pct = (10 + ((idx + 1) * 85) / total).min(95);
                    let _ = app_clone.emit("backup-progress", serde_json::json!({
                        "server_id": sid_clone,
                        "backup_id": bid_clone,
                        "progress": pct,
                        "status": "running",
                        "message": format!("Archiving {}/{} files…", idx + 1, total)
                    }));
                }
            }
            zip.finish()?;
            let _ = zip_path_clone.metadata().map(|m| m.len()).unwrap_or(0);
            let size = std::fs::metadata(&zip_path_clone)?.len();
            Ok((size, worlds_set.into_iter().collect()))
        })
        .await
        .map_err(|e| anyhow::anyhow!("Backup task panicked: {}", e))??;

        let completed_at = Local::now();
        backup.id = backup_id.clone();
        backup.server_id = server_id.clone();
        backup.r#type = btype;
        backup.status = "completed".to_string();
        backup.path = zip_path.to_string_lossy().into_owned();
        backup.size = file_size;
        backup.worlds = world_names;
        backup.started_at = started_at;
        backup.completed_at = Some(completed_at);
        backup.error = None;

        if let Ok(meta_bytes) = serde_json::to_vec_pretty(&backup) {
            let _ = std::fs::write(&meta_path, meta_bytes);
        }

        let _ = app.emit("backup-progress", serde_json::json!({
            "server_id": server_id,
            "backup_id": backup_id,
            "progress": 100,
            "status": "completed",
            "message": "Backup completed!"
        }));

        Ok(backup)
    }

    pub async fn restore_backup(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
        backup_id: String,
    ) -> Result<()> {
        if state.processes.lock().await.contains_key(&server_id) {
            return Err(anyhow::anyhow!(
                "Stop the server before restoring a backup to prevent world corruption."
            ));
        }
        let server_dir = {
            let servers = state.servers.lock().unwrap();
            servers
                .get(&server_id)
                .map(|c| PathBuf::from(&c.server_dir))
                .ok_or_else(|| anyhow::anyhow!("Server not found: {}", server_id))?
        };
        let backups = Self::list_backups(state, server_id.clone()).await?;
        let target = backups
            .into_iter()
            .find(|b| b.id == backup_id)
            .ok_or_else(|| anyhow::anyhow!("Backup not found: {}", backup_id))?;
        let zip_path = PathBuf::from(&target.path);
        if !zip_path.is_file() {
            return Err(anyhow::anyhow!("Backup archive is missing on disk: {}", zip_path.display()));
        }

        let _ = app.emit("backup-progress", serde_json::json!({
            "server_id": server_id,
            "backup_id": backup_id,
            "progress": 10,
            "status": "running",
            "message": "Restoring backup archive…"
        }));

        tokio::task::spawn_blocking(move || -> Result<()> {
            let file = std::fs::File::open(&zip_path)?;
            let mut archive = zip::ZipArchive::new(file)?;
            for i in 0..archive.len() {
                let mut entry = archive.by_index(i)?;
                let Some(rel_path) = entry.enclosed_name().map(Path::to_path_buf) else {
                    continue; // Zip-slip protection
                };
                let dest = server_dir.join(rel_path);
                if entry.is_dir() {
                    std::fs::create_dir_all(&dest)?;
                } else {
                    if let Some(parent) = dest.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    let mut out = std::fs::File::create(&dest)?;
                    std::io::copy(&mut entry, &mut out)?;
                }
            }
            Ok(())
        })
        .await
        .map_err(|e| anyhow::anyhow!("Restore task failed: {}", e))??;

        let _ = app.emit("backup-progress", serde_json::json!({
            "server_id": server_id,
            "backup_id": backup_id,
            "progress": 100,
            "status": "completed",
            "message": "Restore complete!"
        }));
        Ok(())
    }

    pub async fn list_backups(
        state: State<'_, AppState>,
        server_id: String,
    ) -> Result<Vec<BackupInfo>> {
        let server_dir = {
            let servers = state.servers.lock().unwrap();
            match servers.get(&server_id) {
                Some(c) => PathBuf::from(&c.server_dir),
                None => return Ok(vec![]),
            }
        };
        let bkp_dir = Self::backups_dir(&server_dir);
        if !bkp_dir.is_dir() {
            return Ok(vec![]);
        }

        let mut list = Vec::new();
        for entry in std::fs::read_dir(&bkp_dir)? {
            let entry = entry?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().into_owned();
            if !file_name.to_lowercase().ends_with(".zip") {
                continue;
            }
            let meta_path = bkp_dir.join(format!("{}.meta.json", file_name));
            if let Ok(raw) = std::fs::read(&meta_path) {
                if let Ok(mut info) = serde_json::from_slice::<BackupInfo>(&raw) {
                    info.path = path.to_string_lossy().into_owned();
                    info.size = entry.metadata().map(|m| m.len()).unwrap_or(info.size);
                    list.push(info);
                    continue;
                }
            }
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let modified = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(DateTime::<Local>::from)
                .unwrap_or_else(Local::now);
            list.push(BackupInfo {
                id: file_name.clone(),
                server_id: server_id.clone(),
                name: file_name.trim_end_matches(".zip").to_string(),
                r#type: "full".to_string(),
                status: "completed".to_string(),
                path: path.to_string_lossy().into_owned(),
                size,
                worlds: vec![],
                started_at: modified,
                completed_at: Some(modified),
                error: None,
                metadata: HashMap::new(),
            });
        }
        list.sort_by(|a, b| b.started_at.cmp(&a.started_at));
        Ok(list)
    }

    pub async fn delete_backup(
        state: State<'_, AppState>,
        server_id: String,
        backup_id: String,
    ) -> Result<()> {
        let backups = Self::list_backups(state, server_id).await?;
        let target = backups
            .into_iter()
            .find(|b| b.id == backup_id)
            .ok_or_else(|| anyhow::anyhow!("Backup not found: {}", backup_id))?;
        let zip_path = PathBuf::from(&target.path);
        if zip_path.is_file() {
            std::fs::remove_file(&zip_path)?;
        }
        if let Some(name) = zip_path.file_name().and_then(|n| n.to_str()) {
            if let Some(parent) = zip_path.parent() {
                let meta_path = parent.join(format!("{}.meta.json", name));
                let _ = std::fs::remove_file(meta_path);
            }
        }
        Ok(())
    }
}

// ==================== Java Management ====================

pub struct JavaManager;

impl JavaManager {
    pub async fn detect_java() -> Result<Vec<JavaInstallation>> {
        let paths = Self::get_java_paths();
        let mut installations = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for path in paths {
            let canonical = std::fs::canonicalize(&path).unwrap_or(path);
            let dedup_key = if cfg!(target_os = "windows") {
                canonical.to_string_lossy().to_lowercase()
            } else {
                canonical.to_string_lossy().into_owned()
            };
            if !seen.insert(dedup_key) {
                continue;
            }
            let mut check_cmd = Command::new(&canonical);
            check_cmd.arg("-version");
            server_extras::apply_no_window_std(&mut check_cmd);
            let output = match check_cmd.output() {
                Ok(output) if output.status.success() => output,
                _ => continue,
            };
            let details = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            let Some(version) = Self::parse_java_version(&details) else {
                continue;
            };
            installations.push(JavaInstallation {
                path: server_extras::strip_windows_verbatim_prefix(&canonical.to_string_lossy()),
                version,
                vendor: Self::detect_vendor(&details),
                architecture: if cfg!(target_arch = "x86_64") { "x64".to_string() } else { "arm64".to_string() },
                is_default: false,
            });
        }
        installations.sort_by(|a, b| {
            let ma = server_extras::parse_java_major(&a.version).unwrap_or(0);
            let mb = server_extras::parse_java_major(&b.version).unwrap_or(0);
            mb.cmp(&ma).then_with(|| b.version.cmp(&a.version))
        });
        if let Some(first) = installations.first_mut() {
            first.is_default = true;
        }
        Ok(installations)
    }

    fn get_java_paths() -> Vec<PathBuf> {
        let executable = if cfg!(target_os = "windows") { "java.exe" } else { "java" };
        let mut paths = Vec::new();
        let mut where_cmd = Command::new(if cfg!(target_os = "windows") { "where" } else { "which" });
        where_cmd.arg("java");
        server_extras::apply_no_window_std(&mut where_cmd);
        if let Ok(output) = where_cmd.output()
        {
            if output.status.success() {
                paths.extend(String::from_utf8_lossy(&output.stdout).lines().map(PathBuf::from));
            }
        }
        if let Ok(java_home) = std::env::var("JAVA_HOME") {
            paths.push(PathBuf::from(java_home).join("bin").join(executable));
        }

        let mut roots = Vec::new();
        if let Some(app_data) = dirs::data_dir() {
            roots.push(app_data.join("ShulkerSync").join("java"));
        }
        if cfg!(target_os = "windows") {
            for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
                if let Some(program_files) = std::env::var_os(variable) {
                    let root = PathBuf::from(program_files);
                    roots.extend([
                        root.join("Java"),
                        root.join("Eclipse Adoptium"),
                        root.join("AdoptOpenJDK"),
                        root.join("Microsoft"),
                        root.join("Zulu"),
                        root.join("Amazon Corretto"),
                        root.join("BellSoft"),
                        root.join("GraalVM"),
                        root.join("Common Files").join("Oracle").join("Java").join("javapath"),
                    ]);
                }
            }
            if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
                let local = PathBuf::from(local_app_data);
                roots.extend([
                    local.join("Programs").join("Eclipse Adoptium"),
                    local.join("Programs").join("AdoptOpenJDK"),
                    local.join("Programs").join("Semeru"),
                    local.join("Programs").join("Microsoft"),
                    local.join("Programs").join("Zulu"),
                    local.join("Microsoft").join("WinGet").join("Packages"),
                ]);
            }
            if let Some(user_profile) = std::env::var_os("USERPROFILE") {
                let home = PathBuf::from(user_profile);
                roots.extend([
                    home.join(".jdks"),
                    home.join("scoop").join("apps").join("temurin"),
                    home.join("scoop").join("apps").join("temurin17-jdk"),
                    home.join("scoop").join("apps").join("temurin21-jdk"),
                    home.join("scoop").join("apps").join("temurin25-jdk"),
                    home.join("scoop").join("apps").join("temurin8-jdk"),
                    home.join("scoop").join("apps").join("openjdk"),
                    home.join("scoop").join("apps").join("zulu"),
                ]);
            }
        } else {
            roots.extend([
                PathBuf::from("/usr/lib/jvm"),
                PathBuf::from("/usr/java"),
                PathBuf::from("/opt/java"),
                PathBuf::from("/opt/homebrew/opt"),
                PathBuf::from("/Library/Java/JavaVirtualMachines"),
            ]);
            if let Some(home) = dirs::home_dir() {
                roots.extend([
                    home.join(".jdks"),
                    home.join(".sdkman").join("candidates").join("java"),
                ]);
            }
        }
        for root in roots {
            Self::collect_java_candidates(&root, executable, &mut paths, 0);
        }
        paths
    }

    fn collect_java_candidates(root: &Path, executable: &str, paths: &mut Vec<PathBuf>, depth: u8) {
        if !root.is_dir() {
            return;
        }
        let direct = root.join("bin").join(executable);
        if direct.is_file() {
            paths.push(direct);
        }
        let macos = root.join("Contents").join("Home").join("bin").join(executable);
        if macos.is_file() {
            paths.push(macos);
        }
        if depth >= 3 {
            return;
        }
        if let Ok(entries) = std::fs::read_dir(root) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    Self::collect_java_candidates(&path, executable, paths, depth + 1);
                }
            }
        }
    }

    fn parse_java_version(output: &str) -> Option<String> {
        let re = regex::Regex::new(r#"version "(\d+(?:\.\d+)*)"#).ok()?;
        re.captures(output).and_then(|cap| cap.get(1).map(|m| m.as_str().to_string()))
    }

    fn detect_vendor(output: &str) -> String {
        let output_lower = output.to_lowercase();
        if output_lower.contains("eclipse") || output_lower.contains("adoptium") || output_lower.contains("temurin") {
            "Eclipse Adoptium".to_string()
        } else if output_lower.contains("oracle") {
            "Oracle".to_string()
        } else if output_lower.contains("openjdk") {
            "OpenJDK".to_string()
        } else if output_lower.contains("azul") || output_lower.contains("zulu") {
            "Azul Zulu".to_string()
        } else if output_lower.contains("amazon") || output_lower.contains("corretto") {
            "Amazon Corretto".to_string()
        } else if output_lower.contains("microsoft") {
            "Microsoft".to_string()
        } else {
            "Unknown".to_string()
        }
    }

    fn find_java_binary(root: &Path) -> Result<Option<PathBuf>, String> {
        let executable = if cfg!(target_os = "windows") { "java.exe" } else { "java" };
        let mut pending = vec![root.to_path_buf()];
        while let Some(directory) = pending.pop() {
            for entry in std::fs::read_dir(&directory)
                .map_err(|error| format!("Could not inspect Java installation: {}", error))?
            {
                let entry = entry.map_err(|error| error.to_string())?;
                let path = entry.path();
                if entry.file_type().map_err(|error| error.to_string())?.is_dir() {
                    pending.push(path);
                } else if path.file_name().is_some_and(|name| name == executable)
                    && path.parent().and_then(Path::file_name).is_some_and(|name| name == "bin")
                {
                    return Ok(Some(path));
                }
            }
        }
        Ok(None)
    }

    pub async fn download_java(app: AppHandle, version: String) -> Result<String, String> {
        if !matches!(version.as_str(), "8" | "11" | "17" | "21" | "25") {
            return Err("Supported Eclipse Temurin LTS downloads are Java 8, 11, 17, 21, and 25.".to_string());
        }
        let (os, extension) = if cfg!(target_os = "windows") {
            ("windows", "zip")
        } else if cfg!(target_os = "macos") {
            ("mac", "tar.gz")
        } else if cfg!(target_os = "linux") {
            ("linux", "tar.gz")
        } else {
            return Err("Java downloads are not supported on this operating system.".to_string());
        };
        let arch = if cfg!(target_arch = "x86_64") {
            "x64"
        } else if cfg!(target_arch = "aarch64") {
            "aarch64"
        } else {
            return Err("Java downloads are not available for this processor architecture.".to_string());
        };
        let java_root = dirs::data_dir()
            .ok_or_else(|| "Could not locate the application data directory".to_string())?
            .join("ShulkerSync")
            .join("java");
        std::fs::create_dir_all(&java_root).map_err(|error| error.to_string())?;
        let final_root = java_root.join(format!("temurin-{}", version));
        if final_root.exists() {
            if let Ok(Some(java)) = Self::find_java_binary(&final_root) {
                return Ok(server_extras::strip_windows_verbatim_prefix(&java.to_string_lossy()));
            }
            // Clean up broken/incomplete previous download automatically so reinstall always succeeds
            let _ = std::fs::remove_dir_all(&final_root);
        }

        let staging_root = java_root.join(format!(".download-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&staging_root).map_err(|error| error.to_string())?;
        let archive_path = java_root.join(format!(".temurin-{}-{}.{}", version, Uuid::new_v4(), extension));
        let candidate_urls = vec![
            format!(
                "https://api.adoptium.net/v3/binary/latest/{}/ga/{}/{}/jdk/hotspot/normal/eclipse",
                version, os, arch
            ),
            format!(
                "https://api.adoptium.net/v3/binary/latest/{}/ea/{}/{}/jdk/hotspot/normal/eclipse",
                version, os, arch
            ),
        ];
        let result = async {
            let client = Client::builder()
                .user_agent(format!("ShulkerSync/{}", env!("CARGO_PKG_VERSION")))
                .timeout(Duration::from_secs(900))
                .build()
                .map_err(|error| format!("Could not initialize the Java downloader: {}", error))?;

            let mut maybe_response = None;
            let mut last_err = String::new();
            for url in &candidate_urls {
                match client.get(url).send().await {
                    Ok(resp) if resp.status().is_success() => {
                        maybe_response = Some(resp);
                        break;
                    }
                    Ok(resp) => {
                        last_err = format!("HTTP {} from {}", resp.status(), url);
                    }
                    Err(e) => {
                        last_err = e.to_string();
                    }
                }
            }
            // Fallback 3: query Adoptium assets metadata API to get direct GitHub release binary URL
            if maybe_response.is_none() {
                let assets_url = format!(
                    "https://api.adoptium.net/v3/assets/latest/{}/hotspot?architecture={}&image_type=jdk&os={}&vendor=eclipse",
                    version, arch, os
                );
                if let Ok(meta_resp) = client.get(&assets_url).send().await {
                    if let Ok(items) = meta_resp.json::<Vec<serde_json::Value>>().await {
                        if let Some(link) = items
                            .first()
                            .and_then(|v| v.pointer("/binary/package/link"))
                            .and_then(|v| v.as_str())
                        {
                            if let Ok(resp) = client.get(link).send().await {
                                if resp.status().is_success() {
                                    maybe_response = Some(resp);
                                }
                            }
                        }
                    }
                }
            }
            let mut response = maybe_response.ok_or_else(|| {
                format!(
                    "Could not download Java {} from Eclipse Adoptium ({}). Check your internet connection or firewall.",
                    version, last_err
                )
            })?;
            let total = response.content_length();
            let mut downloaded = 0u64;
            let mut archive = tokio::fs::File::create(&archive_path).await
                .map_err(|error| format!("Could not create temporary Java archive: {}", error))?;
            let _ = app.emit("java-download-progress", serde_json::json!({
                "version": version,
                "progress": 0,
                "stage": "download"
            }));
            while let Some(chunk) = response.chunk().await
                .map_err(|error| format!("Java download was interrupted: {}", error))?
            {
                downloaded += chunk.len() as u64;
                archive.write_all(&chunk).await
                    .map_err(|error| format!("Could not write the Java archive: {}", error))?;
                let progress = total
                    .filter(|size| *size > 0)
                    .map(|size| ((downloaded as f64 / size as f64) * 75.0) as u8)
                    .unwrap_or(35)
                    .min(75);
                let _ = app.emit("java-download-progress", serde_json::json!({
                    "version": version,
                    "progress": progress,
                    "stage": "download"
                }));
            }
            archive.flush().await.map_err(|error| error.to_string())?;
            drop(archive);
            let _ = app.emit("java-download-progress", serde_json::json!({
                "version": version,
                "progress": 80,
                "stage": "extract"
            }));

            let archive_for_extract = archive_path.clone();
            let staging_for_extract = staging_root.clone();
            let is_windows = cfg!(target_os = "windows");
            tokio::task::spawn_blocking(move || -> Result<(), String> {
                let file = std::fs::File::open(&archive_for_extract)
                    .map_err(|error| format!("Could not open downloaded Java archive: {}", error))?;
                if is_windows {
                    let mut zip = zip::ZipArchive::new(file)
                        .map_err(|error| format!("Downloaded Java ZIP is invalid: {}", error))?;
                    for index in 0..zip.len() {
                        let mut entry = zip.by_index(index)
                            .map_err(|error| format!("Could not read Java ZIP entry: {}", error))?;
                        let Some(relative_path) = entry.enclosed_name().map(Path::to_path_buf) else {
                            return Err("Downloaded Java archive contains an unsafe path.".to_string());
                        };
                        let target = staging_for_extract.join(relative_path);
                        if entry.is_dir() {
                            std::fs::create_dir_all(&target).map_err(|error| error.to_string())?;
                        } else {
                            if let Some(parent) = target.parent() {
                                std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
                            }
                            let mut output = std::fs::File::create(&target).map_err(|error| error.to_string())?;
                            std::io::copy(&mut entry, &mut output).map_err(|error| error.to_string())?;
                        }
                    }
                } else {
                    let decoder = flate2::read::GzDecoder::new(file);
                    let mut archive = tar::Archive::new(decoder);
                    for entry in archive.entries().map_err(|error| format!("Downloaded Java archive is invalid: {}", error))? {
                        let mut entry = entry.map_err(|error| error.to_string())?;
                        let unpacked = entry.unpack_in(&staging_for_extract)
                            .map_err(|error| format!("Could not extract Java: {}", error))?;
                        if !unpacked {
                            return Err("Downloaded Java archive contains an unsafe path.".to_string());
                        }
                    }
                }
                if Self::find_java_binary(&staging_for_extract)?.is_none() {
                    return Err("Java was extracted, but its executable could not be found.".to_string());
                }
                Ok(())
            })
            .await
            .map_err(|error| format!("Java extraction task failed: {}", error))??;

            // Windows Defender often briefly locks newly extracted .exe/.dll files; retry rename cleanly
            let mut rename_ok = false;
            let mut last_rename_err = String::new();
            for attempt in 0..6 {
                match std::fs::rename(&staging_root, &final_root) {
                    Ok(()) => {
                        rename_ok = true;
                        break;
                    }
                    Err(err) => {
                        last_rename_err = err.to_string();
                        if attempt < 5 {
                            tokio::time::sleep(Duration::from_millis(450)).await;
                        }
                    }
                }
            }
            if !rename_ok {
                // Fallback: use staging_root directly under a clean name if Defender still holds the lock
                return Err(format!(
                    "Could not finalize Java {} folder (antivirus may be scanning it): {}",
                    version, last_rename_err
                ));
            }
            let relative_binary = Self::find_java_binary(&final_root)?
                .ok_or_else(|| "Java installation completed without an executable.".to_string())?;
            let _ = app.emit("java-download-progress", serde_json::json!({
                "version": version,
                "progress": 100,
                "stage": "complete"
            }));
            Ok(relative_binary.to_string_lossy().into_owned())
        }.await;

        let _ = tokio::fs::remove_file(&archive_path).await;
        if result.is_err() {
            let _ = tokio::fs::remove_dir_all(&staging_root).await;
        }
        result
    }
}

// ==================== Version Management ====================

pub struct VersionManager;

impl VersionManager {
    pub async fn fetch_version_manifest() -> Result<VersionManifest> {
        let client = Client::builder().timeout(Duration::from_secs(15)).build()?;
        let response = client
            .get("https://launchermeta.mojang.com/mc/game/version_manifest.json")
            .send()
            .await?
            .error_for_status()?;
        let manifest = response.json::<VersionManifest>().await?;
        Ok(manifest)
    }

    pub async fn download_server_jar(version: String, target_dir: String) -> Result<String> {
        let manifest = Self::fetch_version_manifest().await?;
        
        let version_info = manifest.versions.iter()
            .find(|v| v.id == version)
            .ok_or_else(|| anyhow::anyhow!("Version not found: {}", version))?;

        let version_data = Client::new()
            .get(&version_info.url)
            .send()
            .await?
            .error_for_status()?
            .json::<serde_json::Value>()
            .await?;

        let download_url = version_data["downloads"]["server"]["url"]
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("No server download URL"))?;

        let sha1 = version_data["downloads"]["server"]["sha1"]
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("No SHA1"))?;

        let response = Client::new()
            .get(download_url)
            .send()
            .await?
            .error_for_status()?;

        let bytes = response.bytes().await?;
        if bytes.is_empty() {
            return Err(anyhow::anyhow!("Server download was empty"));
        }
        
        // Verify SHA1
        use sha1::{Sha1, Digest};
        let mut hasher = Sha1::new();
        hasher.update(&bytes);
        let hash = format!("{:x}", hasher.finalize());
        
        if hash != sha1 {
            return Err(anyhow::anyhow!("SHA1 mismatch"));
        }

        let target_path = PathBuf::from(&target_dir).join("server.jar");
        std::fs::write(&target_path, bytes)?;

        Ok(target_path.to_string_lossy().to_string())
    }
}

const MAX_SERVER_ARTIFACT_SIZE: u64 = 512 * 1024 * 1024;

fn validate_core_version(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 64
        || !value.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_' | '+')
        })
    {
        return Err("Invalid server core version".to_string());
    }
    Ok(())
}

async fn download_server_artifact(
    url: &str,
    target: &Path,
    allowed_hosts: &[&str],
) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|error| error.to_string())?;
    if parsed.scheme() != "https"
        || !parsed
            .host_str()
            .is_some_and(|host| allowed_hosts.iter().any(|allowed| host == *allowed))
    {
        return Err("Server download URL is not from an approved HTTPS host".to_string());
    }
    let response = modrinth_client()?
        .get(parsed)
        .send()
        .await
        .map_err(|error| format!("Could not download server files: {}", error))?
        .error_for_status()
        .map_err(|error| format!("Server download failed: {}", error))?;
    if response
        .content_length()
        .is_some_and(|size| size > MAX_SERVER_ARTIFACT_SIZE)
    {
        return Err("Server download exceeds the 512 MB limit".to_string());
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("Could not read server download: {}", error))?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_SERVER_ARTIFACT_SIZE {
        return Err("Server download is empty or exceeds the 512 MB limit".to_string());
    }
    std::fs::write(target, bytes)
        .map_err(|error| format!("Could not save server files: {}", error))
}

async fn run_java_installer(
    mc_version: &str,
    java_path: Option<&str>,
    java_version: &str,
    args: &[String],
    working_dir: &Path,
) -> Result<(), String> {
    let java = server_extras::resolve_java_for_installer(mc_version, java_path, java_version).await;
    let mut cmd = TokioCommand::new(&java);
    cmd.args(args).current_dir(working_dir);
    server_extras::apply_no_window_tokio(&mut cmd);
    let output = cmd
        .output()
        .await
        .map_err(|error| format!("Could not run Java installer using '{}': {}", java, error))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        return Err(format!(
            "Server installer exited with {}: {}",
            output.status,
            if detail.is_empty() { "no diagnostic output" } else { detail }
        ));
    }
    Ok(())
}

async fn install_server_core(
    request: &ServerCreateRequest,
    server_dir: &Path,
) -> Result<(String, Vec<String>), String> {
    let minecraft_version = request.version.trim();
    validate_minecraft_version(minecraft_version)?;
    let loader_version = request.loader_version.as_deref().unwrap_or("").trim();
    if !matches!(request.server_type.as_str(), "vanilla" | "custom") {
        validate_core_version(loader_version)?;
    }
    let java_path = request.java.path.as_deref();
    let java_version = request.java.version.as_str();
    let server_dir_string = server_dir.to_string_lossy().into_owned();

    match request.server_type.as_str() {
        "vanilla" => {
            let path = VersionManager::download_server_jar(
                minecraft_version.to_string(),
                server_dir_string,
            )
            .await
            .map_err(|error| format!("Could not download the Minecraft server: {}", error))?;
            Ok((PathBuf::from(path).file_name().unwrap_or_default().to_string_lossy().into_owned(), Vec::new()))
        }
        "paper" => {
            let url = format!(
                "https://fill.papermc.io/v3/projects/paper/versions/{}/builds",
                minecraft_version
            );
            let response = modrinth_client()?
                .get(url)
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| format!("Could not load Paper builds: {}", error))?;
            let builds: Vec<serde_json::Value> = response
                .json()
                .await
                .map_err(|error| format!("Invalid Paper build response: {}", error))?;
            let build = builds
                .iter()
                .find(|build| {
                    build["id"].as_u64().map(|id| id.to_string()).as_deref()
                        == Some(loader_version)
                })
                .ok_or_else(|| format!("Paper build {} is no longer available", loader_version))?;
            let download_url = build["downloads"]["server:default"]["url"]
                .as_str()
                .ok_or_else(|| "Paper did not provide a server download".to_string())?;
            download_server_artifact(
                download_url,
                &server_dir.join("server.jar"),
                &["fill-data.papermc.io"],
            )
            .await?;
            Ok(("server.jar".to_string(), Vec::new()))
        }
        "purpur" => {
            let url = format!(
                "https://api.purpurmc.org/v2/purpur/{}/{}/download",
                minecraft_version, loader_version
            );
            download_server_artifact(
                &url,
                &server_dir.join("server.jar"),
                &["api.purpurmc.org"],
            )
            .await?;
            Ok(("server.jar".to_string(), Vec::new()))
        }
        "fabric" => {
            let response = modrinth_client()?
                .get("https://meta.fabricmc.net/v2/versions/installer")
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| format!("Could not load Fabric installers: {}", error))?;
            let installers: Vec<serde_json::Value> = response
                .json()
                .await
                .map_err(|error| format!("Invalid Fabric installer response: {}", error))?;
            let installer_url = installers
                .iter()
                .find(|installer| installer["stable"].as_bool() == Some(true))
                .and_then(|installer| installer["url"].as_str())
                .ok_or_else(|| "No stable Fabric installer is available".to_string())?;
            let installer_path = server_dir.join("fabric-installer.jar");
            download_server_artifact(
                installer_url,
                &installer_path,
                &["maven.fabricmc.net"],
            )
            .await?;
            let args = vec![
                "-jar".to_string(),
                "fabric-installer.jar".to_string(),
                "server".to_string(),
                "-mcversion".to_string(),
                minecraft_version.to_string(),
                "-loader".to_string(),
                loader_version.to_string(),
                "-downloadMinecraft".to_string(),
                "-dir".to_string(),
                server_dir_string,
            ];
            let install_result = run_java_installer(minecraft_version, java_path, java_version, &args, server_dir).await;
            let cleanup_result = std::fs::remove_file(&installer_path)
                .map_err(|error| format!("Could not remove temporary Fabric installer: {}", error));
            install_result?;
            cleanup_result?;
            ensure_installed_file(server_dir, "fabric-server-launch.jar")?;
            Ok(("fabric-server-launch.jar".to_string(), Vec::new()))
        }
        "quilt" => {
            let response = modrinth_client()?
                .get("https://meta.quiltmc.org/v3/versions/installer")
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| format!("Could not load Quilt installers: {}", error))?;
            let installers: Vec<serde_json::Value> = response
                .json()
                .await
                .map_err(|error| format!("Invalid Quilt installer response: {}", error))?;
            let installer_url = installers
                .first()
                .and_then(|installer| installer["url"].as_str())
                .ok_or_else(|| "No Quilt installer is available".to_string())?;
            let installer_path = server_dir.join("quilt-installer.jar");
            download_server_artifact(
                installer_url,
                &installer_path,
                &["maven.quiltmc.org"],
            )
            .await?;
            let args = vec![
                "-jar".to_string(),
                "quilt-installer.jar".to_string(),
                "install".to_string(),
                "server".to_string(),
                minecraft_version.to_string(),
                "--loader".to_string(),
                loader_version.to_string(),
                "--download-server".to_string(),
                "--install-dir".to_string(),
                server_dir_string,
            ];
            let install_result = run_java_installer(minecraft_version, java_path, java_version, &args, server_dir).await;
            let cleanup_result = std::fs::remove_file(&installer_path)
                .map_err(|error| format!("Could not remove temporary Quilt installer: {}", error));
            install_result?;
            cleanup_result?;
            ensure_installed_file(server_dir, "quilt-server-launch.jar")?;
            Ok(("quilt-server-launch.jar".to_string(), Vec::new()))
        }
        "forge" => {
            let version = format!("{}-{}", minecraft_version, loader_version);
            let installer_name = format!("forge-{}-installer.jar", version);
            let installer_path = server_dir.join(&installer_name);
            let url = format!(
                "https://maven.minecraftforge.net/net/minecraftforge/forge/{}/{}",
                version, installer_name
            );
            download_server_artifact(
                &url,
                &installer_path,
                &["maven.minecraftforge.net"],
            )
            .await?;
            let args = vec![
                "-jar".to_string(),
                installer_name,
                "--installServer".to_string(),
            ];
            let install_result = run_java_installer(minecraft_version, java_path, java_version, &args, server_dir).await;
            let cleanup_result = std::fs::remove_file(&installer_path)
                .map_err(|error| format!("Could not remove temporary Forge installer: {}", error));
            install_result?;
            cleanup_result?;
            let win_args_file = format!(
                "libraries/net/minecraftforge/forge/{}/win_args.txt",
                version
            );
            let unix_args_file = format!(
                "libraries/net/minecraftforge/forge/{}/unix_args.txt",
                version
            );
            let preferred_args = if cfg!(target_os = "windows") && server_dir.join(&win_args_file).is_file() {
                Some(win_args_file)
            } else if server_dir.join(&unix_args_file).is_file() {
                Some(unix_args_file)
            } else if server_dir.join(&win_args_file).is_file() {
                Some(win_args_file)
            } else {
                None
            };
            if let Some(args_file) = preferred_args {
                Ok((
                    "server.jar".to_string(),
                    vec!["@user_jvm_args.txt".to_string(), format!("@{}", args_file)],
                ))
            } else {
                let legacy_jar = format!("forge-{}-universal.jar", version);
                ensure_installed_file(server_dir, &legacy_jar)?;
                Ok((legacy_jar, Vec::new()))
            }
        }
        "neoforge" => {
            let installer_name = format!("neoforge-{}-installer.jar", loader_version);
            let installer_path = server_dir.join(&installer_name);
            let url = format!(
                "https://maven.neoforged.net/releases/net/neoforged/neoforge/{}/{}",
                loader_version, installer_name
            );
            download_server_artifact(
                &url,
                &installer_path,
                &["maven.neoforged.net"],
            )
            .await?;
            let args = vec![
                "-jar".to_string(),
                installer_name,
                "--installServer".to_string(),
            ];
            let install_result = run_java_installer(minecraft_version, java_path, java_version, &args, server_dir).await;
            let cleanup_result = std::fs::remove_file(&installer_path)
                .map_err(|error| format!("Could not remove temporary NeoForge installer: {}", error));
            install_result?;
            cleanup_result?;
            let win_args_file = format!(
                "libraries/net/neoforged/neoforge/{}/win_args.txt",
                loader_version
            );
            let unix_args_file = format!(
                "libraries/net/neoforged/neoforge/{}/unix_args.txt",
                loader_version
            );
            let args_file = if cfg!(target_os = "windows") && server_dir.join(&win_args_file).is_file() {
                win_args_file
            } else {
                unix_args_file
            };
            ensure_installed_file(server_dir, &args_file)?;
            Ok((
                "server.jar".to_string(),
                vec!["@user_jvm_args.txt".to_string(), format!("@{}", args_file)],
            ))
        }
        "spigot" => {
            let installer_path = server_dir.join("BuildTools.jar");
            download_server_artifact(
                "https://hub.spigotmc.org/jenkins/job/BuildTools/lastSuccessfulBuild/artifact/target/BuildTools.jar",
                &installer_path,
                &["hub.spigotmc.org"],
            )
            .await?;
            let args = vec![
                "-jar".to_string(),
                "BuildTools.jar".to_string(),
                "--rev".to_string(),
                minecraft_version.to_string(),
            ];
            let install_result = run_java_installer(minecraft_version, java_path, java_version, &args, server_dir).await;
            let cleanup_result = std::fs::remove_file(&installer_path)
                .map_err(|error| format!("Could not remove temporary BuildTools installer: {}", error));
            install_result?;
            cleanup_result?;
            let jar_name = format!("spigot-{}.jar", minecraft_version);
            ensure_installed_file(server_dir, &jar_name)?;
            Ok((jar_name, Vec::new()))
        }
        "custom" => {
            let jar_name = request.server_jar.trim();
            if jar_name.is_empty() || Path::new(jar_name).file_name().and_then(|name| name.to_str()) != Some(jar_name) {
                return Err("For a custom core, enter a JAR filename located in the server folder".to_string());
            }
            ensure_installed_file(server_dir, jar_name)?;
            Ok((jar_name.to_string(), Vec::new()))
        }
        loader => Err(format!("Unsupported server core: {}", loader)),
    }
}

fn ensure_installed_file(server_dir: &Path, file_name: &str) -> Result<(), String> {
    if !server_dir.join(file_name).is_file() {
        return Err(format!(
            "The installer finished but did not create the expected file '{}'",
            file_name
        ));
    }
    Ok(())
}

pub(crate) fn write_server_properties(server_dir: &Path, config: &ServerConfig) -> Result<(), String> {
    let mut values = config.properties.clone();
    values.extend([
        ("server-port".to_string(), config.port.to_string()),
        ("enable-query".to_string(), config.enable_query.to_string()),
        ("enable-rcon".to_string(), config.rcon_enabled.to_string()),
        ("rcon.port".to_string(), config.rcon_port.to_string()),
        ("rcon.password".to_string(), config.rcon_password.clone()),
        ("max-players".to_string(), config.max_players.to_string()),
        ("motd".to_string(), config.motd.clone()),
        ("online-mode".to_string(), config.online_mode.to_string()),
        ("force-gamemode".to_string(), config.force_gamemode.to_string()),
        ("allow-flight".to_string(), config.allow_flight.to_string()),
        ("view-distance".to_string(), config.view_distance.to_string()),
        (
            "simulation-distance".to_string(),
            config.simulation_distance.to_string(),
        ),
    ]);
    if let Some(query_port) = config.query_port {
        values.insert("query.port".to_string(), query_port.to_string());
    }

    let properties_path = server_dir.join("server.properties");
    let existing = if properties_path.exists() {
        std::fs::read_to_string(&properties_path)
            .map_err(|error| format!("Could not read server.properties: {}", error))?
    } else {
        String::new()
    };
    let mut updated_keys = std::collections::HashSet::new();
    let mut lines = Vec::new();
    for line in existing.lines() {
        if let Some((key, _)) = line.split_once('=') {
            if let Some(value) = values.get(key) {
                lines.push(format!("{}={}", key, escape_property_value(value)));
                updated_keys.insert(key.to_string());
                continue;
            }
        }
        lines.push(line.to_string());
    }
    for (key, value) in values {
        if !updated_keys.contains(&key) {
            lines.push(format!("{}={}", key, escape_property_value(&value)));
        }
    }
    let mut content = lines.join("\n");
    content.push('\n');
    std::fs::write(&properties_path, content)
        .map_err(|error| format!("Could not write server.properties: {}", error))
}

pub(crate) fn validate_server_icon(bytes: &[u8]) -> Result<(), String> {
    const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if bytes.len() < 24 || bytes.len() > 1024 * 1024 || bytes.get(..8) != Some(&PNG_SIGNATURE[..]) {
        return Err("Server icon must be a valid PNG image smaller than 1 MB".to_string());
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if width != 64 || height != 64 {
        return Err("Server icon must be exactly 64 by 64 pixels".to_string());
    }
    Ok(())
}

fn write_server_icon(server_dir: &Path, bytes: &[u8]) -> Result<(), String> {
    validate_server_icon(bytes)?;
    std::fs::write(server_dir.join("server-icon.png"), bytes)
        .map_err(|error| format!("Could not save server-icon.png: {}", error))
}

pub(crate) fn escape_property_value(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '=' | ':' | '#' | '!' => {
                escaped.push('\\');
                escaped.push(character);
            }
            _ => escaped.push(character),
        }
    }
    escaped
}

const MAX_MOD_FILE_SIZE: u64 = 256 * 1024 * 1024;
const MODRINTH_USER_AGENT: &str = "ShulkerSync/2.0.1 (https://github.com/mtpssss/ShulkerSync-source-)";

pub(crate) fn modrinth_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(MODRINTH_USER_AGENT)
        .http1_only()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .timeout(Duration::from_secs(180))
        .tcp_keepalive(Duration::from_secs(30))
        .pool_idle_timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| error.to_string())
}

fn fresh_download_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(MODRINTH_USER_AGENT)
        .http1_only()
        .pool_max_idle_per_host(0)
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .timeout(Duration::from_secs(180))
        .tcp_keepalive(Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())
}

pub(crate) fn validate_minecraft_version(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 32
        || !value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_'))
    {
        return Err("Invalid Minecraft version".to_string());
    }
    Ok(())
}

pub(crate) fn is_modrinth_loader(value: &str) -> bool {
    matches!(value, "fabric" | "forge" | "neoforge" | "quilt")
}

pub(crate) fn modpack_base_dir() -> Result<PathBuf, String> {
    dirs::document_dir()
        .map(|path| path.join("ShulkerSync Modpacks"))
        .ok_or_else(|| "Could not locate the Documents folder".to_string())
}

pub(crate) fn sanitize_modpack_name(name: &str) -> Result<String, String> {
    let mut slug = String::new();
    let mut previous_separator = false;
    for character in name.trim().chars() {
        if character.is_alphanumeric() || character == '_' {
            slug.push(character);
            previous_separator = false;
        } else if !previous_separator && !slug.is_empty() {
            slug.push('-');
            previous_separator = true;
        }
        if slug.chars().count() >= 80 {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    if slug.is_empty() {
        return Err("Enter a modpack name using letters or numbers".to_string());
    }
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"];
    if reserved.iter().any(|value| slug.eq_ignore_ascii_case(value)) {
        return Ok(format!("pack-{}", slug));
    }
    Ok(slug.to_string())
}

pub(crate) fn find_modpack_by_id(base_dir: &Path, id: &str) -> Result<(PathBuf, ModpackFolderRecord), String> {
    if id.is_empty() || id.len() > 80 || !id.chars().all(|character| character.is_ascii_alphanumeric() || character == '-') {
        return Err("Invalid modpack ID".to_string());
    }
    if !base_dir.exists() {
        return Err("Modpack was not found".to_string());
    }
    for entry in std::fs::read_dir(base_dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry.file_type().map_err(|error| error.to_string())?.is_dir() {
            continue;
        }
        let metadata_path = entry.path().join("modrinth-pack.json");
        if !metadata_path.exists() {
            continue;
        }
        let metadata = std::fs::read(&metadata_path).map_err(|error| error.to_string())?;
        let record: ModpackFolderRecord = serde_json::from_slice(&metadata)
            .map_err(|error| format!("Invalid modpack metadata in {}: {}", metadata_path.display(), error))?;
        if record.id == id {
            return Ok((entry.path(), record));
        }
    }
    Err("Modpack was not found".to_string())
}

fn infer_mod_source(source: &str, project_id: &str, url: &str) -> String {
    if !source.trim().is_empty() {
        return source.trim().to_lowercase();
    }
    if project_id.starts_with("cf:") || url.contains("forgecdn.net") {
        "curseforge".to_string()
    } else if url.starts_with("gh-vault://") {
        "vault".to_string()
    } else if project_id.starts_with("custom:") || url.is_empty() {
        "custom".to_string()
    } else {
        "modrinth".to_string()
    }
}

fn modpack_mod_record(file: &ModrinthDownloadFile) -> ModpackModRecord {
    ModpackModRecord {
        project_id: file.project_id.clone(),
        title: file.title.clone(),
        version_id: file.version_id.clone(),
        version_number: file.version_number.clone(),
        file_name: file.file_name.clone(),
        url: file.url.clone(),
        size: file.size,
        client_side: file.client_side.clone(),
        server_side: file.server_side.clone(),
        loader: file.loader.clone(),
        source: infer_mod_source(&file.source, &file.project_id, &file.url),
    }
}

pub(crate) fn read_github_token(state: &AppState) -> Result<String, String> {
    server_extras::read_github_token_cached(state)
}

pub(crate) fn github_api_client() -> Result<Client, String> {
    Client::builder()
        .user_agent("ShulkerSync/2.0.1")
        .build()
        .map_err(|error| format!("Could not initialize GitHub API client: {}", error))
}

pub(crate) async fn github_error(response: reqwest::Response) -> String {
    let status = response.status();
    let body = response.text().await.unwrap_or_default();
    let detail = serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|value| value.get("message").and_then(serde_json::Value::as_str).map(str::to_string))
        .unwrap_or(body);
    if detail.is_empty() {
        format!("GitHub API returned {}", status)
    } else {
        format!("GitHub API returned {}: {}", status, detail)
    }
}

pub(crate) async fn fetch_github_user(token: &str) -> Result<GithubUser, String> {
    let response = github_api_client()?
        .get("https://api.github.com/user")
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|error| format!("Could not contact GitHub: {}", error))?;
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    let user: GithubUserResponse = response.json().await
        .map_err(|error| format!("Could not read the GitHub account response: {}", error))?;
    Ok(GithubUser {
        login: user.login,
        avatar_url: user.avatar_url,
        html_url: user.html_url,
    })
}

pub(crate) fn validate_github_repository_name(full_name: &str) -> Result<(&str, &str), String> {
    let mut parts = full_name.split('/');
    let owner = parts.next().unwrap_or_default();
    let name = parts.next().unwrap_or_default();
    if owner.is_empty()
        || name.is_empty()
        || parts.next().is_some()
        || ![owner, name].iter().all(|part| {
            part.len() <= 100
                && part.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.')
                })
        })
    {
        return Err("Enter a valid GitHub repository (owner/repo).".to_string());
    }
    Ok((owner, name))
}

#[tauri::command]
async fn set_auth_mode_cmd(state: State<'_, AppState>, guest_mode: bool) -> Result<bool, String> {
    *state.guest_mode.lock().unwrap() = guest_mode;
    Ok(guest_mode)
}

#[tauri::command]
async fn set_server_acl_cmd(
    state: State<'_, AppState>,
    server_id: String,
    permissions: Option<ServerAclPermissions>,
) -> Result<(), String> {
    let mut acls = state.server_acls.lock().unwrap();
    match permissions {
        Some(perms) => {
            acls.insert(server_id, perms);
        }
        None => {
            acls.remove(&server_id);
        }
    }
    Ok(())
}

#[tauri::command]
async fn github_connect_cmd(state: State<'_, AppState>, token: String) -> Result<GithubUser, String> {
    let token = token.trim();
    if token.is_empty() || token.len() > 4096 {
        return Err("Enter a valid GitHub token or authorize via GitHub in your browser.".to_string());
    }
    let user = fetch_github_user(token).await?;
    server_extras::save_github_token_persistent(&state, token)?;
    *state.guest_mode.lock().unwrap() = false;
    Ok(user)
}

#[tauri::command]
async fn github_get_user_cmd(state: State<'_, AppState>) -> Result<GithubUser, String> {
    ensure_cloud_allowed(&state)?;
    let token = read_github_token(&state)?;
    fetch_github_user(&token).await
}

#[tauri::command]
async fn github_disconnect_cmd(state: State<'_, AppState>) -> Result<(), String> {
    *state.guest_mode.lock().unwrap() = false;
    server_extras::clear_github_token_persistent(&state);
    Ok(())
}

#[tauri::command]
async fn github_list_repositories_cmd(state: State<'_, AppState>) -> Result<Vec<GithubRepository>, String> {
    ensure_cloud_allowed(&state)?;
    let token = read_github_token(&state)?;
    let client = github_api_client()?;
    let mut repositories = Vec::new();
    for page in 1..=10 {
        let response = client
            .get("https://api.github.com/user/repos")
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .query(&[
                ("affiliation", "owner,collaborator,organization_member"),
                ("per_page", "100"),
                ("page", &page.to_string()),
                ("sort", "updated"),
            ])
            .send()
            .await
            .map_err(|error| format!("Could not load GitHub repositories: {}", error))?;
        if !response.status().is_success() {
            return Err(github_error(response).await);
        }
        let page_repositories: Vec<GithubRepositoryResponse> = response.json().await
            .map_err(|error| format!("Could not read GitHub repositories: {}", error))?;
        let page_size = page_repositories.len();
        repositories.extend(
            page_repositories
                .into_iter()
                .filter(|repo| repo.private)
                .map(|repo| {
                    let permissions = repo.permissions.unwrap_or(GithubPermissions {
                        admin: None,
                        maintain: None,
                        push: None,
                        triage: None,
                        pull: None,
                    });
                    let permission = if permissions.admin == Some(true) {
                        "admin"
                    } else if permissions.maintain == Some(true) {
                        "maintain"
                    } else if permissions.push == Some(true) {
                        "write"
                    } else if permissions.triage == Some(true) {
                        "triage"
                    } else if permissions.pull == Some(true) {
                        "read"
                    } else {
                        "unknown"
                    };
                    GithubRepository {
                        full_name: repo.full_name,
                        name: repo.name,
                        owner: repo.owner.login,
                        private: repo.private,
                        html_url: repo.html_url,
                        default_branch: repo.default_branch,
                        permission: permission.to_string(),
                    }
                }),
        );
        if page_size < 100 {
            break;
        }
    }
    Ok(repositories)
}

async fn github_read_sync_file(
    client: &Client,
    token: &str,
    owner: &str,
    repository: &str,
    branch: &str,
) -> Result<Option<(serde_json::Value, String)>, String> {
    let url = format!("https://api.github.com/repos/{}/{}/contents/shulkersync-sync/data-v1.json", owner, repository);
    let response = client
        .get(url)
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .query(&[("ref", branch)])
        .send()
        .await
        .map_err(|error| format!("Could not download sync data from GitHub: {}", error))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    let file: GithubContentFile = response.json().await
        .map_err(|error| format!("Could not read the sync file from GitHub: {}", error))?;
    if file.encoding != "base64" {
        return Err("The repository sync file uses an unsupported GitHub encoding.".to_string());
    }
    let encoded = file.content.replace(['\r', '\n'], "");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| format!("The repository sync file contains invalid data: {}", error))?;
    let data = serde_json::from_slice(&bytes)
        .map_err(|error| format!("The repository sync file is not valid ShulkerSync data: {}", error))?;
    Ok(Some((data, file.sha)))
}

async fn github_write_sync_file(
    client: &Client,
    token: &str,
    owner: &str,
    repository: &str,
    branch: &str,
    data: &serde_json::Value,
    sha: Option<&str>,
) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(data)
        .map_err(|error| format!("Could not serialize ShulkerSync data: {}", error))?;
    if bytes.len() > 700 * 1024 {
        return Err("Sync data exceeds the 700 KB limit for a GitHub repository file. Reduce the saved log history and try again.".to_string());
    }
    let content = base64::engine::general_purpose::STANDARD.encode(bytes);
    let mut body = serde_json::json!({
        "message": "Sync ShulkerSync application data",
        "content": content,
        "branch": branch
    });
    if let Some(sha) = sha {
        body["sha"] = serde_json::Value::String(sha.to_string());
    }
    let url = format!("https://api.github.com/repos/{}/{}/contents/shulkersync-sync/data-v1.json", owner, repository);
    let response = client
        .put(url)
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("Could not upload sync data to GitHub: {}", error))?;
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    Ok(())
}

#[tauri::command]
async fn github_sync_app_data_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
    action: String,
    payload: Option<serde_json::Value>,
    baseline: Option<String>,
) -> Result<GithubSyncResult, String> {
    ensure_cloud_allowed(&state)?;
    let (owner, repository) = validate_github_repository_name(&repository_full_name)?;
    if !matches!(action.as_str(), "pull" | "push" | "sync") {
        return Err("Choose pull, push, or sync.".to_string());
    }
    let token = read_github_token(&state)?;
    let client = github_api_client()?;
    let details_response = client
        .get(format!("https://api.github.com/repos/{}/{}", owner, repository))
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|error| format!("Could not access the selected repository: {}", error))?;
    if !details_response.status().is_success() {
        return Err(github_error(details_response).await);
    }
    let details: GithubRepositoryDetails = details_response.json().await
        .map_err(|error| format!("Could not read repository settings: {}", error))?;
    let remote = github_read_sync_file(
        &client,
        &token,
        owner,
        repository,
        &details.default_branch,
    ).await?;

    match action.as_str() {
        "pull" => {
            let (data, _) = remote.ok_or_else(|| "No ShulkerSync data exists in this repository yet.".to_string())?;
            Ok(GithubSyncResult { action: "pulled".to_string(), data })
        }
        "push" => {
            let payload = payload.ok_or_else(|| "No local ShulkerSync data was provided.".to_string())?;
            github_write_sync_file(
                &client,
                &token,
                owner,
                repository,
                &details.default_branch,
                &payload,
                remote.as_ref().map(|(_, sha)| sha.as_str()),
            ).await?;
            Ok(GithubSyncResult { action: "pushed".to_string(), data: payload })
        }
        "sync" => {
            let payload = payload.ok_or_else(|| "No local ShulkerSync data was provided.".to_string())?;
            let Some((remote_data, sha)) = remote else {
                github_write_sync_file(
                    &client,
                    &token,
                    owner,
                    repository,
                    &details.default_branch,
                    &payload,
                    None,
                ).await?;
                return Ok(GithubSyncResult { action: "pushed".to_string(), data: payload });
            };
            if remote_data == payload {
                return Ok(GithubSyncResult { action: "unchanged".to_string(), data: payload });
            }
            let baseline = baseline
                .as_deref()
                .map(serde_json::from_str::<serde_json::Value>)
                .transpose()
                .map_err(|error| format!("The local sync baseline is invalid: {}", error))?;

            let merge_snapshots = |remote_val: &serde_json::Value, local_val: &serde_json::Value| -> serde_json::Value {
                let mut merged = local_val.clone();
                if let Some(merged_obj) = merged.as_object_mut() {
                    // Union-merge `servers` by `id` (keep newer `updatedAt`, never drop servers!)
                    let mut by_id: std::collections::HashMap<String, serde_json::Value> =
                        std::collections::HashMap::new();
                    let mut order: Vec<String> = Vec::new();
                    for source in [remote_val, local_val] {
                        if let Some(arr) = source.get("servers").and_then(|v| v.as_array()) {
                            for item in arr {
                                if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                                    if let Some(existing) = by_id.get(id) {
                                        let ex_ts = existing.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
                                        let new_ts = item.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
                                        if new_ts >= ex_ts {
                                            by_id.insert(id.to_string(), item.clone());
                                        }
                                    } else {
                                        order.push(id.to_string());
                                        by_id.insert(id.to_string(), item.clone());
                                    }
                                }
                            }
                        }
                    }
                    let merged_servers: Vec<serde_json::Value> = order
                        .into_iter()
                        .filter_map(|id| by_id.remove(&id))
                        .collect();
                    merged_obj.insert("servers".to_string(), serde_json::Value::Array(merged_servers));

                    // Union-merge `modpacks` by `id`
                    let mut mp_by_id: std::collections::HashMap<String, serde_json::Value> =
                        std::collections::HashMap::new();
                    let mut mp_order: Vec<String> = Vec::new();
                    for source in [remote_val, local_val] {
                        if let Some(arr) = source.get("modpacks").and_then(|v| v.as_array()) {
                            for item in arr {
                                if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                                    if !mp_by_id.contains_key(id) {
                                        mp_order.push(id.to_string());
                                    }
                                    mp_by_id.insert(id.to_string(), item.clone());
                                }
                            }
                        }
                    }
                    let merged_mps: Vec<serde_json::Value> = mp_order
                        .into_iter()
                        .filter_map(|id| mp_by_id.remove(&id))
                        .collect();
                    merged_obj.insert("modpacks".to_string(), serde_json::Value::Array(merged_mps));
                }
                merged
            };

            let Some(baseline) = baseline else {
                // First sync on a new device or cleared baseline: smartly union-merge so no servers are lost
                let merged = merge_snapshots(&remote_data, &payload);
                if merged != remote_data {
                    github_write_sync_file(
                        &client,
                        &token,
                        owner,
                        repository,
                        &details.default_branch,
                        &merged,
                        Some(&sha),
                    ).await?;
                }
                return Ok(GithubSyncResult { action: "pulled".to_string(), data: merged });
            };
            let local_changed = payload != baseline;
            let remote_changed = remote_data != baseline;
            match (local_changed, remote_changed) {
                (true, false) => {
                    github_write_sync_file(
                        &client,
                        &token,
                        owner,
                        repository,
                        &details.default_branch,
                        &payload,
                        Some(&sha),
                    ).await?;
                    Ok(GithubSyncResult { action: "pushed".to_string(), data: payload })
                }
                (false, true) => Ok(GithubSyncResult { action: "pulled".to_string(), data: remote_data }),
                (false, false) => Ok(GithubSyncResult { action: "unchanged".to_string(), data: payload }),
                (true, true) => {
                    // Auto-merge both devices' servers & modpacks instead of failing with a conflict error
                    let merged = merge_snapshots(&remote_data, &payload);
                    github_write_sync_file(
                        &client,
                        &token,
                        owner,
                        repository,
                        &details.default_branch,
                        &merged,
                        Some(&sha),
                    ).await?;
                    Ok(GithubSyncResult { action: "pulled".to_string(), data: merged })
                }
            }
        }
        _ => unreachable!(),
    }
}

#[tauri::command]
async fn github_validate_and_init_storage_repo_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
) -> Result<StorageRepoInitResult, String> {
    github_social::validate_and_init_storage_repo(&state, repository_full_name).await
}

#[tauri::command]
async fn github_load_profile_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
) -> Result<UserSocialProfile, String> {
    github_social::load_profile(&state, repository_full_name).await
}

#[tauri::command]
async fn github_save_profile_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
    discord_tag: Option<String>,
    telegram_tag: Option<String>,
) -> Result<UserSocialProfile, String> {
    github_social::save_profile(&state, repository_full_name, discord_tag, telegram_tag).await
}

#[tauri::command]
async fn github_lookup_user_cmd(
    state: State<'_, AppState>,
    username: String,
) -> Result<FriendRecord, String> {
    github_social::lookup_github_friend(&state, username).await
}

#[tauri::command]
async fn github_load_friends_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
) -> Result<Vec<FriendRecord>, String> {
    github_social::load_friends(&state, repository_full_name).await
}

#[tauri::command]
async fn github_save_friends_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
    friends: Vec<FriendRecord>,
) -> Result<Vec<FriendRecord>, String> {
    github_social::save_friends(&state, repository_full_name, friends).await
}

#[tauri::command]
async fn github_update_server_friend_acl_cmd(
    state: State<'_, AppState>,
    server_repo_full_name: String,
    server_id: String,
    server_name: String,
    minecraft_version: String,
    loader: String,
    friend_username: String,
    permissions: ServerAclPermissions,
) -> Result<AclUpdateResult, String> {
    github_social::update_server_friend_acl(
        &state,
        server_repo_full_name,
        server_id,
        server_name,
        minecraft_version,
        loader,
        friend_username,
        permissions,
    )
    .await
}

#[tauri::command]
async fn github_discover_shared_servers_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<SharedServerRecord>, String> {
    github_social::discover_shared_servers(&state).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemMemoryInfo {
    total_mb: u64,
    available_mb: u64,
    used_mb: u64,
    total_gb: u32,
    recommended_max_gb: u32,
    hostname: String,
    os_name: String,
    cpu_brand: String,
    cpu_cores: usize,
    cpu_usage_pct: f32,
}

#[tauri::command]
async fn get_system_memory_cmd() -> Result<SystemMemoryInfo, String> {
    tokio::task::spawn_blocking(|| {
        let mut sys = System::new();
        sys.refresh_memory();
        sys.refresh_cpu();
        std::thread::sleep(Duration::from_millis(80));
        sys.refresh_cpu();

        let total_bytes = sys.total_memory();
        let available_bytes = sys.available_memory();
        let used_bytes = total_bytes.saturating_sub(available_bytes);
        let total_mb = total_bytes / (1024 * 1024);
        let available_mb = available_bytes / (1024 * 1024);
        let used_mb = used_bytes / (1024 * 1024);
        let total_gb = ((total_bytes as f64) / (1024.0 * 1024.0 * 1024.0)).round().max(2.0) as u32;
        let recommended_max_gb = if total_gb > 4 {
            (total_gb - 2).min(64)
        } else {
            total_gb.max(2)
        };

        let hostname = System::host_name().unwrap_or_else(|| "LOCAL-PC".to_string());
        let os_name = System::name()
            .map(|n| {
                let ver = System::os_version().unwrap_or_default();
                if ver.is_empty() { n } else { format!("{} {}", n, ver) }
            })
            .unwrap_or_else(|| std::env::consts::OS.to_uppercase());
        let cpus = sys.cpus();
        let cpu_cores = cpus.len().max(1);
        let cpu_brand = cpus
            .first()
            .map(|c| c.brand().trim().to_string())
            .filter(|b| !b.is_empty())
            .unwrap_or_else(|| format!("{} {}", std::env::consts::ARCH.to_uppercase(), "CPU"));
        let cpu_usage_pct = if cpus.is_empty() {
            0.0
        } else {
            cpus.iter().map(|c| c.cpu_usage()).sum::<f32>() / (cpus.len() as f32)
        };

        SystemMemoryInfo {
            total_mb,
            available_mb,
            used_mb,
            total_gb: total_gb.min(128),
            recommended_max_gb,
            hostname,
            os_name,
            cpu_brand,
            cpu_cores,
            cpu_usage_pct,
        }
    })
    .await
    .map_err(|e| format!("Could not query system memory: {}", e))
}

#[tauri::command]
async fn discord_rpc_status_cmd(state: State<'_, AppState>) -> Result<DiscordRpcStatus, String> {
    Ok(state.discord_rpc.get_status())
}

#[tauri::command]
async fn discord_rpc_set_enabled_cmd(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<DiscordRpcStatus, String> {
    Ok(state.discord_rpc.set_enabled(enabled))
}

#[tauri::command]
async fn discord_rpc_set_client_id_cmd(
    state: State<'_, AppState>,
    client_id: String,
) -> Result<DiscordRpcStatus, String> {
    Ok(state.discord_rpc.set_client_id(client_id))
}

#[tauri::command]
async fn discord_rpc_set_presence_cmd(
    state: State<'_, AppState>,
    details: String,
    state_text: Option<String>,
) -> Result<(), String> {
    state.discord_rpc.set_idle_presence(details, state_text);
    Ok(())
}

#[tauri::command]
async fn discord_rpc_reconnect_cmd(
    state: State<'_, AppState>,
) -> Result<DiscordRpcStatus, String> {
    Ok(state.discord_rpc.reconnect())
}

#[tauri::command]
async fn open_external_url_cmd(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|error| format!("Invalid external URL: {}", error))?;
    let host = parsed.host_str().unwrap_or_default();
    let allowed_hosts = [
        "github.com",
        "docs.github.com",
        "tauri.app",
        "react.dev",
        "tailwindcss.com",
        "rust-lang.org",
        "libgit2.org",
        "modrinth.com",
        "curseforge.com",
        "www.curseforge.com",
        "adoptium.net",
        "discord.com",
        "t.me",
        "www.duckdns.org",
        "duckdns.org",
        "playit.gg",
    ];
    if parsed.scheme() != "https" || !allowed_hosts.contains(&host) {
        return Err("This external link is not allowed.".to_string());
    }
    let clean_url = parsed.as_str().to_string();
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("rundll32");
        cmd.args(["url.dll,FileProtocolHandler", &clean_url]);
        server_extras::apply_no_window_std(&mut cmd);
        cmd.spawn()
            .map_err(|error| format!("Could not open external link: {}", error))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&clean_url)
            .spawn()
            .map_err(|error| format!("Could not open external link: {}", error))?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&clean_url)
            .spawn()
            .map_err(|error| format!("Could not open external link: {}", error))?;
    }
    Ok(())
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ModpackDownloadProgressPayload {
    pack_id: String,
    stage: String,
    current_file: String,
    completed: usize,
    total: usize,
    percent: u8,
    message: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ServerCreateProgressPayload {
    server_id: String,
    stage: String,
    percent: u8,
    message: String,
}

fn emit_server_create_progress(app: &AppHandle, server_id: &str, stage: &str, percent: u8, message: &str) {
    let _ = app.emit(
        "server-create-progress",
        ServerCreateProgressPayload {
            server_id: server_id.to_string(),
            stage: stage.to_string(),
            percent,
            message: message.to_string(),
        },
    );
}

enum DownloadProgressTarget<'a> {
    None,
    Modpack { app: &'a AppHandle, pack_id: &'a str },
    ServerCreate { app: &'a AppHandle, server_id: &'a str, start_pct: u8, end_pct: u8 },
}

async fn replace_modpack_mods(
    pack_dir: &Path,
    files: &[ModrinthDownloadFile],
    app: Option<&AppHandle>,
    pack_id: Option<&str>,
) -> Result<(), String> {
    let mods_dir = pack_dir.join("mods");
    let staging_dir = pack_dir.join(format!(".mods-staging-{}", Uuid::new_v4()));
    let backup_dir = pack_dir.join(format!(".mods-backup-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&staging_dir)
        .map_err(|error| format!("Could not create staging mods folder: {}", error))?;

    // Reuse already-downloaded JARs (preserving .jar.disabled state) and only download missing ones
    let mut to_download: Vec<ModrinthDownloadFile> = Vec::new();
    for file in files {
        let existing_enabled = mods_dir.join(&file.file_name);
        let disabled_name = format!("{}.disabled", file.file_name);
        let existing_disabled = mods_dir.join(&disabled_name);

        if existing_enabled.is_file()
            && existing_enabled.metadata().map(|m| m.len() > 0).unwrap_or(false)
        {
            if let Err(err) = std::fs::copy(&existing_enabled, staging_dir.join(&file.file_name)) {
                let _ = std::fs::remove_dir_all(&staging_dir);
                return Err(format!("Could not copy existing mod {}: {}", file.file_name, err));
            }
        } else if existing_disabled.is_file()
            && existing_disabled.metadata().map(|m| m.len() > 0).unwrap_or(false)
        {
            if let Err(err) = std::fs::copy(&existing_disabled, staging_dir.join(&disabled_name)) {
                let _ = std::fs::remove_dir_all(&staging_dir);
                return Err(format!("Could not copy disabled mod {}: {}", disabled_name, err));
            }
        } else {
            to_download.push(file.clone());
        }
    }

    if !to_download.is_empty() {
        let progress = match (app, pack_id) {
            (Some(a), Some(pid)) => DownloadProgressTarget::Modpack { app: a, pack_id: pid },
            _ => DownloadProgressTarget::None,
        };
        if let Err(error) = download_mod_files(&staging_dir, &to_download, progress).await {
            let _ = std::fs::remove_dir_all(&staging_dir);
            return Err(error);
        }
    }

    let had_existing = mods_dir.exists();
    if had_existing {
        std::fs::rename(&mods_dir, &backup_dir)
            .map_err(|error| format!("Could not stage the existing mods folder: {}", error))?;
    }
    if let Err(error) = std::fs::rename(&staging_dir, &mods_dir) {
        if had_existing {
            let _ = std::fs::rename(&backup_dir, &mods_dir);
        }
        let _ = std::fs::remove_dir_all(&staging_dir);
        return Err(format!("Could not replace the modpack mods folder: {}", error));
    }
    if had_existing {
        let _ = std::fs::remove_dir_all(&backup_dir);
    }
    Ok(())
}

fn validate_mod_file(file: &ModrinthDownloadFile) -> Result<reqwest::Url, String> {
    if file.file_name.is_empty()
        || file.file_name.len() > 240
        || file.file_name.chars().any(|character| matches!(character, '/' | '\\' | ':'))
        || file.file_name == "."
        || file.file_name == ".."
        || !file.file_name.to_lowercase().ends_with(".jar")
    {
        return Err(format!("Invalid mod filename: {}", file.file_name));
    }

    let url = reqwest::Url::parse(&file.url)
        .map_err(|error| format!("Invalid download URL for {}: {}", file.title, error))?;
    let host = url.host_str().unwrap_or_default();
    let trusted = (host == "cdn.modrinth.com" && url.path().starts_with("/data/"))
        || (host == "edge.forgecdn.net" && url.path().starts_with("/files/"))
        || (host == "mediafilez.forgecdn.net" && url.path().starts_with("/files/"));
    if url.scheme() != "https" || !trusted {
        return Err(format!("Refusing an untrusted mod download URL for {}", file.title));
    }
    Ok(url)
}

fn is_server_compatible_hit(
    hit: &ModrinthSearchHit,
    minecraft_version: &str,
    loader: &str,
) -> bool {
    hit.project_type == "mod"
        && matches!(hit.server_side.as_deref(), Some("required" | "optional"))
        && hit.versions.iter().any(|version| version == minecraft_version)
        && hit.categories.iter().any(|category| category == loader)
}

async fn download_mod_files(
    mods_dir: &Path,
    files: &[ModrinthDownloadFile],
    progress: DownloadProgressTarget<'_>,
) -> Result<(), String> {
    let mut names = std::collections::HashSet::new();
    let mut urls = Vec::with_capacity(files.len());

    for file in files {
        urls.push(validate_mod_file(file)?);
        if file.size > MAX_MOD_FILE_SIZE {
            return Err(format!("{} is larger than the 256 MB download limit", file.title));
        }
        if !names.insert(file.file_name.to_lowercase()) {
            return Err(format!("Two selected mods use the same filename: {}", file.file_name));
        }
    }

    std::fs::create_dir_all(mods_dir)
        .map_err(|error| format!("Could not create mods folder: {}", error))?;
    let mut client = modrinth_client()?;
    const MAX_ATTEMPTS: u32 = 4;
    let total = files.len();

    for (index, (file, url)) in files.iter().zip(urls).enumerate() {
        let destination = mods_dir.join(&file.file_name);
        if destination.exists() {
            return Err(format!("A mod file already exists: {}", destination.display()));
        }

        let pre_pct = if total > 0 {
            ((index * 100) / total).min(99) as u8
        } else {
            100
        };
        match progress {
            DownloadProgressTarget::Modpack { app, pack_id } => {
                let _ = app.emit(
                    "modpack-download-progress",
                    ModpackDownloadProgressPayload {
                        pack_id: pack_id.to_string(),
                        stage: "downloading".to_string(),
                        current_file: file.title.clone(),
                        completed: index,
                        total,
                        percent: pre_pct,
                        message: format!("Downloading {} ({}/{})…", file.title, index + 1, total),
                    },
                );
            }
            DownloadProgressTarget::ServerCreate { app, server_id, start_pct, end_pct } => {
                let span = end_pct.saturating_sub(start_pct) as usize;
                let pct = start_pct.saturating_add(if total > 0 { ((index * span) / total) as u8 } else { span as u8 });
                emit_server_create_progress(
                    app,
                    server_id,
                    "mods",
                    pct,
                    &format!("Downloading mod {} ({}/{})…", file.title, index + 1, total),
                );
            }
            DownloadProgressTarget::None => {}
        }

        let mut last_error = String::new();
        let mut downloaded_bytes: Option<Vec<u8>> = None;

        for attempt in 1..=MAX_ATTEMPTS {
            if attempt > 1 {
                // Force a clean TCP/TLS socket on retry so stale keep-alive connections cannot fail repeatedly
                if let Ok(rebuilt) = fresh_download_client() {
                    client = rebuilt;
                }
                let delay_ms = 600u64 * (1u64 << (attempt - 2));
                tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            }

            let response = match client
                .get(url.clone())
                .header(reqwest::header::CONNECTION, "close")
                .send()
                .await
            {
                Ok(resp) => resp,
                Err(error) => {
                    last_error = format!("Could not download {}: {}", file.title, error);
                    continue;
                }
            };

            let status = response.status();
            if status == reqwest::StatusCode::TOO_MANY_REQUESTS
                || status == reqwest::StatusCode::REQUEST_TIMEOUT
                || status.is_server_error()
            {
                let retry_after_secs = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0)
                    .min(10);
                last_error = format!(
                    "Modrinth CDN returned HTTP {} for {} (attempt {}/{})",
                    status.as_u16(),
                    file.title,
                    attempt,
                    MAX_ATTEMPTS
                );
                if retry_after_secs > 0 && attempt < MAX_ATTEMPTS {
                    tokio::time::sleep(Duration::from_secs(retry_after_secs)).await;
                }
                continue;
            }

            if !status.is_success() {
                return Err(format!(
                    "Modrinth download failed for {} (HTTP {})",
                    file.title,
                    status.as_u16()
                ));
            }

            if response.content_length().is_some_and(|size| size > MAX_MOD_FILE_SIZE) {
                return Err(format!("{} is larger than the 256 MB download limit", file.title));
            }

            match response.bytes().await {
                Ok(bytes) => {
                    if bytes.len() as u64 > MAX_MOD_FILE_SIZE {
                        return Err(format!(
                            "{} is larger than the 256 MB download limit",
                            file.title
                        ));
                    }
                    if bytes.is_empty() {
                        last_error = format!(
                            "Received empty file while downloading {} (attempt {}/{})",
                            file.title, attempt, MAX_ATTEMPTS
                        );
                        continue;
                    }
                    downloaded_bytes = Some(bytes.to_vec());
                    break;
                }
                Err(error) => {
                    last_error = format!("Could not read {}: {}", file.title, error);
                    continue;
                }
            }
        }

        let bytes = downloaded_bytes.ok_or_else(|| {
            if last_error.is_empty() {
                format!("Could not download {} after {} attempts", file.title, MAX_ATTEMPTS)
            } else {
                format!("{} (after {} attempts)", last_error, MAX_ATTEMPTS)
            }
        })?;

        std::fs::write(&destination, bytes)
            .map_err(|error| format!("Could not save {}: {}", file.file_name, error))?;

        let done_count = index + 1;
        let done_pct = if total > 0 { ((done_count * 100) / total).min(100) as u8 } else { 100 };
        match progress {
            DownloadProgressTarget::Modpack { app, pack_id } => {
                let _ = app.emit(
                    "modpack-download-progress",
                    ModpackDownloadProgressPayload {
                        pack_id: pack_id.to_string(),
                        stage: if done_count == total { "complete" } else { "downloading" }.to_string(),
                        current_file: file.title.clone(),
                        completed: done_count,
                        total,
                        percent: done_pct,
                        message: if done_count == total {
                            format!("Downloaded {} mod{}", total, if total == 1 { "" } else { "s" })
                        } else {
                            format!("Downloaded {} ({}/{})", file.title, done_count, total)
                        },
                    },
                );
            }
            DownloadProgressTarget::ServerCreate { app, server_id, start_pct, end_pct } => {
                let span = end_pct.saturating_sub(start_pct) as usize;
                let pct = start_pct.saturating_add(if total > 0 { ((done_count * span) / total) as u8 } else { span as u8 });
                emit_server_create_progress(
                    app,
                    server_id,
                    "mods",
                    pct,
                    &format!("Downloaded mod {} ({}/{})", file.title, done_count, total),
                );
            }
            DownloadProgressTarget::None => {}
        }
    }
    Ok(())
}

// ==================== Tauri Commands ====================

#[tauri::command]
async fn fetch_minecraft_versions_cmd() -> Result<Vec<String>, String> {
    let manifest = VersionManager::fetch_version_manifest()
        .await
        .map_err(|error| error.to_string())?;
    Ok(manifest
        .versions
        .into_iter()
        .filter(|version| version.r#type == "release")
        .map(|version| version.id)
        .collect())
}

#[tauri::command]
async fn fetch_core_versions_cmd(
    minecraft_version: String,
    loader: String,
) -> Result<Vec<String>, String> {
    validate_minecraft_version(&minecraft_version)?;
    let client = modrinth_client()?;
    let mut versions = match loader.as_str() {
        "vanilla" | "spigot" => vec![minecraft_version.clone()],
        "custom" => Vec::new(),
        "fabric" => {
            let response = client
                .get(format!(
                    "https://meta.fabricmc.net/v2/versions/loader/{}",
                    minecraft_version
                ))
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| error.to_string())?;
            let payload: Vec<serde_json::Value> = response.json().await.map_err(|error| error.to_string())?;
            payload
                .iter()
                .filter_map(|entry| entry["loader"]["version"].as_str().map(str::to_string))
                .collect()
        }
        "quilt" => {
            let response = client
                .get(format!(
                    "https://meta.quiltmc.org/v3/versions/loader/{}",
                    minecraft_version
                ))
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| error.to_string())?;
            let payload: Vec<serde_json::Value> = response.json().await.map_err(|error| error.to_string())?;
            payload
                .iter()
                .filter_map(|entry| entry["loader"]["version"].as_str().map(str::to_string))
                .collect()
        }
        "forge" => {
            let response = client
                .get("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json")
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| error.to_string())?;
            let payload: serde_json::Value = response.json().await.map_err(|error| error.to_string())?;
            let promotions = payload["promos"]
                .as_object()
                .ok_or_else(|| "Forge did not return version information".to_string())?;
            let mut builds = Vec::new();
            for suffix in ["latest", "recommended"] {
                if let Some(version) = promotions
                    .get(&format!("{}-{}", minecraft_version, suffix))
                    .and_then(serde_json::Value::as_str)
                {
                    if !builds.iter().any(|build| build == version) {
                        builds.push(version.to_string());
                    }
                }
            }
            builds
        }
        "neoforge" => {
            let response = client
                .get("https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml")
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| error.to_string())?;
            let metadata = response.text().await.map_err(|error| error.to_string())?;
            let prefix = minecraft_version
                .strip_prefix("1.")
                .map(|version| {
                    let mut parts = version.split('.');
                    format!("{}.{}", parts.next().unwrap_or(""), parts.next().unwrap_or("0"))
                })
                .unwrap_or_else(|| {
                    let mut parts = minecraft_version.split('.');
                    format!("{}.{}", parts.next().unwrap_or(""), parts.next().unwrap_or("0"))
                });
            let version_regex = regex::Regex::new(r"<version>([^<]+)</version>")
                .map_err(|error| error.to_string())?;
            let mut builds: Vec<String> = version_regex
                .captures_iter(&metadata)
                .filter_map(|capture| capture.get(1).map(|value| value.as_str().to_string()))
                .filter(|version| {
                    version.starts_with(&format!("{}.", prefix))
                        && !version.to_lowercase().contains("alpha")
                        && !version.to_lowercase().contains("beta")
                        && !version.to_lowercase().contains("snapshot")
                        && !version.to_lowercase().contains("rc")
                })
                .collect();
            builds.sort_by(|left, right| {
                let key = |version: &str| {
                    version
                        .split(|character: char| !character.is_ascii_digit())
                        .filter_map(|part| part.parse::<u64>().ok())
                        .collect::<Vec<_>>()
                };
                key(right).cmp(&key(left))
            });
            builds
        }
        "paper" => {
            let response = client
                .get(format!(
                    "https://fill.papermc.io/v3/projects/paper/versions/{}/builds",
                    minecraft_version
                ))
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| error.to_string())?;
            let payload: Vec<serde_json::Value> = response.json().await.map_err(|error| error.to_string())?;
            payload
                .iter()
                .filter(|build| build["channel"].as_str() == Some("STABLE"))
                .filter_map(|build| build["id"].as_u64().map(|id| id.to_string()))
                .collect()
        }
        "purpur" => {
            let response = client
                .get(format!("https://api.purpurmc.org/v2/purpur/{}/", minecraft_version))
                .send()
                .await
                .map_err(|error| error.to_string())?
                .error_for_status()
                .map_err(|error| error.to_string())?;
            let payload: serde_json::Value = response.json().await.map_err(|error| error.to_string())?;
            let builds = payload["builds"]["all"]
                .as_array()
                .ok_or_else(|| "Purpur did not return build information".to_string())?;
            builds
                .iter()
                .filter_map(|build| build.as_str().map(str::to_string))
                .rev()
                .collect()
        }
        _ => return Err(format!("Unsupported server core: {}", loader)),
    };
    versions.dedup();
    Ok(versions)
}

#[tauri::command]
async fn search_modrinth_mods_cmd(
    query: String,
    minecraft_version: String,
    loader: String,
    category: Option<String>,
    side: Option<String>,
    sort: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<Vec<ModrinthProjectHit>, String> {
    validate_minecraft_version(&minecraft_version)?;
    if !is_modrinth_loader(&loader) {
        return Err("Choose Fabric, Forge, NeoForge, or Quilt to search server mods".to_string());
    }
    let query = query.trim();
    if query.len() > 120 {
        return Err("Search text must be at most 120 characters".to_string());
    }

    let mut facet_groups = vec![
        vec!["project_type:mod".to_string()],
        vec![format!("versions:{}", minecraft_version)],
        vec![format!("categories:{}", loader)],
    ];

    match side.as_deref() {
        Some("required") => facet_groups.push(vec!["server_side:required".to_string()]),
        Some("optional") => facet_groups.push(vec!["server_side:optional".to_string()]),
        Some("both") => {
            facet_groups.push(vec!["server_side:required".to_string()]);
            facet_groups.push(vec!["client_side:required".to_string(), "client_side:optional".to_string()]);
        }
        _ => facet_groups.push(vec![
            "server_side:required".to_string(),
            "server_side:optional".to_string(),
        ]),
    }

    if let Some(cat) = category
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty() && *c != "all")
    {
        if cat.len() <= 40 && cat.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')) {
            facet_groups.push(vec![format!("categories:{}", cat)]);
        }
    }

    let index = match sort.as_deref() {
        Some("downloads") => "downloads",
        Some("updated") => "updated",
        Some("newest") => "newest",
        Some("follows") => "follows",
        _ => {
            if query.is_empty() {
                "downloads"
            } else {
                "relevance"
            }
        }
    };

    let page_limit = limit.unwrap_or(50).clamp(12, 100);
    let page_offset = offset.unwrap_or(0).min(5000);
    let limit_str = page_limit.to_string();
    let offset_str = page_offset.to_string();

    let facets = serde_json::to_string(&facet_groups).map_err(|error| error.to_string())?;
    let response = modrinth_client()?
        .get("https://api.modrinth.com/v2/search")
        .query(&[
            ("query", query),
            ("facets", facets.as_str()),
            ("limit", limit_str.as_str()),
            ("offset", offset_str.as_str()),
            ("index", index),
        ])
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| format!("Modrinth search failed: {}", error))?;
    let payload: ModrinthSearchResponse = response.json().await.map_err(|error| error.to_string())?;
    Ok(payload
        .hits
        .into_iter()
        .filter_map(|hit| {
            if !is_server_compatible_hit(&hit, &minecraft_version, &loader) {
                return None;
            }
            let client_side = hit.client_side.unwrap_or_else(|| "optional".to_string());
            let server_side = hit.server_side.unwrap_or_else(|| "optional".to_string());
            Some(ModrinthProjectHit {
                project_id: hit.project_id.clone(),
                title: hit.title,
                description: hit.description,
                author: hit.author,
                icon_url: hit.icon_url,
                downloads: hit.downloads,
                client_side,
                server_side,
                versions: hit.versions,
                categories: hit.categories,
                source: "modrinth".to_string(),
                website_url: Some(format!("https://modrinth.com/mod/{}", hit.project_id)),
            })
        })
        .collect())
}

#[tauri::command]
async fn fetch_modrinth_project_versions_cmd(
    project_id: String,
    minecraft_version: String,
    loader: String,
) -> Result<Vec<ModrinthProjectVersion>, String> {
    validate_minecraft_version(&minecraft_version)?;
    if project_id.is_empty()
        || project_id.len() > 64
        || !project_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '_')
    {
        return Err("Invalid Modrinth project ID".to_string());
    }
    if !is_modrinth_loader(&loader) {
        return Err("Unsupported mod loader".to_string());
    }
    let game_versions = serde_json::to_string(&vec![minecraft_version])
        .map_err(|error| error.to_string())?;
    let loaders = serde_json::to_string(&vec![loader])
        .map_err(|error| error.to_string())?;
    let response = modrinth_client()?
        .get(format!(
            "https://api.modrinth.com/v2/project/{}/version",
            project_id
        ))
        .query(&[
            ("game_versions", game_versions),
            ("loaders", loaders),
        ])
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| format!("Could not load compatible Modrinth versions: {}", error))?;
    let versions: Vec<ModrinthProjectVersion> = response.json().await.map_err(|error| error.to_string())?;
    Ok(versions)
}

#[tauri::command]
async fn prepare_server_directory_cmd(
    target_dir: String,
    files: Vec<ModrinthDownloadFile>,
) -> Result<String, String> {
    let server_dir = PathBuf::from(target_dir);
    std::fs::create_dir_all(&server_dir)
        .map_err(|error| format!("Could not create server folder: {}", error))?;
    if !files.is_empty() {
        download_mod_files(&server_dir.join("mods"), &files, DownloadProgressTarget::None).await?;
    }
    Ok(server_dir.to_string_lossy().into_owned())
}

#[tauri::command]
async fn create_modpack_folder_cmd(
    app: AppHandle,
    name: String,
    minecraft_version: String,
    loader: String,
    loader_version: String,
    files: Vec<ModrinthDownloadFile>,
    icon: Option<Vec<u8>>,
) -> Result<ModpackFolderRecord, String> {
    validate_minecraft_version(&minecraft_version)?;
    if !is_modrinth_loader(&loader) {
        return Err("Modpacks require Fabric, Forge, NeoForge, or Quilt".to_string());
    }
    if let Some(bytes) = icon.as_deref() {
        validate_server_icon(bytes)?;
    }
    let folder_name = sanitize_modpack_name(&name)?;
    let base_dir = modpack_base_dir()?;
    std::fs::create_dir_all(&base_dir).map_err(|error| error.to_string())?;
    let pack_dir = base_dir.join(folder_name);
    std::fs::create_dir(&pack_dir)
        .map_err(|error| format!("Could not create modpack folder: {}", error))?;
    let mods_dir = pack_dir.join("mods");
    let new_id = Uuid::new_v4().to_string();
    download_mod_files(
        &mods_dir,
        &files,
        DownloadProgressTarget::Modpack { app: &app, pack_id: &new_id },
    )
    .await?;
    let icon_data = if let Some(bytes) = icon.as_deref() {
        std::fs::write(pack_dir.join("icon.png"), bytes)
            .map_err(|error| format!("Could not save the modpack icon: {}", error))?;
        Some(format!(
            "data:image/png;base64,{}",
            base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes)
        ))
    } else {
        None
    };

    let record = ModpackFolderRecord {
        id: new_id,
        name: name.trim().to_string(),
        description: None,
        minecraft_version,
        loader,
        loader_version,
        path: pack_dir.to_string_lossy().into_owned(),
        icon: icon_data,
        mods: files.iter().map(modpack_mod_record).collect(),
        linked_launcher: None,
        created_at: Local::now(),
    };
    let metadata_path = pack_dir.join("modrinth-pack.json");
    let metadata = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
    std::fs::write(metadata_path, metadata)
        .map_err(|error| format!("Mods were downloaded, but pack metadata could not be saved: {}", error))?;
    Ok(record)
}

#[tauri::command]
async fn update_modpack_folder_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    pack_id: String,
    mut files: Vec<ModrinthDownloadFile>,
) -> Result<ModpackFolderRecord, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, &pack_id)?;
    let mods_dir = pack_dir.join("mods");
    std::fs::create_dir_all(&mods_dir).map_err(|e| e.to_string())?;
    for file in &mut files {
        if file.loader.trim().is_empty() {
            file.loader = record.loader.clone();
        }
        if file.server_side.trim().is_empty() || file.server_side == "unknown" {
            file.server_side = "optional".to_string();
        }
        // Pre-download any shared custom mods stored in a GitHub Vault (`gh-vault://...`)
        if file.url.starts_with("gh-vault://") {
            let dest = mods_dir.join(&file.file_name);
            let disabled = mods_dir.join(format!("{}.disabled", file.file_name));
            if !dest.is_file() && !disabled.is_file() {
                github_social::download_custom_mod_from_vault(&state, &file.url, &dest).await?;
            }
        }
    }
    if files.iter().any(|file| !file.loader.eq_ignore_ascii_case(&record.loader)) {
        return Err("The selected mods must support this modpack's server loader".to_string());
    }
    replace_modpack_mods(&pack_dir, &files, Some(&app), Some(&pack_id)).await?;
    record.mods = files.iter().map(modpack_mod_record).collect();
    record.path = pack_dir.to_string_lossy().into_owned();
    let metadata = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
    std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
        .map_err(|error| format!("Mods were downloaded, but pack metadata could not be saved: {}", error))?;
    multimc::auto_sync_linked_launcher_if_enabled(&pack_id);
    Ok(record)
}

#[tauri::command]
async fn list_modpack_folders_cmd() -> Result<Vec<ModpackFolderRecord>, String> {
    let base_dir = modpack_base_dir()?;
    if !base_dir.exists() {
        return Ok(Vec::new());
    }
    let mut records = Vec::new();
    for entry in std::fs::read_dir(&base_dir).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry.file_type().map_err(|error| error.to_string())?.is_dir() {
            continue;
        }
        let pack_dir = entry.path();
        let metadata_path = pack_dir.join("modrinth-pack.json");
        if !metadata_path.exists() {
            continue;
        }
        let data = std::fs::read(&metadata_path).map_err(|error| error.to_string())?;
        let mut record: ModpackFolderRecord = serde_json::from_slice(&data)
            .map_err(|error| format!("Invalid modpack metadata in {}: {}", pack_dir.display(), error))?;

        // Auto-detect any `.jar` mods manually dropped into `<pack_dir>/mods/`
        let mods_dir = pack_dir.join("mods");
        if mods_dir.is_dir() {
            let mut known_files: std::collections::HashSet<String> = record
                .mods
                .iter()
                .map(|m| m.file_name.to_lowercase())
                .collect();
            let mut added_any = false;
            if let Ok(entries) = std::fs::read_dir(&mods_dir) {
                for mod_entry in entries.flatten() {
                    let mod_path = mod_entry.path();
                    if !mod_path.is_file() {
                        continue;
                    }
                    let raw_name = mod_entry.file_name().to_string_lossy().into_owned();
                    let lower = raw_name.to_lowercase();
                    if !lower.ends_with(".jar") && !lower.ends_with(".jar.disabled") {
                        continue;
                    }
                    let canonical_name = raw_name.trim_end_matches(".disabled").to_string();
                    if known_files.insert(canonical_name.to_lowercase()) {
                        let info = server_extras::inspect_jar_metadata(&mod_path);
                        let short_hash: String = info.sha1.chars().take(10).collect();
                        let custom_id = match info.mod_id {
                            Some(ref mid) => format!("custom:{}", mid),
                            None => format!("custom:{}", short_hash),
                        };
                        record.mods.push(ModpackModRecord {
                            project_id: custom_id,
                            title: info.name,
                            version_id: short_hash,
                            version_number: if info.version.is_empty() {
                                "local".to_string()
                            } else {
                                info.version
                            },
                            file_name: canonical_name,
                            url: String::new(),
                            size: info.size,
                            client_side: info.client_side,
                            server_side: info.server_side,
                            loader: record.loader.clone(),
                            source: "custom".to_string(),
                        });
                        added_any = true;
                    }
                }
            }
            if added_any {
                if let Ok(updated_json) = serde_json::to_vec_pretty(&record) {
                    let _ = std::fs::write(&metadata_path, updated_json);
                }
            }
        }
        records.push(record);
    }
    records.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(records)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CustomModUpload {
    file_name: String,
    bytes: Vec<u8>,
}

/// Uploads one or more custom `.jar` mods into a modpack, identifies them via Modrinth SHA-1 + JAR metadata,
/// and optionally syncs non-Modrinth custom `.jar` files to the user's private GitHub Vault so they can be shared.
#[tauri::command]
async fn upload_custom_modpack_mods_cmd(
    state: State<'_, AppState>,
    pack_id: String,
    files: Vec<CustomModUpload>,
    repository_full_name: Option<String>,
) -> Result<ModpackFolderRecord, String> {
    if files.is_empty() {
        return Err("No .jar files were provided.".to_string());
    }
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, &pack_id)?;
    let mods_dir = pack_dir.join("mods");
    std::fs::create_dir_all(&mods_dir).map_err(|e| e.to_string())?;

    let mut written_paths: Vec<PathBuf> = Vec::new();
    for item in files {
        let clean_name = Path::new(&item.file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| format!("Invalid mod filename: {}", item.file_name))?
            .trim()
            .to_string();
        if !clean_name.to_lowercase().ends_with(".jar") {
            return Err(format!("Only .jar mod files are supported (got '{}').", clean_name));
        }
        if item.bytes.len() < 4 || &item.bytes[0..2] != b"PK" {
            return Err(format!("'{}' is not a valid .jar (ZIP) archive.", clean_name));
        }
        let dest = mods_dir.join(&clean_name);
        std::fs::write(&dest, &item.bytes)
            .map_err(|e| format!("Could not save {}: {}", clean_name, e))?;
        written_paths.push(dest);
    }

    let mut identified = server_extras::identify_jars_with_modrinth(&written_paths, &record.loader).await;

    // If a mod wasn't found on Modrinth and GitHub Vault is connected, upload it to Vault for cross-PC sync & sharing!
    if let Some(repo_name) = repository_full_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        for m in &mut identified {
            if m.url.is_empty() {
                let path = mods_dir.join(&m.file_name);
                if let Ok(vault_url) = github_social::upload_custom_mod_to_vault(&state, repo_name, &path).await {
                    m.url = vault_url;
                }
            }
        }
    }

    for new_mod in identified {
        if let Some(existing) = record
            .mods
            .iter_mut()
            .find(|m| m.file_name.eq_ignore_ascii_case(&new_mod.file_name))
        {
            *existing = new_mod;
        } else {
            record.mods.push(new_mod);
        }
    }

    let metadata = serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?;
    std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
        .map_err(|e| format!("Could not update modpack metadata: {}", e))?;
    multimc::auto_sync_linked_launcher_if_enabled(&pack_id);
    Ok(record)
}

/// Scans `<pack_dir>/mods/` for manually dropped or unidentified `.jar` mods and identifies them
/// using Modrinth's SHA-1 hash API + local JAR metadata (`fabric.mod.json` / `mods.toml`).
#[tauri::command]
async fn scan_modpack_mods_cmd(pack_id: String) -> Result<ModpackFolderRecord, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, &pack_id)?;
    let mods_dir = pack_dir.join("mods");
    if !mods_dir.is_dir() {
        return Ok(record);
    }

    let mut to_identify: Vec<PathBuf> = Vec::new();
    for entry in std::fs::read_dir(&mods_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let raw_name = entry.file_name().to_string_lossy().into_owned();
        let lower = raw_name.to_lowercase();
        if !lower.ends_with(".jar") && !lower.ends_with(".jar.disabled") {
            continue;
        }
        let canonical = raw_name.trim_end_matches(".disabled");
        let needs_lookup = match record
            .mods
            .iter()
            .find(|m| m.file_name.eq_ignore_ascii_case(canonical))
        {
            None => true,
            Some(m) => m.project_id.is_empty() || m.project_id.starts_with("custom:") || m.url.is_empty(),
        };
        if needs_lookup {
            to_identify.push(path);
        }
    }

    if !to_identify.is_empty() {
        let identified = server_extras::identify_jars_with_modrinth(&to_identify, &record.loader).await;
        for item in identified {
            if let Some(existing) = record
                .mods
                .iter_mut()
                .find(|m| m.file_name.eq_ignore_ascii_case(&item.file_name))
            {
                // Preserve existing gh-vault:// URL if Modrinth didn't match it
                let prev_vault_url = if existing.url.starts_with("gh-vault://") && item.url.is_empty() {
                    Some(existing.url.clone())
                } else {
                    None
                };
                *existing = item;
                if let Some(vurl) = prev_vault_url {
                    existing.url = vurl;
                }
            } else {
                record.mods.push(item);
            }
        }
        let metadata = serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?;
        std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
            .map_err(|e| format!("Could not update modpack metadata: {}", e))?;
    }

    Ok(record)
}

/// Uploads any local custom (non-Modrinth) `.jar` mods in a modpack into the user's GitHub Vault
/// before sharing or syncing the modpack so friends & other PCs can download them automatically.
#[tauri::command]
async fn sync_modpack_custom_mods_cmd(
    state: State<'_, AppState>,
    pack_id: String,
    repository_full_name: String,
) -> Result<ModpackFolderRecord, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, &pack_id)?;
    let mods_dir = pack_dir.join("mods");
    let mut changed = false;

    for m in &mut record.mods {
        if m.url.is_empty() {
            let enabled = mods_dir.join(&m.file_name);
            let disabled = mods_dir.join(format!("{}.disabled", m.file_name));
            let target = if enabled.is_file() {
                Some(enabled)
            } else if disabled.is_file() {
                Some(disabled)
            } else {
                None
            };
            if let Some(path) = target {
                if let Ok(vault_url) =
                    github_social::upload_custom_mod_to_vault(&state, &repository_full_name, &path).await
                {
                    m.url = vault_url;
                    changed = true;
                }
            }
        }
    }

    if changed {
        let metadata = serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?;
        std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
            .map_err(|e| format!("Could not save updated modpack metadata: {}", e))?;
    }
    Ok(record)
}

#[tauri::command]
async fn restore_modpack_folders_cmd(
    state: State<'_, AppState>,
    packs: Vec<ModpackFolderRecord>,
) -> Result<Vec<ModpackFolderRecord>, String> {
    let base_dir = modpack_base_dir()?;
    std::fs::create_dir_all(&base_dir).map_err(|error| error.to_string())?;
    let mut restored = Vec::with_capacity(packs.len());
    for mut record in packs {
        validate_minecraft_version(&record.minecraft_version)?;
        if !is_modrinth_loader(&record.loader) {
            return Err(format!("Unsupported loader in modpack {}", record.name));
        }

        let existing = find_modpack_by_id(&base_dir, &record.id).ok();
        let pack_dir = if let Some((path, _)) = existing {
            path
        } else {
            let mut folder_name = sanitize_modpack_name(&record.name)?;
            let mut path = base_dir.join(&folder_name);
            if path.exists() {
                let id_suffix = record.id.chars().take(8).collect::<String>();
                folder_name = format!("{}-{}", folder_name, id_suffix);
                path = base_dir.join(folder_name);
            }
            std::fs::create_dir_all(&path).map_err(|error| error.to_string())?;
            path
        };

        let mods_dir = pack_dir.join("mods");
        std::fs::create_dir_all(&mods_dir).map_err(|e| e.to_string())?;

        // Split standard Modrinth HTTP mods vs custom `gh-vault://` mods
        let mut standard_files: Vec<ModrinthDownloadFile> = Vec::new();
        for m in &record.mods {
            if m.url.starts_with("gh-vault://") {
                let dest = mods_dir.join(&m.file_name);
                if !dest.is_file() {
                    let _ = github_social::download_custom_mod_from_vault(&state, &m.url, &dest).await;
                }
            } else if !m.url.is_empty() {
                standard_files.push(ModrinthDownloadFile {
                    project_id: m.project_id.clone(),
                    title: m.title.clone(),
                    version_id: m.version_id.clone(),
                    version_number: m.version_number.clone(),
                    file_name: m.file_name.clone(),
                    url: m.url.clone(),
                    size: m.size,
                    client_side: m.client_side.clone(),
                    server_side: m.server_side.clone(),
                    loader: if m.loader.is_empty() { record.loader.clone() } else { m.loader.clone() },
                    source: infer_mod_source(&m.source, &m.project_id, &m.url),
                });
            }
        }
        if !standard_files.is_empty() {
            let missing: Vec<ModrinthDownloadFile> = standard_files
                .into_iter()
                .filter(|f| {
                    !mods_dir.join(&f.file_name).is_file()
                        && !mods_dir.join(format!("{}.disabled", f.file_name)).is_file()
                })
                .collect();
            if !missing.is_empty() {
                download_mod_files(&mods_dir, &missing, DownloadProgressTarget::None).await?;
            }
        }
        if let Some(icon) = record.icon.as_deref() {
            if let Some(encoded) = icon.strip_prefix("data:image/png;base64,") {
                if let Ok(bytes) = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, encoded) {
                    if validate_server_icon(&bytes).is_ok() {
                        let _ = std::fs::write(pack_dir.join("icon.png"), bytes);
                    }
                }
            }
        }
        record.path = pack_dir.to_string_lossy().into_owned();
        let metadata = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
        std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
            .map_err(|error| format!("Could not save modpack {} metadata: {}", record.name, error))?;
        restored.push(record);
    }
    restored.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(restored)
}

#[tauri::command]
async fn create_server(
    app: AppHandle,
    state: State<'_, AppState>,
    config: ServerCreateRequest,
    files: Vec<ModrinthDownloadFile>,
    server_icon: Option<Vec<u8>>,
) -> Result<String, String> {
    if config.id.trim().is_empty()
        || config.id.len() > 80
        || !config.id.chars().all(|character| character.is_ascii_alphanumeric() || matches!(character, '_' | '-'))
    {
        return Err("Invalid server ID".to_string());
    }
    if config.name.trim().is_empty() || config.name.trim().len() > 80 {
        return Err("Server name must be between 1 and 80 characters".to_string());
    }
    if config.server_dir.trim().is_empty() {
        return Err("Choose a server folder before creating the server".to_string());
    }
    if let Some(bytes) = server_icon.as_deref() {
        validate_server_icon(bytes)?;
    }
    if !matches!(
        config.server_type.as_str(),
        "vanilla" | "fabric" | "forge" | "neoforge" | "quilt" | "paper" | "spigot" | "purpur" | "custom"
    ) {
        return Err(format!("Unsupported server core: {}", config.server_type));
    }
    if state.servers.lock().unwrap().contains_key(&config.id) {
        return Err("A server with this ID already exists".to_string());
    }
    let server_files: Vec<ModrinthDownloadFile> = files
        .into_iter()
        .filter(|file| !file.server_side.eq_ignore_ascii_case("unsupported"))
        .collect();
    if !server_files.is_empty() {
        if !is_modrinth_loader(&config.server_type) {
            return Err("Mods can only be installed with Fabric, Forge, NeoForge, or Quilt".to_string());
        }
        if server_files.iter().any(|file| file.loader != config.server_type) {
            return Err("The selected mods are not compatible with this server core".to_string());
        }
    }

    let server_dir = PathBuf::from(config.server_dir.trim());
    if server_dir.exists() {
        if !server_dir.is_dir() {
            return Err("The selected server folder is not a directory".to_string());
        }
        if config.server_type != "custom" {
            let mut entries = std::fs::read_dir(&server_dir)
                .map_err(|error| format!("Could not inspect server folder: {}", error))?;
            if entries.next().transpose().map_err(|error| {
                format!("Could not inspect server folder: {}", error)
            })?.is_some() {
                return Err("Choose an empty folder for a new server to avoid overwriting existing files".to_string());
            }
        }
    } else {
        std::fs::create_dir_all(&server_dir)
            .map_err(|error| format!("Could not create server folder: {}", error))?;
    }

    emit_server_create_progress(
        &app,
        &config.id,
        "core",
        20,
        &format!("Downloading & installing {} {} server core…", config.server_type.to_uppercase(), config.version),
    );
    let (server_jar, server_launch_args) = install_server_core(&config, &server_dir).await?;
    let installed_server_jar = server_jar.clone();
    if !server_files.is_empty() {
        emit_server_create_progress(
            &app,
            &config.id,
            "mods",
            55,
            &format!("Downloading {} server-compatible mod{}…", server_files.len(), if server_files.len() == 1 { "" } else { "s" }),
        );
        download_mod_files(
            &server_dir.join("mods"),
            &server_files,
            DownloadProgressTarget::ServerCreate {
                app: &app,
                server_id: &config.id,
                start_pct: 55,
                end_pct: 92,
            },
        )
        .await?;
        let _ = server_extras::purge_client_only_mods_in_dir(&server_dir, None);
    } else {
        emit_server_create_progress(&app, &config.id, "finalizing", 85, "Configuring server properties & EULA…");
    }
    if let Some(bytes) = server_icon.as_deref() {
        write_server_icon(&server_dir, bytes)?;
    }
    let id = config.id.clone();
    let mut native_config = config.into_server_config(server_jar, server_launch_args);
    if server_icon.is_some() {
        native_config.icon = Some("server-icon.png".to_string());
    }
    emit_server_create_progress(&app, &id, "finalizing", 95, "Saving server configuration…");
    server_extras::ensure_eula_accepted(&server_dir)?;
    write_server_properties(&server_dir, &native_config)?;
    {
        let mut servers = state.servers.lock().unwrap();
        if servers.contains_key(&id) {
            return Err("A server with this ID already exists".to_string());
        }
        servers.insert(id.clone(), native_config);
    }
    
    if let Err(e) = persist_servers(&state).await {
        state.servers.lock().unwrap().remove(&id);
        return Err(e.to_string());
    }

    let servers = state.servers.lock().unwrap().clone();
    let _ = app.emit("servers-updated", &servers);
    emit_server_create_progress(&app, &id, "complete", 100, "Server ready!");
    Ok(installed_server_jar)
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MaterializedServerResult {
    pub id: String,
    pub server_dir: String,
    pub server_jar: String,
    pub synced: bool,
    pub message: String,
}

#[tauri::command]
async fn materialize_shared_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    mut config: ServerCreateRequest,
    shared_owner: Option<String>,
) -> Result<MaterializedServerResult, String> {
    let id = config.id.clone();

    // If already registered locally in Rust and the folder/core exist, just pull latest changes and return
    let existing_local = {
        let servers = state.servers.lock().unwrap();
        servers.get(&id).cloned()
    };

    if let Some(existing) = existing_local {
        let existing_dir = PathBuf::from(&existing.server_dir);
        let has_core = !existing.server_launch_args.is_empty()
            || existing_dir.join(&existing.server_jar).is_file();
        if existing_dir.is_dir() && has_core {
            let mut sync_msg = "Shared server is ready locally.".to_string();
            if existing.git_repo_url.as_deref().map(str::trim).unwrap_or("").len() > 0 {
                let creds = GitSync::resolve_credentials(&state, &existing);
                let effective_branch = GitSync::effective_branch(&existing.id, &existing.git_branch);
                let cfg_clone = existing.clone();
                if let Ok(Ok(msg)) = tokio::task::spawn_blocking(move || -> Result<String> {
                    let repo = GitManager::ensure_repo(
                        Path::new(&cfg_clone.server_dir),
                        cfg_clone.git_repo_url.as_deref(),
                        &effective_branch,
                        &cfg_clone.git_ignored_paths,
                    )?;
                    GitManager::pull(&repo, creds.as_ref(), &effective_branch)
                })
                .await
                {
                    sync_msg = msg;
                }
            }
            let _ = server_extras::ensure_eula_accepted(&existing_dir);
            return Ok(MaterializedServerResult {
                id,
                server_dir: existing.server_dir,
                server_jar: existing.server_jar,
                synced: true,
                message: sync_msg,
            });
        }
    }

    // Choose a real local folder on this machine if server_dir is a virtual "Shared/..." path or not absolute
    let raw_dir = PathBuf::from(&config.server_dir);
    let server_dir = if raw_dir.is_absolute()
        && !config.server_dir.replace('\\', "/").starts_with("Shared/")
    {
        raw_dir
    } else {
        let base = dirs::document_dir()
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."))
            .join("ShulkerSync Servers");
        let owner_slug = shared_owner
            .as_deref()
            .unwrap_or("shared")
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
            .collect::<String>();
        let name_slug = config
            .name
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
            .collect::<String>();
        let short_id: String = id.chars().rev().take(6).collect::<String>().chars().rev().collect();
        let folder_name = format!(
            "shared-{}-{}-{}",
            owner_slug.trim_matches('-'),
            name_slug.trim_matches('-').chars().take(24).collect::<String>(),
            short_id
        );
        base.join(folder_name)
    };

    std::fs::create_dir_all(&server_dir)
        .map_err(|e| format!("Could not create shared server folder {}: {}", server_dir.display(), e))?;
    config.server_dir = server_dir.to_string_lossy().into_owned();
    ServerManager::emit_launch_progress(
        &app,
        &id,
        "cloning",
        25,
        "Downloading shared world, mods, cover icon & settings from GitHub…",
    );

    // Clone / pull owner's GitHub repository if configured
    let mut synced = false;
    let mut sync_msg = "Prepared local shared server folder.".to_string();
    let repo_url_opt = config
        .git
        .repo_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(|s| s.to_string());
    if let Some(repo_url) = repo_url_opt {
        let branch = GitSync::effective_branch(&id, &config.git.branch);
        let ignored_paths = config.git.ignored_paths.clone();
        let dir_clone = server_dir.clone();
        let creds = read_github_token(&state).ok().and_then(|t| {
            let trimmed = t.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(GitCredentials {
                    username: "x-access-token".to_string(),
                    token: trimmed,
                })
            }
        });
        match tokio::task::spawn_blocking(move || -> Result<String> {
            let repo = GitManager::ensure_repo(
                &dir_clone,
                Some(repo_url.as_str()),
                &branch,
                &ignored_paths,
            )?;
            GitManager::pull(&repo, creds.as_ref(), &branch)
        })
        .await
        {
            Ok(Ok(msg)) => {
                synced = true;
                sync_msg = msg;
            }
            Ok(Err(err)) => {
                sync_msg = format!("Git pull note: {}", err);
            }
            Err(err) => {
                sync_msg = format!("Git pull task note: {}", err);
            }
        }
    }

    // Download server core JAR if not included in the synced repository (since server.jar is gitignored)
    let mut server_jar = if server_dir.join("server.jar").is_file() {
        "server.jar".to_string()
    } else {
        String::new()
    };
    let mut server_launch_args = Vec::new();
    if server_jar.is_empty() {
        ServerManager::emit_launch_progress(
            &app,
            &id,
            "downloading_core",
            62,
            &format!("Downloading Minecraft {} ({}) server core…", config.version, config.server_type),
        );
        let (installed_jar, launch_args) = install_server_core(&config, &server_dir).await?;
        server_jar = installed_jar;
        server_launch_args = launch_args;
    }

    ServerManager::emit_launch_progress(
        &app,
        &id,
        "applying_manifest",
        88,
        "Applying synced server manifest, EULA & properties…",
    );
    server_extras::ensure_eula_accepted(&server_dir)?;
    let _ = server_extras::purge_client_only_mods_in_dir(&server_dir, None);
    let mut temp_native = config.into_server_config(server_jar.clone(), server_launch_args);
    server_extras::apply_server_manifest_to_config(&server_dir, &mut temp_native);
    if !server_dir.join("server.properties").exists() {
        let _ = write_server_properties(&server_dir, &temp_native);
    }

    {
        let mut servers = state.servers.lock().unwrap();
        servers.insert(id.clone(), temp_native.clone());
    }
    {
        let mut statuses = state.statuses.lock().unwrap();
        statuses.entry(id.clone()).or_insert_with(|| ServerStatus {
            id: id.clone(),
            state: ServerState::Stopped,
            pid: None,
            start_time: None,
            uptime_secs: None,
            players_online: 0,
            max_players: temp_native.max_players,
            motd: temp_native.motd.clone(),
            tps: None,
            memory_usage_mb: None,
            cpu_usage: None,
            sync_status: SyncStatus::Idle,
            last_sync: None,
            sync_error: None,
            last_exit_code: None,
            crash_reason: None,
            crash_details: None,
        });
    }

    persist_servers(&state).await.map_err(|e| e.to_string())?;
    let all_servers = state.servers.lock().unwrap().clone();
    let _ = app.emit("servers-updated", &all_servers);

    Ok(MaterializedServerResult {
        id,
        server_dir: temp_native.server_dir,
        server_jar,
        synced,
        message: sync_msg,
    })
}

#[tauri::command]
async fn apply_modpack_to_server_cmd(
    state: State<'_, AppState>,
    pack_id: String,
    server_id: String,
    clean_existing: Option<bool>,
) -> Result<server_extras::ApplyModpackResult, String> {
    check_server_acl(&state, &server_id, |p| p.can_edit_config_mods, "applying a modpack")?;
    let server_dir = {
        let servers = state.servers.lock().unwrap();
        servers
            .get(&server_id)
            .map(|s| PathBuf::from(&s.server_dir))
            .ok_or_else(|| format!("Server not found: {}", server_id))?
    };
    let clean = clean_existing.unwrap_or(true);
    tokio::task::spawn_blocking(move || server_extras::apply_modpack_to_server(&pack_id, &server_dir, clean))
        .await
        .map_err(|e| format!("Apply modpack task failed: {}", e))?
}

#[tauri::command]
async fn clean_server_client_mods_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<server_extras::ClientModPurgeResult, String> {
    check_server_acl(&state, &server_id, |p| p.can_edit_config_mods, "cleaning client-only mods")?;
    let server_dir = {
        let servers = state.servers.lock().unwrap();
        servers
            .get(&server_id)
            .map(|s| PathBuf::from(&s.server_dir))
            .ok_or_else(|| format!("Server not found: {}", server_id))?
    };
    tokio::task::spawn_blocking(move || server_extras::purge_client_only_mods_in_dir(&server_dir, None))
        .await
        .map_err(|e| format!("Clean client mods task failed: {}", e))
}

#[tauri::command]
async fn detect_launcher_instances_cmd(
    extra_roots: Option<Vec<String>>,
) -> Result<Vec<multimc::DetectedLauncherInstance>, String> {
    let extras: Vec<PathBuf> = extra_roots
        .unwrap_or_default()
        .into_iter()
        .map(PathBuf::from)
        .collect();
    tokio::task::spawn_blocking(move || multimc::detect_launcher_instances(&extras))
        .await
        .map_err(|e| format!("Detect launcher instances failed: {}", e))
}

#[tauri::command]
async fn inspect_launcher_instance_cmd(
    path: String,
) -> Result<multimc::DetectedLauncherInstance, String> {
    let p = PathBuf::from(path);
    tokio::task::spawn_blocking(move || multimc::inspect_instance_path(&p, None))
        .await
        .map_err(|e| format!("Inspect launcher instance failed: {}", e))?
}

#[tauri::command]
async fn link_modpack_launcher_cmd(
    pack_id: String,
    target_path: String,
    launcher_override: Option<String>,
    auto_sync: Option<bool>,
    sync_configs: Option<bool>,
) -> Result<ModpackFolderRecord, String> {
    let p = PathBuf::from(target_path);
    let auto = auto_sync.unwrap_or(true);
    let configs = sync_configs.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        multimc::link_modpack_to_launcher(&pack_id, &p, launcher_override, auto, configs)
    })
    .await
    .map_err(|e| format!("Link launcher task failed: {}", e))?
}

#[tauri::command]
async fn unlink_modpack_launcher_cmd(pack_id: String) -> Result<ModpackFolderRecord, String> {
    tokio::task::spawn_blocking(move || multimc::unlink_modpack_from_launcher(&pack_id))
        .await
        .map_err(|e| format!("Unlink launcher task failed: {}", e))?
}

#[tauri::command]
async fn sync_modpack_to_launcher_cmd(
    pack_id: String,
) -> Result<(ModpackFolderRecord, multimc::LauncherSyncResult), String> {
    tokio::task::spawn_blocking(move || multimc::sync_modpack_to_launcher(&pack_id))
        .await
        .map_err(|e| format!("Sync to launcher task failed: {}", e))?
}

#[tauri::command]
async fn pull_modpack_from_launcher_cmd(
    pack_id: String,
) -> Result<(ModpackFolderRecord, multimc::LauncherSyncResult), String> {
    multimc::pull_modpack_from_launcher(&pack_id).await
}

#[tauri::command]
async fn create_modpack_from_launcher_cmd(
    instance_path: String,
    custom_name: Option<String>,
    auto_sync: Option<bool>,
) -> Result<(ModpackFolderRecord, multimc::LauncherSyncResult), String> {
    let p = PathBuf::from(instance_path);
    multimc::create_modpack_from_launcher(&p, custom_name, auto_sync.unwrap_or(true)).await
}

#[tauri::command]
async fn github_send_friend_request_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
    target_username: String,
) -> Result<github_social::FriendRecord, String> {
    github_social::send_friend_request(&state, repository_full_name, target_username).await
}

#[tauri::command]
async fn github_list_incoming_friend_requests_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
) -> Result<Vec<github_social::IncomingFriendRequest>, String> {
    github_social::list_incoming_friend_requests(&state, repository_full_name).await
}

#[tauri::command]
async fn github_accept_friend_request_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
    request: github_social::IncomingFriendRequest,
) -> Result<Vec<github_social::FriendRecord>, String> {
    github_social::accept_friend_request(&state, repository_full_name, request).await
}

#[tauri::command]
async fn github_decline_friend_request_cmd(
    state: State<'_, AppState>,
    invitation_id: Option<u64>,
) -> Result<(), String> {
    github_social::decline_friend_request(&state, invitation_id).await
}

#[tauri::command]
async fn update_server(
    app: AppHandle,
    state: State<'_, AppState>,
    config: ServerCreateRequest,
    server_icon: Option<Vec<u8>>,
) -> Result<(), String> {
    check_server_acl(&state, &config.id, |p| p.can_edit_config_mods, "editing server settings")?;
    if let Some(bytes) = server_icon.as_deref() {
        validate_server_icon(bytes)?;
    }
    let (previous, updated) = {
        let servers = state.servers.lock().unwrap();
        let current = servers
            .get(&config.id)
            .cloned()
            .ok_or_else(|| "Server not found".to_string())?;
        if current.server_dir != config.server_dir
            || current.r#type != config.server_type
            || current.version != config.version
            || current.loader_version != config.loader_version
        {
            return Err("Changing the server folder or core requires creating a new server".to_string());
        }
        let mut updated = config.into_server_config(
            current.server_jar.clone(),
            current.server_launch_args.clone(),
        );
        if server_icon.is_some() {
            updated.icon = Some("server-icon.png".to_string());
        }
        (current, updated)
    };
    if let Some(bytes) = server_icon.as_deref() {
        write_server_icon(Path::new(&updated.server_dir), bytes)?;
    }
    write_server_properties(Path::new(&updated.server_dir), &updated)?;
    {
        let mut servers = state.servers.lock().unwrap();
        servers.insert(config.id.clone(), updated);
    }
    
    if let Err(e) = persist_servers(&state).await {
        let property_restore =
            write_server_properties(Path::new(&previous.server_dir), &previous).err();
        state.servers.lock().unwrap().insert(previous.id.clone(), previous);
        return Err(match property_restore {
            Some(restore_error) => format!(
                "{}; additionally, could not restore the previous server.properties: {}",
                e, restore_error
            ),
            None => e.to_string(),
        });
    }

    let servers = state.servers.lock().unwrap().clone();
    let _ = app.emit("servers-updated", &servers);
    Ok(())
}

#[tauri::command]
async fn delete_server(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    let status = {
        let statuses = state.statuses.lock().unwrap();
        statuses.get(&server_id).cloned()
    };
    
    if let Some(s) = status {
        if s.state == ServerState::Running {
            ServerManager::stop_server(app.clone(), state.clone(), server_id.clone()).await
                .map_err(|e| e.to_string())?;
        }
    }

    {
        let mut servers = state.servers.lock().unwrap();
        servers.remove(&server_id);
    }
    
    if let Err(e) = persist_servers(&state).await {
        return Err(e.to_string());
    }

    let servers = state.servers.lock().unwrap().clone();
    let _ = app.emit("servers-updated", &servers);
    Ok(())
}

#[tauri::command]
async fn get_servers(state: State<'_, AppState>) -> Result<Vec<ServerConfig>, String> {
    let servers = state.servers.lock().unwrap();
    Ok(servers.values().cloned().collect())
}

#[tauri::command]
async fn get_server_status(state: State<'_, AppState>, server_id: String) -> Result<ServerStatus, String> {
    let statuses = state.statuses.lock().unwrap();
    statuses.get(&server_id).cloned()
        .ok_or_else(|| "Server status not found".to_string())
}

#[tauri::command]
async fn start_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    check_server_acl(&state, &server_id, |p| p.can_start_stop, "starting this server")?;
    ServerManager::start_server(app, state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn stop_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    check_server_acl(&state, &server_id, |p| p.can_start_stop, "stopping this server")?;
    ServerManager::stop_server(app, state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn restart_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    check_server_acl(&state, &server_id, |p| p.can_start_stop, "restarting this server")?;
    ServerManager::restart_server(app, state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_command_cmd(
    state: State<'_, AppState>,
    server_id: String,
    command: String,
) -> Result<(), String> {
    check_server_acl(&state, &server_id, |p| p.can_start_stop, "sending console commands")?;
    ServerManager::send_command(state, server_id, command).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn manual_sync_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    direction: SyncDirection,
) -> Result<String, String> {
    ensure_cloud_allowed(&state)?;
    check_server_acl(&state, &server_id, |p| p.can_sync_world, "syncing world files")?;
    GitSync::manual_sync(app, state, server_id, direction).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_git_status_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<GitFileStatus>, String> {
    ensure_cloud_allowed(&state)?;
    check_server_acl(&state, &server_id, |p| p.can_sync_world || p.can_view_logs, "viewing sync status")?;
    GitSync::get_git_status(state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn create_backup_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    backup: BackupInfo,
) -> Result<BackupInfo, String> {
    BackupManager::create_backup(app, state, server_id, backup).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn restore_backup_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    backup_id: String,
) -> Result<(), String> {
    BackupManager::restore_backup(app, state, server_id, backup_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_backups_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<BackupInfo>, String> {
    BackupManager::list_backups(state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_backup_cmd(
    state: State<'_, AppState>,
    server_id: String,
    backup_id: String,
) -> Result<(), String> {
    BackupManager::delete_backup(state, server_id, backup_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn detect_java_cmd() -> Result<Vec<JavaInstallation>, String> {
    JavaManager::detect_java().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_java_cmd(app: AppHandle, version: String) -> Result<String, String> {
    JavaManager::download_java(app, version).await
}

#[tauri::command]
async fn fetch_version_manifest_cmd() -> Result<VersionManifest, String> {
    VersionManager::fetch_version_manifest().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_server_jar_cmd(
    version: String,
    target_dir: String,
) -> Result<String, String> {
    VersionManager::download_server_jar(version, target_dir).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn select_directory(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Select Server Directory")
        .pick_folder(move |path| {
            let _ = sender.send(path);
        });

    let path = receiver.await.map_err(|error| error.to_string())?;
    path.map(|path| {
        path.into_path()
            .map(|path| path.to_string_lossy().into_owned())
            .map_err(|error| error.to_string())
    })
    .transpose()
}

#[tauri::command]
async fn suggest_server_directory_cmd(name: String) -> Result<String, String> {
    let documents = dirs::document_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Could not locate the Documents folder".to_string())?;
    let base = documents.join("ShulkerSync Servers");
    let mut folder_name = name
        .trim()
        .chars()
        .filter_map(|character| {
            if character.is_alphanumeric() || matches!(character, '-' | '_') {
                Some(character)
            } else if character.is_whitespace() {
                Some('-')
            } else {
                None
            }
        })
        .take(64)
        .collect::<String>();
    folder_name = folder_name
        .trim_matches(|character| matches!(character, '-' | '.' | ' '))
        .to_string();
    if folder_name.is_empty() {
        folder_name = "server".to_string();
    }

    let mut candidate = base.join(&folder_name);
    let mut suffix = 2;
    while candidate.exists() {
        candidate = base.join(format!("{}-{}", folder_name, suffix));
        suffix += 1;
    }
    Ok(candidate.to_string_lossy().to_string())
}

pub(crate) async fn persist_servers(state: &AppState) -> Result<()> {
    let servers = state.servers.lock().unwrap();
    let config_dir = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("shulkersync");
    std::fs::create_dir_all(&config_dir)?;
    let file = config_dir.join("servers.json");
    std::fs::write(file, serde_json::to_string_pretty(&*servers)?)?;
    Ok(())
}

fn load_servers(state: &AppState) -> Result<()> {
    let config_dir = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("shulkersync");
    let file = config_dir.join("servers.json");
    
    if file.exists() {
        let content = std::fs::read_to_string(file)?;
        let servers: HashMap<String, ServerConfig> = serde_json::from_str(&content)?;
        let mut state_servers = state.servers.lock().unwrap();
        *state_servers = servers;
    }
    Ok(())
}

// ==================== Extended Management Commands ====================

#[tauri::command]
async fn open_folder_cmd(path: String) -> Result<(), String> {
    server_extras::open_local_folder(&path)
}

#[tauri::command]
async fn list_server_files_cmd(
    state: State<'_, AppState>,
    server_id: String,
    relative_path: Option<String>,
) -> Result<Vec<server_extras::ServerFileEntry>, String> {
    check_server_acl(
        &state,
        &server_id,
        |p| p.can_edit_config_mods || p.can_view_logs || p.can_sync_world,
        "browsing server files",
    )?;
    server_extras::list_server_files(&state, &server_id, relative_path)
}

#[tauri::command]
async fn accept_server_eula_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<bool, String> {
    check_server_acl(&state, &server_id, |p| p.can_edit_config_mods || p.can_start_stop, "accepting server EULA")?;
    let dir = {
        let servers = state.servers.lock().unwrap();
        let cfg = servers.get(&server_id).ok_or_else(|| "Server not found".to_string())?;
        PathBuf::from(&cfg.server_dir)
    };
    server_extras::ensure_eula_accepted(&dir)?;
    Ok(true)
}

#[tauri::command]
async fn check_server_eula_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<bool, String> {
    let dir = {
        let servers = state.servers.lock().unwrap();
        let cfg = servers.get(&server_id).ok_or_else(|| "Server not found".to_string())?;
        PathBuf::from(&cfg.server_dir)
    };
    Ok(server_extras::is_eula_accepted(&dir))
}

#[tauri::command]
async fn duplicate_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    new_name: Option<String>,
) -> Result<ServerConfig, String> {
    server_extras::duplicate_server(&app, &state, &server_id, new_name).await
}

#[tauri::command]
async fn read_server_properties_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<HashMap<String, String>, String> {
    server_extras::read_server_properties(&state, &server_id)
}

#[tauri::command]
async fn save_server_properties_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    properties: HashMap<String, String>,
) -> Result<ServerConfig, String> {
    check_server_acl(&state, &server_id, |p| p.can_edit_config_mods, "saving server.properties")?;
    server_extras::save_server_properties(&app, &state, &server_id, properties).await
}

#[tauri::command]
async fn get_server_players_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<server_extras::ServerPlayerRecord>, String> {
    server_extras::collect_server_players(&state, &server_id)
}

#[tauri::command]
async fn inspect_player_cmd(
    state: State<'_, AppState>,
    server_id: String,
    username: String,
) -> Result<server_extras::ServerPlayerRecord, String> {
    server_extras::inspect_player(&state, &server_id, &username).await
}

#[tauri::command]
async fn player_action_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    username: String,
    action: String,
    value: Option<String>,
    reason: Option<String>,
) -> Result<String, String> {
    check_server_acl(&state, &server_id, |p| p.can_start_stop || p.can_edit_config_mods, "managing players")?;
    server_extras::execute_player_action(
        &app,
        &state,
        &server_id,
        &username,
        &action,
        value,
        reason,
    )
    .await
}

#[tauri::command]
async fn list_modpack_mods_disk_cmd(
    pack_id: String,
) -> Result<Vec<server_extras::ModpackDiskModEntry>, String> {
    server_extras::list_modpack_mods_disk(&pack_id)
}

#[tauri::command]
async fn toggle_modpack_mod_cmd(
    pack_id: String,
    file_name: String,
    enabled: bool,
) -> Result<Vec<server_extras::ModpackDiskModEntry>, String> {
    let result = server_extras::toggle_modpack_mod(&pack_id, &file_name, enabled)?;
    multimc::auto_sync_linked_launcher_if_enabled(&pack_id);
    Ok(result)
}

#[tauri::command]
async fn remove_modpack_mod_cmd(
    pack_id: String,
    file_name: String,
) -> Result<ModpackFolderRecord, String> {
    let result = server_extras::remove_modpack_mod(&pack_id, &file_name)?;
    multimc::auto_sync_linked_launcher_if_enabled(&pack_id);
    Ok(result)
}

#[tauri::command]
async fn get_modrinth_project_details_cmd(
    project_id: String,
    minecraft_version: String,
    loader: String,
) -> Result<server_extras::ModrinthProjectDetails, String> {
    server_extras::fetch_modrinth_project_details(&project_id, &minecraft_version, &loader).await
}

#[tauri::command]
async fn update_modpack_metadata_cmd(
    pack_id: String,
    name: String,
    description: Option<String>,
    icon: Option<Vec<u8>>,
) -> Result<ModpackFolderRecord, String> {
    server_extras::update_modpack_metadata(&pack_id, name, description, icon)
}

#[tauri::command]
async fn duplicate_modpack_cmd(pack_id: String) -> Result<ModpackFolderRecord, String> {
    server_extras::duplicate_modpack(&pack_id)
}

#[tauri::command]
async fn delete_modpack_cmd(pack_id: String) -> Result<(), String> {
    server_extras::delete_modpack(&pack_id)
}

#[tauri::command]
async fn github_get_oauth_client_id_cmd() -> Result<Option<String>, String> {
    Ok(server_extras::get_saved_oauth_client_id())
}

#[tauri::command]
async fn github_set_oauth_client_id_cmd(client_id: Option<String>) -> Result<Option<String>, String> {
    server_extras::save_oauth_client_id(client_id)?;
    Ok(server_extras::get_saved_oauth_client_id())
}

#[tauri::command]
async fn github_start_device_flow_cmd(
    client_id: Option<String>,
) -> Result<server_extras::GithubDeviceFlowStart, String> {
    server_extras::start_github_device_flow(client_id).await
}

#[tauri::command]
async fn github_poll_device_flow_cmd(
    state: State<'_, AppState>,
    client_id: String,
    device_code: String,
) -> Result<server_extras::GithubDevicePollResult, String> {
    server_extras::poll_github_device_flow(&state, client_id, device_code).await
}

#[tauri::command]
async fn github_create_private_repo_cmd(
    state: State<'_, AppState>,
    name: String,
) -> Result<StorageRepoInitResult, String> {
    server_extras::create_and_init_private_vault_repo(&state, name).await
}

#[tauri::command]
async fn save_modpack_manifest_file_cmd(
    file_path: String,
    content: String,
) -> Result<String, String> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return Err("Export path cannot be empty.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not create export directory: {}", e))?;
        }
    }
    std::fs::write(&path, content.as_bytes())
        .map_err(|e| format!("Could not write modpack manifest: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn github_share_modpack_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
    target_username: String,
    manifest: serde_json::Value,
    message: Option<String>,
) -> Result<github_social::SharedModpackShare, String> {
    github_social::share_modpack_with_friend(
        &state,
        repository_full_name,
        target_username,
        manifest,
        message,
    )
    .await
}

#[tauri::command]
async fn github_list_incoming_shared_modpacks_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
) -> Result<Vec<github_social::SharedModpackShare>, String> {
    github_social::list_incoming_shared_modpacks(&state, repository_full_name).await
}

#[tauri::command]
async fn github_respond_shared_modpack_cmd(
    state: State<'_, AppState>,
    repository_full_name: String,
    share_id: String,
    decision: String,
) -> Result<(), String> {
    github_social::respond_shared_modpack(&state, repository_full_name, share_id, decision).await
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct JavaVerificationResult {
    valid: bool,
    resolved_path: String,
    version: String,
    major: Option<u32>,
    vendor: String,
    architecture: String,
    required_major: Option<u32>,
    compatible: bool,
    message: String,
}

#[tauri::command]
async fn verify_java_runtime_cmd(
    state: State<'_, AppState>,
    server_id: Option<String>,
    java_path: Option<String>,
    mc_version: Option<String>,
) -> Result<JavaVerificationResult, String> {
    let server_cfg = server_id.as_deref().and_then(|sid| {
        state.servers.lock().unwrap().get(sid).cloned()
    });
    let effective_mc = mc_version
        .filter(|s| !s.trim().is_empty())
        .or_else(|| server_cfg.as_ref().map(|c| c.version.clone()));
    let required_major = effective_mc
        .as_deref()
        .map(server_extras::required_java_major_for_mc);

    let (resolved_path, selection_note) = if let Some(explicit) = java_path
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        (explicit.to_string(), format!("Testing explicit binary: {}", explicit))
    } else if let Some(ref cfg) = server_cfg {
        server_extras::resolve_java_for_server(cfg).await
    } else if let Some(ref mc) = effective_mc {
        let installs = JavaManager::detect_java().await.unwrap_or_default();
        server_extras::select_best_java(&installs, mc, None, "", true)
    } else {
        ("java".to_string(), "Testing system PATH java".to_string())
    };

    let clean_path = server_extras::strip_windows_verbatim_prefix(&resolved_path);
    let mut cmd = Command::new(&clean_path);
    cmd.arg("-version");
    server_extras::apply_no_window_std(&mut cmd);

    let output = match cmd.output() {
        Ok(out) if out.status.success() => out,
        Ok(out) => {
            return Ok(JavaVerificationResult {
                valid: false,
                resolved_path: clean_path,
                version: String::new(),
                major: None,
                vendor: "Unknown".to_string(),
                architecture: if cfg!(target_arch = "x86_64") { "x64" } else { "arm64" }.to_string(),
                required_major,
                compatible: false,
                message: format!(
                    "Java exited with error ({}): {}",
                    out.status,
                    String::from_utf8_lossy(&out.stderr).trim()
                ),
            });
        }
        Err(err) => {
            return Ok(JavaVerificationResult {
                valid: false,
                resolved_path: clean_path,
                version: String::new(),
                major: None,
                vendor: "Unknown".to_string(),
                architecture: if cfg!(target_arch = "x86_64") { "x64" } else { "arm64" }.to_string(),
                required_major,
                compatible: false,
                message: format!("Could not execute Java binary: {}", err),
            });
        }
    };

    let details = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let version = JavaManager::parse_java_version(&details).unwrap_or_default();
    let major = server_extras::parse_java_major(&version);
    let vendor = JavaManager::detect_vendor(&details);
    let compatible = match (required_major, major) {
        (Some(req), Some(found)) => found == req || (req == 21 && found >= 21) || (req == 25 && found >= 25),
        (Some(_), None) => false,
        (None, Some(_)) => true,
        (None, None) => false,
    };
    let message = match (required_major, major) {
        (Some(req), Some(found)) if found == req => {
            format!("Exact match! Java {} ({}) is ideal for MC {} ({})", version, vendor, effective_mc.unwrap_or_default(), selection_note)
        }
        (Some(req), Some(found)) if found > req => {
            format!("Java {} ({}) is newer than recommended Java {} for MC {} — consider installing Java {} for best mod compatibility.", version, vendor, req, effective_mc.unwrap_or_default(), req)
        }
        (Some(req), Some(found)) => {
            format!("Mismatch! Found Java {} ({}), but MC {} requires Java {}.", found, vendor, effective_mc.unwrap_or_default(), req)
        }
        _ => format!("Detected Java {} ({})", version, vendor),
    };

    Ok(JavaVerificationResult {
        valid: !version.is_empty(),
        resolved_path: clean_path,
        version,
        major,
        vendor,
        architecture: if cfg!(target_arch = "x86_64") { "x64" } else { "arm64" }.to_string(),
        required_major,
        compatible,
        message,
    })
}

#[tauri::command]
async fn search_curseforge_mods_cmd(
    state: State<'_, AppState>,
    query: String,
    minecraft_version: String,
    loader: String,
    category: Option<String>,
    sort: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<Vec<ModrinthProjectHit>, String> {
    curseforge::search_curseforge_mods(
        &state,
        query,
        minecraft_version,
        loader,
        category,
        sort,
        offset,
        limit,
    )
    .await
}

#[tauri::command]
async fn fetch_curseforge_mod_files_cmd(
    state: State<'_, AppState>,
    project_id: String,
    minecraft_version: String,
    loader: String,
) -> Result<Vec<ModrinthProjectVersion>, String> {
    let cf_id = curseforge::parse_cf_mod_id(&project_id)?;
    curseforge::fetch_curseforge_mod_files(&state, cf_id, minecraft_version, loader).await
}

#[tauri::command]
async fn get_curseforge_mod_details_cmd(
    state: State<'_, AppState>,
    project_id: String,
    minecraft_version: String,
    loader: String,
) -> Result<server_extras::ModrinthProjectDetails, String> {
    let cf_id = curseforge::parse_cf_mod_id(&project_id)?;
    curseforge::get_curseforge_mod_details(&state, cf_id, minecraft_version, loader).await
}

#[tauri::command]
async fn set_curseforge_api_key_cmd(
    state: State<'_, AppState>,
    api_key: Option<String>,
) -> Result<bool, String> {
    curseforge::save_curseforge_api_key(&state, api_key)
}

#[tauri::command]
async fn get_curseforge_api_key_status_cmd(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(curseforge::read_curseforge_api_key(&state).is_some())
}

#[tauri::command]
async fn get_crash_fixes_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<server_extras::CrashFixAction>, String> {
    let recent = state
        .recent_output
        .lock()
        .unwrap()
        .get(&server_id)
        .cloned()
        .unwrap_or_default();
    let (cfg, next_free_port) = {
        let servers = state.servers.lock().unwrap();
        let cfg = servers.get(&server_id).cloned();
        let used: std::collections::HashSet<u16> = servers.values().map(|s| s.port).collect();
        let mut p = cfg.as_ref().map(|c| c.port).unwrap_or(25565).max(1024);
        while used.contains(&p) && p < 65535 {
            p += 1;
        }
        (cfg, p)
    };
    Ok(server_extras::suggest_crash_fixes(
        &recent,
        cfg.as_ref(),
        next_free_port,
    ))
}

#[tauri::command]
async fn apply_crash_fix_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    kind: String,
    value: Option<String>,
) -> Result<String, String> {
    check_server_acl(&state, &server_id, |p| p.can_edit_config_mods, "applying a crash fix")?;
    let cfg = state
        .servers
        .lock()
        .unwrap()
        .get(&server_id)
        .cloned()
        .ok_or_else(|| format!("Server not found: {}", server_id))?;

    match kind.as_str() {
        "accept_eula" => {
            server_extras::ensure_eula_accepted(Path::new(&cfg.server_dir))?;
            Ok("Accepted Minecraft EULA (eula=true).".to_string())
        }
        "install_java" => {
            let ver = value
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| server_extras::required_java_major_for_mc(&cfg.version).to_string());
            let installed = JavaManager::download_java(app.clone(), ver.clone()).await?;
            {
                let mut servers = state.servers.lock().unwrap();
                if let Some(s) = servers.get_mut(&server_id) {
                    s.java_version = ver.clone();
                    s.java_path = Some(installed.clone());
                    s.java_auto_detect = true;
                }
            }
            let _ = persist_servers(&state).await;
            let all = state.servers.lock().unwrap().clone();
            let _ = app.emit("servers-updated", &all);
            Ok(format!("Installed Java {} and bound it to this server.", ver))
        }
        "switch_port" => {
            let next_port: u16 = value
                .as_deref()
                .and_then(|s| s.parse().ok())
                .ok_or_else(|| "Invalid target port".to_string())?;
            let updated_cfg = {
                let mut servers = state.servers.lock().unwrap();
                let s = servers
                    .get_mut(&server_id)
                    .ok_or_else(|| "Server not found".to_string())?;
                s.port = next_port;
                s.clone()
            };
            write_server_properties(Path::new(&updated_cfg.server_dir), &updated_cfg)?;
            let _ = persist_servers(&state).await;
            let all = state.servers.lock().unwrap().clone();
            let _ = app.emit("servers-updated", &all);
            Ok(format!("Switched server port to {}.", next_port))
        }
        "increase_ram" => {
            let next_max = value.unwrap_or_else(|| "4G".to_string());
            {
                let mut servers = state.servers.lock().unwrap();
                if let Some(s) = servers.get_mut(&server_id) {
                    s.memory_max = next_max.clone();
                }
            }
            let _ = persist_servers(&state).await;
            let all = state.servers.lock().unwrap().clone();
            let _ = app.emit("servers-updated", &all);
            Ok(format!("Increased maximum RAM (-Xmx) to {}.", next_max))
        }
        "disable_mod" => {
            let file_name = value.ok_or_else(|| "Missing mod filename".to_string())?;
            let clean = Path::new(&file_name)
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or_else(|| "Invalid mod filename".to_string())?;
            let src = Path::new(&cfg.server_dir).join("mods").join(clean);
            if !src.is_file() {
                return Err(format!("Mod file '{}' not found in server mods folder.", clean));
            }
            let dst = Path::new(&cfg.server_dir)
                .join("mods")
                .join(format!("{}.disabled", clean));
            std::fs::rename(&src, &dst)
                .map_err(|e| format!("Could not disable {}: {}", clean, e))?;
            Ok(format!("Disabled '{}' (renamed to .disabled).", clean))
        }
        _ => Err(format!("Unsupported crash fix action: {}", kind)),
    }
}

#[tauri::command]
async fn get_server_autopilot_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<ServerAutopilotConfig, String> {
    Ok(state
        .autopilot_configs
        .lock()
        .unwrap()
        .get(&server_id)
        .cloned()
        .unwrap_or_default())
}

#[tauri::command]
async fn save_server_autopilot_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    config: ServerAutopilotConfig,
) -> Result<ServerAutopilotConfig, String> {
    check_server_acl(&state, &server_id, |p| p.can_edit_config_mods, "configuring Autopilot")?;
    let snapshot = {
        let mut map = state.autopilot_configs.lock().unwrap();
        map.insert(server_id.clone(), config.clone());
        map.clone()
    };
    save_autopilot_map(&snapshot)?;
    let is_running = state.processes.lock().await.contains_key(&server_id);
    if is_running {
        ServerManager::start_autopilot_scheduler(app, state.inner().clone(), server_id);
    }
    Ok(config)
}

#[tauri::command]
async fn fetch_modrinth_project_icons_cmd(
    state: State<'_, AppState>,
    project_ids: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    let mut mr_ids: Vec<String> = Vec::new();
    let mut cf_ids: Vec<u64> = Vec::new();
    let mut seen_mr = std::collections::HashSet::new();
    let mut seen_cf = std::collections::HashSet::new();

    for raw in project_ids {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.len() > 64 {
            continue;
        }
        if let Some(cf_str) = trimmed.strip_prefix("cf:") {
            if let Ok(cf_num) = cf_str.parse::<u64>() {
                if seen_cf.insert(cf_num) {
                    cf_ids.push(cf_num);
                }
            }
            continue;
        }
        if !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        {
            continue;
        }
        if seen_mr.insert(trimmed.to_string()) {
            mr_ids.push(trimmed.to_string());
        }
    }

    let mut icons: HashMap<String, String> = HashMap::new();
    if !mr_ids.is_empty() {
        let client = modrinth_client()?;
        for chunk in mr_ids.chunks(100) {
            let ids_json = serde_json::to_string(chunk).map_err(|e| e.to_string())?;
            let response = match client
                .get("https://api.modrinth.com/v2/projects")
                .query(&[("ids", ids_json)])
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => resp,
                _ => continue,
            };
            if let Ok(items) = response.json::<Vec<serde_json::Value>>().await {
                for item in items {
                    if let (Some(id), Some(icon_url)) = (
                        item.get("id").and_then(|v| v.as_str()),
                        item.get("icon_url").and_then(|v| v.as_str()),
                    ) {
                        if !icon_url.is_empty() {
                            icons.insert(id.to_string(), icon_url.to_string());
                        }
                    }
                }
            }
        }
    }

    if !cf_ids.is_empty() {
        let cf_icons = curseforge::fetch_curseforge_icons(&state, &cf_ids).await;
        icons.extend(cf_icons);
    }

    Ok(icons)
}

#[tauri::command]
async fn test_duckdns_cmd(
    domain: String,
    current_ip: Option<String>,
    token: Option<String>,
    port: u16,
    auto_upnp: bool,
) -> Result<tunnel::DuckDnsUpdateResult, String> {
    let mut res =
        tunnel::verify_or_update_duckdns(&domain, current_ip.as_deref(), token.as_deref()).await?;
    if auto_upnp {
        match tokio::task::spawn_blocking(move || tunnel::try_upnp_port_forward(port)).await {
            Ok(Ok(msg)) => res.upnp_message = Some(msg),
            Ok(Err(err)) => res.upnp_message = Some(format!("UPnP: {}", err)),
            Err(_) => {}
        }
    }
    Ok(res)
}

#[tauri::command]
async fn start_server_tunnel_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    mode: String,
    domain: Option<String>,
    current_ip: Option<String>,
    token: Option<String>,
    port: u16,
    auto_upnp: Option<bool>,
) -> Result<tunnel::ServerTunnelStatus, String> {
    match mode.trim().to_lowercase().as_str() {
        "playit" => state.tunnel_manager.start_playit(app, server_id).await,
        "duckdns" => {
            state
                .tunnel_manager
                .start_duckdns(
                    app,
                    server_id,
                    domain.unwrap_or_default(),
                    current_ip,
                    token,
                    port,
                    auto_upnp.unwrap_or(true),
                )
                .await
        }
        _ => {
            state.tunnel_manager.stop_tunnel(Some(&app), &server_id).await;
            Ok(tunnel::ServerTunnelStatus {
                server_id,
                mode: "local".to_string(),
                running: false,
                public_address: None,
                claim_url: None,
                upnp_mapped: false,
                last_message: Some("Local mode active.".to_string()),
                last_error: None,
            })
        }
    }
}

#[tauri::command]
async fn stop_server_tunnel_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    state.tunnel_manager.stop_tunnel(Some(&app), &server_id).await;
    Ok(())
}

#[tauri::command]
async fn get_server_tunnel_statuses_cmd(
    state: State<'_, AppState>,
) -> Result<HashMap<String, tunnel::ServerTunnelStatus>, String> {
    Ok(state.tunnel_manager.list_statuses())
}

const GITHUB_RELEASES_REPO: &str = "mtpssss/ShulkerSync";

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AppUpdateInfo {
    update_available: bool,
    current_version: String,
    latest_version: String,
    release_name: String,
    release_notes: String,
    release_url: String,
    msi_download_url: Option<String>,
    msi_file_name: Option<String>,
    msi_size: u64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AppUpdateProgress {
    percent: u8,
    downloaded_bytes: u64,
    total_bytes: u64,
    message: String,
}

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next().unwrap_or(trimmed);
    let mut parts = core.split('.').map(|s| s.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

#[tauri::command]
async fn check_app_update_cmd() -> Result<AppUpdateInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let client = modrinth_client()?;
    let url = format!(
        "https://api.github.com/repos/{}/releases/latest",
        GITHUB_RELEASES_REPO
    );
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not check GitHub for updates: {}", e))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(AppUpdateInfo {
            update_available: false,
            current_version: current_version.clone(),
            latest_version: current_version,
            release_name: "No releases published yet".to_string(),
            release_notes: String::new(),
            release_url: format!("https://github.com/{}/releases", GITHUB_RELEASES_REPO),
            msi_download_url: None,
            msi_file_name: None,
            msi_size: 0,
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub Releases API returned HTTP {}", resp.status().as_u16()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Could not parse GitHub release metadata: {}", e))?;

    let tag_name = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(&current_version)
        .to_string();
    let latest_clean = tag_name.trim().trim_start_matches(['v', 'V']).to_string();
    let release_name = json
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&tag_name)
        .to_string();
    let release_notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://github.com/{}/releases/latest", GITHUB_RELEASES_REPO));

    let msi_asset = json
        .get("assets")
        .and_then(|v| v.as_array())
        .and_then(|assets| {
            assets.iter().find(|a| {
                a.get("name")
                    .and_then(|n| n.as_str())
                    .is_some_and(|n| n.to_lowercase().ends_with(".msi"))
            })
        });

    let msi_download_url = msi_asset
        .and_then(|a| a.get("browser_download_url"))
        .and_then(|u| u.as_str())
        .map(|s| s.to_string());
    let msi_file_name = msi_asset
        .and_then(|a| a.get("name"))
        .and_then(|n| n.as_str())
        .map(|s| s.to_string());
    let msi_size = msi_asset
        .and_then(|a| a.get("size"))
        .and_then(|s| s.as_u64())
        .unwrap_or(0);

    let update_available = parse_semver_tuple(&latest_clean) > parse_semver_tuple(&current_version)
        && msi_download_url.is_some();

    Ok(AppUpdateInfo {
        update_available,
        current_version,
        latest_version: latest_clean,
        release_name,
        release_notes,
        release_url,
        msi_download_url,
        msi_file_name,
        msi_size,
    })
}

#[tauri::command]
async fn install_app_update_cmd(
    app: AppHandle,
    download_url: String,
    file_name: String,
) -> Result<(), String> {
    let parsed = reqwest::Url::parse(download_url.trim())
        .map_err(|e| format!("Invalid update URL: {}", e))?;
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    let allowed = host == "github.com"
        || host.ends_with(".githubusercontent.com");
    if parsed.scheme() != "https" || !allowed {
        return Err("Refusing update download from untrusted host.".to_string());
    }

    let safe_name: String = file_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    let final_name = if safe_name.to_lowercase().ends_with(".msi") {
        safe_name
    } else {
        "ShulkerSync-update.msi".to_string()
    };

    let updates_dir = std::env::temp_dir().join("ShulkerSync-Updates");
    std::fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Could not create temp update folder: {}", e))?;
    let msi_path = updates_dir.join(&final_name);

    let _ = app.emit(
        "app-update-progress",
        AppUpdateProgress {
            percent: 2,
            downloaded_bytes: 0,
            total_bytes: 0,
            message: format!("Connecting to GitHub for {}…", final_name),
        },
    );

    let client = modrinth_client()?;
    let mut response = client
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("Could not download update MSI: {}", e))?
        .error_for_status()
        .map_err(|e| format!("Update MSI download failed: {}", e))?;

    let total_bytes = response.content_length().unwrap_or(0);
    let mut downloaded_bytes: u64 = 0;
    let mut last_pct: u8 = 0;
    let mut file = tokio::fs::File::create(&msi_path)
        .await
        .map_err(|e| format!("Could not create installer file: {}", e))?;

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Error reading update installer stream: {}", e))?
    {
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Error saving update installer: {}", e))?;
        downloaded_bytes += chunk.len() as u64;
        let pct = if total_bytes > 0 {
            ((downloaded_bytes * 100) / total_bytes).min(99) as u8
        } else {
            50
        };
        if pct != last_pct {
            last_pct = pct;
            let _ = app.emit(
                "app-update-progress",
                AppUpdateProgress {
                    percent: pct,
                    downloaded_bytes,
                    total_bytes,
                    message: format!("Downloading {} ({}%)…", final_name, pct),
                },
            );
        }
    }
    file.flush()
        .await
        .map_err(|e| format!("Could not finalize installer file: {}", e))?;
    drop(file);

    let _ = app.emit(
        "app-update-progress",
        AppUpdateProgress {
            percent: 100,
            downloaded_bytes,
            total_bytes: total_bytes.max(downloaded_bytes),
            message: "Launching MSI installer…".to_string(),
        },
    );

    #[cfg(target_os = "windows")]
    {
        Command::new("msiexec")
            .arg("/i")
            .arg(&msi_path)
            .spawn()
            .map_err(|e| format!("Could not launch Windows MSI installer: {}", e))?;
    }

    // Close ShulkerSync cleanly so MSI can replace files without locks
    let app_clone = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(600)).await;
        app_clone.exit(0);
    });

    Ok(())
}

// ==================== Main ====================

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_os::init())
        .manage(AppState::default())
        .setup(|app| {
            let state = app.state::<AppState>().inner().clone();
            server_extras::load_persisted_github_token(&state);
            if let Err(error) = load_servers(&state) {
                eprintln!("Failed to load servers: {}", error);
            }
            let servers = state.servers.lock().unwrap().clone();
            let _ = app.handle().emit("servers-updated", &servers);

            let window = app.get_webview_window("main").ok_or_else(|| {
                std::io::Error::new(std::io::ErrorKind::NotFound, "main window not found")
            })?;
            let app_handle = app.handle().clone();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = app_handle.state::<AppState>();
                    let running_servers = {
                        let statuses = state.statuses.lock().unwrap();
                        statuses
                            .iter()
                            .filter(|(_, status)| status.state == ServerState::Running)
                            .map(|(id, _)| id.clone())
                            .collect::<Vec<_>>()
                    };
                    if running_servers.is_empty() {
                        return;
                    }

                    api.prevent_close();
                    let app_handle = app_handle.clone();
                    tauri::async_runtime::spawn(async move {
                        for server_id in running_servers {
                            let state = app_handle.state::<AppState>();
                            if let Err(error) =
                                ServerManager::stop_server(app_handle.clone(), state, server_id)
                                    .await
                            {
                                eprintln!("Failed to stop server during exit: {}", error);
                            }
                        }
                        
                        if let Some(window) = app_handle.get_webview_window("main") {
                            if let Err(error) = window.close() {
                                eprintln!("Failed to close main window: {}", error);
                            }
                        }
                    });
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fetch_minecraft_versions_cmd,
            fetch_core_versions_cmd,
            search_modrinth_mods_cmd,
            fetch_modrinth_project_versions_cmd,
            search_curseforge_mods_cmd,
            fetch_curseforge_mod_files_cmd,
            get_curseforge_mod_details_cmd,
            set_curseforge_api_key_cmd,
            get_curseforge_api_key_status_cmd,
            verify_java_runtime_cmd,
            get_crash_fixes_cmd,
            apply_crash_fix_cmd,
            get_server_autopilot_cmd,
            save_server_autopilot_cmd,
            prepare_server_directory_cmd,
            create_modpack_folder_cmd,
            update_modpack_folder_cmd,
            list_modpack_folders_cmd,
            restore_modpack_folders_cmd,
            upload_custom_modpack_mods_cmd,
            scan_modpack_mods_cmd,
            sync_modpack_custom_mods_cmd,
            set_auth_mode_cmd,
            set_server_acl_cmd,
            github_connect_cmd,
            github_get_user_cmd,
            github_disconnect_cmd,
            github_list_repositories_cmd,
            github_sync_app_data_cmd,
            github_validate_and_init_storage_repo_cmd,
            github_load_profile_cmd,
            github_save_profile_cmd,
            github_lookup_user_cmd,
            github_load_friends_cmd,
            github_save_friends_cmd,
            github_send_friend_request_cmd,
            github_list_incoming_friend_requests_cmd,
            github_accept_friend_request_cmd,
            github_decline_friend_request_cmd,
            github_update_server_friend_acl_cmd,
            github_discover_shared_servers_cmd,
            materialize_shared_server_cmd,
            apply_modpack_to_server_cmd,
            clean_server_client_mods_cmd,
            detect_launcher_instances_cmd,
            inspect_launcher_instance_cmd,
            link_modpack_launcher_cmd,
            unlink_modpack_launcher_cmd,
            sync_modpack_to_launcher_cmd,
            pull_modpack_from_launcher_cmd,
            create_modpack_from_launcher_cmd,
            get_system_memory_cmd,
            discord_rpc_status_cmd,
            discord_rpc_set_enabled_cmd,
            discord_rpc_set_client_id_cmd,
            discord_rpc_set_presence_cmd,
            discord_rpc_reconnect_cmd,
            open_external_url_cmd,
            open_folder_cmd,
            list_server_files_cmd,
            accept_server_eula_cmd,
            check_server_eula_cmd,
            duplicate_server_cmd,
            read_server_properties_cmd,
            save_server_properties_cmd,
            get_server_players_cmd,
            inspect_player_cmd,
            player_action_cmd,
            list_modpack_mods_disk_cmd,
            toggle_modpack_mod_cmd,
            remove_modpack_mod_cmd,
            get_modrinth_project_details_cmd,
            update_modpack_metadata_cmd,
            duplicate_modpack_cmd,
            delete_modpack_cmd,
            github_get_oauth_client_id_cmd,
            github_set_oauth_client_id_cmd,
            github_start_device_flow_cmd,
            github_poll_device_flow_cmd,
            github_create_private_repo_cmd,
            save_modpack_manifest_file_cmd,
            github_share_modpack_cmd,
            github_list_incoming_shared_modpacks_cmd,
            github_respond_shared_modpack_cmd,
            fetch_modrinth_project_icons_cmd,
            test_duckdns_cmd,
            start_server_tunnel_cmd,
            stop_server_tunnel_cmd,
            get_server_tunnel_statuses_cmd,
            check_app_update_cmd,
            install_app_update_cmd,
            create_server,
            update_server,
            delete_server,
            get_servers,
            get_server_status,
            start_server_cmd,
            stop_server_cmd,
            restart_server_cmd,
            send_command_cmd,
            manual_sync_cmd,
            get_git_status_cmd,
            create_backup_cmd,
            restore_backup_cmd,
            list_backups_cmd,
            delete_backup_cmd,
            detect_java_cmd,
            download_java_cmd,
            fetch_version_manifest_cmd,
            download_server_jar_cmd,
            select_directory,
            suggest_server_directory_cmd,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app_handle.state::<AppState>();
                state.discord_rpc.shutdown();
                let dirs: Vec<String> = state
                    .servers
                    .lock()
                    .map(|s| s.values().map(|c| c.server_dir.clone()).collect())
                    .unwrap_or_default();
                tauri::async_runtime::block_on(async {
                    state.tunnel_manager.stop_all().await;
                    let mut processes = state.processes.lock().await;
                    for (_id, mut child) in processes.drain() {
                        let _ = child.start_kill();
                    }
                });
                for dir in dirs {
                    server_extras::remove_server_pid_file(Path::new(&dir));
                }
            }
        });
}

fn main() {
    run();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn search_hit(server_side: &str, version: &str, loader: &str) -> ModrinthSearchHit {
        ModrinthSearchHit {
            project_id: "project123".to_string(),
            project_type: "mod".to_string(),
            title: "Test mod".to_string(),
            description: String::new(),
            author: "Test author".to_string(),
            icon_url: None,
            downloads: 0,
            client_side: Some("optional".to_string()),
            server_side: Some(server_side.to_string()),
            versions: vec![version.to_string()],
            categories: vec![loader.to_string()],
        }
    }

    fn download_file(file_name: &str, url: &str) -> ModrinthDownloadFile {
        ModrinthDownloadFile {
            project_id: "project123".to_string(),
            title: "Test mod".to_string(),
            version_id: "version123".to_string(),
            version_number: "1.0.0".to_string(),
            file_name: file_name.to_string(),
            url: url.to_string(),
            size: 1,
            client_side: "optional".to_string(),
            server_side: "required".to_string(),
            loader: "fabric".to_string(),
            source: "modrinth".to_string(),
        }
    }

    #[test]
    fn mod_search_rejects_client_only_and_incompatible_projects() {
        assert!(!is_server_compatible_hit(
            &search_hit("unsupported", "1.21.1", "fabric"),
            "1.21.1",
            "fabric"
        ));
        assert!(!is_server_compatible_hit(
            &search_hit("required", "1.20.1", "fabric"),
            "1.21.1",
            "fabric"
        ));
        assert!(!is_server_compatible_hit(
            &search_hit("required", "1.21.1", "forge"),
            "1.21.1",
            "fabric"
        ));
        assert!(is_server_compatible_hit(
            &search_hit("optional", "1.21.1", "fabric"),
            "1.21.1",
            "fabric"
        ));
    }

    #[test]
    fn mod_download_validation_rejects_paths_and_non_modrinth_hosts() {
        assert!(validate_mod_file(&download_file(
            "..\\outside.jar",
            "https://cdn.modrinth.com/data/project123/versions/version123/outside.jar"
        ))
        .is_err());
        assert!(validate_mod_file(&download_file(
            "mod.jar",
            "https://example.com/data/project123/versions/version123/mod.jar"
        ))
        .is_err());
        assert!(validate_mod_file(&download_file(
            "mod.jar",
            "https://cdn.modrinth.com/data/project123/versions/version123/mod.jar"
        ))
        .is_ok());
        assert!(validate_mod_file(&download_file(
            "jei.jar",
            "https://edge.forgecdn.net/files/9882/487/jei-1.20.1-forge-15.75.0.244.jar"
        ))
        .is_ok());
        assert!(validate_mod_file(&download_file(
            "jei.jar",
            "https://mediafilez.forgecdn.net/files/9882/487/jei-1.20.1-forge-15.75.0.244.jar"
        ))
        .is_ok());
    }

    #[test]
    fn modpack_names_are_safe_and_nonempty() {
        assert_eq!(sanitize_modpack_name("My pack / server").unwrap(), "My-pack-server");
        assert!(sanitize_modpack_name("///").is_err());
        assert_eq!(sanitize_modpack_name("CON").unwrap(), "pack-CON");
    }

    #[test]
    fn server_create_request_maps_frontend_fields_to_runtime_config() {
        let request: ServerCreateRequest = serde_json::from_value(serde_json::json!({
            "id": "srv_123",
            "name": "Test server",
            "type": "fabric",
            "version": "1.21.1",
            "loaderVersion": "0.20.1",
            "serverDir": "C:\\\\Servers\\\\test",
            "java": {
                "path": "java.exe",
                "version": "21",
                "autoDetect": true,
                "allowDownload": true
            },
            "memory": { "min": "2G", "max": "6G" },
            "network": {
                "port": 25570,
                "enableQuery": true,
                "enableRcon": false,
                "maxPlayers": 12,
                "motd": "Test world",
                "onlineMode": true,
                "forceGamemode": false,
                "allowFlight": false,
                "viewDistance": 8,
                "simulationDistance": 6
            },
            "git": { "enabled": false },
            "backups": { "enabled": true }
        }))
        .unwrap();
        let mut runtime = request.into_server_config(
            "fabric-server-launch.jar".to_string(),
            Vec::new(),
        );

        assert_eq!(runtime.r#type, "fabric");
        assert_eq!(runtime.loader_version.as_deref(), Some("0.20.1"));
        assert_eq!(runtime.java_path.as_deref(), Some("java.exe"));
        assert_eq!(runtime.memory_max, "6G");
        assert_eq!(runtime.port, 25570);
        assert_eq!(runtime.max_players, 12);
        assert_eq!(runtime.server_jar, "fabric-server-launch.jar");

        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("shulkersync-test-{}", unique));
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(
            directory.join("server.properties"),
            "server-port=25565\nlevel-name=old\n# keep this comment\n",
        )
        .unwrap();
        runtime.properties.insert("level-name".to_string(), "world".to_string());
        write_server_properties(&directory, &runtime).unwrap();
        let properties = std::fs::read_to_string(directory.join("server.properties")).unwrap();
        assert!(properties.contains("server-port=25570"));
        assert!(properties.contains("level-name=world"));
        assert!(properties.contains("# keep this comment"));
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn core_versions_and_server_properties_are_validated_and_escaped() {
        assert!(validate_core_version("0.20.1-beta.3").is_ok());
        assert!(validate_core_version("../1.0").is_err());
        assert_eq!(escape_property_value("a=b\\c"), "a\\=b\\\\c");
    }

    #[test]
    fn server_icon_requires_a_64_by_64_png_header() {
        let mut png_header = vec![0; 24];
        png_header[..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
        png_header[16..20].copy_from_slice(&64u32.to_be_bytes());
        png_header[20..24].copy_from_slice(&64u32.to_be_bytes());
        assert!(validate_server_icon(&png_header).is_ok());

        png_header[20..24].copy_from_slice(&32u32.to_be_bytes());
        assert!(validate_server_icon(&png_header).is_err());
        assert!(validate_server_icon(b"not a png").is_err());
    }

    #[test]
    fn minecraft_manifest_accepts_camel_case_release_time() {
        let manifest: VersionManifest = serde_json::from_value(serde_json::json!({
            "latest": { "release": "1.21.1", "snapshot": "1.21.2-pre1" },
            "versions": [{
                "id": "1.21.1",
                "type": "release",
                "url": "https://example.invalid/version.json",
                "time": "2024-09-03T08:00:00+00:00",
                "releaseTime": "2024-09-03T08:00:00+00:00"
            }]
        }))
        .unwrap();

        assert_eq!(manifest.versions[0].release_time, "2024-09-03T08:00:00+00:00");
    }

    #[test]
    fn modrinth_version_decodes_snake_case_api_and_serializes_camel_case() {
        let version: ModrinthProjectVersion = serde_json::from_value(serde_json::json!({
            "id": "ver123",
            "version_number": "0.105.0+1.21.1",
            "version_type": "release",
            "game_versions": ["1.21.1"],
            "loaders": ["fabric"],
            "files": [{
                "url": "https://cdn.modrinth.com/data/P7dR8mSH/versions/ver123/fabric-api.jar",
                "filename": "fabric-api.jar",
                "size": 123456,
                "primary": true
            }]
        }))
        .unwrap();

        assert_eq!(version.version_number, "0.105.0+1.21.1");
        assert_eq!(version.files[0].file_name, "fabric-api.jar");

        let serialized = serde_json::to_value(&version).unwrap();
        assert_eq!(serialized["versionNumber"], "0.105.0+1.21.1");
        assert_eq!(serialized["files"][0]["fileName"], "fabric-api.jar");
    }
}