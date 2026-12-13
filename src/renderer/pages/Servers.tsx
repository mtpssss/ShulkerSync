import { useState, useMemo, useEffect, useCallback, type ChangeEvent } from 'react';
import { useNavigate, useParams, Outlet } from 'react-router-dom';
import {
  Server,
  Plus,
  Search,
  Filter,
  ChevronDown,
  ChevronUp,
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
  Copy,
  Check,
  X,
  Loader2,
  PackagePlus,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { cn } from '../lib/utils';
import { Card, StatCard } from '../components/ui/Card';
import { Button, IconButton, SplitButton, ToggleButton } from '../components/ui/Button';
import { Input, Select, Combobox, Checkbox, Switch, Textarea } from '../components/ui/Input';
import { Badge, StatusBadge } from '../components/ui/Badge';
import { Modal, ConfirmDialog, Drawer } from '../components/ui/Portal';
import { DropdownMenu } from '../components/ui/DropdownMenu';
import { useServersStore, useUIStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { formatUptime, formatBytes, getServerTypeColor, getServerTypeBadge } from '../lib/utils';
import {
  createServer as createServerCommand,
  deleteServer as deleteServerCommand,
  restartServer as restartServerCommand,
  startServer as startServerCommand,
  stopServer as stopServerCommand,
  suggestServerDirectory,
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
  SERVER_TYPE_JAVA_REQUIREMENTS,
} from '../lib/types';
import type { ServerConfig, ServerStatus, ServerType, MemoryConfig, GitConfig, BackupConfig, JavaConfig, ServerNetwork } from '../lib/types';
import { generateId } from '../lib/utils';
import { CoreVersionSelector, MODDED_LOADERS } from '../components/minecraft/CoreVersionSelector';
import { ModrinthModPicker } from '../components/minecraft/ModrinthModPicker';
import type { ModrinthModSelection } from '../lib/minecraftApi';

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
  const [sidebarOpen, setSidebarOpen] = useState<string | null>(null);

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
    setCreateOpen(false);
    selectServer(newServer.id);
    addToast({ type: 'success', title: 'Server created', message: `${newServer.name} is ready to configure` });
    navigate(`/servers/${newServer.id}`);
  };

  const handleUpdateServer = (config: Partial<ServerConfig>) => {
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
    return updateServerCommand(updatedServer).then(() => {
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
    updateStatus(id, { state: 'starting' });
    try {
      await startServerCommand(id);
      updateStatus(id, { state: 'running', startTime: new Date() });
    } catch (cause) {
      updateStatus(id, { state: 'error' });
      addToast({ type: 'error', title: 'Server failed to start', message: String(cause) });
    }
  };

  const handleStop = async (id: string) => {
    updateStatus(id, { state: 'stopping' });
    try {
      await stopServerCommand(id);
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

  return (
    <div className="h-full flex flex-col">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-6 p-4 bg-bg-secondary/50 rounded-xl border border-border-primary">
        <div className="flex-1 flex items-center gap-3 min-w-0">
          <div className="relative flex-1 max-w-xs sm:max-w-md">
            <Input
              placeholder="Search servers..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="w-4 h-4" />}
              className="max-w-full"
            />
          </div>
          <Select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            options={[
              { value: 'all', label: 'All Types' },
              ...types.map(t => ({ value: t, label: SERVER_TYPE_LABELS[t] })),
            ]}
            className="w-40"
          />
          <Select
            value={filterState}
            onChange={(e) => setFilterState(e.target.value)}
            options={[
              { value: 'all', label: 'All States' },
              ...states.map(s => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) })),
            ]}
            className="w-36"
          />
        </div>
        <div className="flex items-center gap-2">
          <ToggleButton
            pressed={viewMode === 'grid'}
            onChange={(v) => setViewMode(v ? 'grid' : 'list')}
            variant="secondary"
            size="sm"
            aria-label="Grid view"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
            </svg>
          </ToggleButton>
          <ToggleButton
            pressed={viewMode === 'list'}
            onChange={(v) => setViewMode(v ? 'list' : 'grid')}
            variant="secondary"
            size="sm"
            aria-label="List view"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </ToggleButton>
          <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
            New Server
          </Button>
        </div>
      </div>

      {/* Server Grid/List */}
      <div className="flex-1 overflow-auto">
        {serverList.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full py-12 text-center">
            <Server className="w-16 h-16 text-text-muted/50 mb-4" />
            <h3 className="text-xl font-medium text-text-primary mb-2">
              {searchQuery || filterType !== 'all' || filterState !== 'all'
                ? 'No servers match your filters'
                : 'No servers yet'}
            </h3>
            <p className="text-text-muted mb-6 max-w-sm">
              {searchQuery || filterType !== 'all' || filterState !== 'all'
                ? 'Try adjusting your search or filters'
                : 'Create your first Minecraft server to get started'}
            </p>
            <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
              {searchQuery || filterType !== 'all' || filterState !== 'all' ? 'Clear Filters' : 'Create Server'}
            </Button>
          </div>
        ) : (
          viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {serverList.map(server => (
                <ServerCard
                  key={server.id}
                  server={server}
                  status={statuses[server.id]}
                  selected={selectedServerId === server.id}
                  onSelect={() => selectServer(server.id)}
                  onStart={() => handleStart(server.id)}
                  onStop={() => handleStop(server.id)}
                  onRestart={() => handleRestart(server.id)}
                  onSettings={() => setEditingServer(server)}
                  onDelete={() => handleDeleteServer(server.id)}
                  onConsole={() => navigate(`/servers/${server.id}/console`)}
                  onLogs={() => navigate(`/servers/${server.id}/logs`)}
                  onSync={() => navigate(`/servers/${server.id}/sync`)}
                />
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {serverList.map(server => (
                <ServerRow
                  key={server.id}
                  server={server}
                  status={statuses[server.id]}
                  selected={selectedServerId === server.id}
                  onSelect={() => selectServer(server.id)}
                  onStart={() => handleStart(server.id)}
                  onStop={() => handleStop(server.id)}
                  onRestart={() => handleRestart(server.id)}
                  onSettings={() => setEditingServer(server)}
                  onDelete={() => handleDeleteServer(server.id)}
                  onConsole={() => navigate(`/servers/${server.id}/console`)}
                  onLogs={() => navigate(`/servers/${server.id}/logs`)}
                  onSync={() => navigate(`/servers/${server.id}/sync`)}
                />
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
  onConsole: () => void;
  onLogs: () => void;
  onSync: () => void;
}

function ServerCard({
  server,
  status,
  selected,
  onSelect,
  onStart,
  onStop,
  onRestart,
  onSettings,
  onDelete,
  onConsole,
  onLogs,
  onSync,
}: ServerCardProps) {
  const state = status?.state || 'stopped';
  const syncStatus = status?.sync_status || 'idle';
  const isRunning = state === 'running';
  const canStart = state === 'stopped' || state === 'error';
  const canStop = isRunning;
  const canRestart = isRunning;

  return (
    <Card
      variant={selected ? 'elevated' : 'default'}
      padding="md"
      className={cn(
        'flex flex-col h-full cursor-pointer transition-all',
        selected && 'border-accent-primary/30 shadow-glow',
        'hover:border-border-secondary'
      )}
      onClick={onSelect}
    >
      <div className="flex items-start gap-3">
        <div className="flex-shrink-0 w-12 h-12 rounded-xl bg-accent-primary/10 flex items-center justify-center">
          <Server className="w-6 h-6 text-accent-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-text-primary truncate">{server.name}</h3>
            <Badge variant="neutral" className={getServerTypeBadge(server.type)}>{server.type}</Badge>
            <Badge variant="neutral" className="font-mono text-xs">{server.version}</Badge>
          </div>
          <p className="text-sm text-text-muted mt-1 truncate">{server.serverDir}</p>
        </div>
      </div>

      <StatusBadge state={state} syncStatus={syncStatus} className="mt-3" />

      <div className="mt-auto pt-3 border-t border-border-primary space-y-2">
        <div className="flex gap-2">
          <Button
            variant={canStart ? 'success' : 'secondary'}
            size="sm"
            fullWidth
            leftIcon={<Play className="w-3.5 h-3.5" />}
            onClick={(e) => { e.stopPropagation(); onStart(); }}
            disabled={!canStart}
          >
            Start
          </Button>
          <Button
            variant={canStop ? 'danger' : 'secondary'}
            size="sm"
            fullWidth
            leftIcon={<Square className="w-3.5 h-3.5" />}
            onClick={(e) => { e.stopPropagation(); onStop(); }}
            disabled={!canStop}
          >
            Stop
          </Button>
        </div>
        <div className="flex gap-2">
          <Button
            variant={canRestart ? 'secondary' : 'secondary'}
            size="sm"
            fullWidth
            leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            onClick={(e) => { e.stopPropagation(); onRestart(); }}
            disabled={!canRestart}
          >
            Restart
          </Button>
          <Button
            variant="ghost"
            size="sm"
            fullWidth
            leftIcon={<Terminal className="w-3.5 h-3.5" />}
            onClick={(e) => { e.stopPropagation(); onConsole(); }}
          >
            Console
          </Button>
        </div>
        <div className="flex gap-2 pt-2 border-t border-border-primary">
          <DropdownMenu
            trigger={
              <Button variant="ghost" size="sm" fullWidth className="justify-start">
                <MoreVertical className="w-3.5 h-3.5" />
                <span className="flex-1 text-left">More</span>
              </Button>
            }
            items={[
              { label: 'Settings', onClick: onSettings, icon: <Settings className="w-4 h-4" /> },
              { label: 'Logs', onClick: onLogs, icon: <FileText className="w-4 h-4" /> },
              { label: 'Git Sync', onClick: onSync, icon: <GitBranch className="w-4 h-4" /> },
              { label: 'Backups', onClick: () => {}, icon: <Database className="w-4 h-4" /> },
              { type: 'separator' },
              { label: 'Duplicate', onClick: () => {}, icon: <Copy className="w-4 h-4" /> },
              { label: 'Delete', onClick: onDelete, icon: <Trash2 className="w-4 h-4" />, danger: true },
            ]}
          />
        </div>
      </div>
    </Card>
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
  onRestart,
  onSettings,
  onDelete,
  onConsole,
  onLogs,
  onSync,
}: ServerRowProps) {
  const state = status?.state || 'stopped';
  const syncStatus = status?.sync_status || 'idle';
  const isRunning = state === 'running';
  const canStart = state === 'stopped' || state === 'error';
  const canStop = isRunning;
  const canRestart = isRunning;

  return (
    <div
      className={cn(
        'flex items-center gap-4 p-3 rounded-xl transition-colors',
        'hover:bg-bg-tertiary/50',
        selected && 'bg-accent-primary/5 border border-accent-primary/20'
      )}
      onClick={onSelect}
    >
      <div className="w-10 h-10 rounded-lg bg-accent-primary/10 flex items-center justify-center flex-shrink-0">
        <Server className="w-5 h-5 text-accent-primary" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="font-semibold text-text-primary truncate">{server.name}</h3>
          <Badge variant="neutral" className={getServerTypeBadge(server.type)}>{server.type}</Badge>
          <Badge variant="neutral" className="font-mono text-xs">{server.version}</Badge>
        </div>
        <p className="text-sm text-text-muted truncate">{server.serverDir}</p>
      </div>
      <StatusBadge state={state} syncStatus={syncStatus} size="sm" showLabel />
      <div className="flex items-center gap-2 flex-shrink-0">
        <Button
          variant={canStart ? 'success' : 'ghost'}
          size="sm"
          leftIcon={<Play className="w-3.5 h-3.5" />}
          onClick={(e) => { e.stopPropagation(); onStart(); }}
          disabled={!canStart}
        >
          Start
        </Button>
        <Button
          variant={canStop ? 'danger' : 'ghost'}
          size="sm"
          leftIcon={<Square className="w-3.5 h-3.5" />}
          onClick={(e) => { e.stopPropagation(); onStop(); }}
          disabled={!canStop}
        >
          Stop
        </Button>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<Terminal className="w-3.5 h-3.5" />}
          onClick={(e) => { e.stopPropagation(); onConsole(); }}
        >
          Console
        </Button>
        <DropdownMenu
          trigger={
            <Button variant="ghost" size="icon" onClick={(e) => e.stopPropagation()}>
              <MoreVertical className="w-4 h-4" />
            </Button>
          }
          items={[
            { label: 'Settings', onClick: onSettings, icon: <Settings className="w-4 h-4" /> },
            { label: 'Logs', onClick: onLogs, icon: <FileText className="w-4 h-4" /> },
            { label: 'Git Sync', onClick: onSync, icon: <GitBranch className="w-4 h-4" /> },
            { label: 'Backups', onClick: () => {}, icon: <Database className="w-4 h-4" /> },
            { type: 'separator' },
            { label: 'Delete', onClick: onDelete, icon: <Trash2 className="w-4 h-4" />, danger: true },
          ]}
        />
      </div>
    </div>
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
      setServerIcon(null);
      setServerIconPreview(initialData?.icon?.startsWith('data:image/') ? initialData.icon : null);
      setFormError(null);
      setServerDirTouched(false);
      setActiveTab('basic');
    }
  }, [open, initialData]);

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
    if (!open || initialData || serverDirTouched) return;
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
      }, initialData ? [] : selectedMods, serverIcon ?? undefined);
    } catch (cause) {
      const message = String(cause);
      setFormError(`Could not create the server: ${message}`);
      addToast({ type: 'error', title: 'Server creation failed', message });
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  const tabs = [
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
        {/* Tabs */}
        <div className="tabs-list mb-0 -mx-4 max-w-[calc(100%+2rem)] overflow-x-auto whitespace-nowrap border-b border-border-primary px-4 pb-4 scrollbar-thin sm:-mx-6 sm:max-w-[calc(100%+3rem)] sm:px-6">
          {tabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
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

        {/* Tab Content */}
        <div className="max-h-[min(60vh,calc(100dvh-18rem))] space-y-5 overflow-y-auto py-5">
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
            <ModrinthModPicker
              minecraftVersion={formData.version || ''}
              loader={formData.type || 'fabric'}
              selectedMods={selectedMods}
              onAdd={mod => setSelectedMods(previous => [...previous, mod])}
              onRemove={projectId => setSelectedMods(previous =>
                previous.filter(mod => mod.projectId !== projectId)
              )}
            />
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
              showServerIcon={!initialData}
            />
          )}
          {activeTab === 'git' && (
            <GitTab formData={formData} updateField={updateField} />
          )}
          {activeTab === 'backups' && (
            <BackupsTab formData={formData} updateField={updateField} />
          )}
        </div>

        {formError && (
          <p role="alert" className="mx-6 mb-4 text-sm text-semantic-error">
            {formError}
          </p>
        )}

        {/* Footer */}
        <Modal.Footer className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t border-border-primary bg-bg-secondary/95 px-4 pb-4 pt-4 backdrop-blur-xl sm:-mx-6 sm:-mb-6 sm:px-6">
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
  const memoryToGb = (value: string | undefined, fallback: number) => {
    const amount = Number.parseFloat(value ?? '');
    if (!Number.isFinite(amount)) return fallback;
    const gigabytes = value?.toUpperCase().endsWith('M') ? amount / 1024 : amount;
    return Math.min(64, Math.max(1, Math.round(gigabytes)));
  };
  const minMemoryGb = memoryToGb(formData.memory?.min, 1);
  const maxMemoryGb = Math.max(minMemoryGb, memoryToGb(formData.memory?.max, 4));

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

      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label="Server JAR"
          value={formData.serverJar as string}
          onChange={(e) => updateField('serverJar', e.target.value)}
          placeholder="server.jar"
          disabled={lockCore}
        />
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="min-memory" className="label mb-0">Min Memory</label>
            <span className="tabular-nums text-sm font-semibold text-accent-primary">{minMemoryGb} GB</span>
          </div>
          <input
            id="min-memory"
            className="memory-slider"
            type="range"
            min={1}
            max={64}
            step={1}
            value={minMemoryGb}
            style={{ background: `linear-gradient(to right, #22c55e ${((minMemoryGb - 1) / 63) * 100}%, #303640 ${((minMemoryGb - 1) / 63) * 100}%)` }}
            onChange={event => {
              const next = Number(event.target.value);
              updateField('memory.min', `${next}G`);
              if (next > maxMemoryGb) updateField('memory.max', `${next}G`);
            }}
          />
          <p className="helper-text">Minimum Java heap allocation</p>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="max-memory" className="label mb-0">Max Memory</label>
            <span className="tabular-nums text-sm font-semibold text-accent-primary">{maxMemoryGb} GB</span>
          </div>
          <input
            id="max-memory"
            className="memory-slider"
            type="range"
            min={minMemoryGb}
            max={64}
            step={1}
            value={maxMemoryGb}
            style={{ background: `linear-gradient(to right, #22c55e ${((maxMemoryGb - 1) / 63) * 100}%, #303640 ${((maxMemoryGb - 1) / 63) * 100}%)` }}
            onChange={event => updateField('memory.max', `${Number(event.target.value)}G`)}
          />
          <p className="helper-text">Maximum Java heap allocation</p>
        </div>
      </div>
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
              label="Branch"
              value={formData.git?.branch || 'main'}
              onChange={(e) => updateField('git.branch', e.target.value)}
              placeholder="main"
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