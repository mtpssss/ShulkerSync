import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { Toaster } from 'sonner';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { Dashboard } from './pages/Dashboard';
import { ServersList } from './pages/Servers';
import { ConsolePage } from './pages/Console';
import { LogsPage } from './pages/Logs';
import { SyncPage } from './pages/Sync';
import { BackupsPage } from './pages/Backups';
import { SettingsPage } from './pages/Settings';
import { ModpackDetailPage, ModpacksPage } from './pages/Modpacks';
import { PageLayout } from './components/layout/Sidebar';
import { DEFAULT_THEME, useServersStore, useUIStore } from './lib/store';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { useEffect, useMemo } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '@tauri-apps/api/core';
import type { ServerStatus } from './lib/types';

// ========================================
// Query Client
// ========================================

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// ========================================
// Theme Provider
// ========================================

function NativeServerStateListener() {
  const updateStatus = useServersStore(state => state.updateStatus);

  useEffect(() => {
    if (!isTauri()) return;

    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<{ serverId: string; state: ServerStatus['state'] }>('server-state', event => {
      updateStatus(event.payload.serverId, { state: event.payload.state });
    }).then(stopListening => {
      if (disposed) stopListening();
      else unlisten = stopListening;
    }).catch(error => {
      console.error('Could not subscribe to server state updates:', error);
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [updateStatus]);

  return null;
}

function ThemeProvider({ children }: { children: React.ReactNode }) {
  const storedTheme = useUIStore(state => state.theme);
  const theme = useMemo(() => {
    const savedTheme = storedTheme ?? DEFAULT_THEME;
    return {
      ...DEFAULT_THEME,
      ...savedTheme,
      accentColor: /^#[\da-f]{6}$/i.test(savedTheme.accentColor)
        ? savedTheme.accentColor
        : DEFAULT_THEME.accentColor,
    };
  }, [storedTheme]);

  useEffect(() => {
    const root = document.documentElement;
    const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
    const systemMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const applySystemPreferences = () => {
      root.classList.toggle(
        'dark',
        theme.mode === 'dark' || (theme.mode === 'system' && colorScheme.matches)
      );
      root.classList.toggle(
        'reduce-motion',
        !theme.animations || theme.reduceMotion || systemMotion.matches
      );
    };

    applySystemPreferences();
    root.style.setProperty('--color-accent-primary', theme.accentColor);
    root.style.setProperty('--color-accent-hover', adjustColor(theme.accentColor, -20));
    root.style.setProperty('--color-accent-glow', hexToRgba(theme.accentColor, 0.3));

    root.classList.toggle('compact', theme.compactMode);
    colorScheme.addEventListener('change', applySystemPreferences);
    systemMotion.addEventListener('change', applySystemPreferences);
    return () => {
      colorScheme.removeEventListener('change', applySystemPreferences);
      systemMotion.removeEventListener('change', applySystemPreferences);
    };
  }, [theme]);

  return <>{children}</>;
}

function adjustColor(hex: string, amount: number): string {
  const num = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, Math.min(255, (num >> 16) + amount));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 0x00FF) + amount));
  const b = Math.max(0, Math.min(255, (num & 0x0000FF) + amount));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const num = parseInt(hex.replace('#', ''), 16);
  const r = num >> 16;
  const g = (num >> 8) & 0x00FF;
  const b = num & 0x0000FF;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ========================================
// Main App
// ========================================

function AppInner() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ThemeProvider>
          <NativeServerStateListener />
          <AnimatePresence mode="wait">
            <Routes>
              <Route path="/" element={<PageLayout />}>
                <Route index element={<Dashboard />} />
                <Route path="servers" element={<ServersList />} />
                <Route path="modpacks" element={<ModpacksPage />} />
                <Route path="modpacks/:modpackId" element={<ModpackDetailPage />} />
                <Route path="servers/:serverId" element={<PageLayout title="Server Details" />}>
                  <Route index element={<Navigate to="console" replace />} />
                  <Route path="console" element={<ConsolePage />} />
                  <Route path="logs" element={<LogsPage />} />
                  <Route path="sync" element={<SyncPage />} />
                  <Route path="backups" element={<BackupsPage />} />
                </Route>
                <Route path="console" element={<ConsolePage />} />
                <Route path="logs" element={<LogsPage />} />
                <Route path="sync" element={<SyncPage />} />
                <Route path="backups" element={<BackupsPage />} />
                <Route path="settings" element={<SettingsPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AnimatePresence>
          <Toaster
            position="top-right"
            theme="dark"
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
          <ReactQueryDevtools initialIsOpen={false} />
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