import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Server } from 'lucide-react';
import { Select } from '../ui/Input';
import { StatusBadge } from '../ui/Badge';
import { useServersStore } from '../../lib/store';
import type { ServerConfig, ServerStatus } from '../../lib/types';

/**
 * Resolves the active server for Console, Logs, Sync, and Backups:
 * 1. Route `:serverId` param (when inside Server Management)
 * 2. User's last selected server (`selectedServerId`)
 * 3. First currently running / starting server
 * 4. First configured server
 */
export function useResolvedServer(): {
  server: ServerConfig | null;
  status: ServerStatus | null;
  allServers: ServerConfig[];
  isRouteBound: boolean;
  selectServer: (id: string) => void;
} {
  const { serverId } = useParams<{ serverId: string }>();
  const { servers, statuses, selectedServerId, selectServer } = useServersStore();

  const allServers = useMemo(
    () => Object.values(servers).sort((a, b) => a.name.localeCompare(b.name)),
    [servers],
  );

  const resolvedId = useMemo(() => {
    if (serverId && servers[serverId]) return serverId;
    if (selectedServerId && servers[selectedServerId]) return selectedServerId;
    const running = allServers.find(
      s => statuses[s.id]?.state === 'running' || statuses[s.id]?.state === 'starting',
    );
    if (running) return running.id;
    return allServers[0]?.id ?? null;
  }, [allServers, selectedServerId, serverId, servers, statuses]);

  return {
    server: resolvedId ? servers[resolvedId] ?? null : null,
    status: resolvedId ? statuses[resolvedId] ?? null : null,
    allServers,
    isRouteBound: Boolean(serverId),
    selectServer,
  };
}

export function GlobalServerSwitcherBar({
  activeServer,
  status,
  allServers,
  onSelect,
  sectionLabel,
}: {
  activeServer: ServerConfig;
  status: ServerStatus | null;
  allServers: ServerConfig[];
  onSelect: (id: string) => void;
  sectionLabel: string;
}) {
  if (allServers.length === 0) return null;

  return (
    <div className="glass mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
      <div className="flex items-center gap-2.5 min-w-0">
        <Server className="h-4 w-4 text-text-primary shrink-0" />
        <span className="font-mono text-xs uppercase tracking-wider text-text-muted">
          {sectionLabel} Context
        </span>
        <StatusBadge state={status?.state || 'stopped'} size="sm" />
      </div>

      <div className="flex items-center gap-2">
        <Select
          value={activeServer.id}
          onChange={e => onSelect(e.target.value)}
          fullWidth={false}
          className="w-56"
          options={allServers.map(s => ({
            value: s.id,
            label: `${s.name} (${s.type} ${s.version})`,
          }))}
        />
      </div>
    </div>
  );
}
