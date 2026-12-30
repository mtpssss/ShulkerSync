import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Monitor,
  Moon,
  Sun,
  Palette,
  Download,
  Trash2,
  RefreshCw,
  ExternalLink,
  Github,
  Info,
  AlertTriangle,
  CheckCircle,
  Loader2,
  Settings,
  Upload,
  LockKeyhole,
  Cloud,
  Star,
  MessageSquare,
  Send,
  Radio,
  FolderGit2,
  Save,
  ShieldCheck,
  Plus,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '../lib/utils';
import { Card } from '../components/ui/Card';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { Button } from '../components/ui/Button';
import { Input, Select, Switch } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Portal';
import { GithubAvatar } from '../components/ui/SafeImage';
import { GithubBrowserAuthPanel } from '../components/minecraft/GithubBrowserAuthPanel';
import {
  AsciiDivider,
  AsciiEmptyState,
  CliProgressBar,
} from '../components/ui/MinecraftArt';
import {
  DEFAULT_THEME,
  useAppPreferencesStore,
  useGithubAccountStore,
  useUIStore,
  useJavaStore,
  useServersStore,
} from '../lib/store';
import { SYNC_BASELINE_KEY, runCloudSync } from '../lib/cloudSync';
import { useT } from '../lib/i18n';
import { APP_VERSION, useAppVersion } from '../lib/appVersion';
import { useToast } from '../components/ui/Toast';
import {
  checkAppUpdate,
  createPrivateVaultRepo,
  detectJavaInstallations,
  disconnectGithub,
  downloadJava,
  getCurseForgeApiKeyStatus,
  getDiscordRpcStatus,
  getGithubUser,
  installAppUpdate,
  listGithubRepositories,
  loadGithubProfile,
  openExternalUrl,
  reconnectDiscordRpc,
  saveGithubProfile,
  setCurseForgeApiKey,
  setDiscordRpcClientId,
  setDiscordRpcEnabled,
  validateAndInitStorageRepo,
  verifyJavaRuntime,
  type AppUpdateInfo,
  type AppUpdateProgress,
} from '../lib/minecraftApi';
import shulkerSyncIcon from '../assets/shulkersync-icon.png';
import type { GithubSyncAction } from '../lib/minecraftApi';
import { JAVA_VERSION_INFO } from '../lib/types';
import type {
  DiscordRpcStatus,
  GithubRepository,
  JavaInstallation,
  ServerConfig,
  Theme,
} from '../lib/types';

// ========================================
// Settings Page
// ========================================

type SettingsTab = 'general' | 'appearance' | 'java' | 'account' | 'advanced' | 'about';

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

  const requestedTab = searchParams.get('tab') as SettingsTab | null;
  const validTabs: SettingsTab[] = ['general', 'appearance', 'java', 'account', 'advanced', 'about'];
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    requestedTab && validTabs.includes(requestedTab) ? requestedTab : 'general'
  );
  const [javaPath, setJavaPath] = useState('');
  const [detectingJava, setDetectingJava] = useState(false);

  const { t } = useT();
  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Monitor }> = [
    { id: 'general', label: t('settings.tab.general'), icon: Monitor },
    { id: 'appearance', label: t('settings.tab.appearance'), icon: Palette },
    { id: 'java', label: t('settings.tab.java'), icon: Download },
    { id: 'account', label: t('settings.tab.account'), icon: Github },
    { id: 'advanced', label: t('settings.tab.advanced'), icon: Settings },
    { id: 'about', label: t('settings.tab.about'), icon: Info },
  ];

  useEffect(() => {
    if (requestedTab && validTabs.includes(requestedTab)) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);

  const selectTab = (tab: SettingsTab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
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
      version: APP_VERSION,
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
    reader.onload = e => {
      try {
        const data = JSON.parse(e.target?.result as string);
        if (Array.isArray(data.servers)) {
          data.servers.forEach((s: ServerConfig) => {
            useServersStore.getState().addServer(s);
          });
        }
        if (data.theme) {
          setTheme(data.theme);
        }
        addToast({
          type: 'success',
          title: 'Configuration imported',
          message: `${data.servers?.length || 0} servers imported`,
        });
      } catch {
        addToast({ type: 'error', title: 'Import failed', message: 'Invalid configuration file' });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 animate-in">
      <div>
        <div className="font-mono text-xs text-accent-primary">{t('settings.tag')}</div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-text-primary">{t('settings.title')}</h1>
        <p className="mt-0.5 text-sm text-text-muted">
          {t('settings.subtitle')}
        </p>
      </div>

      {/* Tabs */}
      <div className="max-w-full overflow-x-auto pb-1">
        <div className="tabs-list w-max min-w-full">
          {tabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              data-state={activeTab === tab.id ? 'active' : 'inactive'}
              onClick={() => selectTab(tab.id)}
              className="tab-trigger flex items-center gap-2"
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-5"
        >
          {activeTab === 'general' && <GeneralTab />}
          {activeTab === 'appearance' && <AppearanceTab theme={theme} setTheme={setTheme} />}
          {activeTab === 'java' && (
            <JavaTab
              installations={installations}
              loading={javaLoading}
              detecting={detectingJava}
              javaPath={javaPath}
              setJavaPath={setJavaPath}
              onDetect={handleDetectJava}
              onAdd={addInstallation}
              onRemove={removeInstallation}
            />
          )}
          {activeTab === 'account' && <AccountTab />}
          {activeTab === 'advanced' && (
            <AdvancedTab
              onExport={handleExportConfig}
              onImport={handleImportConfig}
            />
          )}
          {activeTab === 'about' && <AboutTab />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

// ========================================
// Profile & Account Tab
// ========================================

function AccountTab() {
  const {
    authMode,
    user,
    repository,
    profile,
    discordRpcEnabled,
    discordClientId,
    lastSyncedAt,
    lastSyncAction,
    setAuthMode,
    setUser,
    setRepository,
    setProfile,
    setFriends,
    setDiscordRpcEnabled: setStoreRpcEnabled,
    setDiscordClientId: setStoreRpcClientId,
    resetSession,
  } = useGithubAccountStore();

  const [repositories, setRepositories] = useState<GithubRepository[]>([]);
  const [manualRepo, setManualRepo] = useState('');
  const [newVaultName, setNewVaultName] = useState('shulkersync-vault');
  const [creatingVault, setCreatingVault] = useState(false);
  const [loadingRepositories, setLoadingRepositories] = useState(false);
  const [bindingRepo, setBindingRepo] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [discordTag, setDiscordTag] = useState(profile?.discordTag ?? '');
  const [telegramTag, setTelegramTag] = useState(profile?.telegramTag ?? '');
  const [rpcStatus, setRpcStatus] = useState<DiscordRpcStatus | null>(null);
  const [rpcClientIdInput, setRpcClientIdInput] = useState(discordClientId);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addToast } = useToast();

  const isGithubConnected = authMode === 'github' && Boolean(user);

  useEffect(() => {
    setDiscordTag(profile?.discordTag ?? '');
    setTelegramTag(profile?.telegramTag ?? '');
  }, [profile?.discordTag, profile?.telegramTag]);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const poll = () => {
      getDiscordRpcStatus()
        .then(status => {
          if (active) setRpcStatus(status);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const refreshRepositories = async () => {
    setLoadingRepositories(true);
    setError(null);
    try {
      const available = await listGithubRepositories();
      setRepositories(available.filter(r => r.private));
    } catch (cause) {
      setError(`Could not load private repositories: ${String(cause)}`);
    } finally {
      setLoadingRepositories(false);
    }
  };

  useEffect(() => {
    if (!isGithubConnected) return;
    let active = true;
    Promise.all([getGithubUser(), listGithubRepositories()])
      .then(([ghProfile, available]) => {
        if (!active) return;
        setUser(ghProfile);
        setRepositories(available.filter(r => r.private));
        if (repository) {
          void loadGithubProfile(repository.fullName)
            .then(loaded => {
              if (active) setProfile(loaded);
            })
            .catch(() => {});
        }
      })
      .catch(cause => {
        if (active) setError(`Could not verify saved GitHub session: ${String(cause)}`);
      });
    return () => {
      active = false;
    };
  }, [isGithubConnected, repository?.fullName]);

  const handleCreatePrivateVault = async () => {
    const clean = newVaultName.trim();
    if (!clean) return;
    setCreatingVault(true);
    setError(null);
    try {
      const result = await createPrivateVaultRepo(clean);
      setRepository(result.repository);
      setProfile(result.profile);
      setFriends(result.friends);
      await refreshRepositories();
      addToast({
        type: 'success',
        title: 'Created & linked private vault',
        message: result.repository.fullName,
      });
    } catch (cause) {
      setError(String(cause));
      addToast({ type: 'error', title: 'Could not create vault', message: String(cause) });
    } finally {
      setCreatingVault(false);
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    try {
      await disconnectGithub();
      localStorage.removeItem(SYNC_BASELINE_KEY);
      resetSession();
      addToast({ type: 'success', title: 'Signed out of GitHub' });
    } catch (cause) {
      setError(`Could not disconnect GitHub: ${String(cause)}`);
    }
  };

  const handleBindPrivateRepo = async (repoFullName: string) => {
    const clean = repoFullName.trim();
    if (!clean) return;
    setBindingRepo(true);
    setError(null);
    try {
      const result = await validateAndInitStorageRepo(clean);
      setRepository(result.repository);
      setProfile(result.profile);
      setFriends(result.friends);
      setManualRepo('');
      addToast({
        type: 'success',
        title: 'Private storage repository linked',
        message: `${result.repository.fullName} — syncing servers & settings…`,
      });
      void runCloudSync('sync').catch(() => {});
    } catch (cause) {
      setError(String(cause));
      addToast({ type: 'error', title: 'Could not bind repository', message: String(cause) });
    } finally {
      setBindingRepo(false);
    }
  };

  const handleSaveSocialTags = async () => {
    if (!repository) {
      setError('Bind a private storage repository first.');
      return;
    }
    setSavingProfile(true);
    setError(null);
    try {
      const updated = await saveGithubProfile(
        repository.fullName,
        discordTag.trim() || null,
        telegramTag.trim() || null
      );
      setProfile(updated);
      addToast({
        type: 'success',
        title: 'Profile saved to GitHub',
        message: 'Discord & Telegram handles updated in shulkersync/profile.json.',
      });
    } catch (cause) {
      setError(String(cause));
      addToast({ type: 'error', title: 'Could not save profile', message: String(cause) });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleDiscordRpc = async (enabled: boolean) => {
    setStoreRpcEnabled(enabled);
    if (!isTauri()) return;
    try {
      const status = await setDiscordRpcEnabled(enabled);
      setRpcStatus(status);
      addToast({
        type: 'info',
        title: enabled ? 'Discord RPC enabled' : 'Discord RPC disabled',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Discord RPC error', message: String(cause) });
    }
  };

  const handleSaveRpcClientId = async () => {
    setStoreRpcClientId(rpcClientIdInput.trim());
    if (!isTauri()) return;
    try {
      const status = await setDiscordRpcClientId(rpcClientIdInput.trim());
      setRpcStatus(status);
      window.setTimeout(() => {
        getDiscordRpcStatus().then(setRpcStatus).catch(() => {});
      }, 900);
      addToast({ type: 'success', title: 'Discord RPC Client ID updated' });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not update Client ID', message: String(cause) });
    }
  };

  const handleReconnectRpc = async () => {
    if (!isTauri()) return;
    try {
      const status = await reconnectDiscordRpc();
      setRpcStatus(status);
      window.setTimeout(() => {
        getDiscordRpcStatus().then(setRpcStatus).catch(() => {});
      }, 900);
      addToast({ type: 'info', title: 'Reconnecting to Discord IPC…' });
    } catch (cause) {
      addToast({ type: 'error', title: 'Reconnect failed', message: String(cause) });
    }
  };

  const runSync = async (action: GithubSyncAction) => {
    if (!repository) {
      setError('Bind a private storage repository first.');
      return;
    }
    setSyncing(true);
    setError(null);
    try {
      const result = await runCloudSync(action);
      if (!result) return;
      addToast({
        type: 'success',
        title:
          result.action === 'pulled'
            ? 'Pulled servers & settings from GitHub'
            : result.action === 'pushed'
              ? 'Pushed servers & settings to GitHub'
              : 'Already up to date',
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

  return (
    <div className="space-y-5">
      {/* GitHub Identity / Guest Banner */}
      <Card padding="none">
        <div className="flex items-center justify-between border-b border-border-primary px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-border-primary bg-bg-tertiary">
              <Github className="h-4 w-4 text-accent-primary" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-text-primary">Profile &amp; GitHub Identity</h2>
              <p className="text-xs text-text-muted">
                {isGithubConnected
                  ? 'Authenticated via OS Keyring — zero external backend servers.'
                  : 'Currently running in local Guest Mode.'}
              </p>
            </div>
          </div>
          {isGithubConnected && (
            <Badge variant="success" size="sm">
              CONNECTED
            </Badge>
          )}
          {!isGithubConnected && (
            <Badge variant="neutral" size="sm">
              GUEST MODE
            </Badge>
          )}
        </div>

        <div className="space-y-4 p-5">
          {user && isGithubConnected ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3.5">
                <GithubAvatar src={user.avatarUrl} login={user.login} size={56} className="rounded-xl" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate font-mono text-base font-semibold text-text-primary">
                      @{user.login}
                    </p>
                    <button
                      type="button"
                      onClick={() => void openExternalUrl(user.htmlUrl)}
                      className="text-text-muted hover:text-accent-primary"
                      aria-label="Open GitHub profile"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-text-muted">
                    Vault: <span className="text-text-secondary">{repository?.fullName ?? 'Unlinked'}</span>
                  </p>
                  {lastSyncedAt && (
                    <p className="mt-0.5 font-mono text-[11px] text-text-muted">
                      Last sync: {new Date(lastSyncedAt).toLocaleString()} ({lastSyncAction})
                    </p>
                  )}
                </div>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => void handleDisconnect()}>
                Sign Out
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <AsciiEmptyState
                preset="ender-chest"
                tag="GUEST MODE ACTIVE"
                title="Sign in with GitHub to unlock cloud sync & friends"
                description="Authorize via GitHub in your browser. Credentials stay locally encrypted on your machine while cloud sync, social tags, and Friends ACL run directly over the GitHub API."
                className="py-5"
              />
              <GithubBrowserAuthPanel
                compact
                onSuccess={ghUser => {
                  setUser(ghUser);
                  setAuthMode('github');
                  addToast({ type: 'success', title: `Connected as @${ghUser.login}` });
                }}
              />
            </div>
          )}
        </div>
      </Card>

      {/* Social Links: Discord & Telegram (GitHub mode) */}
      {isGithubConnected && (
        <Card padding="none">
          <div className="flex items-center justify-between border-b border-border-primary px-5 py-4">
            <div>
              <h2 className="text-base font-semibold text-text-primary">Social Links (Profile Card)</h2>
              <p className="text-xs text-text-muted">
                Saved directly into your GitHub profile file (<code className="font-mono">shulkersync/profile.json</code>). No bots required.
              </p>
            </div>
          </div>
          <div className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-border-primary bg-bg-tertiary/40 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 font-mono text-xs font-semibold text-text-primary">
                  <MessageSquare className="h-3.5 w-3.5 text-accent-primary" />
                  DISCORD HANDLE / ID
                </div>
                <Input
                  placeholder="username or @handle"
                  value={discordTag}
                  onChange={e => setDiscordTag(e.target.value)}
                  aria-label="Discord tag"
                />
              </div>

              <div className="rounded-lg border border-border-primary bg-bg-tertiary/40 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 font-mono text-xs font-semibold text-text-primary">
                  <Send className="h-3.5 w-3.5 text-semantic-info" />
                  TELEGRAM USERNAME
                </div>
                <Input
                  placeholder="@telegram_user"
                  value={telegramTag}
                  onChange={e => setTelegramTag(e.target.value)}
                  aria-label="Telegram username"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-text-muted">
                Tip: Create a public repo named <code className="font-mono text-text-secondary">shulker-profile</code> to automatically expose these tags to friends who add you.
              </p>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={savingProfile || !repository}
                onClick={() => void handleSaveSocialTags()}
                leftIcon={
                  savingProfile ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )
                }
              >
                {savingProfile ? 'Saving…' : 'Save Profile'}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Local Discord RPC (Works in both GitHub & Guest mode!) */}
      <Card padding="none">
        <div className="flex items-center justify-between border-b border-border-primary px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-border-primary bg-bg-tertiary">
              <Radio className="h-4 w-4 text-accent-primary" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-text-primary">Local Discord Rich Presence (IPC)</h2>
              <p className="text-xs text-text-muted">
                Broadcasts live server name, online players, Minecraft version, and in-game world time directly to your local Discord client.
              </p>
            </div>
          </div>
          <Switch
            checked={discordRpcEnabled}
            onChange={e => void handleToggleDiscordRpc(e.target.checked)}
            aria-label="Enable Local Discord RPC"
          />
        </div>

        <div className="space-y-4 p-5">
          {/* Live Discord Rich Presence Preview */}
          <div className="rounded-xl border border-border-primary bg-bg-primary/65 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
              <div className="flex items-center gap-2">
                <span className="text-text-muted">IPC STATUS:</span>
                <Badge variant={rpcStatus?.connected ? 'success' : 'neutral'} size="sm">
                  {rpcStatus?.connected
                    ? rpcStatus.discordUsername
                      ? `CONNECTED · @${rpcStatus.discordUsername}`
                      : 'CONNECTED TO DISCORD'
                    : discordRpcEnabled
                      ? 'WAITING FOR DISCORD'
                      : 'DISABLED'}
                </Badge>
              </div>
              {discordRpcEnabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleReconnectRpc()}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  Reconnect
                </Button>
              )}
            </div>

            <div className="flex items-center gap-3.5 rounded-xl border border-border-primary/80 bg-bg-tertiary/45 p-3">
              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-border-secondary bg-bg-secondary">
                <img
                  src={shulkerSyncIcon}
                  alt="ShulkerSync"
                  className="h-full w-full object-cover"
                />
                <span
                  className={cn(
                    'absolute bottom-1 right-1 h-2.5 w-2.5 rounded-full ring-2 ring-bg-secondary',
                    rpcStatus?.connected ? 'bg-semantic-success' : 'bg-text-muted/60',
                  )}
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                  Playing ShulkerSync
                </p>
                <p className="mt-0.5 truncate text-sm font-medium text-text-primary">
                  {rpcStatus?.details || 'In ShulkerSync'}
                </p>
                <p className="truncate text-xs text-text-secondary">
                  {rpcStatus?.state || 'Minecraft Server Manager'}
                </p>
              </div>
            </div>

            {rpcStatus?.lastError && (
              <p className="font-mono text-[11px] text-semantic-warning">
                {rpcStatus.lastError}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Input
              label="Discord Application Client ID"
              placeholder="Paste your Discord App Client ID (optional)"
              value={rpcClientIdInput}
              onChange={e => setRpcClientIdInput(e.target.value)}
              className="flex-1 font-mono"
            />
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleSaveRpcClientId()}>
              Apply ID
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
              onClick={() => void openExternalUrl('https://discord.com/developers/applications')}
            >
              Dev Portal
            </Button>
          </div>
          <p className="text-[11px] text-text-muted">
            To show your custom icon in Discord, create an app in the Discord Developer Portal named{' '}
            <code className="font-mono text-text-secondary">ShulkerSync</code>, upload{' '}
            <code className="font-mono text-text-secondary">ShulkerSyncIcon.png</code> under{' '}
            <strong className="text-text-secondary">Rich Presence → Art Assets</strong> with key{' '}
            <code className="font-mono text-text-secondary">shulkersync_logo</code>, and paste its Application ID above.
          </p>
        </div>
      </Card>

      {/* Private Storage Repository Management (GitHub Mode only — owned private repos only!) */}
      {isGithubConnected && (
        <>
          <Card padding="none">
            <div className="flex items-center justify-between border-b border-border-primary px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-text-primary">Private Storage Repository</h2>
                <p className="text-xs text-text-muted">
                  Only your own <strong className="text-text-primary">Private</strong> repositories can be bound as your ShulkerSync vault.
                </p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setTutorialOpen(true)}>
                Setup guide
              </Button>
            </div>

            <div className="space-y-4 p-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Select
                  label="Select Your Private Repository"
                  value={repository?.fullName ?? ''}
                  onChange={e => {
                    if (e.target.value) void handleBindPrivateRepo(e.target.value);
                  }}
                  options={[
                    { value: '', label: 'Choose a private repository…' },
                    ...repositories.map(item => ({
                      value: item.fullName,
                      label: `${item.fullName} · Private · ${item.permission}`,
                    })),
                  ]}
                  disabled={loadingRepositories || bindingRepo}
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void refreshRepositories()}
                  disabled={loadingRepositories || bindingRepo}
                  leftIcon={
                    loadingRepositories ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )
                  }
                >
                  Refresh
                </Button>
              </div>

              <AsciiDivider label="or create a new private vault" />

              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Input
                  placeholder="shulkersync-vault"
                  value={newVaultName}
                  onChange={e => setNewVaultName(e.target.value)}
                  leftIcon={<FolderGit2 className="h-4 w-4" />}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="primary"
                  disabled={creatingVault || bindingRepo || !newVaultName.trim()}
                  onClick={() => void handleCreatePrivateVault()}
                  leftIcon={
                    creatingVault ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4" />
                    )
                  }
                >
                  {creatingVault ? 'Creating…' : 'Create & Bind Vault'}
                </Button>
              </div>

              <AsciiDivider label="or enter private owner/repo" />

              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Input
                  placeholder={`${user?.login}/shulkersync-vault`}
                  value={manualRepo}
                  onChange={e => setManualRepo(e.target.value)}
                  leftIcon={<FolderGit2 className="h-4 w-4" />}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bindingRepo || !manualRepo.trim()}
                  onClick={() => void handleBindPrivateRepo(manualRepo)}
                  leftIcon={
                    bindingRepo ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )
                  }
                >
                  Verify &amp; Bind
                </Button>
              </div>
            </div>
          </Card>

          <Card padding="none">
            <div className="flex items-center gap-3 border-b border-border-primary px-5 py-4">
              <Cloud className="h-4 w-4 text-accent-primary" />
              <div>
                <h2 className="text-base font-semibold text-text-primary">Application &amp; Theme Cloud Sync</h2>
                <p className="text-xs text-text-muted">
                  Sync theme, accent color, server configurations, recent logs, and modpack lists to your private vault.
                </p>
              </div>
            </div>
            <div className="space-y-4 p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs text-text-secondary">
                  <p>Secrets (Git tokens, RCON passwords, S3 keys) are always excluded.</p>
                  {lastSyncedAt && (
                    <p className="mt-1 font-mono text-text-muted">
                      Last sync: {new Date(lastSyncedAt).toLocaleString()} · {lastSyncAction}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void runSync('pull')}
                    disabled={syncing || !repository}
                  >
                    Pull
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void runSync('push')}
                    disabled={syncing || !repository}
                  >
                    Push
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => void runSync('sync')}
                    disabled={syncing || !repository}
                    leftIcon={
                      syncing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Cloud className="h-3.5 w-3.5" />
                      )
                    }
                  >
                    {syncing ? 'Syncing…' : 'Sync Now'}
                  </Button>
                </div>
              </div>
              {error && (
                <p role="alert" className="text-xs text-semantic-error">
                  {error}
                </p>
              )}
            </div>
          </Card>
        </>
      )}

      {!isGithubConnected && error && (
        <p role="alert" className="text-xs text-semantic-error">
          {error}
        </p>
      )}

      <Modal
        isOpen={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        title="Private Vault Setup Guide"
        size="lg"
      >
        <div className="space-y-4 text-sm text-text-secondary">
          <ol className="list-decimal space-y-2.5 pl-5">
            <li>
              Create a new repository on GitHub and set visibility to{' '}
              <strong className="text-text-primary">Private</strong>.
            </li>
            <li>
              Generate a classic Personal Access Token with the <code className="font-mono">repo</code> scope.
            </li>
            <li>
              Bind that repository here — ShulkerSync automatically initializes{' '}
              <code className="font-mono">shulkersync/profile.json</code>,{' '}
              <code className="font-mono">friends.json</code>, and{' '}
              <code className="font-mono">shulkersync-sync/data-v1.json</code>.
            </li>
          </ol>
          <p className="flex items-start gap-2 rounded-lg border border-border-primary bg-bg-tertiary/50 p-3 text-xs">
            <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-accent-primary" />
            Friends &amp; shared servers are managed purely through the Friends &amp; ACL tab—never by manually picking other people’s repositories here.
          </p>
        </div>
        <Modal.Footer>
          <Button type="button" variant="secondary" onClick={() => setTutorialOpen(false)}>
            Close
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void openExternalUrl('https://github.com/new')}
          >
            Open github.com/new
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}

// ========================================
// General Tab
// ========================================

function GeneralTab() {
  const { preferences, setPreference } = useAppPreferencesStore();
  const { t, lang, setLang } = useT();
  const { addToast } = useToast();

  const handleClearCache = () => {
    localStorage.removeItem('shulkersync-minecraft-releases');
    addToast({ type: 'success', title: 'Cache cleared', message: 'Release manifest cache was cleared.' });
  };

  return (
    <div className="space-y-5">
      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">{t('settings.language.title')}</h2>
          <p className="mt-0.5 text-xs text-text-muted">{t('settings.language.subtitle')}</p>
        </div>
        <div className="grid gap-3 p-5 sm:grid-cols-2">
          {(
            [
              { id: 'en', label: 'English', native: 'English (US)' },
              { id: 'ru', label: 'Русский', native: 'Русский (RU)' },
            ] as const
          ).map(item => {
            const active = lang === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setLang(item.id);
                  addToast({
                    type: 'success',
                    title: item.id === 'ru' ? 'Язык переключён на Русский' : 'Language switched to English',
                  });
                }}
                className={cn(
                  'flex items-center justify-between rounded-xl border px-4 py-3 text-left transition-all',
                  active
                    ? 'border-accent-primary bg-accent-primary/12 shadow-sm'
                    : 'border-border-primary bg-bg-tertiary/40 hover:border-border-secondary',
                )}
              >
                <div>
                  <p className="text-sm font-semibold text-text-primary">{item.label}</p>
                  <p className="font-mono text-[11px] text-text-muted">{item.native}</p>
                </div>
                {active && (
                  <Badge variant="primary" size="sm" className="font-mono text-[10px]">
                    ACTIVE
                  </Badge>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">{t('settings.startup.title')}</h2>
        </div>
        <div className="space-y-4 p-5">
          <SettingToggleRow
            title="Minimize to tray"
            description="Keep app running in background when closed"
            checked={preferences.minimizeToTray}
            onChange={v => setPreference('minimizeToTray', v)}
          />
          <SettingToggleRow
            title="Auto-start servers"
            description="Automatically start favorite servers on launch"
            checked={preferences.autoStartServers}
            onChange={v => setPreference('autoStartServers', v)}
          />
          <SettingToggleRow
            title="Check for updates"
            description="Automatically check for new ShulkerSync releases"
            checked={preferences.checkForUpdates}
            onChange={v => setPreference('checkForUpdates', v)}
          />
        </div>
      </Card>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">Notifications</h2>
        </div>
        <div className="space-y-4 p-5">
          <SettingToggleRow
            title="Server events"
            description="Notify when a server starts, stops, or crashes"
            checked={preferences.serverEventsNotifications}
            onChange={v => setPreference('serverEventsNotifications', v)}
          />
          <SettingToggleRow
            title="Backup notifications"
            description="Notify when backups complete or fail"
            checked={preferences.backupNotifications}
            onChange={v => setPreference('backupNotifications', v)}
          />
          <SettingToggleRow
            title="Sync notifications"
            description="Notify when Git sync completes or hits conflicts"
            checked={preferences.syncNotifications}
            onChange={v => setPreference('syncNotifications', v)}
          />
        </div>
      </Card>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">Data Management</h2>
        </div>
        <div className="space-y-4 p-5">
          <SettingToggleRow
            title="Auto-clean old logs"
            description="Automatically remove logs older than 30 days"
            checked={preferences.cleanOldLogs}
            onChange={v => setPreference('cleanOldLogs', v)}
          />
          <SettingToggleRow
            title="Compress backups"
            description="Use gzip compression for backup archives"
            checked={preferences.compressBackups}
            onChange={v => setPreference('compressBackups', v)}
          />
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={handleClearCache}
          >
            Clear Cached Manifests
          </Button>
        </div>
      </Card>
    </div>
  );
}

function SettingToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="cursor-reactive flex items-center justify-between gap-4 rounded-xl border border-border-primary/75 bg-bg-tertiary/30 px-4 py-3 transition-colors hover:border-border-secondary">
      <div>
        <p className="text-sm font-medium text-text-primary">{title}</p>
        <p className="text-xs text-text-muted">{description}</p>
      </div>
      <Switch checked={checked} onChange={e => onChange(e.target.checked)} aria-label={title} />
    </div>
  );
}

// ========================================
// Appearance Tab
// ========================================

function AppearanceTab({ theme, setTheme }: { theme: Theme; setTheme: (t: Partial<Theme>) => void }) {
  const { authMode, repository } = useGithubAccountStore();
  const isMonochrome = theme.accentColor === 'monochrome';
  const colorInputValue = /^#[\da-f]{6}$/i.test(theme.accentColor) ? theme.accentColor : '#ffffff';

  return (
    <div className="space-y-5">
      <Card padding="none">
        <div className="flex items-center justify-between border-b border-border-primary px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-text-primary">Theme Mode</h2>
            <p className="text-xs text-text-muted">
              Defaults to System OS preference with live switching
              {authMode === 'github' && repository ? ` (+ synced to ${repository.fullName})` : ''}.
            </p>
          </div>
        </div>
        <div className="p-6">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            {(['system', 'dark', 'light'] as const).map(mode => (
              <InteractiveGlassCard
                key={mode}
                padding="md"
                tiltDegree={4.5}
                selected={theme.mode === mode}
                onClick={() => setTheme({ mode })}
                className="cursor-pointer"
              >
                <div className="flex flex-col items-center gap-3 py-1">
                  <div
                    className={cn(
                      'flex h-10 w-16 items-center justify-center rounded-xl border border-border-secondary shadow-sm',
                      mode === 'light'
                        ? 'bg-[#f4f4f6] text-[#0a0a0c]'
                        : mode === 'dark'
                          ? 'bg-[#09090b] text-[#fafafc]'
                          : 'bg-gradient-to-r from-[#09090b] via-[#1c1c22] to-[#f4f4f6] text-white'
                    )}
                  >
                    {mode === 'light' && <Sun className="h-4 w-4" />}
                    {mode === 'dark' && <Moon className="h-4 w-4" />}
                    {mode === 'system' && <Monitor className="h-4 w-4 mix-blend-difference" />}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-semibold capitalize text-text-primary">
                      {mode}
                    </span>
                    {mode === 'system' && (
                      <span className="rounded border border-border-primary bg-bg-tertiary/80 px-1.5 py-0.5 font-mono text-[9px] uppercase text-text-muted">
                        Auto
                      </span>
                    )}
                  </div>
                  {theme.mode === mode && (
                    <CheckCircle className="absolute right-3 top-3 h-4 w-4 text-text-primary" />
                  )}
                </div>
              </InteractiveGlassCard>
            ))}
          </div>
        </div>
      </Card>

      <Card padding="none">
        <div className="flex items-center justify-between border-b border-border-primary px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-text-primary">Accent Palette</h2>
            <p className="text-xs text-text-muted">
              Spatial monochrome adapts pure white in Dark Mode and deep carbon black in Light Mode.
            </p>
          </div>
          {!isMonochrome && (
            <Button variant="ghost" size="sm" onClick={() => setTheme({ accentColor: 'monochrome' })}>
              Reset to Monochrome
            </Button>
          )}
        </div>
        <div className="space-y-5 p-6">
          {/* Primary Monochrome Default Option */}
          <button
            type="button"
            onClick={() => setTheme({ accentColor: 'monochrome' })}
            className={cn(
              'flex w-full items-center justify-between gap-4 rounded-2xl border p-4 text-left transition-all active:scale-[0.99]',
              isMonochrome
                ? 'border-accent-primary bg-accent-primary/10 shadow-glow'
                : 'border-border-primary bg-bg-tertiary/35 hover:border-border-secondary'
            )}
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 overflow-hidden rounded-xl border border-border-secondary shadow-sm">
                <span className="h-full w-1/2 bg-[#09090B]" />
                <span className="h-full w-1/2 bg-[#FFFFFF]" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-text-primary">
                    Spatial Monochrome
                  </span>
                  <Badge variant="neutral" size="sm" className="font-mono text-[10px]">
                    DEFAULT
                  </Badge>
                </div>
                <p className="mt-0.5 text-xs text-text-muted">
                  Pure white (#FFFFFF) on obsidian glass in Dark · Deep carbon (#0A0A0C) on alabaster glass in Light
                </p>
              </div>
            </div>
            {isMonochrome && <CheckCircle className="h-5 w-5 shrink-0 text-text-primary" />}
          </button>

          {/* Optional Custom Accent Override */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border-primary pt-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="mr-1 font-mono text-xs text-text-muted">Optional tint:</span>
              {['#d4d4d8', '#94a3b8', '#7c9cbf', '#52b788', '#d4a373', '#b8a9c9'].map(color => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setTheme({ accentColor: color })}
                  className={cn(
                    'h-8 w-8 rounded-lg border transition-transform hover:scale-110 active:scale-95',
                    theme.accentColor.toLowerCase() === color
                      ? 'scale-110 border-text-primary ring-2 ring-text-primary/30'
                      : 'border-border-secondary'
                  )}
                  style={{ backgroundColor: color }}
                  aria-label={`Accent color ${color}`}
                />
              ))}
            </div>
            <div className="flex items-center gap-2.5">
              <Input
                type="color"
                aria-label="Custom accent color"
                value={colorInputValue}
                onChange={e => setTheme({ accentColor: e.target.value })}
                fullWidth={false}
              />
              <span className="font-mono text-xs text-text-muted">
                {isMonochrome ? 'monochrome' : theme.accentColor}
              </span>
            </div>
          </div>
        </div>
      </Card>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">Interface Density &amp; Motion</h2>
        </div>
        <div className="space-y-4 p-5">
          <SettingToggleRow
            title="Compact mode"
            description="Tighter typography and spacing for higher information density"
            checked={theme.compactMode}
            onChange={v => setTheme({ compactMode: v })}
          />
          <SettingToggleRow
            title="Snappy animations"
            description="Enable fast 140–220ms transitions across views and drawers"
            checked={theme.animations}
            onChange={v => setTheme({ animations: v })}
          />
          <SettingToggleRow
            title="Reduce motion"
            description="Disable animated transitions and ASCII motion"
            checked={theme.reduceMotion}
            onChange={v => setTheme({ reduceMotion: v })}
          />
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
    })
      .then(stopListening => {
        if (active) unlisten = stopListening;
        else stopListening();
      })
      .catch(error => {
        if (active)
          addToast({
            type: 'error',
            title: 'Could not receive Java download progress',
            message: String(error),
          });
      });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [downloadingVersion]);

  const handleAddManual = async () => {
    const clean = javaPath.trim();
    if (!clean) return;
    if (isTauri()) {
      try {
        const res = await verifyJavaRuntime({ javaPath: clean });
        if (!res.valid) {
          addToast({
            type: 'error',
            title: 'Invalid Java executable',
            message: res.message,
          });
          return;
        }
        onAdd({
          path: res.resolvedPath,
          version: res.version,
          vendor: res.vendor,
          architecture: res.architecture === 'arm64' ? 'arm64' : 'x64',
          isDefault: installations.length === 0,
        });
        setJavaPath('');
        addToast({
          type: 'success',
          title: `Verified Java ${res.version}`,
          message: `${res.vendor} (${res.architecture})`,
        });
        return;
      } catch (err) {
        addToast({ type: 'error', title: 'Java check failed', message: String(err) });
        return;
      }
    }
    onAdd({
      path: clean,
      version: 'Custom',
      vendor: 'Manual',
      architecture: 'x64',
      isDefault: installations.length === 0,
    });
    setJavaPath('');
    addToast({ type: 'success', title: 'Java installation added' });
  };

  const handleTestRuntime = async (path: string) => {
    if (!isTauri()) return;
    try {
      const res = await verifyJavaRuntime({ javaPath: path });
      addToast({
        type: res.valid ? 'success' : 'error',
        title: res.valid ? `Java ${res.version} works` : 'Java runtime check failed',
        message: res.message,
      });
    } catch (err) {
      addToast({ type: 'error', title: 'Verification failed', message: String(err) });
    }
  };

  const handleDownload = async (version: string) => {
    setDownloadingVersion(version);
    setDownloadProgress(0);
    setDownloadStage('download');
    try {
      const path = await downloadJava(version);
      const detected = await detectJavaInstallations();
      if (detected.some(java => java.path === path)) {
        detected.forEach(onAdd);
      } else {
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
    <div className="space-y-5">
      <Card padding="none">
        <div className="flex items-center justify-between border-b border-border-primary px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-text-primary">Detected Java Runtimes</h2>
            <p className="text-xs text-text-muted">
              Scans JAVA_HOME, Program Files, Adoptium/Temurin, Winget, Scoop, and ShulkerSync downloads.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={onDetect}
            loading={detecting}
            disabled={loading}
          >
            Auto-Detect
          </Button>
        </div>
        <div className="p-5">
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-accent-primary" />
            </div>
          ) : installations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-primary py-8 text-center text-sm text-text-muted">
              <p className="font-medium text-text-primary">No Java runtimes registered yet</p>
              <p className="mt-1 text-xs">Click Auto-Detect above or download Temurin 8 / 11 / 17 / 21 / 25 LTS below.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {installations.map((java, index) => (
                <div
                  key={`${java.path}-${index}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border-primary bg-bg-tertiary/40 p-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {java.isDefault && (
                      <Badge variant="primary" size="sm">
                        DEFAULT
                      </Badge>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-text-primary">
                        {java.vendor} <span className="font-mono text-accent-primary">{java.version}</span>
                      </p>
                      <p className="truncate font-mono text-xs text-text-muted">{java.path}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge variant="neutral" size="sm">
                      {java.architecture}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void handleTestRuntime(java.path)}
                      aria-label="Test Java runtime"
                      title="Verify Java runtime"
                    >
                      <CheckCircle className="h-3.5 w-3.5" />
                    </Button>
                    {!java.isDefault && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => onAdd({ ...java, isDefault: true })}
                        aria-label="Set as default"
                      >
                        <Star className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => onRemove(java.path)}
                      aria-label="Remove"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">Download Java (Eclipse Temurin)</h2>
          <p className="text-xs text-text-muted">
            Downloads and extracts official Adoptium JDK archives into ShulkerSync’s managed folder.
          </p>
        </div>
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(['25', '21', '17', '11', '8'] as const).map(version => (
              <Button
                key={version}
                variant="secondary"
                onClick={() => void handleDownload(version)}
                disabled={downloadingVersion !== null}
                className="justify-start text-left h-auto py-2.5"
                leftIcon={
                  downloadingVersion === version ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <Download className="h-4 w-4 shrink-0" />
                  )
                }
              >
                <span className="flex flex-col items-start leading-tight">
                  <span className="text-xs font-semibold">
                    {downloadingVersion === version
                      ? `Java ${version}: ${downloadProgress}%`
                      : `Install Java ${version} LTS`}
                  </span>
                  <span className="font-mono text-[10px] text-text-muted">
                    {JAVA_VERSION_INFO[version]?.mcRange}
                  </span>
                </span>
              </Button>
            ))}
          </div>

          {downloadingVersion && (
            <div
              className="rounded-lg border border-border-primary bg-bg-primary/70 p-3.5 space-y-2"
              role="status"
              aria-live="polite"
            >
              <CliProgressBar
                value={downloadProgress}
                label={
                  downloadStage === 'extract'
                    ? `Extracting Temurin ${downloadingVersion}…`
                    : downloadStage === 'complete'
                      ? 'Finalizing runtime…'
                      : `Downloading Temurin ${downloadingVersion}…`
                }
              />
              <div className="progress">
                <div className="progress-bar" style={{ width: `${downloadProgress}%` }} />
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">Add Custom Java Path</h2>
        </div>
        <div className="p-5 space-y-2">
          <div className="flex gap-2">
            <Input
              value={javaPath}
              onChange={e => setJavaPath(e.target.value)}
              placeholder="C:\Program Files\Eclipse Adoptium\jdk-21\bin\java.exe"
              leftIcon={<ExternalLink className="h-4 w-4" />}
            />
            <Button variant="primary" onClick={handleAddManual} disabled={!javaPath.trim()}>
              Add
            </Button>
          </div>
          <p className="text-xs text-text-muted">Full path to a java executable.</p>
        </div>
      </Card>
    </div>
  );
}

// ========================================
// Advanced Tab
// ========================================

function AdvancedTab({
  onExport,
  onImport,
}: {
  onExport: () => void;
  onImport: (file: File) => void;
}) {
  const [importOpen, setImportOpen] = useState(false);
  const { addToast } = useToast();
  const { preferences, setPreference } = useAppPreferencesStore();
  const setTheme = useUIStore(state => state.setTheme);
  const [cfKeyInput, setCfKeyInput] = useState('');
  const [cfHasKey, setCfHasKey] = useState(false);
  const [cfSaving, setCfSaving] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    getCurseForgeApiKeyStatus()
      .then(setCfHasKey)
      .catch(() => {});
  }, []);

  const handleSaveCfKey = async () => {
    setCfSaving(true);
    try {
      const saved = await setCurseForgeApiKey(cfKeyInput.trim() || null);
      setCfHasKey(saved);
      setCfKeyInput('');
      addToast({
        type: 'success',
        title: saved ? 'CurseForge API key saved' : 'Cleared CurseForge API key',
        message: saved
          ? 'Using official api.curseforge.com endpoint (stored in OS keyring).'
          : 'Reverted to built-in zero-config CurseForge proxy.',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not save API key', message: String(cause) });
    } finally {
      setCfSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setTheme(DEFAULT_THEME);
    addToast({ type: 'success', title: 'Appearance reset to defaults' });
  };

  return (
    <div className="space-y-5">
      <Card padding="none">
        <div className="flex items-center justify-between border-b border-border-primary px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-text-primary">CurseForge API Key (Optional)</h2>
            <p className="text-xs text-text-muted">
              CurseForge works out of the box via a built-in proxy. Provide your own key for higher rate limits on the official API.
            </p>
          </div>
          <Badge variant={cfHasKey ? 'success' : 'neutral'} size="sm">
            {cfHasKey ? 'OFFICIAL KEY' : 'BUILTIN PROXY'}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 p-5">
          <Input
            type="password"
            value={cfKeyInput}
            onChange={e => setCfKeyInput(e.target.value)}
            placeholder={cfHasKey ? '•••••••••••••••• (enter new key to replace)' : '$2a$10$... (optional CurseForge Core API key)'}
            className="min-w-[260px] flex-1 font-mono text-xs"
          />
          <Button
            variant="primary"
            size="sm"
            loading={cfSaving}
            disabled={!cfKeyInput.trim()}
            onClick={() => void handleSaveCfKey()}
          >
            Save Key
          </Button>
          {cfHasKey && (
            <Button
              variant="secondary"
              size="sm"
              loading={cfSaving}
              onClick={() => {
                setCfKeyInput('');
                void (async () => {
                  setCfSaving(true);
                  try {
                    const saved = await setCurseForgeApiKey(null);
                    setCfHasKey(saved);
                    addToast({ type: 'info', title: 'Removed CurseForge API key', message: 'Using built-in proxy.' });
                  } finally {
                    setCfSaving(false);
                  }
                })();
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </Card>
      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">Configuration Backup</h2>
        </div>
        <div className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-text-primary">Export Configuration</p>
              <p className="text-xs text-text-muted">Download servers and theme preferences as JSON</p>
            </div>
            <Button variant="primary" size="sm" leftIcon={<Download className="h-3.5 w-3.5" />} onClick={onExport}>
              Export
            </Button>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-text-primary">Import Configuration</p>
              <p className="text-xs text-text-muted">Restore from a previously exported JSON file</p>
            </div>
            <Button variant="outline" size="sm" leftIcon={<Upload className="h-3.5 w-3.5" />} onClick={() => setImportOpen(true)}>
              Import
            </Button>
          </div>
        </div>
      </Card>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">Developer Options</h2>
        </div>
        <div className="space-y-4 p-5">
          <SettingToggleRow
            title="Debug logging"
            description="Enable verbose diagnostics in console"
            checked={preferences.debugLogging}
            onChange={v => setPreference('debugLogging', v)}
          />
          <SettingToggleRow
            title="Show Tauri devtools"
            description="Open WebView inspector on startup"
            checked={preferences.showDevtools}
            onChange={v => setPreference('showDevtools', v)}
          />
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={handleResetDefaults}
          >
            Reset Theme to Defaults
          </Button>
        </div>
      </Card>

      <Modal isOpen={importOpen} onClose={() => setImportOpen(false)} title="Import Configuration" size="md">
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            Select a configuration JSON file to merge with your local servers and theme.
          </p>
          <Input
            type="file"
            accept=".json"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) {
                onImport(file);
                setImportOpen(false);
              }
            }}
          />
        </div>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setImportOpen(false)}>
            Cancel
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}

// ========================================
// About Tab
// ========================================

function AboutTab() {
  const appVersion = useAppVersion();
  const { addToast } = useToast();
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    void listen<AppUpdateProgress>('app-update-progress', event => {
      setUpdateProgress(event.payload);
    }).then(fn => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const openLink = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not open link', message: String(cause) });
    }
  };

  const handleCheckUpdates = async () => {
    if (!isTauri()) return;
    setCheckingUpdate(true);
    try {
      const info = await checkAppUpdate();
      setUpdateInfo(info);
      if (info.updateAvailable) {
        addToast({
          type: 'info',
          title: `Update v${info.latestVersion} available!`,
          message: 'Click "Download & Install MSI" to upgrade ShulkerSync.',
        });
      } else {
        addToast({
          type: 'success',
          title: `ShulkerSync v${info.currentVersion} is up to date`,
        });
      }
    } catch (cause) {
      addToast({ type: 'error', title: 'Update check failed', message: String(cause) });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.msiDownloadUrl) return;
    setInstallingUpdate(true);
    try {
      await installAppUpdate(
        updateInfo.msiDownloadUrl,
        updateInfo.msiFileName || `ShulkerSync-${updateInfo.latestVersion}.msi`,
      );
    } catch (cause) {
      addToast({ type: 'error', title: 'Update installation failed', message: String(cause) });
      setInstallingUpdate(false);
      setUpdateProgress(null);
    }
  };

  return (
    <div className="space-y-5">
      <InteractiveGlassCard padding="lg" tiltDegree={2} className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-border-secondary bg-bg-tertiary/75 shadow-sm">
          <img src={shulkerSyncIcon} alt="ShulkerSync" className="h-full w-full object-cover" />
        </div>
        <h2 className="font-mono text-2xl font-bold text-text-primary">ShulkerSync</h2>
        <p className="mt-1 text-sm text-text-muted">
          Zero-Backend Minecraft Server Manager with GitHub Vault Sync &amp; ACL
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Badge variant="primary">v{appVersion}</Badge>
          <Badge variant="neutral">Tauri 2.0 + React 18</Badge>
          <Badge variant="neutral">Rust + TypeScript</Badge>
        </div>
      </InteractiveGlassCard>

      {/* GitHub Releases Auto-Updater Card */}
      <Card padding="none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-primary px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-text-primary">
              Auto-Updates (GitHub Releases · MSI)
            </h2>
            <p className="text-xs text-text-muted">
              Checks <code className="font-mono text-text-secondary">github.com/mtpssss/ShulkerSync</code> for new Windows MSI releases.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={checkingUpdate || installingUpdate}
            leftIcon={<RefreshCw className={cn('h-3.5 w-3.5', checkingUpdate && 'animate-spin')} />}
            onClick={() => void handleCheckUpdates()}
          >
            {checkingUpdate ? 'Checking…' : 'Check for Updates'}
          </Button>
        </div>
        <div className="space-y-3 p-5">
          {updateInfo ? (
            <div className="space-y-3 rounded-xl border border-border-primary bg-bg-tertiary/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono text-xs">
                  <Badge variant={updateInfo.updateAvailable ? 'primary' : 'success'} size="sm">
                    {updateInfo.updateAvailable
                      ? `NEW v${updateInfo.latestVersion}`
                      : `UP TO DATE (v${updateInfo.currentVersion})`}
                  </Badge>
                  <span className="text-text-secondary">{updateInfo.releaseName}</span>
                </div>
                {updateInfo.updateAvailable && updateInfo.msiDownloadUrl && (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={installingUpdate}
                    leftIcon={
                      installingUpdate ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )
                    }
                    onClick={() => void handleInstallUpdate()}
                  >
                    {installingUpdate
                      ? `Downloading ${updateProgress?.percent ?? 0}%…`
                      : 'Download & Install MSI'}
                  </Button>
                )}
              </div>
              {installingUpdate && updateProgress && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between font-mono text-[11px] text-text-secondary">
                    <span>{updateProgress.message}</span>
                    <span>{updateProgress.percent}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-bg-primary/80">
                    <div
                      className="h-full rounded-full bg-accent-primary shadow-glow transition-[width] duration-200"
                      style={{ width: `${Math.min(100, Math.max(4, updateProgress.percent))}%` }}
                    />
                  </div>
                </div>
              )}
              {updateInfo.releaseNotes && (
                <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-lg border border-border-primary bg-bg-primary/60 p-3 font-mono text-[11px] text-text-secondary">
                  {updateInfo.releaseNotes}
                </pre>
              )}
            </div>
          ) : (
            <p className="text-xs text-text-muted">
              ShulkerSync automatically checks for new MSI releases on startup, or click <strong>Check for Updates</strong> above.
            </p>
          )}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <InteractiveGlassCard padding="lg" tiltDegree={5} className="text-center items-center space-y-2.5">
          <Github className="mx-auto h-7 w-7 text-text-primary" />
          <h3 className="text-sm font-semibold text-text-primary">Open Source</h3>
          <p className="text-xs text-text-muted">MIT Licensed on GitHub</p>
          <Button
            variant="secondary"
            size="sm"
            rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
            onClick={() => void openLink('https://github.com/mtpssss/ShulkerSync')}
          >
            View Repository
          </Button>
        </InteractiveGlassCard>
        <InteractiveGlassCard padding="lg" tiltDegree={5} className="text-center items-center space-y-2.5">
          <Info className="mx-auto h-7 w-7 text-text-primary" />
          <h3 className="text-sm font-semibold text-text-primary">Releases</h3>
          <p className="text-xs text-text-muted">Official Windows MSI builds</p>
          <Button
            variant="secondary"
            size="sm"
            rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
            onClick={() => void openLink('https://github.com/mtpssss/ShulkerSync/releases')}
          >
            View Releases
          </Button>
        </InteractiveGlassCard>
        <InteractiveGlassCard padding="lg" tiltDegree={5} className="text-center items-center space-y-2.5">
          <AlertTriangle className="mx-auto h-7 w-7 text-text-primary" />
          <h3 className="text-sm font-semibold text-text-primary">Report Issue</h3>
          <p className="text-xs text-text-muted">Found a bug? Open an issue</p>
          <Button
            variant="secondary"
            size="sm"
            rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
            onClick={() => void openLink('https://github.com/mtpssss/ShulkerSync/issues/new')}
          >
            New Issue
          </Button>
        </InteractiveGlassCard>
      </div>

      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-4">
          <h2 className="text-base font-semibold text-text-primary">System &amp; Stack</h2>
        </div>
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
            <div className="rounded-lg border border-border-primary bg-bg-tertiary/40 p-2.5">
              <span className="text-text-muted">PLATFORM</span>
              <p className="mt-1 truncate text-text-primary">{navigator.platform}</p>
            </div>
            <div className="rounded-lg border border-border-primary bg-bg-tertiary/40 p-2.5">
              <span className="text-text-muted">LANGUAGE</span>
              <p className="mt-1 truncate text-text-primary">{navigator.language}</p>
            </div>
            <div className="rounded-lg border border-border-primary bg-bg-tertiary/40 p-2.5">
              <span className="text-text-muted">NETWORK</span>
              <p className="mt-1 truncate text-text-primary">{navigator.onLine ? 'Online' : 'Offline'}</p>
            </div>
            <div className="rounded-lg border border-border-primary bg-bg-tertiary/40 p-2.5">
              <span className="text-text-muted">RUNTIME</span>
              <p className="mt-1 truncate text-text-primary">{isTauri() ? 'Tauri Desktop' : 'Web Preview'}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {[
              { label: 'Tauri', url: 'https://tauri.app' },
              { label: 'React', url: 'https://react.dev' },
              { label: 'Tailwind CSS', url: 'https://tailwindcss.com' },
              { label: 'Rust', url: 'https://rust-lang.org' },
              { label: 'libgit2', url: 'https://libgit2.org' },
              { label: 'Modrinth', url: 'https://modrinth.com' },
            ].map(item => (
              <button
                key={item.label}
                type="button"
                onClick={() => void openLink(item.url)}
                className="inline-flex items-center gap-1 rounded border border-border-primary bg-bg-tertiary px-2.5 py-1 font-mono text-text-secondary hover:border-accent-primary/40 hover:text-accent-primary transition-colors"
              >
                {item.label}
                <ExternalLink className="h-3 w-3" />
              </button>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}
