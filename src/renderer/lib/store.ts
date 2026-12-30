import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type {
  ServerConfig,
  ServerStatus,
  LogEntry,
  Notification,
  Theme,
  SidebarState,
  ModalState,
  BackupInfo,
  ScheduledTask,
  PlayerInfo,
  ServerMetrics,
  ModpackInfo,
  JavaInstallation,
  GithubUser,
  GithubRepository,
  AuthMode,
  UserSocialProfile,
  FriendRecord,
  SharedServerRecord,
} from './types';
import type { IncomingFriendRequest } from './minecraftApi';
import { generateId } from './utils';

// ========================================
// Servers Store
// ========================================

interface ServersState {
  servers: Record<string, ServerConfig>;
  statuses: Record<string, ServerStatus>;
  logs: Record<string, LogEntry[]>;
  selectedServerId: string | null;
  expandedServers: Set<string>;
  loading: boolean;
  error: string | null;

  // Actions
  setServers: (servers: ServerConfig[]) => void;
  addServer: (server: ServerConfig) => void;
  updateServer: (id: string, updates: Partial<ServerConfig>) => void;
  deleteServer: (id: string) => void;
  selectServer: (id: string | null) => void;
  toggleExpanded: (id: string) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;

  // Status
  updateStatus: (id: string, status: Partial<ServerStatus>) => void;
  setStatus: (id: string, status: ServerStatus) => void;

  // Logs
  addLog: (log: LogEntry) => void;
  addLogs: (serverId: string, logs: LogEntry[]) => void;
  setLogs: (logs: Record<string, LogEntry[]>) => void;
  clearLogs: (serverId: string) => void;
  setMaxLogs: (max: number) => void;
  maxLogs: number;
}

const MAX_LOGS_DEFAULT = 1000;

export const useServersStore = create<ServersState>()(
  persist(
    (set) => ({
      servers: {},
      statuses: {},
      logs: {},
      selectedServerId: null,
      expandedServers: new Set(),
      loading: false,
      error: null,
      maxLogs: MAX_LOGS_DEFAULT,

      setServers: (servers) =>
        set({ servers: Object.fromEntries(servers.map(s => [s.id, s])) }),

      addServer: (server) =>
        set(state => ({
          servers: { ...state.servers, [server.id]: server },
        })),

      updateServer: (id, updates) =>
        set(state => ({
          servers: {
            ...state.servers,
            [id]: { ...state.servers[id], ...updates, updatedAt: new Date() },
          },
        })),

      deleteServer: (id) =>
        set(state => {
          const { [id]: _, ...rest } = state.servers;
          const { [id]: __, ...restStatus } = state.statuses;
          const { [id]: ___, ...restLogs } = state.logs;
          const expanded = new Set(state.expandedServers);
          expanded.delete(id);
          return {
            servers: rest,
            statuses: restStatus,
            logs: restLogs,
            expandedServers: expanded,
            selectedServerId: state.selectedServerId === id ? null : state.selectedServerId,
          };
        }),

      selectServer: (id) => set({ selectedServerId: id }),

      toggleExpanded: (id) =>
        set(state => {
          const expanded = new Set(state.expandedServers);
          if (expanded.has(id)) expanded.delete(id);
          else expanded.add(id);
          return { expandedServers: expanded };
        }),

      setLoading: (loading) => set({ loading }),
      setError: (error) => set({ error }),

      updateStatus: (id, status) =>
        set(state => ({
          statuses: {
            ...state.statuses,
            [id]: { ...state.statuses[id], ...status },
          },
        })),

      setStatus: (id, status) =>
        set(state => ({
          statuses: { ...state.statuses, [id]: status },
        })),

      addLog: (log) =>
        set(state => {
          const serverLogs = state.logs[log.serverId] || [];
          const newLogs = [log, ...serverLogs].slice(0, state.maxLogs);
          return { logs: { ...state.logs, [log.serverId]: newLogs } };
        }),

      addLogs: (serverId, logs) =>
        set(state => {
          const existing = state.logs[serverId] || [];
          const combined = [...logs, ...existing].slice(0, state.maxLogs);
          return { logs: { ...state.logs, [serverId]: combined } };
        }),

      setLogs: (logs) => set({ logs }),

      clearLogs: (serverId) =>
        set(state => {
          const { [serverId]: deleted, ...rest } = state.logs;
          return { logs: rest };
        }),

      setMaxLogs: (max) => set({ maxLogs: max }),
    }),
    {
      name: 'minecraft-launcher-servers',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        servers: state.servers,
        // Never persist live console logs into localStorage (synchronous JSON.stringify on every log line causes severe UI lag)
        selectedServerId: state.selectedServerId,
        expandedServers: Array.from(state.expandedServers),
        maxLogs: state.maxLogs,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.expandedServers = new Set(state.expandedServers as unknown as string[]);
        }
      },
    }
  )
);

// ========================================
// UI Store
// ========================================

interface UIState {
  theme: Theme;
  sidebar: SidebarState;
  modals: Record<string, ModalState>;
  notifications: Notification[];
  commandPaletteOpen: boolean;
  activeTab: string;
  toasts: Notification[];

  // Actions
  setTheme: (theme: Partial<Theme>) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  openModal: (id: string, type: string, data?: unknown) => void;
  closeModal: (id: string) => void;
  closeAllModals: () => void;
  addNotification: (notification: Omit<Notification, 'id' | 'createdAt'>) => string;
  removeNotification: (id: string) => void;
  clearNotifications: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setActiveTab: (tab: string) => void;
  addToast: (toast: Omit<Notification, 'id' | 'createdAt'>) => string;
  removeToast: (id: string) => void;
}

export const DEFAULT_THEME: Theme = {
  mode: 'system',
  accentColor: 'monochrome',
  compactMode: false,
  animations: true,
  reduceMotion: false,
};

export const useUIStore = create<UIState>()(
  persist(
    (set, get) => ({
      theme: DEFAULT_THEME,
      sidebar: { collapsed: false, width: 280 },
      modals: {},
      notifications: [],
      commandPaletteOpen: false,
      activeTab: 'dashboard',
      toasts: [],

      setTheme: (theme) =>
        set(state => ({ theme: { ...state.theme, ...theme } })),

      toggleSidebar: () =>
        set(state => ({ sidebar: { ...state.sidebar, collapsed: !state.sidebar.collapsed } })),

      setSidebarCollapsed: (collapsed) =>
        set(state => ({ sidebar: { ...state.sidebar, collapsed } })),

      openModal: (id, type, data) =>
        set(state => ({
          modals: { ...state.modals, [id]: { isOpen: true, type, data } },
        })),

      closeModal: (id) =>
        set(state => {
          const { [id]: closed, ...rest } = state.modals;
          return { modals: rest };
        }),

      closeAllModals: () => set({ modals: {} }),

      addNotification: (notification) => {
        const id = generateId('notif_');
        const newNotif: Notification = {
          ...notification,
          id,
          createdAt: new Date(),
        };
        set(state => ({ notifications: [newNotif, ...state.notifications].slice(0, 50) }));
        return id;
      },

      removeNotification: (id) =>
        set(state => ({
          notifications: state.notifications.filter(n => n.id !== id),
        })),

      clearNotifications: () => set({ notifications: [] }),

      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

      setActiveTab: (tab) => set({ activeTab: tab }),

      addToast: (toast) => {
        const id = generateId('toast_');
        const newToast: Notification = {
          ...toast,
          id,
          createdAt: new Date(),
          duration: toast.duration ?? 5000,
        };
        set(state => ({ toasts: [...state.toasts, newToast] }));
        // Auto-remove
        if (newToast.duration && newToast.duration > 0) {
          setTimeout(() => {
            get().removeToast(id);
          }, newToast.duration);
        }
        return id;
      },

      removeToast: (id) =>
        set(state => ({ toasts: state.toasts.filter(t => t.id !== id) })),
    }),
    {
      name: 'shulkersync-ui-v2',
      version: 2,
      storage: createJSONStorage(() => localStorage),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<UIState>;
        const savedTheme = persisted.theme ?? DEFAULT_THEME;
        return {
          ...currentState,
          ...persisted,
          theme: {
            ...DEFAULT_THEME,
            ...savedTheme,
            mode: savedTheme.mode === 'light' || savedTheme.mode === 'dark' || savedTheme.mode === 'system'
              ? savedTheme.mode
              : DEFAULT_THEME.mode,
            accentColor:
              savedTheme.accentColor === 'monochrome' ||
              (typeof savedTheme.accentColor === 'string' && /^#[\da-f]{6}$/i.test(savedTheme.accentColor))
                ? savedTheme.accentColor
                : DEFAULT_THEME.accentColor,
            compactMode: typeof savedTheme.compactMode === 'boolean' ? savedTheme.compactMode : DEFAULT_THEME.compactMode,
            animations: typeof savedTheme.animations === 'boolean' ? savedTheme.animations : DEFAULT_THEME.animations,
            reduceMotion: typeof savedTheme.reduceMotion === 'boolean' ? savedTheme.reduceMotion : DEFAULT_THEME.reduceMotion,
          },
          sidebar: { ...currentState.sidebar, ...(persisted.sidebar ?? {}) },
          notifications: Array.isArray(persisted.notifications) ? persisted.notifications : currentState.notifications,
          toasts: Array.isArray(persisted.toasts) ? persisted.toasts : currentState.toasts,
          modals: persisted.modals ?? currentState.modals,
          activeTab: typeof persisted.activeTab === 'string' ? persisted.activeTab : currentState.activeTab,
        };
      },
      partialize: (state) => ({
        theme: state.theme,
        sidebar: state.sidebar,
        activeTab: state.activeTab,
      }),
    }
  )
);

// ========================================
// Backups Store
// ========================================

interface BackupsState {
  backups: Record<string, BackupInfo[]>;
  tasks: Record<string, ScheduledTask[]>;
  loading: boolean;

  setBackups: (serverId: string, backups: BackupInfo[]) => void;
  addBackup: (backup: BackupInfo) => void;
  updateBackup: (serverId: string, backupId: string, updates: Partial<BackupInfo>) => void;
  deleteBackup: (serverId: string, backupId: string) => void;
  setTasks: (serverId: string, tasks: ScheduledTask[]) => void;
  addTask: (task: ScheduledTask) => void;
  updateTask: (serverId: string, taskId: string, updates: Partial<ScheduledTask>) => void;
  deleteTask: (serverId: string, taskId: string) => void;
  setLoading: (loading: boolean) => void;
}

export const useBackupsStore = create<BackupsState>()(
  persist(
    (set) => ({
      backups: {},
      tasks: {},
      loading: false,

      setBackups: (serverId, backups) =>
        set(state => ({ backups: { ...state.backups, [serverId]: backups } })),

      addBackup: (backup) =>
        set(state => ({
          backups: {
            ...state.backups,
            [backup.serverId]: [backup, ...(state.backups[backup.serverId] || [])],
          },
        })),

      updateBackup: (serverId, backupId, updates) =>
        set(state => ({
          backups: {
            ...state.backups,
            [serverId]: (state.backups[serverId] || []).map(b =>
              b.id === backupId ? { ...b, ...updates } : b
            ),
          },
        })),

      deleteBackup: (serverId, backupId) =>
        set(state => ({
          backups: {
            ...state.backups,
            [serverId]: (state.backups[serverId] || []).filter(b => b.id !== backupId),
          },
        })),

      setTasks: (serverId, tasks) =>
        set(state => ({ tasks: { ...state.tasks, [serverId]: tasks } })),

      addTask: (task) =>
        set(state => ({
          tasks: {
            ...state.tasks,
            [task.serverId]: [task, ...(state.tasks[task.serverId] || [])],
          },
        })),

      updateTask: (serverId, taskId, updates) =>
        set(state => ({
          tasks: {
            ...state.tasks,
            [serverId]: (state.tasks[serverId] || []).map(t =>
              t.id === taskId ? { ...t, ...updates } : t
            ),
          },
        })),

      deleteTask: (serverId, taskId) =>
        set(state => ({
          tasks: {
            ...state.tasks,
            [serverId]: (state.tasks[serverId] || []).filter(t => t.id !== taskId),
          },
        })),

      setLoading: (loading) => set({ loading }),
    }),
    {
      name: 'minecraft-launcher-backups',
      storage: createJSONStorage(() => localStorage),
    }
  )
);

// ========================================
// Players Store
// ========================================

interface PlayersState {
  players: Record<string, PlayerInfo[]>;
  metrics: Record<string, ServerMetrics[]>;

  setPlayers: (serverId: string, players: PlayerInfo[]) => void;
  addPlayer: (serverId: string, player: PlayerInfo) => void;
  updatePlayer: (serverId: string, playerName: string, updates: Partial<PlayerInfo>) => void;
  removePlayer: (serverId: string, playerName: string) => void;
  addMetrics: (serverId: string, metrics: ServerMetrics) => void;
  setMetrics: (serverId: string, metrics: ServerMetrics[]) => void;
  clearMetrics: (serverId: string) => void;
}

export const usePlayersStore = create<PlayersState>()((set) => ({
  players: {},
  metrics: {},

  setPlayers: (serverId, players) =>
    set(state => ({ players: { ...state.players, [serverId]: players } })),

  addPlayer: (serverId, player) =>
    set(state => ({
      players: {
        ...state.players,
        [serverId]: [...(state.players[serverId] || []), player],
      },
    })),

  updatePlayer: (serverId, playerName, updates) =>
    set(state => ({
      players: {
        ...state.players,
        [serverId]: (state.players[serverId] || []).map(p =>
          p.name === playerName ? { ...p, ...updates } : p
        ),
      },
    })),

  removePlayer: (serverId, playerName) =>
    set(state => ({
      players: {
        ...state.players,
        [serverId]: (state.players[serverId] || []).filter(p => p.name !== playerName),
      },
    })),

  addMetrics: (serverId, metrics) =>
    set(state => {
      const existing = state.metrics[serverId] || [];
      // Keep last 1000 data points
      const updated = [metrics, ...existing].slice(0, 1000);
      return { metrics: { ...state.metrics, [serverId]: updated } };
    }),

  setMetrics: (serverId, metrics) =>
    set(state => ({ metrics: { ...state.metrics, [serverId]: metrics } })),

  clearMetrics: (serverId) =>
    set(state => {
      const { [serverId]: deleted, ...rest } = state.metrics;
      return { metrics: rest };
    }),
}));

// ========================================
// Modpacks Store
// ========================================

interface ModpacksState {
  modpacks: ModpackInfo[];
  loading: boolean;
  error: string | null;
  searchQuery: string;
  selectedLoader: string | null;
  selectedVersion: string | null;
  page: number;
  hasMore: boolean;

  setModpacks: (modpacks: ModpackInfo[], append?: boolean) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setSearchQuery: (query: string) => void;
  setFilters: (loader?: string, version?: string) => void;
  setPage: (page: number) => void;
  setHasMore: (hasMore: boolean) => void;
  clear: () => void;
}

export const useModpacksStore = create<ModpacksState>()((set) => ({
  modpacks: [],
  loading: false,
  error: null,
  searchQuery: '',
  selectedLoader: null,
  selectedVersion: null,
  page: 1,
  hasMore: true,

  setModpacks: (modpacks, append = false) =>
    set(state => ({
      modpacks: append ? [...state.modpacks, ...modpacks] : modpacks,
    })),

  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
  setSearchQuery: (query) => set({ searchQuery: query, page: 1 }),
  setFilters: (loader, version) =>
    set(state => ({
      selectedLoader: loader ?? state.selectedLoader,
      selectedVersion: version ?? state.selectedVersion,
      page: 1,
    })),
  setPage: (page) => set({ page }),
  setHasMore: (hasMore) => set({ hasMore }),
  clear: () => set({ modpacks: [], page: 1, hasMore: true, error: null }),
}));

// ========================================
// Java Store
// ========================================

interface JavaState {
  installations: JavaInstallation[];
  loading: boolean;
  error: string | null;
  autoDetect: boolean;

  setInstallations: (installations: JavaInstallation[]) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setAutoDetect: (autoDetect: boolean) => void;
  addInstallation: (java: JavaInstallation) => void;
  removeInstallation: (path: string) => void;
}

export const useJavaStore = create<JavaState>()(
  persist(
    (set) => ({
      installations: [],
      loading: false,
      error: null,
      autoDetect: true,

      setInstallations: (installations) => set({ installations }),
      setLoading: (loading) => set({ loading }),
      setError: (error) => set({ error }),
      setAutoDetect: (autoDetect) => set({ autoDetect }),
      addInstallation: (java) =>
        set(state => {
          const rest = state.installations
            .filter(j => j.path.toLowerCase() !== java.path.toLowerCase())
            .map(j => (java.isDefault ? { ...j, isDefault: false } : j));
          return { installations: [...rest, java] };
        }),
      removeInstallation: (path) =>
        set(state => ({
          installations: state.installations.filter(j => j.path !== path),
        })),
    }),
    {
      name: 'minecraft-launcher-java',
      storage: createJSONStorage(() => localStorage),
    }
  )
);

interface GithubAccountState {
  authMode: AuthMode;
  user: GithubUser | null;
  repository: GithubRepository | null;
  profile: UserSocialProfile | null;
  friends: FriendRecord[];
  incomingFriendRequests: IncomingFriendRequest[];
  sharedServers: SharedServerRecord[];
  discordRpcEnabled: boolean;
  discordClientId: string;
  lastSyncedAt: string | null;
  lastSyncAction: string | null;
  setAuthMode: (mode: AuthMode) => void;
  setUser: (user: GithubUser | null) => void;
  setRepository: (repository: GithubRepository | null) => void;
  setProfile: (profile: UserSocialProfile | null) => void;
  setFriends: (friends: FriendRecord[]) => void;
  setIncomingFriendRequests: (requests: IncomingFriendRequest[]) => void;
  setSharedServers: (servers: SharedServerRecord[]) => void;
  setDiscordRpcEnabled: (enabled: boolean) => void;
  setDiscordClientId: (clientId: string) => void;
  setLastSync: (at: string, action: string) => void;
  resetSession: () => void;
}

export const useGithubAccountStore = create<GithubAccountState>()(
  persist(
    set => ({
      authMode: null,
      user: null,
      repository: null,
      profile: null,
      friends: [],
      incomingFriendRequests: [],
      sharedServers: [],
      discordRpcEnabled: true,
      discordClientId: '',
      lastSyncedAt: null,
      lastSyncAction: null,
      setAuthMode: authMode => set({ authMode }),
      setUser: user => set({ user }),
      setRepository: repository => set({ repository }),
      setProfile: profile => set({ profile }),
      setFriends: friends => set({ friends }),
      setIncomingFriendRequests: incomingFriendRequests => set({ incomingFriendRequests }),
      setSharedServers: sharedServers => set({ sharedServers }),
      setDiscordRpcEnabled: discordRpcEnabled => set({ discordRpcEnabled }),
      setDiscordClientId: discordClientId => set({ discordClientId }),
      setLastSync: (lastSyncedAt, lastSyncAction) => set({ lastSyncedAt, lastSyncAction }),
      resetSession: () => set({
        authMode: null,
        user: null,
        repository: null,
        profile: null,
        friends: [],
        incomingFriendRequests: [],
        sharedServers: [],
        lastSyncedAt: null,
        lastSyncAction: null,
      }),
    }),
    {
      name: 'shulkersync-github-account',
      storage: createJSONStorage(() => localStorage),
      partialize: state => ({
        authMode: state.authMode,
        user: state.user,
        repository: state.repository,
        profile: state.profile,
        friends: state.friends,
        sharedServers: state.sharedServers,
        discordRpcEnabled: state.discordRpcEnabled,
        discordClientId: state.discordClientId,
        lastSyncedAt: state.lastSyncedAt,
        lastSyncAction: state.lastSyncAction,
      }),
    }
  )
);

export interface AppPreferences {
  minimizeToTray: boolean;
  autoStartServers: boolean;
  checkForUpdates: boolean;
  anonymousUsage: boolean;
  serverEventsNotifications: boolean;
  backupNotifications: boolean;
  syncNotifications: boolean;
  updateNotifications: boolean;
  cleanOldLogs: boolean;
  compressBackups: boolean;
  debugLogging: boolean;
  showDevtools: boolean;
  language: 'en' | 'ru';
}

const DEFAULT_APP_PREFERENCES: AppPreferences = {
  minimizeToTray: false,
  autoStartServers: false,
  checkForUpdates: true,
  anonymousUsage: false,
  serverEventsNotifications: true,
  backupNotifications: true,
  syncNotifications: true,
  updateNotifications: true,
  cleanOldLogs: true,
  compressBackups: true,
  debugLogging: false,
  showDevtools: false,
  language: 'en',
};

interface AppPreferencesState {
  preferences: AppPreferences;
  setPreference: <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => void;
  setPreferences: (partial: Partial<AppPreferences>) => void;
}

export const useAppPreferencesStore = create<AppPreferencesState>()(
  persist(
    set => ({
      preferences: DEFAULT_APP_PREFERENCES,
      setPreference: (key, value) => set(state => ({
        preferences: { ...state.preferences, [key]: value },
      })),
      setPreferences: (partial) => set(state => ({
        preferences: { ...state.preferences, ...partial },
      })),
    }),
    {
      name: 'shulkersync-app-preferences',
      storage: createJSONStorage(() => localStorage),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<AppPreferencesState>;
        return {
          ...currentState,
          ...persisted,
          preferences: {
            ...DEFAULT_APP_PREFERENCES,
            ...(persisted.preferences ?? {}),
          },
        };
      },
      partialize: state => ({ preferences: state.preferences }),
    }
  )
);

// ========================================
// Helper Hooks
// ========================================

export function useSelectedServer() {
  const selectedId = useServersStore(state => state.selectedServerId);
  const server = useServersStore(state => selectedId ? state.servers[selectedId] : null);
  const status = useServersStore(state => selectedId ? state.statuses[selectedId] : null);
  const logs = useServersStore(state => selectedId ? state.logs[selectedId] : []);
  return { server, status, logs, selectedId };
}

export function useServerActions() {
  const addServer = useServersStore(state => state.addServer);
  const updateServer = useServersStore(state => state.updateServer);
  const deleteServer = useServersStore(state => state.deleteServer);
  const selectServer = useServersStore(state => state.selectServer);
  const updateStatus = useServersStore(state => state.updateStatus);
  const addLog = useServersStore(state => state.addLog);
  return { addServer, updateServer, deleteServer, selectServer, updateStatus, addLog };
}

export function useToasts() {
  const addToast = useUIStore(state => state.addToast);
  const removeToast = useUIStore(state => state.removeToast);
  const toasts = useUIStore(state => state.toasts);
  return { toasts, addToast, removeToast };
}

export function useNotifications() {
  const addNotification = useUIStore(state => state.addNotification);
  const removeNotification = useUIStore(state => state.removeNotification);
  const notifications = useUIStore(state => state.notifications);
  return { notifications, addNotification, removeNotification };
}