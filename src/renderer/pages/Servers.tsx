import { useState, useMemo, useEffect, useCallback, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Server,
  Plus,
  Search,
  Play,
  Square,
  RotateCcw,
  Settings,
  Trash2,
  Terminal,
  FileText,
  GitBranch,
  Database,
  MoreVertical,
  ExternalLink,
  Download,
  FolderOpen,
  PackagePlus,
  Shield,
  Copy,
  Users,
  FileCode2,
  Loader2,
  Globe,
  Check,
  Wifi,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { cn, generateId } from '../lib/utils';
import { Button } from '../components/ui/Button';
import { Input, Select, Combobox, Checkbox, Switch, Textarea } from '../components/ui/Input';
import { Badge, StatusBadge } from '../components/ui/Badge';
import { Modal, ConfirmDialog } from '../components/ui/Portal';
import { DropdownMenu } from '../components/ui/DropdownMenu';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { DotMatrixWaveform } from '../components/ui/DotMatrixWaveform';
import { RollingNumber } from '../components/ui/RollingNumber';
import { AsciiEmptyState, MinecraftPixelIcon, serverTypeToPixelIcon } from '../components/ui/MinecraftArt';
import { DualRamSlider } from '../components/minecraft/DualRamSlider';
import { useGithubAccountStore, useServersStore } from '../lib/store';
import { useServerEventsStore } from '../lib/serverEvents';
import { useToast } from '../components/ui/Toast';
import {
  applyModpackToServer,
  createServer as createServerCommand,
  deleteServer as deleteServerCommand,
  duplicateServer as duplicateServerCommand,
  getServerTunnelStatuses,
  listModpackFolders,
  materializeSharedServer,
  openExternalUrl,
  openLocalFolder,
  restartServer as restartServerCommand,
  startServer as startServerCommand,
  startServerTunnel,
  stopServer as stopServerCommand,
  stopServerTunnel,
  suggestServerDirectory,
  testDuckDns,
  updateServer as updateServerCommand,
} from '../lib/minecraftApi';
import {
  SERVER_TYPE_LABELS,
  JAVA_VERSIONS,
  DEFAULT_JAVA_CONFIG,
  DEFAULT_NETWORK_CONFIG,
  DEFAULT_GIT_CONFIG,
  DEFAULT_BACKUP_CONFIG,
  DEFAULT_MEMORY_CONFIG,
  requiredJavaMajorForMc,
} from '../lib/types';
import type {
  DomainAccessMode,
  ServerConfig,
  ServerStatus,
  ServerTunnelStatus,
  ServerType,
} from '../lib/types';
import { CoreVersionSelector, MODDED_LOADERS } from '../components/minecraft/CoreVersionSelector';
import { ModrinthModPicker } from '../components/minecraft/ModrinthModPicker';
import type { ModpackFolderRecord, ModrinthModSelection } from '../lib/minecraftApi';

// ========================================
// Server List Page
// ========================================

export function ServersList() {
  const navigate = useNavigate();
  const { servers, statuses, selectedServerId, selectServer, deleteServer, updateStatus, addServer, updateServer } = useServersStore();
  const { addToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<string>('all');
  const [filterState, setFilterState] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingServer, setEditingServer] = useState<ServerConfig | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [tunnelStatuses, setTunnelStatuses] = useState<Record<string, ServerTunnelStatus>>({});
  const isGuest = useGithubAccountStore(state => state.authMode === 'guest');

  useEffect(() => {
    if (!isTauri()) return;
    getServerTunnelStatuses()
      .then(setTunnelStatuses)
      .catch(() => {});
    let unlisten: (() => void) | null = null;
    void listen<ServerTunnelStatus>('server-tunnel-status', event => {
      const st = event.payload;
      setTunnelStatuses(prev => ({ ...prev, [st.serverId]: st }));
    }).then(fn => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    const openHandler = () => setCreateOpen(true);
    window.addEventListener('open-create-server', openHandler);
    return () => window.removeEventListener('open-create-server', openHandler);
  }, []);

  const serverList = useMemo(() => {
    let list = Object.values(servers);

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(s =>
        s.name.toLowerCase().includes(q) ||
        s.serverDir.toLowerCase().includes(q) ||
        s.version.toLowerCase().includes(q) ||
        s.type.toLowerCase().includes(q)
      );
    }

    if (filterType !== 'all') {
      list = list.filter(s => s.type === filterType);
    }

    if (filterState !== 'all') {
      list = list.filter(s => statuses[s.id]?.state === filterState);
    }

    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [servers, statuses, searchQuery, filterType, filterState]);

  const types = ['vanilla', 'forge', 'fabric', 'neoforge', 'quilt', 'paper', 'spigot', 'purpur', 'custom'] as const;
  const states = ['stopped', 'starting', 'running', 'stopping', 'error', 'syncing', 'updating', 'backing_up', 'restoring'] as const;

  const handleCreateServer = async (
    config: Partial<ServerConfig>,
    selectedMods: ModrinthModSelection[] = [],
    serverIcon?: number[],
    applyModpackId?: string | null,
  ) => {
    const newServer: ServerConfig = {
      id: generateId('srv_'),
      name: config.name || 'New Server',
      description: '',
      icon: serverIcon ? 'server-icon.png' : config.icon,
      type: (config.type as ServerType) || 'vanilla',
      version: config.version || '1.20.4',
      loaderVersion: config.loaderVersion,
      java: { ...DEFAULT_JAVA_CONFIG, ...config.java },
      memory: { ...DEFAULT_MEMORY_CONFIG, ...config.memory },
      jvmArgs: config.jvmArgs || [],
      serverJar: config.serverJar || 'server.jar',
      serverDir: config.serverDir || '',
      network: { ...DEFAULT_NETWORK_CONFIG, ...config.network },
      git: { ...DEFAULT_GIT_CONFIG, ...config.git },
      backups: { ...DEFAULT_BACKUP_CONFIG, ...config.backups },
      scheduling: [],
      mods: config.mods || [],
      plugins: [],
      worlds: [],
      properties: config.properties || {},
      createdAt: new Date(),
      updatedAt: new Date(),
      tags: [],
      favorite: false,
    };

    newServer.serverJar = await createServerCommand(newServer, selectedMods, serverIcon);
    addServer(newServer);
    let modpackSummary = '';
    if (applyModpackId) {
      try {
        const res = await applyModpackToServer(applyModpackId, newServer.id, true);
        const removedTotal = res.skippedClientOnly + (res.removedClientOnly ?? 0);
        modpackSummary = ` · ${res.copied} server mods copied` + (removedTotal > 0 ? `, ${removedTotal} client-only removed` : '');
      } catch (err) {
        addToast({ type: 'warning', title: 'Server created, modpack apply failed', message: String(err) });
      }
    }
    setCreateOpen(false);
    selectServer(newServer.id);
    addToast({ type: 'success', title: 'Server created', message: `${newServer.name} is ready to configure${modpackSummary}` });
    navigate(`/servers/${newServer.id}`);
  };

  const handleUpdateServer = (
    config: Partial<ServerConfig>,
    _selectedMods: ModrinthModSelection[] = [],
    serverIcon?: number[],
  ) => {
    if (!editingServer) return;
    const updatedServer: ServerConfig = {
      ...editingServer,
      ...config,
      java: { ...editingServer.java, ...config.java },
      memory: { ...editingServer.memory, ...config.memory },
      network: { ...editingServer.network, ...config.network },
      git: { ...editingServer.git, ...config.git },
      backups: { ...editingServer.backups, ...config.backups },
    };
    return updateServerCommand(updatedServer, serverIcon).then(() => {
      updateServer(editingServer.id, updatedServer);
      setEditingServer(null);
      addToast({ type: 'success', title: 'Server updated', message: 'Changes saved successfully' });
    });
  };

  const handleDeleteServer = (id: string) => {
    setDeleteConfirm(id);
  };

  const confirmDelete = async () => {
    if (deleteConfirm) {
      const name = servers[deleteConfirm]?.name || 'Server';
      try {
        await deleteServerCommand(deleteConfirm);
        deleteServer(deleteConfirm);
        addToast({ type: 'success', title: 'Server deleted', message: `${name} has been removed` });
        setDeleteConfirm(null);
      } catch (cause) {
        addToast({ type: 'error', title: 'Server deletion failed', message: String(cause) });
      }
    }
  };

  const handleStart = async (id: string) => {
    const target = servers[id];
    updateStatus(id, { state: 'starting' });
    try {
      if (target && (target.sharedOwner || target.serverDir.replace(/\\/g, '/').startsWith('Shared/'))) {
        addToast({
          type: 'info',
          title: 'Preparing shared server…',
          message: `Syncing files from @${target.sharedOwner || 'owner'} before launch.`,
        });
        const materialized = await materializeSharedServer(target);
        updateServer(id, {
          serverDir: materialized.serverDir,
          serverJar: materialized.serverJar || target.serverJar,
        });
      }
      try {
        await startServerCommand(id);
      } catch (startErr) {
        if (target && String(startErr).toLowerCase().includes('server not found')) {
          const materialized = await materializeSharedServer(target);
          updateServer(id, {
            serverDir: materialized.serverDir,
            serverJar: materialized.serverJar || target.serverJar,
          });
          await startServerCommand(id);
        } else {
          throw startErr;
        }
      }
      updateStatus(id, { state: 'running', startTime: new Date() });
      const domainAccess = target?.network.domainAccess;
      if (target && domainAccess && (domainAccess.mode === 'playit' || domainAccess.mode === 'duckdns')) {
        setTunnelStatuses(prev => ({
          ...prev,
          [id]: {
            serverId: id,
            mode: domainAccess.mode,
            running: true,
            publicAddress: domainAccess.publicAddress || null,
            claimUrl: null,
            upnpMapped: false,
            lastMessage:
              domainAccess.mode === 'playit'
                ? 'Starting Playit.gg tunnel…'
                : 'Starting DuckDNS & UPnP…',
            lastError: null,
          },
        }));
        void startServerTunnel({
          serverId: id,
          mode: domainAccess.mode,
          domain: domainAccess.duckdnsDomain,
          currentIp: domainAccess.duckdnsIp,
          token: domainAccess.duckdnsToken,
          port: target.network.port || 25565,
          autoUpnp: domainAccess.autoUpnp ?? true,
        })
          .then(st => {
            setTunnelStatuses(prev => ({ ...prev, [id]: st }));
          })
          .catch(err => {
            setTunnelStatuses(prev => ({
              ...prev,
              [id]: {
                ...(prev[id] ?? { serverId: id, mode: domainAccess.mode, running: false }),
                running: false,
                lastError: String(err),
              },
            }));
            addToast({
              type: 'warning',
              title: domainAccess.mode === 'playit' ? 'Playit.gg tunnel notice' : 'DuckDNS notice',
              message: String(err),
            });
          });
      }
    } catch (cause) {
      updateStatus(id, { state: 'error' });
      addToast({ type: 'error', title: 'Server failed to start', message: String(cause) });
    }
  };

  const handleStop = async (id: string) => {
    updateStatus(id, { state: 'stopping' });
    const hasTunnel =
      tunnelStatuses[id]?.running ||
      (servers[id]?.network.domainAccess?.mode &&
        servers[id].network.domainAccess!.mode !== 'local');
    if (hasTunnel) {
      setTunnelStatuses(prev => ({
        ...prev,
        [id]: {
          ...(prev[id] ?? {
            serverId: id,
            mode: servers[id]?.network.domainAccess?.mode || 'playit',
            running: true,
          }),
          lastMessage: 'Stopping tunnel…',
        },
      }));
    }
    try {
      await stopServerCommand(id);
      if (isTauri() && hasTunnel) {
        await stopServerTunnel(id).catch(() => {});
      }
      updateStatus(id, { state: 'stopped' });
    } catch (cause) {
      updateStatus(id, { state: 'error' });
      addToast({ type: 'error', title: 'Server failed to stop', message: String(cause) });
    }
  };

  const handleRestart = async (id: string) => {
    updateStatus(id, { state: 'starting' });
    try {
      await restartServerCommand(id);
      updateStatus(id, { state: 'running', startTime: new Date() });
    } catch (cause) {
      updateStatus(id, { state: 'error' });
      addToast({ type: 'error', title: 'Server failed to restart', message: String(cause) });
    }
  };

  const handleOpenFolder = async (dir: string) => {
    try {
      await openLocalFolder(dir);
    } catch (cause) {
      addToast({ type: 'error', title: 'Could not open folder', message: String(cause) });
    }
  };

  const handleDuplicateServer = async (source: ServerConfig) => {
    try {
      const raw = await duplicateServerCommand(source.id);
      const newId = typeof raw.id === 'string' ? raw.id : generateId('srv_');
      const newName = typeof raw.name === 'string' ? raw.name : `${source.name} (Copy)`;
      const newDir = typeof raw.server_dir === 'string' ? raw.server_dir : source.serverDir;
      const newPort = typeof raw.port === 'number' ? raw.port : source.network.port + 1;
      const cloned: ServerConfig = {
        ...source,
        id: newId,
        name: newName,
        serverDir: newDir,
        network: { ...source.network, port: newPort },
        git: { ...source.git, enabled: false, repoUrl: undefined, autoSync: false },
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      addServer(cloned);
      addToast({
        type: 'success',
        title: 'Server duplicated',
        message: `${cloned.name} created in ${cloned.serverDir}`,
      });
    } catch (cause) {
      addToast({ type: 'error', title: 'Duplicate failed', message: String(cause) });
    }
  };

  return (
    <div className="h-full flex flex-col">
      {/* Aligned Spatial Glass Toolbar — Every control exact h-10 with gap-2.5 */}
      <div className="glass mb-6 flex flex-wrap items-center gap-2.5 rounded-2xl p-3.5">
        <Input
          placeholder="Search servers by name, version, or folder…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          leftIcon={<Search className="h-4 w-4" />}
          clearable
          className="min-w-[220px] flex-1"
        />

        <Select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          options={[
            { value: 'all', label: 'All Types' },
            ...types.map(t => ({ value: t, label: SERVER_TYPE_LABELS[t] })),
          ]}
          fullWidth={false}
          className="w-40 shrink-0"
        />

        <Select
          value={filterState}
          onChange={(e) => setFilterState(e.target.value)}
          options={[
            { value: 'all', label: 'All States' },
            ...states.map(s => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1).replace('_', ' ') })),
          ]}
          fullWidth={false}
          className="w-36 shrink-0"
        />

        {/* Unified h-10 View Switcher */}
        <div
          role="group"
          aria-label="View mode"
          className="flex h-10 shrink-0 items-center gap-1 rounded-xl border border-border-primary bg-bg-tertiary/60 p-1"
        >
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            aria-label="Grid view"
            aria-pressed={viewMode === 'grid'}
            className={cn(
              'flex h-8 w-8 items-center justify-center rounded-lg transition-all duration-150 active:scale-[0.95]',
              viewMode === 'grid'
                ? 'bg-accent-primary text-text-inverse shadow-glow'
                : 'text-text-muted hover:text-text-primary'
            )}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="List view"
            aria-pressed={viewMode === 'list'}
            className={cn(
              'flex h-8 w-8 items-center justify-center rounded-lg transition-all duration-150 active:scale-[0.95]',
              viewMode === 'list'
                ? 'bg-accent-primary text-text-inverse shadow-glow'
                : 'text-text-muted hover:text-text-primary'
            )}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="4" y1="6" x2="20" y2="6" strokeLinecap="round" />
              <line x1="4" y1="12" x2="20" y2="12" strokeLinecap="round" />
              <line x1="4" y1="18" x2="20" y2="18" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <Button
          variant="primary"
          leftIcon={<Plus className="h-4 w-4" />}
          onClick={() => setCreateOpen(true)}
          className="shrink-0"
        >
          New Server
        </Button>
      </div>

      {/* Server Grid/List */}
      <div className="flex-1 overflow-auto">
        {serverList.length === 0 ? (
          <div className="py-8">
            <AsciiEmptyState
              preset="shulker"
              tag={searchQuery || filterType !== 'all' || filterState !== 'all' ? 'NO MATCHES' : 'SHULKER SLEEPING'}
              title={
                searchQuery || filterType !== 'all' || filterState !== 'all'
                  ? 'No servers match your filters'
                  : 'No servers configured yet'
              }
              description={
                searchQuery || filterType !== 'all' || filterState !== 'all'
                  ? 'Try clearing your search query or status filters.'
                  : 'Create your first local Minecraft server or sync shared servers from Friends & ACL.'
              }
              action={
                searchQuery || filterType !== 'all' || filterState !== 'all' ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSearchQuery('');
                      setFilterType('all');
                      setFilterState('all');
                    }}
                  >
                    Clear Filters
                  </Button>
                ) : (
                  <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
                    Create Server
                  </Button>
                )
              }
            />
          </div>
        ) : (
          viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 pb-4">
              {serverList.map((server, idx) => (
                <motion.div
                  key={server.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: Math.min(idx * 0.035, 0.25), ease: [0.22, 1, 0.36, 1] }}
                  className="h-full"
                >
                  <ServerCard
                    server={server}
                    status={statuses[server.id]}
                    tunnelStatus={tunnelStatuses[server.id] ?? null}
                    selected={selectedServerId === server.id}
                    onSelect={() => {
                      selectServer(server.id);
                      navigate(`/servers/${server.id}`);
                    }}
                    onStart={() => handleStart(server.id)}
                    onStop={() => handleStop(server.id)}
                    onRestart={() => handleRestart(server.id)}
                    onSettings={() => setEditingServer(server)}
                    onDelete={() => handleDeleteServer(server.id)}
                    onOpenFolder={() => void handleOpenFolder(server.serverDir)}
                    onDuplicate={() => void handleDuplicateServer(server)}
                    onPlayers={() => navigate(`/servers/${server.id}/players`)}
                    onProperties={() => navigate(`/servers/${server.id}/properties`)}
                    onConsole={() => navigate(`/servers/${server.id}/console`)}
                    onLogs={() => navigate(`/servers/${server.id}/logs`)}
                    onSync={() => navigate(`/servers/${server.id}/sync`)}
                    onBackups={() => navigate(`/servers/${server.id}/backups`)}
                    isGuest={isGuest}
                  />
                </motion.div>
              ))}
            </div>
          ) : (
            <div className="space-y-3 pb-4">
              {serverList.map((server, idx) => (
                <motion.div
                  key={server.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: Math.min(idx * 0.03, 0.22), ease: [0.22, 1, 0.36, 1] }}
                >
                  <ServerRow
                    server={server}
                    status={statuses[server.id]}
                    tunnelStatus={tunnelStatuses[server.id] ?? null}
                    selected={selectedServerId === server.id}
                    onSelect={() => {
                      selectServer(server.id);
                      navigate(`/servers/${server.id}`);
                    }}
                    onStart={() => handleStart(server.id)}
                    onStop={() => handleStop(server.id)}
                    onRestart={() => handleRestart(server.id)}
                    onSettings={() => setEditingServer(server)}
                    onDelete={() => handleDeleteServer(server.id)}
                    onOpenFolder={() => void handleOpenFolder(server.serverDir)}
                    onDuplicate={() => void handleDuplicateServer(server)}
                    onPlayers={() => navigate(`/servers/${server.id}/players`)}
                    onProperties={() => navigate(`/servers/${server.id}/properties`)}
                    onConsole={() => navigate(`/servers/${server.id}/console`)}
                    onLogs={() => navigate(`/servers/${server.id}/logs`)}
                    onSync={() => navigate(`/servers/${server.id}/sync`)}
                    onBackups={() => navigate(`/servers/${server.id}/backups`)}
                    isGuest={isGuest}
                  />
                </motion.div>
              ))}
            </div>
          )
        )}
      </div>

      {/* Modals */}
      <ServerFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreateServer}
        title="Create Server"
      />

      <ServerFormModal
        open={!!editingServer}
        onClose={() => setEditingServer(null)}
        onSubmit={handleUpdateServer}
        title="Edit Server"
        initialData={editingServer || undefined}
      />

      <ConfirmDialog
        isOpen={!!deleteConfirm}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={confirmDelete}
        title="Delete Server"
        message={deleteConfirm ? `Are you sure you want to delete "${servers[deleteConfirm]?.name}"? This action cannot be undone.` : ''}
        variant="danger"
        confirmText="Delete"
      />
    </div>
  );
}

// ========================================
// Server Card Component
// ========================================

interface ServerCardProps {
  server: ServerConfig;
  status?: ServerStatus;
  selected: boolean;
  onSelect: () => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onSettings: () => void;
  onDelete: () => void;
  onOpenFolder: () => void;
  onDuplicate: () => void;
  onPlayers: () => void;
  onProperties: () => void;
  onConsole: () => void;
  onLogs: () => void;
  onSync: () => void;
  onBackups: () => void;
  isGuest: boolean;
  tunnelStatus?: ServerTunnelStatus | null;
}

function ServerCard({
  server,
  status,
  tunnelStatus,
  selected,
  onSelect,
  onStart,
  onStop,
  onRestart,
  onSettings,
  onDelete,
  onOpenFolder,
  onDuplicate,
  onPlayers,
  onProperties,
  onConsole,
  onLogs,
  onSync,
  onBackups,
  isGuest,
}: ServerCardProps) {
  const state = status?.state || 'stopped';
  const syncStatus = status?.syncStatus || 'idle';
  const isRunning = state === 'running';
  const [copiedAddr, setCopiedAddr] = useState(false);
  const eventSignal = useServerEventsStore(s => s.signals[server.id] ?? null);

  const configuredDomain = (() => {
    const da = server.network.domainAccess;
    if (tunnelStatus?.publicAddress) return tunnelStatus.publicAddress;
    if (da?.mode === 'duckdns' && da.duckdnsDomain?.trim()) {
      const sub = da.duckdnsDomain.trim().replace(/\.duckdns\.org$/i, '');
      const port = server.network.port || 25565;
      return port === 25565 ? `${sub}.duckdns.org` : `${sub}.duckdns.org:${port}`;
    }
    if (da?.mode === 'playit' && da.publicAddress?.trim()) {
      return da.publicAddress.trim();
    }
    return null;
  })();
  const launchProgress = useServerEventsStore(s => s.launchProgress[server.id] ?? null);
  const acl = server.aclPermissions;
  const allowStartStop = acl ? acl.canStartStop : true;
  const allowSync = !isGuest && (acl ? acl.canSyncWorld : true);
  const allowEdit = acl ? acl.canEditConfigMods : true;
  const allowLogs = acl ? acl.canViewLogs : true;

  const canStart = allowStartStop && (state === 'stopped' || state === 'error');
  const canStop = allowStartStop && isRunning;
  const canRestart = allowStartStop && isRunning;

  return (
    <InteractiveGlassCard
      padding="lg"
      tiltDegree={5.5}
      hoverLift={-5}
      hoverScale={1.012}
      selected={selected}
      className="h-full cursor-pointer"
      onClick={onSelect}
    >
      <div className="flex items-start gap-3.5">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/75 shadow-sm">
          <MinecraftPixelIcon type={serverTypeToPixelIcon(server.type)} className="h-6 w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold tracking-tight text-text-primary">
            {server.name}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <Badge variant="neutral" size="sm" className="uppercase tracking-wider text-[10px] font-mono">
              {server.type}
            </Badge>
            <Badge variant="neutral" size="sm" className="font-mono text-xs tabular-nums">
              {server.version}
            </Badge>
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-border-primary bg-bg-tertiary/45 px-3 py-2 font-mono text-xs text-text-secondary tabular-nums">
        <span>
          <RollingNumber value={server.memory.min} /> – <RollingNumber value={server.memory.max} />
        </span>
        <span className="text-text-muted">
          :<RollingNumber value={server.network.port} />
        </span>
      </div>

      {(configuredDomain || tunnelStatus?.claimUrl || server.network.domainAccess?.mode === 'playit') && (
        <div
          className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-border-primary bg-bg-tertiary/40 px-3 py-1.5 font-mono text-[11px]"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {tunnelStatus?.lastMessage?.toLowerCase().includes('starting') ||
            tunnelStatus?.lastMessage?.toLowerCase().includes('stopping') ||
            tunnelStatus?.lastMessage?.toLowerCase().includes('downloading') ||
            tunnelStatus?.lastMessage?.toLowerCase().includes('connecting') ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-primary" />
            ) : (
              <Globe
                className={cn(
                  'h-3.5 w-3.5 shrink-0',
                  tunnelStatus?.running ? 'text-semantic-success' : 'text-text-muted',
                )}
              />
            )}
            <span className="truncate text-text-primary">
              {tunnelStatus?.lastMessage?.toLowerCase().includes('stopping')
                ? 'Stopping tunnel…'
                : tunnelStatus?.lastMessage?.toLowerCase().includes('starting') ||
                    tunnelStatus?.lastMessage?.toLowerCase().includes('downloading') ||
                    tunnelStatus?.lastMessage?.toLowerCase().includes('connecting')
                  ? tunnelStatus.lastMessage
                  : configuredDomain ||
                    (tunnelStatus?.claimUrl
                      ? 'Activate Playit.gg domain →'
                      : tunnelStatus?.lastMessage || 'Playit.gg tunnel (auto on start)')}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {tunnelStatus?.claimUrl && (
              <button
                type="button"
                onClick={() => void openExternalUrl(tunnelStatus.claimUrl!)}
                className="rounded-md border border-accent-primary/40 bg-accent-primary/15 px-2 py-0.5 text-[10px] font-semibold text-text-primary hover:bg-accent-primary/25 transition-colors"
              >
                Activate
              </button>
            )}
            {configuredDomain && (
              <button
                type="button"
                title="Copy server address"
                onClick={() => {
                  void navigator.clipboard.writeText(configuredDomain);
                  setCopiedAddr(true);
                  window.setTimeout(() => setCopiedAddr(false), 1600);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-md text-text-secondary hover:bg-bg-secondary hover:text-text-primary transition-colors"
              >
                {copiedAddr ? (
                  <Check className="h-3 w-3 text-semantic-success" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {server.sharedOwner && (
        <p className="mt-2.5 inline-flex items-center gap-1.5 font-mono text-[11px] text-text-secondary">
          <Shield className="h-3.5 w-3.5" />
          shared by @{server.sharedOwner}
        </p>
      )}

      {launchProgress && (
        <div className="mt-3 rounded-xl border border-border-secondary bg-bg-tertiary/65 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
            <span className="truncate text-text-secondary">{launchProgress.message}</span>
            <span className="shrink-0 font-semibold text-text-primary tabular-nums">
              <RollingNumber value={launchProgress.percent} />%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-primary/80">
            <div
              className="h-full rounded-full bg-accent-primary transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(5, launchProgress.percent))}%` }}
            />
          </div>
        </div>
      )}

      <div className="mt-3.5 flex items-center justify-between gap-2">
        <StatusBadge state={state} syncStatus={syncStatus} />
        <DotMatrixWaveform
          active={isRunning}
          state={state}
          tps={status?.tps ?? 20}
          eventSignal={eventSignal}
          columns={16}
          rows={4}
          height={18}
          className="w-[76px]"
        />
      </div>

      <div className="mt-auto space-y-2.5 pt-4">
        <div className="flex gap-2">
          <Button
            variant={canStart ? 'primary' : 'secondary'}
            size="sm"
            fullWidth
            leftIcon={<Play className="h-3.5 w-3.5" />}
            onClick={(e) => { e.stopPropagation(); onStart(); }}
            disabled={!canStart}
            title={!allowStartStop ? 'Blocked by server ACL' : undefined}
          >
            Start
          </Button>
          <Button
            variant={canStop ? 'danger' : 'secondary'}
            size="sm"
            fullWidth
            leftIcon={<Square className="h-3.5 w-3.5" />}
            onClick={(e) => { e.stopPropagation(); onStop(); }}
            disabled={!canStop}
            title={!allowStartStop ? 'Blocked by server ACL' : undefined}
          >
            Stop
          </Button>
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={(e) => { e.stopPropagation(); onRestart(); }}
            disabled={!canRestart}
          >
            Restart
          </Button>
          <Button
            variant="ghost"
            size="sm"
            fullWidth
            leftIcon={<Terminal className="h-3.5 w-3.5" />}
            onClick={(e) => { e.stopPropagation(); onConsole(); }}
            disabled={!allowLogs}
          >
            Console
          </Button>
        </div>
        <div
          className="flex gap-2 border-t border-border-primary pt-2.5"
          onClick={e => e.stopPropagation()}
          onMouseDown={e => e.stopPropagation()}
          onPointerDown={e => e.stopPropagation()}
        >
          <DropdownMenu
            align="start"
            fullWidth
            className="w-56"
            trigger={({ onClick, ref }) => (
              <button
                ref={ref}
                type="button"
                onClick={onClick}
                className="btn btn-ghost btn-sm w-full justify-start px-2.5"
              >
                <MoreVertical className="h-3.5 w-3.5" />
                <span className="flex-1 text-left">More Actions</span>
              </button>
            )}
            items={[
              { label: 'Open Folder', onClick: onOpenFolder, icon: <FolderOpen className="h-4 w-4" /> },
              { label: 'Players & Inspector', onClick: onPlayers, icon: <Users className="h-4 w-4" /> },
              { label: 'server.properties', onClick: onProperties, icon: <FileCode2 className="h-4 w-4" />, disabled: !allowEdit },
              { label: 'Create Backup', onClick: onBackups, icon: <Database className="h-4 w-4" /> },
              { label: 'Duplicate Server', onClick: onDuplicate, icon: <Copy className="h-4 w-4" /> },
              { label: 'Edit Settings', onClick: onSettings, icon: <Settings className="h-4 w-4" />, disabled: !allowEdit },
              { label: isGuest ? 'Git Sync (Guest disabled)' : 'Git Sync', onClick: onSync, icon: <GitBranch className="h-4 w-4" />, disabled: !allowSync },
              { label: 'Logs Archive', onClick: onLogs, icon: <FileText className="h-4 w-4" />, disabled: !allowLogs },
              { type: 'separator' },
              { label: 'Delete Server', onClick: onDelete, icon: <Trash2 className="h-4 w-4" />, danger: true },
            ]}
          />
        </div>
      </div>
    </InteractiveGlassCard>
  );
}

// ========================================
// Server Row (List View)
// ========================================

interface ServerRowProps extends ServerCardProps {}

function ServerRow({
  server,
  status,
  selected,
  onSelect,
  onStart,
  onStop,
  onSettings,
  onDelete,
  onOpenFolder,
  onDuplicate,
  onPlayers,
  onProperties,
  onConsole,
  onLogs,
  onSync,
  onBackups,
  isGuest,
}: ServerRowProps) {
  const state = status?.state || 'stopped';
  const syncStatus = status?.syncStatus || 'idle';
  const isRunning = state === 'running';
  const acl = server.aclPermissions;
  const allowStartStop = acl ? acl.canStartStop : true;
  const allowSync = !isGuest && (acl ? acl.canSyncWorld : true);
  const allowEdit = acl ? acl.canEditConfigMods : true;
  const allowLogs = acl ? acl.canViewLogs : true;
  const canStart = allowStartStop && (state === 'stopped' || state === 'error');
  const canStop = allowStartStop && isRunning;

  return (
    <InteractiveGlassCard
      padding="sm"
      tiltDegree={1.6}
      hoverLift={-2}
      hoverScale={1.004}
      selected={selected}
      className="cursor-pointer"
      onClick={onSelect}
    >
      <div className="flex items-center gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/75">
          <MinecraftPixelIcon type={serverTypeToPixelIcon(server.type)} className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold text-text-primary">{server.name}</h3>
            <Badge variant="neutral" size="sm" className="uppercase font-mono text-[10px]">{server.type}</Badge>
            <Badge variant="neutral" size="sm" className="font-mono text-xs">{server.version}</Badge>
          </div>
          <p className="mt-0.5 truncate font-mono text-xs text-text-muted">
            {server.memory.min}–{server.memory.max} · {server.serverDir}
          </p>
        </div>
        <StatusBadge state={state} syncStatus={syncStatus} size="sm" showLabel />
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant={canStart ? 'primary' : 'ghost'}
            size="sm"
            leftIcon={<Play className="h-3.5 w-3.5" />}
            onClick={(e) => { e.stopPropagation(); onStart(); }}
            disabled={!canStart}
          >
            Start
          </Button>
          <Button
            variant={canStop ? 'danger' : 'ghost'}
            size="sm"
            leftIcon={<Square className="h-3.5 w-3.5" />}
            onClick={(e) => { e.stopPropagation(); onStop(); }}
            disabled={!canStop}
          >
            Stop
          </Button>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Terminal className="h-3.5 w-3.5" />}
            onClick={(e) => { e.stopPropagation(); onConsole(); }}
            disabled={!allowLogs}
          >
            Console
          </Button>
          <DropdownMenu
            align="end"
            className="w-52"
            trigger={({ onClick, ref }) => (
              <button
                ref={ref}
                type="button"
                onClick={onClick}
                className="btn btn-ghost btn-icon h-9 w-9"
                aria-label="More Actions"
              >
                <MoreVertical className="h-4 w-4" />
              </button>
            )}
            items={[
              { label: 'Open Folder', onClick: onOpenFolder, icon: <FolderOpen className="h-4 w-4" /> },
              { label: 'Players & Inspector', onClick: onPlayers, icon: <Users className="h-4 w-4" /> },
              { label: 'server.properties', onClick: onProperties, icon: <FileCode2 className="h-4 w-4" />, disabled: !allowEdit },
              { label: 'Create Backup', onClick: onBackups, icon: <Database className="h-4 w-4" /> },
              { label: 'Duplicate Server', onClick: onDuplicate, icon: <Copy className="h-4 w-4" /> },
              { label: 'Edit Settings', onClick: onSettings, icon: <Settings className="h-4 w-4" />, disabled: !allowEdit },
              { label: isGuest ? 'Git Sync (Guest disabled)' : 'Git Sync', onClick: onSync, icon: <GitBranch className="h-4 w-4" />, disabled: !allowSync },
              { label: 'Logs Archive', onClick: onLogs, icon: <FileText className="h-4 w-4" />, disabled: !allowLogs },
              { type: 'separator' },
              { label: 'Delete Server', onClick: onDelete, icon: <Trash2 className="h-4 w-4" />, danger: true },
            ]}
          />
        </div>
      </div>
    </InteractiveGlassCard>
  );
}

// ========================================
// Server Form Modal
// ========================================

interface ServerFormModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (
    config: Partial<ServerConfig>,
    selectedMods: ModrinthModSelection[],
    serverIcon?: number[],
    applyModpackId?: string | null,
  ) => void | Promise<void>;
  title: string;
  initialData?: ServerConfig;
}

function ServerFormModal({ open, onClose, onSubmit, title, initialData }: ServerFormModalProps) {
  const [formData, setFormData] = useState<Partial<ServerConfig>>({
    name: '',
    type: 'vanilla',
    version: '1.20.4',
    loaderVersion: '',
    java: { ...DEFAULT_JAVA_CONFIG },
    memory: { ...DEFAULT_MEMORY_CONFIG },
    jvmArgs: [],
    serverJar: 'server.jar',
    serverDir: '',
    network: { ...DEFAULT_NETWORK_CONFIG },
    git: { ...DEFAULT_GIT_CONFIG },
    backups: { ...DEFAULT_BACKUP_CONFIG },
  });
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'basic' | 'mods' | 'java' | 'network' | 'git' | 'backups'>('basic');
  const [selectedMods, setSelectedMods] = useState<ModrinthModSelection[]>([]);
  const [savedModpacks, setSavedModpacks] = useState<ModpackFolderRecord[]>([]);
  const [selectedModpackId, setSelectedModpackId] = useState<string>('');
  const [serverIcon, setServerIcon] = useState<number[] | null>(null);
  const [serverIconPreview, setServerIconPreview] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [serverDirTouched, setServerDirTouched] = useState(false);
  const { addToast } = useToast();

  useEffect(() => {
    if (open) {
      if (initialData) {
        setFormData({
          name: initialData.name,
          type: initialData.type,
          version: initialData.version,
          loaderVersion: initialData.loaderVersion || '',
          java: { ...DEFAULT_JAVA_CONFIG, ...initialData.java },
          memory: { ...DEFAULT_MEMORY_CONFIG, ...initialData.memory },
          jvmArgs: initialData.jvmArgs || [],
          serverJar: initialData.serverJar,
          serverDir: initialData.serverDir,
          network: { ...DEFAULT_NETWORK_CONFIG, ...initialData.network },
          git: { ...DEFAULT_GIT_CONFIG, ...initialData.git },
          backups: { ...DEFAULT_BACKUP_CONFIG, ...initialData.backups },
          mods: initialData.mods || [],
          properties: initialData.properties || {},
        });
      } else {
        setFormData({
          name: '',
          type: 'vanilla',
          version: '1.20.4',
          loaderVersion: '',
          java: { ...DEFAULT_JAVA_CONFIG },
          memory: { ...DEFAULT_MEMORY_CONFIG },
          jvmArgs: [],
          serverJar: 'server.jar',
          serverDir: '',
          network: { ...DEFAULT_NETWORK_CONFIG },
          git: { ...DEFAULT_GIT_CONFIG },
          backups: { ...DEFAULT_BACKUP_CONFIG },
          mods: [],
          properties: {},
        });
      }
      setSelectedMods([]);
      setSelectedModpackId('');
      if (!initialData && isTauri()) {
        listModpackFolders()
          .then(setSavedModpacks)
          .catch(() => setSavedModpacks([]));
      }
      setServerIcon(null);
      setServerIconPreview(initialData?.icon?.startsWith('data:image/') ? initialData.icon : null);
      setFormError(null);
      setServerDirTouched(false);
      setActiveTab('basic');
      setCreateProgress(null);
    }
  }, [open, initialData]);

  const [createProgress, setCreateProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!open || !isTauri()) return;
    let unlisten: (() => void) | null = null;
    void listen<{ serverId: string; stage: string; percent: number; message: string }>(
      'server-create-progress',
      event => {
        setCreateProgress({
          percent: event.payload.percent,
          message: event.payload.message,
        });
      },
    ).then(fn => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [open]);

  useEffect(() => {
    if (!loading) {
      setCreateProgress(null);
    } else if (!createProgress && !initialData) {
      setCreateProgress({ percent: 8, message: 'Preparing server directory…' });
    }
  }, [loading, initialData]);

  const updateField = useCallback((path: string, value: unknown) => {
    setFormData(prev => {
      const next = { ...prev };
      const keys = path.split('.');
      let obj: Record<string, unknown> = next;
      for (let i = 0; i < keys.length - 1; i++) {
        obj[keys[i]] = { ...(obj[keys[i]] as Record<string, unknown>) };
        obj = obj[keys[i]] as Record<string, unknown>;
      }
      obj[keys[keys.length - 1]] = value;
      return next;
    });
  }, []);

  useEffect(() => {
    if (!open || initialData || serverDirTouched || !isTauri()) return;
    let active = true;
    const serverName = formData.name?.trim() || 'My Server';
    suggestServerDirectory(serverName)
      .then(directory => {
        if (active) updateField('serverDir', directory);
      })
      .catch(cause => {
        if (active) setFormError(`Could not suggest a server folder: ${String(cause)}`);
      });
    return () => {
      active = false;
    };
  }, [open, initialData, formData.name, serverDirTouched, updateField]);

  const handleMinecraftVersionChange = useCallback((version: string) => {
    updateField('version', version);
    updateField('loaderVersion', '');
    updateField('java.version', requiredJavaMajorForMc(version));
    setSelectedMods([]);
  }, [updateField]);

  const handleLoaderChange = useCallback((loader: ServerType) => {
    updateField('type', loader);
    updateField('loaderVersion', '');
    setSelectedMods([]);
    if (!MODDED_LOADERS.includes(loader)) setActiveTab('basic');
  }, [updateField]);

  const handleServerIconChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not prepare the server icon image.');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, 64, 64);
      bitmap.close();
      const png = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode the server icon as PNG.')), 'image/png');
      });
      setServerIcon(Array.from(new Uint8Array(await png.arrayBuffer())));
      setServerIconPreview(canvas.toDataURL('image/png'));
      setFormError(null);
    } catch (cause) {
      const message = String(cause);
      setFormError(`Could not prepare the server icon: ${message}`);
      addToast({ type: 'error', title: 'Server icon could not be loaded', message });
    } finally {
      input.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.serverDir?.trim()) {
      setFormError('Choose a server folder before continuing.');
      setActiveTab('basic');
      return;
    }
    if (
      formData.type !== 'vanilla'
      && formData.type !== 'custom'
      && !formData.loaderVersion
    ) {
      setFormError('Choose a compatible core version before creating the server.');
      setActiveTab('basic');
      return;
    }

    setLoading(true);
    setFormError(null);
    try {
      const mods = selectedMods.map(mod => ({
        name: mod.title,
        enabled: true,
        version: mod.versionNumber,
        fileName: mod.fileName,
        url: mod.url,
        loader: mod.loader,
        clientSide: mod.clientSide === 'required',
        serverSide: mod.serverSide !== 'unsupported',
      }));
      await onSubmit({
        ...formData,
        mods: initialData ? formData.mods || [] : mods,
        icon: serverIcon ? 'server-icon.png' : formData.icon,
      }, initialData ? [] : selectedMods, serverIcon ?? undefined, !initialData && selectedModpackId ? selectedModpackId : null);
    } catch (cause) {
      const message = String(cause);
      setFormError(`Could not create the server: ${message}`);
      addToast({ type: 'error', title: 'Server creation failed', message });
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  type ModalTabId = 'basic' | 'mods' | 'java' | 'network' | 'git' | 'backups';
  const tabs: Array<{ id: ModalTabId; label: string; icon: typeof Server }> = [
    { id: 'basic', label: 'Basic', icon: Server },
    ...(!initialData && MODDED_LOADERS.includes(formData.type as ServerType)
      ? [{ id: 'mods' as const, label: 'Mods', icon: PackagePlus }]
      : []),
    { id: 'java', label: 'Java', icon: Download },
    { id: 'network', label: 'Server Properties', icon: ExternalLink },
    { id: 'git', label: 'Git Sync', icon: GitBranch },
    { id: 'backups', label: 'Backups', icon: Database },
  ];
  const activeTabIndex = tabs.findIndex(tab => tab.id === activeTab);
  const isLastStep = activeTabIndex === tabs.length - 1;

  const moveStep = (offset: -1 | 1) => {
    const nextTab = tabs[activeTabIndex + offset];
    if (nextTab) {
      setFormError(null);
      setActiveTab(nextTab.id);
    }
  };

  const handleNext = () => {
    if (activeTab === 'basic' && !formData.serverDir?.trim()) {
      setFormError('Choose a server folder before continuing.');
      return;
    }
    if (
      activeTab === 'basic'
      && formData.type !== 'vanilla'
      && formData.type !== 'custom'
      && !formData.loaderVersion
    ) {
      setFormError('Choose a compatible core version before continuing.');
      return;
    }
    moveStep(1);
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={title}
      size="xl"
      closeOnOverlayClick={!loading}
      closeOnEscape={!loading}
    >
      <form onSubmit={handleSubmit} className="space-y-0">
        {/* Tabs with Smooth Shared-Layout Indicator */}
        <div className="mb-2 overflow-x-auto pb-2 scrollbar-thin">
          <div className="tabs-list w-max min-w-full">
            {tabs.map(tab => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'relative flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors select-none focus-visible:outline-none',
                    isActive
                      ? 'text-text-inverse font-semibold'
                      : 'text-text-muted hover:text-text-primary',
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="create-server-modal-tab-indicator"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-accent-primary shadow-[var(--shadow-accent-glow)]"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-2">
                    <tab.icon className="h-4 w-4" />
                    <span>{tab.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Animated Tab Content */}
        <div className="max-h-[min(60vh,calc(100dvh-18rem))] overflow-y-auto py-4 pr-1">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6, x: 6 }}
              animate={{ opacity: 1, y: 0, x: 0 }}
              exit={{ opacity: 0, y: -4, x: -6 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-5"
            >
              {activeTab === 'basic' && (
                <BasicTab
                  formData={formData}
                  updateField={updateField}
                  lockCore={Boolean(initialData)}
                  onDirectoryTouched={() => setServerDirTouched(true)}
                  onMinecraftVersionChange={handleMinecraftVersionChange}
                  onLoaderChange={handleLoaderChange}
                />
              )}
              {activeTab === 'mods' && !initialData && MODDED_LOADERS.includes(formData.type as ServerType) && (
                <div className="space-y-4">
                  {savedModpacks.length > 0 && (
                    <div className="rounded-xl border border-border-primary bg-bg-tertiary/40 p-4 space-y-2.5">
                      <Select
                        label="Load from Saved Modpack (Optional)"
                        value={selectedModpackId}
                        onChange={e => setSelectedModpackId(e.target.value)}
                        options={[
                          { value: '', label: 'None — pick mods manually below' },
                          ...savedModpacks.map(p => {
                            const compat =
                              p.loader.toLowerCase() === (formData.type || '').toLowerCase() &&
                              p.minecraftVersion === (formData.version || '');
                            return {
                              value: p.id,
                              label: `${p.name} (${p.loader.toUpperCase()} · MC ${p.minecraftVersion} · ${p.mods.length} mods)${compat ? ' ✓' : ' — diff version/loader'}`,
                            };
                          }),
                        ]}
                      />
                      <p className="text-[11px] text-text-muted">
                        Client-only mods (Sodium, Iris, ModMenu, Xaero&apos;s, etc.) are automatically skipped and removed from the server&apos;s <code className="font-mono">mods/</code> folder.
                      </p>
                    </div>
                  )}
                  <ModrinthModPicker
                    minecraftVersion={formData.version || ''}
                    loader={formData.type || 'fabric'}
                    selectedMods={selectedMods}
                    onAdd={mod => setSelectedMods(previous => [...previous, mod])}
                    onRemove={projectId => setSelectedMods(previous =>
                      previous.filter(mod => mod.projectId !== projectId)
                    )}
                  />
                </div>
              )}
              {activeTab === 'java' && (
                <JavaTab formData={formData} updateField={updateField} />
              )}
              {activeTab === 'network' && (
                <NetworkTab
                  formData={formData}
                  updateField={updateField}
                  iconPreview={serverIconPreview}
                  onServerIconChange={handleServerIconChange}
                  showServerIcon
                />
              )}
              {activeTab === 'git' && (
                <GitTab formData={formData} updateField={updateField} />
              )}
              {activeTab === 'backups' && (
                <BackupsTab formData={formData} updateField={updateField} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {loading && createProgress && !initialData && (
          <div className="mb-4 rounded-xl border border-accent-primary/35 bg-accent-primary/[0.06] px-4 py-3 space-y-2">
            <div className="flex items-center justify-between gap-2 font-mono text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-primary" />
                <span className="truncate text-text-primary">{createProgress.message}</span>
              </div>
              <span className="shrink-0 font-semibold text-text-primary tabular-nums">
                <RollingNumber value={createProgress.percent} />%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-bg-tertiary/80">
              <div
                className="h-full rounded-full bg-accent-primary shadow-glow transition-[width] duration-200 ease-out"
                style={{ width: `${Math.min(100, Math.max(5, createProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {formError && (
          <p role="alert" className="mb-4 rounded-xl border border-semantic-error/30 bg-semantic-error/10 px-4 py-2.5 text-sm text-semantic-error">
            {formError}
          </p>
        )}

        {/* Footer */}
        <Modal.Footer className="-mx-6 -mb-6 mt-2">
          {initialData ? (
            <>
              <Button variant="secondary" onClick={onClose} disabled={loading}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" loading={loading}>
                Save Changes
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                type="button"
                onClick={() => activeTabIndex === 0 ? onClose() : moveStep(-1)}
                disabled={loading}
              >
                {activeTabIndex === 0 ? 'Cancel' : 'Back'}
              </Button>
              {isLastStep ? (
                <Button variant="primary" type="submit" loading={loading}>
                  Create Server
                </Button>
              ) : (
                <Button variant="primary" type="button" onClick={handleNext} disabled={loading}>
                  Next
                </Button>
              )}
            </>
          )}
        </Modal.Footer>
      </form>
    </Modal>
  );
}

// ========================================
// Form Tabs
// ========================================

function BasicTab({
  formData,
  updateField,
  lockCore,
  onDirectoryTouched,
  onMinecraftVersionChange,
  onLoaderChange,
}: {
  formData: Partial<ServerConfig>;
  updateField: (path: string, value: unknown) => void;
  lockCore: boolean;
  onDirectoryTouched: () => void;
  onMinecraftVersionChange: (version: string) => void;
  onLoaderChange: (loader: ServerType) => void;
}) {
  const { addToast } = useToast();
  const selectServerDirectory = async () => {
    try {
      const directory = await invoke<string | null>('select_directory');
      if (directory) {
        onDirectoryTouched();
        updateField('serverDir', directory);
      }
    } catch (cause) {
      addToast({
        type: 'error',
        title: 'Folder selection failed',
        message: String(cause),
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label="Server Name *"
          value={formData.name as string}
          onChange={(e) => updateField('name', e.target.value)}
          placeholder="My Survival Server"
          required
        />
      </div>

      {lockCore ? (
        <div className="rounded-lg border border-border-primary bg-bg-tertiary/50 p-4 text-sm">
          <p className="font-medium text-text-primary">Core and Minecraft version are fixed for this server.</p>
          <p className="mt-1 text-text-muted">
            {SERVER_TYPE_LABELS[formData.type as ServerType]} {formData.loaderVersion || ''} · Minecraft {formData.version}
          </p>
          <p className="mt-1 text-text-muted">Create a new server to install a different core or version.</p>
        </div>
      ) : (
        <CoreVersionSelector
          minecraftVersion={formData.version || ''}
          loader={formData.type as ServerType}
          coreVersion={formData.loaderVersion || ''}
          onMinecraftVersionChange={onMinecraftVersionChange}
          onLoaderChange={onLoaderChange}
          onCoreVersionChange={version => updateField('loaderVersion', version)}
        />
      )}

      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
        <Input
          label="Server folder *"
          value={formData.serverDir as string}
          onChange={(e) => {
            onDirectoryTouched();
            updateField('serverDir', e.target.value);
          }}
          placeholder="Select the folder for server files"
          helperText="A folder in Documents is suggested automatically; you can choose a different location."
          className="min-w-0 flex-1"
          disabled={lockCore}
          required
        />
        <Button
          type="button"
          variant="secondary"
          className="flex-shrink-0"
          leftIcon={<FolderOpen className="h-4 w-4" />}
          onClick={() => void selectServerDirectory()}
          disabled={lockCore}
        >
          Browse
        </Button>
      </div>

      <Input
        label="Server JAR"
        value={formData.serverJar as string}
        onChange={(e) => updateField('serverJar', e.target.value)}
        placeholder="server.jar"
        disabled={lockCore}
      />

      <DualRamSlider
        minValue={formData.memory?.min}
        maxValue={formData.memory?.max}
        onChange={(nextMin, nextMax) => {
          updateField('memory.min', nextMin);
          updateField('memory.max', nextMax);
        }}
      />
    </div>
  );
}

function JavaTab({ formData, updateField }: { formData: Partial<ServerConfig>; updateField: (path: string, value: unknown) => void }) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Combobox
          label="Java Version"
          value={formData.java?.version || '17'}
          onChange={(e) => updateField('java.version', e.target.value)}
          options={JAVA_VERSIONS.map(v => ({ value: v, label: `Java ${v}` }))}
        />
        <Input
          label="Custom Java Path"
          value={formData.java?.path || ''}
          onChange={(e) => updateField('java.path', e.target.value)}
          placeholder="Auto-detect or enter path"
          leftIcon={<FolderOpen className="w-4 h-4" />}
        />
      </div>

      <div className="flex items-center gap-4">
        <Checkbox
          checked={formData.java?.autoDetect ?? true}
          onChange={(e) => updateField('java.autoDetect', e.target.checked)}
          label="Auto-detect Java installation"
        />
        <Checkbox
          checked={formData.java?.allowDownload ?? true}
          onChange={(e) => updateField('java.allowDownload', e.target.checked)}
          label="Allow downloading Java if not found"
        />
      </div>

      <Textarea
        label="JVM Arguments"
        value={formData.jvmArgs?.join(' ') || ''}
        onChange={(e) => updateField('jvmArgs', e.target.value.split(' ').filter(Boolean))}
        placeholder="-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:+AlwaysPreTouch -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1"
        rows={4}
        helperText="Space-separated JVM arguments for performance tuning"
      />
    </div>
  );
}

function NetworkTab({
  formData,
  updateField,
  iconPreview,
  onServerIconChange,
  showServerIcon,
}: {
  formData: Partial<ServerConfig>;
  updateField: (path: string, value: unknown) => void;
  iconPreview: string | null;
  onServerIconChange: (event: ChangeEvent<HTMLInputElement>) => void;
  showServerIcon: boolean;
}) {
  const domainAccess = formData.network?.domainAccess ?? {
    mode: 'local' as DomainAccessMode,
    duckdnsDomain: '',
    duckdnsToken: '',
    autoUpnp: true,
    publicAddress: '',
  };
  const [testingDuckDns, setTestingDuckDns] = useState(false);
  const [duckTestResult, setDuckTestResult] = useState<string | null>(null);
  const [duckTestError, setDuckTestError] = useState<string | null>(null);
  const allServersMap = useServersStore(state => state.servers);
  const currentPort = formData.network?.port || 25565;

  const portConflictServer = useMemo(() => {
    return Object.values(allServersMap).find(
      s => s.id !== formData.id && (s.network?.port || 25565) === currentPort,
    );
  }, [allServersMap, formData.id, currentPort]);

  const nextFreePort = useMemo(() => {
    const used = new Set(
      Object.values(allServersMap)
        .filter(s => s.id !== formData.id)
        .map(s => s.network?.port || 25565),
    );
    let candidate = 25565;
    while (used.has(candidate) && candidate < 65535) candidate += 1;
    return candidate;
  }, [allServersMap, formData.id]);

  const setDomainField = (key: string, value: unknown) => {
    updateField('network.domainAccess', {
      ...domainAccess,
      [key]: value,
    });
  };

  const handleTestDuckDns = async () => {
    setTestingDuckDns(true);
    setDuckTestResult(null);
    setDuckTestError(null);
    try {
      const res = await testDuckDns({
        domain: domainAccess.duckdnsDomain || '',
        currentIp: domainAccess.duckdnsIp || '',
        token: domainAccess.duckdnsToken || '',
        port: formData.network?.port || 25565,
        autoUpnp: domainAccess.autoUpnp ?? true,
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
    <div className="space-y-5">
      {showServerIcon && (
        <div className="flex min-w-0 flex-wrap items-center gap-4 rounded-xl border border-border-primary bg-bg-tertiary/40 p-4">
          <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-primary bg-bg-secondary">
            {iconPreview
              ? <img src={iconPreview} alt="Server icon preview" className="h-full w-full object-cover" />
              : <Server className="h-7 w-7 text-text-muted" />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-text-primary">Server icon</p>
            <p className="mt-1 text-xs text-text-muted">Choose an image; it will be centered and resized to 64 × 64 PNG.</p>
            <label className="btn btn-secondary btn-sm mt-3 inline-flex cursor-pointer">
              Choose image
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={onServerIconChange}
              />
            </label>
          </div>
        </div>
      )}

      {/* Public Domain & No-Port-Forwarding Access */}
      <div className="space-y-3 rounded-xl border border-border-primary bg-bg-tertiary/35 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-accent-primary" />
            <span className="text-sm font-semibold text-text-primary">
              Public Domain &amp; Tunnel Access
            </span>
          </div>
          <span className="font-mono text-[11px] text-text-muted">
            No Radmin / Hamachi needed
          </span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-3">
          {(
            [
              {
                id: 'local',
                title: 'Local / Direct IP',
                subtitle: 'localhost or LAN',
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
            const active = (domainAccess.mode || 'local') === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDomainField('mode', opt.id)}
                className={cn(
                  'rounded-xl border p-3 text-left transition-all',
                  active
                    ? 'border-accent-primary bg-accent-primary/12 shadow-sm'
                    : 'border-border-primary bg-bg-secondary/45 hover:border-border-secondary',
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
            <span className="text-text-primary">
              Port <code className="font-mono font-semibold">{currentPort}</code> is already used by{' '}
              <strong>{portConflictServer.name}</strong>. To host multiple servers on one IP (Playit.gg or DuckDNS), assign each server a unique port.
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => updateField('network.port', nextFreePort)}
            >
              Use Free Port ({nextFreePort})
            </Button>
          </div>
        )}

        {domainAccess.mode === 'playit' && (
          <div className="space-y-3 rounded-xl border border-border-primary bg-bg-secondary/50 p-3.5 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="font-medium text-text-primary flex items-center gap-1.5">
                  <Wifi className="h-3.5 w-3.5 text-accent-primary" />
                  Works behind closed router ports &amp; CGNAT · Multi-server ready
                </p>
                <p className="text-text-muted leading-relaxed">
                  Each server gets its own isolated <strong className="text-text-secondary">playit.gg</strong> tunnel agent &amp; dedicated{' '}
                  <code className="font-mono text-text-primary">*.joinmc.link</code> domain so you can host multiple servers simultaneously (just give each server a unique port like{' '}
                  <code className="font-mono text-text-secondary">25565</code>, <code className="font-mono text-text-secondary">25566</code> and set that local port in Playit.gg).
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
              label="Assigned Playit.gg Domain (optional — auto-detected on start)"
              placeholder="e.g. cool-world.gl.joinmc.link"
              value={domainAccess.publicAddress || ''}
              onChange={e => setDomainField('publicAddress', e.target.value)}
              className="font-mono"
            />
          </div>
        )}

        {domainAccess.mode === 'duckdns' && (
          <div className="space-y-3 rounded-xl border border-border-primary bg-bg-secondary/50 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-semantic-warning/40 bg-semantic-warning/10 px-3 py-2.5">
              <p className="text-[11px] text-text-primary leading-relaxed">
                <strong>Important:</strong> DuckDNS requires an <strong>open port</strong> on your router (via Auto-UPnP or manual Port Forwarding) and a public (non-CGNAT) IP. For multiple servers on one DuckDNS domain, give each server a unique port (e.g.{' '}
                <code className="font-mono">domain.duckdns.org:25565</code>, <code className="font-mono">:25566</code>).
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setDomainField('mode', 'playit')}
              >
                Switch to Playit.gg (No Ports)
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-text-muted">
                Bind a free <code className="font-mono text-text-primary">*.duckdns.org</code> domain to your server and auto-open the port via UPnP.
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
                value={domainAccess.duckdnsDomain || ''}
                onChange={e => setDomainField('duckdnsDomain', e.target.value)}
                helperText={
                  domainAccess.duckdnsDomain?.trim()
                    ? `Address: ${domainAccess.duckdnsDomain.trim().replace(/\.duckdns\.org$/i, '')}.duckdns.org:${formData.network?.port || 25565}`
                    : 'Your domain becomes <domain>.duckdns.org'
                }
                className="font-mono"
              />
              <Input
                label="Current IP"
                placeholder="185.207.139.7"
                value={domainAccess.duckdnsIp || ''}
                onChange={e => setDomainField('duckdnsIp', e.target.value)}
                helperText="Copy current ip from duckdns.org (optional)"
                className="font-mono"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Checkbox
                checked={domainAccess.autoUpnp ?? true}
                onChange={e => setDomainField('autoUpnp', e.target.checked)}
                label="Auto-open port on router (UPnP)"
                description="Automatically forwards the Minecraft port if your router supports UPnP"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={testingDuckDns || !domainAccess.duckdnsDomain?.trim()}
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
            <p className="text-[11px] text-text-muted">
              Note: If your ISP uses CGNAT or your router disables UPnP, switch to{' '}
              <button
                type="button"
                onClick={() => setDomainField('mode', 'playit')}
                className="underline text-text-primary hover:opacity-80"
              >
                Playit.gg Tunnel
              </button>{' '}
              — it works even when ports cannot be opened.
            </p>
          </div>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Input
          label="Port"
          type="number"
          value={formData.network?.port || 25565}
          onChange={(e) => updateField('network.port', parseInt(e.target.value))}
          min={1}
          max={65535}
        />
        <Input
          label="Query Port"
          type="number"
          value={formData.network?.queryPort || 25565}
          onChange={(e) => updateField('network.queryPort', parseInt(e.target.value))}
          min={1}
          max={65535}
        />
        <Select
          label="Max Players"
          value={String(formData.network?.maxPlayers || 20)}
          onChange={(e) => updateField('network.maxPlayers', parseInt(e.target.value))}
          options={[10, 20, 30, 50, 100, 200].map(v => ({ value: String(v), label: String(v) }))}
        />
      </div>

      <Input
        label="MOTD (Message of the Day)"
        value={formData.network?.motd || 'A Minecraft Server'}
        onChange={(e) => updateField('network.motd', e.target.value)}
        placeholder="Welcome to my server!"
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Input
          label="View Distance"
          type="number"
          value={formData.network?.viewDistance || 10}
          onChange={(e) => updateField('network.viewDistance', parseInt(e.target.value))}
          min={3}
          max={32}
        />
        <Input
          label="Simulation Distance"
          type="number"
          value={formData.network?.simulationDistance || 10}
          onChange={(e) => updateField('network.simulationDistance', parseInt(e.target.value))}
          min={3}
          max={32}
        />
        <Select
          label="Difficulty"
          value={formData.properties?.difficulty || 'normal'}
          onChange={(e) => updateField('properties.difficulty', e.target.value)}
          options={['peaceful', 'easy', 'normal', 'hard'].map(v => ({ value: v, label: v.charAt(0).toUpperCase() + v.slice(1) }))}
        />
      </div>

      <div className="flex flex-wrap gap-4">
        <Checkbox
          checked={formData.network?.onlineMode ?? true}
          onChange={(e) => updateField('network.onlineMode', e.target.checked)}
          label="Online Mode (Auth)"
          description="Require Mojang authentication"
        />
        <Checkbox
          checked={formData.network?.enableQuery ?? false}
          onChange={(e) => updateField('network.enableQuery', e.target.checked)}
          label="Enable Query"
          description="Allow server query (port+1)"
        />
        <Checkbox
          checked={formData.network?.enableRcon ?? false}
          onChange={(e) => updateField('network.enableRcon', e.target.checked)}
          label="Enable RCON"
          description="Remote console access"
        />
        <Checkbox
          checked={formData.network?.forceGamemode ?? false}
          onChange={(e) => updateField('network.forceGamemode', e.target.checked)}
          label="Force Gamemode"
        />
        <Checkbox
          checked={formData.network?.allowFlight ?? false}
          onChange={(e) => updateField('network.allowFlight', e.target.checked)}
          label="Allow Flight"
        />
      </div>
    </div>
  );
}

function GitTab({ formData, updateField }: { formData: Partial<ServerConfig>; updateField: (path: string, value: unknown) => void }) {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <Switch
          checked={formData.git?.enabled ?? false}
          onChange={(e) => updateField('git.enabled', e.target.checked)}
          label="Enable Git Synchronization"
          description="Sync server files with a Git repository"
        />
      </div>

      {formData.git?.enabled && (
        <div className="space-y-5 border-t border-border-primary pt-5">
          <Input
            label="Repository URL (HTTPS)"
            value={formData.git?.repoUrl || ''}
            onChange={(e) => updateField('git.repoUrl', e.target.value)}
            placeholder="https://github.com/user/repo.git"
            helperText="Must be a valid Git HTTPS URL"
            leftIcon={<ExternalLink className="w-4 h-4" />}
          />

          <div className="grid gap-4 md:grid-cols-2">
            <Input
              label="Branch (auto-isolated per server if empty)"
              value={formData.git?.branch || ''}
              onChange={(e) => updateField('git.branch', e.target.value)}
              placeholder="server/<auto-id> (recommended)"
              helperText="Leave blank to auto-isolate this server on its own branch"
            />
            <Input
              label="Username / Token"
              value={formData.git?.credentials?.username || ''}
              onChange={(e) => updateField('git.credentials.username', e.target.value)}
              placeholder="GitHub username"
              type="text"
            />
          </div>

          <Input
            label="Personal Access Token"
            value={formData.git?.credentials?.token || ''}
            onChange={(e) => updateField('git.credentials.token', e.target.value)}
            placeholder="ghp_... or gitlab token"
            type="password"
            helperText="Create a PAT with 'repo' scope on GitHub"
          />

          <div className="flex flex-wrap gap-4">
            <Checkbox
              checked={formData.git?.autoSync ?? true}
              onChange={(e) => updateField('git.autoSync', e.target.checked)}
              label="Auto-sync on file changes"
            />
            <Checkbox
              checked={formData.git?.syncOnStart ?? true}
              onChange={(e) => updateField('git.syncOnStart', e.target.checked)}
              label="Sync on server start"
            />
            <Checkbox
              checked={formData.git?.syncOnStop ?? true}
              onChange={(e) => updateField('git.syncOnStop', e.target.checked)}
              label="Sync on server stop"
            />
            <Checkbox
              checked={formData.git?.syncOnChange ?? true}
              onChange={(e) => updateField('git.syncOnChange', e.target.checked)}
              label="Sync on file changes"
            />
          </div>

          <Input
            label="Sync Interval (seconds)"
            type="number"
            value={formData.git?.syncInterval || 300}
            onChange={(e) => updateField('git.syncInterval', parseInt(e.target.value))}
            min={60}
            max={3600}
            helperText="How often to check for changes"
          />

          <Textarea
            label="Ignored Paths (one per line)"
            value={formData.git?.ignoredPaths?.join('\n') || DEFAULT_GIT_CONFIG.ignoredPaths.join('\n')}
            onChange={(e) => updateField('git.ignoredPaths', e.target.value.split('\n').filter(Boolean))}
            rows={4}
            helperText="Files/patterns to exclude from sync"
          />
        </div>
      )}
    </div>
  );
}

function BackupsTab({ formData, updateField }: { formData: Partial<ServerConfig>; updateField: (path: string, value: unknown) => void }) {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <Switch
          checked={formData.backups?.enabled ?? true}
          onChange={(e) => updateField('backups.enabled', e.target.checked)}
          label="Enable Automatic Backups"
          description="Create scheduled backups of your server"
        />
      </div>

      {formData.backups?.enabled && (
        <div className="space-y-5 border-t border-border-primary pt-5">
          <Input
            label="Backup Directory"
            value={formData.backups?.directory || './backups'}
            onChange={(e) => updateField('backups.directory', e.target.value)}
            placeholder="./backups"
            leftIcon={<FolderOpen className="w-4 h-4" />}
          />

          <div className="grid gap-4 md:grid-cols-3">
            <Input
              label="Max Backups"
              type="number"
              value={formData.backups?.maxBackups || 10}
              onChange={(e) => updateField('backups.maxBackups', parseInt(e.target.value))}
              min={1}
              max={100}
            />
            <Input
              label="Max Age (days)"
              type="number"
              value={formData.backups?.maxAgeDays || 30}
              onChange={(e) => updateField('backups.maxAgeDays', parseInt(e.target.value))}
              min={1}
              max={365}
            />
            <Select
              label="Compression"
              value={String(formData.backups?.compression ?? true)}
              onChange={(e) => updateField('backups.compression', e.target.value === 'true')}
              options={[{ value: 'true', label: 'Enabled' }, { value: 'false', label: 'Disabled' }]}
            />
          </div>

          <div className="flex flex-wrap gap-4">
            <Checkbox
              checked={formData.backups?.includeWorlds ?? true}
              onChange={(e) => updateField('backups.includeWorlds', e.target.checked)}
              label="Include Worlds"
            />
            <Checkbox
              checked={formData.backups?.includeConfigs ?? true}
              onChange={(e) => updateField('backups.includeConfigs', e.target.checked)}
              label="Include Configs"
            />
            <Checkbox
              checked={formData.backups?.includePlugins ?? true}
              onChange={(e) => updateField('backups.includePlugins', e.target.checked)}
              label="Include Plugins"
            />
            <Checkbox
              checked={formData.backups?.includeMods ?? true}
              onChange={(e) => updateField('backups.includeMods', e.target.checked)}
              label="Include Mods"
            />
          </div>

          <Input
            label="Backup Schedule (cron)"
            value={formData.backups?.schedule || '0 3 * * *'}
            onChange={(e) => updateField('backups.schedule', e.target.value)}
            placeholder="0 3 * * * (daily at 3 AM)"
            helperText="Cron expression for automatic backups"
          />

          <div className="border-t border-border-primary pt-5">
            <h4 className="font-medium text-text-primary mb-3">S3 / R2 Storage (Optional)</h4>
            <div className="flex items-center gap-4">
              <Switch
                checked={formData.backups?.s3?.enabled ?? false}
                onChange={(e) => updateField('backups.s3.enabled', e.target.checked)}
                label="Enable S3 Upload"
              />
            </div>

            {formData.backups?.s3?.enabled && (
              <div className="space-y-4 mt-4 grid gap-4 md:grid-cols-2">
                <Input
                  label="Endpoint"
                  value={formData.backups.s3?.endpoint || ''}
                  onChange={(e) => updateField('backups.s3.endpoint', e.target.value)}
                  placeholder="https://s3.amazonaws.com or https://<account>.r2.cloudflarestorage.com"
                />
                <Input
                  label="Region"
                  value={formData.backups.s3?.region || 'us-east-1'}
                  onChange={(e) => updateField('backups.s3.region', e.target.value)}
                />
                <Input
                  label="Bucket"
                  value={formData.backups.s3?.bucket || ''}
                  onChange={(e) => updateField('backups.s3.bucket', e.target.value)}
                />
                <Input
                  label="Path Prefix"
                  value={formData.backups.s3?.pathPrefix || 'backups/'}
                  onChange={(e) => updateField('backups.s3.pathPrefix', e.target.value)}
                />
                <Input
                  label="Access Key"
                  value={formData.backups.s3?.accessKey || ''}
                  onChange={(e) => updateField('backups.s3.accessKey', e.target.value)}
                  type="password"
                />
                <Input
                  label="Secret Key"
                  value={formData.backups.s3?.secretKey || ''}
                  onChange={(e) => updateField('backups.s3.secretKey', e.target.value)}
                  type="password"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}