import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, NavLink, useNavigate, Outlet } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  LayoutDashboard,
  Server,
  Terminal,
  FileText,
  GitBranch,
  Database,
  PackagePlus,
  Users,
  Settings,
  Plus,
  ChevronLeft,
  ChevronRight,
  Search,
  Menu,
  X,
  Bell,
  Lock,
  ExternalLink,
  Activity,
  Github,
  Sliders,
  Download,
  Loader2,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button, IconButton } from '../ui/Button';
import { Input } from '../ui/Input';
import { Badge } from '../ui/Badge';
import { DropdownMenu, type DropdownMenuItem } from '../ui/DropdownMenu';
import { DotMatrixWaveform } from '../ui/DotMatrixWaveform';
import { RollingNumber } from '../ui/RollingNumber';
import { GithubAvatar } from '../ui/SafeImage';
import { ToastContainer } from '../ui/Toast';
import {
  AmbientAsciiBackdrop,
  resolveAsciiThemeFromPath,
} from '../ui/MinecraftArt';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  checkAppUpdate,
  installAppUpdate,
  openExternalUrl,
  setDiscordRpcClientId,
  setDiscordRpcEnabled,
  setDiscordRpcPresence,
  type AppUpdateInfo,
  type AppUpdateProgress,
} from '../../lib/minecraftApi';
import { useGithubAccountStore, useServersStore, useUIStore } from '../../lib/store';
import { useT, type TranslationKey } from '../../lib/i18n';

const NAV_ITEMS: ReadonlyArray<{
  path: string;
  labelKey: TranslationKey;
  icon: typeof LayoutDashboard;
  badge: 'servers' | 'friends' | null;
  cloudOnly: boolean;
}> = [
  { path: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard, badge: null, cloudOnly: false },
  { path: '/servers', labelKey: 'nav.servers', icon: Server, badge: 'servers', cloudOnly: false },
  { path: '/modpacks', labelKey: 'nav.modpacks', icon: PackagePlus, badge: null, cloudOnly: false },
  { path: '/friends', labelKey: 'nav.friends', icon: Users, badge: 'friends', cloudOnly: true },
  { path: '/console', labelKey: 'nav.console', icon: Terminal, badge: null, cloudOnly: false },
  { path: '/logs', labelKey: 'nav.logs', icon: FileText, badge: null, cloudOnly: false },
  { path: '/sync', labelKey: 'nav.sync', icon: GitBranch, badge: null, cloudOnly: true },
  { path: '/backups', labelKey: 'nav.backups', icon: Database, badge: null, cloudOnly: false },
  { path: '/settings', labelKey: 'nav.settings', icon: Settings, badge: null, cloudOnly: false },
];

function describeCurrentSection(pathname: string): string {
  if (pathname === '/') return 'Viewing Workspace Dashboard';
  if (pathname.startsWith('/servers/')) return 'Managing Minecraft Server';
  if (pathname.startsWith('/servers')) return 'Browsing Local & Shared Servers';
  if (pathname.startsWith('/modpacks')) return 'Curating Modrinth Modpacks';
  if (pathname.startsWith('/friends')) return 'Configuring Friends & Server ACLs';
  if (pathname.startsWith('/console')) return 'Streaming Live Server Console';
  if (pathname.startsWith('/logs')) return 'Inspecting Historical Logs';
  if (pathname.startsWith('/sync')) return 'Managing Git Vault Sync';
  if (pathname.startsWith('/backups')) return 'Managing World Snapshots';
  if (pathname.startsWith('/settings')) return 'Tuning Application Settings';
  return 'Active in ShulkerSync';
}

export function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useT();
  const { sidebar, setSidebarCollapsed } = useUIStore();
  const { servers, statuses } = useServersStore();
  const {
    authMode,
    friends,
    incomingFriendRequests,
    discordRpcEnabled,
    discordClientId,
  } = useGithubAccountStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);

  // Hydrate persisted Discord RPC settings into Rust backend on startup
  useEffect(() => {
    if (!isTauri()) return;
    void setDiscordRpcEnabled(discordRpcEnabled).catch(() => {});
    if (discordClientId?.trim()) {
      void setDiscordRpcClientId(discordClientId.trim()).catch(() => {});
    }
  }, [discordRpcEnabled, discordClientId]);

  // Keep Discord Rich Presence updated with the current ShulkerSync view when no server is running
  const totalServerCount = Object.keys(servers).length;
  useEffect(() => {
    if (!isTauri() || !discordRpcEnabled) return;
    const section = describeCurrentSection(location.pathname);
    const stateLabel =
      totalServerCount > 0
        ? `${totalServerCount} server${totalServerCount === 1 ? '' : 's'} managed`
        : 'Minecraft Server Manager';
    void setDiscordRpcPresence(section, stateLabel).catch(() => {});
  }, [location.pathname, totalServerCount, discordRpcEnabled]);

  const isGuest = authMode === 'guest';
  const runningCount = Object.values(servers).filter(
    s => statuses[s.id]?.state === 'running',
  ).length;

  const collapsed = sidebar.collapsed;
  const effectiveCollapsed = collapsed && !mobileOpen;

  const filteredNav = searchQuery.trim()
    ? NAV_ITEMS.filter(item =>
        t(item.labelKey).toLowerCase().includes(searchQuery.trim().toLowerCase()),
      )
    : NAV_ITEMS;

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-[399] bg-black/55 backdrop-blur-sm lg:hidden animate-fade-in"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={cn(
          'fixed lg:relative z-20 flex flex-col glass-strong border-r border-border-primary',
          'shrink-0 transition-[width,transform] duration-220 ease-snappy',
          effectiveCollapsed ? 'w-[72px]' : 'w-64',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
          'h-dvh lg:h-screen',
        )}
      >
        {/* Brand Header */}
        <div
          className={cn(
            'flex h-16 items-center gap-3 px-4 border-b border-border-primary',
            effectiveCollapsed && 'justify-center px-2',
          )}
        >
          {!effectiveCollapsed ? (
            <>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h1 className="truncate font-semibold text-sm tracking-tight text-text-primary">
                    ShulkerSync
                  </h1>
                  <span className="rounded-md border border-border-primary bg-bg-tertiary/80 px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
                    v2.0
                  </span>
                </div>
                <p className="truncate font-mono text-[11px] text-text-muted">
                  {isGuest ? 'local · guest' : 'spatial · github'}
                </p>
              </div>
              <IconButton
                onClick={() => setSidebarCollapsed(!collapsed)}
                aria-label="Collapse sidebar"
                size="sm"
                className="shrink-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </IconButton>
            </>
          ) : (
            <IconButton
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              size="sm"
            >
              <ChevronRight className="h-4 w-4" />
            </IconButton>
          )}
        </div>

        {/* Quick filter */}
        {!effectiveCollapsed && (
          <div className="border-b border-border-primary px-3.5 py-3">
            <Input
              placeholder={t('nav.search')}
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              leftIcon={<Search className="h-4 w-4" />}
            />
          </div>
        )}

        {/* Navigation (keeps Friends & ACL in left sidebar) */}
        <nav
          className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-3"
          role="navigation"
          aria-label="Main navigation"
        >
          {filteredNav.map(item => {
            const isActive =
              item.path === '/'
                ? location.pathname === '/'
                : location.pathname.startsWith(item.path);

            let countValue: number | null = null;
            let hasPendingInviteBadge = false;
            if (item.badge === 'servers') {
              const totalCount = Object.keys(servers).length;
              if (totalCount > 0) countValue = totalCount;
            } else if (item.badge === 'friends' && !isGuest) {
              if (incomingFriendRequests.length > 0) {
                countValue = incomingFriendRequests.length;
                hasPendingInviteBadge = true;
              } else if (friends.length > 0) {
                countValue = friends.length;
              }
            }

            return (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/'}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'group flex h-10 items-center gap-3 rounded-xl px-3 text-sm transition-all duration-150 active:scale-[0.985]',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/70',
                  effectiveCollapsed && 'justify-center px-0',
                  isActive
                    ? 'bg-accent-primary text-text-inverse font-semibold shadow-glow'
                    : 'text-text-secondary hover:bg-bg-tertiary/65 hover:text-text-primary',
                  item.cloudOnly && isGuest && !isActive && 'opacity-65',
                )}
                title={effectiveCollapsed ? t(item.labelKey) : undefined}
                aria-current={isActive ? 'page' : undefined}
              >
                <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!effectiveCollapsed && <span className="truncate">{t(item.labelKey)}</span>}
                {!effectiveCollapsed && countValue !== null && (
                  <span
                    className={cn(
                      'ml-auto rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums',
                      hasPendingInviteBadge
                        ? 'bg-semantic-warning/20 text-semantic-warning border border-semantic-warning/40 font-semibold'
                        : isActive
                          ? 'bg-text-inverse/15 text-text-inverse'
                          : 'border border-border-primary bg-bg-tertiary/80 text-text-secondary',
                    )}
                    title={hasPendingInviteBadge ? `${countValue} incoming friend invite(s)` : undefined}
                  >
                    {hasPendingInviteBadge ? `+${countValue}` : <RollingNumber value={countValue} />}
                  </span>
                )}
                {!effectiveCollapsed && countValue === null && item.cloudOnly && isGuest && (
                  <Lock className="ml-auto h-3.5 w-3.5 opacity-70" />
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Bottom Actions & Live Status */}
        {!effectiveCollapsed && (
          <div className="space-y-2.5 border-t border-border-primary p-3.5">
            <Button
              variant="primary"
              fullWidth
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => {
                navigate('/servers');
                setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('open-create-server'));
                }, 50);
              }}
            >
              New Server
            </Button>

            {runningCount > 0 && (
              <div className="flex items-center justify-between rounded-xl border border-semantic-success/25 bg-semantic-success/10 px-3 py-2 font-mono text-xs text-semantic-success tabular-nums">
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-semantic-success" />
                  ONLINE
                </span>
                <span>
                  <RollingNumber value={runningCount} suffix=" active" />
                </span>
              </div>
            )}

            {isGuest && (
              <button
                type="button"
                onClick={() => navigate('/settings?tab=account')}
                className="flex w-full items-center justify-between rounded-xl border border-border-primary bg-bg-tertiary/45 px-3 py-2 font-mono text-[11px] text-text-muted transition-colors hover:border-border-secondary hover:text-text-primary"
              >
                <span>GUEST MODE</span>
                <span className="font-semibold text-text-primary">Sign in →</span>
              </button>
            )}
          </div>
        )}
      </aside>

      <button
        type="button"
        className="btn-primary fixed bottom-4 left-4 z-50 h-11 w-11 rounded-full p-0 shadow-xl lg:hidden"
        onClick={() => setMobileOpen(current => !current)}
        aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
      >
        {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
      </button>
    </>
  );
}

export function MobileNav() {
  const location = useLocation();
  const { t } = useT();

  return (
    <div className="glass-strong fixed bottom-0 left-0 right-0 z-40 border-t border-border-primary lg:hidden">
      <nav className="flex justify-around py-1.5" role="navigation" aria-label="Mobile navigation">
        {NAV_ITEMS.filter(item =>
          ['/', '/servers', '/friends', '/modpacks', '/settings'].includes(item.path),
        ).map(item => {
          const isActive =
            item.path === '/'
              ? location.pathname === '/'
              : location.pathname.startsWith(item.path);
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.path === '/'}
              className={cn(
                'flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 transition-colors',
                isActive
                  ? 'text-text-primary font-semibold'
                  : 'text-text-muted hover:text-text-primary',
              )}
              aria-current={isActive ? 'page' : undefined}
            >
              <item.icon className="h-5 w-5" aria-hidden="true" />
              <span className="text-[11px]">{t(item.labelKey)}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}

// ========================================
// Anchored Frosted-Glass User Profile Popover
// ========================================

function HeaderUserProfilePopover() {
  const location = useLocation();
  const navigate = useNavigate();
  const { authMode, user, repository, profile, friends, lastSyncedAt, lastSyncAction } =
    useGithubAccountStore();
  const { servers, statuses } = useServersStore();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; right: number }>({ top: 60, right: 24 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const isGithub = authMode === 'github' && Boolean(user);
  const runningServers = Object.values(servers).filter(
    s => statuses[s.id]?.state === 'running',
  );

  const updateCoords = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCoords({
      top: rect.bottom + 8,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  };

  useEffect(() => {
    if (!open) return;
    updateCoords();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', updateCoords);
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', updateCoords);
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          updateCoords();
          setOpen(prev => !prev);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={user ? `Profile popover for ${user.login}` : 'Open Guest Profile Popover'}
        className={cn(
          'flex h-10 items-center gap-2.5 rounded-xl border px-3 text-xs transition-all active:scale-[0.98]',
          open
            ? 'border-accent-primary/60 bg-bg-elevated shadow-sm'
            : 'border-border-primary bg-bg-tertiary/60 hover:border-border-secondary hover:bg-bg-elevated',
        )}
      >
        <GithubAvatar
          src={user?.avatarUrl}
          login={user?.login}
          size={24}
          className="rounded-lg"
        />
        <span className="hidden max-w-[120px] truncate font-mono font-medium text-text-primary sm:inline">
          {user ? `@${user.login}` : 'Guest'}
        </span>
        <span
          className={cn(
            'h-2 w-2 rounded-full',
            runningServers.length > 0
              ? 'bg-semantic-success'
              : isGithub
                ? 'bg-text-primary'
                : 'bg-text-muted',
          )}
        />
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={panelRef}
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.97 }}
                transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                style={{ top: coords.top, right: coords.right }}
                className="fixed z-[999] w-[340px] max-w-[calc(100vw-24px)] glass-strong rounded-2xl border border-border-secondary shadow-2xl overflow-hidden"
              >
                {/* Identity Block */}
                <div className="border-b border-border-primary bg-bg-secondary/50 p-4">
                  <div className="flex items-start gap-3.5">
                    <GithubAvatar
                      src={user?.avatarUrl}
                      login={user?.login}
                      size={46}
                      className="rounded-xl"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-sm font-bold text-text-primary">
                          {isGithub && user ? `@${user.login}` : 'Local Guest'}
                        </span>
                        <Badge
                          variant={isGithub ? 'success' : 'neutral'}
                          size="sm"
                          className="text-[10px] font-mono"
                        >
                          {isGithub ? 'CLOUD' : 'OFFLINE'}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
                        {isGithub
                          ? `Vault: ${repository?.fullName ?? 'Unlinked'}`
                          : 'Local-only sandbox workspace'}
                      </p>
                      {(profile?.discordTag || profile?.telegramTag) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-text-secondary">
                          {profile?.discordTag && (
                            <span className="rounded bg-bg-tertiary px-1.5 py-0.5 border border-border-primary">
                              DC: {profile.discordTag}
                            </span>
                          )}
                          {profile?.telegramTag && (
                            <span className="rounded bg-bg-tertiary px-1.5 py-0.5 border border-border-primary">
                              TG: {profile.telegramTag}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Current Activity & Live Server Telemetry */}
                <div className="border-b border-border-primary p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-text-muted flex items-center gap-1.5">
                      <Activity className="h-3 w-3 text-text-primary" /> Current Activity
                    </span>
                    <DotMatrixWaveform
                      active={runningServers.length > 0}
                      columns={14}
                      rows={4}
                      height={15}
                      className="w-16"
                    />
                  </div>

                  <p className="text-xs font-medium text-text-primary">
                    {describeCurrentSection(location.pathname)}
                  </p>

                  {runningServers.length > 0 ? (
                    <div className="space-y-1.5 pt-0.5">
                      {runningServers.slice(0, 3).map(srv => (
                        <button
                          key={srv.id}
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            navigate(`/servers/${srv.id}`);
                          }}
                          className="w-full flex items-center justify-between rounded-lg border border-semantic-success/25 bg-semantic-success/[0.08] px-2.5 py-1.5 text-left font-mono text-[11px] text-text-primary hover:bg-semantic-success/15 transition-colors"
                        >
                          <span className="truncate font-semibold">{srv.name}</span>
                          <span className="text-semantic-success shrink-0">
                            :{srv.network.port} · RUNNING
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="font-mono text-[11px] text-text-muted">
                      No servers actively running ·{' '}
                      <RollingNumber value={Object.keys(servers).length} /> configured
                    </p>
                  )}

                  {isGithub && lastSyncedAt && (
                    <p className="font-mono text-[10px] text-text-muted">
                      Last vault sync: {new Date(lastSyncedAt).toLocaleTimeString()} ({lastSyncAction})
                    </p>
                  )}
                </div>

                {/* Friends Quick Roster */}
                <div className="border-b border-border-primary p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-text-muted">
                      Friends Roster (<RollingNumber value={isGithub ? friends.length : 0} />)
                    </span>
                    {isGithub && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          navigate('/friends');
                        }}
                        className="font-mono text-[11px] text-text-secondary hover:text-text-primary"
                      >
                        Manage ACL →
                      </button>
                    )}
                  </div>

                  {!isGithub ? (
                    <div className="rounded-xl border border-border-primary bg-bg-tertiary/45 p-3 text-xs text-text-muted space-y-2">
                      <p>Sign in with GitHub to add friends and share server controls.</p>
                      <Button
                        variant="primary"
                        size="sm"
                        fullWidth
                        leftIcon={<Github className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setOpen(false);
                          navigate('/settings?tab=account');
                        }}
                      >
                        Sign in with GitHub
                      </Button>
                    </div>
                  ) : friends.length === 0 ? (
                    <p className="text-xs text-text-muted py-1">
                      No friends added yet. Open Friends &amp; ACL to invite collaborators.
                    </p>
                  ) : (
                    <div className="max-h-40 overflow-y-auto space-y-1.5 pr-0.5">
                      {friends.slice(0, 6).map(fr => {
                        const sharedCount = Object.values(fr.serverPermissions).filter(
                          p =>
                            p.canStartStop ||
                            p.canSyncWorld ||
                            p.canEditConfigMods ||
                            p.canViewLogs,
                        ).length;
                        return (
                          <div
                            key={fr.username}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border-primary bg-bg-tertiary/40 px-2.5 py-1.5"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <GithubAvatar
                                src={fr.avatarUrl}
                                login={fr.username}
                                size={24}
                              />
                              <div className="min-w-0">
                                <p className="truncate font-mono text-xs font-medium text-text-primary">
                                  @{fr.username}
                                </p>
                                <p className="font-mono text-[10px] text-text-muted">
                                  {sharedCount} shared ACL{sharedCount === 1 ? '' : 's'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                title="Configure server ACLs"
                                onClick={() => {
                                  setOpen(false);
                                  navigate('/friends');
                                }}
                                className="p-1 rounded-md text-text-muted hover:text-text-primary hover:bg-bg-tertiary"
                              >
                                <Sliders className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Open GitHub profile"
                                onClick={() => void openExternalUrl(fr.htmlUrl)}
                                className="p-1 rounded-md text-text-muted hover:text-text-primary hover:bg-bg-tertiary"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Footer Actions */}
                <div className="flex items-center gap-2 bg-bg-secondary/45 p-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    fullWidth
                    leftIcon={<Users className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setOpen(false);
                      navigate('/friends');
                    }}
                  >
                    Friends &amp; ACL
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    fullWidth
                    leftIcon={<Settings className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setOpen(false);
                      navigate('/settings?tab=account');
                    }}
                  >
                    Account
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

interface HeaderProps {
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export function Header({ title, subtitle, actions }: HeaderProps) {
  const { notifications, removeNotification } = useUIStore();
  const { authMode, repository } = useGithubAccountStore();

  const unreadCount = notifications.filter(n => !n.read).length;

  const notificationItems: DropdownMenuItem[] =
    notifications.length === 0
      ? [{ label: 'No notifications', disabled: true }]
      : [
          { label: 'Clear all', onClick: () => notifications.forEach(n => removeNotification(n.id)) },
          { type: 'separator' },
          ...notifications.slice(0, 5).map(n => ({
            label: n.title,
            onClick: () => removeNotification(n.id),
          })),
          ...(notifications.length > 5
            ? [{ label: `+${notifications.length - 5} more`, onClick: () => {} }]
            : []),
        ];

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between border-b border-border-primary glass px-6">
      <div className="flex min-w-0 items-center gap-3">
        {title && (
          <div className="hidden sm:block">
            <h1 className="truncate text-base font-semibold text-text-primary">{title}</h1>
            {subtitle && <p className="truncate text-xs text-text-muted">{subtitle}</p>}
          </div>
        )}
        {!title && repository && authMode === 'github' && (
          <div className="hidden items-center gap-2.5 rounded-full border border-border-primary bg-bg-tertiary/55 px-3 py-1 font-mono text-xs text-text-muted md:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-text-primary" />
            <span>vault</span>
            <span className="text-text-primary">{repository.fullName}</span>
          </div>
        )}
        {!title && authMode === 'guest' && (
          <div className="hidden items-center gap-2.5 rounded-full border border-border-primary bg-bg-tertiary/55 px-3 py-1 font-mono text-xs text-text-muted md:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-text-muted" />
            <span>mode</span>
            <span className="text-text-primary">local guest</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        <DropdownMenu
          align="end"
          trigger={({ onClick, ref }) => (
            <button
              ref={ref}
              type="button"
              onClick={onClick}
              aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount})` : ''}`}
              className="btn btn-ghost btn-icon relative rounded-xl"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent-primary font-mono text-[10px] font-bold text-text-inverse">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          )}
          items={notificationItems}
        />

        <HeaderUserProfilePopover />

        {actions}
      </div>
    </header>
  );
}

interface PageLayoutProps {
  title?: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
}

export function PageLayout({ title, subtitle, headerActions }: PageLayoutProps) {
  const location = useLocation();
  const asciiTheme = resolveAsciiThemeFromPath(location.pathname);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress | null>(null);

  // Automatic background update check from https://github.com/mtpssss/ShulkerSync
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const timer = window.setTimeout(() => {
      checkAppUpdate()
        .then(info => {
          if (active && info.updateAvailable && info.msiDownloadUrl) {
            setAvailableUpdate(info);
          }
        })
        .catch(() => {});
    }, 3000);

    let unlisten: (() => void) | null = null;
    void listen<AppUpdateProgress>('app-update-progress', event => {
      if (active) setUpdateProgress(event.payload);
    }).then(fn => {
      unlisten = fn;
    });

    return () => {
      active = false;
      window.clearTimeout(timer);
      if (unlisten) unlisten();
    };
  }, []);

  const handleInstallBannerUpdate = async () => {
    if (!availableUpdate?.msiDownloadUrl) return;
    setInstallingUpdate(true);
    try {
      await installAppUpdate(
        availableUpdate.msiDownloadUrl,
        availableUpdate.msiFileName || `ShulkerSync-${availableUpdate.latestVersion}.msi`,
      );
    } catch {
      setInstallingUpdate(false);
      setUpdateProgress(null);
    }
  };

  // Keep ServerDetailPage mounted when switching contextual second-row tabs (/servers/:id/:tab)
  const routeAnimationKey = (() => {
    const segments = location.pathname.split('/').filter(Boolean);
    if (segments[0] === 'servers' && segments[1]) {
      return `/servers/${segments[1]}`;
    }
    return location.pathname;
  })();

  // Lock outer <main> scrolling for Console, Logs, and Server Management so headers/tabs stay pinned
  const isViewportLocked =
    location.pathname.startsWith('/console') ||
    location.pathname.startsWith('/logs') ||
    (location.pathname.startsWith('/servers/') &&
      location.pathname.split('/').filter(Boolean).length >= 2);

  return (
    <div className="relative flex h-dvh min-h-screen w-full min-w-0 overflow-x-hidden bg-bg-primary">
      {/* Dedicated z-0 Behind-the-Glass High-FPS Ambient ASCII & Particle Layer */}
      <AmbientAsciiBackdrop theme={asciiTheme} />

      <Sidebar />

      <div className="relative z-10 flex min-w-0 flex-1 flex-col min-h-0">
        <Header title={title} subtitle={subtitle} actions={headerActions} />
        {availableUpdate && !updateDismissed && (
          <div className="mx-5 mt-3 lg:mx-6 rounded-xl border border-accent-primary/40 bg-bg-secondary/90 px-4 py-2.5 backdrop-blur-xl shadow-lg space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5 text-xs">
                <Badge variant="primary" size="sm" className="font-mono text-[10px]">
                  UPDATE v{availableUpdate.latestVersion}
                </Badge>
                <span className="truncate text-text-primary font-medium">
                  New ShulkerSync release available on GitHub (current v{availableUpdate.currentVersion})
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void openExternalUrl(availableUpdate.releaseUrl)}
                >
                  Release Notes
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={installingUpdate}
                  leftIcon={
                    installingUpdate ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )
                  }
                  onClick={() => void handleInstallBannerUpdate()}
                >
                  {installingUpdate
                    ? `Downloading ${updateProgress?.percent ?? 0}%…`
                    : 'Update Now'}
                </Button>
                {!installingUpdate && (
                  <button
                    type="button"
                    aria-label="Dismiss update banner"
                    onClick={() => setUpdateDismissed(true)}
                    className="p-1 rounded-lg text-text-muted hover:text-text-primary"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            {installingUpdate && updateProgress && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-tertiary/80">
                <div
                  className="h-full rounded-full bg-accent-primary shadow-glow transition-[width] duration-200"
                  style={{ width: `${Math.min(100, Math.max(4, updateProgress.percent))}%` }}
                />
              </div>
            )}
          </div>
        )}
        <main
          className={cn(
            'min-h-0 min-w-0 flex-1 p-5 lg:p-6',
            isViewportLocked ? 'flex flex-col overflow-hidden' : 'overflow-y-auto overflow-x-hidden',
          )}
        >
          <motion.div
            key={routeAnimationKey}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={cn(isViewportLocked ? 'flex flex-1 flex-col min-h-0 overflow-hidden' : 'h-full')}
          >
            <Outlet />
          </motion.div>
        </main>
      </div>

      <MobileNav />
      <ToastContainer />
    </div>
  );
}

export function EmptyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-primary p-4">
      {children}
    </div>
  );
}
