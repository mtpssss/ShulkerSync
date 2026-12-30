import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  ChevronRight,
  Copy,
  Cpu,
  Crown,
  Database,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  Globe,
  Heart,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Swords,
  Terminal,
  Trash2,
  Undo2,
  UserCheck,
  UserMinus,
  Users,
  Utensils,
  MessageSquare,
  Skull,
  Navigation,
  Wand2,
  Send,
  Wifi,
} from 'lucide-react';
import { cn, formatBytes, formatDateTime } from '../lib/utils';
import { Button } from '../components/ui/Button';
import { Input, Select, Switch, Textarea } from '../components/ui/Input';
import { Badge, StatusBadge } from '../components/ui/Badge';
import { Card, StatCard } from '../components/ui/Card';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { DotMatrixWaveform } from '../components/ui/DotMatrixWaveform';
import { RollingNumber } from '../components/ui/RollingNumber';
import { PlayerHead } from '../components/ui/SafeImage';
import {
  AsciiEmptyState,
  MinecraftPixelIcon,
  serverTypeToPixelIcon,
} from '../components/ui/MinecraftArt';
import { DualRamSlider } from '../components/minecraft/DualRamSlider';
import { ConsolePage } from './Console';
import { BackupsPage } from './Backups';
import { SyncPage } from './Sync';
import { LogsPage } from './Logs';
import { useGithubAccountStore, useServersStore } from '../lib/store';
import { useServerEventsStore } from '../lib/serverEvents';
import { useToast } from '../components/ui/Toast';
import {
  acceptServerEula,
  applyCrashFix,
  cleanServerClientMods,
  detectJavaInstallations,
  downloadJava,
  getCrashFixes,
  getServerAutopilot,
  getServerPlayers,
  getServerTunnelStatuses,
  inspectServerPlayer,
  listServerFiles,
  materializeSharedServer,
  openExternalUrl,
  openLocalFolder,
  readServerProperties,
  restartServer,
  runPlayerAction,
  saveServerAutopilot,
  saveServerProperties,
  sendServerCommand,
  startServer,
  startServerTunnel,
  stopServer,
  stopServerTunnel,
  testDuckDns,
  updateServer as updateServerCommand,
  verifyJavaRuntime,
  type PlayerActionType,
} from '../lib/minecraftApi';
import { JAVA_VERSIONS, JAVA_VERSION_INFO, requiredJavaMajorForMc } from '../lib/types';
import type {
  CrashFixAction,
  DomainAccessMode,
  JavaInstallation,
  JavaVerificationResult,
  ServerAutopilotConfig,
  ServerConfig,
  ServerFileEntry,
  ServerPlayerRecord,
  ServerStatus,
  ServerTunnelStatus,
} from '../lib/types';

export type ServerDetailTabId =
  | 'overview'
  | 'players'
  | 'properties'
  | 'network'
  | 'console'
  | 'files'
  | 'backups'
  | 'sync'
  | 'java'
  | 'autopilot'
  | 'logs';

const SERVER_TABS: Array<{
  id: ServerDetailTabId;
  label: string;
  icon: typeof Activity;
}> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'players', label: 'Players', icon: Users },
  { id: 'network', label: 'Network', icon: Globe },
  { id: 'properties', label: 'server.properties', icon: FileCode2 },
  { id: 'console', label: 'Console', icon: Terminal },
  { id: 'files', label: 'Files / World', icon: Folder },
  { id: 'backups', label: 'Backups', icon: Database },
  { id: 'sync', label: 'Git Sync', icon: GitBranch },
  { id: 'java', label: 'Java & RAM', icon: Cpu },
  { id: 'autopilot', label: 'Autopilot', icon: Sparkles },
];

export function ServerDetailPage() {
  const { serverId, tab } = useParams<{ serverId: string; tab?: string }>();
  const navigate = useNavigate();
  const { servers, statuses, logs, selectServer, updateStatus, updateServer } = useServersStore();
  const isGuest = useGithubAccountStore(s => s.authMode === 'guest');
  const { addToast } = useToast();
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [tunnelStatus, setTunnelStatus] = useState<ServerTunnelStatus | null>(null);
  const [crashFixes, setCrashFixes] = useState<CrashFixAction[]>([]);
  const [applyingFixId, setApplyingFixId] = useState<string | null>(null);

  const server = serverId ? servers[serverId] : undefined;
  const status = serverId ? statuses[serverId] : undefined;
  const eventSignal = useServerEventsStore(s => (serverId ? s.signals[serverId] ?? null : null));
  const launchProgress = useServerEventsStore(s =>
    serverId ? s.launchProgress[serverId] ?? null : null,
  );

  useEffect(() => {
    if (serverId) selectServer(serverId);
  }, [serverId, selectServer]);

  useEffect(() => {
    if (!serverId || !isTauri()) return;
    getServerTunnelStatuses()
      .then(all => setTunnelStatus(all[serverId] ?? null))
      .catch(() => {});
    let unlisten: (() => void) | null = null;
    void listen<ServerTunnelStatus>('server-tunnel-status', event => {
      if (event.payload.serverId === serverId) {
        setTunnelStatus(event.payload);
      }
    }).then(fn => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [serverId]);

  const activeTab: ServerDetailTabId = useMemo(() => {
    const valid: ServerDetailTabId[] = [
      'overview',
      'players',
      'network',
      'properties',
      'console',
      'files',
      'backups',
      'sync',
      'java',
      'autopilot',
      'logs',
    ];
    return valid.includes(tab as ServerDetailTabId)
      ? (tab as ServerDetailTabId)
      : 'overview';
  }, [tab]);

  const switchTab = (nextTab: ServerDetailTabId) => {
    if (!serverId) return;
    if (nextTab === 'overview') {
      navigate(`/servers/${serverId}`);
    } else {
      navigate(`/servers/${serverId}/${nextTab}`);
    }
  };

  if (!server) {
    return (
      <div className="mx-auto max-w-3xl py-10">
        <AsciiEmptyState
          preset="shulker"
          tag="SERVER NOT FOUND"
          title="This server could not be located"
          description="Return to your Servers workspace to select an active server or create a new one."
          action={
            <Button
              variant="primary"
              leftIcon={<ArrowLeft className="h-4 w-4" />}
              onClick={() => navigate('/servers')}
            >
              Back to Servers
            </Button>
          }
        />
      </div>
    );
  }

  const state = status?.state || 'stopped';
  const isRunning = state === 'running';

  useEffect(() => {
    if (!serverId || !isTauri() || (state !== 'error' && !status?.crashReason)) {
      setCrashFixes([]);
      return;
    }
    let active = true;
    getCrashFixes(serverId)
      .then(list => {
        if (active) setCrashFixes(list);
      })
      .catch(() => {
        if (active) setCrashFixes([]);
      });
    return () => {
      active = false;
    };
  }, [serverId, state, status?.crashReason]);

  const handleApplyCrashFix = async (fix: CrashFixAction) => {
    if (!server) return;
    setApplyingFixId(fix.id);
    try {
      const msg = await applyCrashFix(server.id, fix.kind, fix.value);
      addToast({ type: 'success', title: `Crash Doctor: ${fix.label}`, message: msg });
      setCrashFixes([]);
      await handleStart();
    } catch (cause) {
      addToast({ type: 'error', title: 'Auto-fix failed', message: String(cause) });
    } finally {
      setApplyingFixId(null);
    }
  };
  const acl = server.aclPermissions;
  const allowStartStop = acl ? acl.canStartStop : true;
  const allowEdit = acl ? acl.canEditConfigMods : true;
  const canStart = allowStartStop && (state === 'stopped' || state === 'error');
  const canStop = allowStartStop && isRunning;

  const handleStart = async () => {
    updateStatus(server.id, {
      state: 'starting',
      crashReason: null,
      crashDetails: null,
    });
    try {
      if (server.sharedOwner || server.serverDir.replace(/\\/g, '/').startsWith('Shared/')) {
        addToast({
          type: 'info',
          title: 'Preparing shared server…',
          message: `Syncing files from @${server.sharedOwner || 'owner'} before launch.`,
        });
        const materialized = await materializeSharedServer(server);
        updateServer(server.id, {
          serverDir: materialized.serverDir,
          serverJar: materialized.serverJar || server.serverJar,
        });
      }
      try {
        await startServer(server.id);
      } catch (startErr) {
        if (String(startErr).toLowerCase().includes('server not found')) {
          const materialized = await materializeSharedServer(server);
          updateServer(server.id, {
            serverDir: materialized.serverDir,
            serverJar: materialized.serverJar || server.serverJar,
          });
          await startServer(server.id);
        } else {
          throw startErr;
        }
      }
      updateStatus(server.id, { state: 'running', startTime: new Date() });
      const da = server.network.domainAccess;
      if (da && (da.mode === 'playit' || da.mode === 'duckdns') && isTauri()) {
        setTunnelStatus({
          serverId: server.id,
          mode: da.mode,
          running: true,
          publicAddress: da.publicAddress || null,
          claimUrl: null,
          upnpMapped: false,
          lastMessage:
            da.mode === 'playit'
              ? 'Starting Playit.gg tunnel…'
              : 'Starting DuckDNS & UPnP…',
          lastError: null,
        });
        void startServerTunnel({
          serverId: server.id,
          mode: da.mode,
          domain: da.duckdnsDomain,
          currentIp: da.duckdnsIp,
          token: da.duckdnsToken,
          port: server.network.port || 25565,
          autoUpnp: da.autoUpnp ?? true,
        })
          .then(setTunnelStatus)
          .catch(err => {
            setTunnelStatus(prev =>
              prev ? { ...prev, running: false, lastError: String(err) } : null,
            );
            addToast({
              type: 'warning',
              title: da.mode === 'playit' ? 'Playit.gg tunnel notice' : 'DuckDNS notice',
              message: String(err),
            });
          });
      }
    } catch (cause) {
      updateStatus(server.id, { state: 'error', crashReason: String(cause) });
      addToast({ type: 'error', title: 'Server failed to start', message: String(cause) });
    }
  };

  const handleStop = async () => {
    updateStatus(server.id, { state: 'stopping' });
    const hasTunnel =
      tunnelStatus?.running ||
      (server.network.domainAccess?.mode && server.network.domainAccess.mode !== 'local');
    if (hasTunnel) {
      setTunnelStatus(prev =>
        prev
          ? { ...prev, lastMessage: 'Stopping tunnel…' }
          : {
              serverId: server.id,
              mode: server.network.domainAccess?.mode || 'playit',
              running: true,
              lastMessage: 'Stopping tunnel…',
            },
      );
    }
    try {
      await stopServer(server.id);
      if (isTauri() && hasTunnel) {
        await stopServerTunnel(server.id).catch(() => {});
      }
      updateStatus(server.id, { state: 'stopped' });
    } catch (cause) {
      updateStatus(server.id, { state: 'error' });
      addToast({ type: 'error', title: 'Server failed to stop', message: String(cause) });
    }
  };

  const handleRestart = async () => {
    updateStatus(server.id, { state: 'starting', crashReason: null, crashDetails: null });
    try {
      await restartServer(server.id);
      updateStatus(server.id, { state: 'running', startTime: new Date() });
    } catch (cause) {
      updateStatus(server.id, { state: 'error', crashReason: String(cause) });
      addToast({ type: 'error', title: 'Server failed to restart', message: String(cause) });
    }
  };

  const handleAcceptEulaAndStart = async () => {
    try {
      await acceptServerEula(server.id);
      addToast({ type: 'success', title: 'Minecraft EULA accepted (eula=true)' });
      await handleStart();
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not write eula.txt', message: String(cause) });
    }
  };

  const handleCopyAddress = async () => {
    const da = server.network.domainAccess;
    let addr = `localhost:${server.network.port}`;
    if (tunnelStatus?.publicAddress) {
      addr = tunnelStatus.publicAddress;
    } else if (da?.mode === 'duckdns' && da.duckdnsDomain?.trim()) {
      const sub = da.duckdnsDomain.trim().replace(/\.duckdns\.org$/i, '');
      addr = server.network.port === 25565 ? `${sub}.duckdns.org` : `${sub}.duckdns.org:${server.network.port}`;
    } else if (da?.mode === 'playit' && da.publicAddress?.trim()) {
      addr = da.publicAddress.trim();
    }
    await navigator.clipboard.writeText(addr).catch(() => {});
    setCopiedAddr(true);
    window.setTimeout(() => setCopiedAddr(false), 1800);
  };

  const isConsoleLayout = activeTab === 'console' || activeTab === 'logs';
  const currentTps = status?.tps ?? status?.metrics?.tps ?? 20;

  return (
    <div className="flex flex-col h-full min-h-0 overflow-hidden gap-4">
      {/* Pinned Top Server Identity & Control Header */}
      <div className="glass shrink-0 rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <button
              type="button"
              onClick={() => navigate('/servers')}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary/70 text-text-secondary hover:border-border-secondary hover:text-text-primary transition-colors"
              title="Back to Servers"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/80 shadow-sm">
              <MinecraftPixelIcon type={serverTypeToPixelIcon(server.type)} className="h-6 w-6" />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="truncate text-lg sm:text-xl font-bold tracking-tight text-text-primary">
                  {server.name}
                </h1>
                <StatusBadge state={state} syncStatus={status?.syncStatus || 'idle'} size="sm" />
                {tunnelStatus &&
                  (tunnelStatus.running ||
                    tunnelStatus.lastMessage?.toLowerCase().includes('stopping')) && (
                    <Badge
                      variant={
                        tunnelStatus.lastMessage?.toLowerCase().includes('stopping') ||
                        tunnelStatus.lastMessage?.toLowerCase().includes('starting') ||
                        tunnelStatus.lastMessage?.toLowerCase().includes('downloading') ||
                        tunnelStatus.lastMessage?.toLowerCase().includes('connecting')
                          ? 'warning'
                          : 'success'
                      }
                      size="sm"
                      className="font-mono text-[10px]"
                    >
                      {tunnelStatus.lastMessage?.toLowerCase().includes('stopping')
                        ? 'STOPPING TUNNEL…'
                        : tunnelStatus.lastMessage?.toLowerCase().includes('starting') ||
                            tunnelStatus.lastMessage?.toLowerCase().includes('downloading') ||
                            tunnelStatus.lastMessage?.toLowerCase().includes('connecting')
                          ? 'STARTING TUNNEL…'
                          : 'TUNNEL ACTIVE'}
                    </Badge>
                  )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-text-muted">
                <Badge variant="neutral" size="sm" className="uppercase font-mono text-[10px]">
                  {server.type}
                </Badge>
                <Badge variant="neutral" size="sm" className="font-mono text-[11px]">
                  MC {server.version}
                </Badge>
                <button
                  type="button"
                  onClick={() => void handleCopyAddress()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-primary bg-bg-tertiary/60 px-2 py-0.5 text-[11px] text-text-secondary hover:border-border-secondary hover:text-text-primary transition-colors"
                  title="Copy server address"
                >
                  {tunnelStatus?.publicAddress ? (
                    <span>{tunnelStatus.publicAddress}</span>
                  ) : server.network.domainAccess?.mode === 'playit' &&
                    server.network.domainAccess.publicAddress?.trim() ? (
                    <span>{server.network.domainAccess.publicAddress.trim()}</span>
                  ) : server.network.domainAccess?.mode === 'duckdns' &&
                    server.network.domainAccess.duckdnsDomain?.trim() ? (
                    <span>
                      {server.network.domainAccess.duckdnsDomain.trim().replace(/\.duckdns\.org$/i, '')}
                      .duckdns.org
                      {server.network.port !== 25565 ? `:${server.network.port}` : ''}
                    </span>
                  ) : (
                    <>
                      <span>localhost:</span>
                      <RollingNumber value={server.network.port} />
                    </>
                  )}
                  {copiedAddr ? (
                    <Check className="h-3 w-3 text-semantic-success" />
                  ) : (
                    <Copy className="h-3 w-3 opacity-70" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="hidden xl:flex items-center gap-2 rounded-xl border border-border-primary bg-bg-tertiary/45 px-2.5 py-1.5">
              <DotMatrixWaveform
                active={isRunning}
                state={state}
                tps={currentTps}
                eventSignal={eventSignal}
                columns={24}
                rows={5}
                height={24}
                className="w-[128px]"
              />
            </div>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<FolderOpen className="h-3.5 w-3.5" />}
              onClick={() =>
                void openLocalFolder(server.serverDir).catch(err =>
                  addToast({ type: 'error', title: 'Could not open folder', message: String(err) }),
                )
              }
            >
              Folder
            </Button>

            {canStart ? (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Play className="h-3.5 w-3.5" />}
                onClick={() => void handleStart()}
              >
                Start Server
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canStop}
                  leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                  onClick={() => void handleRestart()}
                >
                  Restart
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={!canStop}
                  leftIcon={<Square className="h-3.5 w-3.5" />}
                  onClick={() => void handleStop()}
                >
                  Stop
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Live Shared Download / Pre-Start Sync Progress Bar */}
        {launchProgress && (
          <div className="rounded-xl border border-border-secondary bg-bg-tertiary/60 px-4 py-3 space-y-2">
            <div className="flex items-center justify-between gap-3 font-mono text-xs">
              <span className="inline-flex items-center gap-2 text-text-primary truncate">
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span className="truncate">{launchProgress.message}</span>
              </span>
              <span className="shrink-0 font-semibold text-text-primary tabular-nums">
                <RollingNumber value={launchProgress.percent} />%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-bg-primary/80">
              <div
                className="h-full rounded-full bg-accent-primary transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(5, launchProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {/* Crash Diagnostic Alert (if server exited with error) */}
        {(state === 'error' || status?.crashReason) && (
          <div className="rounded-xl border border-semantic-error/35 bg-semantic-error/[0.09] p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 shrink-0 text-semantic-error mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-text-primary">
                    Server Crash Diagnostic
                    {typeof status?.lastExitCode === 'number' && (
                      <span className="ml-2 font-mono text-xs text-semantic-error">
                        (exit code {status.lastExitCode})
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-text-secondary leading-relaxed">
                    {status?.crashReason ||
                      'The server process exited unexpectedly. Inspect the console log or check Java & RAM configuration.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleAcceptEulaAndStart()}
                >
                  Accept EULA &amp; Retry
                </Button>
                <Button variant="secondary" size="sm" onClick={() => switchTab('java')}>
                  Java &amp; RAM
                </Button>
                <Button variant="secondary" size="sm" onClick={() => switchTab('console')}>
                  View Console
                </Button>
              </div>
            </div>

            {status?.crashDetails && status.crashDetails.length > 0 && (
              <pre className="max-h-36 overflow-auto rounded-lg border border-border-primary bg-bg-primary/80 p-3 font-mono text-[11px] leading-relaxed text-text-secondary">
                {status.crashDetails.join('\n')}
              </pre>
            )}

            {crashFixes.length > 0 && (
              <div className="space-y-2 border-t border-semantic-error/25 pt-3">
                <p className="font-mono text-[10px] uppercase tracking-widest text-text-secondary flex items-center gap-1.5">
                  <Wand2 className="h-3.5 w-3.5 text-accent-primary" />
                  One-Click Crash Doctor
                </p>
                <div className="flex flex-wrap gap-2">
                  {crashFixes.map(fix => (
                    <Button
                      key={fix.id}
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={applyingFixId !== null || !allowEdit}
                      leftIcon={
                        applyingFixId === fix.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )
                      }
                      title={fix.description}
                      onClick={() => void handleApplyCrashFix(fix)}
                    >
                      {applyingFixId === fix.id ? 'Fixing…' : fix.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Second-Row Contextual Server Navigation Tabs (with smooth layoutId active indicator) */}
        <div className="overflow-x-auto pt-1 scrollbar-hide">
          <div className="inline-flex min-w-full sm:min-w-0 items-center gap-1 rounded-xl border border-border-primary bg-bg-tertiary/55 p-1">
            {SERVER_TABS.map(item => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  className={cn(
                    'relative flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors select-none focus-visible:outline-none',
                    isActive
                      ? 'text-text-inverse font-semibold'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="server-detail-active-tab"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-accent-primary shadow-[var(--shadow-accent-glow)]"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Contextual Tab Content — Console/Logs lock viewport scroll; other tabs scroll internally */}
      <div
        className={cn(
          'flex-1 min-h-0',
          isConsoleLayout ? 'flex flex-col overflow-hidden' : 'overflow-y-auto overflow-x-hidden pr-1 pb-4 scrollbar-thin',
        )}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className={cn(isConsoleLayout ? 'flex flex-1 flex-col h-full min-h-0 overflow-hidden' : 'min-h-[400px]')}
          >
            {activeTab === 'overview' && (
              <ServerOverviewTab
                server={server}
                status={status}
                recentLogs={(logs[server.id] || []).slice(-10)}
                onSwitchTab={switchTab}
                isGuest={isGuest}
              />
            )}
            {activeTab === 'players' && (
              <ServerPlayersTab server={server} isRunning={isRunning} allowManage={allowStartStop} />
            )}
            {activeTab === 'network' && (
              <ServerNetworkTab
                server={server}
                allowEdit={allowEdit}
                tunnelStatus={tunnelStatus}
                onSaved={updates => updateServer(server.id, updates)}
              />
            )}
            {activeTab === 'properties' && (
              <ServerPropertiesTab
                server={server}
                allowEdit={allowEdit}
                onServerUpdated={updated => updateServer(server.id, updated)}
              />
            )}
            {activeTab === 'console' && <ConsolePage />}
            {activeTab === 'logs' && <LogsPage />}
            {activeTab === 'files' && <ServerFilesTab server={server} />}
            {activeTab === 'backups' && <BackupsPage />}
            {activeTab === 'sync' && <SyncPage />}
            {activeTab === 'java' && (
              <ServerJavaRamTab
                server={server}
                allowEdit={allowEdit}
                isRunning={isRunning}
                onSaved={updates => updateServer(server.id, updates)}
              />
            )}
            {activeTab === 'autopilot' && (
              <ServerAutopilotTab
                server={server}
                allowEdit={allowEdit}
                allowManage={allowStartStop}
                isRunning={isRunning}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

// ========================================
// 1. Overview Tab
// ========================================

function ServerOverviewTab({
  server,
  status,
  recentLogs,
  onSwitchTab,
  isGuest,
}: {
  server: ServerConfig;
  status?: ServerStatus;
  recentLogs: Array<{ id: string; level: string; message: string; timestamp: Date }>;
  onSwitchTab: (tab: ServerDetailTabId) => void;
  isGuest: boolean;
}) {
  const isRunning = status?.state === 'running';
  const onlinePlayers = status?.playersOnline ?? status?.players?.filter(p => p.online).length ?? 0;
  const [quickCmd, setQuickCmd] = useState('');
  const { addToast } = useToast();

  const handleQuickCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCmd.trim()) return;
    try {
      await sendServerCommand(server.id, quickCmd.trim());
      addToast({ type: 'success', title: `Dispatched: ${quickCmd.trim()}` });
      setQuickCmd('');
    } catch (cause) {
      addToast({ type: 'error', title: 'Command failed', message: String(cause) });
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Players Online"
          value={`${onlinePlayers} / ${server.network.maxPlayers}`}
          subtitle={isRunning ? 'Click to inspect players' : 'Server offline'}
          icon={<Users className="h-5 w-5" />}
          onClick={() => onSwitchTab('players')}
        />
        <StatCard
          title="JVM Memory"
          value={`${server.memory.min} – ${server.memory.max}`}
          subtitle={`Java ${server.java.version} (${server.java.autoDetect ? 'Auto' : 'Custom'})`}
          icon={<Cpu className="h-5 w-5" />}
          onClick={() => onSwitchTab('java')}
        />
        <StatCard
          title="Network Port"
          value={server.network.port}
          subtitle={server.network.onlineMode ? 'Online Mode (Mojang Auth)' : 'Offline Mode'}
          icon={<Shield className="h-5 w-5" />}
          onClick={() => onSwitchTab('properties')}
        />
        <StatCard
          title="Tick Rate / PID"
          value={isRunning ? `${(status?.tps ?? 20).toFixed(1)} TPS` : 'Standby'}
          subtitle={status?.pid ? `PID ${status.pid} · Windowless JVM` : 'Ready to launch'}
          icon={<Activity className="h-5 w-5" />}
          onClick={() => onSwitchTab('console')}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.15fr_1fr]">
        {/* Live Console Telemetry Preview */}
        <Card padding="lg" className="flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-text-primary">Live Telemetry Stream</h3>
              <p className="text-xs text-text-muted">
                Background windowless JVM stdout stream
              </p>
            </div>
            <div className="flex items-center gap-3">
              <DotMatrixWaveform active={isRunning} columns={18} rows={5} height={20} className="w-20" />
              <Button variant="secondary" size="sm" onClick={() => onSwitchTab('console')}>
                Full Console
              </Button>
            </div>
          </div>

          <div className="h-52 overflow-y-auto rounded-xl border border-border-primary bg-bg-primary/75 p-3.5 font-mono text-xs space-y-1.5">
            {recentLogs.length === 0 ? (
              <p className="text-text-muted py-12 text-center">
                {isRunning
                  ? 'Waiting for console output…'
                  : 'Start the server to stream real-time JVM logs here.'}
              </p>
            ) : (
              recentLogs.map(entry => (
                <div key={entry.id} className="leading-relaxed break-all text-text-secondary">
                  <span
                    className={cn(
                      'mr-2 uppercase text-[10px]',
                      entry.level === 'error'
                        ? 'text-semantic-error'
                        : entry.level === 'warn'
                          ? 'text-semantic-warning'
                          : 'text-text-muted',
                    )}
                  >
                    [{entry.level}]
                  </span>
                  <span>{entry.message}</span>
                </div>
              ))
            )}
          </div>

          <form onSubmit={e => void handleQuickCommand(e)} className="flex gap-2">
            <Input
              placeholder={isRunning ? 'Send quick command (e.g. list, time set day, save-all)…' : 'Start server to send commands…'}
              value={quickCmd}
              onChange={e => setQuickCmd(e.target.value)}
              disabled={!isRunning}
              className="font-mono text-xs flex-1"
            />
            <Button type="submit" variant="primary" disabled={!isRunning || !quickCmd.trim()}>
              Send
            </Button>
          </form>
        </Card>

        {/* Configuration Summary & Shortcuts */}
        <Card padding="lg" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-text-primary">Server Profile</h3>
              <p className="text-xs text-text-muted">{server.network.motd || 'A Minecraft Server'}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => onSwitchTab('properties')}>
              Edit Properties
            </Button>
          </div>

          <div className="divide-y divide-border-primary rounded-xl border border-border-primary bg-bg-tertiary/35 text-xs font-mono">
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-text-muted">CORE / LOADER</span>
              <span className="text-text-primary uppercase">
                {server.type} {server.loaderVersion ? `(${server.loaderVersion})` : ''} · {server.version}
              </span>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-text-muted">LAUNCH ARTIFACT</span>
              <span className="text-text-primary truncate max-w-[240px]">{server.serverJar}</span>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-text-muted">VIEW / SIM DISTANCE</span>
              <span className="text-text-primary">
                <RollingNumber value={server.network.viewDistance} /> /{' '}
                <RollingNumber value={server.network.simulationDistance} /> chunks
              </span>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="text-text-muted">GIT VAULT SYNC</span>
              <span className="text-text-secondary">
                {isGuest
                  ? 'Disabled (Guest Mode)'
                  : server.git.enabled && server.git.repoUrl
                    ? server.git.branch
                    : 'Not linked'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <span className="text-text-muted shrink-0">DIRECTORY</span>
              <span className="truncate text-text-secondary">{server.serverDir}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Users className="h-3.5 w-3.5" />}
              onClick={() => onSwitchTab('players')}
            >
              Manage Players
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Folder className="h-3.5 w-3.5" />}
              onClick={() => onSwitchTab('files')}
            >
              Browse World Files
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

// ========================================
// 2. Live Players & Player Inspector Tab
// ========================================

function ServerPlayersTab({
  server,
  isRunning,
  allowManage,
}: {
  server: ServerConfig;
  isRunning: boolean;
  allowManage: boolean;
}) {
  const [players, setPlayers] = useState<ServerPlayerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [inspecting, setInspecting] = useState(false);
  const [selectedUsername, setSelectedUsername] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'online' | 'ops' | 'banned'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [manualPlayerInput, setManualPlayerInput] = useState('');
  const [moderationReason, setModerationReason] = useState('');
  const [customDamage, setCustomDamage] = useState('4');
  const [customHungerDrain, setCustomHungerDrain] = useState('4');
  const [customXpLevel, setCustomXpLevel] = useState('30');
  const [pmText, setPmText] = useState('');
  const [tpTarget, setTpTarget] = useState('');
  const [customCmd, setCustomCmd] = useState('');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const { addToast } = useToast();

  const loadPlayers = useCallback(
    async (triggerList = false) => {
      if (!isTauri()) {
        setLoading(false);
        return;
      }
      try {
        if (triggerList && isRunning) {
          await sendServerCommand(server.id, 'list').catch(() => {});
        }
        const list = await getServerPlayers(server.id);
        setPlayers(list);
        setSelectedUsername(prev => {
          if (prev && list.some(p => p.username.toLowerCase() === prev.toLowerCase())) {
            return prev;
          }
          return list[0]?.username ?? null;
        });
      } catch (cause) {
        addToast({ type: 'error', title: 'Could not load players', message: String(cause) });
      } finally {
        setLoading(false);
      }
    },
    [addToast, isRunning, server.id],
  );

  useEffect(() => {
    void loadPlayers(true);
  }, [loadPlayers]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    listen<{ serverId: string }>('server-players-updated', event => {
      if (event.payload.serverId === server.id) {
        void loadPlayers(false);
      }
    })
      .then(fn => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [loadPlayers, server.id]);

  const selectedPlayer = useMemo(
    () =>
      players.find(p => p.username.toLowerCase() === (selectedUsername || '').toLowerCase()) ??
      null,
    [players, selectedUsername],
  );

  const handleSelectAndInspect = async (username: string) => {
    setSelectedUsername(username);
    if (!isRunning || !isTauri()) return;
    setInspecting(true);
    try {
      const detailed = await inspectServerPlayer(server.id, username);
      setPlayers(prev =>
        prev.map(p =>
          p.username.toLowerCase() === detailed.username.toLowerCase() ? detailed : p,
        ),
      );
    } catch {
      // Keep cached record if player disconnected mid-query
    } finally {
      setInspecting(false);
    }
  };

  const handleAction = async (
    username: string,
    action: PlayerActionType,
    value?: string,
  ) => {
    setActionBusy(action);
    try {
      const msg = await runPlayerAction({
        serverId: server.id,
        username,
        action,
        value: value ?? null,
        reason: moderationReason.trim() || null,
      });
      addToast({ type: 'success', title: msg });
      if (action === 'ban' || action === 'kick') {
        setModerationReason('');
      }
      await loadPlayers(false);
      if (
        isRunning &&
        [
          'heal',
          'feed',
          'damage',
          'hunger_drain',
          'gamemode',
          'xp_add',
          'xp_set',
          'kill',
          'clear_inventory',
          'custom',
        ].includes(action)
      ) {
        const refreshed = await inspectServerPlayer(server.id, username).catch(() => null);
        if (refreshed) {
          setPlayers(prev =>
            prev.map(p =>
              p.username.toLowerCase() === refreshed.username.toLowerCase() ? refreshed : p,
            ),
          );
        }
      }
    } catch (cause) {
      addToast({ type: 'error', title: 'Player action failed', message: String(cause) });
    } finally {
      setActionBusy(null);
    }
  };

  const handleQuickAddOp = async () => {
    const clean = manualPlayerInput.trim();
    if (!clean) return;
    await handleAction(clean, 'op');
    setManualPlayerInput('');
    setSelectedUsername(clean);
  };

  const filteredPlayers = useMemo(() => {
    return players.filter(p => {
      if (filterMode === 'online' && !p.online) return false;
      if (filterMode === 'ops' && !p.isOp) return false;
      if (filterMode === 'banned' && !p.isBanned) return false;
      if (searchQuery && !p.username.toLowerCase().includes(searchQuery.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [players, filterMode, searchQuery]);

  // Map 36 inventory slots: main storage 9..35 (3 rows of 9) + hotbar 0..8 (1 row of 9)
  const slotMap = useMemo(() => {
    const map = new Map<number, ServerPlayerRecord['inventory'][number]>();
    for (const item of selectedPlayer?.inventory ?? []) {
      map.set(item.slot, item);
    }
    return map;
  }, [selectedPlayer?.inventory]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="glass flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <Input
            placeholder="Filter players by username…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            leftIcon={<Search className="h-4 w-4" />}
            clearable
            className="max-w-xs flex-1"
          />

          <div className="inline-flex items-center gap-1 rounded-xl border border-border-primary bg-bg-tertiary/60 p-1">
            {(
              [
                { id: 'all', label: `All (${players.length})` },
                { id: 'online', label: `Online (${players.filter(p => p.online).length})` },
                { id: 'ops', label: `OP (${players.filter(p => p.isOp).length})` },
                { id: 'banned', label: `Banned (${players.filter(p => p.isBanned).length})` },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={cn(
                  'rounded-lg px-2.5 py-1.5 font-mono text-[11px] transition-colors',
                  filterMode === tab.id
                    ? 'bg-accent-primary text-text-inverse font-semibold shadow-glow'
                    : 'text-text-muted hover:text-text-primary',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Input
              placeholder="Username to OP…"
              value={manualPlayerInput}
              onChange={e => setManualPlayerInput(e.target.value)}
              className="w-40 font-mono text-xs"
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={!allowManage || !manualPlayerInput.trim() || actionBusy !== null}
              onClick={() => void handleQuickAddOp()}
              leftIcon={<Crown className="h-3.5 w-3.5" />}
            >
              Grant OP
            </Button>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadPlayers(true)}
            leftIcon={
              loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )
            }
          >
            Refresh
          </Button>
        </div>
      </div>

      {players.length === 0 && !loading ? (
        <AsciiEmptyState
          preset="enderman"
          tag={isRunning ? 'NO PLAYERS YET' : 'SERVER OFFLINE'}
          title="No players have joined this server yet"
          description="Once players connect—or when you grant OP to a username above—their profiles, health, hunger, gamemode, and 36-slot inventory will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_1fr]">
          {/* Left Column: Roster List */}
          <Card padding="sm" className="max-h-[640px] overflow-y-auto space-y-2">
            {filteredPlayers.map(player => {
              const isSelected =
                selectedPlayer?.username.toLowerCase() === player.username.toLowerCase();
              return (
                <button
                  key={player.username}
                  type="button"
                  onClick={() => void handleSelectAndInspect(player.username)}
                  className={cn(
                    'w-full flex items-center gap-3 rounded-xl border p-3 text-left transition-all',
                    isSelected
                      ? 'border-accent-primary/60 bg-accent-primary/[0.09] shadow-sm'
                      : 'border-border-primary bg-bg-tertiary/35 hover:border-border-secondary hover:bg-bg-tertiary/65',
                  )}
                >
                  <PlayerHead username={player.username} size={40} online={player.online} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-sm font-semibold text-text-primary">
                        {player.username}
                      </span>
                      {player.isOp && (
                        <Badge variant="primary" size="sm" className="text-[9px] px-1.5 py-0">
                          OP
                        </Badge>
                      )}
                      {player.isBanned && (
                        <Badge variant="error" size="sm" className="text-[9px] px-1.5 py-0">
                          BANNED
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-text-muted">
                      <span>{player.online ? 'Online' : 'Offline'}</span>
                      {player.gamemode && (
                        <>
                          <span>·</span>
                          <span className="capitalize">{player.gamemode}</span>
                        </>
                      )}
                      {typeof player.health === 'number' && (
                        <>
                          <span>·</span>
                          <span>{Math.round(player.health)} HP</span>
                        </>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-text-muted shrink-0" />
                </button>
              );
            })}
          </Card>

          {/* Right Column: Player Inspector & Controls */}
          {selectedPlayer ? (
            <Card padding="lg" className="space-y-6">
              {/* Player Header */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border-primary pb-4">
                <div className="flex items-center gap-4">
                  <PlayerHead
                    username={selectedPlayer.username}
                    size={56}
                    online={selectedPlayer.online}
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-mono text-lg font-bold text-text-primary">
                        {selectedPlayer.username}
                      </h3>
                      <Badge
                        variant={selectedPlayer.online ? 'success' : 'neutral'}
                        size="sm"
                      >
                        {selectedPlayer.online ? 'ONLINE' : 'OFFLINE'}
                      </Badge>
                      {selectedPlayer.isOp && (
                        <Badge variant="primary" size="sm">
                          OPERATOR
                        </Badge>
                      )}
                      {selectedPlayer.isBanned && (
                        <Badge variant="error" size="sm">
                          BANNED
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-text-muted">
                      UUID: {selectedPlayer.uuid || 'Pending Mojang lookup'}
                    </p>
                  </div>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!isRunning || inspecting}
                  onClick={() => void handleSelectAndInspect(selectedPlayer.username)}
                  leftIcon={
                    inspecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )
                  }
                >
                  {inspecting ? 'Querying NBT…' : 'Query Live NBT'}
                </Button>
              </div>

              {/* Vitals: Health, Hunger, Experience (Full Restore + Decrease/Set Controls) */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {/* Health */}
                <div className="cursor-reactive rounded-xl border border-border-primary bg-bg-tertiary/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-text-secondary">
                      <Heart className="h-3.5 w-3.5 text-semantic-error" /> HEALTH
                    </span>
                    <span className="font-mono text-sm font-bold text-text-primary">
                      {typeof selectedPlayer.health === 'number' ? (
                        <>
                          <RollingNumber value={selectedPlayer.health} decimals={1} /> / 20
                        </>
                      ) : (
                        '— / 20'
                      )}
                    </span>
                  </div>
                  <div className="progress">
                    <div
                      className="progress-bar"
                      style={{
                        width: `${Math.min(100, ((selectedPlayer.health ?? (selectedPlayer.online ? 20 : 0)) / 20) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'heal')}
                    >
                      Full HP
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'damage', '5')}
                    >
                      -5 HP
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'damage', '10')}
                    >
                      -10 HP
                    </Button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={1}
                      max={40}
                      value={customDamage}
                      onChange={e => setCustomDamage(e.target.value)}
                      disabled={!isRunning || !selectedPlayer.online || !allowManage}
                      className="h-8 font-mono text-xs flex-1"
                      placeholder="HP"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'damage', customDamage)}
                    >
                      Deal HP
                    </Button>
                  </div>
                </div>

                {/* Hunger */}
                <div className="cursor-reactive rounded-xl border border-border-primary bg-bg-tertiary/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-text-secondary">
                      <Utensils className="h-3.5 w-3.5 text-semantic-warning" /> HUNGER
                    </span>
                    <span className="font-mono text-sm font-bold text-text-primary">
                      {typeof selectedPlayer.food === 'number' ? (
                        <>
                          <RollingNumber value={selectedPlayer.food} /> / 20
                        </>
                      ) : (
                        '— / 20'
                      )}
                    </span>
                  </div>
                  <div className="progress">
                    <div
                      className="progress-bar"
                      style={{
                        width: `${Math.min(100, ((selectedPlayer.food ?? (selectedPlayer.online ? 20 : 0)) / 20) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'feed')}
                    >
                      Restore
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'hunger_drain', '5')}
                    >
                      -5 Food
                    </Button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={customHungerDrain}
                      onChange={e => setCustomHungerDrain(e.target.value)}
                      disabled={!isRunning || !selectedPlayer.online || !allowManage}
                      className="h-8 font-mono text-xs flex-1"
                      placeholder="Food"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() =>
                        void handleAction(selectedPlayer.username, 'hunger_drain', customHungerDrain)
                      }
                    >
                      Drain
                    </Button>
                  </div>
                </div>

                {/* Experience */}
                <div className="cursor-reactive rounded-xl border border-border-primary bg-bg-tertiary/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-text-secondary">
                      <Sparkles className="h-3.5 w-3.5 text-text-primary" /> EXPERIENCE
                    </span>
                    <span className="font-mono text-sm font-bold text-text-primary">
                      Lvl{' '}
                      {typeof selectedPlayer.xpLevel === 'number' ? (
                        <RollingNumber value={selectedPlayer.xpLevel} />
                      ) : (
                        '—'
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'xp_add', '5')}
                    >
                      +5 Lvl
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'xp_add', '-1')}
                    >
                      -1 Lvl
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'xp_add', '-5')}
                    >
                      -5 Lvl
                    </Button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      max={10000}
                      value={customXpLevel}
                      onChange={e => setCustomXpLevel(e.target.value)}
                      disabled={!isRunning || !selectedPlayer.online || !allowManage}
                      className="h-8 font-mono text-xs flex-1"
                      placeholder="Level"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'xp_set', customXpLevel)}
                    >
                      Set Lvl
                    </Button>
                  </div>
                </div>
              </div>

              {/* Direct Private Message (/msg) & Teleport + Kill */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="cursor-reactive rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-2.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-text-muted">
                    <MessageSquare className="h-3.5 w-3.5" /> Private Message (/msg)
                  </span>
                  <div className="flex gap-2">
                    <Input
                      placeholder={`Whisper to ${selectedPlayer.username}…`}
                      value={pmText}
                      disabled={!isRunning || !selectedPlayer.online || !allowManage}
                      onChange={e => setPmText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && pmText.trim()) {
                          void handleAction(selectedPlayer.username, 'pm', pmText).then(() => setPmText(''));
                        }
                      }}
                      className="text-xs flex-1"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || !pmText.trim() || actionBusy !== null}
                      leftIcon={<Send className="h-3.5 w-3.5" />}
                      onClick={() => {
                        void handleAction(selectedPlayer.username, 'pm', pmText).then(() => setPmText(''));
                      }}
                    >
                      Send
                    </Button>
                  </div>
                </div>

                <div className="cursor-reactive rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-2.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-text-muted">
                    <Navigation className="h-3.5 w-3.5" /> Teleport &amp; Action
                  </span>
                  <div className="flex gap-2">
                    <Input
                      placeholder="x y z or player name…"
                      value={tpTarget}
                      disabled={!isRunning || !selectedPlayer.online || !allowManage}
                      onChange={e => setTpTarget(e.target.value)}
                      className="font-mono text-xs flex-1"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || !tpTarget.trim() || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'tp', tpTarget)}
                    >
                      TP
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'tp', 'spawn')}
                    >
                      Spawn
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      leftIcon={<Skull className="h-3.5 w-3.5" />}
                      onClick={() => void handleAction(selectedPlayer.username, 'kill')}
                    >
                      Kill
                    </Button>
                  </div>
                </div>
              </div>

              {/* Status Effects & Custom Player Command */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="cursor-reactive rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-2.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-text-muted">
                    <Wand2 className="h-3.5 w-3.5" /> Status Effects
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: 'Speed', spec: 'minecraft:speed 60 1' },
                      { label: 'Regen', spec: 'minecraft:regeneration 30 1' },
                      { label: 'Night Vision', spec: 'minecraft:night_vision 180 0' },
                      { label: 'Invisibility', spec: 'minecraft:invisibility 60 0' },
                    ].map(fx => (
                      <Button
                        key={fx.label}
                        variant="secondary"
                        size="sm"
                        disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                        onClick={() => void handleAction(selectedPlayer.username, 'effect_give', fx.spec)}
                      >
                        {fx.label}
                      </Button>
                    ))}
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      onClick={() => void handleAction(selectedPlayer.username, 'effect_clear')}
                    >
                      Clear All
                    </Button>
                  </div>
                </div>

                <div className="cursor-reactive rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-2.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-text-muted">
                    <Terminal className="h-3.5 w-3.5" /> Custom Player Command
                  </span>
                  <div className="flex gap-2">
                    <Input
                      placeholder={`give {player} minecraft:diamond 1`}
                      value={customCmd}
                      disabled={!isRunning || !allowManage}
                      onChange={e => setCustomCmd(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && customCmd.trim()) {
                          void handleAction(selectedPlayer.username, 'custom', customCmd).then(() => setCustomCmd(''));
                        }
                      }}
                      className="font-mono text-xs flex-1"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !allowManage || !customCmd.trim() || actionBusy !== null}
                      onClick={() => {
                        void handleAction(selectedPlayer.username, 'custom', customCmd).then(() => setCustomCmd(''));
                      }}
                    >
                      Run
                    </Button>
                  </div>
                </div>
              </div>

              {/* Gamemode & Moderation Actions */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-3">
                  <span className="block font-mono text-xs uppercase tracking-wider text-text-muted">
                    Gamemode Override
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['survival', 'creative', 'adventure', 'spectator'] as const).map(gm => {
                      const active = selectedPlayer.gamemode === gm;
                      return (
                        <button
                          key={gm}
                          type="button"
                          disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                          onClick={() => void handleAction(selectedPlayer.username, 'gamemode', gm)}
                          className={cn(
                            'rounded-lg border px-3 py-2 font-mono text-xs capitalize transition-all disabled:opacity-40',
                            active
                              ? 'border-accent-primary bg-accent-primary text-text-inverse font-semibold shadow-glow'
                              : 'border-border-primary bg-bg-secondary/65 text-text-secondary hover:border-border-secondary hover:text-text-primary',
                          )}
                        >
                          {gm}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-3">
                  <span className="block font-mono text-xs uppercase tracking-wider text-text-muted">
                    Privileges &amp; Moderation
                  </span>
                  <Input
                    placeholder="Optional kick/ban reason…"
                    value={moderationReason}
                    onChange={e => setModerationReason(e.target.value)}
                    className="text-xs"
                  />
                  <div className="flex flex-wrap gap-2">
                    {selectedPlayer.isOp ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!allowManage || actionBusy !== null}
                        leftIcon={<ShieldAlert className="h-3.5 w-3.5" />}
                        onClick={() => void handleAction(selectedPlayer.username, 'deop')}
                      >
                        Revoke OP
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!allowManage || actionBusy !== null}
                        leftIcon={<Crown className="h-3.5 w-3.5" />}
                        onClick={() => void handleAction(selectedPlayer.username, 'op')}
                      >
                        Make OP
                      </Button>
                    )}

                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isRunning || !selectedPlayer.online || !allowManage || actionBusy !== null}
                      leftIcon={<UserMinus className="h-3.5 w-3.5" />}
                      onClick={() => void handleAction(selectedPlayer.username, 'kick')}
                    >
                      Kick
                    </Button>

                    {selectedPlayer.isBanned ? (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!allowManage || actionBusy !== null}
                        leftIcon={<UserCheck className="h-3.5 w-3.5" />}
                        onClick={() => void handleAction(selectedPlayer.username, 'pardon')}
                      >
                        Unban
                      </Button>
                    ) : (
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={!allowManage || actionBusy !== null}
                        leftIcon={<Ban className="h-3.5 w-3.5" />}
                        onClick={() => void handleAction(selectedPlayer.username, 'ban')}
                      >
                        Ban
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* 36-Slot Minecraft Inventory Inspector */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-text-primary flex items-center gap-2">
                      <Swords className="h-4 w-4" />
                      Player Inventory (<RollingNumber value={selectedPlayer.inventory.length} /> occupied slots)
                    </h4>
                    <p className="text-xs text-text-muted">
                      {isRunning && selectedPlayer.online
                        ? 'Live entity NBT snapshot via /data get entity'
                        : 'Start the server and select an online player to query live inventory slots.'}
                    </p>
                  </div>
                  {isRunning && selectedPlayer.online && selectedPlayer.inventory.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!allowManage || actionBusy !== null}
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => void handleAction(selectedPlayer.username, 'clear_inventory')}
                    >
                      Clear Inventory
                    </Button>
                  )}
                </div>

                {/* Main 27 Backpack Slots (9..35) */}
                <div className="rounded-2xl border border-border-primary bg-bg-primary/65 p-3.5 space-y-3">
                  <div className="grid grid-cols-9 gap-1.5">
                    {Array.from({ length: 27 }, (_, idx) => idx + 9).map(slotIdx => {
                      const item = slotMap.get(slotIdx);
                      return <InventorySlotCell key={slotIdx} slot={slotIdx} item={item} />;
                    })}
                  </div>

                  <div className="border-t border-border-primary pt-2.5">
                    <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-widest text-text-muted">
                      Hotbar (Slots 1–9)
                    </span>
                    <div className="grid grid-cols-9 gap-1.5">
                      {Array.from({ length: 9 }, (_, idx) => idx).map(slotIdx => {
                        const item = slotMap.get(slotIdx);
                        return <InventorySlotCell key={slotIdx} slot={slotIdx} item={item} />;
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}

function InventorySlotCell({
  slot,
  item,
}: {
  slot: number;
  item?: ServerPlayerRecord['inventory'][number];
}) {
  return (
    <div
      title={item ? `${item.displayName} x${item.count} (${item.id})` : `Empty Slot #${slot}`}
      className={cn(
        'relative flex aspect-square min-h-[42px] flex-col items-center justify-center rounded-lg border p-1 text-center transition-colors',
        item
          ? 'border-border-secondary bg-bg-tertiary/85 text-text-primary shadow-sm'
          : 'border-border-primary/60 bg-bg-secondary/35 text-text-muted/40',
      )}
    >
      {item ? (
        <>
          <span className="line-clamp-2 font-mono text-[9.5px] font-medium leading-tight px-0.5">
            {item.displayName}
          </span>
          {item.count > 1 && (
            <span className="absolute bottom-0.5 right-1 font-mono text-[10px] font-bold text-text-primary tabular-nums">
              {item.count}
            </span>
          )}
        </>
      ) : (
        <span className="font-mono text-[9px] opacity-45">{slot}</span>
      )}
    </div>
  );
}

// ========================================
// 3. Visual server.properties Editor Tab
// ========================================

type PropertyCategory = 'gameplay' | 'multiplayer' | 'performance';

interface PropertySchemaItem {
  key: string;
  label: string;
  description: string;
  category: PropertyCategory;
  kind: 'boolean' | 'number' | 'select' | 'text';
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
}

const PROPERTY_SCHEMA: PropertySchemaItem[] = [
  // Gameplay & World
  {
    key: 'motd',
    label: 'Server MOTD',
    description: 'Message displayed in the Minecraft multiplayer server list.',
    category: 'gameplay',
    kind: 'text',
  },
  {
    key: 'gamemode',
    label: 'Default Gamemode',
    description: 'Gamemode assigned to players joining for the first time.',
    category: 'gameplay',
    kind: 'select',
    options: [
      { value: 'survival', label: 'Survival' },
      { value: 'creative', label: 'Creative' },
      { value: 'adventure', label: 'Adventure' },
      { value: 'spectator', label: 'Spectator' },
    ],
  },
  {
    key: 'difficulty',
    label: 'World Difficulty',
    description: 'Controls mob damage, hunger drain, and environmental hazards.',
    category: 'gameplay',
    kind: 'select',
    options: [
      { value: 'peaceful', label: 'Peaceful' },
      { value: 'easy', label: 'Easy' },
      { value: 'normal', label: 'Normal' },
      { value: 'hard', label: 'Hard' },
    ],
  },
  {
    key: 'hardcore',
    label: 'Hardcore Mode',
    description: 'Permanently switches players to Spectator upon death.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'pvp',
    label: 'Player vs. Player (PvP)',
    description: 'Allow players to deal direct combat damage to each other.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'force-gamemode',
    label: 'Force Default Gamemode',
    description: 'Reset players to the default gamemode every time they reconnect.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'allow-nether',
    label: 'Allow Nether Dimension',
    description: 'Enable Nether portals and Nether world generation.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'spawn-monsters',
    label: 'Spawn Hostile Monsters',
    description: 'Allow hostile mobs to spawn naturally in dark areas.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'spawn-animals',
    label: 'Spawn Passive Animals',
    description: 'Allow passive wildlife to spawn across biomes.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'spawn-npcs',
    label: 'Spawn Villagers',
    description: 'Allow villagers to spawn inside generated villages.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'generate-structures',
    label: 'Generate Structures',
    description: 'Generate villages, strongholds, trial chambers, and temples.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'enable-command-block',
    label: 'Enable Command Blocks',
    description: 'Allow redstone-triggered command blocks to execute commands.',
    category: 'gameplay',
    kind: 'boolean',
  },
  {
    key: 'level-name',
    label: 'World Folder Name',
    description: 'Subdirectory name used for storing world save data.',
    category: 'gameplay',
    kind: 'text',
  },
  {
    key: 'level-seed',
    label: 'World Generation Seed',
    description: 'Seed for new chunk generation (leave blank for random).',
    category: 'gameplay',
    kind: 'text',
  },
  {
    key: 'level-type',
    label: 'World Preset (level-type)',
    description: 'Terrain generator preset for newly created worlds.',
    category: 'gameplay',
    kind: 'select',
    options: [
      { value: 'minecraft:normal', label: 'Normal (Default)' },
      { value: 'minecraft:flat', label: 'Superflat' },
      { value: 'minecraft:large_biomes', label: 'Large Biomes' },
      { value: 'minecraft:amplified', label: 'Amplified' },
    ],
  },

  // Multiplayer & Security
  {
    key: 'server-port',
    label: 'Server Port',
    description: 'TCP/UDP port the Minecraft server listens on (default 25565).',
    category: 'multiplayer',
    kind: 'number',
    min: 1024,
    max: 65535,
  },
  {
    key: 'max-players',
    label: 'Max Players',
    description: 'Maximum simultaneous player connections allowed.',
    category: 'multiplayer',
    kind: 'number',
    min: 1,
    max: 500,
  },
  {
    key: 'online-mode',
    label: 'Online Mode (Mojang Auth)',
    description: 'Verify player accounts against official Minecraft session servers.',
    category: 'multiplayer',
    kind: 'boolean',
  },
  {
    key: 'white-list',
    label: 'Enable Whitelist',
    description: 'Restrict server entry strictly to whitelisted players and OPs.',
    category: 'multiplayer',
    kind: 'boolean',
  },
  {
    key: 'enforce-whitelist',
    label: 'Enforce Whitelist Immediately',
    description: 'Kick online non-whitelisted players as soon as whitelist reloads.',
    category: 'multiplayer',
    kind: 'boolean',
  },
  {
    key: 'allow-flight',
    label: 'Allow Flight',
    description: 'Prevent survival anti-cheat kicks when using flight mods or jetpacks.',
    category: 'multiplayer',
    kind: 'boolean',
  },
  {
    key: 'spawn-protection',
    label: 'Spawn Protection Radius',
    description: 'Block radius around world spawn protected from non-OP edits (0 disables).',
    category: 'multiplayer',
    kind: 'number',
    min: 0,
    max: 256,
  },
  {
    key: 'op-permission-level',
    label: 'Operator Permission Level',
    description: 'Default privilege tier granted via /op (4 = full admin).',
    category: 'multiplayer',
    kind: 'select',
    options: [
      { value: '1', label: 'Level 1 (Bypass Spawn Protection)' },
      { value: '2', label: 'Level 2 (Command Blocks & Gamemode)' },
      { value: '3', label: 'Level 3 (Kick, Ban & OP)' },
      { value: '4', label: 'Level 4 (Full Server Control)' },
    ],
  },
  {
    key: 'hide-online-players',
    label: 'Hide Player List in Status Ping',
    description: 'Omit individual player names from external server list pings.',
    category: 'multiplayer',
    kind: 'boolean',
  },
  {
    key: 'enable-status',
    label: 'Show Online in Server List',
    description: 'Respond to multiplayer menu status pings from clients.',
    category: 'multiplayer',
    kind: 'boolean',
  },

  // Performance & Network
  {
    key: 'view-distance',
    label: 'View Distance (Chunks)',
    description: 'Radius of chunks sent visually to connected players (4–32).',
    category: 'performance',
    kind: 'number',
    min: 2,
    max: 32,
  },
  {
    key: 'simulation-distance',
    label: 'Simulation Distance (Chunks)',
    description: 'Radius of chunks actively ticking entities and redstone (4–32).',
    category: 'performance',
    kind: 'number',
    min: 2,
    max: 32,
  },
  {
    key: 'entity-broadcast-range-percentage',
    label: 'Entity Broadcast Range (%)',
    description: 'Percentage scale of how far entities render to clients (10–1000%).',
    category: 'performance',
    kind: 'number',
    min: 10,
    max: 1000,
  },
  {
    key: 'network-compression-threshold',
    label: 'Packet Compression Threshold',
    description: 'Byte threshold for zlib packet compression (256 default, -1 disables).',
    category: 'performance',
    kind: 'number',
    min: -1,
    max: 65536,
  },
  {
    key: 'max-tick-time',
    label: 'Watchdog Max Tick Time (ms)',
    description: 'Crash watchdog timeout in milliseconds (-1 disables watchdog).',
    category: 'performance',
    kind: 'number',
    min: -1,
    max: 600000,
  },
  {
    key: 'sync-chunk-writes',
    label: 'Synchronous Chunk Writes',
    description: 'Flush chunk saves synchronously to disk (safer, slightly more I/O).',
    category: 'performance',
    kind: 'boolean',
  },
  {
    key: 'enable-query',
    label: 'Enable GameSpy4 Query',
    description: 'Expose UDP server metadata query protocol.',
    category: 'performance',
    kind: 'boolean',
  },
  {
    key: 'enable-rcon',
    label: 'Enable Remote Console (RCON)',
    description: 'Allow remote password-authenticated console connections.',
    category: 'performance',
    kind: 'boolean',
  },
];

const KNOWN_SCHEMA_KEYS = new Set(PROPERTY_SCHEMA.map(item => item.key));

function ServerPropertiesTab({
  server,
  allowEdit,
  onServerUpdated,
}: {
  server: ServerConfig;
  allowEdit: boolean;
  onServerUpdated: (updates: Partial<ServerConfig>) => void;
}) {
  const [baseline, setBaseline] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState<'all' | PropertyCategory | 'custom'>('all');
  const [search, setSearch] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const { addToast } = useToast();

  const loadFromDisk = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await readServerProperties(server.id);
      setBaseline(loaded);
      setDraft(loaded);
    } catch (cause) {
      addToast({
        type: 'error',
        title: 'Could not read server.properties',
        message: String(cause),
      });
    } finally {
      setLoading(false);
    }
  }, [addToast, server.id]);

  useEffect(() => {
    void loadFromDisk();
  }, [loadFromDisk]);

  const dirtyKeys = useMemo(() => {
    const keys = new Set([...Object.keys(baseline), ...Object.keys(draft)]);
    const changed: string[] = [];
    keys.forEach(k => {
      if ((baseline[k] ?? '') !== (draft[k] ?? '')) {
        changed.push(k);
      }
    });
    return changed;
  }, [baseline, draft]);

  const setProp = (key: string, val: string) => {
    setDraft(prev => ({ ...prev, [key]: val }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveServerProperties(server.id, draft);
      setBaseline(draft);
      onServerUpdated({
        properties: draft,
        network: {
          ...server.network,
          port: Number(draft['server-port']) || server.network.port,
          maxPlayers: Number(draft['max-players']) || server.network.maxPlayers,
          motd: draft['motd'] ?? server.network.motd,
          onlineMode: draft['online-mode'] === 'true',
          allowFlight: draft['allow-flight'] === 'true',
          forceGamemode: draft['force-gamemode'] === 'true',
          viewDistance: Number(draft['view-distance']) || server.network.viewDistance,
          simulationDistance:
            Number(draft['simulation-distance']) || server.network.simulationDistance,
        },
      });
      addToast({
        type: 'success',
        title: 'Saved server.properties',
        message: 'Restart the server if running to apply world/network changes.',
      });
    } catch (cause) {
      addToast({
        type: 'error',
        title: 'Could not save server.properties',
        message: String(cause),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustomProp = () => {
    const k = newKey.trim();
    if (!k || k.includes('=')) return;
    setProp(k, newVal);
    setNewKey('');
    setNewVal('');
  };

  const visibleSchemaItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PROPERTY_SCHEMA.filter(item => {
      if (category !== 'all' && category !== 'custom' && item.category !== category) {
        return false;
      }
      if (category === 'custom') return false;
      if (
        q &&
        !item.key.toLowerCase().includes(q) &&
        !item.label.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [category, search]);

  const customEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.entries(draft)
      .filter(([key]) => !KNOWN_SCHEMA_KEYS.has(key))
      .filter(([key, val]) => {
        if (category !== 'all' && category !== 'custom') return false;
        if (q && !key.toLowerCase().includes(q) && !val.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort(([a], [b]) => a.localeCompare(b));
  }, [category, draft, search]);

  return (
    <div className="space-y-4">
      {/* Sticky Top Action & Filter Bar */}
      <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <Input
            placeholder="Search property key or description…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            leftIcon={<Search className="h-4 w-4" />}
            clearable
            className="max-w-xs flex-1"
          />

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border-primary bg-bg-tertiary/60 p-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'gameplay', label: 'Gameplay & World' },
                { id: 'multiplayer', label: 'Multiplayer & Security' },
                { id: 'performance', label: 'Performance & Network' },
                { id: 'custom', label: `Custom (${Object.keys(draft).filter(k => !KNOWN_SCHEMA_KEYS.has(k)).length})` },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={cn(
                  'rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                  category === tab.id
                    ? 'bg-accent-primary text-text-inverse font-semibold shadow-glow'
                    : 'text-text-muted hover:text-text-primary',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {dirtyKeys.length > 0 && (
            <Badge variant="warning" size="sm" className="font-mono">
              <RollingNumber value={dirtyKeys.length} /> modified
            </Badge>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={dirtyKeys.length === 0 || saving}
            leftIcon={<Undo2 className="h-3.5 w-3.5" />}
            onClick={() => setDraft(baseline)}
          >
            Reset
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={loading || saving}
            leftIcon={
              loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )
            }
            onClick={() => void loadFromDisk()}
          >
            Reload Disk
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!allowEdit || dirtyKeys.length === 0 || saving}
            leftIcon={
              saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />
            }
            onClick={() => void handleSave()}
          >
            {saving ? 'Saving…' : 'Save Properties'}
          </Button>
        </div>
      </div>

      {/* Structured Property Cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {visibleSchemaItems.map(item => {
          const val = draft[item.key] ?? '';
          const isDirty = (baseline[item.key] ?? '') !== val;

          return (
            <div
              key={item.key}
              className={cn(
                'glass rounded-xl p-4 flex items-center justify-between gap-4 transition-colors',
                isDirty && 'border-accent-primary/50',
              )}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-text-primary">{item.label}</span>
                  {isDirty && (
                    <span className="h-1.5 w-1.5 rounded-full bg-accent-primary" title="Modified" />
                  )}
                </div>
                <p className="font-mono text-[11px] text-text-muted">{item.key}</p>
                <p className="text-xs text-text-secondary leading-relaxed">{item.description}</p>
              </div>

              <div className="shrink-0">
                {item.kind === 'boolean' ? (
                  <Switch
                    checked={val === 'true'}
                    disabled={!allowEdit}
                    onChange={e => setProp(item.key, e.target.checked ? 'true' : 'false')}
                  />
                ) : item.kind === 'select' && item.options ? (
                  <Select
                    value={val}
                    disabled={!allowEdit}
                    onChange={e => setProp(item.key, e.target.value)}
                    options={item.options}
                    fullWidth={false}
                    className="w-44"
                  />
                ) : item.kind === 'number' ? (
                  <Input
                    type="number"
                    min={item.min}
                    max={item.max}
                    disabled={!allowEdit}
                    value={val}
                    onChange={e => setProp(item.key, e.target.value)}
                    className="w-28 font-mono text-right"
                  />
                ) : (
                  <Input
                    disabled={!allowEdit}
                    value={val}
                    onChange={e => setProp(item.key, e.target.value)}
                    className="w-48 font-mono text-xs"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Custom / Additional Raw Properties */}
      {(category === 'all' || category === 'custom' || customEntries.length > 0) && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-text-primary">
                Additional &amp; Custom Properties
              </h3>
              <p className="text-xs text-text-muted">
                Extra server.properties keys generated by Paper, Fabric, Forge, or custom plugins.
              </p>
            </div>
          </div>

          {customEntries.length > 0 && (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {customEntries.map(([key, val]) => (
                <div
                  key={key}
                  className="flex items-center gap-2 rounded-xl border border-border-primary bg-bg-tertiary/40 px-3 py-2"
                >
                  <span className="font-mono text-xs text-text-secondary truncate min-w-[140px]">
                    {key}
                  </span>
                  <Input
                    value={val}
                    disabled={!allowEdit}
                    onChange={e => setProp(key, e.target.value)}
                    className="font-mono text-xs flex-1 h-8"
                  />
                </div>
              ))}
            </div>
          )}

          {allowEdit && (
            <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-border-primary">
              <Input
                label="Add Custom Property Key"
                placeholder="e.g. resource-pack"
                value={newKey}
                onChange={e => setNewKey(e.target.value)}
                className="font-mono text-xs flex-1 min-w-[180px]"
              />
              <Input
                label="Value"
                placeholder="https://..."
                value={newVal}
                onChange={e => setNewVal(e.target.value)}
                className="font-mono text-xs flex-1 min-w-[180px]"
              />
              <Button
                variant="secondary"
                disabled={!newKey.trim()}
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={handleAddCustomProp}
              >
                Add Key
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

// ========================================
// 4. Files / World Browser Tab
// ========================================

function ServerFilesTab({ server }: { server: ServerConfig }) {
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<ServerFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [cleaningClientMods, setCleaningClientMods] = useState(false);
  const { addToast } = useToast();
  const isModded = ['fabric', 'forge', 'neoforge', 'quilt', 'custom'].includes(
    server.type.toLowerCase(),
  );

  const handleCleanClientMods = async () => {
    setCleaningClientMods(true);
    try {
      const res = await cleanServerClientMods(server.id);
      if (res.removedCount > 0) {
        const preview = res.removedNames.slice(0, 5).join(', ');
        const suffix = res.removedNames.length > 5 ? '…' : '';
        addToast({
          type: 'success',
          title: `Removed ${res.removedCount} client-only mod${res.removedCount === 1 ? '' : 's'}`,
          message: `${preview}${suffix}`,
        });
        if (currentPath.toLowerCase() === 'mods') {
          void loadDir(currentPath);
        }
      } else {
        addToast({
          type: 'info',
          title: 'Mods folder is clean',
          message: 'No client-only mods were found in this server’s mods/ folder.',
        });
      }
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not clean client mods', message: String(cause) });
    } finally {
      setCleaningClientMods(false);
    }
  };

  const loadDir = useCallback(
    async (relPath: string) => {
      if (!isTauri()) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const list = await listServerFiles(server.id, relPath || undefined);
        setEntries(list);
        setCurrentPath(relPath);
      } catch (cause) {
        addToast({ type: 'error', title: 'Could not read folder', message: String(cause) });
      } finally {
        setLoading(false);
      }
    },
    [addToast, server.id],
  );

  useEffect(() => {
    void loadDir('');
  }, [loadDir]);

  const breadcrumbs = useMemo(() => {
    if (!currentPath) return [];
    const parts = currentPath.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [currentPath]);

  const targetFullPath = currentPath
    ? `${server.serverDir.replace(/[\\/]+$/, '')}\\${currentPath.replace(/\//g, '\\')}`
    : server.serverDir;

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-primary px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
          <button
            type="button"
            onClick={() => void loadDir('')}
            className={cn(
              'rounded-md px-2 py-1 transition-colors',
              !currentPath
                ? 'bg-accent-primary text-text-inverse font-semibold'
                : 'text-text-secondary hover:bg-bg-tertiary hover:text-text-primary',
            )}
          >
            root
          </button>
          {breadcrumbs.map(bc => (
            <div key={bc.path} className="flex items-center gap-1.5">
              <span className="text-text-muted">/</span>
              <button
                type="button"
                onClick={() => void loadDir(bc.path)}
                className={cn(
                  'rounded-md px-2 py-1 transition-colors',
                  bc.path === currentPath
                    ? 'bg-accent-primary text-text-inverse font-semibold'
                    : 'text-text-secondary hover:bg-bg-tertiary hover:text-text-primary',
                )}
              >
                {bc.name}
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isModded && (
            <Button
              variant="secondary"
              size="sm"
              loading={cleaningClientMods}
              leftIcon={<Sparkles className="h-3.5 w-3.5" />}
              onClick={() => void handleCleanClientMods()}
            >
              Clean Client Mods
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />}
            onClick={() => void loadDir(currentPath)}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<FolderOpen className="h-3.5 w-3.5" />}
            onClick={() => void openLocalFolder(targetFullPath)}
          >
            Open in Explorer
          </Button>
        </div>
      </div>

      <div className="divide-y divide-border-primary max-h-[540px] overflow-y-auto">
        {currentPath && (
          <button
            type="button"
            onClick={() => {
              const parent = currentPath.split('/').slice(0, -1).join('/');
              void loadDir(parent);
            }}
            className="w-full flex items-center gap-3 px-5 py-2.5 text-left font-mono text-xs text-text-secondary hover:bg-bg-tertiary/55"
          >
            <Folder className="h-4 w-4 text-text-muted" />
            <span>..</span>
          </button>
        )}

        {entries.length === 0 && !loading ? (
          <div className="py-12 text-center font-mono text-xs text-text-muted">
            Folder is empty.
          </div>
        ) : (
          entries.map(entry => (
            <div
              key={entry.relativePath}
              onClick={() => {
                if (entry.isDir) void loadDir(entry.relativePath);
              }}
              className={cn(
                'flex items-center justify-between gap-4 px-5 py-2.5 text-xs transition-colors',
                entry.isDir
                  ? 'cursor-pointer hover:bg-bg-tertiary/60'
                  : 'hover:bg-bg-tertiary/30',
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                {entry.isDir ? (
                  <Folder className="h-4 w-4 shrink-0 text-text-primary" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 text-text-muted" />
                )}
                <span
                  className={cn(
                    'truncate font-mono',
                    entry.isDir ? 'font-semibold text-text-primary' : 'text-text-secondary',
                  )}
                >
                  {entry.name}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-5 font-mono text-[11px] text-text-muted">
                <span>{entry.isDir ? 'DIR' : formatBytes(entry.size)}</span>
                {entry.modifiedAt && (
                  <span className="hidden sm:inline">
                    {formatDateTime(new Date(entry.modifiedAt))}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </Card>
  );
}

// ========================================
// 5. Java & RAM Live Configuration Tab
// ========================================

function ServerJavaRamTab({
  server,
  allowEdit,
  isRunning,
  onSaved,
}: {
  server: ServerConfig;
  allowEdit: boolean;
  isRunning: boolean;
  onSaved: (updates: Partial<ServerConfig>) => void;
}) {
  const [minMem, setMinMem] = useState(server.memory.min);
  const [maxMem, setMaxMem] = useState(server.memory.max);
  const [autoDetect, setAutoDetect] = useState(server.java.autoDetect);
  const [javaVersion, setJavaVersion] = useState(server.java.version);
  const [javaPath, setJavaPath] = useState(server.java.path || '');
  const [jvmArgsText, setJvmArgsText] = useState((server.jvmArgs || []).join('\n'));
  const [detectedJavas, setDetectedJavas] = useState<JavaInstallation[]>([]);
  const [downloadingVer, setDownloadingVer] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<JavaVerificationResult | null>(null);
  const [saving, setSaving] = useState(false);
  const { addToast } = useToast();
  const requiredMajor = requiredJavaMajorForMc(server.version);

  // Sync local form state when switching between servers
  useEffect(() => {
    setMinMem(server.memory.min);
    setMaxMem(server.memory.max);
    setAutoDetect(server.java.autoDetect);
    setJavaVersion(server.java.version);
    setJavaPath(server.java.path || '');
    setJvmArgsText((server.jvmArgs || []).join('\n'));
    setVerifyResult(null);
  }, [server.id]);

  // Listen to live Java download progress
  useEffect(() => {
    if (!isTauri() || !downloadingVer) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<{ version: string; progress: number; stage: string }>(
      'java-download-progress',
      event => {
        if (!active || event.payload.version !== downloadingVer) return;
        setDownloadProgress(event.payload.progress);
      },
    ).then(stop => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [downloadingVer]);

  const refreshJavas = useCallback(() => {
    if (!isTauri()) return;
    detectJavaInstallations()
      .then(setDetectedJavas)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshJavas();
  }, [refreshJavas]);

  const handleInstallJava = async (ver: string) => {
    setDownloadingVer(ver);
    setDownloadProgress(0);
    try {
      const binaryPath = await downloadJava(ver);
      setJavaVersion(ver);
      setJavaPath(binaryPath);
      refreshJavas();
      addToast({
        type: 'success',
        title: `Installed Eclipse Temurin Java ${ver}`,
        message: binaryPath,
      });
    } catch (cause) {
      addToast({
        type: 'error',
        title: `Java ${ver} download failed`,
        message: String(cause),
      });
    } finally {
      setDownloadingVer(null);
      setDownloadProgress(0);
    }
  };

  const handleTestJava = async () => {
    if (!isTauri()) return;
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await verifyJavaRuntime({
        serverId: server.id,
        javaPath: autoDetect ? null : javaPath.trim() || null,
        mcVersion: server.version,
      });
      setVerifyResult(res);
      addToast({
        type: res.valid && res.compatible ? 'success' : res.valid ? 'warning' : 'error',
        title: res.valid ? `Java ${res.version} (${res.vendor})` : 'Java verification failed',
        message: res.message,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not verify Java', message: String(cause) });
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const parsedArgs = jvmArgsText
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
      const updated: ServerConfig = {
        ...server,
        memory: { ...server.memory, min: minMem, max: maxMem },
        java: {
          ...server.java,
          autoDetect,
          version: javaVersion,
          path: javaPath.trim() || undefined,
        },
        jvmArgs: parsedArgs,
      };
      await updateServerCommand(updated);
      onSaved({
        memory: updated.memory,
        java: updated.java,
        jvmArgs: updated.jvmArgs,
      });
      addToast({
        type: 'success',
        title: 'Saved Java & RAM settings',
        message: isRunning
          ? 'Restart the server to apply updated JVM memory/runtime flags.'
          : 'Ready for next server launch.',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not save settings', message: String(cause) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <InteractiveGlassCard padding="lg" tiltDegree={1.5}>
        <div className="space-y-5">
          <DualRamSlider
            minValue={minMem}
            maxValue={maxMem}
            disabled={!allowEdit}
            onChange={(nextMin, nextMax) => {
              setMinMem(nextMin);
              setMaxMem(nextMax);
            }}
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-text-primary">
                    Smart Java Auto-Detection
                  </p>
                  <p className="text-xs text-text-muted">
                    Automatically selects Java 25 for MC 26.x+, Java 21 for 1.20.5–1.21.x, Java 17 for 1.17–1.20.4, or Java 8 for legacy cores.
                  </p>
                </div>
                <Switch
                  checked={autoDetect}
                  disabled={!allowEdit}
                  onChange={e => setAutoDetect(e.target.checked)}
                />
              </div>

              <Select
                label="Target Java Major Version"
                value={javaVersion}
                disabled={!allowEdit}
                onChange={e => {
                  const nextVer = e.target.value;
                  setJavaVersion(nextVer);
                  if (!autoDetect) {
                    const match = detectedJavas.find(j => {
                      const raw = j.version.startsWith('1.') ? j.version.split('.')[1] : j.version.split('.')[0];
                      return raw === nextVer;
                    });
                    setJavaPath(match ? match.path : '');
                  }
                }}
                options={JAVA_VERSIONS.map(v => ({
                  value: v,
                  label: JAVA_VERSION_INFO[v]
                    ? `${JAVA_VERSION_INFO[v].label} · ${JAVA_VERSION_INFO[v].mcRange}${v === requiredMajor ? ' (Recommended)' : ''}`
                    : `Java ${v}`,
                }))}
              />

              {/* Live Java Resolution & Test Panel */}
              <div className="rounded-xl border border-border-primary bg-bg-primary/60 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-text-secondary">
                    MC <strong className="text-text-primary">{server.version}</strong> requires{' '}
                    <Badge variant="primary" size="sm">Java {requiredMajor}</Badge>
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={verifying}
                    leftIcon={
                      verifying ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )
                    }
                    onClick={() => void handleTestJava()}
                  >
                    {verifying ? 'Testing…' : 'Test Java'}
                  </Button>
                </div>
                {verifyResult && (
                  <p
                    className={cn(
                      'rounded-lg border px-2.5 py-1.5 font-mono text-[11px]',
                      verifyResult.valid && verifyResult.compatible
                        ? 'border-semantic-success/35 bg-semantic-success/10 text-semantic-success'
                        : verifyResult.valid
                          ? 'border-semantic-warning/35 bg-semantic-warning/10 text-semantic-warning'
                          : 'border-semantic-error/35 bg-semantic-error/10 text-semantic-error',
                    )}
                  >
                    {verifyResult.message}
                  </p>
                )}
              </div>

              {!autoDetect && (
                <Input
                  label="Custom Java Executable Path"
                  placeholder="C:\Program Files\Eclipse Adoptium\jdk-25\bin\java.exe"
                  value={javaPath}
                  disabled={!allowEdit}
                  onChange={e => setJavaPath(e.target.value)}
                  className="font-mono text-xs"
                />
              )}

              <div className="space-y-2 pt-1">
                <span className="block font-mono text-[11px] uppercase tracking-wider text-text-muted">
                  1-Click Managed Adoptium LTS Runtime Download
                </span>
                <div className="flex flex-wrap gap-2">
                  {(['25', '21', '17', '11', '8'] as const).map(ver => (
                    <Button
                      key={ver}
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={downloadingVer !== null || !allowEdit}
                      onClick={() => void handleInstallJava(ver)}
                      title={JAVA_VERSION_INFO[ver]?.mcRange}
                      leftIcon={
                        downloadingVer === ver ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : undefined
                      }
                    >
                      {downloadingVer === ver ? `Java ${ver}: ${downloadProgress}%` : `Install Java ${ver}`}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-3 flex flex-col justify-between">
              <div className="space-y-3">
                <span className="block text-sm font-semibold text-text-primary">
                  Detected Local Java Runtimes (<RollingNumber value={detectedJavas.length} />)
                </span>
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {detectedJavas.length === 0 ? (
                    <p className="font-mono text-xs text-text-muted py-4">
                      No local JDK detected yet. Use 1-Click Install Java 21 on the left.
                    </p>
                  ) : (
                    detectedJavas.map(inst => (
                      <button
                        key={inst.path}
                        type="button"
                        onClick={() => {
                          const major = inst.version.startsWith('1.')
                            ? inst.version.split('.')[1]
                            : inst.version.split('.')[0];
                          setJavaPath(inst.path);
                          if (JAVA_VERSIONS.includes(major)) setJavaVersion(major);
                          setAutoDetect(false);
                        }}
                        className={cn(
                          'w-full rounded-lg border px-3 py-2 text-left font-mono text-[11px] transition-colors',
                          javaPath === inst.path && !autoDetect
                            ? 'border-accent-primary bg-accent-primary/10 text-text-primary'
                            : 'border-border-primary bg-bg-secondary/50 text-text-secondary hover:border-border-secondary',
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-text-primary">
                            Java {inst.version} · {inst.vendor}
                          </span>
                          <span className="text-[10px] text-text-muted">{inst.architecture}</span>
                        </div>
                        <div className="truncate text-[10px] text-text-muted mt-0.5">
                          {inst.path}
                        </div>
                      </button>
                    ))
                  )}
                </div>

                <Textarea
                  label="Custom JVM Flags (one per line)"
                  placeholder="-XX:+UseG1GC&#10;-XX:+ParallelRefProcEnabled"
                  rows={3}
                  disabled={!allowEdit}
                  value={jvmArgsText}
                  onChange={e => setJvmArgsText(e.target.value)}
                  className="text-xs"
                />
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  variant="primary"
                  disabled={!allowEdit || saving}
                  onClick={() => void handleSave()}
                  leftIcon={
                    saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )
                  }
                >
                  {saving ? 'Saving…' : 'Save Java & Memory'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </InteractiveGlassCard>
    </div>
  );
}

// ========================================
// Server Autopilot & Live World Controls Tab
// ========================================

function ServerAutopilotTab({
  server,
  allowEdit,
  allowManage,
  isRunning,
}: {
  server: ServerConfig;
  allowEdit: boolean;
  allowManage: boolean;
  isRunning: boolean;
}) {
  const { addToast } = useToast();
  const [config, setConfig] = useState<ServerAutopilotConfig>({
    autoRestartOnCrash: false,
    maxCrashRestarts: 3,
    scheduledRestartHours: 0,
    backupBeforeRestart: true,
    warnPlayersBeforeRestart: true,
  });
  const [saving, setSaving] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [sendingCmd, setSendingCmd] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    getServerAutopilot(server.id)
      .then(setConfig)
      .catch(() => {});
  }, [server.id]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveServerAutopilot(server.id, config);
      setConfig(saved);
      addToast({
        type: 'success',
        title: 'Autopilot settings saved',
        message: saved.autoRestartOnCrash
          ? `Crash watchdog active (up to ${saved.maxCrashRestarts} restarts / 10m).`
          : 'Updated server automation settings.',
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not save Autopilot', message: String(cause) });
    } finally {
      setSaving(false);
    }
  };

  const runLiveCommand = async (cmd: string, label: string) => {
    if (!isRunning) {
      addToast({ type: 'warning', title: 'Server is offline', message: 'Start the server first to run live world commands.' });
      return;
    }
    setSendingCmd(cmd);
    try {
      await sendServerCommand(server.id, cmd);
      addToast({ type: 'success', title: label, message: `Sent: /${cmd}` });
    } catch (cause) {
      addToast({ type: 'error', title: 'Command failed', message: String(cause) });
    } finally {
      setSendingCmd(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Crash Watchdog & Scheduled Restarts */}
      <InteractiveGlassCard padding="lg" tiltDegree={1.5}>
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/75">
                <Sparkles className="h-5 w-5 text-accent-primary" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-text-primary">Server Autopilot</h2>
                <p className="text-xs text-text-muted">
                  Automatic crash watchdog recovery, scheduled graceful restarts with player countdowns, and pre-restart world backups.
                </p>
              </div>
            </div>
            <Badge variant={config.autoRestartOnCrash || config.scheduledRestartHours > 0 ? 'success' : 'neutral'} size="sm">
              {config.autoRestartOnCrash || config.scheduledRestartHours > 0 ? 'ACTIVE' : 'MANUAL'}
            </Badge>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-4">
              <Switch
                checked={config.autoRestartOnCrash}
                disabled={!allowEdit}
                onChange={e => setConfig(prev => ({ ...prev, autoRestartOnCrash: e.target.checked }))}
                label="Crash Watchdog Auto-Restart"
                description="Automatically relaunches the server 5 seconds after an unexpected crash."
              />
              <Select
                label="Max Restarts per 10 Minutes"
                value={String(config.maxCrashRestarts)}
                disabled={!allowEdit || !config.autoRestartOnCrash}
                onChange={e => setConfig(prev => ({ ...prev, maxCrashRestarts: Number(e.target.value) }))}
                options={[1, 2, 3, 5, 10].map(v => ({ value: String(v), label: `${v} attempt${v === 1 ? '' : 's'}` }))}
              />
            </div>

            <div className="rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 space-y-4">
              <Select
                label="Scheduled Graceful Restart"
                value={String(config.scheduledRestartHours)}
                disabled={!allowEdit}
                onChange={e => setConfig(prev => ({ ...prev, scheduledRestartHours: Number(e.target.value) }))}
                options={[
                  { value: '0', label: 'Off (Manual restarts only)' },
                  { value: '4', label: 'Every 4 hours' },
                  { value: '6', label: 'Every 6 hours' },
                  { value: '12', label: 'Every 12 hours' },
                  { value: '24', label: 'Every 24 hours' },
                ]}
              />
              <div className="space-y-2">
                <Switch
                  checked={config.backupBeforeRestart}
                  disabled={!allowEdit || config.scheduledRestartHours === 0}
                  onChange={e => setConfig(prev => ({ ...prev, backupBeforeRestart: e.target.checked }))}
                  label="World backup before scheduled restart"
                />
                <Switch
                  checked={config.warnPlayersBeforeRestart}
                  disabled={!allowEdit || config.scheduledRestartHours === 0}
                  onChange={e => setConfig(prev => ({ ...prev, warnPlayersBeforeRestart: e.target.checked }))}
                  label="Send 5m / 60s / 10s in-game countdown"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end border-t border-border-primary pt-3">
            <Button
              variant="primary"
              disabled={!allowEdit || saving}
              loading={saving}
              leftIcon={<Save className="h-4 w-4" />}
              onClick={() => void handleSave()}
            >
              Save Autopilot
            </Button>
          </div>
        </div>
      </InteractiveGlassCard>

      {/* Live World & Gamerule Quick Controls */}
      <InteractiveGlassCard padding="lg" tiltDegree={1.5}>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-text-primary">Live World &amp; Gamerule Quick Controls</h3>
              <p className="text-xs text-text-muted">
                One-click commands dispatched directly to your running server console.
              </p>
            </div>
            <Badge variant={isRunning ? 'success' : 'neutral'} size="sm">
              {isRunning ? 'LIVE' : 'OFFLINE'}
            </Badge>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-border-primary bg-bg-tertiary/30 p-3.5 space-y-2">
              <span className="block font-mono text-[10px] uppercase tracking-wider text-text-muted">Time</span>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('time set day', 'Set Time to Day')}>Day</Button>
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('time set noon', 'Set Time to Noon')}>Noon</Button>
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('time set night', 'Set Time to Night')}>Night</Button>
              </div>
            </div>

            <div className="rounded-xl border border-border-primary bg-bg-tertiary/30 p-3.5 space-y-2">
              <span className="block font-mono text-[10px] uppercase tracking-wider text-text-muted">Weather</span>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('weather clear', 'Cleared Weather')}>Clear</Button>
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('weather rain', 'Started Rain')}>Rain</Button>
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('weather thunder', 'Started Thunder')}>Thunder</Button>
              </div>
            </div>

            <div className="rounded-xl border border-border-primary bg-bg-tertiary/30 p-3.5 space-y-2">
              <span className="block font-mono text-[10px] uppercase tracking-wider text-text-muted">Difficulty</span>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('difficulty peaceful', 'Peaceful')}>Peaceful</Button>
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('difficulty easy', 'Easy')}>Easy</Button>
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('difficulty normal', 'Normal')}>Normal</Button>
                <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning || sendingCmd !== null} onClick={() => void runLiveCommand('difficulty hard', 'Hard')}>Hard</Button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border-primary bg-bg-tertiary/30 p-3.5 space-y-2">
            <span className="block font-mono text-[10px] uppercase tracking-wider text-text-muted">Gamerules</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning} onClick={() => void runLiveCommand('gamerule keepInventory true', 'KeepInventory ON')}>KeepInventory ON</Button>
              <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning} onClick={() => void runLiveCommand('gamerule keepInventory false', 'KeepInventory OFF')}>KeepInventory OFF</Button>
              <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning} onClick={() => void runLiveCommand('gamerule mobGriefing false', 'MobGriefing OFF')}>MobGriefing OFF</Button>
              <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning} onClick={() => void runLiveCommand('gamerule mobGriefing true', 'MobGriefing ON')}>MobGriefing ON</Button>
              <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning} onClick={() => void runLiveCommand('gamerule doDaylightCycle false', 'Freeze Daylight')}>Freeze Time</Button>
              <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning} onClick={() => void runLiveCommand('gamerule doDaylightCycle true', 'Resume Daylight')}>Resume Time</Button>
              <Button size="sm" variant="secondary" disabled={!allowManage || !isRunning} onClick={() => void runLiveCommand('save-all', 'World Saved')}>Force save-all</Button>
            </div>
          </div>

          <form
            className="flex flex-wrap items-center gap-2.5 pt-1"
            onSubmit={e => {
              e.preventDefault();
              const msg = announcement.trim();
              if (!msg) return;
              void runLiveCommand(`say ${msg}`, 'Broadcast sent').then(() => setAnnouncement(''));
            }}
          >
            <Input
              placeholder="Broadcast an in-game announcement to all players (/say)…"
              value={announcement}
              onChange={e => setAnnouncement(e.target.value)}
              disabled={!allowManage || !isRunning}
              className="min-w-[240px] flex-1"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={!allowManage || !isRunning || !announcement.trim()}
              leftIcon={<Send className="h-3.5 w-3.5" />}
            >
              Broadcast
            </Button>
          </form>
        </div>
      </InteractiveGlassCard>
    </div>
  );
}

// ========================================
// Network & Public Domain Tab
// ========================================

function ServerNetworkTab({
  server,
  allowEdit,
  tunnelStatus,
  onSaved,
}: {
  server: ServerConfig;
  allowEdit: boolean;
  tunnelStatus: ServerTunnelStatus | null;
  onSaved: (updates: Partial<ServerConfig>) => void;
}) {
  const { addToast } = useToast();
  const initialDomain = server.network.domainAccess ?? {
    mode: 'local' as DomainAccessMode,
    duckdnsDomain: '',
    duckdnsIp: '',
    duckdnsToken: '',
    autoUpnp: true,
    publicAddress: '',
  };

  const [mode, setMode] = useState<DomainAccessMode>(initialDomain.mode || 'local');
  const [duckdnsDomain, setDuckdnsDomain] = useState(initialDomain.duckdnsDomain || '');
  const [duckdnsIp, setDuckdnsIp] = useState(initialDomain.duckdnsIp || '');
  const [duckdnsToken, setDuckdnsToken] = useState(initialDomain.duckdnsToken || '');
  const [autoUpnp, setAutoUpnp] = useState(initialDomain.autoUpnp ?? true);
  const [publicAddress, setPublicAddress] = useState(initialDomain.publicAddress || '');

  const [port, setPort] = useState(server.network.port || 25565);
  const [queryPort, setQueryPort] = useState(server.network.queryPort || 25565);
  const [maxPlayers, setMaxPlayers] = useState(server.network.maxPlayers || 20);
  const [motd, setMotd] = useState(server.network.motd || 'A Minecraft Server');
  const [viewDistance, setViewDistance] = useState(server.network.viewDistance || 10);
  const [simulationDistance, setSimulationDistance] = useState(
    server.network.simulationDistance || 10,
  );
  const [onlineMode, setOnlineMode] = useState(server.network.onlineMode ?? true);
  const [enableQuery, setEnableQuery] = useState(server.network.enableQuery ?? false);
  const [enableRcon, setEnableRcon] = useState(server.network.enableRcon ?? false);
  const [forceGamemode, setForceGamemode] = useState(server.network.forceGamemode ?? false);
  const [allowFlight, setAllowFlight] = useState(server.network.allowFlight ?? false);

  const [saving, setSaving] = useState(false);
  const [testingDuckDns, setTestingDuckDns] = useState(false);
  const [duckTestResult, setDuckTestResult] = useState<string | null>(null);
  const [duckTestError, setDuckTestError] = useState<string | null>(null);
  const [copiedAddr, setCopiedAddr] = useState(false);
  const allServersMap = useServersStore(state => state.servers);

  const portConflictServer = useMemo(() => {
    return Object.values(allServersMap).find(
      s => s.id !== server.id && (s.network?.port || 25565) === Number(port),
    );
  }, [allServersMap, server.id, port]);

  const nextFreePort = useMemo(() => {
    const used = new Set(
      Object.values(allServersMap)
        .filter(s => s.id !== server.id)
        .map(s => s.network?.port || 25565),
    );
    let candidate = 25565;
    while (used.has(candidate) && candidate < 65535) candidate += 1;
    return candidate;
  }, [allServersMap, server.id]);

  useEffect(() => {
    const da = server.network.domainAccess;
    setMode(da?.mode || 'local');
    setDuckdnsDomain(da?.duckdnsDomain || '');
    setDuckdnsIp(da?.duckdnsIp || '');
    setDuckdnsToken(da?.duckdnsToken || '');
    setAutoUpnp(da?.autoUpnp ?? true);
    setPublicAddress(da?.publicAddress || '');
    setPort(server.network.port || 25565);
    setQueryPort(server.network.queryPort || 25565);
    setMaxPlayers(server.network.maxPlayers || 20);
    setMotd(server.network.motd || 'A Minecraft Server');
    setViewDistance(server.network.viewDistance || 10);
    setSimulationDistance(server.network.simulationDistance || 10);
    setOnlineMode(server.network.onlineMode ?? true);
    setEnableQuery(server.network.enableQuery ?? false);
    setEnableRcon(server.network.enableRcon ?? false);
    setForceGamemode(server.network.forceGamemode ?? false);
    setAllowFlight(server.network.allowFlight ?? false);
  }, [server.id]);

  // Auto-fill detected Playit domain when tunnel connects
  useEffect(() => {
    if (mode === 'playit' && tunnelStatus?.publicAddress && !publicAddress) {
      setPublicAddress(tunnelStatus.publicAddress);
    }
  }, [mode, tunnelStatus?.publicAddress, publicAddress]);

  const effectiveAddress = useMemo(() => {
    if (tunnelStatus?.publicAddress) return tunnelStatus.publicAddress;
    if (mode === 'duckdns' && duckdnsDomain.trim()) {
      const sub = duckdnsDomain.trim().replace(/\.duckdns\.org$/i, '');
      return port === 25565 ? `${sub}.duckdns.org` : `${sub}.duckdns.org:${port}`;
    }
    if (mode === 'playit' && publicAddress.trim()) {
      return publicAddress.trim();
    }
    return `localhost:${port}`;
  }, [tunnelStatus?.publicAddress, mode, duckdnsDomain, port, publicAddress]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const nextNetwork = {
        ...server.network,
        port: Number(port) || 25565,
        queryPort: Number(queryPort) || 25565,
        maxPlayers: Number(maxPlayers) || 20,
        motd,
        viewDistance: Number(viewDistance) || 10,
        simulationDistance: Number(simulationDistance) || 10,
        onlineMode,
        enableQuery,
        enableRcon,
        forceGamemode,
        allowFlight,
        domainAccess: {
          mode,
          duckdnsDomain: duckdnsDomain.trim(),
          duckdnsIp: duckdnsIp.trim(),
          duckdnsToken: duckdnsToken.trim(),
          autoUpnp,
          publicAddress: publicAddress.trim(),
        },
      };
      const updatedServer: ServerConfig = {
        ...server,
        network: nextNetwork,
        updatedAt: new Date(),
      };
      if (isTauri()) {
        await updateServerCommand(updatedServer);
      }
      onSaved({ network: nextNetwork, updatedAt: updatedServer.updatedAt });
      addToast({
        type: 'success',
        title: 'Network settings saved',
        message: `Mode: ${mode.toUpperCase()} · Address: ${effectiveAddress}`,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not save network settings', message: String(cause) });
    } finally {
      setSaving(false);
    }
  };

  const handleTestDuckDns = async () => {
    setTestingDuckDns(true);
    setDuckTestResult(null);
    setDuckTestError(null);
    try {
      const res = await testDuckDns({
        domain: duckdnsDomain.trim(),
        currentIp: duckdnsIp.trim(),
        token: duckdnsToken.trim(),
        port: Number(port) || 25565,
        autoUpnp,
      });
      const parts = [
        `${res.fullDomain} (${res.status})`,
        res.publicIp ? `IP ${res.publicIp}` : null,
        res.upnpMessage,
      ].filter(Boolean);
      setDuckTestResult(parts.join(' · '));
    } catch (cause) {
      setDuckTestError(String(cause));
    } finally {
      setTestingDuckDns(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Public Domain & No-Port-Forwarding Card */}
      <InteractiveGlassCard padding="lg" tiltDegree={1.5}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/70">
                <Globe className="h-4 w-4 text-accent-primary" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-text-primary">
                  Public Domain &amp; Tunnel Access
                </h2>
                <p className="text-xs text-text-muted">
                  Host your server for friends without Radmin/Hamachi — via Playit.gg tunnel or free DuckDNS domain.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2 rounded-xl border border-border-primary bg-bg-tertiary/60 px-3 py-1.5 font-mono text-xs">
                <span className="truncate max-w-[220px] text-text-primary">{effectiveAddress}</span>
                <button
                  type="button"
                  title="Copy address"
                  onClick={() => {
                    void navigator.clipboard.writeText(effectiveAddress);
                    setCopiedAddr(true);
                    window.setTimeout(() => setCopiedAddr(false), 1600);
                  }}
                  className="text-text-secondary hover:text-text-primary"
                >
                  {copiedAddr ? (
                    <Check className="h-3.5 w-3.5 text-semantic-success" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              {mode !== 'local' && (
                <Badge
                  variant={
                    tunnelStatus?.lastMessage?.toLowerCase().includes('starting') ||
                    tunnelStatus?.lastMessage?.toLowerCase().includes('stopping') ||
                    tunnelStatus?.lastMessage?.toLowerCase().includes('downloading') ||
                    tunnelStatus?.lastMessage?.toLowerCase().includes('connecting')
                      ? 'warning'
                      : tunnelStatus?.running
                        ? 'success'
                        : 'neutral'
                  }
                  size="sm"
                  className="font-mono text-[10px]"
                >
                  {tunnelStatus?.lastMessage?.toLowerCase().includes('stopping')
                    ? 'STOPPING TUNNEL'
                    : tunnelStatus?.lastMessage?.toLowerCase().includes('starting') ||
                        tunnelStatus?.lastMessage?.toLowerCase().includes('downloading') ||
                        tunnelStatus?.lastMessage?.toLowerCase().includes('connecting')
                      ? 'STARTING TUNNEL'
                      : tunnelStatus?.running
                        ? 'TUNNEL ACTIVE'
                        : 'AUTO WITH SERVER'}
                </Badge>
              )}
            </div>
          </div>

          {/* Live Tunnel Status Strip */}
          {tunnelStatus && (tunnelStatus.running || tunnelStatus.claimUrl || tunnelStatus.lastMessage) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-primary bg-bg-primary/65 px-3.5 py-2.5 font-mono text-xs">
              <div className="flex min-w-0 items-center gap-2">
                {(tunnelStatus.lastMessage?.toLowerCase().includes('starting') ||
                  tunnelStatus.lastMessage?.toLowerCase().includes('stopping') ||
                  tunnelStatus.lastMessage?.toLowerCase().includes('downloading') ||
                  tunnelStatus.lastMessage?.toLowerCase().includes('connecting')) && (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-primary" />
                )}
                <span className="truncate text-text-secondary">
                  {tunnelStatus.lastMessage || 'Tunnel ready'}
                </span>
              </div>
              {tunnelStatus.claimUrl && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  onClick={() => void openExternalUrl(tunnelStatus.claimUrl!)}
                >
                  Activate Free Domain
                </Button>
              )}
            </div>
          )}

          {/* Mode Selector Cards */}
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                {
                  id: 'local',
                  title: 'Local / Direct IP',
                  subtitle: 'localhost or LAN connection',
                  badge: null,
                },
                {
                  id: 'playit',
                  title: 'Playit.gg Tunnel',
                  subtitle: 'Free *.joinmc.link · Closed ports OK',
                  badge: 'NO PORTS',
                },
                {
                  id: 'duckdns',
                  title: 'DuckDNS Domain',
                  subtitle: 'Free *.duckdns.org + Auto-UPnP',
                  badge: 'DDNS',
                },
              ] as const
            ).map(opt => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!allowEdit}
                  onClick={() => setMode(opt.id)}
                  className={cn(
                    'rounded-xl border p-3.5 text-left transition-all',
                    active
                      ? 'border-accent-primary bg-accent-primary/12 shadow-sm'
                      : 'border-border-primary bg-bg-tertiary/40 hover:border-border-secondary',
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-text-primary">{opt.title}</span>
                    {opt.badge && (
                      <Badge variant={active ? 'primary' : 'neutral'} size="sm" className="font-mono text-[9px]">
                        {opt.badge}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-text-muted">{opt.subtitle}</p>
                </button>
              );
            })}
          </div>

          {portConflictServer && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-semantic-warning/40 bg-semantic-warning/10 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-text-primary">
                <AlertTriangle className="h-4 w-4 shrink-0 text-semantic-warning" />
                <span>
                  Port <code className="font-mono font-semibold">{port}</code> is already used by{' '}
                  <strong>{portConflictServer.name}</strong>. Give each server a unique port to host multiple servers simultaneously on Playit.gg or DuckDNS.
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!allowEdit}
                onClick={() => setPort(nextFreePort)}
              >
                Use Free Port ({nextFreePort})
              </Button>
            </div>
          )}

          {mode === 'playit' && (
            <div className="space-y-3 rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-2xl">
                  <p className="font-medium text-text-primary flex items-center gap-1.5">
                    <Wifi className="h-3.5 w-3.5 text-accent-primary" />
                    Works behind closed router ports &amp; ISP CGNAT · Multi-server isolated
                  </p>
                  <p className="text-text-muted leading-relaxed">
                    Each server runs its own isolated <strong className="text-text-secondary">playit.gg</strong> tunnel agent &amp; dedicated <code className="font-mono text-text-primary">*.joinmc.link</code> domain automatically when started, and stops when the server shuts down. To run multiple servers at once, give each server its own port (e.g. <code className="font-mono text-text-secondary">25565</code>, <code className="font-mono text-text-secondary">25566</code>) and match that local port in Playit.gg.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  onClick={() => void openExternalUrl('https://playit.gg/')}
                >
                  playit.gg
                </Button>
              </div>
              <Input
                label="Assigned Playit.gg Domain (auto-filled when tunnel connects)"
                placeholder="e.g. cool-world.gl.joinmc.link"
                value={publicAddress}
                onChange={e => setPublicAddress(e.target.value)}
                disabled={!allowEdit}
                className="font-mono"
              />
            </div>
          )}

          {mode === 'duckdns' && (
            <div className="space-y-3 rounded-xl border border-border-primary bg-bg-tertiary/35 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-semantic-warning/40 bg-semantic-warning/10 px-3.5 py-2.5">
                <div className="flex items-start gap-2 max-w-2xl">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-semantic-warning" />
                  <p className="text-[11px] text-text-primary leading-relaxed">
                    <strong>Port Forwarding Required:</strong> DuckDNS maps your domain to your public IP, so port <code className="font-mono font-semibold">{port}</code> must be open (via Auto-UPnP or router settings) and your ISP must not use CGNAT. For multiple servers on one DuckDNS domain, assign a unique port per server (<code className="font-mono">:25565</code>, <code className="font-mono">:25566</code>).
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!allowEdit}
                  onClick={() => setMode('playit')}
                >
                  Switch to Playit.gg (No Ports)
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-text-muted">
                  Bind a free <code className="font-mono text-text-primary">*.duckdns.org</code> domain to your public IP and auto-open the port via UPnP.
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  onClick={() => void openExternalUrl('https://www.duckdns.org/')}
                >
                  duckdns.org
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Domain *"
                  placeholder="minerlwors"
                  value={duckdnsDomain}
                  onChange={e => setDuckdnsDomain(e.target.value)}
                  disabled={!allowEdit}
                  helperText={
                    duckdnsDomain.trim()
                      ? `Address: ${duckdnsDomain.trim().replace(/\.duckdns\.org$/i, '')}.duckdns.org:${port}`
                      : 'Your domain becomes <domain>.duckdns.org'
                  }
                  className="font-mono"
                />
                <Input
                  label="Current IP"
                  placeholder="185.207.139.7"
                  value={duckdnsIp}
                  onChange={e => setDuckdnsIp(e.target.value)}
                  disabled={!allowEdit}
                  helperText="Copy current ip from duckdns.org (optional)"
                  className="font-mono"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Switch
                  checked={autoUpnp}
                  onChange={e => setAutoUpnp(e.target.checked)}
                  disabled={!allowEdit}
                  label="Auto-open port on router (UPnP)"
                  description="Requests automatic port forwarding from your router"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={testingDuckDns || !duckdnsDomain.trim()}
                  leftIcon={
                    testingDuckDns ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Globe className="h-3.5 w-3.5" />
                    )
                  }
                  onClick={() => void handleTestDuckDns()}
                >
                  {testingDuckDns ? 'Checking…' : 'Check Domain & UPnP'}
                </Button>
              </div>

              {duckTestResult && (
                <p className="rounded-lg border border-semantic-success/35 bg-semantic-success/10 px-3 py-2 font-mono text-[11px] text-text-primary">
                  {duckTestResult}
                </p>
              )}
              {duckTestError && (
                <p className="rounded-lg border border-semantic-error/35 bg-semantic-error/10 px-3 py-2 font-mono text-[11px] text-semantic-error">
                  {duckTestError}
                </p>
              )}
            </div>
          )}
        </div>
      </InteractiveGlassCard>

      {/* Ports & Server Network Parameters */}
      <InteractiveGlassCard padding="lg" tiltDegree={1.5}>
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-text-primary">Ports &amp; Gameplay Network</h3>

          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              label="Server Port"
              type="number"
              value={port}
              onChange={e => setPort(Number(e.target.value))}
              disabled={!allowEdit}
              min={1}
              max={65535}
            />
            <Input
              label="Query Port"
              type="number"
              value={queryPort}
              onChange={e => setQueryPort(Number(e.target.value))}
              disabled={!allowEdit}
              min={1}
              max={65535}
            />
            <Select
              label="Max Players"
              value={String(maxPlayers)}
              onChange={e => setMaxPlayers(Number(e.target.value))}
              disabled={!allowEdit}
              options={[10, 20, 30, 50, 100, 200].map(v => ({ value: String(v), label: String(v) }))}
            />
          </div>

          <Input
            label="MOTD (Message of the Day)"
            value={motd}
            onChange={e => setMotd(e.target.value)}
            disabled={!allowEdit}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="View Distance (chunks)"
              type="number"
              value={viewDistance}
              onChange={e => setViewDistance(Number(e.target.value))}
              disabled={!allowEdit}
              min={3}
              max={32}
            />
            <Input
              label="Simulation Distance (chunks)"
              type="number"
              value={simulationDistance}
              onChange={e => setSimulationDistance(Number(e.target.value))}
              disabled={!allowEdit}
              min={3}
              max={32}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 pt-1">
            <Switch
              checked={onlineMode}
              onChange={e => setOnlineMode(e.target.checked)}
              disabled={!allowEdit}
              label="Online Mode"
              description="Mojang/Microsoft auth"
            />
            <Switch
              checked={enableQuery}
              onChange={e => setEnableQuery(e.target.checked)}
              disabled={!allowEdit}
              label="Enable Query"
            />
            <Switch
              checked={enableRcon}
              onChange={e => setEnableRcon(e.target.checked)}
              disabled={!allowEdit}
              label="Enable RCON"
            />
            <Switch
              checked={forceGamemode}
              onChange={e => setForceGamemode(e.target.checked)}
              disabled={!allowEdit}
              label="Force Gamemode"
            />
            <Switch
              checked={allowFlight}
              onChange={e => setAllowFlight(e.target.checked)}
              disabled={!allowEdit}
              label="Allow Flight"
            />
          </div>

          <div className="flex justify-end border-t border-border-primary pt-3">
            <Button
              type="button"
              variant="primary"
              disabled={!allowEdit || saving}
              onClick={() => void handleSave()}
              leftIcon={
                saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />
              }
            >
              {saving ? 'Saving…' : 'Save Network Settings'}
            </Button>
          </div>
        </div>
      </InteractiveGlassCard>
    </div>
  );
}
