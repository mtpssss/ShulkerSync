import { useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Database,
  Download,
  Upload,
  RotateCcw,
  Trash2,
  Clock,
  Calendar,
  Search,
  Filter,
  MoreVertical,
  Eye,
  AlertTriangle,
  CheckCircle,
  Loader2,
  Plus,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Card, StatCard } from '../components/ui/Card';
import { Button, IconButton, SplitButton, ToggleButton } from '../components/ui/Button';
import { Input, Select } from '../components/ui/Input';
import { Badge, StatusBadge } from '../components/ui/Badge';
import { Modal, ConfirmDialog } from '../components/ui/Portal';
import { DropdownMenu } from '../components/ui/DropdownMenu';
import { useServersStore, useBackupsStore, useUIStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { formatDateTime, formatBytes, formatRelativeTime, generateId } from '../lib/utils';
import type { BackupInfo, BackupType, BackupStatus, ScheduledTask } from '../lib/types';

// ========================================
// Backups Page
// ========================================

export function BackupsPage() {
  const { serverId } = useParams<{ serverId: string }>();
  const navigate = useNavigate();
  const { servers } = useServersStore();
  const { backups, tasks, addBackup, updateBackup, deleteBackup, addTask, updateTask, deleteTask } = useBackupsStore();

  const server = serverId ? servers[serverId] : null;
  const serverBackups = serverId ? backups[serverId] || [] : [];
  const serverTasks = serverId ? tasks[serverId] || [] : [];

  if (!server) {
    return (
      <div className="flex items-center justify-center h-full">
        <Card variant="glass" padding="xl" className="text-center max-w-md">
          <Database className="w-16 h-16 text-text-muted/50 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-text-primary mb-2">No Server Selected</h2>
          <p className="text-text-muted mb-6">Select a server to manage backups.</p>
          <Button variant="primary" leftIcon={<Database className="w-4 h-4" />} asChild>
            <navigate to="/servers">Browse Servers</navigate>
          </Button>
        </Card>
      </div>
    );
  }

  return <BackupsView server={server} backups={serverBackups} tasks={serverTasks} />;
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
  const [creating, setCreating] = useState(false);
  const [createType, setCreateType] = useState<BackupType>('full');
  const [createName, setCreateName] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | BackupStatus>('all');
  const [filterType, setFilterType] = useState<'all' | BackupType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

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
    setCreating(true);
    try {
      const newBackup: BackupInfo = {
        id: generateId('bkp_'),
        serverId: server.id,
        name: createName || `${createType} backup ${formatDateTime(new Date())}`,
        type: createType,
        status: 'pending',
        path: '',
        size: 0,
        worlds: [],
        startedAt: new Date(),
        metadata: {},
      };
      
      // Dispatch Tauri event
      window.dispatchEvent(new CustomEvent('create-backup', {
        detail: { serverId: server.id, backup: newBackup }
      }));

      addBackup(newBackup);
      addToast({ type: 'success', title: 'Backup started', message: `${newBackup.name} is being created` });
      setCreateName('');
      setCreating(false);
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to create backup', message: String(error) });
      setCreating(false);
    }
  };

  const handleDeleteBackup = (id: string) => {
    setDeleteConfirm(id);
  };

  const confirmDelete = () => {
    if (deleteConfirm) {
      deleteBackup(server.id, deleteConfirm);
      addToast({ type: 'success', title: 'Backup deleted' });
      setDeleteConfirm(null);
    }
  };

  const handleRestore = (backup: BackupInfo) => {
    window.dispatchEvent(new CustomEvent('restore-backup', {
      detail: { serverId: server.id, backupId: backup.id }
    }));
    addToast({ type: 'success', title: 'Restore started', message: `Restoring from ${backup.name}` });
  };

  const handleDownload = (backup: BackupInfo) => {
    // Would download from S3 or local
    addToast({ type: 'info', title: 'Download started', message: `${backup.name}` });
  };

  const getStatusConfig = (status: BackupStatus) => {
    switch (status) {
      case 'completed': return { label: 'Completed', color: 'text-green-400', bg: 'bg-green-500/10 border-green-500/20', icon: CheckCircle };
      case 'running': return { label: 'Running', color: 'text-blue-400', bg: 'bg-blue-500/10 border-blue-500/20', icon: Loader2 };
      case 'pending': return { label: 'Pending', color: 'text-yellow-400', bg: 'bg-yellow-500/10 border-yellow-500/20', icon: Clock };
      case 'failed': return { label: 'Failed', color: 'text-red-400', bg: 'bg-red-500/10 border-red-500/20', icon: AlertTriangle };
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
          <div className="w-12 h-12 rounded-xl bg-orange-500/10 flex items-center justify-center">
            <Database className="w-6 h-6 text-orange-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-text-primary">Backups</h1>
            <p className="text-text-muted">{server.name}</p>
          </div>
        </div>
        <SplitButton
          variant="primary"
          leftIcon={<Plus className="w-4 h-4" />}
          menuItems={[
            { label: 'Full Backup', onClick: () => { setCreateType('full'); setCreating(true); }, icon: <Database className="w-4 h-4" /> },
            { label: 'Incremental', onClick: () => { setCreateType('incremental'); setCreating(true); }, icon: <Upload className="w-4 h-4" /> },
            { label: 'World Only', onClick: () => { setCreateType('world_only'); setCreating(true); }, icon: <Globe className="w-4 h-4" /> },
            { label: 'Config Only', onClick: () => { setCreateType('config_only'); setCreating(true); }, icon: <Settings className="w-4 h-4" /> },
          ]}
        >
          New Backup
        </SplitButton>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard title="Total Backups" value={stats.total} icon={<Database className="w-5 h-5 text-blue-400" />} />
        <StatCard title="Completed" value={stats.completed} icon={<CheckCircle className="w-5 h-5 text-green-400" />} trend={{ value: stats.total > 0 ? (stats.completed / stats.total * 100) : 0, label: 'success rate' }} />
        <StatCard title="Pending" value={stats.pending} icon={<Clock className="w-5 h-5 text-yellow-400" />} />
        <StatCard title="Total Size" value={formatBytes(stats.totalSize)} icon={<Download className="w-5 h-5 text-purple-400" />} />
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
      <Card>
        <div className="p-5 border-b border-border-primary flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
            <Database className="w-5 h-5 text-orange-400" />
            Backup History
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as any)}
              options={[
                { value: 'all', label: 'All Status' },
                { value: 'completed', label: 'Completed' },
                { value: 'running', label: 'Running' },
                { value: 'pending', label: 'Pending' },
                { value: 'failed', label: 'Failed' },
              ]}
              className="w-36"
            />
            <Select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value as any)}
              options={[
                { value: 'all', label: 'All Types' },
                { value: 'full', label: 'Full' },
                { value: 'incremental', label: 'Incremental' },
                { value: 'world_only', label: 'World Only' },
                { value: 'config_only', label: 'Config Only' },
              ]}
              className="w-36"
            />
            <Input
              placeholder="Search..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="w-4 h-4" />}
              className="w-56"
            />
          </div>
        </div>

        {filteredBackups.length === 0 ? (
          <div className="p-12 text-center">
            <Database className="w-16 h-16 text-text-muted/50 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-text-primary mb-2">No backups found</h3>
            <p className="text-text-muted mb-4">Create your first backup to get started</p>
            <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={() => setCreating(true)}>
              Create Backup
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border-primary">
            {filteredBackups.map(backup => {
              const statusConfig = getStatusConfig(backup.status);
              const StatusIcon = statusConfig.icon;
              return (
                <div key={backup.id} className="p-4 hover:bg-bg-tertiary/50 transition-colors flex items-center gap-4">
                  <div className={cn('w-12 h-12 rounded-lg flex items-center justify-center flex-shrink-0', statusConfig.bg.replace('border-', ''))}>
                    <StatusIcon className={cn('w-5 h-5', statusConfig.color)} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-medium text-text-primary truncate">{backup.name}</h3>
                      <Badge variant="neutral" className="font-mono text-xs">{getTypeLabel(backup.type)}</Badge>
                      <Badge className={cn('font-medium', statusConfig.color.replace('text-', 'bg-').replace('400', '500/10'), 'border-current/20')}>{statusConfig.label}</Badge>
                    </div>
                    <div className="flex items-center gap-4 mt-1 text-sm text-text-muted">
                      <span className="font-mono">{formatBytes(backup.size)}</span>
                      <span>{formatRelativeTime(backup.startedAt)}</span>
                      {backup.completedAt && (
                        <span>Duration: {formatDuration(new Date(backup.completedAt).getTime() - new Date(backup.startedAt).getTime())}</span>
                      )}
                    </div>
                    {backup.error && (
                      <p className="text-sm text-red-400 mt-1 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {backup.error}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {backup.status === 'completed' && (
                      <>
                        <Button variant="ghost" size="icon" onClick={() => handleRestore(backup)} aria-label="Restore">
                          <RotateCcw className="w-4 h-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => handleDownload(backup)} aria-label="Download">
                          <Download className="w-4 h-4" />
                        </Button>
                      </>
                    )}
                    <DropdownMenu
                      trigger={
                        <Button variant="ghost" size="icon">
                          <MoreVertical className="w-4 h-4" />
                        </Button>
                      }
                      items={[
                        backup.status === 'completed' && { label: 'Restore', onClick: () => handleRestore(backup), icon: <RotateCcw className="w-4 h-4" /> },
                        backup.status === 'completed' && { label: 'Download', onClick: () => handleDownload(backup), icon: <Download className="w-4 h-4" /> },
                        { type: 'separator' },
                        { label: 'Delete', onClick: () => handleDeleteBackup(backup.id), icon: <Trash2 className="w-4 h-4" />, danger: true },
                      ].filter(Boolean)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Create Backup Modal */}
      {creating && (
        <Modal
          isOpen={creating}
          onClose={() => { setCreating(false); setCreateName(''); }}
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
            <Button variant="secondary" onClick={() => { setCreating(false); setCreateName(''); }}>Cancel</Button>
            <Button variant="primary" onClick={handleCreateBackup} loading={creating}>Create Backup</Button>
          </Modal.Footer>
        </Modal>
      )}

      {/* Delete Confirm */}
      <ConfirmDialog
        isOpen={!!deleteConfirm}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={confirmDelete}
        title="Delete Backup"
        message="Are you sure you want to delete this backup? This action cannot be undone."
        variant="danger"
      />
    </div>
  );
}

// Missing imports
import { Globe, Settings, Pause, Play } from 'lucide-react';
import { formatDuration } from '../lib/utils';