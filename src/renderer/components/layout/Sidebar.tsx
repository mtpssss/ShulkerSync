import { useState, useEffect } from 'react';
import { Link, useLocation, NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Server,
  Terminal,
  FileText,
  GitBranch,
  Database,
  PackagePlus,
  Settings,
  Plus,
  ChevronLeft,
  ChevronRight,
  CheckCircle,
  Search,
  FolderOpen,
  Download,
  Menu,
  X,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button, IconButton } from '../ui/Button';
import { Input } from '../ui/Input';
import { Badge } from '../ui/Badge';
import { useGithubAccountStore, useServersStore, useUIStore } from '../../lib/store';
import { AnimatePresence, motion } from 'framer-motion';

// ========================================
// Navigation Items
// ========================================

const NAV_ITEMS = [
  { path: '/', label: 'Dashboard', icon: LayoutDashboard, badge: null },
  { path: '/servers', label: 'Servers', icon: Server, badge: 'servers' },
  { path: '/modpacks', label: 'Modpacks', icon: PackagePlus, badge: null },
  { path: '/console', label: 'Console', icon: Terminal, badge: null },
  { path: '/logs', label: 'Logs', icon: FileText, badge: null },
  { path: '/sync', label: 'Git Sync', icon: GitBranch, badge: null },
  { path: '/backups', label: 'Backups', icon: Database, badge: null },
  { path: '/settings', label: 'Settings', icon: Settings, badge: null },
] as const;

type NavItem = typeof NAV_ITEMS[number];

// ========================================
// Sidebar
// ========================================

export function Sidebar() {
  const location = useLocation();
  const { collapsed, setSidebarCollapsed } = useUIStore();
  const { servers } = useServersStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);

  const runningCount = Object.values(servers).filter(s => {
    const status = useServersStore.getState().statuses[s.id];
    return status?.state === 'running';
  }).length;

  const effectiveCollapsed = collapsed && !mobileOpen;

  return (
    <>
      {/* Mobile Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-[399] lg:hidden animate-fade-in"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed lg:relative z-40 flex flex-col bg-bg-secondary border-r border-border-primary',
          'shrink-0 transition-all duration-300 ease-spring',
          effectiveCollapsed ? 'w-16' : 'w-72',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
          'h-dvh lg:h-screen'
        )}
      >
        {/* Header */}
        <div className={cn(
          'flex items-center gap-3 px-4 py-4 border-b border-border-primary',
          'transition-all duration-200',
          effectiveCollapsed && 'justify-center px-0'
        )}>
          <div className={cn(
            'w-10 h-10 rounded-xl bg-accent-primary/10 flex items-center justify-center',
            'transition-transform duration-200',
            effectiveCollapsed ? 'scale-100' : 'scale-100'
          )}>
            <Server className="w-6 h-6 text-accent-primary" />
          </div>
          {!effectiveCollapsed && (
            <div className="flex-1 min-w-0 overflow-hidden">
              <h1 className="font-bold text-xl text-text-primary truncate">ShulkerSync</h1>
              <p className="text-xs text-text-muted truncate">Server Management</p>
            </div>
          )}
          <IconButton
            onClick={() => setSidebarCollapsed(!collapsed)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            size="sm"
            className={cn('flex-shrink-0', effectiveCollapsed && 'ml-auto')}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </IconButton>
        </div>

        {/* Search */}
        {!effectiveCollapsed && (
          <div className="px-4 py-3 border-b border-border-primary">
            <Input
              placeholder="Search..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="w-4 h-4" />}
              className="max-w-full"
            />
          </div>
        )}

        {/* Navigation */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-3 space-y-1" role="navigation" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const isActive = location.pathname === item.path || 
              (item.path !== '/' && location.pathname.startsWith(item.path));
            
            let badgeContent: React.ReactNode = null;
            if (item.badge === 'servers') {
              const totalCount = Object.keys(servers).length;
              if (totalCount > 0) {
                badgeContent = (
                  <Badge variant="primary" size="sm" className="ml-auto">
                    {totalCount}
                  </Badge>
                );
              }
            }

            return (
              <NavLink
                key={item.path}
                to={item.path}
                onClick={() => setMobileOpen(false)}
                className={({ isActive: active }) => cn(
                  'flex items-center gap-3 px-3 py-2.5 rounded-xl',
                  'transition-all duration-200',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
                  effectiveCollapsed ? 'justify-center' : '',
                  active
                    ? 'bg-accent-primary/10 text-accent-primary border border-accent-primary/20'
                    : 'text-text-secondary hover:text-text-primary hover:bg-bg-tertiary'
                )}
                title={effectiveCollapsed ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
              >
                <item.icon className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
                {!effectiveCollapsed && (
                  <span className="font-medium truncate">{item.label}</span>
                )}
                {badgeContent && !effectiveCollapsed && badgeContent}
              </NavLink>
            );
          })}
        </nav>

        {/* Server Quick Actions */}
        {!effectiveCollapsed && (
          <div className="p-3 border-t border-border-primary space-y-2">
            <Button
              variant="primary"
              fullWidth
              leftIcon={<Plus className="w-4 h-4" />}
              onClick={() => window.dispatchEvent(new CustomEvent('open-create-server'))}
            >
              New Server
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                leftIcon={<FolderOpen className="w-4 h-4" />}
                onClick={() => window.dispatchEvent(new CustomEvent('select-directory'))}
              >
                Browse
              </Button>
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                leftIcon={<Download className="w-4 h-4" />}
                onClick={() => window.dispatchEvent(new CustomEvent('download-server'))}
              >
                Download
              </Button>
            </div>
          </div>
        )}

        {/* Collapsed indicator */}
        {effectiveCollapsed && !mobileOpen && (
          <div className="absolute right-0 top-1/2 -translate-y-1/2 -translate-x-1/2 lg:hidden">
            <IconButton
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              size="sm"
              variant="primary"
            >
              <ChevronRight className="w-4 h-4" />
            </IconButton>
          </div>
        )}

        {/* Running servers indicator */}
        {runningCount > 0 && !effectiveCollapsed && (
          <div className="mx-3 mb-3 p-3 bg-semantic-success/10 border border-semantic-success/20 rounded-xl">
            <div className="flex items-center gap-2 text-sm">
              <span className="w-2 h-2 rounded-full bg-semantic-success animate-pulse" />
              <span className="text-semantic-success font-medium">
                {runningCount} server{runningCount > 1 ? 's' : ''} running
              </span>
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Toggle Button */}
      <button
        className="lg:hidden fixed bottom-4 left-4 z-50 btn-primary shadow-xl"
        onClick={() => setMobileOpen(current => !current)}
        aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
      >
        {mobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
      </button>
    </>
  );
}

// ========================================
// Mobile Navigation (Bottom Tab Bar)
// ========================================

export function MobileNav() {
  const location = useLocation();

  return (
    <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 glass-strong border-t border-border-primary">
      <nav className="flex justify-around py-2" role="navigation" aria-label="Mobile navigation">
        {NAV_ITEMS.filter(item =>
          ['/', '/servers', '/console', '/modpacks', '/logs'].includes(item.path)
        ).map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive: active }) => cn(
                'flex flex-col items-center gap-1 px-3 py-2 rounded-xl',
                'transition-colors',
                active
                  ? 'text-accent-primary'
                  : 'text-text-muted hover:text-text-primary'
              )}
              aria-current={isActive ? 'page' : undefined}
            >
              <item.icon className="w-6 h-6" aria-hidden="true" />
              <span className="text-xs font-medium">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}

// ========================================
// Header
// ========================================

import { Bell, User, Command } from 'lucide-react';
import { DropdownMenu } from '../ui/DropdownMenu';

interface HeaderProps {
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export function Header({ title, subtitle, actions }: HeaderProps) {
  const { notifications, removeNotification } = useUIStore();
  const { user } = useGithubAccountStore();
  const [cmdOpen, setCmdOpen] = useState(false);
  const navigate = useNavigate();

  const unreadCount = notifications.filter(n => !n.read).length;

  return (
    <header className="h-16 bg-bg-secondary/80 backdrop-blur-lg border-b border-border-primary sticky top-0 z-30 flex items-center justify-between px-6 lg:px-8">
      <div className="flex items-center gap-4 min-w-0">
        {title && (
          <div className="hidden sm:block">
            <h1 className="text-xl font-bold text-text-primary truncate">{title}</h1>
            {subtitle && <p className="text-sm text-text-muted truncate">{subtitle}</p>}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {/* Command Palette Trigger */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setCmdOpen(true)}
          aria-label="Open command palette"
        >
          <Command className="w-5 h-5" />
          <kbd className="hidden sm:inline-flex text-xs text-text-muted px-1.5 py-0.5 bg-bg-tertiary rounded">⌘K</kbd>
        </Button>

        {/* Notifications */}
        <DropdownMenu
          trigger={
            <Button variant="ghost" size="icon" aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount})` : ''}`}>
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-5 h-5 bg-semantic-error text-text-inverse text-xs font-medium rounded-full flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Button>
          }
          items={[
            { label: 'Mark all as read', onClick: () => {}, icon: <CheckCircle className="w-4 h-4" /> },
            { label: 'Clear all', onClick: () => notifications.forEach(n => removeNotification(n.id)), icon: <X className="w-4 h-4" /> },
            { type: 'separator' },
            ...notifications.slice(0, 5).map(n => ({
              label: n.title,
              onClick: () => removeNotification(n.id),
              icon: ICONS[n.type],
            })),
            notifications.length > 5 && { label: `+${notifications.length - 5} more`, onClick: () => {} },
          ].filter(Boolean)}
        />

        {/* User Menu */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate('/settings?tab=account')}
          aria-label={user ? `GitHub account settings for ${user.login}` : 'Open account settings'}
          title={user ? `@${user.login}` : 'Account'}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-primary/10">
            {user
              ? <img src={user.avatarUrl} alt="" className="h-8 w-8 rounded-full object-cover" />
              : <User className="h-4 w-4 text-accent-primary" />}
          </div>
        </Button>

        {actions}
      </div>
    </header>
  );
}

// ========================================
// Page Layout
// ========================================

import { Outlet } from 'react-router-dom';
import { ToastContainer } from '../ui/Toast';

interface PageLayoutProps {
  title?: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
}

export function PageLayout({ title, subtitle, headerActions }: PageLayoutProps) {
  return (
    <div className="flex h-dvh min-h-screen w-full min-w-0 overflow-x-hidden bg-bg-primary">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header title={title} subtitle={subtitle} actions={headerActions} />
        <main className="min-h-0 min-w-0 flex-1 overflow-auto p-4 lg:p-6">
          <Outlet />
        </main>
      </div>
      <MobileNav />
      <ToastContainer />
    </div>
  );
}

// ========================================
// Empty Page Layout (for auth, etc.)
// ========================================

export function EmptyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-bg-primary flex items-center justify-center p-4">
      {children}
    </div>
  );
}