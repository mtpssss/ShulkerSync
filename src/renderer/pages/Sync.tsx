import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  GitBranch,
  GitPullRequest,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  ExternalLink,
  Copy,
  CheckCircle,
  Loader2,
  History,
  Settings,
  Terminal,
  Github,
  Shield,
  FolderGit2,
} from 'lucide-react';
import { cn, formatDateTime } from '../lib/utils';
import { Card } from '../components/ui/Card';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { Button } from '../components/ui/Button';
import { Input, Select, Switch, Textarea } from '../components/ui/Input';
import { Badge, StatusBadge, DotIndicator } from '../components/ui/Badge';
import { Modal } from '../components/ui/Portal';
import { AsciiEmptyState } from '../components/ui/MinecraftArt';
import {
  GlobalServerSwitcherBar,
  useResolvedServer,
} from '../components/minecraft/ActiveServerContext';
import { useGithubAccountStore, useServersStore } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import {
  getServerGitStatus,
  listGithubRepositories,
  manualSyncServer,
  updateServer as updateServerCommand,
} from '../lib/minecraftApi';
import type { GitFileStatus, GithubRepository, ServerConfig, ServerStatus } from '../lib/types';

export function SyncPage() {
  const navigate = useNavigate();
  const { server, status, allServers, isRouteBound, selectServer } = useResolvedServer();
  const isGuest = useGithubAccountStore(state => state.authMode === 'guest');

  if (isGuest) {
    return (
      <div className="mx-auto max-w-3xl py-8 animate-in">
        <AsciiEmptyState
          preset="ender-chest"
          tag="GUEST MODE · SYNC DISABLED"
          title="Git Synchronization is disabled in Guest Mode"
          description="Sign in with GitHub and bind a private repository to synchronize server worlds, configs, and settings across devices."
          action={
            <Button
              variant="primary"
              leftIcon={<Github className="h-4 w-4" />}
              onClick={() => navigate('/settings?tab=account')}
            >
              Sign in with GitHub
            </Button>
          }
        />
      </div>
    );
  }

  if (!server) {
    return (
      <div className="mx-auto max-w-3xl py-8 animate-in">
        <AsciiEmptyState
          preset="shulker"
          tag="NO SERVERS YET"
          title="Create a server to manage Git sync"
          description="Once you have a server configured, you can pull, push, and inspect repository changes here."
          action={
            <Button variant="primary" leftIcon={<GitBranch className="h-4 w-4" />} onClick={() => navigate('/servers')}>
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
          sectionLabel="Git Sync"
        />
      )}
      {!server.git.enabled || !server.git.repoUrl ? (
        <SyncSetupView server={server} />
      ) : (
        <SyncView server={server} status={status} />
      )}
    </div>
  );
}

function SyncSetupView({ server }: { server: ServerConfig }) {
  const { updateServer } = useServersStore();
  const { repository } = useGithubAccountStore();
  const { addToast } = useToast();
  const navigate = useNavigate();

  const defaultVaultUrl = repository?.htmlUrl
    ? `${repository.htmlUrl.replace(/\/$/, '')}.git`
    : '';
  const defaultServerBranch = `server/${server.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const isLegacyDefaultBranch =
    !server.git.branch ||
    server.git.branch.toLowerCase() === 'main' ||
    server.git.branch.toLowerCase() === 'master';
  const [repositories, setRepositories] = useState<GithubRepository[]>([]);
  const [repoUrl, setRepoUrl] = useState(server.git.repoUrl || defaultVaultUrl);
  const [branch, setBranch] = useState(
    isLegacyDefaultBranch ? defaultServerBranch : server.git.branch,
  );
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    listGithubRepositories()
      .then(list => {
        const priv = list.filter(r => r.private);
        setRepositories(priv);
        if (!repoUrl && priv.length > 0) {
          setRepoUrl(`${priv[0].htmlUrl.replace(/\/$/, '')}.git`);
        }
      })
      .catch(() => {});
  }, []);

  const handleEnableGitSync = async () => {
    const cleanUrl = repoUrl.trim() || defaultVaultUrl;
    if (!cleanUrl) {
      addToast({
        type: 'warning',
        title: 'Repository required',
        message: 'Select a private GitHub repository or enter a Git repository URL.',
      });
      return;
    }

    setEnabling(true);
    try {
      const updatedServer: ServerConfig = {
        ...server,
        git: {
          ...server.git,
          enabled: true,
          repoUrl: cleanUrl,
          branch: branch.trim() || defaultServerBranch,
          autoSync: false,
          syncOnStart: true,
          syncOnStop: true,
        },
      };
      await updateServerCommand(updatedServer);
      updateServer(server.id, { git: updatedServer.git });
      addToast({
        type: 'success',
        title: 'Git Sync enabled',
        message: `Linked ${server.name} to ${cleanUrl} (${updatedServer.git.branch}).`,
      });
    } catch (cause) {
      addToast({
        type: 'error',
        title: 'Could not enable Git Sync',
        message: String(cause),
      });
    } finally {
      setEnabling(false);
    }
  };

  return (
    <div className="mx-auto flex h-full max-w-2xl items-center justify-center p-4 animate-in">
      <Card variant="glass" padding="lg" className="w-full space-y-5">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary">
            <GitBranch className="h-7 w-7 text-accent-primary" />
          </div>
          <h2 className="text-xl font-bold text-text-primary">Enable Git Sync</h2>
          <p className="mt-1 text-sm text-text-muted">
            Link a private GitHub repository to <strong className="text-text-primary">{server.name}</strong> to synchronize worlds, configs, and ACLs.
          </p>
        </div>

        <div className="space-y-3.5">
          {repositories.length > 0 && (
            <Select
              label="Select Private GitHub Repository"
              value={repoUrl}
              onChange={e => {
                setRepoUrl(e.target.value);
              }}
              options={[
                { value: '', label: 'Choose a private repository…' },
                ...repositories.map(r => ({
                  value: `${r.htmlUrl.replace(/\/$/, '')}.git`,
                  label: `${r.fullName} (Private · ${r.defaultBranch})`,
                })),
              ]}
            />
          )}

          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <Input
              label="Git Repository URL"
              placeholder="https://github.com/user/server-vault.git"
              value={repoUrl}
              onChange={e => setRepoUrl(e.target.value)}
              leftIcon={<FolderGit2 className="h-4 w-4" />}
              className="font-mono text-xs"
            />
            <Input
              label="Branch"
              placeholder="main"
              value={branch}
              onChange={e => setBranch(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="rounded-xl border border-border-primary bg-bg-tertiary/45 p-4 space-y-2 text-xs font-mono text-text-secondary">
          <div className="flex items-center gap-2">
            <DotIndicator color="currentColor" size="xs" /> Auto-pull latest world before start
          </div>
          <div className="flex items-center gap-2">
            <DotIndicator color="currentColor" size="xs" /> Auto-push changes after stop
          </div>
          <div className="flex items-center gap-2">
            <DotIndicator color="currentColor" size="xs" /> Share access safely via Friends &amp; ACL
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => navigate('/servers')}>
            Back to Servers
          </Button>
          <Button
            variant="primary"
            disabled={enabling || !repoUrl.trim()}
            leftIcon={
              enabling ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Settings className="h-4 w-4" />
              )
            }
            onClick={() => void handleEnableGitSync()}
          >
            {enabling ? 'Enabling Git Sync…' : 'Enable Git Sync'}
          </Button>
        </div>
      </Card>
    </div>
  );
}

function SyncView({ server, status }: { server: ServerConfig; status: ServerStatus | null }) {
  const { addToast } = useToast();
  const [syncing, setSyncing] = useState(false);
  const [gitStatus, setGitStatus] = useState<GitFileStatus[]>([]);
  const [gitStatusOpen, setGitStatusOpen] = useState(false);
  const [gitStatusLoading, setGitStatusLoading] = useState(false);
  const [lastAction, setLastAction] = useState<{ type: string; time: Date; success: boolean } | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const syncStatus = status?.syncStatus || 'idle';
  const canSyncWorld = server.aclPermissions ? server.aclPermissions.canSyncWorld : true;

  const performSync = async (direction: 'pull' | 'push') => {
    if (!canSyncWorld) {
      addToast({ type: 'error', title: 'ACL Permission Denied', message: 'You do not have World Sync permission on this server.' });
      return;
    }
    setSyncing(true);
    setLastAction({ type: direction, time: new Date(), success: false });
    try {
      const resultMessage = await manualSyncServer(server.id, direction);
      setLastAction({ type: direction, time: new Date(), success: true });
      addToast({
        type: 'success',
        title: `${direction === 'pull' ? 'Pull' : 'Push'} completed`,
        message: resultMessage || undefined,
      });
      if (gitStatusOpen) {
        const files = await getServerGitStatus(server.id).catch(() => null);
        if (files) setGitStatus(files);
      }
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
      const files = await getServerGitStatus(server.id);
      setGitStatus(files);
    } catch (error) {
      addToast({ type: 'error', title: 'Failed to get git status', message: String(error) });
      setGitStatus([]);
    } finally {
      setGitStatusLoading(false);
    }
  };

  const handleCopyRepoUrl = () => {
    if (!server.git.repoUrl) return;
    void navigator.clipboard.writeText(server.git.repoUrl);
    addToast({ type: 'success', title: 'Repository URL copied' });
  };

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      void getServerGitStatus(server.id).then(setGitStatus).catch(() => {});
    }, 10000);
    return () => clearInterval(interval);
  }, [autoRefresh, server.id]);

  return (
    <div className="mx-auto max-w-5xl space-y-5 animate-in">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary">
            <GitBranch className="h-5 w-5 text-accent-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary">Git Synchronization</h1>
            <p className="font-mono text-xs text-text-muted">{server.name}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!canSyncWorld && (
            <Badge variant="warning" size="sm">
              <Shield className="h-3 w-3" /> ACL READ-ONLY
            </Badge>
          )}
          <Button variant="ghost" size="icon" onClick={handleCopyRepoUrl} aria-label="Copy repo URL">
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setAutoRefresh(!autoRefresh)}
            aria-label={autoRefresh ? 'Disable auto-refresh' : 'Enable auto-refresh'}
          >
            <RefreshCw className={cn('h-4 w-4', autoRefresh && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {/* Status Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <InteractiveGlassCard padding="lg" tiltDegree={5}>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-mono text-xs uppercase tracking-wider text-text-muted">Sync Status</p>
              <StatusBadge syncStatus={syncStatus} className="mt-2" />
            </div>
            <DotIndicator
              color={
                syncStatus === 'syncing'
                  ? '#7c9cbf'
                  : syncStatus === 'success'
                    ? '#52b788'
                    : syncStatus === 'error'
                      ? '#d96b70'
                      : '#71717a'
              }
              size="lg"
            />
          </div>
        </InteractiveGlassCard>

        <InteractiveGlassCard padding="lg" tiltDegree={5}>
          <p className="font-mono text-xs uppercase tracking-wider text-text-muted">Repository</p>
          <p className="mt-2 truncate font-mono text-sm text-text-primary">
            {(server.git.repoUrl ?? '').replace(/^https?:\/\//, '').replace(/\.git$/, '')}
          </p>
        </InteractiveGlassCard>

        <InteractiveGlassCard padding="lg" tiltDegree={5}>
          <p className="font-mono text-xs uppercase tracking-wider text-text-muted">Branch</p>
          <div className="mt-2">
            <Badge variant="primary">
              {server.git.branch}
            </Badge>
          </div>
        </InteractiveGlassCard>
      </div>

      {status?.lastSync && (
        <Card padding="md">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <History className="h-4 w-4 text-text-muted" />
              <div>
                <p className="font-mono text-xs text-text-muted">LAST SYNC</p>
                <p className="font-mono text-sm text-text-primary">{formatDateTime(status.lastSync)}</p>
              </div>
            </div>
            {lastAction && (
              <Badge variant={lastAction.success ? 'success' : 'error'}>
                {lastAction.type === 'pull' ? 'Pulled' : 'Pushed'}{' '}
                {lastAction.success ? 'successfully' : 'failed'}
              </Badge>
            )}
          </div>
        </Card>
      )}

      {/* Actions */}
      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-3.5">
          <h2 className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-text-secondary">
            <Terminal className="h-4 w-4 text-accent-primary" />
            Sync Actions
          </h2>
        </div>
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Button
              variant="primary"
              fullWidth
              leftIcon={<ArrowDown className="h-4 w-4" />}
              onClick={() => void performSync('pull')}
              disabled={syncing || syncStatus === 'syncing' || !canSyncWorld}
            >
              Pull Changes
              {syncing && <Loader2 className="h-4 w-4 animate-spin" />}
            </Button>
            <Button
              variant="primary"
              fullWidth
              leftIcon={<ArrowUp className="h-4 w-4" />}
              onClick={() => void performSync('push')}
              disabled={syncing || syncStatus === 'syncing' || !canSyncWorld}
            >
              Push Changes
              {syncing && <Loader2 className="h-4 w-4 animate-spin" />}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border-primary pt-4">
            <Button
              variant="secondary"
              leftIcon={<GitPullRequest className="h-4 w-4" />}
              onClick={() => void handleViewStatus()}
              disabled={gitStatusLoading}
            >
              Inspect Working Tree
              {gitStatusLoading && <Loader2 className="h-4 w-4 animate-spin" />}
            </Button>
            <Switch
              checked={autoRefresh}
              onChange={e => setAutoRefresh(e.target.checked)}
              label="Auto-refresh status"
            />
          </div>
        </div>
      </Card>

      {/* Configuration */}
      <Card padding="none">
        <div className="border-b border-border-primary px-5 py-3.5">
          <h2 className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-text-secondary">
            <Settings className="h-4 w-4 text-text-muted" />
            Repository Configuration
          </h2>
        </div>
        <div className="space-y-4 p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <Input
              label="Repository URL"
              value={server.git.repoUrl ?? ''}
              readOnly
              leftIcon={<ExternalLink className="h-4 w-4" />}
            />
            <Input label="Branch" value={server.git.branch} readOnly />
          </div>

          <Textarea
            label="Ignored Paths"
            value={server.git.ignoredPaths?.join('\n') || ''}
            readOnly
            rows={5}
            className="font-mono text-xs"
          />
        </div>
      </Card>

      <Modal isOpen={gitStatusOpen} onClose={() => setGitStatusOpen(false)} title="Git Working Tree Status" size="lg">
        <div className="space-y-3">
          {gitStatusLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-accent-primary" />
            </div>
          ) : gitStatus.length === 0 ? (
            <div className="py-8 text-center text-sm text-text-muted">
              <CheckCircle className="mx-auto mb-2 h-9 w-9 text-semantic-success" />
              <p>Working tree clean — no pending changes.</p>
            </div>
          ) : (
            <div className="max-h-[50vh] space-y-2 overflow-y-auto">
              {gitStatus.map((file, index) => (
                <div
                  key={`${file.path}-${index}`}
                  className="flex items-center gap-3 rounded-lg border border-border-primary bg-bg-tertiary/50 p-2.5"
                >
                  <Badge variant={file.staged ? 'success' : 'warning'} size="sm">
                    {file.staged ? 'Staged' : 'Unstaged'}
                  </Badge>
                  <code className="flex-1 truncate font-mono text-xs text-text-primary">{file.path}</code>
                  <Badge variant="neutral" size="sm">
                    {file.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
