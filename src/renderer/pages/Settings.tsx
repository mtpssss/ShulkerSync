import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Monitor,
  Moon,
  Sun,
  Palette,
  Keyboard,
  Bell,
  Shield,
  Database,
  Download,
  Trash2,
  RefreshCw,
  ExternalLink,
  Github,
  Info,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Loader2,
  ChevronRight,
  Settings,
  Upload,
  KeyRound,
  LockKeyhole,
  Cloud,
  UserRound,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Card } from '../components/ui/Card';
import { Button, IconButton, ToggleButton } from '../components/ui/Button';
import { Input, Select, Switch, Textarea, Combobox } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { Modal, ConfirmDialog } from '../components/ui/Portal';
import {
  DEFAULT_THEME,
  useAppPreferencesStore,
  useGithubAccountStore,
  useUIStore,
  useJavaStore,
  useServersStore,
} from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { generateId, validateUrl, isGitUrl } from '../lib/utils';
import {
  connectGithub,
  detectJavaInstallations,
  disconnectGithub,
  downloadJava,
  getGithubUser,
  listGithubRepositories,
  listModpackFolders,
  openExternalUrl,
  restoreModpackFolders,
  syncGithubAppData,
} from '../lib/minecraftApi';
import type { GithubSyncAction, ModpackFolderRecord } from '../lib/minecraftApi';
import { LogLevelSchema, ServerTypeSchema } from '../lib/types';
import type {
  GithubRepository,
  JavaInstallation,
  LogEntry,
  ServerConfig,
  Theme,
} from '../lib/types';

// ========================================
// Settings Page
// ========================================

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const storedTheme = useUIStore(state => state.theme);
  const setTheme = useUIStore(state => state.setTheme);
  const theme = { ...DEFAULT_THEME, ...(storedTheme ?? {}) };
  const installations = useJavaStore(state => state.installations) ?? [];
  const javaLoading = useJavaStore(state => state.loading);
  const {
    addInstallation,
    removeInstallation,
    setInstallations,
    setLoading: setJavaLoading,
  } = useJavaStore();
  const servers = useServersStore(state => state.servers) ?? {};
  const { addToast } = useToast();

  type SettingsTab = 'general' | 'appearance' | 'java' | 'account' | 'advanced' | 'about';
  const requestedTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    requestedTab === 'account' || requestedTab === 'appearance' ? requestedTab : 'general'
  );
  const [javaPath, setJavaPath] = useState('');
  const [detectingJava, setDetectingJava] = useState(false);
  const [exportData, setExportData] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Monitor }> = [
    { id: 'general', label: 'General', icon: Monitor },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'java', label: 'Java', icon: Download },
    { id: 'account', label: 'Account', icon: Github },
    { id: 'advanced', label: 'Advanced', icon: Settings },
    { id: 'about', label: 'About', icon: Info },
  ];

  useEffect(() => {
    if (requestedTab === 'account' || requestedTab === 'appearance') setActiveTab(requestedTab);
  }, [requestedTab]);

  const selectTab = (tab: SettingsTab) => {
    setActiveTab(tab);
    if (tab === 'account' || tab === 'appearance') setSearchParams({ tab });
    else setSearchParams({});
  };

  const handleDetectJava = async () => {
    setDetectingJava(true);
    setJavaLoading(true);
    try {
      const found = await detectJavaInstallations();
      setInstallations(found);
      addToast({
        type: 'success',
        title: 'Java scan complete',
        message: found.length
          ? `Found ${found.length} installation${found.length === 1 ? '' : 's'}.`
          : 'No Java installations were found.',
      });
    } catch (error) {
      addToast({ type: 'error', title: 'Java detection failed', message: String(error) });
    } finally {
      setDetectingJava(false);
      setJavaLoading(false);
    }
  };

  const handleExportConfig = () => {
    const data = {
      servers: Object.values(servers),
      theme,
      exportedAt: new Date().toISOString(),
      version: '2.0.0',
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shulkersync-config-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    addToast({ type: 'success', title: 'Configuration exported' });
  };

  const handleImportConfig = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target?.result as string);
        if (data.servers) {
          data.servers.forEach((s: any) => {
            useServersStore.getState().addServer(s);
          });
        }
        if (data.theme) {
          setTheme(data.theme);
        }
        addToast({ type: 'success', title: 'Configuration imported', message: `${data.servers?.length || 0} servers imported` });
      } catch (error) {
        addToast({ type: 'error', title: 'Import failed', message: 'Invalid configuration file' });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold text-text-primary">Settings</h1>
        <p className="text-text-muted mt-1">Configure your preferences</p>
      </div>

      {/* Tabs */}
      <div className="mb-6 max-w-full overflow-x-auto border-b border-border-primary">
        <div className="tabs-list w-max min-w-full">
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => selectTab(tab.id)}
            className={cn(
              'tab-trigger flex items-center gap-2',
              activeTab === tab.id && 'data-[state=active]'
            )}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
          </button>
        ))}
        </div>
      </div>

      {/* Tab Content */}
      <div className="space-y-6">
        {activeTab === 'general' && <GeneralTab />}
        {activeTab === 'appearance' && <AppearanceTab theme={theme} setTheme={setTheme} />}
        {activeTab === 'java' && <JavaTab
          installations={installations}
          loading={javaLoading}
          detecting={detectingJava}
          javaPath={javaPath}
          setJavaPath={setJavaPath}
          onDetect={handleDetectJava}
          onAdd={addInstallation}
          onRemove={removeInstallation}
        />}
        {activeTab === 'account' && <AccountTab />}
        {activeTab === 'advanced' && <AdvancedTab
          onExport={handleExportConfig}
          onImport={handleImportConfig}
          serversCount={Object.keys(servers).length}
        />}
        {activeTab === 'about' && <AboutTab />}
      </div>
    </div>
  );
}

// ========================================
// General Tab
// ========================================

interface GithubSyncSnapshot {
  schemaVersion: 1;
  theme: Theme;
  servers: ServerConfig[];
  logs: Record<string, LogEntry[]>;
  modpacks: ModpackFolderRecord[];
}

const SYNC_BASELINE_KEY = 'shulkersync-github-sync-baseline';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSyncServer(value: unknown): value is ServerConfig {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.version === 'string'
    && typeof value.serverDir === 'string'
    && ServerTypeSchema.safeParse(value.type).success
    && isRecord(value.java)
    && isRecord(value.memory)
    && isRecord(value.network)
    && isRecord(value.git)
    && isRecord(value.backups)
    && Array.isArray(value.mods)
    && Array.isArray(value.plugins)
    && Array.isArray(value.worlds)
    && isRecord(value.properties)
    && Array.isArray(value.tags);
}

function isSyncLog(value: unknown): value is LogEntry {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.serverId === 'string'
    && typeof value.message === 'string'
    && LogLevelSchema.safeParse(value.level).success
    && (typeof value.timestamp === 'string' || value.timestamp instanceof Date)
    && Number.isFinite(new Date(String(value.timestamp)).getTime());
}

function isSyncModpack(value: unknown): value is ModpackFolderRecord {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.minecraftVersion === 'string'
    && typeof value.loader === 'string'
    && typeof value.loaderVersion === 'string'
    && typeof value.path === 'string'
    && Array.isArray(value.mods)
    && typeof value.createdAt === 'string';
}

function parseSyncSnapshot(value: unknown): GithubSyncSnapshot {
  if (
    !isRecord(value)
    || value.schemaVersion !== 1
    || !isRecord(value.theme)
    || !Array.isArray(value.servers)
    || !value.servers.every(isSyncServer)
    || !isRecord(value.logs)
    || !Object.values(value.logs).every(entries => Array.isArray(entries) && entries.every(isSyncLog))
    || !Array.isArray(value.modpacks)
    || !value.modpacks.every(isSyncModpack)
  ) {
    throw new Error('The selected repository contains an unsupported or incomplete ShulkerSync data file.');
  }
  const savedTheme = value.theme;
  const mode = savedTheme.mode;
  if (mode !== 'light' && mode !== 'dark' && mode !== 'system') {
    throw new Error('The sync file contains an invalid theme setting.');
  }
  const accentColor = typeof savedTheme.accentColor === 'string' && /^#[\da-f]{6}$/i.test(savedTheme.accentColor)
    ? savedTheme.accentColor
    : DEFAULT_THEME.accentColor;
  const servers = value.servers.map(server => ({
    ...server,
    createdAt: new Date(String(server.createdAt)),
    updatedAt: new Date(String(server.updatedAt)),
  }));
  const logs = Object.fromEntries(
    Object.entries(value.logs).map(([serverId, entries]) => [
      serverId,
      (entries as LogEntry[]).map(entry => ({ ...entry, timestamp: new Date(String(entry.timestamp)) })),
    ])
  );
  return {
    schemaVersion: 1,
    theme: {
      mode,
      accentColor,
      compactMode: typeof savedTheme.compactMode === 'boolean' ? savedTheme.compactMode : DEFAULT_THEME.compactMode,
      animations: typeof savedTheme.animations === 'boolean' ? savedTheme.animations : DEFAULT_THEME.animations,
      reduceMotion: typeof savedTheme.reduceMotion === 'boolean' ? savedTheme.reduceMotion : DEFAULT_THEME.reduceMotion,
    },
    servers,
    logs,
    modpacks: value.modpacks,
  };
}

async function createGithubSyncSnapshot(): Promise<GithubSyncSnapshot> {
  const serverState = useServersStore.getState();
  const uiState = useUIStore.getState();
  const servers = Object.values(serverState.servers).map(server => ({
    ...server,
    git: { ...server.git, credentials: undefined },
    network: {
      ...server.network,
      rcon: server.network.rcon
        ? { ...server.network.rcon, password: '' }
        : undefined,
    },
    backups: {
      ...server.backups,
      s3: server.backups.s3
        ? { ...server.backups.s3, accessKey: '', secretKey: '' }
        : undefined,
    },
  }));
  return {
    schemaVersion: 1,
    theme: uiState.theme,
    servers,
    logs: Object.fromEntries(
      Object.entries(serverState.logs).map(([serverId, entries]) => [serverId, entries.slice(0, 200)])
    ),
    modpacks: await listModpackFolders(),
  };
}

function preserveLocalCredentials(server: ServerConfig, current?: ServerConfig): ServerConfig {
  return {
    ...server,
    git: { ...server.git, credentials: current?.git?.credentials },
    network: {
      ...server.network,
      rcon: server.network.rcon
        ? { ...server.network.rcon, password: current?.network?.rcon?.password ?? '' }
        : undefined,
    },
    backups: {
      ...server.backups,
      s3: server.backups.s3
        ? {
          ...server.backups.s3,
          accessKey: current?.backups?.s3?.accessKey ?? '',
          secretKey: current?.backups?.s3?.secretKey ?? '',
        }
        : undefined,
    },
  };
}

async function applyGithubSyncSnapshot(snapshot: GithubSyncSnapshot): Promise<void> {
  await restoreModpackFolders(snapshot.modpacks);
  const currentServers = useServersStore.getState().servers;
  useServersStore.getState().setServers(
    snapshot.servers.map(server => preserveLocalCredentials(server, currentServers[server.id]))
  );
  useServersStore.getState().setLogs(snapshot.logs);
  useUIStore.getState().setTheme(snapshot.theme);
}

function AccountTab() {
  const { user, repository, lastSyncedAt, lastSyncAction, setUser, setRepository, setLastSync } =
    useGithubAccountStore();
  const [token, setToken] = useState('');
  const [repositories, setRepositories] = useState<GithubRepository[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [loadingRepositories, setLoadingRepositories] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addToast } = useToast();
  const isConnected = Boolean(user);

  const refreshRepositories = async () => {
    setLoadingRepositories(true);
    setError(null);
    try {
      const available = await listGithubRepositories();
      setRepositories(available);
      if (repository) {
        const updated = available.find(item => item.fullName === repository.fullName);
        if (updated) setRepository(updated);
      }
    } catch (cause) {
      setError(`Could not load repositories: ${String(cause)}`);
    } finally {
      setLoadingRepositories(false);
    }
  };

  useEffect(() => {
    if (!isConnected) return;
    let active = true;
    Promise.all([getGithubUser(), listGithubRepositories()])
      .then(([profile, available]) => {
        if (!active) return;
        setUser(profile);
        setRepositories(available);
        if (repository) {
          const updated = available.find(item => item.fullName === repository.fullName);
          if (updated) setRepository(updated);
        }
      })
      .catch(cause => {
        if (active) setError(`Could not verify the saved GitHub connection: ${String(cause)}`);
      });
    return () => {
      active = false;
    };
  }, [isConnected]);

  const handleConnect = async () => {
    if (!token.trim()) {
      setError('Enter a GitHub personal access token.');
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      const profile = await connectGithub(token);
      setUser(profile);
      setToken('');
      addToast({ type: 'success', title: `Connected as @${profile.login}` });
    } catch (cause) {
      setError(`GitHub connection failed: ${String(cause)}`);
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    try {
      await disconnectGithub();
      setUser(null);
      setRepository(null);
      setRepositories([]);
      setLastSync('', '');
      localStorage.removeItem(SYNC_BASELINE_KEY);
      addToast({ type: 'success', title: 'GitHub account disconnected' });
    } catch (cause) {
      setError(`Could not disconnect GitHub: ${String(cause)}`);
    }
  };

  const openGithubPage = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch (cause) {
      setError(`Could not open GitHub: ${String(cause)}`);
    }
  };

  const runSync = async (action: GithubSyncAction) => {
    if (!repository) {
      setError('Choose a storage repository first.');
      return;
    }
    setSyncing(true);
    setError(null);
    try {
      const localSnapshot = action === 'pull' ? undefined : await createGithubSyncSnapshot();
      const baseline = localStorage.getItem(SYNC_BASELINE_KEY) ?? undefined;
      const result = await syncGithubAppData(repository.fullName, action, localSnapshot, baseline);
      const snapshot = parseSyncSnapshot(result.data);
      if (result.action === 'pulled') await applyGithubSyncSnapshot(snapshot);
      localStorage.setItem(SYNC_BASELINE_KEY, JSON.stringify(snapshot));
      setLastSync(new Date().toISOString(), result.action);
      addToast({
        type: 'success',
        title: result.action === 'pulled' ? 'Data pulled from GitHub' : result.action === 'pushed' ? 'Data pushed to GitHub' : 'Data is up to date',
        message: repository.fullName,
      });
    } catch (cause) {
      const message = String(cause);
      setError(`Synchronization failed: ${message}`);
      addToast({ type: 'error', title: 'GitHub sync failed', message });
    } finally {
      setSyncing(false);
    }
  };

  const repoOptions = [
    { value: '', label: 'Choose an existing repository…' },
    ...repositories.map(item => ({
      value: item.fullName,
      label: `${item.fullName} · ${item.private ? 'Private' : 'Public'} · ${item.owner} · ${item.permission}`,
    })),
  ];

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex items-center gap-3 border-b border-border-primary p-5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-primary/10">
            <Github className="h-5 w-5 text-accent-primary" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-text-primary">GitHub account</h2>
            <p className="text-sm text-text-muted">Connect a token to sync this app's configuration.</p>
          </div>
        </div>
        <div className="space-y-5 p-5">
          {user ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <img src={user.avatarUrl} alt="" className="h-12 w-12 rounded-full border border-border-primary" />
                <div className="min-w-0">
                  <p className="truncate font-semibold text-text-primary">{user.login}</p>
                  <p className="text-sm text-semantic-success">Connected · token stored in the system credential manager</p>
                </div>
              </div>
              <Button type="button" variant="secondary" onClick={() => void handleDisconnect()}>
                Disconnect
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <LockKeyhole className="h-4 w-4 flex-shrink-0 text-accent-primary" />
                The token is saved in the OS credential manager and is never placed in browser storage or sync data.
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Input
                  type="password"
                  autoComplete="off"
                  value={token}
                  onChange={event => setToken(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') void handleConnect();
                  }}
                  placeholder="GitHub personal access token"
                  aria-label="GitHub personal access token"
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void handleConnect()}
                  disabled={connecting || !token.trim()}
                  leftIcon={connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                >
                  {connecting ? 'Connecting…' : 'Connect GitHub'}
                </Button>
              </div>
              <p className="text-xs text-text-muted">
                Use a classic token with <code>repo</code> scope to access private repositories, or a fine-grained token with repository Contents read/write permissions.
              </p>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <div className="border-b border-border-primary p-5">
          <h2 className="text-lg font-semibold text-text-primary">Storage repository</h2>
          <p className="mt-1 text-sm text-text-muted">Select a repository you already have access to. ShulkerSync never creates one automatically.</p>
        </div>
        <div className="space-y-4 p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Select
              label="Repository"
              value={repository?.fullName ?? ''}
              onChange={event => {
                const selected = repositories.find(item => item.fullName === event.target.value);
                setRepository(selected ?? null);
              }}
              options={repoOptions}
              disabled={!user || loadingRepositories}
              className="min-w-0 flex-1"
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => void refreshRepositories()}
                disabled={!user || loadingRepositories}
                leftIcon={loadingRepositories
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : <RefreshCw className="h-4 w-4" />}
              >
                Refresh
              </Button>
              <Button type="button" variant="ghost" onClick={() => setTutorialOpen(true)}>
                How to create?
              </Button>
            </div>
          </div>
          {repository && (
            <p className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
              <span>{repository.private ? 'Private' : 'Public'}</span>
              <span>· owner {repository.owner}</span>
              <span>· access: {repository.permission}</span>
            </p>
          )}
          {repositories.length === 0 && user && !loadingRepositories && (
            <p className="text-sm text-text-muted">No accessible repositories were returned. Check the token's repository permissions, then refresh.</p>
          )}
        </div>
      </Card>

      <Card>
        <div className="flex items-center gap-3 border-b border-border-primary p-5">
          <Cloud className="h-5 w-5 text-accent-primary" />
          <div>
            <h2 className="text-lg font-semibold text-text-primary">Application data sync</h2>
            <p className="text-sm text-text-muted">Sync settings, server configurations, recent logs, and modpack metadata.</p>
          </div>
        </div>
        <div className="space-y-4 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm text-text-secondary">
              <p>Server credentials (Git tokens, RCON passwords, and S3 secrets) are excluded.</p>
              {lastSyncedAt && (
                <p className="mt-1 text-text-muted">
                  Last sync: {new Date(lastSyncedAt).toLocaleString()}
                  {lastSyncAction ? ` · ${lastSyncAction}` : ''}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => void runSync('pull')} disabled={syncing || !user || !repository}>
                Pull
              </Button>
              <Button type="button" variant="secondary" onClick={() => void runSync('push')} disabled={syncing || !user || !repository}>
                Push
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => void runSync('sync')}
                disabled={syncing || !user || !repository}
                leftIcon={syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Cloud className="h-4 w-4" />}
              >
                {syncing ? 'Syncing…' : 'Sync now'}
              </Button>
            </div>
          </div>
          <p className="text-xs text-text-muted">Server folders/worlds and downloaded JARs remain local. Modpack definitions and selected Modrinth downloads are restored on pull.</p>
          {error && <p role="alert" className="text-sm text-semantic-error">{error}</p>}
        </div>
      </Card>

      <Modal isOpen={tutorialOpen} onClose={() => setTutorialOpen(false)} title="Create a private GitHub storage repository" size="lg">
        <div className="space-y-4 text-sm text-text-secondary">
          <ol className="list-decimal space-y-3 pl-5">
            <li>Open GitHub and create a new repository. Choose <strong className="text-text-primary">Private</strong>; do not initialize it with files.</li>
            <li>Create a personal access token. A classic token needs the <code>repo</code> scope; a fine-grained token needs Contents read/write access to the selected repository.</li>
            <li>Connect the token here, refresh the repository list, then select that existing repository. Collaborators can select the same repository if their token grants access.</li>
          </ol>
          <p className="flex items-start gap-2 rounded-lg border border-border-primary bg-bg-tertiary/50 p-3">
            <LockKeyhole className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent-primary" />
            The token stays in the operating system credential manager. App data is stored in <code>shulkersync-sync/data-v1.json</code>.
          </p>
        </div>
        <Modal.Footer>
          <Button type="button" variant="secondary" onClick={() => setTutorialOpen(false)}>Close</Button>
          <Button type="button" variant="primary" onClick={() => void openGithubPage('https://github.com/new')}>
            Open GitHub
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}

function GeneralTab() {
  const { preferences, setPreference } = useAppPreferencesStore();
  const { addToast } = useToast();

  return (
    <div className="space-y-6">
      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Startup & Behavior</h2>
        </div>
        <div className="p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Minimize to tray</p>
              <p className="text-sm text-text-muted">Keep app running in background when closed</p>
            </div>
            <Switch
              checked={preferences.minimizeToTray}
              onChange={event => setPreference('minimizeToTray', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Auto-start servers</p>
              <p className="text-sm text-text-muted">Automatically start favorite servers on launch</p>
            </div>
            <Switch
              checked={preferences.autoStartServers}
              onChange={event => setPreference('autoStartServers', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Check for updates</p>
              <p className="text-sm text-text-muted">Automatically check for application updates</p>
            </div>
            <Switch
              checked={preferences.checkForUpdates}
              onChange={event => setPreference('checkForUpdates', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Send anonymous usage data</p>
              <p className="text-sm text-text-muted">Help improve the application</p>
            </div>
            <Switch
              checked={preferences.anonymousUsage}
              onChange={event => setPreference('anonymousUsage', event.target.checked)}
              label=""
            />
          </div>
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Notifications</h2>
        </div>
        <div className="p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Server events</p>
              <p className="text-sm text-text-muted">Notify when server starts, stops, or crashes</p>
            </div>
            <Switch
              checked={preferences.serverEventsNotifications}
              onChange={event => setPreference('serverEventsNotifications', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Backup notifications</p>
              <p className="text-sm text-text-muted">Notify when backups complete or fail</p>
            </div>
            <Switch
              checked={preferences.backupNotifications}
              onChange={event => setPreference('backupNotifications', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Sync notifications</p>
              <p className="text-sm text-text-muted">Notify when Git sync completes or has conflicts</p>
            </div>
            <Switch
              checked={preferences.syncNotifications}
              onChange={event => setPreference('syncNotifications', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Update notifications</p>
              <p className="text-sm text-text-muted">Notify when a new version is available</p>
            </div>
            <Switch
              checked={preferences.updateNotifications}
              onChange={event => setPreference('updateNotifications', event.target.checked)}
              label=""
            />
          </div>
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Data Management</h2>
        </div>
        <div className="p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Auto-clean old logs</p>
              <p className="text-sm text-text-muted">Automatically remove logs older than 30 days</p>
            </div>
            <Switch
              checked={preferences.cleanOldLogs}
              onChange={event => setPreference('cleanOldLogs', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Compress backups</p>
              <p className="text-sm text-text-muted">Use gzip compression for backup files</p>
            </div>
            <Switch
              checked={preferences.compressBackups}
              onChange={event => setPreference('compressBackups', event.target.checked)}
              label=""
            />
          </div>
          <Button variant="outline" leftIcon={<Trash2 className="w-4 h-4" />} onClick={() => {}}>
            Clear All Cached Data
          </Button>
        </div>
      </Card>
    </div>
  );
}

// ========================================
// Appearance Tab
// ========================================

function AppearanceTab({ theme, setTheme }: { theme: Theme; setTheme: (t: Partial<Theme>) => void }) {
  return (
    <div className="space-y-6">
      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Theme</h2>
        </div>
        <div className="p-5 space-y-5">
          <div className="grid grid-cols-3 gap-4">
            {(['light', 'dark', 'system'] as const).map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => setTheme({ mode })}
                className={cn(
                  'relative p-6 rounded-xl border-2 transition-all',
                  'flex flex-col items-center gap-3',
                  theme.mode === mode
                    ? 'border-accent-primary bg-accent-primary/5'
                    : 'border-border-primary hover:border-border-secondary'
                )}
              >
                <div className={cn('w-16 h-10 rounded-lg border border-border-primary flex items-center justify-center', mode === 'light' ? 'bg-white' : mode === 'dark' ? 'bg-gray-900' : 'bg-gradient-to-r from-white to-gray-900')}>
                  {mode === 'light' && <Sun className="w-5 h-5 text-yellow-400" />}
                  {mode === 'dark' && <Moon className="w-5 h-5 text-blue-400" />}
                  {mode === 'system' && <Monitor className="w-5 h-5 text-gray-400" />}
                </div>
                <span className="font-medium text-text-primary capitalize">{mode}</span>
                {theme.mode === mode && (
                  <div className="absolute top-2 right-2 w-5 h-5 rounded-full bg-accent-primary flex items-center justify-center">
                    <CheckCircle className="w-3 h-3 text-white" />
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Accent Color</h2>
        </div>
        <div className="p-5 space-y-5">
          <div className="flex flex-wrap gap-3">
            {['#22c55e', '#3b82f6', '#8b5cf6', '#f97316', '#ec4899', '#06b6d4', '#f43f5e', '#eab308'].map(color => (
              <button
                key={color}
                type="button"
                onClick={() => setTheme({ accentColor: color })}
                className={cn(
                  'w-10 h-10 rounded-xl border-2 transition-all',
                  theme.accentColor === color ? 'border-white scale-110' : 'border-transparent hover:border-border-secondary'
                )}
                style={{ backgroundColor: color }}
                aria-label={`Accent color ${color}`}
              />
            ))}
          </div>
          <Input
            label="Custom Color"
            type="color"
            value={theme.accentColor}
            onChange={(e) => setTheme({ accentColor: e.target.value })}
            className="w-20 h-10 rounded-lg border border-border-primary cursor-pointer"
          />
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Interface</h2>
        </div>
        <div className="p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Compact mode</p>
              <p className="text-sm text-text-muted">Reduce spacing for more content</p>
            </div>
            <Switch
              checked={theme.compactMode}
              onChange={(e) => setTheme({ compactMode: e.target.checked })}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Animations</p>
              <p className="text-sm text-text-muted">Enable UI animations and transitions</p>
            </div>
            <Switch
              checked={theme.animations}
              onChange={(e) => setTheme({ animations: e.target.checked })}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Reduce motion</p>
              <p className="text-sm text-text-muted">Respect system prefers-reduced-motion setting</p>
            </div>
            <Switch
              checked={theme.reduceMotion}
              onChange={(e) => setTheme({ reduceMotion: e.target.checked })}
              label=""
            />
          </div>
        </div>
      </Card>
    </div>
  );
}

// ========================================
// Java Tab
// ========================================

function JavaTab({
  installations,
  loading,
  detecting,
  javaPath,
  setJavaPath,
  onDetect,
  onAdd,
  onRemove,
}: {
  installations: JavaInstallation[];
  loading: boolean;
  detecting: boolean;
  javaPath: string;
  setJavaPath: (path: string) => void;
  onDetect: () => void;
  onAdd: (java: JavaInstallation) => void;
  onRemove: (path: string) => void;
}) {
  const { addToast } = useToast();
  const [downloadingVersion, setDownloadingVersion] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStage, setDownloadStage] = useState('');

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    listen<{ version: string; progress: number; stage: string }>('java-download-progress', event => {
      if (!active || event.payload.version !== downloadingVersion) return;
      setDownloadProgress(event.payload.progress);
      setDownloadStage(event.payload.stage);
    }).then(stopListening => {
      if (active) unlisten = stopListening;
      else stopListening();
    }).catch(error => {
      if (active) addToast({ type: 'error', title: 'Could not receive Java download progress', message: String(error) });
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [downloadingVersion]);

  const handleAddManual = () => {
    if (!javaPath.trim()) return;
    onAdd({
      path: javaPath,
      version: 'Unknown',
      vendor: 'Custom',
      architecture: 'x64',
      isDefault: false,
    });
    setJavaPath('');
    addToast({ type: 'success', title: 'Java installation added' });
  };

  const handleDownload = async (version: string) => {
    setDownloadingVersion(version);
    setDownloadProgress(0);
    setDownloadStage('download');
    try {
      const path = await downloadJava(version);
      const detected = await detectJavaInstallations();
      if (detected.some(java => java.path === path)) detected.forEach(onAdd);
      else {
        onAdd({
          path,
          version,
          vendor: 'Eclipse Adoptium',
          architecture: navigator.userAgent.includes('ARM64') ? 'arm64' : 'x64',
          isDefault: false,
        });
      }
      setDownloadProgress(100);
      addToast({ type: 'success', title: `Java ${version} installed`, message: path });
    } catch (cause) {
      addToast({ type: 'error', title: `Java ${version} download failed`, message: String(cause) });
    } finally {
      setDownloadingVersion(null);
      setDownloadStage('');
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <div className="p-5 border-b border-border-primary flex items-center justify-between">
          <h2 className="text-lg font-semibold text-text-primary">Java Installations</h2>
          <Button variant="primary" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={onDetect} loading={detecting} disabled={loading}>
            Auto-Detect
          </Button>
        </div>
        <div className="p-5">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-8 h-8 animate-spin text-accent-primary" />
            </div>
          ) : installations.length === 0 ? (
            <div className="text-center py-8 text-text-muted">
              <Download className="w-12 h-12 mx-auto text-text-muted/50 mb-3" />
              <p>No Java installations found</p>
              <p className="text-sm mt-1">Click "Auto-Detect" or add manually below</p>
            </div>
          ) : (
            <div className="space-y-3">
              {installations.map((java, index) => (
                <div key={index} className="flex items-center justify-between p-3 bg-bg-tertiary/50 rounded-xl border border-border-primary">
                  <div className="flex items-center gap-4">
                    {java.isDefault && <Badge variant="primary" size="sm">Default</Badge>}
                    <div>
                      <p className="font-medium text-text-primary">{java.vendor} {java.version}</p>
                      <p className="text-sm text-text-muted font-mono">{java.path}</p>
                    </div>
                    <Badge variant="neutral" className="font-mono">{java.architecture}</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    {!java.isDefault && (
                      <Button variant="ghost" size="icon" onClick={() => onAdd({ ...java, isDefault: true })} aria-label="Set as default">
                        <Star className="w-4 h-4" />
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" onClick={() => onRemove(java.path)} aria-label="Remove">
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Add Manual Installation</h2>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex gap-2">
            <Input
              value={javaPath}
              onChange={(e) => setJavaPath(e.target.value)}
              placeholder="/path/to/java"
              leftIcon={<ExternalLink className="w-4 h-4" />}
            />
            <Button variant="primary" onClick={handleAddManual} disabled={!javaPath.trim()}>
              Add
            </Button>
          </div>
          <p className="text-sm text-text-muted">Enter the full path to a java executable or JDK directory</p>
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Java Download</h2>
        </div>
        <div className="p-5 space-y-4">
          <p className="text-text-secondary">Automatically download and manage Java runtimes (Eclipse Temurin)</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {['21', '17', '8'].map(version => (
              <Button
                key={version}
                variant="outline"
                onClick={() => void handleDownload(version)}
                disabled={downloadingVersion !== null}
                leftIcon={downloadingVersion === version
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : <Download className="h-4 w-4" />}
              >
                {downloadingVersion === version ? `Java ${version}: ${downloadProgress}%` : `Java ${version}`}
              </Button>
            ))}
          </div>
          {downloadingVersion && (
            <div className="space-y-2" role="status" aria-live="polite">
              <div className="h-2 overflow-hidden rounded-full bg-bg-tertiary">
                <div
                  className="h-full rounded-full bg-accent-primary transition-[width] duration-200"
                  style={{ width: `${downloadProgress}%` }}
                />
              </div>
              <p className="text-xs text-text-muted">
                {downloadStage === 'extract' ? 'Extracting Java…' : downloadStage === 'complete' ? 'Finishing installation…' : 'Downloading Java…'}
              </p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

import { Star } from 'lucide-react';

// ========================================
// Advanced Tab
// ========================================

function AdvancedTab({
  onExport,
  onImport,
  serversCount,
}: {
  onExport: () => void;
  onImport: (file: File) => void;
  serversCount: number;
}) {
  const [importOpen, setImportOpen] = useState(false);
  const { addToast } = useToast();
  const { preferences, setPreference } = useAppPreferencesStore();

  return (
    <div className="space-y-6">
      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Configuration Backup</h2>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Export Configuration</p>
              <p className="text-sm text-text-muted">Download all servers, settings, and preferences as JSON</p>
            </div>
            <Button variant="primary" leftIcon={<Download className="w-4 h-4" />} onClick={onExport}>
              Export
            </Button>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Import Configuration</p>
              <p className="text-sm text-text-muted">Restore from a previously exported configuration file</p>
            </div>
            <Button variant="outline" leftIcon={<Upload className="w-4 h-4" />} onClick={() => setImportOpen(true)}>
              Import
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Developer Options</h2>
        </div>
        <div className="p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Debug logging</p>
              <p className="text-sm text-text-muted">Enable verbose logging for troubleshooting</p>
            </div>
            <Switch
              checked={preferences.debugLogging}
              onChange={event => setPreference('debugLogging', event.target.checked)}
              label=""
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Show Tauri devtools</p>
              <p className="text-sm text-text-muted">Open WebView developer tools (requires restart)</p>
            </div>
            <Switch
              checked={preferences.showDevtools}
              onChange={event => setPreference('showDevtools', event.target.checked)}
              label=""
            />
          </div>
          <Button variant="ghost" leftIcon={<RefreshCw className="w-4 h-4" />} onClick={() => {}}>
            Reset All Settings to Defaults
          </Button>
        </div>
      </Card>

      <Card className="border-semantic-error/30">
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-semantic-error" />
            Danger Zone
          </h2>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text-primary">Delete All Data</p>
              <p className="text-sm text-text-muted">Permanently remove all servers, backups, logs, and settings</p>
            </div>
            <Button variant="danger" leftIcon={<Trash2 className="w-4 h-4" />} onClick={() => {}}>
              Delete Everything
            </Button>
          </div>
        </div>
      </Card>

      {/* Import Modal */}
      <Modal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Configuration"
        size="md"
      >
        <div className="space-y-4">
          <p className="text-text-secondary">Select a configuration JSON file to import. This will merge with existing servers.</p>
          <Input
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onImport(file);
                setImportOpen(false);
              }
            }}
          />
        </div>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setImportOpen(false)}>Cancel</Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}

// ========================================
// About Tab
// ========================================

function AboutTab() {
  const { addToast } = useToast();
  const openLink = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not open link', message: String(cause) });
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <div className="p-8 text-center">
          <div className="w-20 h-20 rounded-2xl bg-accent-primary/10 flex items-center justify-center mx-auto mb-4">
            <Server className="w-10 h-10 text-accent-primary" />
          </div>
          <h2 className="text-2xl font-bold text-text-primary">ShulkerSync</h2>
          <p className="text-text-muted mt-2">Professional Minecraft Server Management</p>
          <div className="mt-6 flex items-center justify-center gap-4 text-sm">
            <Badge variant="primary">v2.0.1</Badge>
            <Badge variant="neutral">Tauri 2.0 + React 18</Badge>
            <Badge variant="neutral">Rust + TypeScript</Badge>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card padding="lg" className="text-center">
          <Github className="w-10 h-10 text-text-muted mx-auto mb-3" />
          <h3 className="font-semibold text-text-primary">Open Source</h3>
          <p className="text-text-muted text-sm mt-1">MIT Licensed on GitHub</p>
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => void openLink('https://github.com/mtpssss/ShulkerSync-source-')}>
            View Repository
          </Button>
        </Card>
        <Card padding="lg" className="text-center">
          <Info className="w-10 h-10 text-text-muted mx-auto mb-3" />
          <h3 className="font-semibold text-text-primary">Documentation</h3>
          <p className="text-text-muted text-sm mt-1">Guides and API reference</p>
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => void openLink('https://github.com/mtpssss/ShulkerSync-source-#readme')}>
            Read Docs
          </Button>
        </Card>
        <Card padding="lg" className="text-center">
          <AlertTriangle className="w-10 h-10 text-text-muted mx-auto mb-3" />
          <h3 className="font-semibold text-text-primary">Report Issue</h3>
          <p className="text-text-muted text-sm mt-1">Found a bug? Let us know</p>
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => void openLink('https://github.com/mtpssss/ShulkerSync-source-/issues/new')}>
            New Issue
          </Button>
        </Card>
      </div>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">System Information</h2>
        </div>
        <div className="p-5 space-y-3">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div><span className="text-text-muted">Platform</span><p className="font-mono text-text-primary">{navigator.platform}</p></div>
            <div><span className="text-text-muted">User Agent</span><p className="font-mono text-text-primary truncate">{navigator.userAgent.slice(0, 50)}...</p></div>
            <div><span className="text-text-muted">Language</span><p className="font-mono text-text-primary">{navigator.language}</p></div>
            <div><span className="text-text-muted">Online</span><p className="font-mono text-text-primary">{navigator.onLine ? 'Yes' : 'No'}</p></div>
          </div>
        </div>
      </Card>

      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary">Acknowledgments</h2>
        </div>
        <div className="p-5 space-y-2 text-sm text-text-secondary">
          <p>Built with <span className="text-accent-primary">♥</span> using:</p>
          <ul className="list-disc list-inside space-y-1 ml-4">
            <li><button type="button" onClick={() => void openLink('https://tauri.app')} className="text-accent-primary hover:underline">Tauri</button> - Native desktop framework</li>
            <li><button type="button" onClick={() => void openLink('https://react.dev')} className="text-accent-primary hover:underline">React</button> - UI library</li>
            <li><button type="button" onClick={() => void openLink('https://tailwindcss.com')} className="text-accent-primary hover:underline">Tailwind CSS</button> - Styling</li>
            <li><button type="button" onClick={() => void openLink('https://rust-lang.org')} className="text-accent-primary hover:underline">Rust</button> - Systems programming</li>
            <li><button type="button" onClick={() => void openLink('https://libgit2.org')} className="text-accent-primary hover:underline">libgit2</button> - Git operations</li>
            <li><button type="button" onClick={() => void openLink('https://github.com/framer/motion')} className="text-accent-primary hover:underline">Framer Motion</button> - Animations</li>
          </ul>
        </div>
      </Card>
    </div>
  );
}

import { Server } from 'lucide-react';