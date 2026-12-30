import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Server,
  Play,
  AlertTriangle,
  TrendingUp,
  Download,
  ExternalLink,
  Plus,
  Database,
  Users,
  GitBranch,
  ArrowUpRight,
} from 'lucide-react';
import { Card, StatCard } from '../components/ui/Card';
import { InteractiveGlassCard } from '../components/ui/InteractiveGlassCard';
import { DotMatrixWaveform } from '../components/ui/DotMatrixWaveform';
import { RollingNumber } from '../components/ui/RollingNumber';
import { Button } from '../components/ui/Button';
import { Badge, StatusBadge } from '../components/ui/Badge';
import {
  AsciiDivider,
  AsciiEmptyState,
  MinecraftPixelIcon,
  serverTypeToPixelIcon,
} from '../components/ui/MinecraftArt';
import { useGithubAccountStore, useServersStore } from '../lib/store';
import { formatUptime, formatBytes } from '../lib/utils';

export function Dashboard() {
  const navigate = useNavigate();
  const { servers, statuses } = useServersStore();
  const { authMode, friends } = useGithubAccountStore();
  const isGuest = authMode === 'guest';

  const serverList = useMemo(() => Object.values(servers), [servers]);

  const stats = useMemo(() => {
    const total = serverList.length;
    const running = serverList.filter(s => statuses[s.id]?.state === 'running').length;
    const starting = serverList.filter(s => statuses[s.id]?.state === 'starting').length;
    const error = serverList.filter(s => statuses[s.id]?.state === 'error').length;
    const withGit = serverList.filter(s => s.git.enabled && s.git.repoUrl).length;
    const withBackups = serverList.filter(s => s.backups.enabled).length;

    return { total, running, starting, error, withGit, withBackups };
  }, [serverList, statuses]);

  const activeServers = useMemo(
    () =>
      serverList.filter(s => {
        const st = statuses[s.id]?.state;
        return st === 'running' || st === 'starting';
      }),
    [serverList, statuses]
  );

  // Live 1s uptime ticker when at least one server is running
  const [, setTick] = useState(0);
  useEffect(() => {
    if (activeServers.length === 0) return;
    const id = window.setInterval(() => setTick(t => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [activeServers.length]);

  const recentServers = useMemo(
    () =>
      serverList
        .map(s => ({ server: s, status: statuses[s.id] }))
        .filter(({ status }) => status?.startTime)
        .sort(
          (a, b) =>
            new Date(b.status!.startTime!).getTime() - new Date(a.status!.startTime!).getTime()
        )
        .slice(0, 5),
    [serverList, statuses]
  );

  const gitServers = useMemo(
    () => serverList.filter(s => s.git.enabled && s.git.repoUrl).slice(0, 4),
    [serverList]
  );

  const openCreateServer = () => {
    navigate('/servers');
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('open-create-server'));
    }, 50);
  };

  if (serverList.length === 0) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="font-mono text-xs uppercase tracking-widest text-text-muted">
              SHULKERSYNC // {isGuest ? 'LOCAL GUEST' : 'SPATIAL VAULT'}
            </div>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-text-primary">
              Workspace Overview
            </h1>
            <p className="mt-1 text-sm text-text-muted">
              Manage local Minecraft servers, Modrinth modpacks, and zero-backend GitHub sync.
            </p>
          </div>
          <Button variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateServer}>
            Create Server
          </Button>
        </div>

        <AsciiEmptyState
          preset="shulker"
          tag="NO SERVERS CONFIGURED"
          title="The Shulker is asleep — create your first server"
          description="Set up a Vanilla, Paper, Purpur, Fabric, Forge, or NeoForge server with a fluid dual RAM slider, Modrinth filtering, local Discord RPC, and optional GitHub ACL sharing."
          action={
            <>
              <Button variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateServer}>
                Create First Server
              </Button>
              <Button variant="secondary" onClick={() => navigate('/modpacks')}>
                Browse Modpacks
              </Button>
              {!isGuest && (
                <Button variant="ghost" leftIcon={<Users className="h-4 w-4" />} onClick={() => navigate('/friends')}>
                  Friends &amp; ACL
                </Button>
              )}
            </>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-7">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="font-mono text-xs uppercase tracking-widest text-text-muted">
            WORKSPACE // {isGuest ? 'LOCAL GUEST' : 'CLOUD CONNECTED'}
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-text-primary">Dashboard</h1>
          <p className="mt-0.5 text-sm text-text-muted">
            Live telemetry across your local and shared Minecraft servers.
          </p>
        </div>
        <Button variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateServer}>
          New Server
        </Button>
      </div>

      {/* Interactive 3D Tilt Stats Grid */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <StatCard
          title="Servers"
          value={stats.total}
          icon={<Server className="h-5 w-5" />}
          onClick={() => navigate('/servers')}
        />
        <StatCard
          title="Running"
          value={stats.running}
          icon={<Play className="h-5 w-5 text-semantic-success" />}
          onClick={() => navigate('/servers')}
        />
        <StatCard
          title="Starting"
          value={stats.starting}
          icon={<TrendingUp className="h-5 w-5 text-semantic-warning" />}
        />
        <StatCard
          title="Errors"
          value={stats.error}
          icon={<AlertTriangle className="h-5 w-5 text-semantic-error" />}
        />
        <StatCard
          title="Git Sync"
          value={isGuest ? 'OFF' : stats.withGit}
          icon={<GitBranch className="h-5 w-5" />}
          onClick={() => navigate('/sync')}
        />
        <StatCard
          title="Friends"
          value={isGuest ? 'OFF' : friends.length}
          icon={<Users className="h-5 w-5" />}
          onClick={() => navigate('/friends')}
        />
      </div>

      {/* Active Servers */}
      {activeServers.length > 0 && (
        <div className="space-y-3.5">
          <AsciiDivider label={`Active Servers (${activeServers.length})`} />
          <div className="grid gap-4 md:grid-cols-2">
            {activeServers.map((s, idx) => {
              const status = statuses[s.id];
              return (
                <motion.div
                  key={s.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: idx * 0.04, ease: [0.22, 1, 0.36, 1] }}
                >
                  <InteractiveGlassCard
                    padding="md"
                    tiltDegree={4}
                    className="cursor-pointer"
                    onClick={() => navigate(`/servers/${s.id}`)}
                  >
                    <div className="flex items-center gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border-secondary bg-bg-tertiary/75">
                        <MinecraftPixelIcon
                          type={serverTypeToPixelIcon(s.type)}
                          className="h-6 w-6"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate font-semibold text-text-primary">{s.name}</h3>
                          <Badge variant="neutral" size="sm" className="uppercase font-mono text-[10px]">
                            {s.type}
                          </Badge>
                          <StatusBadge state={status?.state} size="sm" />
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-4 font-mono text-xs text-text-muted tabular-nums">
                          <span>
                            players <RollingNumber value={status?.playersOnline ?? status?.players?.length ?? 0} />/<RollingNumber value={s.network.maxPlayers} />
                          </span>
                          <span>
                            up{' '}
                            {status?.startTime
                              ? formatUptime(
                                  Math.floor((Date.now() - new Date(status.startTime).getTime()) / 1000)
                                )
                              : '0s'}
                          </span>
                          <span>
                            {status?.metrics?.memoryUsed
                              ? `${formatBytes(status.metrics.memoryUsed * 1024 * 1024)} / ${formatBytes(status.metrics.memoryMax * 1024 * 1024)}`
                              : `${s.memory.min}–${s.memory.max}`}
                          </span>
                        </div>
                      </div>
                      <DotMatrixWaveform
                        active={status?.state === 'running'}
                        columns={14}
                        rows={4}
                        height={18}
                        className="hidden sm:block w-16 shrink-0"
                      />
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-text-muted" />
                    </div>
                  </InteractiveGlassCard>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent & Git Sync Columns */}
      <div className="grid gap-5 lg:grid-cols-2">
        {recentServers.length > 0 && (
          <Card padding="none">
            <div className="flex items-center justify-between border-b border-border-primary px-6 py-4">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-text-secondary">
                Recently Active
              </h2>
              <Button variant="ghost" size="sm" onClick={() => navigate('/servers')}>
                View All
              </Button>
            </div>
            <div className="divide-y divide-border-primary">
              {recentServers.map(({ server: s, status: st }) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => navigate(`/servers/${s.id}`)}
                  className="flex w-full items-center gap-3.5 px-6 py-3.5 text-left transition-colors hover:bg-bg-tertiary/45"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary/75">
                    <MinecraftPixelIcon type={serverTypeToPixelIcon(s.type)} className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-text-primary">{s.name}</p>
                    <p className="truncate font-mono text-xs text-text-muted">{s.serverDir}</p>
                  </div>
                  <StatusBadge state={st?.state} syncStatus={st?.syncStatus} size="sm" />
                </button>
              ))}
            </div>
          </Card>
        )}

        {!isGuest && gitServers.length > 0 && (
          <Card padding="none">
            <div className="flex items-center justify-between border-b border-border-primary px-6 py-4">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-text-secondary">
                Git Synchronized
              </h2>
              <Button variant="ghost" size="sm" onClick={() => navigate('/sync')}>
                Manage Sync
              </Button>
            </div>
            <div className="divide-y divide-border-primary">
              {gitServers.map(s => {
                const status = statuses[s.id];
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => navigate(`/servers/${s.id}/sync`)}
                    className="flex w-full items-center gap-3.5 px-6 py-3.5 text-left transition-colors hover:bg-bg-tertiary/45"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary/75">
                      <GitBranch className="h-4 w-4 text-text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-text-primary">{s.name}</p>
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-xs">
                        <Badge variant="neutral" size="sm">{s.git.branch}</Badge>
                        <span className="max-w-[220px] truncate text-text-muted">
                          {s.git.repoUrl!.replace(/^https?:\/\//, '').replace(/\.git$/, '')}
                        </span>
                      </div>
                    </div>
                    <StatusBadge syncStatus={status?.syncStatus} size="sm" showLabel={false} />
                  </button>
                );
              })}
            </div>
          </Card>
        )}
      </div>

      {/* Quick Actions */}
      <InteractiveGlassCard padding="lg" tiltDegree={1.8} hoverLift={-2} hoverScale={1.004}>
        <h2 className="mb-4 font-mono text-xs font-semibold uppercase tracking-widest text-text-muted">
          Quick Actions
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Button variant="secondary" fullWidth leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateServer}>
            Create Server
          </Button>
          <Button variant="secondary" fullWidth leftIcon={<Download className="h-4 w-4" />} onClick={() => navigate('/modpacks')}>
            Modpacks
          </Button>
          <Button
            variant="secondary"
            fullWidth
            leftIcon={<ExternalLink className="h-4 w-4" />}
            onClick={() => navigate(isGuest ? '/settings?tab=account' : '/friends')}
          >
            {isGuest ? 'Sign in (GitHub)' : 'Friends & ACL'}
          </Button>
          <Button variant="secondary" fullWidth leftIcon={<Database className="h-4 w-4" />} onClick={() => navigate('/settings?tab=java')}>
            Java Runtimes
          </Button>
        </div>
      </InteractiveGlassCard>
    </div>
  );
}
