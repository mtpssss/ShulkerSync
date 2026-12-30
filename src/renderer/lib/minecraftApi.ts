import { invoke } from '@tauri-apps/api/core';
import type {
  AclUpdateResult,
  BackupInfo,
  CrashFixAction,
  DiscordRpcStatus,
  FriendRecord,
  GithubDeviceFlowStart,
  GithubDevicePollResult,
  GithubRepository,
  GithubUser,
  JavaInstallation,
  JavaVerificationResult,
  ModpackDiskModEntry,
  ServerAclPermissions,
  ServerAutopilotConfig,
  ServerConfig,
  ServerFileEntry,
  ServerPlayerRecord,
  ServerType,
  SharedServerRecord,
  StorageRepoInitResult,
  SystemMemoryInfo,
  UserSocialProfile,
} from './types';

export type ModrinthSide = 'required' | 'optional' | 'unsupported';
export type ModSource = 'modrinth' | 'curseforge' | 'vault' | 'custom';

export function inferModSource(mod: {
  source?: string | null;
  projectId?: string | null;
  url?: string | null;
}): ModSource {
  const s = (mod.source || '').trim().toLowerCase();
  if (s === 'modrinth' || s === 'curseforge' || s === 'vault' || s === 'custom') {
    return s;
  }
  const pid = mod.projectId || '';
  const url = mod.url || '';
  if (pid.startsWith('cf:') || url.includes('forgecdn.net')) return 'curseforge';
  if (url.startsWith('gh-vault://')) return 'vault';
  if (pid.startsWith('custom:') || !url) return 'custom';
  return 'modrinth';
}

export interface ModrinthProjectHit {
  projectId: string;
  title: string;
  description: string;
  author: string;
  iconUrl?: string;
  downloads: number;
  clientSide: ModrinthSide;
  serverSide: ModrinthSide;
  versions: string[];
  categories: string[];
  source?: ModSource;
  websiteUrl?: string | null;
}

export interface ModrinthFile {
  url: string;
  fileName: string;
  size: number;
  primary: boolean;
}

export interface ModrinthProjectVersion {
  id: string;
  versionNumber: string;
  versionType: string;
  gameVersions: string[];
  loaders: string[];
  files: ModrinthFile[];
}

export interface ModrinthModSelection {
  projectId: string;
  title: string;
  versionId: string;
  versionNumber: string;
  fileName: string;
  url: string;
  size: number;
  clientSide: ModrinthSide;
  serverSide: ModrinthSide;
  loader: ServerType;
  source?: ModSource;
}

export interface DetectedLauncherInstance {
  launcher: string;
  instanceName: string;
  instancePath: string;
  minecraftDir: string;
  modsDir: string;
  minecraftVersion?: string | null;
  loader?: string | null;
  loaderVersion?: string | null;
  modCount: number;
  hasMmcPack: boolean;
}

export interface LinkedLauncherInfo {
  launcher: string;
  instanceName: string;
  instancePath: string;
  minecraftDir: string;
  modsDir: string;
  autoSync: boolean;
  syncConfigs: boolean;
  lastSyncedAt?: string | null;
}

export interface LauncherSyncResult {
  direction: 'push' | 'pull';
  copied: number;
  removed: number;
  unchanged: number;
  configsCopied: number;
  totalMods: number;
  modsDir: string;
  message: string;
}

export interface ClientModPurgeResult {
  removedCount: number;
  removedNames: string[];
  removedFiles: string[];
}

export interface ModpackFolderRecord {
  id: string;
  name: string;
  description?: string | null;
  minecraftVersion: string;
  loader: string;
  loaderVersion: string;
  path: string;
  icon?: string;
  mods: Array<{
    projectId: string;
    title: string;
    versionId: string;
    versionNumber: string;
    fileName: string;
    url?: string;
    size: number;
    clientSide?: ModrinthSide;
    serverSide?: ModrinthSide;
    loader?: string;
    source?: ModSource;
  }>;
  linkedLauncher?: LinkedLauncherInfo | null;
  createdAt: string;
}

export interface ModrinthGalleryItem {
  url: string;
  title?: string | null;
  description?: string | null;
}

export interface ModrinthDependencyInfo {
  projectId: string;
  title: string;
  dependencyType: string;
  iconUrl?: string | null;
  file?: ModrinthModSelection | null;
}

export interface ModrinthProjectDetails {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  iconUrl?: string | null;
  downloads: number;
  categories: string[];
  clientSide: string;
  serverSide: string;
  gallery: ModrinthGalleryItem[];
  versions: ModrinthProjectVersion[];
  dependencies: ModrinthDependencyInfo[];
  source?: ModSource;
  websiteUrl?: string | null;
}

export const listModpackFolders = () =>
  invoke<ModpackFolderRecord[]>('list_modpack_folders_cmd');

export const createModpackFolder = (
  name: string,
  minecraftVersion: string,
  loader: string,
  loaderVersion: string,
  icon?: number[],
) =>
  invoke<ModpackFolderRecord>('create_modpack_folder_cmd', {
    name,
    minecraftVersion,
    loader,
    loaderVersion,
    files: [],
    icon: icon ?? null,
  });

export const updateModpackFolder = (packId: string, files: ModrinthModSelection[]) =>
  invoke<ModpackFolderRecord>('update_modpack_folder_cmd', { packId, files });

export const restoreModpackFolders = (packs: ModpackFolderRecord[]) =>
  invoke<ModpackFolderRecord[]>('restore_modpack_folders_cmd', { packs });

export type GithubSyncAction = 'pull' | 'push' | 'sync';

export interface GithubSyncResult {
  action: 'pulled' | 'pushed' | 'unchanged';
  data: unknown;
}

export const setAuthMode = (guestMode: boolean) =>
  invoke<boolean>('set_auth_mode_cmd', { guestMode });

export const setServerAcl = (serverId: string, permissions: ServerAclPermissions | null) =>
  invoke<void>('set_server_acl_cmd', { serverId, permissions });

export const connectGithub = (token: string) =>
  invoke<GithubUser>('github_connect_cmd', { token });

export const getGithubUser = () =>
  invoke<GithubUser>('github_get_user_cmd');

export const disconnectGithub = () =>
  invoke<void>('github_disconnect_cmd');

export const listGithubRepositories = () =>
  invoke<GithubRepository[]>('github_list_repositories_cmd');

export const validateAndInitStorageRepo = (repositoryFullName: string) =>
  invoke<StorageRepoInitResult>('github_validate_and_init_storage_repo_cmd', { repositoryFullName });

export const loadGithubProfile = (repositoryFullName: string) =>
  invoke<UserSocialProfile>('github_load_profile_cmd', { repositoryFullName });

export const saveGithubProfile = (
  repositoryFullName: string,
  discordTag: string | null,
  telegramTag: string | null,
) =>
  invoke<UserSocialProfile>('github_save_profile_cmd', {
    repositoryFullName,
    discordTag,
    telegramTag,
  });

export const lookupGithubUser = (username: string) =>
  invoke<FriendRecord>('github_lookup_user_cmd', { username });

export const loadGithubFriends = (repositoryFullName: string) =>
  invoke<FriendRecord[]>('github_load_friends_cmd', { repositoryFullName });

export interface IncomingFriendRequest {
  invitationId?: number | null;
  fromUsername: string;
  avatarUrl: string;
  htmlUrl: string;
  repositoryFullName: string;
  createdAt: string;
}

export interface MaterializedServerResult {
  id: string;
  serverDir: string;
  serverJar: string;
  synced: boolean;
  message: string;
}

export const saveGithubFriends = (repositoryFullName: string, friends: FriendRecord[]) =>
  invoke<FriendRecord[]>('github_save_friends_cmd', { repositoryFullName, friends });

export const sendGithubFriendRequest = (repositoryFullName: string, targetUsername: string) =>
  invoke<FriendRecord>('github_send_friend_request_cmd', { repositoryFullName, targetUsername });

export const listIncomingFriendRequests = (repositoryFullName: string) =>
  invoke<IncomingFriendRequest[]>('github_list_incoming_friend_requests_cmd', {
    repositoryFullName,
  });

export const acceptGithubFriendRequest = (
  repositoryFullName: string,
  request: IncomingFriendRequest,
) =>
  invoke<FriendRecord[]>('github_accept_friend_request_cmd', {
    repositoryFullName,
    request,
  });

export const declineGithubFriendRequest = (invitationId?: number | null) =>
  invoke<void>('github_decline_friend_request_cmd', { invitationId: invitationId ?? null });

export const materializeSharedServer = (config: ServerConfig) =>
  invoke<MaterializedServerResult>('materialize_shared_server_cmd', {
    config,
    sharedOwner: config.sharedOwner ?? null,
  });

export interface ApplyModpackResult {
  copied: number;
  skippedClientOnly: number;
  skippedNames: string[];
  removedClientOnly?: number;
  removedNames?: string[];
  replacedStale?: number;
}

export const applyModpackToServer = (
  packId: string,
  serverId: string,
  cleanExisting = true,
) =>
  invoke<ApplyModpackResult>('apply_modpack_to_server_cmd', {
    packId,
    serverId,
    cleanExisting,
  });

export const cleanServerClientMods = (serverId: string) =>
  invoke<ClientModPurgeResult>('clean_server_client_mods_cmd', { serverId });

export const detectLauncherInstances = (extraRoots?: string[]) =>
  invoke<DetectedLauncherInstance[]>('detect_launcher_instances_cmd', {
    extraRoots: extraRoots ?? null,
  });

export const inspectLauncherInstance = (path: string) =>
  invoke<DetectedLauncherInstance>('inspect_launcher_instance_cmd', { path });

export const linkModpackLauncher = (params: {
  packId: string;
  targetPath: string;
  launcherOverride?: string | null;
  autoSync?: boolean;
  syncConfigs?: boolean;
}) =>
  invoke<ModpackFolderRecord>('link_modpack_launcher_cmd', {
    packId: params.packId,
    targetPath: params.targetPath,
    launcherOverride: params.launcherOverride ?? null,
    autoSync: params.autoSync ?? true,
    syncConfigs: params.syncConfigs ?? false,
  });

export const unlinkModpackLauncher = (packId: string) =>
  invoke<ModpackFolderRecord>('unlink_modpack_launcher_cmd', { packId });

export const syncModpackToLauncher = (packId: string) =>
  invoke<[ModpackFolderRecord, LauncherSyncResult]>('sync_modpack_to_launcher_cmd', { packId });

export const pullModpackFromLauncher = (packId: string) =>
  invoke<[ModpackFolderRecord, LauncherSyncResult]>('pull_modpack_from_launcher_cmd', { packId });

export const createModpackFromLauncher = (params: {
  instancePath: string;
  customName?: string | null;
  autoSync?: boolean;
}) =>
  invoke<[ModpackFolderRecord, LauncherSyncResult]>('create_modpack_from_launcher_cmd', {
    instancePath: params.instancePath,
    customName: params.customName ?? null,
    autoSync: params.autoSync ?? true,
  });

export interface CustomModUploadPayload {
  fileName: string;
  bytes: number[];
}

export const uploadCustomModpackMods = (
  packId: string,
  files: CustomModUploadPayload[],
  repositoryFullName?: string | null,
) =>
  invoke<ModpackFolderRecord>('upload_custom_modpack_mods_cmd', {
    packId,
    files,
    repositoryFullName: repositoryFullName ?? null,
  });

export const scanModpackMods = (packId: string) =>
  invoke<ModpackFolderRecord>('scan_modpack_mods_cmd', { packId });

export const syncModpackCustomMods = (packId: string, repositoryFullName: string) =>
  invoke<ModpackFolderRecord>('sync_modpack_custom_mods_cmd', { packId, repositoryFullName });

export const updateServerFriendAcl = (params: {
  serverRepoFullName: string;
  serverId: string;
  serverName: string;
  minecraftVersion: string;
  loader: string;
  friendUsername: string;
  permissions: ServerAclPermissions;
}) =>
  invoke<AclUpdateResult>('github_update_server_friend_acl_cmd', params);

export const discoverSharedServers = () =>
  invoke<SharedServerRecord[]>('github_discover_shared_servers_cmd');

export const getSystemMemory = () =>
  invoke<SystemMemoryInfo>('get_system_memory_cmd');

export const getDiscordRpcStatus = () =>
  invoke<DiscordRpcStatus>('discord_rpc_status_cmd');

export const setDiscordRpcEnabled = (enabled: boolean) =>
  invoke<DiscordRpcStatus>('discord_rpc_set_enabled_cmd', { enabled });

export const setDiscordRpcClientId = (clientId: string) =>
  invoke<DiscordRpcStatus>('discord_rpc_set_client_id_cmd', { clientId });

export const setDiscordRpcPresence = (details: string, stateText?: string | null) =>
  invoke<void>('discord_rpc_set_presence_cmd', { details, stateText: stateText ?? null });

export const reconnectDiscordRpc = () =>
  invoke<DiscordRpcStatus>('discord_rpc_reconnect_cmd');

export const manualSyncServer = (serverId: string, direction: 'pull' | 'push') =>
  invoke<string>('manual_sync_cmd', { serverId, direction });

export const getServerGitStatus = (serverId: string) =>
  invoke<Array<{ path: string; status: string; staged: boolean }>>('get_git_status_cmd', { serverId });

export const syncGithubAppData = (
  repositoryFullName: string,
  action: GithubSyncAction,
  payload?: unknown,
  baseline?: string,
) =>
  invoke<GithubSyncResult>('github_sync_app_data_cmd', {
    repositoryFullName,
    action,
    payload: payload ?? null,
    baseline: baseline ?? null,
  });

export const openExternalUrl = (url: string) =>
  invoke<void>('open_external_url_cmd', { url });

export const detectJavaInstallations = () =>
  invoke<JavaInstallation[]>('detect_java_cmd');

export const downloadJava = (version: string) =>
  invoke<string>('download_java_cmd', { version });

export const verifyJavaRuntime = (params?: {
  serverId?: string | null;
  javaPath?: string | null;
  mcVersion?: string | null;
}) =>
  invoke<JavaVerificationResult>('verify_java_runtime_cmd', {
    serverId: params?.serverId ?? null,
    javaPath: params?.javaPath ?? null,
    mcVersion: params?.mcVersion ?? null,
  });

export const createServerBackup = (serverId: string, backup: BackupInfo) =>
  invoke<BackupInfo>('create_backup_cmd', { serverId, backup });

export const listServerBackups = (serverId: string) =>
  invoke<BackupInfo[]>('list_backups_cmd', { serverId });

export const restoreServerBackup = (serverId: string, backupId: string) =>
  invoke<void>('restore_backup_cmd', { serverId, backupId });

export const deleteServerBackup = (serverId: string, backupId: string) =>
  invoke<void>('delete_backup_cmd', { serverId, backupId });

export const getCrashFixes = (serverId: string) =>
  invoke<CrashFixAction[]>('get_crash_fixes_cmd', { serverId });

export const applyCrashFix = (serverId: string, kind: string, value?: string | null) =>
  invoke<string>('apply_crash_fix_cmd', {
    serverId,
    kind,
    value: value ?? null,
  });

export const getServerAutopilot = (serverId: string) =>
  invoke<ServerAutopilotConfig>('get_server_autopilot_cmd', { serverId });

export const saveServerAutopilot = (serverId: string, config: ServerAutopilotConfig) =>
  invoke<ServerAutopilotConfig>('save_server_autopilot_cmd', { serverId, config });

export interface MinecraftVersionsResult {
  versions: string[];
  source: 'live' | 'cached' | 'fallback';
  warning?: string;
}

const MINECRAFT_VERSION_CACHE_KEY = 'shulkersync-minecraft-releases';
const MINECRAFT_VERSION_CACHE_TTL = 12 * 60 * 60 * 1000;
export const FALLBACK_MINECRAFT_VERSIONS = [
  '1.21.8', '1.21.7', '1.21.6', '1.21.5', '1.21.4', '1.21.1',
  '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5',
  '1.12.2', '1.8.9',
];

interface CachedMinecraftVersions {
  versions: string[];
  savedAt: number;
}

function readCachedMinecraftVersions(): CachedMinecraftVersions | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(MINECRAFT_VERSION_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as Partial<CachedMinecraftVersions>;
    if (
      !Array.isArray(cached.versions) ||
      !cached.versions.every(version => typeof version === 'string') ||
      typeof cached.savedAt !== 'number'
    ) return null;
    return { versions: cached.versions, savedAt: cached.savedAt };
  } catch (error) {
    console.warn('Could not read the cached Minecraft release list:', error);
    return null;
  }
}

export async function fetchMinecraftVersions(): Promise<MinecraftVersionsResult> {
  const cached = readCachedMinecraftVersions();
  try {
    const versions = await invoke<string[]>('fetch_minecraft_versions_cmd');
    if (!versions.length) throw new Error('The official release list was empty.');
    const value = { versions, savedAt: Date.now() };
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(MINECRAFT_VERSION_CACHE_KEY, JSON.stringify(value));
      } catch (error) {
        console.warn('Could not cache the Minecraft release list:', error);
      }
    }
    return { versions, source: 'live' };
  } catch (error) {
    const message = `Could not reach Mojang's release list (${String(error)}).`;
    if (cached?.versions.length) {
      const age = Date.now() - cached.savedAt;
      const freshness = age <= MINECRAFT_VERSION_CACHE_TTL ? 'cached' : 'saved';
      return {
        versions: cached.versions,
        source: 'cached',
        warning: `${message} Showing the ${freshness} release list instead.`,
      };
    }
    return {
      versions: FALLBACK_MINECRAFT_VERSIONS,
      source: 'fallback',
      warning: `${message} Showing a built-in list of popular releases.`,
    };
  }
}

export const fetchCoreVersions = (minecraftVersion: string, loader: string) =>
  invoke<string[]>('fetch_core_versions_cmd', { minecraftVersion, loader });

export const suggestServerDirectory = (name: string) =>
  invoke<string>('suggest_server_directory_cmd', { name });

export const searchModrinthMods = (
  query: string,
  minecraftVersion: string,
  loader: string,
  options?: {
    category?: string;
    side?: string;
    sort?: string;
    offset?: number;
    limit?: number;
  },
) =>
  invoke<ModrinthProjectHit[]>('search_modrinth_mods_cmd', {
    query,
    minecraftVersion,
    loader,
    category: options?.category ?? null,
    side: options?.side ?? null,
    sort: options?.sort ?? null,
    offset: options?.offset ?? 0,
    limit: options?.limit ?? 60,
  });

export const getModrinthProjectDetails = (
  projectId: string,
  minecraftVersion: string,
  loader: string,
) =>
  projectId.startsWith('cf:')
    ? invoke<ModrinthProjectDetails>('get_curseforge_mod_details_cmd', {
        projectId,
        minecraftVersion,
        loader,
      })
    : invoke<ModrinthProjectDetails>('get_modrinth_project_details_cmd', {
        projectId,
        minecraftVersion,
        loader,
      });

export const searchCurseForgeMods = (
  query: string,
  minecraftVersion: string,
  loader: string,
  options?: {
    category?: string;
    sort?: string;
    offset?: number;
    limit?: number;
  },
) =>
  invoke<ModrinthProjectHit[]>('search_curseforge_mods_cmd', {
    query,
    minecraftVersion,
    loader,
    category: options?.category ?? null,
    sort: options?.sort ?? null,
    offset: options?.offset ?? 0,
    limit: options?.limit ?? 50,
  });

export const fetchCurseForgeModFiles = (
  projectId: string,
  minecraftVersion: string,
  loader: string,
) =>
  invoke<ModrinthProjectVersion[]>('fetch_curseforge_mod_files_cmd', {
    projectId,
    minecraftVersion,
    loader,
  });

export const getCurseForgeModDetails = (
  projectId: string,
  minecraftVersion: string,
  loader: string,
) =>
  invoke<ModrinthProjectDetails>('get_curseforge_mod_details_cmd', {
    projectId,
    minecraftVersion,
    loader,
  });

export const setCurseForgeApiKey = (apiKey: string | null) =>
  invoke<boolean>('set_curseforge_api_key_cmd', { apiKey });

export const getCurseForgeApiKeyStatus = () =>
  invoke<boolean>('get_curseforge_api_key_status_cmd');

export const updateModpackMetadata = (
  packId: string,
  name: string,
  description?: string | null,
  icon?: number[] | null,
) =>
  invoke<ModpackFolderRecord>('update_modpack_metadata_cmd', {
    packId,
    name,
    description: description ?? null,
    icon: icon ?? null,
  });

export const duplicateModpack = (packId: string) =>
  invoke<ModpackFolderRecord>('duplicate_modpack_cmd', { packId });

export const deleteModpack = (packId: string) =>
  invoke<void>('delete_modpack_cmd', { packId });

export const fetchModrinthProjectVersions = (
  projectId: string,
  minecraftVersion: string,
  loader: string
) =>
  invoke<ModrinthProjectVersion[]>('fetch_modrinth_project_versions_cmd', {
    projectId,
    minecraftVersion,
    loader,
  });

export const createServer = (
  config: ServerConfig,
  files: ModrinthModSelection[],
  serverIcon?: number[],
) => invoke<string>('create_server', { config, files, serverIcon: serverIcon ?? null });

export const updateServer = (config: ServerConfig, serverIcon?: number[]) =>
  invoke<void>('update_server', { config, serverIcon: serverIcon ?? null });

export const deleteServer = (serverId: string) =>
  invoke<void>('delete_server', { serverId });

export const startServer = (serverId: string) =>
  invoke<void>('start_server_cmd', { serverId });

export const stopServer = (serverId: string) =>
  invoke<void>('stop_server_cmd', { serverId });

export const restartServer = (serverId: string) =>
  invoke<void>('restart_server_cmd', { serverId });

export const sendServerCommand = (serverId: string, command: string) =>
  invoke<void>('send_command_cmd', { serverId, command });

export const openLocalFolder = (path: string) =>
  invoke<void>('open_folder_cmd', { path });

export const listServerFiles = (serverId: string, relativePath?: string) =>
  invoke<ServerFileEntry[]>('list_server_files_cmd', {
    serverId,
    relativePath: relativePath ?? null,
  });

export const acceptServerEula = (serverId: string) =>
  invoke<boolean>('accept_server_eula_cmd', { serverId });

export const checkServerEula = (serverId: string) =>
  invoke<boolean>('check_server_eula_cmd', { serverId });

export const duplicateServer = (serverId: string, newName?: string) =>
  invoke<Record<string, unknown>>('duplicate_server_cmd', {
    serverId,
    newName: newName ?? null,
  });

export const readServerProperties = (serverId: string) =>
  invoke<Record<string, string>>('read_server_properties_cmd', { serverId });

export const saveServerProperties = (
  serverId: string,
  properties: Record<string, string>,
) => invoke<Record<string, unknown>>('save_server_properties_cmd', { serverId, properties });

export const getServerPlayers = (serverId: string) =>
  invoke<ServerPlayerRecord[]>('get_server_players_cmd', { serverId });

export const inspectServerPlayer = (serverId: string, username: string) =>
  invoke<ServerPlayerRecord>('inspect_player_cmd', { serverId, username });

export type PlayerActionType =
  | 'kick'
  | 'ban'
  | 'pardon'
  | 'op'
  | 'deop'
  | 'heal'
  | 'feed'
  | 'damage'
  | 'hunger_drain'
  | 'gamemode'
  | 'xp_add'
  | 'xp_set'
  | 'pm'
  | 'kill'
  | 'tp'
  | 'effect_give'
  | 'effect_clear'
  | 'custom'
  | 'clear_inventory';

export const runPlayerAction = (params: {
  serverId: string;
  username: string;
  action: PlayerActionType;
  value?: string | null;
  reason?: string | null;
}) =>
  invoke<string>('player_action_cmd', {
    serverId: params.serverId,
    username: params.username,
    action: params.action,
    value: params.value ?? null,
    reason: params.reason ?? null,
  });

export const listModpackModsDisk = (packId: string) =>
  invoke<ModpackDiskModEntry[]>('list_modpack_mods_disk_cmd', { packId });

export const toggleModpackMod = (
  packId: string,
  fileName: string,
  enabled: boolean,
) => invoke<ModpackDiskModEntry[]>('toggle_modpack_mod_cmd', { packId, fileName, enabled });

export const removeModpackMod = (packId: string, fileName: string) =>
  invoke<ModpackFolderRecord>('remove_modpack_mod_cmd', { packId, fileName });

export const saveModpackManifestFile = (filePath: string, content: string) =>
  invoke<string>('save_modpack_manifest_file_cmd', { filePath, content });

export interface SharedModpackShare {
  shareId: string;
  fromUsername: string;
  fromAvatarUrl: string;
  toUsername: string;
  sharedAt: string;
  message?: string | null;
  manifest: Record<string, unknown>;
  sourceRepo: string;
}

export const shareModpackWithFriend = (
  repositoryFullName: string,
  targetUsername: string,
  manifest: unknown,
  message?: string | null,
) =>
  invoke<SharedModpackShare>('github_share_modpack_cmd', {
    repositoryFullName,
    targetUsername,
    manifest,
    message: message ?? null,
  });

export const listIncomingSharedModpacks = (repositoryFullName: string) =>
  invoke<SharedModpackShare[]>('github_list_incoming_shared_modpacks_cmd', {
    repositoryFullName,
  });

export const respondSharedModpack = (
  repositoryFullName: string,
  shareId: string,
  decision: 'accepted' | 'declined',
) =>
  invoke<void>('github_respond_shared_modpack_cmd', {
    repositoryFullName,
    shareId,
    decision,
  });

export const fetchModrinthProjectIcons = (projectIds: string[]) =>
  invoke<Record<string, string>>('fetch_modrinth_project_icons_cmd', { projectIds });

export interface DuckDnsUpdateResult {
  ok: boolean;
  fullDomain: string;
  publicIp?: string | null;
  status: string;
  upnpMessage?: string | null;
}

export const testDuckDns = (params: {
  domain: string;
  currentIp?: string | null;
  token?: string | null;
  port: number;
  autoUpnp: boolean;
}) =>
  invoke<DuckDnsUpdateResult>('test_duckdns_cmd', {
    domain: params.domain,
    currentIp: params.currentIp ?? null,
    token: params.token ?? null,
    port: params.port,
    autoUpnp: params.autoUpnp,
  });

export const startServerTunnel = (params: {
  serverId: string;
  mode: 'local' | 'playit' | 'duckdns';
  domain?: string | null;
  currentIp?: string | null;
  token?: string | null;
  port: number;
  autoUpnp?: boolean;
}) =>
  invoke<import('./types').ServerTunnelStatus>('start_server_tunnel_cmd', {
    serverId: params.serverId,
    mode: params.mode,
    domain: params.domain ?? null,
    currentIp: params.currentIp ?? null,
    token: params.token ?? null,
    port: params.port,
    autoUpnp: params.autoUpnp ?? true,
  });

export const stopServerTunnel = (serverId: string) =>
  invoke<void>('stop_server_tunnel_cmd', { serverId });

export const getServerTunnelStatuses = () =>
  invoke<Record<string, import('./types').ServerTunnelStatus>>('get_server_tunnel_statuses_cmd');

export interface AppUpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  msiDownloadUrl?: string | null;
  msiFileName?: string | null;
  msiSize: number;
}

export interface AppUpdateProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
}

export const checkAppUpdate = () =>
  invoke<AppUpdateInfo>('check_app_update_cmd');

export const installAppUpdate = (downloadUrl: string, fileName: string) =>
  invoke<void>('install_app_update_cmd', { downloadUrl, fileName });

export const getGithubOAuthClientId = () =>
  invoke<string | null>('github_get_oauth_client_id_cmd');

export const setGithubOAuthClientId = (clientId: string | null) =>
  invoke<string | null>('github_set_oauth_client_id_cmd', { clientId });

export const startGithubDeviceFlow = (clientId?: string | null) =>
  invoke<GithubDeviceFlowStart>('github_start_device_flow_cmd', {
    clientId: clientId ?? null,
  });

export const pollGithubDeviceFlow = (clientId: string, deviceCode: string) =>
  invoke<GithubDevicePollResult>('github_poll_device_flow_cmd', {
    clientId,
    deviceCode,
  });

export const createPrivateVaultRepo = (name: string) =>
  invoke<StorageRepoInitResult>('github_create_private_repo_cmd', { name });

export async function getLatestCompatibleMod(
  project: ModrinthProjectHit,
  minecraftVersion: string,
  loader: string
): Promise<ModrinthModSelection> {
  const isCurseForge =
    project.source === 'curseforge' || project.projectId.startsWith('cf:');

  const versions = isCurseForge
    ? await fetchCurseForgeModFiles(project.projectId, minecraftVersion, loader)
    : await fetchModrinthProjectVersions(project.projectId, minecraftVersion, loader);

  const version = isCurseForge
    ? (versions.find(candidate => candidate.versionType === 'release') ?? versions[0])
    : (versions.find(candidate =>
        candidate.versionType === 'release' &&
        candidate.gameVersions.includes(minecraftVersion) &&
        candidate.loaders.includes(loader)
      ) ?? versions.find(candidate =>
        candidate.gameVersions.includes(minecraftVersion) &&
        candidate.loaders.includes(loader)
      ));

  if (!version) {
    throw new Error(`No ${loader} version for Minecraft ${minecraftVersion} is available.`);
  }

  const file = version.files.find(candidate => candidate.primary) ??
    version.files.find(candidate => candidate.fileName.toLowerCase().endsWith('.jar'));

  if (!file || !file.fileName.toLowerCase().endsWith('.jar')) {
    throw new Error(
      `${isCurseForge ? 'CurseForge' : 'Modrinth'} did not provide a compatible JAR file for this mod.`,
    );
  }

  return {
    projectId: project.projectId,
    title: project.title,
    versionId: version.id,
    versionNumber: version.versionNumber,
    fileName: file.fileName,
    url: file.url,
    size: file.size,
    clientSide: project.clientSide,
    serverSide: project.serverSide,
    loader: loader as ServerType,
    source: isCurseForge ? 'curseforge' : 'modrinth',
  };
}
