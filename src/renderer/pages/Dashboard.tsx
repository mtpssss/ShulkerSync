import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Server,
  Play,
  AlertTriangle,
  TrendingUp,
  Download,
  ExternalLink,
  RefreshCw,
  Plus,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { Card, StatCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge, StatusBadge } from '../components/ui/Badge';
import { useServersStore } from '../lib/store';
import { formatUptime, formatBytes, getServerTypeColor, getServerTypeBadge } from '../lib/utils';
import type { ServerConfig } from '../lib/types';

// ========================================
// Dashboard Page
// ========================================

export function Dashboard() {
  const { servers, statuses } = useServersStore();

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

  const recentServers = useMemo(() =>
    serverList
      .map(s => ({ server: s, status: statuses[s.id] }))
      .filter(({ status }) => status?.startTime)
      .sort((a, b) => new Date(b.status!.startTime!).getTime() - new Date(a.status!.startTime!).getTime())
      .slice(0, 5),
    [serverList, statuses]
  );

  const gitServers = useMemo(() =>
    serverList.filter(s => s.git.enabled && s.git.repoUrl).slice(0, 4),
    [serverList]
  );

  if (serverList.length === 0) {
    return (
      <div className="space-y-6 animate-in">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold text-text-primary">Welcome to ShulkerSync</h1>
            <p className="text-text-muted mt-1">No servers configured yet. Create your first server to get started.</p>
          </div>
          <Button variant="primary" leftIcon={<Plus className="w-5 h-5" />} onClick={() => window.dispatchEvent(new CustomEvent('open-create-server'))}>
            Create Server
          </Button>
        </div>

        <Card variant="glass" padding="lg" className="text-center py-12">
          <div className="w-20 h-20 rounded-2xl bg-accent-primary/10 flex items-center justify-center mx-auto mb-4">
            <Server className="w-10 h-10 text-accent-primary" />
          </div>
          <h3 className="text-lg font-semibold text-text-primary mb-2">Get Started</h3>
          <p className="text-text-muted mb-6 max-w-md mx-auto">
            Create a Minecraft server with Git synchronization, automated backups, and real-time monitoring.
          </p>
          <div className="flex items-center justify-center gap-3">
            <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={() => window.dispatchEvent(new CustomEvent('open-create-server'))}>
              Create First Server
            </Button>
            <Button variant="ghost" leftIcon={<Download className="w-4 h-4" />} onClick={() => window.dispatchEvent(new CustomEvent('download-server'))}>
              Download Server JAR
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-text-primary">Dashboard</h1>
          <p className="text-text-muted mt-1">Overview of your Minecraft servers</p>
        </div>
        <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} onClick={() => window.dispatchEvent(new CustomEvent('open-create-server'))}>
          New Server
        </Button>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <StatCard
          title="Total Servers"
          value={stats.total}
          icon={<Server className="w-5 h-5 text-blue-400" />}
          trend={{ value: 0, label: 'total' }}
        />
        <StatCard
          title="Running"
          value={stats.running}
          icon={<Play className="w-5 h-5 text-green-400" />}
          trend={{ value: stats.running > 0 ? 100 : 0, label: 'active', positive: stats.running > 0 }}
        />
        <StatCard
          title="Starting"
          value={stats.starting}
          icon={<TrendingUp className="w-5 h-5 text-yellow-400" />}
        />
        <StatCard
          title="Errors"
          value={stats.error}
          icon={<AlertTriangle className="w-5 h-5 text-red-400" />}
          trend={{ value: stats.error > 0 ? 50 : 0, label: 'issues', positive: false }}
        />
        <StatCard
          title="Git Sync"
          value={stats.withGit}
          icon={<ExternalLink className="w-5 h-5 text-purple-400" />}
        />
        <StatCard
          title="Backups"
          value={stats.withBackups}
          icon={<Download className="w-5 h-5 text-orange-400" />}
        />
      </div>

      {/* Running Servers */}
      {(stats.running > 0 || stats.starting > 0) && (
        <Card padding="none">
          <div className="p-5 border-b border-border-primary">
            <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
              <Play className="w-5 h-5 text-green-400" />
              Active Servers
            </h2>
          </div>
          <div className="divide-y divide-border-primary">
            {serverList
              .filter(s => {
                const st = statuses[s.id]?.state;
                return st === 'running' || st === 'starting';
              })
              .map(({ server: s, status: st }) => {
                const status = statuses[s.id];
                return (
                  <Link
                    key={s.id}
                    to={`/servers/${s.id}`}
                    className="flex items-center gap-4 p-5 hover:bg-bg-tertiary/50 transition-colors"
                  >
                    <div className="w-12 h-12 rounded-xl bg-accent-primary/10 flex items-center justify-center flex-shrink-0">
                      <Server className="w-6 h-6 text-accent-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-text-primary truncate">{s.name}</h3>
                        <Badge variant="neutral" className={getServerTypeBadge(s.type)}>{s.type}</Badge>
                        <StatusBadge state={status?.state} size="sm" />
                      </div>
                      <div className="flex items-center gap-4 mt-1 text-sm text-text-muted">
                        <span className="flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-green-400" />
                          {status?.players?.length || 0} / {s.network.maxPlayers} players
                        </span>
                        <span className="font-mono">{status?.startTime ? formatUptime(Math.floor((Date.now() - new Date(status.startTime).getTime()) / 1000)) : 'N/A'}</span>
                        {status?.metrics?.memoryUsed && (
                          <span>{formatBytes(status.metrics.memoryUsed)} / {formatBytes(status.metrics.memoryMax)}</span>
                        )}
                      </div>
                    </div>
                    <Button variant="ghost" size="icon" className="opacity-0 group-hover:opacity-100 transition-opacity">
                      <RefreshCw className="w-5 h-5" />
                    </Button>
                  </Link>
                );
              })}
          </div>
        </Card>
      )}

      {/* Recent Servers */}
      {recentServers.length > 0 && (
        <Card padding="none">
          <div className="p-5 border-b border-border-primary flex items-center justify-between">
            <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-blue-400" />
              Recently Active
            </h2>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/servers">View All</Link>
            </Button>
          </div>
          <div className="divide-y divide-border-primary">
            {recentServers.map(({ server: s, status: st }) => (
              <Link
                key={s.id}
                to={`/servers/${s.id}`}
                className="flex items-center gap-4 p-4 hover:bg-bg-tertiary/50 transition-colors"
              >
                <div className="w-10 h-10 rounded-lg bg-bg-tertiary flex items-center justify-center flex-shrink-0">
                  <Server className="w-5 h-5 text-text-muted" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-text-primary truncate">{s.name}</p>
                  <p className="text-sm text-text-muted truncate">{s.serverDir}</p>
                </div>
                <StatusBadge state={st?.state} syncStatus={st?.sync_status} size="sm" />
              </Link>
            ))}
          </div>
        </Card>
      )}

      {/* Git Sync Servers */}
      {gitServers.length > 0 && (
        <Card padding="none">
          <div className="p-5 border-b border-border-primary flex items-center justify-between">
            <h2 className="text-lg font-semibold text-text-primary flex items-center gap-2">
              <ExternalLink className="w-5 h-5 text-purple-400" />
              Git Synchronized
            </h2>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/sync">Manage Sync</Link>
            </Button>
          </div>
          <div className="divide-y divide-border-primary">
            {gitServers.map(s => {
              const status = statuses[s.id];
              return (
                <Link
                  key={s.id}
                  to={`/servers/${s.id}`}
                  className="flex items-center gap-4 p-4 hover:bg-bg-tertiary/50 transition-colors"
                >
                  <div className="w-10 h-10 rounded-lg bg-purple-500/10 flex items-center justify-center flex-shrink-0">
                    <ExternalLink className="w-5 h-5 text-purple-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-text-primary truncate">{s.name}</p>
                    <div className="flex items-center gap-2 mt-1 text-sm">
                      <Badge variant="neutral" className="font-mono">{s.git.branch}</Badge>
                      <span className="text-text-muted truncate max-w-[200px]">
                        {s.git.repoUrl!.replace(/^https?:\/\//, '').replace(/\.git$/, '')}
                      </span>
                    </div>
                  </div>
                  <StatusBadge syncStatus={status?.sync_status} size="sm" showLabel={false} />
                </Link>
              );
            })}
          </div>
        </Card>
      )}

      {/* Quick Actions */}
      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary mb-4">Quick Actions</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Button variant="outline" fullWidth leftIcon={<Plus className="w-4 h-4" />} onClick={() => window.dispatchEvent(new CustomEvent('open-create-server'))}>
            Create Server
          </Button>
          <Button variant="outline" fullWidth leftIcon={<Download className="w-4 h-4" />} onClick={() => window.dispatchEvent(new CustomEvent('download-server'))}>
            Download JAR
          </Button>
          <Button variant="outline" fullWidth leftIcon={<ExternalLink className="w-4 h-4" />} asChild>
            <Link to="/sync">Configure Git Sync</Link>
          </Button>
          <Button variant="outline" fullWidth leftIcon={<Database className="w-4 h-4" />} asChild>
            <Link to="/backups">Manage Backups</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}