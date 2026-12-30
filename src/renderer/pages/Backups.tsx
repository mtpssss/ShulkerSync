import { useState, useMemo, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Database,
  Download,
  Upload,
  RotateCcw,
  Trash2,
  Clock,
  Calendar,
  Search,
  MoreVertical,
  AlertTriangle,
  CheckCircle,
  Loader2,
  Plus,
  Globe,
  Settings,
  Pause,
  Play,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Card, StatCard } from '../components/ui/Card';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { AsciiEmptyState } from '../components/ui/MinecraftArt';
import { Button, SplitButton } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { Modal, ConfirmDialog } from '../components/ui/Portal';
import { DropdownMenu, type DropdownMenuItem } from '../components/ui/DropdownMenu';
import {
  GlobalServerSwitcherBar,
  useResolvedServer,
} from '../components/minecraft/ActiveServerContext';
import { useBackupsStore, useServersStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import {
  createServerBackup,
  deleteServerBackup,
  listServerBackups,
  openLocalFolder,
  restoreServerBackup,
} from '../lib/minecraftApi';
import { isTauri } from '@tauri-apps/api/core';
import { formatDateTime, formatBytes, formatRelativeTime, formatDuration, generateId } from '../lib/utils';
import type { BackupInfo, BackupType, BackupStatus, ScheduledTask } from '../lib/types';

// ========================================
// Backups Page
// ========================================

export function BackupsPage() {
  const navigate = useNavigate();
  const { backups, tasks } = useBackupsStore();
  const { server, status, allServers, isRouteBound, selectServer } = useResolvedServer();

  const serverBackups = server ? backups[server.id] || [] : [];
  const serverTasks = server ? tasks[server.id] || [] : [];

  if (!server) {
    return (
      <div className="mx-auto max-w-3xl py-8">
        <AsciiEmptyState
          preset="creeper"
          tag="NO SERVERS YET"
          title="Create a server to manage backups"
          description="Create a server first to schedule or restore world snapshots."
          action={
            <Button variant="primary" leftIcon={<Database className="w-4 h-4" />} onClick={() => navigate('/servers')}>
              Go to Servers
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {!isRouteBound && (
        <GlobalServerSwitcherBar
          activeServer={server}
          status={status}
          allServers={allServers}
          onSelect={selectServer}
          sectionLabel="Backups"
        />
      )}
      <BackupsView server={server} backups={serverBackups} tasks={serverTasks} />
    </div>
  );
}

// ========================================
// Backups View
// ========================================

interface BackupsViewProps {
  server: { id: string; name: string; backups: any };
  backups: BackupInfo[];
  tasks: ScheduledTask[];
}

function BackupsView({ server, backups, tasks }: BackupsViewProps) {
  const { addToast } = useToast();
  const { addBackup, deleteBackup, setBackups, updateTask, deleteTask } = useBackupsStore();
  const serverDir = useServersStore(state => state.servers[server.id]?.serverDir || '');
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [createType, setCreateType] = useState<BackupType>('full');
  const [createName, setCreateName] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | BackupStatus>('all');
  const [filterType, setFilterType] = useState<'all' | BackupType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const refreshBackups = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const items = await listServerBackups(server.id);
      setBackups(
        server.id,
        items.map(item => ({
          ...item,
          startedAt: new Date(item.startedAt),
          completedAt: item.completedAt ? new Date(item.completedAt) : undefined,
        })),
      );
    } catch {
      // ignore if folder not created yet
    }
  }, [server.id, setBackups]);

  useEffect(() => {
    void refreshBackups();
  }, [refreshBackups]);

  const filteredBackups = useMemo(() => {
    return backups
      .filter(b => filterStatus === 'all' || b.status === filterStatus)
      .filter(b => filterType === 'all' || b.type === filterType)
      .filter(b => !searchQuery || b.name.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [backups, filterStatus, filterType, searchQuery]);

  const stats = useMemo(() => ({
    total: backups.length,
    completed: backups.filter(b => b.status === 'completed').length,
    pending: backups.filter(b => b.status === 'pending' || b.status === 'running').length,
    failed: backups.filter(b => b.status === 'failed').length,
    totalSize: backups.reduce((sum, b) => sum + b.size, 0),
  }), [backups]);

  const handleCreateBackup = async () => {
    setSubmitting(true);
    const newBackup: BackupInfo = {
      id: generateId('bkp_'),
      serverId: server.id,
      name: createName.trim() || `${createType} backup ${formatDateTime(new Date())}`,
      type: createType,
      status: 'running',
      path: '',
      size: 0,
      worlds: [],
      startedAt: new Date(),
      metadata: {},
    };
    try {
      if (isTauri()) {
        const completed = await createServerBackup(server.id, newBackup);
        addBackup({
          ...completed,
          startedAt: new Date(completed.startedAt),
          completedAt: completed.completedAt ? new Date(completed.completedAt) : new Date(),
        });
        addToast({
          type: 'success',
          title: 'Backup created',
          message: `${completed.name} (${formatBytes(completed.size)})`,
        });
      } else {
        addBackup({ ...newBackup, status: 'completed', completedAt: new Date() });
        addToast({ type: 'success', title: 'Backup created (preview)' });
      }
      setCreateName('');
      setModalOpen(false);
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to create backup', message: String(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBackup = (id: string) => {
    setDeleteConfirm(id);
  };

  const confirmDelete = async () => {
    if (!deleteConfirm) return;
    try {
      if (isTauri()) {
        await deleteServerBackup(server.id, deleteConfirm);
      }
      deleteBackup(server.id, deleteConfirm);
      addToast({ type: 'success', title: 'Backup deleted' });
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to delete backup', message: String(error) });
    } finally {
      setDeleteConfirm(null);
    }
  };

  const handleRestore = async (backup: BackupInfo) => {
    setRestoringId(backup.id);
    try {
      if (isTauri()) {
        await restoreServerBackup(server.id, backup.id);
      }
      addToast({ type: 'success', title: 'Backup restored', message: `Restored from ${backup.name}` });
    } catch (error) {
      addToast({ type: 'error', title: 'Restore failed', message: String(error) });
    } finally {
      setRestoringId(null);
    }
  };

  const handleDownload = (backup: BackupInfo) => {
    if (backup.path && isTauri()) {
      const folder = backup.path.replace(/[\\/][^\\/]+$/, '');
      void openLocalFolder(folder).catch(err =>
        addToast({ type: 'error', title: 'Could not open folder', message: String(err) }),
      );
      return;
    }
    if (serverDir && isTauri()) {
      void openLocalFolder(`${serverDir}\\.shulkersync-backups`).catch(() => {});
    }
  };

  const getStatusConfig = (status: BackupStatus) => {
    switch (status) {
      case 'completed': return { label: 'Completed', color: 'text-semantic-success', bg: 'bg-semantic-success/[0.12] border-semantic-success/25', icon: CheckCircle };
      case 'running': return { label: 'Running', color: 'text-semantic-info', bg: 'bg-semantic-info/[0.12] border-semantic-info/25', icon: Loader2 };
      case 'pending': return { label: 'Pending', color: 'text-semantic-warning', bg: 'bg-semantic-warning/[0.12] border-semantic-warning/25', icon: Clock };
      case 'failed': return { label: 'Failed', color: 'text-semantic-error', bg: 'bg-semantic-error/[0.12] border-semantic-error/25', icon: AlertTriangle };
    }
  };

  const getTypeLabel = (type: BackupType) => {
    switch (type) {
      case 'full': return 'Full';
      case 'incremental': return 'Incremental';
      case 'world_only': return 'World Only';
      case 'config_only': return 'Config Only';
    }
  };

  return (
    <div className="h-full space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl border border-border-secondary bg-bg-tertiary/75 flex items-center justify-center">
            <Database className="w-6 h-6 text-text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-text-primary">Backups</h1>
            <p className="font-mono text-xs text-text-muted">{server.name}</p>
          </div>
        </div>
        <SplitButton
          variant="primary"
          leftIcon={<Plus className="w-4 h-4" />}
          menuItems={[
            { label: 'Full Backup', onClick: () => { setCreateType('full'); setModalOpen(true); }, icon: <Database className="w-4 h-4" /> },
            { label: 'Incremental', onClick: () => { setCreateType('incremental'); setModalOpen(true); }, icon: <Upload className="w-4 h-4" /> },
            { label: 'World Only', onClick: () => { setCreateType('world_only'); setModalOpen(true); }, icon: <Globe className="w-4 h-4" /> },
            { label: 'Config Only', onClick: () => { setCreateType('config_only'); setModalOpen(true); }, icon: <Settings className="w-4 h-4" /> },
          ]}
        >
          New Backup
        </SplitButton>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard title="Total Backups" value={stats.total} icon={<Database className="w-5 h-5" />} />
        <StatCard title="Completed" value={stats.completed} icon={<CheckCircle className="w-5 h-5 text-semantic-success" />} trend={{ value: stats.total > 0 ? (stats.completed / stats.total * 100) : 0, label: 'success rate' }} />
        <StatCard title="Pending" value={stats.pending} icon={<Clock className="w-5 h-5 text-semantic-warning" />} />
        <StatCard title="Total Size" value={formatBytes(stats.totalSize)} icon={<Download className="w-5 h-5" />} />
      </div>

      {/* Scheduled Tasks */}
      {tasks.length > 0 && (
        <Card>
          <div className="p-5 border-b border-border-primary flex items-center justify-between">
            <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
              <Calendar className="w-5 h-5 text-orange-400" />
              Scheduled Tasks
            </h2>
          </div>
          <div className="p-5 space-y-3">
            {tasks.map(task => (
              <div key={task.id} className="flex items-center justify-between p-3 bg-bg-tertiary/50 rounded-xl border border-border-primary">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-orange-500/10 flex items-center justify-center">
                    <Calendar className="w-5 h-5 text-orange-400" />
                  </div>
                  <div>
                    <p className="font-medium text-text-primary">{task.type.charAt(0).toUpperCase() + task.type.slice(1)}</p>
                    <p className="text-sm text-text-muted font-mono">{task.cron}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={task.enabled ? 'success' : 'neutral'}>{task.enabled ? 'Enabled' : 'Disabled'}</Badge>
                  <Button variant="ghost" size="icon" onClick={() => updateTask(server.id, task.id, { enabled: !task.enabled })}>
                    {task.enabled ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => deleteTask(server.id, task.id)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Backup List */}
      <Card padding="none">
        <div className="p-5 border-b border-border-primary flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary flex items-center gap-2.5">
            <Database className="w-4 h-4 text-text-primary" />
            Backup History
          </h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <Select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as BackupStatus | 'all')}
              options={[
                { value: 'all', label: 'All Status' },
                { value: 'completed', label: 'Completed' },
                { value: 'running', label: 'Running' },
                { value: 'pending', label: 'Pending' },
                { value: 'failed', label: 'Failed' },
              ]}
              fullWidth={false}
              className="w-36"
            />
            <Select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value as BackupType | 'all')}
              options={[
                { value: 'all', label: 'All Types' },
                { value: 'full', label: 'Full' },
                { value: 'incremental', label: 'Incremental' },
                { value: 'world_only', label: 'World Only' },
                { value: 'config_only', label: 'Config Only' },
              ]}
              fullWidth={false}
              className="w-36"
            />
            <Input
              placeholder="Search backups…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="w-4 h-4" />}
              fullWidth={false}
              className="w-56"
            />
          </div>
        </div>

        {filteredBackups.length === 0 ? (
          <div className="p-8 text-center">
            <Database className="w-12 h-12 text-text-muted/50 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-text-primary mb-1">No backups found</h3>
            <p className="text-sm text-text-muted mb-5">Create your first backup snapshot to protect your world.</p>
            <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={() => setModalOpen(true)}>
              Create Backup
            </Button>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            {filteredBackups.map(backup => {
              const statusConfig = getStatusConfig(backup.status);
              const StatusIcon = statusConfig.icon;
              return (
                <InteractiveGlassCard key={backup.id} padding="md" tiltDegree={1.8} hoverLift={-2} hoverScale={1.004}>
                  <div className="flex items-center gap-4">
                    <div className={cn('w-11 h-11 rounded-xl border flex items-center justify-center flex-shrink-0', statusConfig.bg)}>
                      <StatusIcon className={cn('w-5 h-5', statusConfig.color)} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-medium text-text-primary truncate">{backup.name}</h3>
                        <Badge variant="neutral" size="sm" className="font-mono text-xs">{getTypeLabel(backup.type)}</Badge>
                        <Badge variant="neutral" size="sm" className={cn(statusConfig.color)}>{statusConfig.label}</Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-4 mt-1 text-xs font-mono text-text-muted tabular-nums">
                        <span>{formatBytes(backup.size)}</span>
                        <span>{formatRelativeTime(backup.startedAt)}</span>
                        {backup.completedAt && (
                          <span>Duration: {formatDuration(new Date(backup.completedAt).getTime() - new Date(backup.startedAt).getTime())}</span>
                        )}
                      </div>
                      {backup.error && (
                        <p className="text-xs text-semantic-error mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {backup.error}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {backup.status === 'completed' && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={restoringId === backup.id}
                            onClick={() => void handleRestore(backup)}
                            aria-label="Restore"
                          >
                            {restoringId === backup.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <RotateCcw className="w-4 h-4" />
                            )}
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => handleDownload(backup)} aria-label="Download">
                            <Download className="w-4 h-4" />
                          </Button>
                        </>
                      )}
                      <DropdownMenu
                        align="end"
                        trigger={
                          <Button variant="ghost" size="icon">
                            <MoreVertical className="w-4 h-4" />
                          </Button>
                        }
                        items={([
                          backup.status === 'completed' ? { label: 'Restore', onClick: () => handleRestore(backup), icon: <RotateCcw className="w-4 h-4" /> } : null,
                          backup.status === 'completed' ? { label: 'Download', onClick: () => handleDownload(backup), icon: <Download className="w-4 h-4" /> } : null,
                          { type: 'separator' as const },
                          { label: 'Delete', onClick: () => handleDeleteBackup(backup.id), icon: <Trash2 className="w-4 h-4" />, danger: true },
                        ] as Array<DropdownMenuItem | null>).filter((item): item is DropdownMenuItem => item !== null)}
                      />
                    </div>
                  </div>
                </InteractiveGlassCard>
              );
            })}
          </div>
        )}
      </Card>

      {/* Create Backup Modal */}
      {modalOpen && (
        <Modal
          isOpen={modalOpen}
          onClose={() => { if (!submitting) { setModalOpen(false); setCreateName(''); } }}
          title="Create Backup"
          size="md"
        >
          <div className="space-y-5">
            <Select
              label="Backup Type"
              value={createType}
              onChange={(e) => setCreateType(e.target.value as BackupType)}
              options={[
                { value: 'full', label: 'Full Backup (All files)' },
                { value: 'incremental', label: 'Incremental (Changes only)' },
                { value: 'world_only', label: 'World Only' },
                { value: 'config_only', label: 'Config Only' },
              ]}
            />
            <Input
              label="Backup Name (optional)"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="Auto-generated if empty"
            />
          </div>
          <Modal.Footer>
            <Button variant="secondary" disabled={submitting} onClick={() => { setModalOpen(false); setCreateName(''); }}>Cancel</Button>
            <Button variant="primary" onClick={() => void handleCreateBackup()} loading={submitting}>Create Backup</Button>
          </Modal.Footer>
        </Modal>
      )}

      {/* Delete Confirm */}
      <ConfirmDialog
        isOpen={!!deleteConfirm}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={() => void confirmDelete()}
        title="Delete Backup"
        message="Are you sure you want to delete this backup? This action cannot be undone."
        variant="danger"
      />
    </div>
  );
}