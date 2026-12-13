#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result};
use base64::Engine as _;
use chrono::{DateTime, Local};
use dirs;
use git2::{Repository, Signature, PushOptions, RemoteCallbacks, Cred, FetchOptions, MergeOptions, build::CheckoutBuilder, RepositoryInitOptions};
use notify::{Watcher, RecursiveMode, EventKind, event::CreateKind, event::RemoveKind, event::ModifyKind, event::MetadataKind};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_shell::ShellExt;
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
    pub version_number: String,
    pub version_type: String,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub files: Vec<ModrinthFile>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthFile {
    pub url: String,
    pub file_name: String,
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
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModpackFolderRecord {
    pub id: String,
    pub name: String,
    pub minecraft_version: String,
    pub loader: String,
    pub loader_version: String,
    pub path: String,
    #[serde(default)]
    pub icon: Option<String>,
    pub mods: Vec<ModpackModRecord>,
    pub created_at: DateTime<Local>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModpackModRecord {
    pub project_id: String,
    pub title: String,
    pub version_id: String,
    pub version_number: String,
    pub file_name: String,
    #[serde(default)]
    pub url: String,
    pub size: u64,
    #[serde(default)]
    pub client_side: String,
    #[serde(default)]
    pub server_side: String,
    #[serde(default)]
    pub loader: String,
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
        }
    }
}

// ==================== Git Operations ====================

pub struct GitManager;

impl GitManager {
    pub fn init_repo(path: &Path, remote_url: Option<&str>) -> Result<Repository> {
        let mut opts = RepositoryInitOptions::new();
        opts.bare(false);
        let repo = Repository::init_opts(path, &opts)
            .with_context(|| format!("Failed to init git repo at {:?}", path))?;

        if let Some(url) = remote_url {
            repo.remote("origin", url)
                .with_context(|| format!("Failed to add remote origin: {}", url))?;
        }

        if repo.head().is_err() {
            Self::create_initial_commit(&repo, path)?;
        }

        Ok(repo)
    }

    fn create_initial_commit(repo: &Repository, path: &Path) -> Result<()> {
        let mut index = repo.index()?;
        let signature = Signature::now("Minecraft Server Launcher", "launcher@local")?;
        
        let gitignore_path = path.join(".gitignore");
        if !gitignore_path.exists() {
            std::fs::write(&gitignore_path, GITIGNORE_TEMPLATE)?;
        }
        index.add_path(Path::new(".gitignore"))?;

        let props_path = path.join("server.properties");
        if props_path.exists() {
            index.add_path(Path::new("server.properties"))?;
        }

        index.write()?;
        let tree_id = index.write_tree()?;
        let tree = repo.find_tree(tree_id)?;

        repo.commit(
            Some("HEAD"),
            &signature,
            &signature,
            "Initial commit: Minecraft server setup",
            &tree,
            &[],
        )?;

        Ok(())
    }

    pub fn pull(repo: &Repository, credentials: Option<&GitCredentials>, branch: &str) -> Result<()> {
        let mut remote = repo.find_remote("origin")?;
        
        let mut callbacks = RemoteCallbacks::new();
        if let Some(creds) = credentials {
            callbacks.credentials(move |_url, _username, _allowed| {
                Cred::userpass_plaintext(&creds.username, &creds.token)
            });
        }

        let mut fetch_opts = FetchOptions::new();
        fetch_opts.remote_callbacks(callbacks);
        fetch_opts.download_tags(git2::AutotagOption::All);

        remote.fetch(&[branch], Some(&mut fetch_opts), None)?;

        let fetch_head = repo.find_reference("FETCH_HEAD")?;
        let fetch_commit = repo.reference_to_annotated_commit(&fetch_head)?;

        let mut merge_opts = MergeOptions::new();
        let mut checkout_opts = CheckoutBuilder::new();
        checkout_opts.force();
        repo.merge(
            &[&fetch_commit],
            Some(&mut merge_opts),
            Some(&mut checkout_opts),
        )?;

        Ok(())
    }

    pub fn push(repo: &Repository, credentials: Option<&GitCredentials>, branch: &str, message: &str) -> Result<()> {
        let mut remote = repo.find_remote("origin")?;

        let mut index = repo.index()?;
        index.add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None)?;
        index.write()?;

        let tree_id = index.write_tree()?;
        let tree = repo.find_tree(tree_id)?;
        let parent_commit = repo.head()?.peel_to_commit()?;
        let signature = Signature::now("Minecraft Server Launcher", "launcher@local")?;

        let commit_id = repo.commit(
            Some("HEAD"),
            &signature,
            &signature,
            message,
            &tree,
            &[&parent_commit],
        )?;

        let mut callbacks = RemoteCallbacks::new();
        if let Some(creds) = credentials {
            callbacks.credentials(move |_url, _username, _allowed| {
                Cred::userpass_plaintext(&creds.username, &creds.token)
            });
        }

        let mut push_opts = PushOptions::new();
        push_opts.remote_callbacks(callbacks);

        remote.push(&[&format!("refs/heads/{}:refs/heads/{}", branch, branch)], Some(&mut push_opts))?;

        Ok(())
    }

    pub fn has_changes(repo: &Repository) -> Result<bool> {
        let mut status_opts = git2::StatusOptions::new();
        status_opts.include_untracked(true);
        status_opts.recurse_untracked_dirs(true);
        
        let statuses = repo.statuses(Some(&mut status_opts))?;
        Ok(!statuses.is_empty())
    }

    pub fn get_status(repo: &Repository) -> Result<Vec<GitFileStatus>> {
        let mut status_opts = git2::StatusOptions::new();
        status_opts.include_untracked(true);
        status_opts.recurse_untracked_dirs(true);
        
        let statuses = repo.statuses(Some(&mut status_opts))?;
        let mut result = Vec::new();

        for entry in statuses.iter() {
            let path = entry.path().unwrap_or("").to_string();
            let status = entry.status();
            let staged = status.intersects(git2::Status::INDEX_NEW | git2::Status::INDEX_MODIFIED | git2::Status::INDEX_DELETED | git2::Status::INDEX_RENAMED | git2::Status::INDEX_TYPECHANGE);
            result.push(GitFileStatus {
                path,
                status: format!("{:?}", status),
                staged,
            });
        }

        Ok(result)
    }
}

const GITIGNORE_TEMPLATE: &str = r#"# Minecraft Server
logs/*
*.log
crash-reports/*
dumps/*

# World backups (keep latest)
backups/*

# Runtime
*.pid
*.lock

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

        if config.git_auto_sync && config.git_repo_url.is_some() {
            Self::update_status(&state, &server_id, ServerState::Syncing, None).await;
            if let Err(e) = GitSync::sync_before_start(&app, &state, &config).await {
                Self::emit_log(&app, &server_id, LogLevel::Error, &format!("Pre-start sync failed: {}", e));
            }
        }

        let server_dir = PathBuf::from(&config.server_dir);
        if !server_dir.exists() {
            std::fs::create_dir_all(&server_dir)?;
        }
        if config.server_launch_args.is_empty()
            && !server_dir.join(&config.server_jar).is_file()
        {
            return Err(anyhow::anyhow!(
                "Server JAR '{}' was not found in {}",
                config.server_jar,
                server_dir.display()
            ));
        }

        let java_cmd = config.java_path.as_deref().unwrap_or("java");

        let mut args = vec![
            format!("-Xms{}", config.memory_min),
            format!("-Xmx{}", config.memory_max),
        ];
        args.extend(config.jvm_args.clone());
        if config.server_launch_args.is_empty() {
            args.extend(["-jar".to_string(), config.server_jar.clone()]);
        } else {
            args.extend(config.server_launch_args.clone());
        }
        args.push("nogui".to_string());

        Self::emit_log(&app, &server_id, LogLevel::Info, &format!("Starting server with: {} {}", java_cmd, args.join(" ")));

        let mut child = TokioCommand::new(java_cmd)
            .args(&args)
            .current_dir(&server_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .with_context(|| format!("Failed to start server process: {} {}", java_cmd, args.join(" ")))?;

        let pid = child.id().unwrap_or(0);

        {
            let mut processes = state.processes.lock().await;
            processes.insert(server_id.clone(), child);
        }

        Self::update_status(&state, &server_id, ServerState::Running, Some(pid)).await;
        Self::update_start_time(&state, &server_id).await;

        Self::start_log_reader(app.clone(), state.clone(), server_id.clone()).await;
        Self::monitor_server_process(app.clone(), state.inner().clone(), server_id.clone());

        if config.git_auto_sync && config.git_repo_url.is_some() {
            GitSync::start_auto_sync(app.clone(), state.clone(), server_id.clone(), config.git_sync_interval_secs).await;
        }

        if let Err(error) =
            Self::start_file_watcher(app.clone(), state.clone(), server_id.clone()).await
        {
            Self::emit_log(
                &app,
                &server_id,
                LogLevel::Error,
                &format!("Failed to start directory watcher: {}", error),
            );
        }
        Self::start_metrics_collector(app.clone(), state.clone(), server_id.clone()).await;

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
            if let Some(stdin) = child.stdin.as_mut() {
                use tokio::io::AsyncWriteExt;
                let _ = stdin.write_all(b"stop\n").await;
                let _ = stdin.flush().await;
            }

            let timeout = Duration::from_secs(30);
            match tokio::time::timeout(timeout, child.wait()).await {
                Ok(Ok(status)) => {
                    Self::emit_log(&app, &server_id, LogLevel::Info, &format!("Server stopped with status: {}", status));
                }
                Ok(Err(e)) => {
                    Self::emit_log(&app, &server_id, LogLevel::Error, &format!("Error waiting for server: {}", e));
                }
                Err(_) => {
                    Self::emit_log(&app, &server_id, LogLevel::Warn, "Server didn't stop gracefully, killing...");
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                }
            }
        }

        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(&server_id).cloned()
        };

        if let Some(config) = config {
            if config.git_auto_sync && config.git_repo_url.is_some() {
                Self::update_status(&state, &server_id, ServerState::Syncing, None).await;
                if let Err(e) = GitSync::sync_after_stop(&app, &state, &config).await {
                    Self::emit_log(&app, &server_id, LogLevel::Error, &format!("Post-stop sync failed: {}", e));
                }
            }
        }

        Self::update_status(&state, &server_id, ServerState::Stopped, None).await;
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
        if let Some(stdout) = stdout {
            tokio::spawn(Self::stream_output(app.clone(), server_id.clone(), stdout));
        }
        if let Some(stderr) = stderr {
            tokio::spawn(Self::stream_output(app, server_id, stderr));
        }
    }

    async fn stream_output<R>(app: AppHandle, server_id: String, output: R)
    where
        R: tokio::io::AsyncRead + Unpin + Send + 'static,
    {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let mut lines = BufReader::new(output).lines();
        loop {
            match lines.next_line().await {
                Ok(Some(line)) => {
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
                        state.file_watchers.lock().unwrap().remove(&server_id);

                        let new_state = if exit_status.success() {
                            ServerState::Stopped
                        } else {
                            ServerState::Error
                        };
                        if let Some(status) = state.statuses.lock().unwrap().get_mut(&server_id) {
                            status.state = new_state.clone();
                            status.pid = None;
                            status.start_time = None;
                        }
                        let state_name = if exit_status.success() { "stopped" } else { "error" };
                        let _ = app.emit("server-state", serde_json::json!({
                            "serverId": server_id,
                            "state": state_name
                        }));
                        Self::emit_log(
                            &app,
                            &server_id,
                            if exit_status.success() { LogLevel::Info } else { LogLevel::Error },
                            &format!("Server process exited with status {}", exit_status),
                        );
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

    async fn start_file_watcher(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
    ) -> Result<()> {
        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(&server_id).cloned()
        };

        let Some(config) = config else { return Ok(()) };
        if config.git_repo_url.is_none() { return Ok(()); }

        let server_dir = PathBuf::from(&config.server_dir);
        if !server_dir.exists() { return Ok(()); }

        // Use config interval for debounce, minimum 5 seconds
        let debounce_secs = config.git_sync_interval_secs.max(5);

        let (tx, mut rx) = mpsc::unbounded_channel::<notify::Result<notify::Event>>();
        
        let mut watcher = notify::recommended_watcher(move |event| {
            let _ = tx.send(event);
        })?;
        watcher.watch(&server_dir, RecursiveMode::Recursive)?;

        {
            let mut watchers = state.file_watchers.lock().unwrap();
            watchers.insert(server_id.clone(), watcher);
        }

        let app_clone = app.clone();
        let state_clone = state.inner().clone();
        let server_id_clone = server_id.clone();

        tokio::spawn(async move {
            let mut debounce_timer = tokio::time::interval(Duration::from_secs(debounce_secs));
            let mut pending_changes = false;

            loop {
                tokio::select! {
                    _ = debounce_timer.tick() => {
                        if pending_changes {
                            pending_changes = false;
                            let _ = GitSync::auto_sync(&app_clone, &state_clone, &server_id_clone).await;
                        }
                    }
                    Some(event) = rx.recv() => {
                        match event {
                            Ok(event) if matches!(event.kind, EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(_)) => {
                                pending_changes = true;
                            }
                            Ok(_) => {}
                            Err(error) => {
                                Self::emit_log(
                                    &app_clone,
                                    &server_id_clone,
                                    LogLevel::Error,
                                    &format!("Directory watcher failed: {}", error),
                                );
                            }
                        }
                    }
                }
            }
        });
        Ok(())
    }

    async fn start_metrics_collector(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
    ) {
        let processes = state.processes.clone();
        let server_id_clone = server_id.clone();

        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(5));
            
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
    }

    async fn collect_metrics(pid: u32) -> Result<serde_json::Value> {
        // This would use sysinfo or similar to get actual metrics
        // For now, return mock data
        Ok(serde_json::json!({
            "memory_used": 1024 * 1024 * 1024,
            "memory_max": 4 * 1024 * 1024 * 1024,
            "cpu_usage": 15.5,
            "tps": 20.0,
            "player_count": 0,
            "entities": 0,
            "tile_entities": 0,
            "chunks_loaded": 0
        }))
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
}

// ==================== Git Sync ====================

pub struct GitSync;

impl GitSync {
    pub async fn sync_before_start(
        app: &AppHandle,
        state: &State<'_, AppState>,
        config: &ServerConfig,
    ) -> Result<()> {
        Self::set_sync_status(state, &config.id, SyncStatus::Syncing).await;
        
        let repo_path = PathBuf::from(&config.server_dir);
        let repo = if repo_path.join(".git").exists() {
            Repository::open(&repo_path)?
        } else {
            GitManager::init_repo(&repo_path, config.git_repo_url.as_deref())?
        };

        let credentials = config.git_username.as_ref().zip(config.git_token.as_ref())
            .map(|(u, t)| GitCredentials { username: u.clone(), token: t.clone() });

        GitManager::pull(&repo, credentials.as_ref(), &config.git_branch)?;
        
        Self::set_sync_status(state, &config.id, SyncStatus::Success).await;
        Self::update_last_sync(state, &config.id).await;
        
        let _ = app.emit("sync-status", serde_json::json!({
            "server_id": config.id,
            "status": "success",
            "message": "Synced before start"
        }));

        Ok(())
    }

    pub async fn sync_after_stop(
        app: &AppHandle,
        state: &State<'_, AppState>,
        config: &ServerConfig,
    ) -> Result<()> {
        Self::set_sync_status(state, &config.id, SyncStatus::Syncing).await;

        let repo_path = PathBuf::from(&config.server_dir);
        let repo = Repository::open(&repo_path)?;

        let credentials = config.git_username.as_ref().zip(config.git_token.as_ref())
            .map(|(u, t)| GitCredentials { username: u.clone(), token: t.clone() });

        let message = format!("Auto-sync: Server stopped at {}", Local::now().format("%Y-%m-%d %H:%M:%S"));
        GitManager::push(&repo, credentials.as_ref(), &config.git_branch, &message)?;

        Self::set_sync_status(state, &config.id, SyncStatus::Success).await;
        Self::update_last_sync(state, &config.id).await;

        let _ = app.emit("sync-status", serde_json::json!({
            "server_id": config.id,
            "status": "success",
            "message": "Synced after stop"
        }));

        Ok(())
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

        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(interval_secs));
            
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

        let repo_path = PathBuf::from(&config.server_dir);
        let repo = Repository::open(&repo_path)?;

        if !GitManager::has_changes(&repo)? {
            return Ok(());
        }

        Self::set_sync_status(state, server_id, SyncStatus::Syncing).await;

        let credentials = config.git_username.as_ref().zip(config.git_token.as_ref())
            .map(|(u, t)| GitCredentials { username: u.clone(), token: t.clone() });

        let message = format!("Auto-sync: Changes at {}", Local::now().format("%Y-%m-%d %H:%M:%S"));
        GitManager::push(&repo, credentials.as_ref(), &config.git_branch, &message)?;

        Self::set_sync_status(state, server_id, SyncStatus::Success).await;
        Self::update_last_sync(state, server_id).await;

        let _ = app.emit("sync-status", serde_json::json!({
            "server_id": server_id,
            "status": "success",
            "message": "Auto-synced changes"
        }));

        Ok(())
    }

    pub async fn manual_sync(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
        direction: SyncDirection,
    ) -> Result<()> {
        let config = {
            let servers = state.servers.lock().unwrap();
            servers.get(&server_id).cloned()
        };

        let Some(config) = config else { return Err(anyhow::anyhow!("Server not found")) };
        if config.git_repo_url.is_none() { return Err(anyhow::anyhow!("No git repo configured")); }

        Self::set_sync_status(&state, &server_id, SyncStatus::Syncing).await;

        let repo_path = PathBuf::from(&config.server_dir);
        let repo = Repository::open(&repo_path)?;

        let credentials = config.git_username.as_ref().zip(config.git_token.as_ref())
            .map(|(u, t)| GitCredentials { username: u.clone(), token: t.clone() });

        match direction {
            SyncDirection::Pull => {
                GitManager::pull(&repo, credentials.as_ref(), &config.git_branch)?;
                let _ = app.emit("sync-status", serde_json::json!({
                    "server_id": server_id,
                    "status": "success",
                    "message": "Pulled latest changes"
                }));
            }
            SyncDirection::Push => {
                let message = format!("Manual push: {}", Local::now().format("%Y-%m-%d %H:%M:%S"));
                GitManager::push(&repo, credentials.as_ref(), &config.git_branch, &message)?;
                let _ = app.emit("sync-status", serde_json::json!({
                    "server_id": server_id,
                    "status": "success",
                    "message": "Pushed changes"
                }));
            }
        }

        Self::set_sync_status(&state, &server_id, SyncStatus::Success).await;
        Self::update_last_sync(&state, &server_id).await;

        Ok(())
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
        let repo_path = PathBuf::from(&config.server_dir);
        let repo = Repository::open(&repo_path)?;
        GitManager::get_status(&repo)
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
    pub async fn create_backup(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
        backup: BackupInfo,
    ) -> Result<()> {
        // Implementation would go here
        // For now, just emit the event
        let _ = app.emit("backup-progress", serde_json::json!({
            "server_id": server_id,
            "backup_id": backup.id,
            "progress": 0,
            "status": "running",
            "message": "Starting backup..."
        }));
        Ok(())
    }

    pub async fn restore_backup(
        app: AppHandle,
        state: State<'_, AppState>,
        server_id: String,
        backup_id: String,
    ) -> Result<()> {
        Ok(())
    }

    pub async fn list_backups(
        state: State<'_, AppState>,
        server_id: String,
    ) -> Result<Vec<BackupInfo>> {
        Ok(vec![])
    }

    pub async fn delete_backup(
        state: State<'_, AppState>,
        server_id: String,
        backup_id: String,
    ) -> Result<()> {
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
            if !seen.insert(canonical.clone()) {
                continue;
            }
            let output = match Command::new(&canonical).arg("-version").output() {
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
                path: canonical.to_string_lossy().into_owned(),
                version,
                vendor: Self::detect_vendor(&details),
                architecture: if cfg!(target_arch = "x86_64") { "x64".to_string() } else { "arm64".to_string() },
                is_default: installations.is_empty(),
            });
        }
        Ok(installations)
    }

    fn get_java_paths() -> Vec<PathBuf> {
        let executable = if cfg!(target_os = "windows") { "java.exe" } else { "java" };
        let mut paths = Vec::new();
        if let Ok(output) = Command::new(if cfg!(target_os = "windows") { "where" } else { "which" })
            .arg("java")
            .output()
        {
            if output.status.success() {
                paths.extend(String::from_utf8_lossy(&output.stdout).lines().map(PathBuf::from));
            }
        }
        if let Ok(java_home) = std::env::var("JAVA_HOME") {
            paths.push(PathBuf::from(java_home).join("bin").join(executable));
        }

        let mut roots = Vec::new();
        if cfg!(target_os = "windows") {
            for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
                if let Some(program_files) = std::env::var_os(variable) {
                    let root = PathBuf::from(program_files);
                    roots.extend([
                        root.join("Java"),
                        root.join("Eclipse Adoptium"),
                        root.join("Microsoft"),
                        root.join("Zulu"),
                    ]);
                }
            }
            if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
                let local = PathBuf::from(local_app_data);
                roots.extend([
                    local.join("Programs").join("Eclipse Adoptium"),
                    local.join("Programs").join("Microsoft"),
                    local.join("Programs").join("Zulu"),
                ]);
            }
            if let Some(user_profile) = std::env::var_os("USERPROFILE") {
                let home = PathBuf::from(user_profile);
                roots.extend([
                    home.join(".jdks"),
                    home.join("scoop").join("apps").join("temurin"),
                    home.join("scoop").join("apps").join("openjdk"),
                    home.join("scoop").join("apps").join("zulu"),
                ]);
            }
        } else {
            roots.extend([
                PathBuf::from("/usr/lib/jvm"),
                PathBuf::from("/usr/java"),
                PathBuf::from("/opt/java"),
                PathBuf::from("/Library/Java/JavaVirtualMachines"),
            ]);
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
        if depth >= 2 {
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
        if !matches!(version.as_str(), "8" | "17" | "21") {
            return Err("Only Java 8, 17, and 21 downloads are supported.".to_string());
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
            if let Some(java) = Self::find_java_binary(&final_root)? {
                return Ok(java.to_string_lossy().into_owned());
            }
            return Err(format!("An incomplete Java {} installation already exists at {}", version, final_root.display()));
        }

        let staging_root = java_root.join(format!(".download-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&staging_root).map_err(|error| error.to_string())?;
        let archive_path = java_root.join(format!(".temurin-{}-{}.{}", version, Uuid::new_v4(), extension));
        let url = format!(
            "https://api.adoptium.net/v3/binary/latest/{}/ga/{}/{}/jdk/hotspot/normal/eclipse",
            version, os, arch
        );
        let result = async {
            let client = Client::builder()
                .user_agent("ShulkerSync/2.0.1")
                .timeout(Duration::from_secs(900))
                .build()
                .map_err(|error| format!("Could not initialize the Java downloader: {}", error))?;
            let mut response = client.get(url).send().await
                .map_err(|error| format!("Could not download Java {}: {}", version, error))?
                .error_for_status()
                .map_err(|error| format!("Adoptium download failed for Java {}: {}", version, error))?;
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

            std::fs::rename(&staging_root, &final_root)
                .map_err(|error| format!("Could not install Java {}: {}", version, error))?;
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
    java_path: Option<&str>,
    args: &[String],
    working_dir: &Path,
) -> Result<(), String> {
    let java = java_path.filter(|value| !value.trim().is_empty()).unwrap_or("java");
    let output = TokioCommand::new(java)
        .args(args)
        .current_dir(working_dir)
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
            let install_result = run_java_installer(java_path, &args, server_dir).await;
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
            let install_result = run_java_installer(java_path, &args, server_dir).await;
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
            let install_result = run_java_installer(java_path, &args, server_dir).await;
            let cleanup_result = std::fs::remove_file(&installer_path)
                .map_err(|error| format!("Could not remove temporary Forge installer: {}", error));
            install_result?;
            cleanup_result?;
            let args_file = format!(
                "libraries/net/minecraftforge/forge/{}/unix_args.txt",
                version
            );
            if server_dir.join(&args_file).is_file() {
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
            let install_result = run_java_installer(java_path, &args, server_dir).await;
            let cleanup_result = std::fs::remove_file(&installer_path)
                .map_err(|error| format!("Could not remove temporary NeoForge installer: {}", error));
            install_result?;
            cleanup_result?;
            let args_file = format!(
                "libraries/net/neoforged/neoforge/{}/unix_args.txt",
                loader_version
            );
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
            let install_result = run_java_installer(java_path, &args, server_dir).await;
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

fn write_server_properties(server_dir: &Path, config: &ServerConfig) -> Result<(), String> {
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

fn validate_server_icon(bytes: &[u8]) -> Result<(), String> {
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

fn escape_property_value(value: &str) -> String {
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

fn modrinth_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(MODRINTH_USER_AGENT)
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|error| error.to_string())
}

fn validate_minecraft_version(value: &str) -> Result<(), String> {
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

fn is_modrinth_loader(value: &str) -> bool {
    matches!(value, "fabric" | "forge" | "neoforge" | "quilt")
}

fn modpack_base_dir() -> Result<PathBuf, String> {
    dirs::document_dir()
        .map(|path| path.join("ShulkerSync Modpacks"))
        .ok_or_else(|| "Could not locate the Documents folder".to_string())
}

fn sanitize_modpack_name(name: &str) -> Result<String, String> {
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

fn find_modpack_by_id(base_dir: &Path, id: &str) -> Result<(PathBuf, ModpackFolderRecord), String> {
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
    }
}

fn modpack_files(record: &ModpackFolderRecord) -> Result<Vec<ModrinthDownloadFile>, String> {
    record.mods.iter().map(|file| {
        if file.url.is_empty() {
            return Err(format!("{} is missing its Modrinth download URL; remove and add it again before syncing", file.title));
        }
        Ok(ModrinthDownloadFile {
            project_id: file.project_id.clone(),
            title: file.title.clone(),
            version_id: file.version_id.clone(),
            version_number: file.version_number.clone(),
            file_name: file.file_name.clone(),
            url: file.url.clone(),
            size: file.size,
            client_side: if file.client_side.is_empty() { "optional".to_string() } else { file.client_side.clone() },
            server_side: if file.server_side.is_empty() { "optional".to_string() } else { file.server_side.clone() },
            loader: if file.loader.is_empty() { record.loader.clone() } else { file.loader.clone() },
        })
    }).collect()
}

fn github_credential_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("com.shulkersync.app", "github-personal-access-token")
        .map_err(|error| format!("Could not access the system credential store: {}", error))
}

fn read_github_token() -> Result<String, String> {
    let entry = github_credential_entry()?;
    entry.get_password().map_err(|error| match error {
        keyring::Error::NoEntry => "No GitHub account is connected.".to_string(),
        other => format!("Could not read the GitHub token from the system credential store: {}", other),
    })
}

fn github_api_client() -> Result<Client, String> {
    Client::builder()
        .user_agent("ShulkerSync/2.0.1")
        .build()
        .map_err(|error| format!("Could not initialize GitHub API client: {}", error))
}

async fn github_error(response: reqwest::Response) -> String {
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

async fn fetch_github_user(token: &str) -> Result<GithubUser, String> {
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

fn validate_github_repository_name(full_name: &str) -> Result<(&str, &str), String> {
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
        return Err("Choose a valid GitHub repository from the list.".to_string());
    }
    Ok((owner, name))
}

#[tauri::command]
async fn github_connect_cmd(token: String) -> Result<GithubUser, String> {
    let token = token.trim();
    if token.is_empty() || token.len() > 4096 {
        return Err("Enter a valid GitHub personal access token.".to_string());
    }
    let user = fetch_github_user(token).await?;
    github_credential_entry()?
        .set_password(token)
        .map_err(|error| format!("GitHub account verified, but the token could not be saved securely: {}", error))?;
    Ok(user)
}

#[tauri::command]
async fn github_get_user_cmd() -> Result<GithubUser, String> {
    let token = read_github_token()?;
    fetch_github_user(&token).await
}

#[tauri::command]
async fn github_disconnect_cmd() -> Result<(), String> {
    let entry = github_credential_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not remove the GitHub token from the system credential store: {}", error)),
    }
}

#[tauri::command]
async fn github_list_repositories_cmd() -> Result<Vec<GithubRepository>, String> {
    let token = read_github_token()?;
    let client = github_api_client()?;
    let mut repositories = Vec::new();
    for page in 1..=100 {
        let response = client
            .get("https://api.github.com/user/repos")
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .query(&[
                ("visibility", "all"),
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
        repositories.extend(page_repositories.into_iter().map(|repo| {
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
        }));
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
    repository_full_name: String,
    action: String,
    payload: Option<serde_json::Value>,
    baseline: Option<String>,
) -> Result<GithubSyncResult, String> {
    let (owner, repository) = validate_github_repository_name(&repository_full_name)?;
    if !matches!(action.as_str(), "pull" | "push" | "sync") {
        return Err("Choose pull, push, or sync.".to_string());
    }
    let token = read_github_token()?;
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
            let Some(baseline) = baseline else {
                return Err("This repository already contains data. Choose Pull to download it or Push to replace it.".to_string());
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
                (true, true) => Err("Both this device and the repository changed since the last sync. Choose Pull or Push to resolve the conflict.".to_string()),
            }
        }
        _ => unreachable!(),
    }
}

#[tauri::command]
async fn open_external_url_cmd(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|error| format!("Invalid external URL: {}", error))?;
    let host = parsed.host_str().unwrap_or_default();
    let allowed_hosts = [
        "github.com",
        "tauri.app",
        "react.dev",
        "tailwindcss.com",
        "rust-lang.org",
        "libgit2.org",
    ];
    if parsed.scheme() != "https" || !allowed_hosts.contains(&host) {
        return Err("This external link is not allowed.".to_string());
    }
    app.shell().open(url, None).map_err(|error| format!("Could not open the external link: {}", error))
}

async fn replace_modpack_mods(pack_dir: &Path, files: &[ModrinthDownloadFile]) -> Result<(), String> {
    let staging_dir = pack_dir.join(format!(".mods-staging-{}", Uuid::new_v4()));
    let backup_dir = pack_dir.join(format!(".mods-backup-{}", Uuid::new_v4()));
    if let Err(error) = download_mod_files(&staging_dir, files).await {
        let _ = std::fs::remove_dir_all(&staging_dir);
        return Err(error);
    }

    let mods_dir = pack_dir.join("mods");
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
        std::fs::remove_dir_all(&backup_dir)
            .map_err(|error| format!("Mods were updated, but the previous files could not be removed: {}", error))?;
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
    if url.scheme() != "https"
        || url.host_str() != Some("cdn.modrinth.com")
        || !url.path().starts_with("/data/")
    {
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
    let client = modrinth_client()?;
    for (file, url) in files.iter().zip(urls) {
        let destination = mods_dir.join(&file.file_name);
        if destination.exists() {
            return Err(format!("A mod file already exists: {}", destination.display()));
        }
        let response = client
            .get(url)
            .send()
            .await
            .map_err(|error| format!("Could not download {}: {}", file.title, error))?
            .error_for_status()
            .map_err(|error| format!("Modrinth download failed for {}: {}", file.title, error))?;
        if response.content_length().is_some_and(|size| size > MAX_MOD_FILE_SIZE) {
            return Err(format!("{} is larger than the 256 MB download limit", file.title));
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|error| format!("Could not read {}: {}", file.title, error))?;
        if bytes.len() as u64 > MAX_MOD_FILE_SIZE {
            return Err(format!("{} is larger than the 256 MB download limit", file.title));
        }
        std::fs::write(&destination, bytes)
            .map_err(|error| format!("Could not save {}: {}", file.file_name, error))?;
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
) -> Result<Vec<ModrinthProjectHit>, String> {
    validate_minecraft_version(&minecraft_version)?;
    if !is_modrinth_loader(&loader) {
        return Err("Choose Fabric, Forge, NeoForge, or Quilt to search server mods".to_string());
    }
    let query = query.trim();
    if query.is_empty() || query.len() > 120 {
        return Err("Search text must be between 1 and 120 characters".to_string());
    }
    let facets = serde_json::to_string(&vec![
        vec!["project_type:mod".to_string()],
        vec![format!("versions:{}", minecraft_version)],
        vec![format!("categories:{}", loader)],
    ])
    .map_err(|error| error.to_string())?;
    let response = modrinth_client()?
        .get("https://api.modrinth.com/v2/search")
        .query(&[
            ("query", query),
            ("facets", facets.as_str()),
            ("limit", "40"),
            ("index", "relevance"),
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
            let client_side = hit.client_side?;
            let server_side = hit.server_side?;
            Some(ModrinthProjectHit {
                project_id: hit.project_id,
                title: hit.title,
                description: hit.description,
                author: hit.author,
                icon_url: hit.icon_url,
                downloads: hit.downloads,
                client_side,
                server_side,
                versions: hit.versions,
                categories: hit.categories,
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
        download_mod_files(&server_dir.join("mods"), &files).await?;
    }
    Ok(server_dir.to_string_lossy().into_owned())
}

#[tauri::command]
async fn create_modpack_folder_cmd(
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
    download_mod_files(&mods_dir, &files).await?;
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
        id: Uuid::new_v4().to_string(),
        name: name.trim().to_string(),
        minecraft_version,
        loader,
        loader_version,
        path: pack_dir.to_string_lossy().into_owned(),
        icon: icon_data,
        mods: files.iter().map(modpack_mod_record).collect(),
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
    pack_id: String,
    files: Vec<ModrinthDownloadFile>,
) -> Result<ModpackFolderRecord, String> {
    let base_dir = modpack_base_dir()?;
    let (pack_dir, mut record) = find_modpack_by_id(&base_dir, &pack_id)?;
    if files.iter().any(|file| {
        file.loader != record.loader || !matches!(file.server_side.as_str(), "required" | "optional")
    }) {
        return Err("The selected mods must support this modpack's server loader".to_string());
    }
    replace_modpack_mods(&pack_dir, &files).await?;
    record.mods = files.iter().map(modpack_mod_record).collect();
    record.path = pack_dir.to_string_lossy().into_owned();
    let metadata = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
    std::fs::write(pack_dir.join("modrinth-pack.json"), metadata)
        .map_err(|error| format!("Mods were downloaded, but pack metadata could not be saved: {}", error))?;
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
        let metadata_path = entry.path().join("modrinth-pack.json");
        if !metadata_path.exists() {
            continue;
        }
        let data = std::fs::read(metadata_path).map_err(|error| error.to_string())?;
        let record: ModpackFolderRecord = serde_json::from_slice(&data)
            .map_err(|error| format!("Invalid modpack metadata in {}: {}", entry.path().display(), error))?;
        records.push(record);
    }
    records.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(records)
}

#[tauri::command]
async fn restore_modpack_folders_cmd(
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
        let files = modpack_files(&record)?;
        if files.iter().any(|file| {
            file.loader != record.loader || !matches!(file.server_side.as_str(), "required" | "optional")
        }) {
            return Err(format!("Modpack {} contains a mod incompatible with its loader", record.name));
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

        replace_modpack_mods(&pack_dir, &files).await?;
        if let Some(icon) = record.icon.as_deref() {
            let encoded = icon.strip_prefix("data:image/png;base64,")
                .ok_or_else(|| format!("Modpack {} has an invalid icon", record.name))?;
            let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, encoded)
                .map_err(|error| format!("Could not decode the icon for {}: {}", record.name, error))?;
            validate_server_icon(&bytes)?;
            std::fs::write(pack_dir.join("icon.png"), bytes)
                .map_err(|error| format!("Could not save the icon for {}: {}", record.name, error))?;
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
    if !files.is_empty() {
        if !is_modrinth_loader(&config.server_type) {
            return Err("Mods can only be installed with Fabric, Forge, NeoForge, or Quilt".to_string());
        }
        if files.iter().any(|file| {
            file.loader != config.server_type || file.server_side == "unsupported"
        }) {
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

    let (server_jar, server_launch_args) = install_server_core(&config, &server_dir).await?;
    let installed_server_jar = server_jar.clone();
    if !files.is_empty() {
        download_mod_files(&server_dir.join("mods"), &files).await?;
    }
    if let Some(bytes) = server_icon.as_deref() {
        write_server_icon(&server_dir, bytes)?;
    }
    let id = config.id.clone();
    let mut native_config = config.into_server_config(server_jar, server_launch_args);
    if server_icon.is_some() {
        native_config.icon = Some("server-icon.png".to_string());
    }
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
    Ok(installed_server_jar)
}

#[tauri::command]
async fn update_server(
    app: AppHandle,
    state: State<'_, AppState>,
    config: ServerCreateRequest,
) -> Result<(), String> {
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
        let updated = config.into_server_config(
            current.server_jar.clone(),
            current.server_launch_args.clone(),
        );
        (current, updated)
    };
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
    ServerManager::start_server(app, state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn stop_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    ServerManager::stop_server(app, state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn restart_server_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
) -> Result<(), String> {
    ServerManager::restart_server(app, state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_command_cmd(
    state: State<'_, AppState>,
    server_id: String,
    command: String,
) -> Result<(), String> {
    ServerManager::send_command(state, server_id, command).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn manual_sync_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    direction: SyncDirection,
) -> Result<(), String> {
    GitSync::manual_sync(app, state, server_id, direction).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_git_status_cmd(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Vec<GitFileStatus>, String> {
    GitSync::get_git_status(state, server_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn create_backup_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    backup: BackupInfo,
) -> Result<(), String> {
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

async fn persist_servers(state: &AppState) -> Result<()> {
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
            if let Err(error) = load_servers(&state) {
                eprintln!("Failed to load servers: {}", error);
            }
            let servers = state.servers.lock().unwrap().clone();
            let _ = app.handle().emit("servers-updated", &servers);

            let app_handle = app.handle().clone();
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
            prepare_server_directory_cmd,
            create_modpack_folder_cmd,
            update_modpack_folder_cmd,
            list_modpack_folders_cmd,
            restore_modpack_folders_cmd,
            github_connect_cmd,
            github_get_user_cmd,
            github_disconnect_cmd,
            github_list_repositories_cmd,
            github_sync_app_data_cmd,
            open_external_url_cmd,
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
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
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
}