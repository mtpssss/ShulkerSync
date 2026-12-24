use std::collections::HashMap;

use base64::Engine as _;
use chrono::Local;
use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::{
    fetch_github_user, github_api_client, github_error, read_github_token,
    validate_github_repository_name, AppState, GithubRepository,
};

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerAclPermissions {
    pub can_start_stop: bool,
    pub can_sync_world: bool,
    pub can_edit_config_mods: bool,
    pub can_view_logs: bool,
}

impl ServerAclPermissions {
    pub fn owner_all() -> Self {
        Self {
            can_start_stop: true,
            can_sync_world: true,
            can_edit_config_mods: true,
            can_view_logs: true,
        }
    }

    pub fn any_enabled(&self) -> bool {
        self.can_start_stop
            || self.can_sync_world
            || self.can_edit_config_mods
            || self.can_view_logs
    }

    pub fn needs_write_access(&self) -> bool {
        self.can_sync_world || self.can_edit_config_mods
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UserSocialProfile {
    pub login: String,
    pub avatar_url: String,
    pub html_url: String,
    #[serde(default)]
    pub discord_tag: Option<String>,
    #[serde(default)]
    pub telegram_tag: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FriendRecord {
    pub username: String,
    pub avatar_url: String,
    pub html_url: String,
    #[serde(default)]
    pub discord_tag: Option<String>,
    #[serde(default)]
    pub telegram_tag: Option<String>,
    pub added_at: String,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub server_permissions: HashMap<String, ServerAclPermissions>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ServerAclDocument {
    pub schema_version: u32,
    pub server_id: String,
    pub server_name: String,
    pub owner: String,
    #[serde(default)]
    pub minecraft_version: String,
    #[serde(default)]
    pub loader: String,
    #[serde(default)]
    pub git_branch: Option<String>,
    pub updated_at: String,
    pub members: HashMap<String, ServerAclPermissions>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SharedServerRecord {
    pub server_id: String,
    pub server_name: String,
    pub owner: String,
    pub repository_full_name: String,
    pub minecraft_version: String,
    pub loader: String,
    #[serde(default)]
    pub git_branch: Option<String>,
    pub permissions: ServerAclPermissions,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StorageRepoInitResult {
    pub repository: GithubRepository,
    pub profile: UserSocialProfile,
    pub friends: Vec<FriendRecord>,
    pub initialized_files: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AclUpdateResult {
    pub collaborator_action: String,
    pub acl_written: bool,
    pub repository_full_name: String,
}

#[derive(Debug, Deserialize)]
struct RepoApiResponse {
    full_name: String,
    name: String,
    owner: RepoOwnerApi,
    private: bool,
    html_url: String,
    default_branch: String,
    permissions: Option<RepoPermissionsApi>,
}

#[derive(Debug, Deserialize)]
struct RepoOwnerApi {
    login: String,
}

#[derive(Debug, Deserialize)]
struct RepoPermissionsApi {
    admin: Option<bool>,
    maintain: Option<bool>,
    push: Option<bool>,
    triage: Option<bool>,
    pull: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct GithubFileContent {
    sha: String,
    encoding: String,
    content: String,
}

#[derive(Debug, Deserialize)]
struct PublicGithubUserApi {
    login: String,
    avatar_url: String,
    html_url: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IncomingFriendRequest {
    pub invitation_id: Option<u64>,
    pub from_username: String,
    pub avatar_url: String,
    pub html_url: String,
    pub repository_full_name: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
struct RepoInvitationApi {
    id: u64,
    repository: RepoInvitationRepo,
    #[serde(default)]
    inviter: Option<PublicGithubUserApi>,
    #[serde(default)]
    created_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RepoInvitationRepo {
    full_name: String,
}

pub fn ensure_cloud_allowed(state: &AppState) -> Result<(), String> {
    if *state.guest_mode.lock().unwrap() {
        return Err(
            "Cloud and GitHub features are disabled in Guest Mode. Sign in with GitHub in Settings → Account to enable them."
                .to_string(),
        );
    }
    Ok(())
}

pub fn check_server_acl(
    state: &AppState,
    server_id: &str,
    required: impl Fn(&ServerAclPermissions) -> bool,
    action_label: &str,
) -> Result<(), String> {
    let acls = state.server_acls.lock().unwrap();
    if let Some(perms) = acls.get(server_id) {
        if !required(perms) {
            return Err(format!(
                "Permission denied: your ACL role for this shared server does not allow {}.",
                action_label
            ));
        }
    }
    Ok(())
}

async fn read_repo_json_file<T: for<'de> Deserialize<'de>>(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    branch: &str,
    path: &str,
) -> Result<Option<(T, String)>, String> {
    let url = format!(
        "https://api.github.com/repos/{}/{}/contents/{}",
        owner, repo, path
    );
    let response = client
        .get(url)
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .query(&[("ref", branch)])
        .send()
        .await
        .map_err(|e| format!("Could not read {} from GitHub: {}", path, e))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    let file: GithubFileContent = response
        .json()
        .await
        .map_err(|e| format!("Could not parse GitHub file metadata for {}: {}", path, e))?;
    if file.encoding != "base64" {
        return Err(format!("Unsupported encoding for {}", path));
    }
    let encoded = file.content.replace(['\r', '\n'], "");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|e| format!("Could not decode {}: {}", path, e))?;
    let parsed: T = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Invalid JSON in {}: {}", path, e))?;
    Ok(Some((parsed, file.sha)))
}

async fn write_repo_json_file<T: Serialize>(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    branch: &str,
    path: &str,
    message: &str,
    value: &T,
    sha: Option<&str>,
) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value)
        .map_err(|e| format!("Could not serialize {}: {}", path, e))?;
    let content = base64::engine::general_purpose::STANDARD.encode(bytes);
    let mut body = serde_json::json!({
        "message": message,
        "content": content,
        "branch": branch,
    });
    if let Some(existing_sha) = sha {
        body["sha"] = serde_json::Value::String(existing_sha.to_string());
    }
    let url = format!(
        "https://api.github.com/repos/{}/{}/contents/{}",
        owner, repo, path
    );
    let response = client
        .put(url)
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not upload {} to GitHub: {}", path, e))?;
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    Ok(())
}

async fn fetch_repo_details(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
) -> Result<(GithubRepository, bool), String> {
    let response = client
        .get(format!("https://api.github.com/repos/{}/{}", owner, repo))
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not inspect repository {}/{}: {}", owner, repo, e))?;
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    let details: RepoApiResponse = response
        .json()
        .await
        .map_err(|e| format!("Could not read repository metadata: {}", e))?;
    let perms = details.permissions.unwrap_or(RepoPermissionsApi {
        admin: None,
        maintain: None,
        push: None,
        triage: None,
        pull: None,
    });
    let can_write = perms.admin == Some(true)
        || perms.maintain == Some(true)
        || perms.push == Some(true);
    let permission = if perms.admin == Some(true) {
        "admin"
    } else if perms.maintain == Some(true) {
        "maintain"
    } else if perms.push == Some(true) {
        "write"
    } else if perms.triage == Some(true) {
        "triage"
    } else if perms.pull == Some(true) {
        "read"
    } else {
        "unknown"
    };
    Ok((
        GithubRepository {
            full_name: details.full_name,
            name: details.name,
            owner: details.owner.login,
            private: details.private,
            html_url: details.html_url,
            default_branch: details.default_branch,
            permission: permission.to_string(),
        },
        can_write,
    ))
}

pub async fn validate_and_init_storage_repo(
    state: &AppState,
    repository_full_name: String,
) -> Result<StorageRepoInitResult, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(repository_full_name.trim())?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let user = fetch_github_user(&token).await?;
    let (repository, can_write) = fetch_repo_details(&client, &token, owner, repo).await?;

    if !repository.private {
        return Err(
            "Storage repository must be Private. Change its visibility to Private on GitHub or choose another private repository."
                .to_string(),
        );
    }
    if !can_write {
        return Err(
            "Your GitHub token does not have write permission to this repository. Ensure the token has the `repo` scope."
                .to_string(),
        );
    }

    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    let mut initialized_files = Vec::new();

    // 1. Profile file
    let profile = match read_repo_json_file::<UserSocialProfile>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/profile.json",
    )
    .await?
    {
        Some((existing, _)) => existing,
        None => {
            let fresh = UserSocialProfile {
                login: user.login.clone(),
                avatar_url: user.avatar_url.clone(),
                html_url: user.html_url.clone(),
                discord_tag: None,
                telegram_tag: None,
                updated_at: Some(Local::now().to_rfc3339()),
            };
            write_repo_json_file(
                &client,
                &token,
                owner,
                repo,
                branch,
                "shulkersync/profile.json",
                "Initialize ShulkerSync profile",
                &fresh,
                None,
            )
            .await?;
            initialized_files.push("shulkersync/profile.json".to_string());
            fresh
        }
    };

    // 2. Friends file
    let friends = match read_repo_json_file::<Vec<FriendRecord>>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/friends.json",
    )
    .await?
    {
        Some((existing, _)) => existing,
        None => {
            let empty: Vec<FriendRecord> = Vec::new();
            write_repo_json_file(
                &client,
                &token,
                owner,
                repo,
                branch,
                "shulkersync/friends.json",
                "Initialize ShulkerSync friends registry",
                &empty,
                None,
            )
            .await?;
            initialized_files.push("shulkersync/friends.json".to_string());
            empty
        }
    };

    // 3. ACL folder marker / readme
    if read_repo_json_file::<serde_json::Value>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/acl/manifest.json",
    )
    .await?
    .is_none()
    {
        let manifest = serde_json::json!({
            "schemaVersion": 1,
            "owner": user.login,
            "initializedAt": Local::now().to_rfc3339(),
            "structure": ["profile.json", "friends.json", "acl/manifest.json", "../shulkersync-sync/data-v1.json"]
        });
        write_repo_json_file(
            &client,
            &token,
            owner,
            repo,
            branch,
            "shulkersync/acl/manifest.json",
            "Initialize ShulkerSync storage structure",
            &manifest,
            None,
        )
        .await?;
        initialized_files.push("shulkersync/acl/manifest.json".to_string());
    }

    Ok(StorageRepoInitResult {
        repository,
        profile,
        friends,
        initialized_files,
    })
}

pub async fn load_profile(
    state: &AppState,
    repository_full_name: String,
) -> Result<UserSocialProfile, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&repository_full_name)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let user = fetch_github_user(&token).await?;
    let (repository, _) = fetch_repo_details(&client, &token, owner, repo).await?;
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    if let Some((mut profile, _)) = read_repo_json_file::<UserSocialProfile>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/profile.json",
    )
    .await?
    {
        profile.avatar_url = user.avatar_url;
        profile.html_url = user.html_url;
        return Ok(profile);
    }

    Ok(UserSocialProfile {
        login: user.login,
        avatar_url: user.avatar_url,
        html_url: user.html_url,
        discord_tag: None,
        telegram_tag: None,
        updated_at: None,
    })
}

pub async fn save_profile(
    state: &AppState,
    repository_full_name: String,
    discord_tag: Option<String>,
    telegram_tag: Option<String>,
) -> Result<UserSocialProfile, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&repository_full_name)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let user = fetch_github_user(&token).await?;
    let (repository, can_write) = fetch_repo_details(&client, &token, owner, repo).await?;
    if !can_write {
        return Err("Write permission is required to save profile settings.".to_string());
    }
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    let existing_sha = read_repo_json_file::<UserSocialProfile>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/profile.json",
    )
    .await?
    .map(|(_, sha)| sha);

    let profile = UserSocialProfile {
        login: user.login.clone(),
        avatar_url: user.avatar_url,
        html_url: user.html_url,
        discord_tag: discord_tag.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        telegram_tag: telegram_tag.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        updated_at: Some(Local::now().to_rfc3339()),
    };

    write_repo_json_file(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/profile.json",
        "Update ShulkerSync profile social tags",
        &profile,
        existing_sha.as_deref(),
    )
    .await?;

    // Best-effort sync to optional public `shulker-profile` repository if user created one
    if let Ok((public_repo, pub_write)) =
        fetch_repo_details(&client, &token, &user.login, "shulker-profile").await
    {
        if pub_write {
            let pub_branch = if public_repo.default_branch.is_empty() {
                "main"
            } else {
                public_repo.default_branch.as_str()
            };
            let pub_sha = read_repo_json_file::<UserSocialProfile>(
                &client,
                &token,
                &user.login,
                "shulker-profile",
                pub_branch,
                "profile.json",
            )
            .await
            .ok()
            .flatten()
            .map(|(_, sha)| sha);
            let _ = write_repo_json_file(
                &client,
                &token,
                &user.login,
                "shulker-profile",
                pub_branch,
                "profile.json",
                "Sync public ShulkerSync profile card",
                &profile,
                pub_sha.as_deref(),
            )
            .await;
        }
    }

    Ok(profile)
}

pub async fn lookup_github_friend(
    state: &AppState,
    username: String,
) -> Result<FriendRecord, String> {
    ensure_cloud_allowed(state)?;
    let clean = username.trim().trim_start_matches('@');
    if clean.is_empty()
        || clean.len() > 39
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("Enter a valid GitHub username.".to_string());
    }
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let response = client
        .get(format!("https://api.github.com/users/{}", clean))
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not look up GitHub user: {}", e))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(format!("GitHub user '{}' was not found.", clean));
    }
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    let user: PublicGithubUserApi = response
        .json()
        .await
        .map_err(|e| format!("Could not read GitHub user response: {}", e))?;

    // Optional public registry lookup: `{username}/shulker-profile/profile.json`
    let (discord_tag, telegram_tag) = match read_repo_json_file::<UserSocialProfile>(
        &client,
        &token,
        &user.login,
        "shulker-profile",
        "main",
        "profile.json",
    )
    .await
    {
        Ok(Some((card, _))) => (card.discord_tag, card.telegram_tag),
        _ => (None, None),
    };

    Ok(FriendRecord {
        username: user.login,
        avatar_url: user.avatar_url,
        html_url: user.html_url,
        discord_tag,
        telegram_tag,
        added_at: Local::now().to_rfc3339(),
        status: None,
        server_permissions: HashMap::new(),
    })
}

pub async fn load_friends(
    state: &AppState,
    repository_full_name: String,
) -> Result<Vec<FriendRecord>, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&repository_full_name)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let (repository, _) = fetch_repo_details(&client, &token, owner, repo).await?;
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    Ok(read_repo_json_file::<Vec<FriendRecord>>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/friends.json",
    )
    .await?
    .map(|(friends, _)| friends)
    .unwrap_or_default())
}

pub async fn save_friends(
    state: &AppState,
    repository_full_name: String,
    friends: Vec<FriendRecord>,
) -> Result<Vec<FriendRecord>, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&repository_full_name)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let (repository, can_write) = fetch_repo_details(&client, &token, owner, repo).await?;
    if !can_write {
        return Err("Write permission is required to save friends list.".to_string());
    }
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    let existing_sha = read_repo_json_file::<Vec<FriendRecord>>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/friends.json",
    )
    .await?
    .map(|(_, sha)| sha);

    write_repo_json_file(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/friends.json",
        "Update ShulkerSync friends & ACL matrix",
        &friends,
        existing_sha.as_deref(),
    )
    .await?;

    Ok(friends)
}

pub async fn update_server_friend_acl(
    state: &AppState,
    server_repo_full_name: String,
    server_id: String,
    server_name: String,
    minecraft_version: String,
    loader: String,
    friend_username: String,
    permissions: ServerAclPermissions,
) -> Result<AclUpdateResult, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&server_repo_full_name)?;
    let friend = friend_username.trim().trim_start_matches('@');
    if friend.is_empty() {
        return Err("Friend GitHub username is required.".to_string());
    }

    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let user = fetch_github_user(&token).await?;
    let (repository, can_write) = fetch_repo_details(&client, &token, owner, repo).await?;
    if !can_write {
        return Err(format!(
            "You need admin/write permission on {} to manage collaborator ACLs.",
            server_repo_full_name
        ));
    }
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    // 1. Update per-server ACL file `shulkersync/acl/<server_id>.json` so multiple servers never overwrite each other
    let safe_server_id: String = server_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let acl_path = format!("shulkersync/acl/{}.json", safe_server_id);
    let server_branch = format!("server/{}", safe_server_id);

    let existing = read_repo_json_file::<ServerAclDocument>(
        &client,
        &token,
        owner,
        repo,
        branch,
        &acl_path,
    )
    .await?;

    let (mut doc, sha) = match existing {
        Some((doc, sha)) => (doc, Some(sha)),
        None => (
            ServerAclDocument {
                schema_version: 2,
                server_id: server_id.clone(),
                server_name: server_name.clone(),
                owner: user.login.clone(),
                minecraft_version: minecraft_version.clone(),
                loader: loader.clone(),
                git_branch: Some(server_branch.clone()),
                updated_at: Local::now().to_rfc3339(),
                members: HashMap::new(),
            },
            None,
        ),
    };

    doc.server_id = server_id;
    doc.server_name = server_name;
    doc.git_branch = Some(server_branch);
    if !minecraft_version.is_empty() {
        doc.minecraft_version = minecraft_version;
    }
    if !loader.is_empty() {
        doc.loader = loader;
    }
    doc.updated_at = Local::now().to_rfc3339();

    let collaborator_action = if permissions.any_enabled() {
        doc.members.insert(friend.to_lowercase(), permissions.clone());
        let github_perm = if permissions.needs_write_access() {
            "push"
        } else {
            "pull"
        };
        let collab_url = format!(
            "https://api.github.com/repos/{}/{}/collaborators/{}",
            owner, repo, friend
        );
        let resp = client
            .put(&collab_url)
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .json(&serde_json::json!({ "permission": github_perm }))
            .send()
            .await
            .map_err(|e| format!("Could not invite collaborator '{}': {}", friend, e))?;
        if resp.status() == reqwest::StatusCode::CREATED {
            format!("invited ({})", github_perm)
        } else if resp.status() == reqwest::StatusCode::NO_CONTENT || resp.status().is_success() {
            format!("updated ({})", github_perm)
        } else {
            return Err(github_error(resp).await);
        }
    } else {
        doc.members.remove(&friend.to_lowercase());
        let collab_url = format!(
            "https://api.github.com/repos/{}/{}/collaborators/{}",
            owner, repo, friend
        );
        let resp = client
            .delete(&collab_url)
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Could not revoke collaborator '{}': {}", friend, e))?;
        if !resp.status().is_success() && resp.status() != reqwest::StatusCode::NOT_FOUND {
            return Err(github_error(resp).await);
        }
        "revoked".to_string()
    };

    write_repo_json_file(
        &client,
        &token,
        owner,
        repo,
        branch,
        &acl_path,
        &format!("Update ACL for @{} ({})", friend, doc.server_name),
        &doc,
        sha.as_deref(),
    )
    .await?;

    Ok(AclUpdateResult {
        collaborator_action,
        acl_written: true,
        repository_full_name: server_repo_full_name,
    })
}

fn normalize_invite_target(raw: &str) -> String {
    let mut s = raw.trim();
    for prefix in [
        "shulker-invite:",
        "shulker:",
        "https://github.com/",
        "http://github.com/",
        "github.com/",
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest;
        }
    }
    let s = s.trim().trim_start_matches('@');
    s.split('/').next().unwrap_or(s).trim().to_string()
}

pub async fn send_friend_request(
    state: &AppState,
    my_repo_full_name: String,
    target_username: String,
) -> Result<FriendRecord, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&my_repo_full_name)?;
    let clean_target = normalize_invite_target(&target_username);
    if clean_target.is_empty() {
        return Err("Friend GitHub username or invite code is required.".to_string());
    }

    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let me = fetch_github_user(&token).await?;
    if me.login.eq_ignore_ascii_case(&clean_target) {
        return Err("You cannot send a friend request to yourself.".to_string());
    }

    let mut friend_record = lookup_github_friend(state, clean_target).await?;
    friend_record.status = Some("pending".to_string());
    let mut current_friends = load_friends(state, my_repo_full_name.clone())
        .await
        .unwrap_or_default();
    if !current_friends
        .iter()
        .any(|f| f.username.eq_ignore_ascii_case(&friend_record.username))
    {
        current_friends.insert(0, friend_record.clone());
        let _ = save_friends(state, my_repo_full_name.clone(), current_friends).await?;
    }

    // Invite recipient as read-only collaborator on sender's vault so it surfaces
    // as a real incoming friend request via GitHub repository invitations.
    let collab_url = format!(
        "https://api.github.com/repos/{}/{}/collaborators/{}",
        owner, repo, friend_record.username
    );
    let resp = client
        .put(&collab_url)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .json(&serde_json::json!({ "permission": "pull" }))
        .send()
        .await
        .map_err(|e| format!("Could not send friend request to @{}: {}", friend_record.username, e))?;

    if !resp.status().is_success() && resp.status() != reqwest::StatusCode::NO_CONTENT {
        let status = resp.status();
        let err_msg = github_error(resp).await;
        if status != reqwest::StatusCode::UNPROCESSABLE_ENTITY {
            return Err(format!("Friend added locally, but GitHub invite failed: {}", err_msg));
        }
    }

    Ok(friend_record)
}

pub async fn list_incoming_friend_requests(
    state: &AppState,
    my_repo_full_name: String,
) -> Result<Vec<IncomingFriendRequest>, String> {
    ensure_cloud_allowed(state)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let me = fetch_github_user(&token).await?;
    let my_login_lower = me.login.to_lowercase();

    let mut loaded_friends = load_friends(state, my_repo_full_name.clone())
        .await
        .unwrap_or_default();
    let existing_friends: std::collections::HashSet<String> = loaded_friends
        .iter()
        .map(|f| f.username.to_lowercase())
        .collect();

    let mut requests = Vec::new();
    let mut seen_senders = std::collections::HashSet::new();
    let mut friends_status_updated = false;

    if let Ok(inv_resp) = client
        .get("https://api.github.com/user/repository_invitations")
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        if inv_resp.status().is_success() {
            if let Ok(invitations) = inv_resp.json::<Vec<RepoInvitationApi>>().await {
                for inv in invitations {
                    let sender_login = inv
                        .inviter
                        .as_ref()
                        .map(|u| u.login.clone())
                        .or_else(|| inv.repository.full_name.split('/').next().map(|s| s.to_string()))
                        .unwrap_or_default();
                    let sender_lower = sender_login.to_lowercase();
                    if sender_lower.is_empty() || sender_lower == my_login_lower {
                        continue;
                    }

                    // If we already invited this friend and they accepted + sent a reciprocal invite,
                    // automatically accept it to complete mutual friendship with zero extra clicks!
                    if existing_friends.contains(&sender_lower) {
                        let _ = client
                            .patch(format!(
                                "https://api.github.com/user/repository_invitations/{}",
                                inv.id
                            ))
                            .bearer_auth(&token)
                            .header("Accept", "application/vnd.github+json")
                            .send()
                            .await;
                        for f in &mut loaded_friends {
                            if f.username.eq_ignore_ascii_case(&sender_login)
                                && f.status.as_deref() != Some("accepted")
                            {
                                f.status = Some("accepted".to_string());
                                friends_status_updated = true;
                            }
                        }
                        continue;
                    }

                    if !seen_senders.insert(sender_lower) {
                        continue;
                    }
                    let avatar_url = inv
                        .inviter
                        .as_ref()
                        .map(|u| u.avatar_url.clone())
                        .unwrap_or_else(|| format!("https://github.com/{}.png?size=96", sender_login));
                    let html_url = inv
                        .inviter
                        .as_ref()
                        .map(|u| u.html_url.clone())
                        .unwrap_or_else(|| format!("https://github.com/{}", sender_login));
                    requests.push(IncomingFriendRequest {
                        invitation_id: Some(inv.id),
                        from_username: sender_login,
                        avatar_url,
                        html_url,
                        repository_full_name: inv.repository.full_name,
                        created_at: inv.created_at.unwrap_or_else(|| Local::now().to_rfc3339()),
                    });
                }
            }
        }
    }

    if friends_status_updated {
        let _ = save_friends(state, my_repo_full_name, loaded_friends).await;
    }

    Ok(requests)
}

pub async fn accept_friend_request(
    state: &AppState,
    my_repo_full_name: String,
    request: IncomingFriendRequest,
) -> Result<Vec<FriendRecord>, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&my_repo_full_name)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;

    // 1. Accept pending GitHub repository invitation so shared vaults/ACLs become visible
    if let Some(inv_id) = request.invitation_id {
        let resp = client
            .patch(format!(
                "https://api.github.com/user/repository_invitations/{}",
                inv_id
            ))
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Could not accept invitation: {}", e))?;
        if !resp.status().is_success() && resp.status() != reqwest::StatusCode::NOT_FOUND {
            return Err(github_error(resp).await);
        }
    }

    // 2. Add sender to recipient's own friends.json to complete mutual friendship
    let mut sender_record = lookup_github_friend(state, request.from_username.clone()).await.unwrap_or(FriendRecord {
        username: request.from_username.clone(),
        avatar_url: request.avatar_url.clone(),
        html_url: request.html_url.clone(),
        discord_tag: None,
        telegram_tag: None,
        added_at: Local::now().to_rfc3339(),
        status: Some("accepted".to_string()),
        server_permissions: HashMap::new(),
    });
    sender_record.status = Some("accepted".to_string());

    let mut current_friends = load_friends(state, my_repo_full_name.clone())
        .await
        .unwrap_or_default();
    if !current_friends
        .iter()
        .any(|f| f.username.eq_ignore_ascii_case(&sender_record.username))
    {
        current_friends.insert(0, sender_record.clone());
    }
    let saved = save_friends(state, my_repo_full_name.clone(), current_friends).await?;

    // 3. Reciprocally grant read access to recipient's vault (best-effort)
    let collab_url = format!(
        "https://api.github.com/repos/{}/{}/collaborators/{}",
        owner, repo, sender_record.username
    );
    let _ = client
        .put(&collab_url)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .json(&serde_json::json!({ "permission": "pull" }))
        .send()
        .await;

    Ok(saved)
}

pub async fn decline_friend_request(
    state: &AppState,
    invitation_id: Option<u64>,
) -> Result<(), String> {
    ensure_cloud_allowed(state)?;
    let Some(inv_id) = invitation_id else {
        return Ok(());
    };
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let resp = client
        .delete(format!(
            "https://api.github.com/user/repository_invitations/{}",
            inv_id
        ))
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not decline invitation: {}", e))?;
    if !resp.status().is_success() && resp.status() != reqwest::StatusCode::NOT_FOUND {
        return Err(github_error(resp).await);
    }
    Ok(())
}

pub async fn discover_shared_servers(state: &AppState) -> Result<Vec<SharedServerRecord>, String> {
    ensure_cloud_allowed(state)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let user = fetch_github_user(&token).await?;
    let user_login_lower = user.login.to_lowercase();

    // Scan collaborator repositories for `shulkersync/acl.json`
    // (Pending invitations are handled explicitly via Incoming Friend Requests Accept/Decline)
    let response = client
        .get("https://api.github.com/user/repos")
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .query(&[
            ("affiliation", "collaborator"),
            ("per_page", "100"),
            ("sort", "updated"),
        ])
        .send()
        .await
        .map_err(|e| format!("Could not scan shared repositories: {}", e))?;
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    let repos: Vec<RepoApiResponse> = response
        .json()
        .await
        .map_err(|e| format!("Could not read shared repositories: {}", e))?;

    let mut discovered = Vec::new();
    let mut seen_server_ids = std::collections::HashSet::new();
    let mut acl_map = HashMap::new();

    #[derive(Deserialize)]
    struct GithubDirEntry {
        name: String,
        path: String,
        #[serde(rename = "type")]
        kind: String,
    }

    for repo in repos {
        let branch = if repo.default_branch.is_empty() {
            "main"
        } else {
            repo.default_branch.as_str()
        };

        // 1. Scan per-server ACL files in `shulkersync/acl/*.json`
        let mut acl_paths: Vec<String> = Vec::new();
        let dir_url = format!(
            "https://api.github.com/repos/{}/{}/contents/shulkersync/acl",
            repo.owner.login, repo.name
        );
        if let Ok(dir_resp) = client
            .get(&dir_url)
            .bearer_auth(&token)
            .header("Accept", "application/vnd.github+json")
            .query(&[("ref", branch)])
            .send()
            .await
        {
            if dir_resp.status().is_success() {
                if let Ok(entries) = dir_resp.json::<Vec<GithubDirEntry>>().await {
                    for entry in entries {
                        if entry.kind == "file"
                            && entry.name.ends_with(".json")
                            && entry.name != "manifest.json"
                        {
                            acl_paths.push(entry.path);
                        }
                    }
                }
            }
        }
        // 2. Also check legacy single-server `shulkersync/acl.json` for backward compatibility
        acl_paths.push("shulkersync/acl.json".to_string());

        for acl_path in acl_paths {
            if let Ok(Some((acl_doc, _))) = read_repo_json_file::<ServerAclDocument>(
                &client,
                &token,
                &repo.owner.login,
                &repo.name,
                branch,
                &acl_path,
            )
            .await
            {
                if seen_server_ids.contains(&acl_doc.server_id) {
                    continue;
                }
                if let Some(perms) = acl_doc.members.get(&user_login_lower) {
                    if perms.any_enabled() {
                        seen_server_ids.insert(acl_doc.server_id.clone());
                        acl_map.insert(acl_doc.server_id.clone(), perms.clone());
                        let default_branch_for_srv = format!(
                            "server/{}",
                            acl_doc
                                .server_id
                                .chars()
                                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
                                .collect::<String>()
                        );
                        discovered.push(SharedServerRecord {
                            server_id: acl_doc.server_id,
                            server_name: acl_doc.server_name,
                            owner: acl_doc.owner,
                            repository_full_name: repo.full_name.clone(),
                            minecraft_version: acl_doc.minecraft_version,
                            loader: acl_doc.loader,
                            git_branch: acl_doc.git_branch.or(Some(default_branch_for_srv)),
                            permissions: perms.clone(),
                            updated_at: acl_doc.updated_at,
                        });
                    }
                }
            }
        }
    }

    {
        let mut state_acls = state.server_acls.lock().unwrap();
        for (id, perms) in acl_map {
            state_acls.insert(id, perms);
        }
    }

    Ok(discovered)
}

// ==================== Shared Modpacks (Zero-Backend via GitHub Vault) ====================

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SharedModpackShare {
    pub share_id: String,
    pub from_username: String,
    pub from_avatar_url: String,
    pub to_username: String,
    pub shared_at: String,
    #[serde(default)]
    pub message: Option<String>,
    pub manifest: serde_json::Value,
    #[serde(default)]
    pub source_repo: String,
}

pub async fn share_modpack_with_friend(
    state: &AppState,
    my_repo_full_name: String,
    target_username: String,
    manifest: serde_json::Value,
    message: Option<String>,
) -> Result<SharedModpackShare, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&my_repo_full_name)?;
    let clean_target = normalize_invite_target(&target_username);
    if clean_target.is_empty() {
        return Err("Friend GitHub username is required.".to_string());
    }

    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let me = fetch_github_user(&token).await?;
    if me.login.eq_ignore_ascii_case(&clean_target) {
        return Err("You cannot share a modpack with yourself.".to_string());
    }

    let (repository, can_write) = fetch_repo_details(&client, &token, owner, repo).await?;
    if !can_write {
        return Err(format!(
            "Your GitHub token does not have write permission on {}.",
            my_repo_full_name
        ));
    }
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    // Ensure recipient has at least read (`pull`) access to sender's vault repo
    let collab_url = format!(
        "https://api.github.com/repos/{}/{}/collaborators/{}",
        owner, repo, clean_target
    );
    let _ = client
        .put(&collab_url)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .json(&serde_json::json!({ "permission": "pull" }))
        .send()
        .await;

    let existing = read_repo_json_file::<Vec<SharedModpackShare>>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/shared-modpacks.json",
    )
    .await?;

    let (mut shares, sha) = match existing {
        Some((list, sha)) => (list, Some(sha)),
        None => (Vec::new(), None),
    };

    let share = SharedModpackShare {
        share_id: uuid::Uuid::new_v4().to_string(),
        from_username: me.login.clone(),
        from_avatar_url: me.avatar_url.clone(),
        to_username: clean_target.clone(),
        shared_at: Local::now().to_rfc3339(),
        message: message.and_then(|m| {
            let trimmed = m.trim().to_string();
            if trimmed.is_empty() { None } else { Some(trimmed) }
        }),
        manifest,
        source_repo: my_repo_full_name.clone(),
    };

    shares.insert(0, share.clone());
    // Keep the last 100 shared modpacks so the vault file stays lightweight
    if shares.len() > 100 {
        shares.truncate(100);
    }

    let pack_name = share
        .manifest
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("modpack");

    write_repo_json_file(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/shared-modpacks.json",
        &format!("Share modpack '{}' with @{}", pack_name, clean_target),
        &shares,
        sha.as_deref(),
    )
    .await?;

    Ok(share)
}

pub async fn list_incoming_shared_modpacks(
    state: &AppState,
    my_repo_full_name: String,
) -> Result<Vec<SharedModpackShare>, String> {
    ensure_cloud_allowed(state)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let me = fetch_github_user(&token).await?;
    let me_lower = me.login.to_lowercase();

    // Load already-responded share IDs from user's own vault repo
    let mut responded: HashMap<String, String> = HashMap::new();
    if let Ok((my_owner, my_repo)) = validate_github_repository_name(&my_repo_full_name) {
        if let Ok((repo_info, _)) = fetch_repo_details(&client, &token, my_owner, my_repo).await {
            let branch = if repo_info.default_branch.is_empty() {
                "main"
            } else {
                repo_info.default_branch.as_str()
            };
            if let Ok(Some((map, _))) = read_repo_json_file::<HashMap<String, String>>(
                &client,
                &token,
                my_owner,
                my_repo,
                branch,
                "shulkersync/modpack-responses.json",
            )
            .await
            {
                responded = map;
            }
        }
    }

    // Scan collaborator repositories (friends' vaults) for `shulkersync/shared-modpacks.json`
    let response = client
        .get("https://api.github.com/user/repos")
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .query(&[
            ("affiliation", "collaborator"),
            ("per_page", "100"),
            ("sort", "updated"),
        ])
        .send()
        .await
        .map_err(|e| format!("Could not scan friends' repositories: {}", e))?;
    if !response.status().is_success() {
        return Err(github_error(response).await);
    }
    let repos: Vec<RepoApiResponse> = response
        .json()
        .await
        .map_err(|e| format!("Could not read repositories: {}", e))?;

    let mut incoming: Vec<SharedModpackShare> = Vec::new();
    for repo in repos {
        if repo.owner.login.eq_ignore_ascii_case(&me.login) {
            continue;
        }
        let branch = if repo.default_branch.is_empty() {
            "main"
        } else {
            repo.default_branch.as_str()
        };
        if let Ok(Some((shares, _))) = read_repo_json_file::<Vec<SharedModpackShare>>(
            &client,
            &token,
            &repo.owner.login,
            &repo.name,
            branch,
            "shulkersync/shared-modpacks.json",
        )
        .await
        {
            for mut item in shares {
                if item.to_username.to_lowercase() == me_lower
                    && !responded.contains_key(&item.share_id)
                {
                    if item.source_repo.is_empty() {
                        item.source_repo = repo.full_name.clone();
                    }
                    incoming.push(item);
                }
            }
        }
    }

    incoming.sort_by(|a, b| b.shared_at.cmp(&a.shared_at));
    Ok(incoming)
}

pub async fn respond_shared_modpack(
    state: &AppState,
    my_repo_full_name: String,
    share_id: String,
    decision: String,
) -> Result<(), String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(&my_repo_full_name)?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let (repository, can_write) = fetch_repo_details(&client, &token, owner, repo).await?;
    if !can_write {
        return Err(format!(
            "Your GitHub token does not have write permission on {}.",
            my_repo_full_name
        ));
    }
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    let existing = read_repo_json_file::<HashMap<String, String>>(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/modpack-responses.json",
    )
    .await?;

    let (mut map, sha) = match existing {
        Some((m, s)) => (m, Some(s)),
        None => (HashMap::new(), None),
    };

    let clean_decision = if decision.eq_ignore_ascii_case("accepted") {
        "accepted".to_string()
    } else {
        "declined".to_string()
    };
    map.insert(share_id.clone(), clean_decision.clone());

    write_repo_json_file(
        &client,
        &token,
        owner,
        repo,
        branch,
        "shulkersync/modpack-responses.json",
        &format!("Mark shared modpack {} as {}", share_id, clean_decision),
        &map,
        sha.as_deref(),
    )
    .await?;

    Ok(())
}

/// Uploads a custom (non-Modrinth) `.jar` mod into the user's private GitHub Vault
/// under `shulkersync/custom-mods/<sha1_12>-<safe_file_name>` so it can be shared and synced across PCs.
pub async fn upload_custom_mod_to_vault(
    state: &AppState,
    repo_full_name: &str,
    file_path: &std::path::Path,
) -> Result<String, String> {
    ensure_cloud_allowed(state)?;
    let (owner, repo) = validate_github_repository_name(repo_full_name.trim())?;
    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let (repository, can_write) = fetch_repo_details(&client, &token, owner, repo).await?;
    if !can_write {
        return Err("Write permission is required on your GitHub Vault to upload custom mods.".to_string());
    }
    let branch = if repository.default_branch.is_empty() {
        "main"
    } else {
        repository.default_branch.as_str()
    };

    let bytes = std::fs::read(file_path)
        .map_err(|e| format!("Could not read custom mod {}: {}", file_path.display(), e))?;
    if bytes.len() > 45 * 1024 * 1024 {
        return Err("Custom mod exceeds GitHub Contents API 45 MB limit.".to_string());
    }

    use sha1::{Digest, Sha1};
    let mut hasher = Sha1::new();
    hasher.update(&bytes);
    let sha1_hex: String = hasher.finalize().iter().map(|b| format!("{:02x}", b)).collect();
    let short_sha: String = sha1_hex.chars().take(12).collect();

    let raw_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("custom-mod.jar");
    let safe_name: String = raw_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    let remote_path = format!("shulkersync/custom-mods/{}-{}", short_sha, safe_name);
    let vault_url = format!("gh-vault://{}/{}/{}", owner, repo, remote_path);

    // Check if already uploaded (same SHA1 + filename)
    let api_url = format!(
        "https://api.github.com/repos/{}/{}/contents/{}",
        owner, repo, remote_path
    );
    if let Ok(check_resp) = client
        .get(&api_url)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .query(&[("ref", branch)])
        .send()
        .await
    {
        if check_resp.status().is_success() {
            return Ok(vault_url);
        }
    }

    let content = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let body = serde_json::json!({
        "message": format!("Upload custom mod {}", safe_name),
        "content": content,
        "branch": branch,
    });
    let resp = client
        .put(&api_url)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github+json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not upload custom mod {} to GitHub Vault: {}", safe_name, e))?;
    if !resp.status().is_success() {
        return Err(github_error(resp).await);
    }

    Ok(vault_url)
}

/// Downloads a custom mod referenced by `gh-vault://<owner>/<repo>/<path>` using the user's GitHub token.
pub async fn download_custom_mod_from_vault(
    state: &AppState,
    vault_url: &str,
    dest_path: &std::path::Path,
) -> Result<(), String> {
    let rest = vault_url
        .strip_prefix("gh-vault://")
        .ok_or_else(|| "Invalid GitHub Vault mod URL".to_string())?;
    let mut parts = rest.splitn(3, '/');
    let owner = parts.next().filter(|s| !s.is_empty()).ok_or("Invalid vault URL owner")?;
    let repo = parts.next().filter(|s| !s.is_empty()).ok_or("Invalid vault URL repo")?;
    let path = parts.next().filter(|s| !s.is_empty()).ok_or("Invalid vault URL path")?;

    let token = read_github_token(state)?;
    let client = github_api_client()?;
    let api_url = format!(
        "https://api.github.com/repos/{}/{}/contents/{}",
        owner, repo, path
    );
    let resp = client
        .get(&api_url)
        .bearer_auth(&token)
        .header("Accept", "application/vnd.github.raw+json")
        .send()
        .await
        .map_err(|e| format!("Could not download custom mod from GitHub Vault: {}", e))?;
    if !resp.status().is_success() {
        return Err(github_error(resp).await);
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Could not read custom mod bytes: {}", e))?;
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(dest_path, &bytes)
        .map_err(|e| format!("Could not save custom mod {}: {}", dest_path.display(), e))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acl_permission_helpers_work() {
        let none = ServerAclPermissions::default();
        assert!(!none.any_enabled());
        assert!(!none.needs_write_access());

        let view_only = ServerAclPermissions {
            can_view_logs: true,
            ..Default::default()
        };
        assert!(view_only.any_enabled());
        assert!(!view_only.needs_write_access());

        let sync = ServerAclPermissions {
            can_sync_world: true,
            ..Default::default()
        };
        assert!(sync.needs_write_access());
    }
}
