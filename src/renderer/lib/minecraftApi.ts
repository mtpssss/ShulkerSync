import { invoke } from '@tauri-apps/api/core';
import type { GithubRepository, GithubUser, JavaInstallation, ServerConfig, ServerType } from './types';

export type ModrinthSide = 'required' | 'optional' | 'unsupported';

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
}

export interface ModpackFolderRecord {
  id: string;
  name: string;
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
  }>;
  createdAt: string;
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

export const connectGithub = (token: string) =>
  invoke<GithubUser>('github_connect_cmd', { token });

export const getGithubUser = () =>
  invoke<GithubUser>('github_get_user_cmd');

export const disconnectGithub = () =>
  invoke<void>('github_disconnect_cmd');

export const listGithubRepositories = () =>
  invoke<GithubRepository[]>('github_list_repositories_cmd');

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

export const searchModrinthMods = (query: string, minecraftVersion: string, loader: string) =>
  invoke<ModrinthProjectHit[]>('search_modrinth_mods_cmd', { query, minecraftVersion, loader });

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

export const updateServer = (config: ServerConfig) =>
  invoke<void>('update_server', { config });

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

export async function getLatestCompatibleMod(
  project: ModrinthProjectHit,
  minecraftVersion: string,
  loader: string
): Promise<ModrinthModSelection> {
  const versions = await fetchModrinthProjectVersions(project.projectId, minecraftVersion, loader);
  const version = versions.find(candidate =>
    candidate.versionType === 'release' &&
    candidate.gameVersions.includes(minecraftVersion) &&
    candidate.loaders.includes(loader)
  ) ?? versions.find(candidate =>
    candidate.gameVersions.includes(minecraftVersion) &&
    candidate.loaders.includes(loader)
  );

  if (!version) {
    throw new Error(`No ${loader} version for Minecraft ${minecraftVersion} is available.`);
  }

  const file = version.files.find(candidate => candidate.primary) ??
    version.files.find(candidate => candidate.fileName.toLowerCase().endsWith('.jar'));

  if (!file || !file.fileName.toLowerCase().endsWith('.jar')) {
    throw new Error('Modrinth did not provide a compatible JAR file for this mod.');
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
  };
}
