import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  GitBranch,
  GitPullRequest,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  ExternalLink,
  Copy,
  AlertCircle,
  CheckCircle,
  XCircle,
  Loader2,
  History,
  Settings,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Terminal,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Card, StatCard } from '../components/ui/Card';
import { Button, IconButton, SplitButton } from '../components/ui/Button';
import { Input, Select, Textarea } from '../components/ui/Input';
import { Badge, StatusBadge, DotIndicator } from '../components/ui/Badge';
import { Modal, ConfirmDialog } from '../components/ui/Portal';
import { useServersStore, useUIStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { formatDateTime, generateId } from '../lib/utils';
import type { GitFileStatus, SyncStatus } from '../lib/types';

// ========================================
// Sync Page
// ========================================

export function SyncPage() {
  const { serverId } = useParams<{ serverId: string }>();
  const navigate = useNavigate();
  const { servers, statuses, syncStatus: globalSyncStatus } = useServersStore();

  const server = serverId ? servers[serverId] : null;
  const status = serverId ? statuses[serverId] : null;

  if (!server) {
    return (
      <div className="flex items-center justify-center h-full">
        <Card variant="glass" padding="xl" className="text-center max-w-md">
          <GitBranch className="w-16 h-16 text-text-muted/50 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-text-primary mb-2">No Server Selected</h2>
          <p className="text-text-muted mb-6">Select a server to manage Git synchronization.</p>
          <Button variant="primary" leftIcon={<GitBranch className="w-4 h-4" />} asChild>
            <navigate to="/servers">Browse Servers</navigate>
          </Button>
        </Card>
      </div>
    );
  }

  if (!server.git.enabled || !server.git.repoUrl) {
    return (
      <SyncSetupView server={server} />
    );
  }

  return <SyncView server={server} status={status} />;
}

// ========================================
// Sync Setup View
// ========================================

interface SyncSetupViewProps {
  server: { id: string; name: string; git: any };
}

function SyncSetupView({ server }: SyncSetupViewProps) {
  const { addToast } = useToast();
  const { updateServer } = useServersStore();

  return (
    <div className="h-full flex items-center justify-center p-6">
      <Card variant="glass" padding="xl" className="max-w-2xl w-full">
        <div className="text-center mb-8">
          <div className="w-20 h-20 rounded-2xl bg-purple-500/10 flex items-center justify-center mx-auto mb-4">
            <GitBranch className="w-10 h-10 text-purple-400" />
          </div>
          <h2 className="text-2xl font-bold text-text-primary mb-2">Git Sync Not Configured</h2>
          <p className="text-text-muted">
            Enable Git synchronization to automatically backup and share your server files across multiple hosts.
          </p>
        </div>

        <div className="space-y-4">
          <div className="p-4 bg-bg-tertiary/50 rounded-xl border border-border-primary">
            <h3 className="font-semibold text-text-primary mb-3">What Git Sync Does</h3>
            <ul className="space-y-2 text-sm text-text-secondary">
              <li className="flex items-start gap-2"><DotIndicator color="#22c55e" size="sm" /> Auto-pull latest changes on server start</li>
              <li className="flex items-start gap-2"><DotIndicator color="#22c55e" size="sm" /> Auto-push changes on server stop</li>
              <li className="flex items-start gap-2"><DotIndicator color="#22c55e" size="sm" /> Detect file changes in real-time</li>
              <li className="flex items-start gap-2"><DotIndicator color="#22c55e" size="sm" /> Multiple people can host the same server</li>
              <li className="flex items-start gap-2"><DotIndicator color="#22c55e" size="sm" /> No paid hosting required</li>
            </ul>
          </div>

          <div className="p-4 bg-bg-tertiary/50 rounded-xl border border-border-primary">
            <h3 className="font-semibold text-text-primary mb-3">Requirements</h3>
            <ul className="space-y-2 text-sm text-text-secondary">
              <li className="flex items-start gap-2"><span className="text-text-muted">1.</span> A GitHub/GitLab/Bitbucket repository (private recommended)</li>
              <li className="flex items-start gap-2"><span className="text-text-muted">2.</span> Personal Access Token with <code className="bg-bg-primary px-1 rounded">repo</code> scope</li>
              <li className="flex items-start gap-2"><span className="text-text-muted">3.</span> Git installed on the system</li>
            </ul>
          </div>

          <Button
            variant="primary"
            fullWidth
            size="lg"
            leftIcon={<Settings className="w-4 h-4" />}
            onClick={() => updateServer(server.id, { git: { ...server.git, enabled: true } })}
          >
            Configure Git Sync
          </Button>
        </div>
      </Card>
    </div>
  );
}

// ========================================
// Sync View
// ========================================

interface SyncViewProps {
  server: { id: string; name: string; git: any };
  status: { state: string; sync_status: SyncStatus; last_sync?: string; pid?: number } | null;
}

function SyncView({ server, status }: SyncViewProps) {
  const { addToast } = useToast();
  const [syncing, setSyncing] = useState(false);
  const [gitStatus, setGitStatus] = useState<GitFileStatus[]>([]);
  const [gitStatusOpen, setGitStatusOpen] = useState(false);
  const [gitStatusLoading, setGitStatusLoading] = useState(false);
  const [lastAction, setLastAction] = useState<{ type: string; time: Date; success: boolean } | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const syncStatus = status?.sync_status || 'idle';
  const isRunning = status?.state === 'running';

  const handlePull = async () => {
    await performSync('pull');
  };

  const handlePush = async () => {
    await performSync('push');
  };

  const performSync = async (direction: 'pull' | 'push') => {
    setSyncing(true);
    setLastAction({ type: direction, time: new Date(), success: false });

    try {
      // This would call the Tauri command
      window.dispatchEvent(new CustomEvent('manual-sync', {
        detail: { serverId: server.id, direction }
      }));

      // Simulate for demo
      await new Promise(r => setTimeout(r, 2000));

      setLastAction({ type: direction, time: new Date(), success: true });
      addToast({ type: 'success', title: `${direction === 'pull' ? 'Pull' : 'Push'} completed` });
    } catch (error) {
      setLastAction({ type: direction, time: new Date(), success: false });
      addToast({ type: 'error', title: `${direction === 'pull' ? 'Pull' : 'Push'} failed`, message: String(error) });
    } finally {
      setSyncing(false);
    }
  };

  const handleViewStatus = async () => {
    setGitStatusOpen(true);
    setGitStatusLoading(true);
    try {
      // Call Tauri command
      // const status = await invoke('get_git_status', { serverId: server.id });
      // setGitStatus(status);
      setGitStatus([
        { path: 'world/', status: 'modified', staged: false },
        { path: 'server.properties', status: 'modified', staged: false },
        { path: 'plugins/MyPlugin.jar', status: 'added', staged: true },
      ]);
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to get git status' });
    } finally {
      setGitStatusLoading(false);
    }
  };

  const handleCopyRepoUrl = () => {
    navigator.clipboard.writeText(server.git.repoUrl);
    addToast({ type: 'success', title: 'Repository URL copied' });
  };

  // Auto-refresh
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      // Refresh status
    }, 10000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  return (
    <div className="h-full space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-purple-500/10 flex items-center justify-center">
            <GitBranch className="w-6 h-6 text-purple-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-text-primary">Git Synchronization</h1>
            <p className="text-text-muted">{server.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={handleCopyRepoUrl} aria-label="Copy repo URL">
            <Copy className="w-4 h-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setAutoRefresh(!autoRefresh)} aria-label={autoRefresh ? 'Disable auto-refresh' : 'Enable auto-refresh'}>
            <RefreshCw className={cn('w-4 h-4', autoRefresh && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {/* Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-text-muted">Sync Status</p>
              <StatusBadge syncStatus={syncStatus} className="mt-1" />
            </div>
            <div className={cn('w-12 h-12 rounded-xl flex items-center justify-center', syncStatus === 'syncing' ? 'bg-blue-500/10' : syncStatus === 'success' ? 'bg-green-500/10' : syncStatus === 'error' ? 'bg-red-500/10' : 'bg-gray-500/10')}>
              <DotIndicator color={syncStatus === 'syncing' ? '#3b82f6' : syncStatus === 'success' ? '#22c55e' : syncStatus === 'error' ? '#ef4444' : '#71717a'} size="lg" pulse={syncStatus === 'syncing'} />
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-text-muted">Repository</p>
              <p className="font-mono text-sm text-text-primary truncate max-w-xs">
                {server.git.repoUrl.replace(/^https?:\/\//, '').replace(/\.git$/, '')}
              </p>
            </div>
            <ExternalLink className="w-12 h-12 rounded-xl bg-purple-500/10 flex items-center justify-center text-purple-400" />
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-text-muted">Branch</p>
              <Badge variant="primary" className="font-mono">{server.git.branch}</Badge>
            </div>
            <GitBranch className="w-12 h-12 rounded-xl bg-purple-500/10 flex items-center justify-center text-purple-400" />
          </div>
        </Card>
      </div>

      {/* Last Sync */}
      {status?.last_sync && (
        <Card>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <History className="w-5 h-5 text-text-muted" />
              <div>
                <p className="text-sm text-text-muted">Last Sync</p>
                <p className="font-mono text-text-primary">{formatDateTime(status.last_sync)}</p>
              </div>
            </div>
            {lastAction && (
              <Badge variant={lastAction.success ? 'success' : 'error'}>
                {lastAction.type === 'pull' ? 'Pulled' : 'Pushed'} {lastAction.success ? 'successfully' : 'failed'}
              </Badge>
            )}
          </div>
        </Card>
      )}

      {/* Actions */}
      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
            <Terminal className="w-5 h-5 text-green-400" />
            Sync Actions
          </h2>
        </div>
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Button
              variant="primary"
              fullWidth
              leftIcon={<ArrowDown className="w-4 h-4" />}
              onClick={handlePull}
              disabled={syncing || status?.sync_status === 'syncing' || !isRunning}
            >
              Pull Changes
              {syncing && <Loader2 className="w-4 h-4 animate-spin" />}
            </Button>
            <Button
              variant="primary"
              fullWidth
              leftIcon={<ArrowUp className="w-4 h-4" />}
              onClick={handlePush}
              disabled={syncing || status?.sync_status === 'syncing' || !isRunning}
            >
              Push Changes
              {syncing && <Loader2 className="w-4 h-4 animate-spin" />}
            </Button>
          </div>

          <div className="flex items-center gap-4 pt-4 border-t border-border-primary">
            <Button variant="outline" fullWidth leftIcon={<GitPullRequest className="w-4 h-4" />} onClick={handleViewStatus} disabled={gitStatusLoading}>
              View Git Status
              {gitStatusLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            </Button>
            <Switch
              checked={autoRefresh}
              onChange={setAutoRefresh}
              label="Auto-refresh status"
            />
          </div>

          {server.git.autoSync && (
            <div className="p-4 bg-blue-500/10 border border-blue-500/20 rounded-xl">
              <div className="flex items-center gap-2 text-sm">
                <GitBranch className="w-4 h-4 text-blue-400" />
                <span className="text-blue-300">Auto-sync is enabled</span>
                <Badge variant="info" size="sm">Changes sync automatically on file changes</Badge>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Configuration */}
      <Card>
        <div className="p-5 border-b border-border-primary">
          <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
            <Settings className="w-5 h-5 text-purple-400" />
            Configuration
          </h2>
        </div>
        <div className="p-5 space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="label">Repository URL</label>
              <div className="flex gap-2">
                <Input
                  value={server.git.repoUrl}
                  readOnly
                  leftIcon={<ExternalLink className="w-4 h-4" />}
                />
                <Button variant="ghost" size="icon" onClick={handleCopyRepoUrl}>
                  <Copy className="w-4 h-4" />
                </Button>
              </div>
            </div>
            <div>
              <label className="label">Branch</label>
              <Input value={server.git.branch} readOnly />
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={server.git.syncOnStart}
                disabled
                className="w-4 h-4 accent-green-500"
              />
              <span className="text-sm text-text-secondary">Sync on server start</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={server.git.syncOnStop}
                disabled
                className="w-4 h-4 accent-green-500"
              />
              <span className="text-sm text-text-secondary">Sync on server stop</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={server.git.syncOnChange}
                disabled
                className="w-4 h-4 accent-green-500"
              />
              <span className="text-sm text-text-secondary">Sync on file changes</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={server.git.autoSync}
                disabled
                className="w-4 h-4 accent-green-500"
              />
              <span className="text-sm text-text-secondary">Auto-sync</span>
            </label>
          </div>

          <div className="pt-4 border-t border-border-primary">
            <label className="label">Ignored Paths</label>
            <Textarea
              value={server.git.ignoredPaths?.join('\n') || ''}
              readOnly
              rows={6}
              className="font-mono text-xs"
            />
          </div>
        </div>
      </Card>

      {/* Git Status Modal */}
      <Modal
        isOpen={gitStatusOpen}
        onClose={() => setGitStatusOpen(false)}
        title="Git Status"
        size="lg"
      >
        <div className="space-y-4">
          {gitStatusLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-8 h-8 animate-spin text-accent-primary" />
            </div>
          ) : gitStatus.length === 0 ? (
            <div className="text-center py-8 text-text-muted">
              <CheckCircle className="w-12 h-12 mx-auto text-green-400 mb-2" />
              <p>Working tree clean - no changes</p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[50vh] overflow-y-auto">
              {gitStatus.map((file, index) => (
                <div key={index} className="flex items-center gap-3 p-3 bg-bg-tertiary/50 rounded-lg border border-border-primary">
                  <span className={cn(
                    'px-2 py-1 rounded text-xs font-medium',
                    file.staged ? 'bg-green-500/10 text-green-400 border-green-500/20' : 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20'
                  )}>
                    {file.staged ? 'Staged' : 'Unstaged'}
                  </span>
                  <code className="font-mono text-sm text-text-primary flex-1 truncate">{file.path}</code>
                  <Badge variant="neutral" className="font-mono">{file.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}