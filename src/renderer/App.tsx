import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Dashboard } from './pages/Dashboard';
import { ServersList } from './pages/Servers';
import { ServerDetailPage } from './pages/ServerDetail';
import { ConsolePage } from './pages/Console';
import { LogsPage } from './pages/Logs';
import { SyncPage } from './pages/Sync';
import { BackupsPage } from './pages/Backups';
import { SettingsPage } from './pages/Settings';
import { ModpackDetailPage, ModpacksPage } from './pages/Modpacks';
import { FriendsPage } from './pages/Friends';
import { OnboardingFlow } from './pages/Onboarding';
import { PageLayout } from './components/layout/Sidebar';
import { DEFAULT_THEME, useGithubAccountStore, usePlayersStore, useServersStore, useUIStore } from './lib/store';
import { useServerEventsStore } from './lib/serverEvents';
import { initGlobalCursorReactivity } from './lib/cursorReactivity';
import { initAutoCloudSync } from './lib/cloudSync';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '@tauri-apps/api/core';
import {
  listIncomingFriendRequests,
  setAuthMode as setRustAuthMode,
  setDiscordRpcClientId,
  setDiscordRpcEnabled,
  setServerAcl,
} from './lib/minecraftApi';
import type { LogEntry, ServerStatus } from './lib/types';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function hexToRgbTuple(hex: string): [number, number, number] {
  const num = parseInt(hex.replace('#', ''), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function adjustColor(hex: string, amount: number): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const nr = Math.max(0, Math.min(255, r + amount));
  const ng = Math.max(0, Math.min(255, g + amount));
  const nb = Math.max(0, Math.min(255, b + amount));
  return `#${((nr << 16) | (ng << 8) | nb).toString(16).padStart(6, '0')}`;
}

function NativeBridgeSync() {
  const updateStatus = useServersStore(state => state.updateStatus);
  const updateServer = useServersStore(state => state.updateServer);
  const addLogs = useServersStore(state => state.addLogs);
  const addMetrics = usePlayersStore(state => state.addMetrics);
  const pushEvent = useServerEventsStore(state => state.pushEvent);
  const setLaunchProgress = useServerEventsStore(state => state.setLaunchProgress);
  const servers = useServersStore(state => state.servers);

  useEffect(() => {
    const cleanupCursor = initGlobalCursorReactivity();
    const cleanupSync = initAutoCloudSync();
    return () => {
      cleanupCursor();
      cleanupSync();
    };
  }, []);
  const authMode = useGithubAccountStore(state => state.authMode);
  const repository = useGithubAccountStore(state => state.repository);
  const setIncomingFriendRequests = useGithubAccountStore(state => state.setIncomingFriendRequests);
  const addToast = useUIStore(state => state.addToast);
  const discordRpcEnabled = useGithubAccountStore(state => state.discordRpcEnabled);
  const discordClientId = useGithubAccountStore(state => state.discordClientId);

  // Poll incoming GitHub friend invitations globally so recipients get instant notifications
  useEffect(() => {
    if (!isTauri() || authMode !== 'github' || !repository?.fullName) return;
    let active = true;
    const notified = new Set<string>();
    const pollInvites = async () => {
      try {
        const list = await listIncomingFriendRequests(repository.fullName);
        if (!active) return;
        setIncomingFriendRequests(list);
        for (const req of list) {
          const key = `${req.fromUsername.toLowerCase()}:${req.invitationId ?? '0'}`;
          if (!notified.has(key)) {
            notified.add(key);
            addToast({
              type: 'info',
              title: `Friend invite from @${req.fromUsername}`,
              message: 'Open Friends & ACL to Accept or Decline.',
            });
          }
        }
      } catch {
        // Ignore transient offline/rate-limit errors
      }
    };
    const boot = window.setTimeout(() => void pollInvites(), 2500);
    const interval = window.setInterval(() => void pollInvites(), 45000);
    return () => {
      active = false;
      window.clearTimeout(boot);
      window.clearInterval(interval);
    };
  }, [authMode, repository?.fullName, setIncomingFriendRequests, addToast]);

  useEffect(() => {
    if (!isTauri()) return;
    void setRustAuthMode(authMode === 'guest').catch(() => {});
  }, [authMode]);

  useEffect(() => {
    if (!isTauri()) return;
    void setDiscordRpcEnabled(discordRpcEnabled).catch(() => {});
  }, [discordRpcEnabled]);

  useEffect(() => {
    if (!isTauri() || !discordClientId.trim()) return;
    void setDiscordRpcClientId(discordClientId).catch(() => {});
  }, [discordClientId]);

  // Keep Rust ACL map synchronized with shared servers in store
  useEffect(() => {
    if (!isTauri()) return;
    for (const server of Object.values(servers)) {
      if (server.aclPermissions) {
        void setServerAcl(server.id, server.aclPermissions).catch(() => {});
      }
    }
  }, [servers]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    listen<{
      serverId: string;
      state: ServerStatus['state'];
      exitCode?: number | null;
      crashReason?: string | null;
      crashDetails?: string[] | null;
    }>('server-state', event => {
      const prev = useServersStore.getState().statuses[event.payload.serverId];
      updateStatus(event.payload.serverId, {
        state: event.payload.state,
        startTime:
          event.payload.state === 'running'
            ? prev?.state === 'running' && prev.startTime
              ? prev.startTime
              : new Date()
            : undefined,
        lastExitCode: event.payload.exitCode ?? null,
        crashReason: event.payload.crashReason ?? null,
        crashDetails: event.payload.crashDetails ?? null,
      });
    })
      .then(stop => {
        if (disposed) stop();
        else unlisteners.push(stop);
      })
      .catch(error => {
        console.error('Could not subscribe to server state updates:', error);
      });

    // Batch incoming stdout log lines (flush every 80ms) so high-throughput server output never lags React
    const pendingLogs = new Map<string, LogEntry[]>();
    let flushTimer: number | null = null;
    const flushLogs = () => {
      flushTimer = null;
      if (pendingLogs.size === 0) return;
      for (const [sid, entries] of pendingLogs.entries()) {
        // addLogs prepends newest-first, so reverse batch to keep chronological order
        addLogs(sid, entries.reverse());
      }
      pendingLogs.clear();
    };

    listen<LogEntry>('server-log', event => {
      const entry: LogEntry = {
        ...event.payload,
        timestamp: new Date(event.payload.timestamp),
      };
      const list = pendingLogs.get(entry.serverId);
      if (list) list.push(entry);
      else pendingLogs.set(entry.serverId, [entry]);
      if (flushTimer === null) {
        flushTimer = window.setTimeout(flushLogs, 80);
      }
    })
      .then(stop => {
        if (disposed) stop();
        else unlisteners.push(stop);
      })
      .catch(() => {});

    listen<{
      server_id: string;
      metrics: {
        memory_used: number;
        memory_max: number;
        cpu_usage: number;
        tps: number;
        player_count: number;
        entities: number;
        tile_entities: number;
        chunks_loaded: number;
      };
    }>('server-metrics', event => {
      const { server_id, metrics } = event.payload;
      if (!server_id || !metrics) return;
      const metricObj = {
        timestamp: new Date(),
        tps: metrics.tps ?? 20,
        memoryUsed: Math.round((metrics.memory_used ?? 0) / (1024 * 1024)),
        memoryMax: Math.round((metrics.memory_max ?? 0) / (1024 * 1024)),
        cpuUsage: metrics.cpu_usage ?? 0,
        playerCount: metrics.player_count ?? 0,
        entities: metrics.entities ?? 0,
        tileEntities: metrics.tile_entities ?? 0,
        chunksLoaded: metrics.chunks_loaded ?? 0,
      };
      addMetrics(server_id, metricObj);
      updateStatus(server_id, {
        metrics: metricObj,
        tps: metricObj.tps,
        memoryUsageMb: metricObj.memoryUsed,
        cpuUsage: metricObj.cpuUsage,
      });
    })
      .then(stop => {
        if (disposed) stop();
        else unlisteners.push(stop);
      })
      .catch(() => {});

    listen<{
      serverId: string;
      stage: string;
      percent: number;
      message: string;
    }>('server-launch-progress', event => {
      const { serverId, stage, percent, message } = event.payload;
      setLaunchProgress(serverId, { stage, percent, message });
      if (percent >= 100 || stage === 'ready') {
        window.setTimeout(() => {
          setLaunchProgress(serverId, null);
        }, 1600);
      }
    })
      .then(stop => {
        if (disposed) stop();
        else unlisteners.push(stop);
      })
      .catch(() => {});

    listen<Record<string, {
      id: string;
      name?: string;
      description?: string | null;
      version?: string;
      memory_min?: string;
      memory_max?: string;
      port?: number;
      max_players?: number;
      motd?: string;
      icon?: string | null;
    }>>('servers-updated', event => {
      const current = useServersStore.getState().servers;
      for (const [id, nativeCfg] of Object.entries(event.payload ?? {})) {
        const local = current[id];
        if (!local) continue;
        const nextName = nativeCfg.name || local.name;
        const nextDesc = nativeCfg.description ?? local.description;
        const nextVersion = nativeCfg.version || local.version;
        const nextIcon = nativeCfg.icon ?? local.icon;
        const nextMemMin = nativeCfg.memory_min || local.memory.min;
        const nextMemMax = nativeCfg.memory_max || local.memory.max;
        const nextPort = nativeCfg.port ?? local.network.port;
        const nextMaxPlayers = nativeCfg.max_players ?? local.network.maxPlayers;
        const nextMotd = nativeCfg.motd ?? local.network.motd;
        // Skip no-op updates so we don't bump updatedAt and trigger infinite cloud-sync loops
        if (
          nextName === local.name &&
          nextDesc === local.description &&
          nextVersion === local.version &&
          nextIcon === local.icon &&
          nextMemMin === local.memory.min &&
          nextMemMax === local.memory.max &&
          nextPort === local.network.port &&
          nextMaxPlayers === local.network.maxPlayers &&
          nextMotd === local.network.motd
        ) {
          continue;
        }
        updateServer(id, {
          name: nextName,
          description: nextDesc,
          version: nextVersion,
          icon: nextIcon,
          memory: {
            ...local.memory,
            min: nextMemMin,
            max: nextMemMax,
          },
          network: {
            ...local.network,
            port: nextPort,
            maxPlayers: nextMaxPlayers,
            motd: nextMotd,
          },
        });
      }
    })
      .then(stop => {
        if (disposed) stop();
        else unlisteners.push(stop);
      })
      .catch(() => {});

    listen<{ serverId: string; kind: 'player_join' | 'player_leave'; username?: string }>(
      'server-event',
      event => {
        pushEvent(
          event.payload.serverId,
          event.payload.kind === 'player_join' ? 'join' : 'leave',
        );
      },
    )
      .then(stop => {
        if (disposed) stop();
        else unlisteners.push(stop);
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      unlisteners.forEach(fn => fn());
    };
  }, [updateStatus, updateServer, addLogs, addMetrics, pushEvent, setLaunchProgress]);

  return null;
}

function ThemeProvider({ children }: { children: React.ReactNode }) {
  const storedTheme = useUIStore(state => state.theme);
  const [resolvedMode, setResolvedMode] = useState<'dark' | 'light'>(() => {
    if (typeof window === 'undefined') return 'dark';
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  });

  const theme = useMemo(() => {
    const savedTheme = storedTheme ?? DEFAULT_THEME;
    const isValidHex = typeof savedTheme.accentColor === 'string' && /^#[\da-f]{6}$/i.test(savedTheme.accentColor);
    return {
      ...DEFAULT_THEME,
      ...savedTheme,
      accentColor:
        savedTheme.accentColor === 'monochrome' || isValidHex
          ? savedTheme.accentColor
          : 'monochrome',
    };
  }, [storedTheme]);

  useEffect(() => {
    const root = document.documentElement;
    const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
    const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const applyThemeVariables = () => {
      const isDark = theme.mode === 'dark' || (theme.mode === 'system' && colorScheme.matches);
      root.classList.toggle('dark', isDark);
      setResolvedMode(isDark ? 'dark' : 'light');
      root.classList.toggle(
        'reduce-motion',
        !theme.animations || theme.reduceMotion || systemMotion.matches
      );

      if (theme.accentColor === 'monochrome') {
        if (isDark) {
          root.style.setProperty('--rgb-accent-primary', '255 255 255');
          root.style.setProperty('--rgb-accent-hover', '228 228 233');
          root.style.setProperty('--rgb-text-inverse', '9 9 11');
          root.style.setProperty('--color-accent-primary', '#ffffff');
          root.style.setProperty('--color-accent-hover', '#e4e4e9');
          root.style.setProperty('--color-accent-glow', 'rgba(255, 255, 255, 0.14)');
          root.style.setProperty('--shadow-accent-glow', '0 0 24px rgba(255, 255, 255, 0.14), 0 4px 14px rgba(0, 0, 0, 0.35)');
        } else {
          root.style.setProperty('--rgb-accent-primary', '10 10 12');
          root.style.setProperty('--rgb-accent-hover', '36 36 42');
          root.style.setProperty('--rgb-text-inverse', '255 255 255');
          root.style.setProperty('--color-accent-primary', '#0a0a0c');
          root.style.setProperty('--color-accent-hover', '#24242a');
          root.style.setProperty('--color-accent-glow', 'rgba(10, 10, 12, 0.14)');
          root.style.setProperty('--shadow-accent-glow', '0 8px 22px -4px rgba(10, 10, 12, 0.24), 0 0 0 1px rgba(10, 10, 12, 0.08)');
        }
      } else {
        const hoverHex = adjustColor(theme.accentColor, isDark ? -18 : 18);
        const [r, g, b] = hexToRgbTuple(theme.accentColor);
        const [hr, hg, hb] = hexToRgbTuple(hoverHex);
        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

        root.style.setProperty('--rgb-accent-primary', `${r} ${g} ${b}`);
        root.style.setProperty('--rgb-accent-hover', `${hr} ${hg} ${hb}`);
        root.style.setProperty('--rgb-text-inverse', luminance > 0.62 ? '9 9 11' : '255 255 255');
        root.style.setProperty('--color-accent-primary', theme.accentColor);
        root.style.setProperty('--color-accent-hover', hoverHex);
        root.style.setProperty('--color-accent-glow', `rgba(${r}, ${g}, ${b}, 0.2)`);
        root.style.setProperty('--shadow-accent-glow', `0 0 24px rgba(${r}, ${g}, ${b}, 0.22)`);
      }
    };

    applyThemeVariables();
    root.classList.toggle('compact', theme.compactMode);

    colorScheme.addEventListener('change', applyThemeVariables);
    systemMotion.addEventListener('change', applyThemeVariables);
    return () => {
      colorScheme.removeEventListener('change', applyThemeVariables);
      systemMotion.removeEventListener('change', applyThemeVariables);
    };
  }, [theme]);

  return (
    <>
      {children}
      <Toaster
        position="top-right"
        theme={resolvedMode}
        className="toaster-group"
        toastOptions={{
          classNames: {
            toast: 'glass-strong border border-border-primary',
            title: 'text-text-primary',
            description: 'text-text-secondary',
            closeButton: 'text-text-muted',
            actionButton: 'bg-accent-primary text-text-inverse',
          },
        }}
      />
    </>
  );
}

function AppInner() {
  const { authMode, user, repository } = useGithubAccountStore();
  const needsOnboarding =
    authMode === null || (authMode === 'github' && (!user || !repository));

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ThemeProvider>
          <NativeBridgeSync />
          {needsOnboarding ? (
            <div className="min-h-screen w-full animate-in">
              <OnboardingFlow />
            </div>
          ) : (
            <div className="min-h-screen w-full">
              <Routes>
                <Route path="/" element={<PageLayout />}>
                  <Route index element={<Dashboard />} />
                  <Route path="servers" element={<ServersList />} />
                  <Route path="servers/:serverId" element={<ServerDetailPage />} />
                  <Route path="servers/:serverId/:tab" element={<ServerDetailPage />} />
                  <Route path="modpacks" element={<ModpacksPage />} />
                  <Route path="modpacks/:modpackId" element={<ModpackDetailPage />} />
                  <Route path="friends" element={<FriendsPage />} />
                  <Route path="console" element={<ConsolePage />} />
                  <Route path="logs" element={<LogsPage />} />
                  <Route path="sync" element={<SyncPage />} />
                  <Route path="backups" element={<BackupsPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </div>
          )}
        </ThemeProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppInner />
    </ErrorBoundary>
  );
}
