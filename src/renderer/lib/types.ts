import { z } from 'zod';

// ========================================
// Zod Schemas (Validation)
// ========================================

export const ServerTypeSchema = z.enum([
  'vanilla',
  'forge',
  'fabric',
  'neoforge',
  'quilt',
  'paper',
  'spigot',
  'purpur',
  'custom',
]);

export const ServerStateSchema = z.enum([
  'stopped',
  'starting',
  'running',
  'stopping',
  'error',
  'syncing',
  'updating',
  'backing_up',
  'restoring',
]);

export const SyncStatusSchema = z.enum([
  'idle',
  'syncing',
  'success',
  'error',
  'conflict',
]);

export const LogLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);

export const BackupTypeSchema = z.enum(['full', 'incremental', 'world_only', 'config_only']);

export const BackupStatusSchema = z.enum(['pending', 'running', 'completed', 'failed']);

export const NotificationTypeSchema = z.enum(['success', 'error', 'warning', 'info']);

// ========================================
// Core Types
// ========================================

export type ServerType = z.infer<typeof ServerTypeSchema>;
export type ServerState = z.infer<typeof ServerStateSchema>;
export type SyncStatus = z.infer<typeof SyncStatusSchema>;
export type LogLevel = z.infer<typeof LogLevelSchema>;
export type BackupType = z.infer<typeof BackupTypeSchema>;
export type BackupStatus = z.infer<typeof BackupStatusSchema>;
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export interface GitCredentials {
  username: string;
  token: string;
}

export interface GithubUser {
  login: string;
  avatarUrl: string;
  htmlUrl: string;
}

export interface GithubRepository {
  fullName: string;
  name: string;
  owner: string;
  private: boolean;
  htmlUrl: string;
  defaultBranch: string;
  permission: string;
}

export type AuthMode = 'github' | 'guest' | null;

export interface ServerAclPermissions {
  canStartStop: boolean;
  canSyncWorld: boolean;
  canEditConfigMods: boolean;
  canViewLogs: boolean;
}

export interface UserSocialProfile {
  login: string;
  avatarUrl: string;
  htmlUrl: string;
  discordTag?: string | null;
  telegramTag?: string | null;
  updatedAt?: string | null;
}

export interface FriendRecord {
  username: string;
  avatarUrl: string;
  htmlUrl: string;
  discordTag?: string | null;
  telegramTag?: string | null;
  addedAt: string;
  status?: 'pending' | 'accepted' | string | null;
  serverPermissions: Record<string, ServerAclPermissions>;
}

export interface SharedServerRecord {
  serverId: string;
  serverName: string;
  owner: string;
  repositoryFullName: string;
  minecraftVersion: string;
  loader: string;
  gitBranch?: string;
  permissions: ServerAclPermissions;
  updatedAt: string;
}

export interface StorageRepoInitResult {
  repository: GithubRepository;
  profile: UserSocialProfile;
  friends: FriendRecord[];
  initializedFiles: string[];
}

export interface AclUpdateResult {
  collaboratorAction: string;
  aclWritten: boolean;
  repositoryFullName: string;
}

export interface DiscordRpcStatus {
  enabled: boolean;
  connected: boolean;
  clientId: string;
  discordUsername?: string | null;
  activeServer?: string | null;
  details?: string | null;
  state?: string | null;
  lastError?: string | null;
}

export interface SystemMemoryInfo {
  totalMb: number;
  availableMb: number;
  usedMb?: number;
  totalGb: number;
  recommendedMaxGb: number;
  hostname?: string;
  osName?: string;
  cpuBrand?: string;
  cpuCores?: number;
  cpuUsagePct?: number;
}

export interface GitFileStatus {
  path: string;
  status: string;
  staged: boolean;
}

export interface JavaInstallation {
  path: string;
  version: string;
  vendor: string;
  architecture: 'x64' | 'arm64';
  isDefault: boolean;
}

export interface ModpackInfo {
  id: string;
  name: string;
  version: string;
  mcVersion: string;
  loader: ServerType;
  loaderVersion: string;
  url: string;
  icon?: string;
  description?: string;
  author?: string;
}

export interface PluginInfo {
  name: string;
  version: string;
  description: string;
  author: string;
  website?: string;
  enabled: boolean;
  fileSize: number;
  lastModified: Date;
  updateAvailable?: boolean;
  latestVersion?: string;
}

export interface ModInfo extends PluginInfo {
  loader: ServerType;
  dependencies?: string[];
  clientSide?: boolean;
  serverSide?: boolean;
}

export interface WorldInfo {
  name: string;
  path: string;
  size: number;
  lastModified: Date;
  seed?: string;
  version?: string;
  gameMode?: string;
  difficulty?: string;
  playerCount?: number;
  icon?: string; // base64 encoded
}

export interface PlayerInfo {
  name: string;
  uuid: string;
  firstJoin: Date;
  lastSeen: Date;
  playTime: number; // ticks
  online: boolean;
  ip?: string;
  location?: string;
  gamemode?: string;
  health?: number;
  food?: number;
}

export interface ServerMetrics {
  timestamp: Date;
  memoryUsed: number;
  memoryMax: number;
  cpuUsage: number;
  tps: number;
  playerCount: number;
  entities: number;
  tileEntities: number;
  chunksLoaded: number;
}

export interface BackupInfo {
  id: string;
  serverId: string;
  name: string;
  type: BackupType;
  status: BackupStatus;
  path: string;
  size: number;
  worlds: string[];
  startedAt: Date;
  completedAt?: Date;
  error?: string;
  metadata?: Record<string, unknown>;
}

export interface ScheduledTask {
  id: string;
  serverId: string;
  type: 'backup' | 'restart' | 'command' | 'sync';
  cron: string; // cron expression
  enabled: boolean;
  config: Record<string, unknown>;
  lastRun?: Date;
  nextRun?: Date;
  runCount: number;
}

export interface RCONConfig {
  enabled: boolean;
  host: string;
  port: number;
  password: string;
  timeout: number;
}

export type DomainAccessMode = 'local' | 'playit' | 'duckdns';

export interface DomainAccessConfig {
  mode: DomainAccessMode;
  duckdnsDomain?: string;
  duckdnsIp?: string;
  duckdnsToken?: string;
  autoUpnp?: boolean;
  publicAddress?: string;
}

export interface ServerTunnelStatus {
  serverId: string;
  mode: DomainAccessMode;
  running: boolean;
  publicAddress?: string | null;
  claimUrl?: string | null;
  upnpMapped?: boolean;
  lastMessage?: string | null;
  lastError?: string | null;
}

export interface ServerNetwork {
  port: number;
  queryPort?: number;
  rcon?: RCONConfig;
  enableQuery: boolean;
  enableRcon: boolean;
  maxPlayers: number;
  motd: string;
  onlineMode: boolean;
  forceGamemode: boolean;
  allowFlight: boolean;
  viewDistance: number;
  simulationDistance: number;
  domainAccess?: DomainAccessConfig;
}

// ========================================
// Main Server Config
// ========================================

export interface ServerConfig {
  id: string;
  name: string;
  description?: string;
  icon?: string; // base64 or path
  type: ServerType;
  version: string; // Minecraft version
  loaderVersion?: string; // Forge/Fabric version
  java: JavaConfig;
  memory: MemoryConfig;
  jvmArgs: string[];
  serverJar: string;
  serverDir: string;
  network: ServerNetwork;
  git: GitConfig;
  backups: BackupConfig;
  scheduling: ScheduledTask[];
  mods: ModConfig[];
  plugins: PluginConfig[];
  worlds: WorldConfig[];
  properties: Record<string, string>;
  createdAt: Date;
  updatedAt: Date;
  tags: string[];
  favorite: boolean;
  sharedOwner?: string;
  sharedRepository?: string;
  aclPermissions?: ServerAclPermissions;
}

export interface JavaConfig {
  path?: string; // custom path, auto-detect if empty
  version: string; // required version (17, 21, etc.)
  autoDetect: boolean;
  allowDownload: boolean;
}

export interface MemoryConfig {
  min: string; // e.g., "1G"
  max: string; // e.g., "4G"
  unit: 'G' | 'M';
}

export interface GitConfig {
  enabled: boolean;
  repoUrl?: string;
  branch: string;
  credentials?: GitCredentials;
  autoSync: boolean;
  syncInterval: number; // seconds
  syncOnStart: boolean;
  syncOnStop: boolean;
  syncOnChange: boolean;
  ignoredPaths: string[];
  commitMessageTemplate: string;
}

export interface BackupConfig {
  enabled: boolean;
  directory: string;
  maxBackups: number;
  maxAgeDays: number;
  compression: boolean;
  includeWorlds: boolean;
  includeConfigs: boolean;
  includePlugins: boolean;
  includeMods: boolean;
  schedule?: string; // cron
  s3?: S3Config;
}

export interface S3Config {
  enabled: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  pathPrefix: string;
}

export interface ModConfig {
  name: string;
  enabled: boolean;
  version: string;
  fileName: string;
  url?: string;
  loader: ServerType;
  clientSide: boolean;
  serverSide: boolean;
}

export interface PluginConfig {
  name: string;
  enabled: boolean;
  version: string;
  fileName: string;
  url?: string;
}

export interface WorldConfig {
  name: string;
  enabled: boolean;
  generator?: string;
  seed?: string;
  gameMode?: string;
  difficulty?: string;
  allowCommands?: boolean;
  pvp?: boolean;
}

// ========================================
// Runtime State
// ========================================

export interface ServerStatus {
  id: string;
  state: ServerState;
  pid?: number;
  startTime?: Date;
  metrics?: ServerMetrics;
  players: PlayerInfo[];
  playersOnline?: number;
  maxPlayers?: number;
  memoryUsageMb?: number;
  cpuUsage?: number;
  uptimeSecs?: number;
  tps?: number;
  lastSync?: Date;
  syncStatus: SyncStatus;
  syncError?: string;
  lastBackup?: Date;
  nextScheduledBackup?: Date;
  error?: string;
  lastExitCode?: number | null;
  crashReason?: string | null;
  crashDetails?: string[] | null;
}

export interface InventorySlotItem {
  slot: number;
  id: string;
  displayName: string;
  count: number;
}

export interface ServerPlayerRecord {
  username: string;
  uuid?: string | null;
  online: boolean;
  isOp: boolean;
  isBanned: boolean;
  banReason?: string | null;
  health?: number | null;
  maxHealth: number;
  food?: number | null;
  xpLevel?: number | null;
  gamemode?: string | null;
  lastSeen?: string | null;
  inventory: InventorySlotItem[];
}

export interface ServerFileEntry {
  name: string;
  relativePath: string;
  isDir: boolean;
  size: number;
  modifiedAt?: string | null;
}

export interface ModpackDiskModEntry {
  fileName: string;
  baseFileName: string;
  enabled: boolean;
  size: number;
  projectId?: string | null;
  title: string;
  versionNumber: string;
  loader: string;
  serverSide: string;
  onDisk: boolean;
  source?: string;
}

export interface JavaVerificationResult {
  valid: boolean;
  resolvedPath: string;
  version: string;
  major?: number | null;
  vendor: string;
  architecture: string;
  requiredMajor?: number | null;
  compatible: boolean;
  message: string;
}

export interface CrashFixAction {
  id: string;
  label: string;
  description: string;
  kind: 'accept_eula' | 'install_java' | 'switch_port' | 'disable_mod' | 'increase_ram' | string;
  value?: string | null;
}

export interface ServerAutopilotConfig {
  autoRestartOnCrash: boolean;
  maxCrashRestarts: number;
  scheduledRestartHours: number;
  backupBeforeRestart: boolean;
  warnPlayersBeforeRestart: boolean;
}

export interface GithubDeviceFlowStart {
  clientId: string;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface GithubDevicePollResult {
  status: 'pending' | 'slow_down' | 'expired' | 'denied' | 'authorized' | string;
  user?: GithubUser | null;
  interval?: number | null;
  message?: string | null;
}

export interface LogEntry {
  id: string;
  serverId: string;
  timestamp: Date;
  level: LogLevel;
  message: string;
  source?: string;
  thread?: string;
}

export interface ConsoleCommand {
  id: string;
  serverId: string;
  command: string;
  timestamp: Date;
  response?: string;
}

// ========================================
// UI State
// ========================================

export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  message?: string;
  duration?: number;
  read?: boolean;
  action?: {
    label: string;
    onClick: () => void;
  };
  createdAt: Date;
}

export interface ModalState {
  isOpen: boolean;
  type?: string;
  data?: unknown;
}

export interface SidebarState {
  collapsed: boolean;
  width: number;
}

export interface Theme {
  mode: 'light' | 'dark' | 'system';
  accentColor: string;
  compactMode: boolean;
  animations: boolean;
  reduceMotion: boolean;
}

export interface KeyboardShortcut {
  key: string;
  modifiers: ('ctrl' | 'shift' | 'alt' | 'meta')[];
  action: string;
  description: string;
}

// ========================================
// API Types (Tauri Commands)
// ========================================

export interface CreateServerRequest {
  config: Omit<ServerConfig, 'id' | 'createdAt' | 'updatedAt'>;
}

export interface UpdateServerRequest {
  id: string;
  config: Partial<ServerConfig>;
}

export interface ServerActionRequest {
  serverId: string;
}

export interface SyncRequest {
  serverId: string;
  direction: 'pull' | 'push';
  force?: boolean;
}

export interface BackupRequest {
  serverId: string;
  type: BackupType;
  name?: string;
}

export interface RestoreRequest {
  serverId: string;
  backupId: string;
}

export interface CommandRequest {
  serverId: string;
  command: string;
}

export interface DownloadRequest {
  url: string;
  targetPath: string;
  progressCallback?: (progress: number) => void;
}

export interface JavaSearchResult {
  installations: JavaInstallation[];
  recommended?: JavaInstallation;
}

export interface ModpackSearchResult {
  modpacks: ModpackInfo[];
  total: number;
  page: number;
  pageSize: number;
}

export interface VersionManifest {
  latest: {
    release: string;
    snapshot: string;
  };
  versions: Array<{
    id: string;
    type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha';
    url: string;
    time: string;
    releaseTime: string;
    sha1?: string;
    complianceLevel?: number;
  }>;
}

export interface LoaderVersion {
  loader: ServerType;
  versions: string[];
  recommended?: string;
  latest?: string;
}

// ========================================
// Events (Tauri Events)
// ========================================

export interface ServerLogEvent {
  serverId: string;
  entry: LogEntry;
}

export interface ServerStatusEvent {
  serverId: string;
  status: ServerStatus;
}

export interface ServerMetricsEvent {
  serverId: string;
  metrics: ServerMetrics;
}

export interface SyncStatusEvent {
  serverId: string;
  status: SyncStatus;
  message?: string;
  progress?: number;
}

export interface BackupProgressEvent {
  serverId: string;
  backupId: string;
  progress: number;
  status: BackupStatus;
  message?: string;
}

export interface NotificationEvent {
  notification: Notification;
}

// ========================================
// Constants
// ========================================

export const SERVER_TYPE_LABELS: Record<ServerType, string> = {
  vanilla: 'Vanilla',
  forge: 'Forge',
  fabric: 'Fabric',
  neoforge: 'NeoForge',
  quilt: 'Quilt',
  paper: 'Paper',
  spigot: 'Spigot',
  purpur: 'Purpur',
  custom: 'Custom',
};

export const SERVER_TYPE_DESCRIPTIONS: Record<ServerType, string> = {
  vanilla: 'Official Minecraft server',
  forge: 'Modding API for Minecraft',
  fabric: 'Lightweight modding toolchain',
  neoforge: 'Community-driven Forge fork',
  quilt: 'Fabric fork with focus on stability',
  paper: 'High-performance Spigot fork',
  spigot: 'Optimized CraftBukkit fork',
  purpur: 'Paper fork with more features',
  custom: 'Custom server jar',
};

export const SERVER_STATE_LABELS: Record<ServerState, string> = {
  stopped: 'Stopped',
  starting: 'Starting...',
  running: 'Running',
  stopping: 'Stopping...',
  error: 'Error',
  syncing: 'Syncing...',
  updating: 'Updating...',
  backing_up: 'Backing up...',
  restoring: 'Restoring...',
};

export const SYNC_STATUS_LABELS: Record<SyncStatus, string> = {
  idle: 'Idle',
  syncing: 'Syncing...',
  success: 'Synced',
  error: 'Error',
  conflict: 'Conflict',
};

export const LOG_LEVEL_COLORS: Record<LogLevel, string> = {
  debug: 'text-blue-400',
  info: 'text-gray-300',
  warn: 'text-yellow-400',
  error: 'text-red-400',
};

export const LOG_LEVEL_ICONS: Record<LogLevel, string> = {
  debug: '🔍',
  info: 'ℹ️',
  warn: '⚠️',
  error: '❌',
};

// Default configurations
export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
  min: '1G',
  max: '4G',
  unit: 'G',
};

export const DEFAULT_GIT_CONFIG: GitConfig = {
  enabled: false,
  branch: 'main',
  autoSync: true,
  syncInterval: 300,
  syncOnStart: true,
  syncOnStop: true,
  syncOnChange: true,
  ignoredPaths: [
    'logs/*',
    'crash-reports/*',
    '*.log',
    '*.pid',
    '*.lock',
    '.DS_Store',
    'Thumbs.db',
  ],
  commitMessageTemplate: 'Auto-sync: {{timestamp}} - {{serverName}}',
};

export const DEFAULT_BACKUP_CONFIG: BackupConfig = {
  enabled: true,
  directory: './backups',
  maxBackups: 10,
  maxAgeDays: 30,
  compression: true,
  includeWorlds: true,
  includeConfigs: true,
  includePlugins: true,
  includeMods: true,
};

export const DEFAULT_NETWORK_CONFIG: ServerNetwork = {
  port: 25565,
  enableQuery: false,
  enableRcon: false,
  maxPlayers: 20,
  motd: 'A Minecraft Server',
  onlineMode: true,
  forceGamemode: false,
  allowFlight: false,
  viewDistance: 10,
  simulationDistance: 10,
  domainAccess: {
    mode: 'local',
    duckdnsDomain: '',
    duckdnsIp: '',
    duckdnsToken: '',
    autoUpnp: true,
    publicAddress: '',
  },
};

export const DEFAULT_JAVA_CONFIG: JavaConfig = {
  version: '17',
  autoDetect: true,
  allowDownload: true,
};

export const MINECRAFT_VERSIONS = [
  '1.21.4', '1.21.3', '1.21.2', '1.21.1', '1.21',
  '1.20.6', '1.20.5', '1.20.4', '1.20.3', '1.20.2', '1.20.1', '1.20',
  '1.19.4', '1.19.3', '1.19.2', '1.19.1', '1.19',
  '1.18.2', '1.18.1', '1.18',
  '1.17.1', '1.17',
  '1.16.5', '1.16.4', '1.16.3', '1.16.2', '1.16.1', '1.16',
  '1.15.2', '1.15.1', '1.15',
  '1.14.4', '1.14.3', '1.14.2', '1.14.1', '1.14',
  '1.13.2', '1.13.1', '1.13',
  '1.12.2',
];

export const JAVA_VERSIONS = ['25', '21', '17', '11', '8'];

export function requiredJavaMajorForMc(mcVersion: string): string {
  const nums = mcVersion
    .split(/[^\d]+/)
    .filter(Boolean)
    .map(n => Number.parseInt(n, 10));
  if (nums.length >= 1 && nums[0] >= 26) return '25';
  if (nums.length >= 3 && nums[0] === 1 && (nums[1] > 20 || (nums[1] === 20 && nums[2] >= 5))) {
    return '21';
  }
  if (nums.length >= 2 && nums[0] === 1 && nums[1] > 20) return '21';
  if (nums.length >= 2 && nums[0] === 1 && nums[1] >= 17) return '17';
  return '8';
}

export const JAVA_VERSION_INFO: Record<string, { label: string; mcRange: string }> = {
  '25': { label: 'Java 25 LTS', mcRange: 'MC 26.1+ (Latest)' },
  '21': { label: 'Java 21 LTS', mcRange: 'MC 1.20.5–1.21.x' },
  '17': { label: 'Java 17 LTS', mcRange: 'MC 1.17–1.20.4' },
  '11': { label: 'Java 11 LTS', mcRange: 'Legacy 1.16 / Tools' },
  '8': { label: 'Java 8 LTS', mcRange: 'MC 1.7.10–1.16.5' },
};

export const SERVER_TYPE_JAVA_REQUIREMENTS: Record<ServerType, string> = {
  vanilla: '17',
  forge: '17',
  fabric: '17',
  neoforge: '21',
  quilt: '17',
  paper: '17',
  spigot: '17',
  purpur: '17',
  custom: '17',
};