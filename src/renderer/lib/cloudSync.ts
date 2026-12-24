import { z } from 'zod';
import {
  listModpackFolders,
  materializeSharedServer,
  restoreModpackFolders,
  setDiscordRpcClientId,
  setDiscordRpcEnabled,
  syncGithubAppData,
  syncModpackCustomMods,
  type GithubSyncAction,
  type ModpackFolderRecord,
} from './minecraftApi';
import {
  useAppPreferencesStore,
  useGithubAccountStore,
  useServersStore,
  useUIStore,
  type AppPreferences,
} from './store';
import {
  LogLevelSchema,
  ServerTypeSchema,
  type LogEntry,
  type ServerConfig,
  type Theme,
} from './types';
import { isTauri } from '@tauri-apps/api/core';

export const SYNC_BASELINE_KEY = 'shulkersync-github-sync-baseline';

const SyncThemeSchema = z.object({
  mode: z.enum(['dark', 'light', 'system']),
  accentColor: z.string(),
  compactMode: z.boolean(),
  animations: z.boolean(),
  reduceMotion: z.boolean(),
});

const SyncPreferencesSchema = z
  .object({
    minimizeToTray: z.boolean().optional(),
    autoStartServers: z.boolean().optional(),
    checkForUpdates: z.boolean().optional(),
    anonymousUsage: z.boolean().optional(),
    serverEventsNotifications: z.boolean().optional(),
    backupNotifications: z.boolean().optional(),
    syncNotifications: z.boolean().optional(),
    updateNotifications: z.boolean().optional(),
    cleanOldLogs: z.boolean().optional(),
    compressBackups: z.boolean().optional(),
    debugLogging: z.boolean().optional(),
    showDevtools: z.boolean().optional(),
  })
  .optional();

const SyncDiscordRpcSchema = z
  .object({
    enabled: z.boolean(),
    clientId: z.string(),
  })
  .optional();

const SyncServerSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    type: ServerTypeSchema.catch('vanilla'),
    version: z.string().default('1.21.1'),
    serverJar: z.string().optional().default('server.jar'),
    serverDir: z.string().default(''),
    java: z.record(z.unknown()).optional().default({}),
    memory: z
      .object({
        min: z.string().default('1G'),
        max: z.string().default('2G'),
      })
      .passthrough()
      .optional()
      .default({ min: '1G', max: '2G' }),
    network: z.record(z.unknown()).optional().default({}),
    git: z.record(z.unknown()).optional().default({}),
    backups: z.record(z.unknown()).optional().default({}),
  })
  .passthrough();

const SyncLogEntrySchema = z
  .object({
    id: z.string().default(''),
    serverId: z.string().optional(),
    timestamp: z.union([z.string(), z.date()]).default(() => new Date().toISOString()),
    level: LogLevelSchema.catch('info'),
    message: z.string().default(''),
    source: z.string().optional().nullable(),
    thread: z.string().optional().nullable(),
  })
  .passthrough();

const SyncModpackSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().optional().nullable(),
    minecraftVersion: z.string().default('1.21.1'),
    loader: z.string().default('fabric'),
    loaderVersion: z.string().default(''),
    path: z.string().default(''),
    icon: z.string().optional().nullable(),
    iconDataUrl: z.string().optional().nullable(),
    createdAt: z.string().default(() => new Date().toISOString()),
    mods: z
      .array(
        z
          .object({
            projectId: z.string().optional().nullable(),
            title: z.string().default(''),
            versionId: z.string().optional().nullable(),
            versionNumber: z.string().default(''),
            fileName: z.string().default(''),
            url: z.string().optional().nullable(),
            size: z.number().default(0),
            clientSide: z.string().optional().nullable(),
            serverSide: z.string().optional().nullable(),
            loader: z.string().optional().nullable(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();

const GithubSyncSnapshotSchema = z
  .object({
    schemaVersion: z.number().int().min(1).default(1),
    theme: SyncThemeSchema.optional().default({
      mode: 'system',
      accentColor: 'monochrome',
      compactMode: false,
      animations: true,
      reduceMotion: false,
    }),
    preferences: SyncPreferencesSchema,
    discordRpc: SyncDiscordRpcSchema,
    servers: z.array(SyncServerSchema).default([]),
    logs: z.record(z.array(SyncLogEntrySchema)).optional().default({}),
    modpacks: z.array(SyncModpackSchema).optional().default([]),
  })
  .passthrough();

export interface GithubSyncSnapshot {
  schemaVersion: number;
  theme: Theme;
  preferences?: Partial<AppPreferences>;
  discordRpc?: { enabled: boolean; clientId: string };
  servers: ServerConfig[];
  logs: Record<string, LogEntry[]>;
  modpacks: ModpackFolderRecord[];
}

export function parseSyncSnapshot(data: unknown): GithubSyncSnapshot {
  const parsed = GithubSyncSnapshotSchema.parse(data);
  const logs = Object.fromEntries(
    Object.entries(parsed.logs).map(([serverId, entries]) => [
      serverId,
      entries.map(entry => ({
        ...entry,
        serverId: entry.serverId || serverId,
        source: entry.source ?? undefined,
        thread: entry.thread ?? undefined,
        timestamp:
          entry.timestamp instanceof Date ? entry.timestamp : new Date(entry.timestamp),
      })),
    ]),
  );
  return {
    schemaVersion: parsed.schemaVersion,
    theme: parsed.theme,
    preferences: parsed.preferences,
    discordRpc: parsed.discordRpc,
    servers: parsed.servers as unknown as ServerConfig[],
    logs,
    modpacks: parsed.modpacks as unknown as ModpackFolderRecord[],
  };
}

export async function createGithubSyncSnapshot(): Promise<GithubSyncSnapshot> {
  const serverState = useServersStore.getState();
  const uiState = useUIStore.getState();
  const prefsState = useAppPreferencesStore.getState();
  const ghState = useGithubAccountStore.getState();

  const servers = Object.values(serverState.servers).map(server => ({
    ...server,
    git: { ...server.git, credentials: undefined },
    network: {
      ...server.network,
      rcon: server.network.rcon ? { ...server.network.rcon, password: '' } : undefined,
      domainAccess: server.network.domainAccess
        ? { ...server.network.domainAccess, duckdnsToken: '' }
        : undefined,
    },
    backups: {
      ...server.backups,
      s3: server.backups.s3
        ? { ...server.backups.s3, accessKey: '', secretKey: '' }
        : undefined,
    },
  }));

  let modpacks = isTauri() ? await listModpackFolders().catch(() => []) : [];
  // Ensure any local custom (non-Modrinth) .jar mods are uploaded to the user's GitHub Vault before syncing
  if (isTauri() && ghState.authMode === 'github' && ghState.repository?.fullName) {
    const repoFull = ghState.repository.fullName;
    const syncedPacks: ModpackFolderRecord[] = [];
    for (const pack of modpacks) {
      const hasUnsyncedCustom = pack.mods.some(m => !m.url || m.url.trim() === '');
      if (hasUnsyncedCustom) {
        const updated = await syncModpackCustomMods(pack.id, repoFull).catch(() => pack);
        syncedPacks.push(updated);
      } else {
        syncedPacks.push(pack);
      }
    }
    modpacks = syncedPacks;
  }

  return {
    schemaVersion: 2,
    theme: uiState.theme,
    preferences: prefsState.preferences,
    discordRpc: {
      enabled: ghState.discordRpcEnabled,
      clientId: ghState.discordClientId,
    },
    servers,
    // Keep volatile console logs out of cloud app-data snapshots to prevent constant false sync conflicts
    logs: {},
    modpacks,
  };
}

function preserveLocalMachineFields(
  incoming: ServerConfig,
  current?: ServerConfig,
): ServerConfig {
  return {
    ...incoming,
    // Keep this PC's local directory & Java binary path if this server already exists locally
    serverDir: current?.serverDir || incoming.serverDir,
    java: {
      ...incoming.java,
      path: current?.java?.path,
      autoDetect: current ? current.java.autoDetect : true,
    },
    git: {
      ...incoming.git,
      credentials: current?.git?.credentials,
    },
    network: {
      ...incoming.network,
      rcon: incoming.network.rcon
        ? {
            ...incoming.network.rcon,
            password: current?.network?.rcon?.password ?? '',
          }
        : undefined,
      domainAccess: incoming.network.domainAccess
        ? {
            ...incoming.network.domainAccess,
            duckdnsToken: current?.network?.domainAccess?.duckdnsToken ?? incoming.network.domainAccess.duckdnsToken ?? '',
          }
        : current?.network?.domainAccess,
    },
    backups: {
      ...incoming.backups,
      s3: incoming.backups.s3
        ? {
            ...incoming.backups.s3,
            accessKey: current?.backups?.s3?.accessKey ?? '',
            secretKey: current?.backups?.s3?.secretKey ?? '',
          }
        : undefined,
    },
  };
}

let isApplyingSnapshot = false;

export async function applyGithubSyncSnapshot(snapshot: GithubSyncSnapshot): Promise<void> {
  isApplyingSnapshot = true;
  try {
    // 1. Apply UI theme & appearance
    useUIStore.getState().setTheme(snapshot.theme);

    // 2. Apply full app preferences (General, Notifications, Backups, Console, Updates)
    if (snapshot.preferences) {
      useAppPreferencesStore.getState().setPreferences(snapshot.preferences);
    }

    // 3. Apply Discord RPC preferences
    if (snapshot.discordRpc) {
      useGithubAccountStore.getState().setDiscordRpcEnabled(snapshot.discordRpc.enabled);
      useGithubAccountStore.getState().setDiscordClientId(snapshot.discordRpc.clientId);
      if (isTauri()) {
        void setDiscordRpcEnabled(snapshot.discordRpc.enabled).catch(() => {});
        if (snapshot.discordRpc.clientId) {
          void setDiscordRpcClientId(snapshot.discordRpc.clientId).catch(() => {});
        }
      }
    }

    // 4. Restore modpack folders
    if (isTauri() && snapshot.modpacks.length > 0) {
      await restoreModpackFolders(snapshot.modpacks).catch(() => {});
    }

    // 5. Union-merge servers (never wipe unsynced local servers) and materialize any new cross-PC servers into Rust backend
    const currentServers = useServersStore.getState().servers;
    const mergedById: Record<string, ServerConfig> = { ...currentServers };
    for (const incoming of snapshot.servers) {
      mergedById[incoming.id] = preserveLocalMachineFields(incoming, currentServers[incoming.id]);
    }
    const mergedServers = Object.values(mergedById);
    useServersStore.getState().setServers(mergedServers);
    if (snapshot.logs && Object.keys(snapshot.logs).length > 0) {
      useServersStore.getState().setLogs(snapshot.logs);
    }

    if (isTauri()) {
      for (const srv of mergedServers) {
        if (!currentServers[srv.id]) {
          // New server synced from another PC: materialize its local folder, pull git repo & register in Rust
          void materializeSharedServer({
            ...srv,
            serverDir: `Shared/${srv.sharedOwner || 'synced'}/${srv.name}`,
          })
            .then(mat => {
              useServersStore.getState().updateServer(srv.id, {
                serverDir: mat.serverDir,
                serverJar: mat.serverJar || srv.serverJar,
              });
            })
            .catch(() => {});
        }
      }
    }
  } finally {
    window.setTimeout(() => {
      isApplyingSnapshot = false;
    }, 300);
  }
}

let syncInFlight: Promise<{ action: string; snapshot: GithubSyncSnapshot } | null> | null = null;

export async function runCloudSync(
  action: GithubSyncAction,
): Promise<{ action: string; snapshot: GithubSyncSnapshot } | null> {
  const { authMode, repository, setLastSync } = useGithubAccountStore.getState();
  if (!isTauri() || authMode !== 'github' || !repository) return null;

  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const localSnapshot = action === 'pull' ? undefined : await createGithubSyncSnapshot();
    const baseline = localStorage.getItem(SYNC_BASELINE_KEY) ?? undefined;
    const result = await syncGithubAppData(repository.fullName, action, localSnapshot, baseline);
    const snapshot = parseSyncSnapshot(result.data);
    if (result.action === 'pulled') {
      await applyGithubSyncSnapshot(snapshot);
    }
    localStorage.setItem(SYNC_BASELINE_KEY, JSON.stringify(snapshot));
    setLastSync(new Date().toISOString(), result.action);
    return { action: result.action, snapshot };
  })();

  try {
    return await syncInFlight;
  } finally {
    syncInFlight = null;
  }
}

/**
 * Starts automatic cross-PC cloud sync:
 * - Pulls/syncs on app startup if GitHub vault is connected
 * - Debounces automatic push (4s) whenever settings, theme, Discord RPC, or servers change
 */
export function initAutoCloudSync(): () => void {
  if (!isTauri()) return () => {};

  let pushTimer: number | null = null;

  const scheduleAutoSync = () => {
    if (isApplyingSnapshot) return;
    const { authMode, repository } = useGithubAccountStore.getState();
    if (authMode !== 'github' || !repository) return;
    if (pushTimer !== null) window.clearTimeout(pushTimer);
    pushTimer = window.setTimeout(() => {
      pushTimer = null;
      void runCloudSync('sync').catch(() => {});
    }, 4000);
  };

  // Initial sync shortly after launch so a second PC immediately pulls latest servers & settings
  const bootTimer = window.setTimeout(() => {
    const { authMode, repository } = useGithubAccountStore.getState();
    if (authMode === 'github' && repository) {
      void runCloudSync('sync').catch(() => {});
    }
  }, 1500);

  const unsubPrefs = useAppPreferencesStore.subscribe(scheduleAutoSync);
  const unsubUI = useUIStore.subscribe((state, prev) => {
    if (state.theme !== prev.theme) scheduleAutoSync();
  });
  const unsubServers = useServersStore.subscribe((state, prev) => {
    if (state.servers !== prev.servers) scheduleAutoSync();
  });
  const unsubGh = useGithubAccountStore.subscribe((state, prev) => {
    if (
      state.discordRpcEnabled !== prev.discordRpcEnabled ||
      state.discordClientId !== prev.discordClientId
    ) {
      scheduleAutoSync();
    }
  });

  return () => {
    window.clearTimeout(bootTimer);
    if (pushTimer !== null) window.clearTimeout(pushTimer);
    unsubPrefs();
    unsubUI();
    unsubServers();
    unsubGh();
  };
}
