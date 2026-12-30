use std::collections::HashSet;
use std::path::PathBuf;
use std::time::Duration;

use reqwest::Client;
use serde::Deserialize;

use crate::server_extras::{ModrinthDependencyInfo, ModrinthGalleryItem, ModrinthProjectDetails};
use crate::{
    validate_minecraft_version, AppState, ModrinthDownloadFile, ModrinthFile, ModrinthProjectHit,
    ModrinthProjectVersion,
};

const KEYRING_SERVICE: &str = "shulkersync-curseforge";
const KEYRING_USER: &str = "api-key";
const CF_GAME_MINECRAFT: &str = "432";
const CF_CLASS_MODS: &str = "6";

fn api_key_fallback_path() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("ShulkerSync").join("curseforge.key"))
}

pub fn read_curseforge_api_key(state: &AppState) -> Option<String> {
    if let Ok(guard) = state.curseforge_api_key.lock() {
        if let Some(ref key) = *guard {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER) {
        if let Ok(secret) = entry.get_password() {
            let trimmed = secret.trim().to_string();
            if !trimmed.is_empty() {
                if let Ok(mut guard) = state.curseforge_api_key.lock() {
                    *guard = Some(trimmed.clone());
                }
                return Some(trimmed);
            }
        }
    }
    if let Some(path) = api_key_fallback_path() {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            let trimmed = raw.trim().to_string();
            if !trimmed.is_empty() {
                if let Ok(mut guard) = state.curseforge_api_key.lock() {
                    *guard = Some(trimmed.clone());
                }
                return Some(trimmed);
            }
        }
    }
    None
}

pub fn save_curseforge_api_key(state: &AppState, api_key: Option<String>) -> Result<bool, String> {
    let cleaned = api_key
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let Some(ref key) = cleaned {
        let mut stored = false;
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER) {
            if entry.set_password(key).is_ok() {
                stored = true;
            }
        }
        if let Some(path) = api_key_fallback_path() {
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if !stored {
                std::fs::write(&path, key)
                    .map_err(|e| format!("Could not save CurseForge API key: {}", e))?;
            } else {
                let _ = std::fs::remove_file(&path);
            }
        }
        if let Ok(mut guard) = state.curseforge_api_key.lock() {
            *guard = Some(key.clone());
        }
        Ok(true)
    } else {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER) {
            let _ = entry.delete_credential();
        }
        if let Some(path) = api_key_fallback_path() {
            let _ = std::fs::remove_file(&path);
        }
        if let Ok(mut guard) = state.curseforge_api_key.lock() {
            *guard = None;
        }
        Ok(false)
    }
}

pub fn cf_loader_id(loader: &str) -> u32 {
    match loader.trim().to_lowercase().as_str() {
        "forge" => 1,
        "fabric" => 4,
        "quilt" => 5,
        "neoforge" => 6,
        _ => 0,
    }
}

pub fn cf_category_id(category: Option<&str>) -> Option<u32> {
    match category?.trim().to_lowercase().as_str() {
        "optimization" => Some(406),
        "technology" => Some(412),
        "magic" => Some(419),
        "worldgen" => Some(406),
        "library" => Some(421),
        "utility" => Some(5191),
        "storage" => Some(420),
        "adventure" => Some(422),
        "decoration" => Some(424),
        _ => None,
    }
}

pub fn cf_sort_field(sort: Option<&str>, has_query: bool) -> (u32, &'static str) {
    match sort.unwrap_or("").trim().to_lowercase().as_str() {
        "downloads" => (6, "desc"),
        "updated" => (3, "desc"),
        "newest" => (11, "desc"),
        "follows" => (2, "desc"),
        "relevance" => {
            if has_query {
                (1, "desc")
            } else {
                (6, "desc")
            }
        }
        _ => {
            if has_query {
                (1, "desc")
            } else {
                (6, "desc")
            }
        }
    }
}

fn encode_filename_for_cdn(file_name: &str) -> String {
    let mut out = String::with_capacity(file_name.len());
    for ch in file_name.chars() {
        match ch {
            ' ' => out.push_str("%20"),
            '+' => out.push_str("%2B"),
            '[' => out.push_str("%5B"),
            ']' => out.push_str("%5D"),
            '#' => out.push_str("%23"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn resolve_cf_download_url(file_id: u64, file_name: &str, raw_url: Option<&str>) -> String {
    if let Some(url) = raw_url.map(str::trim).filter(|u| !u.is_empty()) {
        return url.to_string();
    }
    let major = file_id / 1000;
    let minor = file_id % 1000;
    format!(
        "https://edge.forgecdn.net/files/{}/{}/{}",
        major,
        minor,
        encode_filename_for_cdn(file_name)
    )
}

fn cf_http_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(format!("ShulkerSync/{}", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(18))
        .build()
        .map_err(|e| format!("Could not initialize CurseForge HTTP client: {}", e))
}

async fn cf_get_json<T: for<'de> Deserialize<'de>>(
    state: &AppState,
    path: &str,
    query: &[(&str, String)],
) -> Result<T, String> {
    let client = cf_http_client()?;
    let api_key = read_curseforge_api_key(state);

    let mut endpoints: Vec<(String, Option<String>)> = Vec::new();
    if let Some(ref key) = api_key {
        endpoints.push((
            format!("https://api.curseforge.com/v1{}", path),
            Some(key.clone()),
        ));
    }
    endpoints.push((format!("https://api.curse.tools/v1/cf{}", path), None));
    endpoints.push((format!("https://mod.mcimirror.top/curseforge/v1{}", path), None));

    let mut last_err = String::new();
    for (url, maybe_key) in endpoints {
        let mut req = client.get(&url).header("Accept", "application/json");
        if !query.is_empty() {
            req = req.query(query);
        }
        if let Some(key) = maybe_key {
            req = req.header("x-api-key", key);
        }
        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                match resp.json::<T>().await {
                    Ok(parsed) => return Ok(parsed),
                    Err(err) => {
                        last_err = format!("CurseForge response parse error from {}: {}", url, err);
                    }
                }
            }
            Ok(resp) => {
                let code = resp.status().as_u16();
                last_err = format!("CurseForge endpoint returned HTTP {} ({})", code, url);
            }
            Err(err) => {
                last_err = format!("CurseForge request failed ({}): {}", url, err);
            }
        }
    }

    Err(if last_err.is_empty() {
        "CurseForge API is currently unavailable.".to_string()
    } else {
        last_err
    })
}

fn strip_html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len().min(4096));
    let mut in_tag = false;
    let mut tag_buf = String::new();
    for ch in html.chars() {
        if ch == '<' {
            in_tag = true;
            tag_buf.clear();
            continue;
        }
        if ch == '>' && in_tag {
            in_tag = false;
            let lower = tag_buf.trim().to_lowercase();
            if lower.starts_with("br")
                || lower.starts_with("/p")
                || lower.starts_with("/div")
                || lower.starts_with("/h")
                || lower.starts_with("li")
            {
                if !out.ends_with('\n') {
                    out.push('\n');
                }
            }
            continue;
        }
        if in_tag {
            tag_buf.push(ch);
        } else {
            out.push(ch);
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

pub fn parse_cf_mod_id(raw_id: &str) -> Result<u64, String> {
    let stripped = raw_id.trim().strip_prefix("cf:").unwrap_or(raw_id.trim());
    stripped
        .parse::<u64>()
        .map_err(|_| format!("Invalid CurseForge mod ID: {}", raw_id))
}

#[derive(Debug, Deserialize)]
struct CfListResponse<T> {
    data: Vec<T>,
}

#[derive(Debug, Deserialize)]
struct CfSingleResponse<T> {
    data: T,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfModAuthor {
    name: String,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfModAsset {
    url: Option<String>,
    thumbnail_url: Option<String>,
    title: Option<String>,
    description: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfModCategory {
    name: String,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfModLinks {
    website_url: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfModData {
    id: u64,
    #[serde(default)]
    slug: String,
    name: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    download_count: f64,
    #[serde(default)]
    authors: Vec<CfModAuthor>,
    logo: Option<CfModAsset>,
    #[serde(default)]
    screenshots: Vec<CfModAsset>,
    #[serde(default)]
    categories: Vec<CfModCategory>,
    links: Option<CfModLinks>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfDependency {
    mod_id: u64,
    relation_type: u32,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CfFileData {
    id: u64,
    #[serde(default)]
    display_name: String,
    file_name: String,
    #[serde(default)]
    release_type: u32,
    #[serde(default)]
    file_length: u64,
    download_url: Option<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    dependencies: Vec<CfDependency>,
}

fn map_cf_mod_to_hit(item: CfModData, minecraft_version: &str) -> ModrinthProjectHit {
    let author = item
        .authors
        .first()
        .map(|a| a.name.clone())
        .unwrap_or_else(|| "Unknown".to_string());
    let icon_url = item
        .logo
        .as_ref()
        .and_then(|l| l.thumbnail_url.clone().or_else(|| l.url.clone()));
    let website_url = item.links.and_then(|l| l.website_url);
    let categories = item
        .categories
        .into_iter()
        .map(|c| c.name)
        .collect::<Vec<_>>();

    ModrinthProjectHit {
        project_id: format!("cf:{}", item.id),
        title: item.name,
        description: item.summary,
        author,
        icon_url,
        downloads: item.download_count.max(0.0) as u64,
        client_side: "optional".to_string(),
        server_side: "optional".to_string(),
        versions: vec![minecraft_version.to_string()],
        categories,
        source: "curseforge".to_string(),
        website_url,
    }
}

fn map_cf_file_to_version(file: &CfFileData, loader: &str) -> ModrinthProjectVersion {
    let url = resolve_cf_download_url(file.id, &file.file_name, file.download_url.as_deref());
    let version_type = match file.release_type {
        1 => "release",
        2 => "beta",
        _ => "alpha",
    }
    .to_string();
    let version_number = if file.display_name.trim().is_empty() {
        file.file_name.clone()
    } else {
        file.display_name.clone()
    };

    ModrinthProjectVersion {
        id: file.id.to_string(),
        version_number,
        version_type,
        game_versions: file.game_versions.clone(),
        loaders: vec![loader.to_string()],
        files: vec![ModrinthFile {
            url,
            file_name: file.file_name.clone(),
            size: file.file_length,
            primary: true,
        }],
    }
}

pub async fn search_curseforge_mods(
    state: &AppState,
    query: String,
    minecraft_version: String,
    loader: String,
    category: Option<String>,
    sort: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<Vec<ModrinthProjectHit>, String> {
    validate_minecraft_version(&minecraft_version)?;
    let loader_id = cf_loader_id(&loader);
    let trimmed_query = query.trim();
    if trimmed_query.len() > 120 {
        return Err("Search text must be at most 120 characters".to_string());
    }
    let (sort_field, sort_order) = cf_sort_field(sort.as_deref(), !trimmed_query.is_empty());
    let page_size = limit.unwrap_or(50).clamp(1, 50);
    let index = offset.unwrap_or(0).min(9500);

    let mut params: Vec<(&str, String)> = vec![
        ("gameId", CF_GAME_MINECRAFT.to_string()),
        ("classId", CF_CLASS_MODS.to_string()),
        ("gameVersion", minecraft_version.clone()),
        ("sortField", sort_field.to_string()),
        ("sortOrder", sort_order.to_string()),
        ("index", index.to_string()),
        ("pageSize", page_size.to_string()),
    ];
    if loader_id > 0 {
        params.push(("modLoaderType", loader_id.to_string()));
    }
    if !trimmed_query.is_empty() {
        params.push(("searchFilter", trimmed_query.to_string()));
    }
    if let Some(cat_id) = cf_category_id(category.as_deref()) {
        params.push(("categoryId", cat_id.to_string()));
    }

    let payload: CfListResponse<CfModData> = cf_get_json(state, "/mods/search", &params).await?;
    Ok(payload
        .data
        .into_iter()
        .map(|item| map_cf_mod_to_hit(item, &minecraft_version))
        .collect())
}

pub async fn fetch_curseforge_mod_files(
    state: &AppState,
    cf_mod_id: u64,
    minecraft_version: String,
    loader: String,
) -> Result<Vec<ModrinthProjectVersion>, String> {
    validate_minecraft_version(&minecraft_version)?;
    let loader_id = cf_loader_id(&loader);
    let mut params = vec![
        ("gameVersion", minecraft_version),
        ("pageSize", "30".to_string()),
    ];
    if loader_id > 0 {
        params.push(("modLoaderType", loader_id.to_string()));
    }
    let path = format!("/mods/{}/files", cf_mod_id);
    let payload: CfListResponse<CfFileData> = cf_get_json(state, &path, &params).await?;
    Ok(payload
        .data
        .iter()
        .filter(|f| f.file_name.to_lowercase().ends_with(".jar"))
        .map(|f| map_cf_file_to_version(f, &loader))
        .collect())
}

pub async fn get_curseforge_mod_details(
    state: &AppState,
    cf_mod_id: u64,
    minecraft_version: String,
    loader: String,
) -> Result<ModrinthProjectDetails, String> {
    validate_minecraft_version(&minecraft_version)?;
    let mod_resp: CfSingleResponse<CfModData> =
        cf_get_json(state, &format!("/mods/{}", cf_mod_id), &[]).await?;
    let mod_data = mod_resp.data;

    let body = match cf_get_json::<CfSingleResponse<String>>(
        state,
        &format!("/mods/{}/description", cf_mod_id),
        &[],
    )
    .await
    {
        Ok(desc) => strip_html_to_text(&desc.data),
        Err(_) => mod_data.summary.clone(),
    };

    let loader_id = cf_loader_id(&loader);
    let mut file_params = vec![
        ("gameVersion", minecraft_version.clone()),
        ("pageSize", "30".to_string()),
    ];
    if loader_id > 0 {
        file_params.push(("modLoaderType", loader_id.to_string()));
    }
    let raw_files: Vec<CfFileData> = cf_get_json::<CfListResponse<CfFileData>>(
        state,
        &format!("/mods/{}/files", cf_mod_id),
        &file_params,
    )
    .await
    .map(|r| {
        r.data
            .into_iter()
            .filter(|f| f.file_name.to_lowercase().ends_with(".jar"))
            .collect()
    })
    .unwrap_or_default();

    // Resolve up to 8 required dependencies (`relation_type == 3`) from latest compatible file
    let mut dependencies: Vec<ModrinthDependencyInfo> = Vec::new();
    if let Some(latest_file) = raw_files
        .iter()
        .find(|f| f.release_type == 1)
        .or_else(|| raw_files.first())
    {
        let mut seen_deps = HashSet::new();
        for dep in latest_file
            .dependencies
            .iter()
            .filter(|d| d.relation_type == 3)
            .take(8)
        {
            if !seen_deps.insert(dep.mod_id) {
                continue;
            }
            let Ok(dep_mod) = cf_get_json::<CfSingleResponse<CfModData>>(
                state,
                &format!("/mods/{}", dep.mod_id),
                &[],
            )
            .await
            else {
                continue;
            };
            let dep_files = fetch_curseforge_mod_files(
                state,
                dep.mod_id,
                minecraft_version.clone(),
                loader.clone(),
            )
            .await
            .unwrap_or_default();
            let dep_file = dep_files
                .iter()
                .find(|v| v.version_type == "release")
                .or_else(|| dep_files.first())
                .and_then(|v| {
                    v.files.first().map(|f| ModrinthDownloadFile {
                        project_id: format!("cf:{}", dep.mod_id),
                        title: dep_mod.data.name.clone(),
                        version_id: v.id.clone(),
                        version_number: v.version_number.clone(),
                        file_name: f.file_name.clone(),
                        url: f.url.clone(),
                        size: f.size,
                        client_side: "optional".to_string(),
                        server_side: "optional".to_string(),
                        loader: loader.clone(),
                        source: "curseforge".to_string(),
                    })
                });
            dependencies.push(ModrinthDependencyInfo {
                project_id: format!("cf:{}", dep.mod_id),
                title: dep_mod.data.name,
                dependency_type: "required".to_string(),
                icon_url: dep_mod
                    .data
                    .logo
                    .as_ref()
                    .and_then(|l| l.thumbnail_url.clone().or_else(|| l.url.clone())),
                file: dep_file,
            });
        }
    }

    let gallery = mod_data
        .screenshots
        .into_iter()
        .filter_map(|s| {
            let url = s.url.or(s.thumbnail_url)?;
            Some(ModrinthGalleryItem {
                url,
                title: s.title,
                description: s.description,
            })
        })
        .collect();

    let versions = raw_files
        .iter()
        .map(|f| map_cf_file_to_version(f, &loader))
        .collect();

    let website_url = mod_data
        .links
        .and_then(|l| l.website_url)
        .or_else(|| Some(format!("https://www.curseforge.com/minecraft/mc-mods/{}", mod_data.slug)));

    Ok(ModrinthProjectDetails {
        project_id: format!("cf:{}", mod_data.id),
        slug: mod_data.slug,
        title: mod_data.name,
        description: mod_data.summary,
        body,
        icon_url: mod_data
            .logo
            .as_ref()
            .and_then(|l| l.thumbnail_url.clone().or_else(|| l.url.clone())),
        downloads: mod_data.download_count.max(0.0) as u64,
        categories: mod_data.categories.into_iter().map(|c| c.name).collect(),
        client_side: "optional".to_string(),
        server_side: "optional".to_string(),
        gallery,
        versions,
        dependencies,
        source: "curseforge".to_string(),
        website_url,
    })
}

pub async fn fetch_curseforge_icons(
    state: &AppState,
    cf_ids: &[u64],
) -> std::collections::HashMap<String, String> {
    let mut icons = std::collections::HashMap::new();
    for cf_id in cf_ids.iter().take(40) {
        if let Ok(resp) =
            cf_get_json::<CfSingleResponse<CfModData>>(state, &format!("/mods/{}", cf_id), &[]).await
        {
            if let Some(url) = resp
                .data
                .logo
                .as_ref()
                .and_then(|l| l.thumbnail_url.clone().or_else(|| l.url.clone()))
            {
                if !url.is_empty() {
                    icons.insert(format!("cf:{}", cf_id), url);
                }
            }
        }
    }
    icons
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_loaders_to_curseforge_enums() {
        assert_eq!(cf_loader_id("forge"), 1);
        assert_eq!(cf_loader_id("Fabric"), 4);
        assert_eq!(cf_loader_id("quilt"), 5);
        assert_eq!(cf_loader_id("neoforge"), 6);
        assert_eq!(cf_loader_id("unknown"), 0);
    }

    #[test]
    fn builds_fallback_forgecdn_url_when_missing() {
        assert_eq!(
            resolve_cf_download_url(9882487, "jei-1.20.1 forge+15.jar", None),
            "https://edge.forgecdn.net/files/9882/487/jei-1.20.1%20forge%2B15.jar"
        );
        assert_eq!(
            resolve_cf_download_url(
                1234567,
                "mod.jar",
                Some("https://edge.forgecdn.net/files/1234/567/mod.jar")
            ),
            "https://edge.forgecdn.net/files/1234/567/mod.jar"
        );
    }

    #[test]
    fn parses_curseforge_mod_and_file_payloads() {
        let mod_json = r#"{
            "id": 238222,
            "slug": "jei",
            "name": "Just Enough Items (JEI)",
            "summary": "Item and recipe viewing mod",
            "downloadCount": 663326123.0,
            "authors": [{"name": "mezz"}],
            "logo": {"thumbnailUrl": "https://media.forgecdn.net/avatars/thumbnails/1/2/jei.png"},
            "categories": [{"name": "Utility"}],
            "links": {"websiteUrl": "https://www.curseforge.com/minecraft/mc-mods/jei"}
        }"#;
        let mod_data: CfModData = serde_json::from_str(mod_json).unwrap();
        let hit = map_cf_mod_to_hit(mod_data, "1.20.1");
        assert_eq!(hit.project_id, "cf:238222");
        assert_eq!(hit.source, "curseforge");
        assert_eq!(hit.author, "mezz");
        assert_eq!(hit.downloads, 663326123);
        assert_eq!(
            hit.website_url.as_deref(),
            Some("https://www.curseforge.com/minecraft/mc-mods/jei")
        );

        let file_json = r#"{
            "id": 9882487,
            "displayName": "jei-1.20.1-forge-15.75.0.244",
            "fileName": "jei-1.20.1-forge-15.75.0.244.jar",
            "releaseType": 1,
            "fileLength": 1412345,
            "downloadUrl": null,
            "gameVersions": ["1.20.1", "Forge"],
            "dependencies": [{"modId": 306612, "relationType": 3}]
        }"#;
        let file_data: CfFileData = serde_json::from_str(file_json).unwrap();
        let ver = map_cf_file_to_version(&file_data, "forge");
        assert_eq!(ver.id, "9882487");
        assert_eq!(ver.version_type, "release");
        assert_eq!(
            ver.files[0].url,
            "https://edge.forgecdn.net/files/9882/487/jei-1.20.1-forge-15.75.0.244.jar"
        );
    }
}
